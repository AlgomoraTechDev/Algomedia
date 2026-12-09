export const YOUTUBE_CATEGORIES = [
  { id: "1", title: "Film & Animation" },
  { id: "2", title: "Autos & Vehicles" },
  { id: "10", title: "Music" },
  { id: "15", title: "Pets & Animals" },
  { id: "17", title: "Sports" },
  { id: "19", title: "Travel & Events" },
  { id: "20", title: "Gaming" },
  { id: "22", title: "People & Blogs" },
  { id: "23", title: "Comedy" },
  { id: "24", title: "Entertainment" },
  { id: "25", title: "News & Politics" },
  { id: "26", title: "Howto & Style" },
  { id: "27", title: "Education" },
  { id: "28", title: "Science & Technology" },
  { id: "29", title: "Nonprofits & Activism" },
];

export const DEFAULT_YOUTUBE_CATEGORY_ID = "22";
export const MAX_YOUTUBE_TAGS_LENGTH = 500;

export function parseYouTubeTags(input) {
  return input.split(",").map((tag) => tag.trim()).filter(Boolean);
}

export function isValidYouTubeTags(tags) {
  return Array.isArray(tags) &&
    tags.every((tag) => typeof tag === "string" && tag.trim() === tag && tag.length > 0) &&
    tags.join(",").length <= MAX_YOUTUBE_TAGS_LENGTH;
}

export function isValidYouTubeCategoryId(categoryId) {
  return YOUTUBE_CATEGORIES.some((category) => category.id === categoryId);
}

export function titleFromDriveFileName(name = "") {
  return name.replace(/\.[^.]+$/, "").replace(/[<>]/g, "").slice(0, 100).trim() || "Untitled video";
}
