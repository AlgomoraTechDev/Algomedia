import { randomUUID } from "node:crypto";
import {
  isValidYouTubeCategoryId,
  isValidYouTubeTags,
} from "./youtube-metadata";

export const MAX_STORY_FILE_BYTES = 500_000;
export const MAX_SCENES_PER_STORY = 40;
export const MAX_SCENE_PROMPT_LENGTH = 10_000;
export const MAX_STORY_TARGETS = 20;
export const MAX_STORY_CHARACTERS = 30;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FLOW_HOSTS = new Set(["labs.google", "flow.google.com"]);
const CHATGPT_HOSTS = new Set(["chatgpt.com", "chat.openai.com"]);
const CHARACTER_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function isAllowedHttpsUrl(value, hosts) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      hosts.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isCalendarDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function validateContentStory(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "Provide a valid story.";
  }
  if (typeof value.title !== "string" || !value.title.trim() || value.title.trim().length > 160) {
    return "Story title is required and must be 160 characters or fewer.";
  }
  if (typeof value.summary !== "string" || value.summary.length > 10_000) {
    return "Story description must be 10,000 characters or fewer.";
  }
  if (value.flowProjectUrl != null && value.flowProjectUrl !== "" &&
      !isAllowedHttpsUrl(value.flowProjectUrl, FLOW_HOSTS)) {
    return "Enter a valid Google Flow project URL.";
  }
  if (value.chatGptUrl != null && value.chatGptUrl !== "" &&
      !isAllowedHttpsUrl(value.chatGptUrl, CHATGPT_HOSTS)) {
    return "Enter a valid ChatGPT conversation URL.";
  }
  if (!Array.isArray(value.scenes) || value.scenes.length > MAX_SCENES_PER_STORY) {
    return `Add no more than ${MAX_SCENES_PER_STORY} scenes to a story.`;
  }
  if (value.characters !== undefined &&
      (!Array.isArray(value.characters) || value.characters.length > MAX_STORY_CHARACTERS)) {
    return `Add no more than ${MAX_STORY_CHARACTERS} characters to a story.`;
  }
  if (value.targets !== undefined &&
      (!Array.isArray(value.targets) || value.targets.length > MAX_STORY_TARGETS)) {
    return `Choose no more than ${MAX_STORY_TARGETS} target accounts.`;
  }

  const characterIds = new Set();
  for (const [index, character] of (value.characters || []).entries()) {
    if (
      !character ||
      typeof character !== "object" ||
      Array.isArray(character) ||
      typeof character.id !== "string" ||
      !UUID_PATTERN.test(character.id) ||
      characterIds.has(character.id) ||
      typeof character.name !== "string" ||
      !character.name.trim() ||
      character.name.trim().length > 120 ||
      typeof character.description !== "string" ||
      character.description.length > 2000
    ) {
      return `Character ${index + 1} needs a unique ID, a name, and a description within 2,000 characters.`;
    }
    characterIds.add(character.id);
    if (character.image != null && (
      typeof character.image !== "object" ||
      typeof character.image.driveFileId !== "string" ||
      !character.image.driveFileId.trim() ||
      typeof character.image.name !== "string" ||
      character.image.name.length > 255 ||
      typeof character.image.mimeType !== "string" ||
      !CHARACTER_IMAGE_TYPES.has(character.image.mimeType)
    )) {
      return `Character ${index + 1} needs a valid image from Google Drive.`;
    }
  }

  const sceneIds = new Set();
  for (const [index, scene] of value.scenes.entries()) {
    if (!scene || typeof scene !== "object" || Array.isArray(scene)) {
      return `Scene ${index + 1} is invalid.`;
    }
    if (scene.id !== undefined &&
        (typeof scene.id !== "string" || !UUID_PATTERN.test(scene.id) || sceneIds.has(scene.id))) {
      return `Scene ${index + 1} has an invalid or duplicate ID.`;
    }
    if (scene.id) sceneIds.add(scene.id);
    if (typeof scene.title !== "string" || !scene.title.trim() || scene.title.trim().length > 160) {
      return `Scene ${index + 1} needs a title of 160 characters or fewer.`;
    }
    if (typeof scene.prompt !== "string" || scene.prompt.length > MAX_SCENE_PROMPT_LENGTH) {
      return `Scene ${index + 1} prompt must be ${MAX_SCENE_PROMPT_LENGTH} characters or fewer.`;
    }
    if (scene.planningDate != null &&
        (typeof scene.planningDate !== "string" || !isCalendarDate(scene.planningDate))) {
      return `Scene ${index + 1} needs a valid planning date.`;
    }
    if (scene.characterIds !== undefined &&
        (!Array.isArray(scene.characterIds) ||
          scene.characterIds.some((id) => typeof id !== "string" || !UUID_PATTERN.test(id)))) {
      return `Scene ${index + 1} has invalid character selections.`;
    }
    if (scene.youtubeTitleOverrides !== undefined &&
        (!scene.youtubeTitleOverrides ||
          typeof scene.youtubeTitleOverrides !== "object" ||
          Array.isArray(scene.youtubeTitleOverrides))) {
      return `Scene ${index + 1} has invalid YouTube title overrides.`;
    }
    for (const [accountId, title] of Object.entries(scene.youtubeTitleOverrides || {})) {
      if (
        !UUID_PATTERN.test(accountId) ||
        typeof title !== "string" ||
        title.trim().length > 100 ||
        /[<>]/.test(title)
      ) {
        return `Scene ${index + 1} has an invalid YouTube title override.`;
      }
    }
    if (scene.mediaItems !== undefined &&
        (!Array.isArray(scene.mediaItems) || scene.mediaItems.length > 10)) {
      return `Scene ${index + 1} can have up to 10 Drive media files.`;
    }
    for (const media of scene.mediaItems || []) {
      if (
        !media ||
        typeof media !== "object" ||
        typeof media.driveFileId !== "string" ||
        !media.driveFileId.trim() ||
        typeof media.name !== "string" ||
        media.name.length > 255 ||
        typeof media.mimeType !== "string" ||
        (!media.mimeType.startsWith("image/") && !media.mimeType.startsWith("video/"))
      ) {
        return `Scene ${index + 1} has invalid Drive media.`;
      }
    }
  }

  for (const scene of value.scenes) {
    if ((scene.characterIds || []).some((id) => !characterIds.has(id))) {
      return "Scene character selections must refer to characters in this story.";
    }
  }

  const targetIds = new Set();
  const youtubeTargetIds = new Set();
  for (const [index, target] of (value.targets || []).entries()) {
    if (
      !target ||
      typeof target !== "object" ||
      !["instagram", "youtube"].includes(target.platform) ||
      typeof target.accountId !== "string" ||
      !UUID_PATTERN.test(target.accountId)
    ) {
      return `Target account ${index + 1} is invalid.`;
    }
    const key = `${target.platform}:${target.accountId}`;
    if (targetIds.has(key)) return "Each account can only be selected once for a story.";
    targetIds.add(key);
    if (target.platform === "youtube") youtubeTargetIds.add(target.accountId);
    if (target.platform === "instagram" &&
        (typeof target.caption !== "string" || target.caption.length > 2200)) {
      return `Instagram caption for target ${index + 1} must be 2,200 characters or fewer.`;
    }
    if (target.platform === "youtube") {
      if (target.descriptionOverride != null &&
          (typeof target.descriptionOverride !== "string" || target.descriptionOverride.length > 5000)) {
        return `YouTube description for target ${index + 1} must be 5,000 characters or fewer.`;
      }
      if (target.madeForKids != null && typeof target.madeForKids !== "boolean") {
        return `Choose a valid YouTube audience for target ${index + 1}.`;
      }
      if (target.tags !== undefined && !isValidYouTubeTags(target.tags)) {
        return `YouTube tags for target ${index + 1} must total 500 characters or fewer.`;
      }
      if (target.categoryId !== undefined && !isValidYouTubeCategoryId(target.categoryId)) {
        return `Choose a valid YouTube category for target ${index + 1}.`;
      }
      if (target.playlistId != null &&
          (typeof target.playlistId !== "string" || target.playlistId.length > 128)) {
        return `Choose a valid YouTube playlist for target ${index + 1}.`;
      }
    }
  }

  for (const scene of value.scenes) {
    if (Object.keys(scene.youtubeTitleOverrides || {}).some((id) => !youtubeTargetIds.has(id))) {
      return "YouTube title overrides must belong to selected YouTube targets.";
    }
  }

  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_STORY_FILE_BYTES) {
    return "The story document is too large to save.";
  }
  return null;
}

export function normalizeContentStory(value, previousStory = null) {
  const previousScenes = new Map(
    (previousStory?.scenes || []).filter((scene) => scene.id).map((scene) => [scene.id, scene]),
  );
  const now = new Date().toISOString();
  return {
    version: 3,
    title: value.title.trim(),
    summary: value.summary,
    flowProjectUrl: value.flowProjectUrl?.trim() || "",
    chatGptUrl: value.chatGptUrl?.trim() || "",
    characters: (value.characters || []).map((character) => ({
      id: character.id,
      name: character.name.trim(),
      description: character.description,
      image: character.image
        ? {
            driveFileId: character.image.driveFileId.trim(),
            name: character.image.name,
            mimeType: character.image.mimeType,
          }
        : null,
    })),
    targets: (value.targets || []).map((target) => target.platform === "instagram"
      ? {
          platform: "instagram",
          accountId: target.accountId,
          caption: target.caption || "",
        }
      : {
          platform: "youtube",
          accountId: target.accountId,
          descriptionOverride: target.descriptionOverride ?? null,
          madeForKids: typeof target.madeForKids === "boolean" ? target.madeForKids : null,
          tags: target.tags || [],
          categoryId: target.categoryId || "22",
          playlistId: target.playlistId || null,
        }),
    scenes: value.scenes.map((scene) => {
      const id = scene.id || randomUUID();
      const previous = previousScenes.get(id);
      const promptReadyAt = !scene.prompt.trim()
        ? null
        : previous?.prompt === scene.prompt
          ? previous.promptReadyAt || now
          : now;
      const mediaItems = (scene.mediaItems || []).map((media) => ({
        driveFileId: media.driveFileId.trim(),
        name: media.name,
        mimeType: media.mimeType,
      }));
      const mediaUnchanged = JSON.stringify(mediaItems) === JSON.stringify(previous?.mediaItems || []);
      return {
        id,
        title: scene.title.trim(),
        prompt: scene.prompt,
        planningDate: scene.planningDate || null,
        characterIds: scene.characterIds || [],
        youtubeTitleOverrides: scene.youtubeTitleOverrides || {},
        promptReadyAt,
        mediaItems,
        generatedAt: mediaItems.length
          ? mediaUnchanged
            ? previous.generatedAt || now
            : now
          : null,
      };
    }),
  };
}
