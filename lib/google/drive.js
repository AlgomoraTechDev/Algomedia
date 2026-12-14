import "server-only";
import { createAdminClient } from "../supabase/admin";
import { decryptToken } from "../crypto/tokens";

export async function getDriveAccessToken(userId) {
  const supabase = createAdminClient();
  const { data: connection, error } = await supabase
    .from("drive_connections")
    .select("refresh_token_encrypted")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!connection) throw new Error("Connect Google Drive before selecting a folder.");

  const refreshToken = decryptToken(connection.refresh_token_encrypted);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const result = await response.json();

  if (!response.ok || !result.access_token) {
    throw new Error(
      result.error_description || result.error || "Could not refresh Google Drive access.",
    );
  }

  return result.access_token;
}

export async function listVideosInFolder(accessToken, folderId) {
  const videos = [];
  let pageToken;

  do {
    const params = new URLSearchParams({
      q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false and mimeType contains 'video/'`,
      fields: "nextPageToken,files(id,name,mimeType,createdTime,size)",
      pageSize: "1000",
      orderBy: "name",
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files?${params}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      },
    );
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error?.message || "Could not list Drive folder videos.");
    }

    videos.push(...(result.files || []));
    pageToken = result.nextPageToken;
  } while (pageToken);

  return videos.sort((left, right) =>
    left.name.localeCompare(right.name, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
}

export async function listFilesInFolder(accessToken, folderId) {
  const files = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
      fields: "nextPageToken,files(id,name,mimeType,size)",
      pageSize: "1000",
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || "Could not list Drive folder files.");
    files.push(...(result.files || []));
    pageToken = result.nextPageToken;
  } while (pageToken);
  return files;
}

export async function getDriveFileMetadata(accessToken, fileId) {
  const params = new URLSearchParams({
    fields: "id,name,mimeType,trashed,size,thumbnailLink",
    supportsAllDrives: "true",
  });
  const response = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    },
  );
  const result = await response.json();

  if (!response.ok) {
    const error = new Error(
      result.error?.message || "Could not read the selected Google Drive file.",
    );
    error.status = response.status;
    throw error;
  }

  return result;
}
