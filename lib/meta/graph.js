import "server-only";

export function getMetaApiVersion() {
  return process.env.META_GRAPH_API_VERSION || "v27.0";
}

export function getMetaGraphUrl(path) {
  return `https://graph.facebook.com/${getMetaApiVersion()}/${path.replace(/^\/+/, "")}`;
}

export async function metaGet(path, accessToken, params = {}) {
  const url = new URL(getMetaGraphUrl(path));
  url.search = new URLSearchParams({
    ...params,
    access_token: accessToken,
  }).toString();

  const response = await fetch(url, { cache: "no-store" });
  const result = await response.json();
  if (!response.ok || result.error) {
    throw new Error(
      result.error?.message || result.error_message || "Instagram API request failed.",
    );
  }
  return result;
}

export async function metaPost(path, accessToken, params = {}) {
  const response = await fetch(getMetaGraphUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...params,
      access_token: accessToken,
    }),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok || result.error) {
    throw new Error(
      result.error?.message || result.error_message || "Instagram API request failed.",
    );
  }
  return result;
}
