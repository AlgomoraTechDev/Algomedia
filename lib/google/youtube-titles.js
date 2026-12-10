import "server-only";

export async function allocateYouTubeVideoTitles(supabase, accountId, prefix, count, fallbackTitles) {
  const cleanPrefix = typeof prefix === "string" ? prefix.trim() : "";
  if (!cleanPrefix) return fallbackTitles;

  if (!Number.isInteger(count) || count < 0 || fallbackTitles.length !== count) {
    throw new Error("Could not allocate YouTube titles for the requested video count.");
  }

  const titles = [];
  for (let offset = 0; offset < count; offset += 1000) {
    const batchSize = Math.min(1000, count - offset);
    const { data, error } = await supabase.rpc("allocate_youtube_title_numbers", {
      account_id_input: accountId,
      count_input: batchSize,
    });
    if (error) throw error;
    const allocation = Array.isArray(data) ? data[0] : data;
    if (
      !allocation ||
      !Number.isInteger(allocation.first_number) ||
      typeof allocation.title_prefix !== "string"
    ) {
      throw new Error("Could not allocate the next YouTube video title number.");
    }

    const batchFallbackTitles = fallbackTitles.slice(offset, offset + batchSize);
    if (!allocation.title_prefix.trim()) {
      titles.push(...batchFallbackTitles);
      continue;
    }
    batchFallbackTitles.forEach((_fallback, index) => {
      const number = allocation.first_number + index;
      const suffix = ` ${number}`;
      titles.push(
        `${allocation.title_prefix.slice(0, Math.max(1, 100 - suffix.length)).trimEnd()}${suffix}`,
      );
    });
  }
  return titles;
}
