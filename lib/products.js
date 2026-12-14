import { isValidYouTubeCategoryId, isValidYouTubeTags } from "./youtube-metadata";

const MAX_TITLE_LENGTH = 160;
const MAX_CAPTION_LENGTH = 2200;
const MAX_DESCRIPTION_LENGTH = 5000;

export function validateProduct(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return "Provide valid product details.";
  }
  if (typeof value.title !== "string" || !value.title.trim() || value.title.trim().length > MAX_TITLE_LENGTH) {
    return "Enter a product title up to 160 characters.";
  }
  if (typeof value.outputDriveFileId !== "string" || !value.outputDriveFileId.trim()) {
    return "Render the combined video before saving this product.";
  }
  if (
    !Array.isArray(value.sourceClips) ||
    value.sourceClips.length !== 5 ||
    value.sourceClips.some((clip) =>
      !clip ||
      typeof clip.driveFileId !== "string" ||
      !clip.driveFileId.trim() ||
      typeof clip.name !== "string" ||
      !clip.name.trim(),
    ) ||
    new Set(value.sourceClips.map((clip) => clip.driveFileId)).size !== 5
  ) {
    return "A product must have five unique source clips.";
  }
  if (
    !Array.isArray(value.affiliateLinks) ||
    value.affiliateLinks.length !== 5 ||
    value.affiliateLinks.some((link) => !isSecureUrl(link))
  ) {
    return "Provide exactly five HTTPS affiliate links, one for each clip.";
  }
  if (value.caption !== undefined && (typeof value.caption !== "string" || value.caption.length > MAX_CAPTION_LENGTH)) {
    return "Instagram captions are limited to 2,200 characters.";
  }
  if (value.description !== undefined && (typeof value.description !== "string" || value.description.length > MAX_DESCRIPTION_LENGTH)) {
    return "YouTube descriptions are limited to 5,000 characters.";
  }
  if (value.tags !== undefined && !isValidYouTubeTags(value.tags)) {
    return "YouTube tags must be valid and total 500 characters or fewer.";
  }
  if (value.categoryId !== undefined && !isValidYouTubeCategoryId(value.categoryId)) {
    return "Choose a valid YouTube category.";
  }
  if (value.madeForKids !== undefined && value.madeForKids !== null && typeof value.madeForKids !== "boolean") {
    return "Choose whether this video is made for kids.";
  }
  if (value.scheduledPosts !== undefined && (
    !Array.isArray(value.scheduledPosts) ||
    value.scheduledPosts.some((entry) =>
      !entry ||
      !["instagram", "youtube"].includes(entry.platform) ||
      typeof entry.accountId !== "string" ||
      typeof entry.date !== "string" ||
      typeof entry.time !== "string" ||
      typeof entry.postId !== "string",
    )
  )) {
    return "Product schedule entries are invalid.";
  }
  return null;
}

export function normalizeProduct(value) {
  return {
    version: 1,
    title: value.title.trim(),
    outputDriveFileId: value.outputDriveFileId.trim(),
    outputDriveFileName: value.outputDriveFileName.trim(),
    sourceClips: value.sourceClips.map((clip) => ({
      driveFileId: clip.driveFileId.trim(),
      name: clip.name.trim(),
    })),
    affiliateLinks: value.affiliateLinks.map((link) => link.trim()),
    caption: value.caption?.trim() || "",
    description: value.description?.trim() || "",
    tags: value.tags || [],
    categoryId: value.categoryId || "22",
    madeForKids: typeof value.madeForKids === "boolean" ? value.madeForKids : null,
    scheduledPosts: value.scheduledPosts || [],
    createdAt: value.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function isSecureUrl(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
