import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { getDriveAccessToken, getDriveFileMetadata } from "../../../../../lib/google/drive";

const MAX_REFERENCE_IMAGE_BYTES = 15 * 1024 * 1024;

export async function GET(request, context) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;

  try {
    const accessToken = await getDriveAccessToken(user.id);
    const file = await getDriveFileMetadata(accessToken, fileId);
    if (file.trashed || !["image/jpeg", "image/png", "image/webp"].includes(file.mimeType)) {
      return NextResponse.json({ error: "This character image is no longer available." }, { status: 404 });
    }
    if (new URL(request.url).searchParams.get("original") === "1") {
      if (file.size == null || Number(file.size) > MAX_REFERENCE_IMAGE_BYTES) {
        return NextResponse.json({ error: "Character reference images must be 15 MB or smaller to copy into Flow." }, { status: 413 });
      }
      const imageResponse = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        },
      );
      if (!imageResponse.ok) {
        return NextResponse.json({ error: "Could not load the original character image from Google Drive." }, { status: 502 });
      }
      const originalContentType = (imageResponse.headers.get("content-type") || "").split(";")[0];
      if (!["image/jpeg", "image/png", "image/webp"].includes(originalContentType)) {
        return NextResponse.json({ error: "Google Drive returned an invalid character image." }, { status: 502 });
      }
      return new NextResponse(imageResponse.body, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Type": originalContentType,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (!file.thumbnailLink || !isGoogleThumbnailUrl(file.thumbnailLink)) {
      return NextResponse.json({ error: "Google Drive did not provide an image preview." }, { status: 404 });
    }

    const imageResponse = await fetch(file.thumbnailLink, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (!imageResponse.ok) {
      return NextResponse.json({ error: "Could not load this character image from Google Drive." }, { status: 502 });
    }
    const contentType = (imageResponse.headers.get("content-type") || "").split(";")[0];
    if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
      return NextResponse.json({ error: "Google Drive returned an invalid image preview." }, { status: 502 });
    }

    return new NextResponse(imageResponse.body, {
      headers: {
        "Cache-Control": "private, max-age=900",
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Could not load a character image from Google Drive.", error);
    return NextResponse.json(
      { error: error.message || "Could not load this character image." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}

function isGoogleThumbnailUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      (url.hostname === "drive.google.com" ||
        url.hostname === "googleusercontent.com" ||
        url.hostname.endsWith(".googleusercontent.com"));
  } catch {
    return false;
  }
}
