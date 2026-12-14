import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { getDriveAccessToken, getDriveFileMetadata, listVideosInFolder, listFilesInFolder } from "../../../../lib/google/drive";

export async function GET(request) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const folderId = new URL(request.url).searchParams.get("folderId") || "";
  if (!folderId.trim()) {
    return NextResponse.json({ error: "Choose a Google Drive source folder." }, { status: 400 });
  }
  try {
    const token = await getDriveAccessToken(user.id);
    const folder = await getDriveFileMetadata(token, folderId.trim());
    if (folder.trashed || folder.mimeType !== "application/vnd.google-apps.folder") {
      return NextResponse.json({ error: "Choose a valid Google Drive folder." }, { status: 400 });
    }
    const videos = await listVideosInFolder(token, folder.id);
    const files = await listFilesInFolder(token, folder.id);
    const clips = new Map();
    const duplicates = new Set();
    for (const video of videos) {
      const match = /^products?\s*\(([1-5])\)(?:\.[^.]+)?$/i.exec(video.name.trim());
      if (!match) continue;
      const number = Number(match[1]);
      if (clips.has(number)) duplicates.add(number);
      else clips.set(number, video);
    }
    const missingNumbers = [1, 2, 3, 4, 5].filter((number) => !clips.has(number));
    if (duplicates.size) {
      return NextResponse.json(
        { error: `More than one video matches Product(s) (${[...duplicates].sort().join(", ")}). Keep only one file per number in the folder.` },
        { status: 409 },
      );
    }
    return NextResponse.json({
      folder: { id: folder.id, name: folder.name },
      linkFiles: files
        .filter((file) => ["text/plain", "text/csv", "text/markdown"].includes(file.mimeType))
        .map(({ id, name }) => ({ id, name })),
      musicCount: files.filter((file) =>
        ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/ogg", "audio/flac"].includes(file.mimeType) &&
        Number(file.size || 0) <= 100 * 1024 * 1024,
      ).length,
      clips: [...clips.entries()]
        .sort(([left], [right]) => left - right)
        .map(([number, video]) => ({
          number,
          driveFileId: video.id,
          name: video.name,
          size: Number(video.size || 0),
        })),
      missingNumbers,
    });
  } catch (error) {
    console.error("Could not list product source clips.", error);
    return NextResponse.json(
      { error: error.message || "Could not read videos in that Drive folder." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}
