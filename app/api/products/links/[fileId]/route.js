import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { getDriveAccessToken, getDriveFileMetadata } from "../../../../../lib/google/drive";

const MAX_LINK_FILE_BYTES = 50 * 1024;

export async function GET(_request, context) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;
  try {
    const token = await getDriveAccessToken(user.id);
    const file = await getDriveFileMetadata(token, fileId);
    if (
      file.trashed ||
      !["text/plain", "text/csv", "text/markdown"].includes(file.mimeType)
    ) {
      return NextResponse.json({ error: "Choose a plain-text, CSV, or Markdown links file." }, { status: 400 });
    }
    if (Number(file.size || 0) > MAX_LINK_FILE_BYTES) {
      return NextResponse.json({ error: "The affiliate links file must be 50 KB or smaller." }, { status: 413 });
    }
    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      return NextResponse.json({ error: "Could not read the selected links file from Drive." }, { status: 502 });
    }
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > MAX_LINK_FILE_BYTES) {
      return NextResponse.json({ error: "The affiliate links file must be 50 KB or smaller." }, { status: 413 });
    }
    const links = text
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^\d+\s*[.)-]\s*/, ""))
      .filter(Boolean);
    if (links.length !== 5 || links.some((link) => !isHttpsUrl(link))) {
      return NextResponse.json(
        { error: "The text file must contain exactly five HTTPS links, one per line, in Product (1) through Product (5) order." },
        { status: 400 },
      );
    }
    return NextResponse.json({ file: { id: file.id, name: file.name }, links });
  } catch (error) {
    console.error("Could not read the affiliate links file.", error);
    return NextResponse.json(
      { error: error.message || "Could not load affiliate links from Drive." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
