const CALENDAR_CACHE_TTL = 30_000;
const calendarEntries = new Map();

function cacheKey(platform, accountId, month) {
  return `${platform}:${accountId}:${month}`;
}

export async function getCalendarData(accountId, month, { force = false, platform = "instagram" } = {}) {
  const key = cacheKey(platform, accountId, month);
  const current = calendarEntries.get(key);

  if (!force && current?.data && current.expiresAt > Date.now()) {
    return current.data;
  }
  if (!force && current?.promise) return current.promise;

  const requestToken = Symbol(key);
  const promise = (async () => {
    const response = await fetch(
      `/api/${platform}/accounts/${encodeURIComponent(accountId)}/calendar?month=${month}`,
      { cache: "no-store" },
    );
    const responseText = await response.text();
    let result = {};
    if (responseText) {
      try {
        result = JSON.parse(responseText);
      } catch {
        if (response.ok) {
          throw new Error("The calendar endpoint returned an invalid response.");
        }
      }
    }
    if (!response.ok) {
      throw new Error(
        result.error || `Could not load this month (HTTP ${response.status}).`,
      );
    }
    if (!responseText) {
      throw new Error(
        `The calendar endpoint returned an empty response (HTTP ${response.status}). Check the deployment logs and apply the required Supabase migration.`,
      );
    }

    const data = { account: result.account, posts: result.posts || [] };
    if (calendarEntries.get(key)?.requestToken === requestToken) {
      calendarEntries.set(key, {
        data,
        expiresAt: Date.now() + CALENDAR_CACHE_TTL,
      });
    }
    return data;
  })().catch((error) => {
    if (calendarEntries.get(key)?.requestToken === requestToken) {
      calendarEntries.delete(key);
    }
    throw error;
  });

  calendarEntries.set(key, { promise, requestToken });
  return promise;
}

export function invalidateCalendarData(accountId, month) {
  for (const key of calendarEntries.keys()) {
    const [, entryAccountId, entryMonth] = key.split(":");
    if (
      (!accountId || accountId === entryAccountId) &&
      (!month || month === entryMonth)
    ) {
      calendarEntries.delete(key);
    }
  }
}

export function clearCalendarDataCache() {
  calendarEntries.clear();
}
