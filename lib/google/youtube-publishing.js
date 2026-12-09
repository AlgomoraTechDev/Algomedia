import "server-only";
import { decryptToken, encryptToken } from "../crypto/tokens";
import { getDriveAccessToken } from "./drive";
import { getYouTubeAccessToken } from "./youtube";
import { ensureYouTubePlaylistItem } from "./youtube-playlists";
import { DEFAULT_YOUTUBE_CATEGORY_ID } from "../youtube-metadata";

const MAX_VIDEO_BYTES = 524288000;
const CHUNK_BYTES = 8 * 1024 * 1024;

export async function processYouTubeClaim(supabase, claim) {
  const { data: post, error } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,user_id,account_id,drive_file_id,video_name,title,description,tags,category_id,scheduled_at,status,made_for_kids,playlist_id,playlist_item_id,youtube_video_id,upload_session_uri_encrypted,youtube_accounts!inner(youtube_channel_id,default_description)")
    .eq("id", claim.post_id)
    .single();
  if (error) throw error;

  const accessToken = await getYouTubeAccessToken(post.account_id);
  if (post.youtube_video_id) {
    await ensurePlaylistMembership(supabase, post, claim, accessToken);
    return checkYouTubeStatus(supabase, post, claim, accessToken);
  }
  if (typeof post.made_for_kids !== "boolean") {
    throw new Error("Choose whether this video is made for kids before it can be uploaded.");
  }
  return uploadYouTubeVideo(supabase, post, claim, accessToken);
}

async function uploadYouTubeVideo(supabase, post, claim, youtubeToken) {
  const driveToken = await getDriveAccessToken(post.user_id);
  const driveResponse = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(post.drive_file_id)}?alt=media`,
    { headers: { Authorization: `Bearer ${driveToken}` }, cache: "no-store" },
  );
  if (!driveResponse.ok) {
    throw new Error(`The scheduled video “${post.video_name}” is missing from Google Drive or Algomedia no longer has access (HTTP ${driveResponse.status}).`);
  }
  const contentType = (driveResponse.headers.get("content-type") || "video/mp4").split(";")[0];
  const contentLength = Number(driveResponse.headers.get("content-length") || 0);
  if (!contentType.startsWith("video/")) throw new Error("The selected Drive file is not a video.");
  if (contentLength > MAX_VIDEO_BYTES) throw new Error("The video is larger than the 500 MB upload limit.");
  const bytes = Buffer.from(await driveResponse.arrayBuffer());
  if (bytes.length > MAX_VIDEO_BYTES) throw new Error("The video is larger than the 500 MB upload limit.");
  if (!bytes.length) throw new Error("The selected Drive video is empty.");

  let uploadUri = post.upload_session_uri_encrypted
    ? decryptToken(post.upload_session_uri_encrypted)
    : null;
  let offset = 0;
  if (uploadUri) {
    const status = await getUploadProgress(uploadUri, youtubeToken, bytes.length);
    if (status.video) return saveUploadedVideo(supabase, post, claim, status.video.id);
    if (status.expired) uploadUri = null;
    else offset = status.offset;
  }

  if (!uploadUri) {
    uploadUri = await startUploadSession(post, youtubeToken, contentType, bytes.length);
    const { data: saved, error: saveError } = await supabase
      .from("scheduled_youtube_posts")
      .update({ upload_session_uri_encrypted: encryptToken(uploadUri), updated_at: new Date().toISOString() })
      .eq("id", post.id)
      .eq("claim_token", claim.claim_id)
      .select("id")
      .maybeSingle();
    if (saveError) throw saveError;
    if (!saved) throw new Error("Could not save the YouTube upload session.");
  }

  for (let start = offset; start < bytes.length;) {
    const end = Math.min(start + CHUNK_BYTES, bytes.length) - 1;
    let response;
    try {
      response = await fetch(uploadUri, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${youtubeToken}`,
          "Content-Type": contentType,
          "Content-Length": String(end - start + 1),
          "Content-Range": `bytes ${start}-${end}/${bytes.length}`,
        },
        body: bytes.subarray(start, end + 1),
        cache: "no-store",
      });
    } catch (error) {
      throw transientError(`The YouTube upload connection was interrupted: ${error.message}`);
    }

    if (response.status === 308) {
      const range = response.headers.get("range");
      const received = range && /bytes=0-(\d+)/i.exec(range);
      const nextOffset = received ? Number(received[1]) + 1 : 0;
      if (nextOffset <= start) throw transientError("YouTube has not confirmed the latest upload chunk yet.");
      start = nextOffset;
      continue;
    }
    if (response.status === 200 || response.status === 201) {
      const result = await response.json();
      if (!result.id) throw new Error("YouTube completed the upload without returning a video ID.");
      return saveUploadedVideo(supabase, post, claim, result.id);
    }
    const message = await responseError(response);
    if (response.status === 429 || response.status >= 500) throw transientError(message);
    throw new Error(message);
  }

  throw transientError("YouTube has not confirmed the uploaded video yet.");
}

async function startUploadSession(post, accessToken, contentType, byteLength) {
  const metadata = {
    snippet: {
      title: post.title,
      description: post.description ?? post.youtube_accounts.default_description ?? "",
      tags: post.tags || [],
      categoryId: post.category_id || DEFAULT_YOUTUBE_CATEGORY_ID,
    },
    status: {
      privacyStatus: "private",
      publishAt: new Date(post.scheduled_at).toISOString(),
      selfDeclaredMadeForKids: post.made_for_kids,
    },
  };
  const url = new URL("https://www.googleapis.com/upload/youtube/v3/videos");
  url.search = new URLSearchParams({ uploadType: "resumable", part: "snippet,status" }).toString();
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": contentType,
      "X-Upload-Content-Length": String(byteLength),
    },
    body: JSON.stringify(metadata),
    cache: "no-store",
  });
  if (!response.ok) {
    const message = await responseError(response);
    if (response.status === 429 || response.status >= 500) throw transientError(message);
    throw new Error(message);
  }
  const location = response.headers.get("location");
  if (!location) throw new Error("YouTube did not return an upload session URL.");
  return location;
}

async function getUploadProgress(uploadUri, accessToken, totalBytes) {
  let response;
  try {
    response = await fetch(uploadUri, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Length": "0",
        "Content-Range": `bytes */${totalBytes}`,
      },
      cache: "no-store",
    });
  } catch (error) {
    throw transientError(`Could not check YouTube upload progress: ${error.message}`);
  }
  if (response.status === 200 || response.status === 201) {
    const video = await response.json();
    return { video, offset: totalBytes };
  }
  if (response.status === 308) {
    const range = response.headers.get("range");
    const received = range && /bytes=0-(\d+)/i.exec(range);
    return { offset: received ? Number(received[1]) + 1 : 0 };
  }
  if (response.status === 404 || response.status === 410) return { expired: true, offset: 0 };
  const message = await responseError(response);
  if (response.status === 429 || response.status >= 500) throw transientError(message);
  throw new Error(message);
}

async function saveUploadedVideo(supabase, post, claim, videoId) {
  const { data, error } = await supabase
    .from("scheduled_youtube_posts")
    .update({
      status: "processing",
      youtube_video_id: videoId,
      upload_session_uri_encrypted: null,
      retry_after: new Date(Date.now() + 120_000).toISOString(),
      claim_token: null,
      claimed_at: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Could not save the uploaded YouTube video.");
  return { postId: post.id, platform: "youtube", status: "processing", youtubeVideoId: videoId };
}

async function ensurePlaylistMembership(supabase, post, claim, accessToken) {
  if (!post.playlist_id || post.playlist_item_id) return;
  const playlistItemId = await ensureYouTubePlaylistItem(
    accessToken,
    post.playlist_id,
    post.youtube_video_id,
  );
  const { data, error } = await supabase
    .from("scheduled_youtube_posts")
    .update({ playlist_item_id: playlistItemId, updated_at: new Date().toISOString() })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Could not save the YouTube playlist assignment.");
}

async function checkYouTubeStatus(supabase, post, claim, accessToken) {
  const url = new URL("https://youtube.googleapis.com/youtube/v3/videos");
  url.search = new URLSearchParams({ part: "status", id: post.youtube_video_id }).toString();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || "Could not check YouTube video status.");
  const video = result.items?.[0];
  if (!video) throw new Error("YouTube could not find the uploaded video.");
  if (["failed", "rejected", "deleted"].includes(video.status?.uploadStatus)) {
    const reason = video.status.failureReason || video.status.rejectionReason;
    throw new Error(`YouTube could not publish this video${reason ? `: ${reason}` : "."}`);
  }

  if (video.status?.privacyStatus === "public") {
    const { error } = await supabase
      .from("scheduled_youtube_posts")
      .update({ status: "published", published_at: new Date().toISOString(), retry_after: null, claim_token: null, claimed_at: null, error_message: null, updated_at: new Date().toISOString() })
      .eq("id", post.id)
      .eq("claim_token", claim.claim_id);
    if (error) throw error;
    return { postId: post.id, platform: "youtube", status: "published" };
  }

  const publishedTime = new Date(post.scheduled_at).getTime();
  const retryAfter = video.status?.uploadStatus === "processed" && publishedTime > Date.now()
    ? new Date(publishedTime)
    : new Date(Date.now() + 60_000);
  const { error } = await supabase
    .from("scheduled_youtube_posts")
    .update({ retry_after: retryAfter.toISOString(), claim_token: null, claimed_at: null, updated_at: new Date().toISOString() })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id);
  if (error) throw error;
  return { postId: post.id, platform: "youtube", status: "processing" };
}

export async function deferYouTubeClaim(supabase, claim, error) {
  const { error: updateError } = await supabase
    .from("scheduled_youtube_posts")
    .update({ retry_after: new Date(Date.now() + 60_000).toISOString(), claim_token: null, claimed_at: null, error_message: error.message.slice(0, 1000), updated_at: new Date().toISOString() })
    .eq("id", claim.post_id)
    .eq("claim_token", claim.claim_id);
  if (updateError) throw updateError;
}

export async function failYouTubeClaim(supabase, claim, error) {
  const { error: updateError } = await supabase
    .from("scheduled_youtube_posts")
    .update({ status: "failed", error_message: error.message.slice(0, 1000), claim_token: null, claimed_at: null, retry_after: null, updated_at: new Date().toISOString() })
    .eq("id", claim.post_id)
    .eq("claim_token", claim.claim_id);
  if (updateError) throw updateError;
}

async function responseError(response) {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text);
    return parsed.error?.message || parsed.error?.errors?.[0]?.message || `YouTube API returned HTTP ${response.status}.`;
  } catch {
    return text || `YouTube API returned HTTP ${response.status}.`;
  }
}

function transientError(message) {
  const error = new Error(message);
  error.transient = true;
  return error;
}
