import "server-only";
import { randomUUID } from "node:crypto";
import { getDriveFileMetadata } from "./drive";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const CONTENT_FOLDER_PROPERTY = "folder";
const STORY_FILE_PROPERTY = "story";
const GOOGLE_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";

export async function listContentStories(accessToken) {
  const folderId = await getContentFolderId(accessToken);
  const files = [];
  let pageToken = "";

  do {
    const url = new URL(`${DRIVE_API}/files`);
    url.search = new URLSearchParams({
      q: `'${folderId}' in parents and appProperties has { key='algomediaContent' and value='${STORY_FILE_PROPERTY}' } and trashed = false`,
      fields: "nextPageToken,files(id,name,description,modifiedTime,webViewLink,appProperties)",
      pageSize: "100",
      orderBy: "modifiedTime desc",
      ...(pageToken ? { pageToken } : {}),
    }).toString();
    const result = await driveRequest(url, accessToken);
    files.push(...(result.files || []));
    pageToken = result.nextPageToken || "";
  } while (pageToken);

  const stories = [];
  for (let index = 0; index < files.length; index += 5) {
    const batch = await Promise.all(files.slice(index, index + 5).map(async (file) => ({
      id: file.id,
      name: file.name,
      summary: file.description || "",
      modifiedTime: file.modifiedTime || null,
      webViewLink: file.webViewLink || null,
      milestones: await getContentStoryMilestones(accessToken, file.id),
    })));
    stories.push(...batch);
  }
  return stories;
}

export async function getContentStory(accessToken, fileId) {
  const metadata = await getOwnedStoryMetadata(accessToken, fileId);
  const url = new URL(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("alt", "media");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) throw driveError(text, response.status, "Could not read the content file.");

  let story;
  try {
    story = JSON.parse(text);
  } catch {
    throw new Error("This Drive content file is not valid JSON and cannot be opened in Algomedia.");
  }
  return { id: metadata.id, story };
}

export async function verifyContentSceneMedia(
  accessToken,
  fileId,
  sceneId,
  platform,
  accountId,
  driveFileIds,
) {
  const { story } = await getContentStory(accessToken, fileId);
  if (!story.targets?.some((target) =>
    target.platform === platform && target.accountId === accountId,
  )) {
    const error = new Error("This account is not selected as a target for the saved story.");
    error.status = 400;
    throw error;
  }
  const scene = story.scenes?.find((item) => item.id === sceneId);
  if (!scene) {
    const error = new Error("This scene is no longer available in the saved Drive story.");
    error.status = 400;
    throw error;
  }
  const attachedIds = new Set((scene.mediaItems || []).map((media) => media.driveFileId));
  if (driveFileIds.some((id) => !attachedIds.has(id))) {
    const error = new Error("Save the selected Drive media to this scene before scheduling it.");
    error.status = 400;
    throw error;
  }
  return scene;
}

export async function verifyContentCharacterImages(accessToken, characters = []) {
  const images = characters.filter((character) => character.image);
  const metadata = await Promise.all(images.map((character) =>
    getDriveFileMetadata(accessToken, character.image.driveFileId.trim()),
  ));
  for (const image of metadata) {
    if (image.trashed || !["image/jpeg", "image/png", "image/webp"].includes(image.mimeType)) {
      const error = new Error("A character reference image is missing or is not an image in Google Drive.");
      error.status = 400;
      throw error;
    }
  }
}

async function getContentStoryMilestones(accessToken, fileId) {
  const url = new URL(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
  url.searchParams.set("alt", "media");
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const text = await response.text();
  if (!response.ok) throw driveError(text, response.status, "Could not read the content file.");
  try {
    const story = JSON.parse(text);
    return (Array.isArray(story.scenes) ? story.scenes : []).map((scene) => ({
      title: typeof scene.title === "string" ? scene.title : "Untitled scene",
      planningDate: scene.planningDate || null,
      promptReadyAt: scene.promptReadyAt || null,
      generatedAt: scene.generatedAt || null,
    }));
  } catch {
    throw new Error("An Algomedia content file is not valid JSON.");
  }
}

export async function createContentStory(accessToken, story) {
  const folderId = await getContentFolderId(accessToken);
  const metadata = {
    name: `${safeFileName(story.title)}.json`,
    mimeType: "application/json",
    parents: [folderId],
    description: story.summary.slice(0, 1000),
    appProperties: { algomediaContent: STORY_FILE_PROPERTY },
  };
  const file = await uploadJsonFile(accessToken, metadata, story);
  return {
    id: file.id,
    name: file.name,
    summary: file.description || "",
    modifiedTime: file.modifiedTime || null,
    webViewLink: file.webViewLink || null,
  };
}

export async function updateContentStory(accessToken, fileId, story) {
  await getOwnedStoryMetadata(accessToken, fileId);
  const metadata = {
    name: `${safeFileName(story.title)}.json`,
    description: story.summary.slice(0, 1000),
    appProperties: { algomediaContent: STORY_FILE_PROPERTY },
  };
  const file = await uploadJsonFile(
    accessToken,
    metadata,
    story,
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}`,
    "PATCH",
  );
  return {
    id: file.id,
    name: file.name,
    summary: file.description || "",
    modifiedTime: file.modifiedTime || null,
    webViewLink: file.webViewLink || null,
  };
}

export async function deleteContentStory(accessToken, fileId) {
  await getOwnedStoryMetadata(accessToken, fileId);
  const response = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!response.ok) {
    const text = await response.text();
    throw driveError(text, response.status, "Could not delete the content file.");
  }
}

async function getContentFolderId(accessToken) {
  const url = new URL(`${DRIVE_API}/files`);
  url.search = new URLSearchParams({
    q: `mimeType = '${GOOGLE_FOLDER_MIME_TYPE}' and appProperties has { key='algomediaContent' and value='${CONTENT_FOLDER_PROPERTY}' } and trashed = false`,
    fields: "files(id)",
    pageSize: "1",
  }).toString();
  const result = await driveRequest(url, accessToken);
  if (result.files?.[0]?.id) return result.files[0].id;

  const response = await fetch(`${DRIVE_API}/files?fields=id`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "Algomedia Content",
      mimeType: GOOGLE_FOLDER_MIME_TYPE,
      appProperties: { algomediaContent: CONTENT_FOLDER_PROPERTY },
    }),
    cache: "no-store",
  });
  const folder = await readDriveJson(response, "Could not create the Algomedia Content folder.");
  if (!folder.id) throw new Error("Google Drive did not return the new content folder ID.");
  return folder.id;
}

async function getOwnedStoryMetadata(accessToken, fileId) {
  const url = new URL(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`);
  url.search = new URLSearchParams({
    fields: "id,name,mimeType,appProperties,trashed",
  }).toString();
  const file = await driveRequest(url, accessToken);
  if (
    file.trashed ||
    file.mimeType !== "application/json" ||
    file.appProperties?.algomediaContent !== STORY_FILE_PROPERTY
  ) {
    const error = new Error("This file is not an Algomedia content document.");
    error.status = 404;
    throw error;
  }
  return file;
}

async function uploadJsonFile(
  accessToken,
  metadata,
  story,
  endpoint = DRIVE_UPLOAD_API + "/files",
  method = "POST",
) {
  const boundary = `algomedia_${randomUUID().replace(/-/g, "")}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(story),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    uploadType: "multipart",
    fields: "id,name,description,modifiedTime,webViewLink",
  }).toString();
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
    cache: "no-store",
  });
  return readDriveJson(response, "Could not save the content file to Google Drive.");
}

async function driveRequest(url, accessToken) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  return readDriveJson(response, "Google Drive request failed.");
}

async function readDriveJson(response, fallbackMessage) {
  const text = await response.text();
  let result = {};
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      if (response.ok) throw new Error("Google Drive returned an invalid response.");
    }
  }
  if (!response.ok) throw driveError(text, response.status, fallbackMessage, result);
  return result;
}

function driveError(text, status, fallbackMessage, parsed = null) {
  let result = parsed;
  if (!result && text) {
    try {
      result = JSON.parse(text);
    } catch {}
  }
  const error = new Error(result?.error?.message || fallbackMessage);
  error.status = status;
  return error;
}

function safeFileName(title) {
  return title
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 120) || "Untitled story";
}
