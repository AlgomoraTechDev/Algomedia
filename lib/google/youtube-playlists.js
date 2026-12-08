import "server-only";

const API_BASE = "https://youtube.googleapis.com/youtube/v3";

export async function listYouTubePlaylists(accessToken) {
  const playlists = [];
  let pageToken = "";

  do {
    const url = new URL(`${API_BASE}/playlists`);
    url.search = new URLSearchParams({
      part: "snippet",
      mine: "true",
      maxResults: "50",
      ...(pageToken ? { pageToken } : {}),
    }).toString();
    const result = await youtubeRequest(url, accessToken);
    playlists.push(
      ...(result.items || []).map((playlist) => ({
        id: playlist.id,
        title: playlist.snippet?.title || "Untitled playlist",
      })),
    );
    pageToken = result.nextPageToken || "";
  } while (pageToken);

  return playlists;
}

export async function getYouTubePlaylist(accessToken, playlistId) {
  const url = new URL(`${API_BASE}/playlists`);
  url.search = new URLSearchParams({
    part: "snippet",
    id: playlistId,
    maxResults: "1",
  }).toString();
  const result = await youtubeRequest(url, accessToken);
  return result.items?.[0] || null;
}

export async function ensureYouTubePlaylistItem(accessToken, playlistId, videoId) {
  const listUrl = new URL(`${API_BASE}/playlistItems`);
  listUrl.search = new URLSearchParams({
    part: "id,snippet",
    playlistId,
    videoId,
    maxResults: "50",
  }).toString();
  const existing = await youtubeRequest(listUrl, accessToken);
  const existingItem = (existing.items || []).find(
    (item) => item.snippet?.resourceId?.videoId === videoId,
  );
  if (existingItem) return existingItem.id;

  const inserted = await youtubeRequest(`${API_BASE}/playlistItems?part=snippet`, accessToken, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      snippet: {
        playlistId,
        resourceId: {
          kind: "youtube#video",
          videoId,
        },
      },
    }),
  });
  return inserted.id;
}

async function youtubeRequest(url, accessToken, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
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
      if (response.ok) throw new Error("YouTube returned an invalid response.");
    }
  }
  if (!response.ok) {
    const error = new Error(
      result.error?.message || `YouTube API returned HTTP ${response.status}.`,
    );
    error.status = response.status;
    error.reason = result.error?.errors?.[0]?.reason || "";
    throw error;
  }
  return result;
}
