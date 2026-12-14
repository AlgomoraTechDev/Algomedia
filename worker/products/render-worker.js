import { spawn } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { createWriteStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const SUPABASE_URL = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
const SUPABASE_SERVICE_ROLE_KEY = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
const GOOGLE_CLIENT_ID = requiredEnv("GOOGLE_CLIENT_ID");
const GOOGLE_CLIENT_SECRET = requiredEnv("GOOGLE_CLIENT_SECRET");
const TOKEN_ENCRYPTION_KEY = Buffer.from(requiredEnv("TOKEN_ENCRYPTION_KEY"), "base64");
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 3000);
const MAX_FILE_BYTES = 500 * 1024 * 1024;
const MAX_SOURCE_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_MUSIC_BYTES = 100 * 1024 * 1024;
const MAX_DURATION_SECONDS = 15 * 60;
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

if (TOKEN_ENCRYPTION_KEY.length !== 32) {
  throw new Error("TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
}

if (!Number.isInteger(POLL_INTERVAL_MS) || POLL_INTERVAL_MS < 1000) {
  throw new Error("POLL_INTERVAL_MS must be an integer of at least 1000.");
}

let polling = false;
let stopping = false;

async function requestSupabase(pathname, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathname}`, {
    ...options,
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Supabase request failed (${response.status}): ${text.slice(0, 500)}`);
  }
  return text ? JSON.parse(text) : null;
}

async function claimJob() {
  const jobs = await requestSupabase("rpc/claim_product_render_job", {
    method: "POST",
    body: "{}",
  });
  return Array.isArray(jobs) ? jobs[0] || null : null;
}

async function updateJob(id, values) {
  await requestSupabase(
    `product_render_jobs?id=eq.${encodeURIComponent(id)}&status=eq.processing`,
    {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ ...values, updated_at: new Date().toISOString() }),
    },
  );
}

async function loadDriveRefreshToken(userId) {
  const rows = await requestSupabase(
    `drive_connections?user_id=eq.${encodeURIComponent(userId)}&select=refresh_token_encrypted`,
  );
  const encrypted = rows?.[0]?.refresh_token_encrypted;
  if (!encrypted) throw new Error("Google Drive is not connected for this user.");
  return decryptToken(encrypted);
}

function decryptToken(value) {
  const [version, encodedIv, encodedTag, encodedData] = value.split(".");
  if (version !== "v1" || !encodedIv || !encodedTag || !encodedData) {
    throw new Error("The stored Google Drive token has an unsupported format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    TOKEN_ENCRYPTION_KEY,
    Buffer.from(encodedIv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedData, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

async function getDriveAccessToken(refreshToken) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error(result.error_description || result.error || "Could not refresh Google Drive access.");
  }
  return result.access_token;
}

async function driveJson(accessToken, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
    cache: "no-store",
  });
  const text = await response.text();
  let result = {};
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error("Google Drive returned an invalid response.");
    }
  }
  if (!response.ok) {
    throw new Error(result.error?.message || `Google Drive request failed (${response.status}).`);
  }
  return result;
}

async function getDriveFile(accessToken, fileId) {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.search = new URLSearchParams({
    fields: "id,name,mimeType,size,trashed",
    supportsAllDrives: "true",
  }).toString();
  return driveJson(accessToken, url);
}

async function listMusicFiles(accessToken, folderId) {
  const url = new URL("https://www.googleapis.com/drive/v3/files");
  url.search = new URLSearchParams({
    q: `'${folderId.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' in parents and trashed = false and mimeType contains 'audio/'`,
    fields: "files(id,name,mimeType,size)",
    pageSize: "1000",
    orderBy: "name",
    includeItemsFromAllDrives: "true",
    supportsAllDrives: "true",
  }).toString();
  const result = await driveJson(accessToken, url);
  return (result.files || []).filter((file) =>
    ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/x-wav", "audio/ogg", "audio/flac"]
      .includes(file.mimeType) &&
    Number(file.size || 0) <= MAX_MUSIC_BYTES,
  );
}

async function downloadDriveFile(accessToken, fileId, destination, maxBytes) {
  const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("alt", "media");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!response.ok || !response.body) {
    const text = await response.text();
    throw new Error(`Could not download a Drive media file (${response.status}): ${text.slice(0, 200)}`);
  }
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > maxBytes) throw new Error("A selected Drive file exceeds the render size limit.");

  let bytes = 0;
  const limit = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      callback(bytes > maxBytes
        ? new Error("A selected Drive file exceeds the render size limit.")
        : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(destination, { flags: "wx" }));
  return bytes;
}

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const process = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    process.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    process.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-8000);
    });
    process.once("error", reject);
    process.once("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(command)} exited with code ${code}: ${stderr.slice(-1500)}`));
    });
  });
}

async function probeVideo(filePath) {
  const { stdout } = await runProcess("ffprobe", [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height,duration:format=duration",
    "-of", "json",
    filePath,
  ]);
  const result = JSON.parse(stdout);
  const stream = result.streams?.[0];
  const duration = Number(stream?.duration || result.format?.duration);
  if (!stream?.width || !stream?.height || !Number.isFinite(duration) || duration <= 0) {
    throw new Error("A source video has no readable video stream.");
  }
  return {
    width: Number(stream.width),
    height: Number(stream.height),
    duration,
  };
}

function outputDimensions(width, height) {
  const factor = Math.min(1, 1920 / width, 1920 / height);
  return {
    width: Math.max(2, Math.floor(width * factor / 2) * 2),
    height: Math.max(2, Math.floor(height * factor / 2) * 2),
  };
}

async function renderVideo(inputPaths, outputPath, title) {
  const first = await probeVideo(inputPaths[0]);
  const dimensions = outputDimensions(first.width, first.height);
  const clipInfo = await Promise.all(inputPaths.slice(1).map(probeVideo));
  const totalDuration = first.duration + clipInfo.reduce((sum, item) => sum + item.duration, 0);
  if (totalDuration > MAX_DURATION_SECONDS) {
    throw new Error("The combined source videos exceed the 15-minute render limit.");
  }

  const filters = inputPaths.map((_file, index) =>
    `[${index}:v:0]scale=${dimensions.width}:${dimensions.height}:force_original_aspect_ratio=decrease,` +
    `pad=${dimensions.width}:${dimensions.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v${index}]`,
  );
  filters.push(`${inputPaths.map((_file, index) => `[v${index}]`).join("")}concat=n=5:v=1:a=0[vout]`);
  const args = [
    ...inputPaths.flatMap((file) => ["-i", file]),
    "-stream_loop", "-1", "-i", inputPaths[5],
    "-filter_complex", filters.join(";"),
    "-map", "[vout]",
    "-map", "5:a:0",
    "-af", "volume=0.15",
    "-c:v", "libx264",
    "-preset", "medium",
    "-crf", "22",
    "-pix_fmt", "yuv420p",
    "-c:a", "aac",
    "-b:a", "192k",
    "-ar", "48000",
    "-ac", "2",
    "-shortest",
    "-movflags", "+faststart",
    "-metadata", `title=${title.slice(0, 100)}`,
    "-y", outputPath,
  ];
  await runProcess("ffmpeg", args);
  const output = await fs.stat(outputPath);
  if (!output.size || output.size > MAX_FILE_BYTES) {
    throw new Error("The rendered video is empty or exceeds the 500 MB upload limit.");
  }
  return { size: output.size, ...dimensions };
}

async function getOrCreateProductsFolder(accessToken) {
  const query = new URL("https://www.googleapis.com/drive/v3/files");
  query.search = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='algomediaProduct' and value='folder' } and trashed = false",
    fields: "files(id)",
    pageSize: "1",
  }).toString();
  const result = await driveJson(accessToken, query);
  if (result.files?.[0]?.id) return result.files[0].id;
  const created = await driveJson(
    accessToken,
    "https://www.googleapis.com/drive/v3/files?fields=id",
    {
      method: "POST",
      body: JSON.stringify({
        name: "Algomedia Products",
        mimeType: "application/vnd.google-apps.folder",
        appProperties: { algomediaProduct: "folder" },
      }),
    },
  );
  if (!created.id) throw new Error("Google Drive did not return the Products folder ID.");
  return created.id;
}

async function uploadRenderedVideo(accessToken, filePath, title) {
  const folderId = await getOrCreateProductsFolder(accessToken);
  const fileName = `${safeName(title)}.mp4`;
  const metadata = {
    name: fileName,
    mimeType: "video/mp4",
    parents: [folderId],
    appProperties: { algomediaProductVideo: "true" },
  };
  const start = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "video/mp4",
      },
      body: JSON.stringify(metadata),
      cache: "no-store",
    },
  );
  if (!start.ok) {
    throw new Error(`Could not start the Google Drive upload (${start.status}).`);
  }
  const sessionUrl = start.headers.get("location");
  const sessionHostname = sessionUrl ? new URL(sessionUrl).hostname : "";
  if (
    !sessionUrl ||
    (sessionHostname !== "googleapis.com" && !sessionHostname.endsWith(".googleapis.com"))
  ) {
    throw new Error("Google Drive did not return a valid resumable upload URL.");
  }

  const file = await fs.open(filePath, "r");
  const total = (await file.stat()).size;
  let offset = 0;
  let uploaded;
  try {
    while (offset < total) {
      const length = Math.min(UPLOAD_CHUNK_BYTES, total - offset);
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await file.read(buffer, 0, length, offset);
      if (!bytesRead) throw new Error("Could not read the rendered video for upload.");
      const end = offset + bytesRead - 1;
      const response = await fetch(sessionUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "video/mp4",
          "Content-Length": String(bytesRead),
          "Content-Range": `bytes ${offset}-${end}/${total}`,
        },
        body: buffer.subarray(0, bytesRead),
        cache: "no-store",
      });
      if (response.status === 308) {
        const range = /^bytes=0-(\d+)$/.exec(response.headers.get("range") || "");
        const nextOffset = range ? Number(range[1]) + 1 : 0;
        if (nextOffset <= offset) {
          throw new Error("Google Drive did not acknowledge upload progress.");
        }
        offset = nextOffset;
        continue;
      }
      if (!response.ok) {
        const detail = await response.text();
        throw new Error(`Google Drive upload failed (${response.status}): ${detail.slice(0, 300)}`);
      }
      uploaded = await response.json();
      offset = end + 1;
    }
  } finally {
    await file.close();
  }
  if (!uploaded?.id) throw new Error("Google Drive did not confirm the rendered video upload.");
  return uploaded;
}

async function processJob(job) {
  const heartbeat = setInterval(() => {
    updateJob(job.id, { claimed_at: new Date().toISOString() })
      .catch((error) => console.error(`Render job heartbeat failed (${job.id}):`, error.message));
  }, 30_000);
  heartbeat.unref();
  let temporaryDirectory = "";

  try {
    temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "algomedia-product-"));
    const payload = job.payload;
    if (
      !Array.isArray(payload.clipFileIds) ||
      payload.clipFileIds.length !== 5 ||
      new Set(payload.clipFileIds).size !== 5 ||
      payload.clipFileIds.some((id) => typeof id !== "string" || !id.trim()) ||
      typeof payload.musicFolderId !== "string" ||
      typeof payload.title !== "string" ||
      !payload.title.trim()
    ) {
      throw new Error("The render job contains invalid product data.");
    }

    const refreshToken = await loadDriveRefreshToken(job.user_id);
    const accessToken = await getDriveAccessToken(refreshToken);
    const clips = await Promise.all(payload.clipFileIds.map((id) => getDriveFile(accessToken, id)));
    if (clips.some((file, index) =>
      file.trashed ||
      !file.mimeType?.startsWith("video/") ||
      !new RegExp("^products?\\s*\\(" + (index + 1) + "\\)(?:\\.[^.]+)?$", "i").test(file.name || ""),
    )) {
      throw new Error("One or more product clips are missing or are not videos.");
    }
    const totalSourceBytes = clips.reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (clips.some((file) => Number(file.size || 0) > MAX_FILE_BYTES) ||
        totalSourceBytes > MAX_SOURCE_TOTAL_BYTES) {
      throw new Error("The five source clips exceed the 500 MB total render limit.");
    }

    const folder = await getDriveFile(accessToken, payload.musicFolderId);
    if (folder.trashed || folder.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("The selected music folder is no longer available.");
    }
    const tracks = await listMusicFiles(accessToken, folder.id);
    if (!tracks.length) throw new Error("The selected Drive folder has no supported audio tracks under 100 MB.");
    const music = tracks[Math.floor(Math.random() * tracks.length)];
    const inputPaths = [];
    let downloadedSourceBytes = 0;
    for (let index = 0; index < clips.length; index += 1) {
      const inputPath = path.join(temporaryDirectory, `clip-${index + 1}`);
      const currentToken = await getDriveAccessToken(refreshToken);
      const bytes = await downloadDriveFile(
        currentToken,
        clips[index].id,
        inputPath,
        Math.min(MAX_FILE_BYTES, MAX_SOURCE_TOTAL_BYTES - downloadedSourceBytes),
      );
      downloadedSourceBytes += bytes;
      inputPaths.push(inputPath);
    }
    const musicPath = path.join(temporaryDirectory, "music-track");
    await downloadDriveFile(
      await getDriveAccessToken(refreshToken),
      music.id,
      musicPath,
      MAX_MUSIC_BYTES,
    );
    inputPaths.push(musicPath);

    const outputPath = path.join(temporaryDirectory, "product.mp4");
    const rendered = await renderVideo(inputPaths, outputPath, payload.title.trim());
    const uploaded = await uploadRenderedVideo(
      await getDriveAccessToken(refreshToken),
      outputPath,
      payload.title.trim(),
    );
    await updateJob(job.id, {
      status: "completed",
      output_drive_file_id: uploaded.id,
      output_drive_file_name: uploaded.name,
      error_message: null,
    });
    console.info(`Product render completed (${job.id}, ${rendered.width}x${rendered.height}).`);
  } catch (error) {
    console.error(`Product render failed (${job.id}):`, error.message);
    await updateJob(job.id, {
      status: "failed",
      error_message: error.message.slice(0, 500),
    });
  } finally {
    clearInterval(heartbeat);
    if (temporaryDirectory) {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}

async function poll() {
  if (polling || stopping) return;
  polling = true;
  try {
    const job = await claimJob();
    if (job) await processJob(job);
  } catch (error) {
    console.error("Product render worker poll failed:", error.message);
  } finally {
    polling = false;
  }
}

function safeName(value) {
  return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim().slice(0, 120) || "Product video";
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

async function shutdown() {
  stopping = true;
  while (polling) await new Promise((resolve) => setTimeout(resolve, 250));
  process.exit(0);
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
console.info("Algomedia product render worker is polling Supabase.");
await poll();
setInterval(poll, POLL_INTERVAL_MS);
