export const MAX_STORY_FILE_BYTES = 500_000;
export const MAX_SCENES_PER_STORY = 40;
export const MAX_SCENE_PROMPT_LENGTH = 10_000;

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
  if (!Array.isArray(value.scenes) || value.scenes.length > MAX_SCENES_PER_STORY) {
    return `Add no more than ${MAX_SCENES_PER_STORY} scenes to a story.`;
  }
  for (const [index, scene] of value.scenes.entries()) {
    if (!scene || typeof scene !== "object" || Array.isArray(scene)) {
      return `Scene ${index + 1} is invalid.`;
    }
    if (typeof scene.title !== "string" || !scene.title.trim() || scene.title.trim().length > 160) {
      return `Scene ${index + 1} needs a title of 160 characters or fewer.`;
    }
    if (typeof scene.prompt !== "string" || scene.prompt.length > MAX_SCENE_PROMPT_LENGTH) {
      return `Scene ${index + 1} prompt must be ${MAX_SCENE_PROMPT_LENGTH} characters or fewer.`;
    }
  }
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > MAX_STORY_FILE_BYTES) {
    return "The story document is too large to save.";
  }
  return null;
}

export function normalizeContentStory(value) {
  return {
    version: 1,
    title: value.title.trim(),
    summary: value.summary,
    scenes: value.scenes.map((scene) => ({
      title: scene.title.trim(),
      prompt: scene.prompt,
    })),
  };
}
