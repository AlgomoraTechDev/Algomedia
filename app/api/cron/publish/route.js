import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDriveAccessToken } from "../../../../lib/google/drive";
import { getInstagramAccessToken } from "../../../../lib/meta/access-token";
import { metaGet, metaPost } from "../../../../lib/meta/graph";
import {
  deferYouTubeClaim,
  failYouTubeClaim,
  processYouTubeClaim,
} from "../../../../lib/google/youtube-publishing";
import { createAdminClient } from "../../../../lib/supabase/admin";

const STORAGE_BUCKET = "instagram-media";
const SIGNED_URL_SECONDS = 24 * 60 * 60;
const MAX_VIDEO_BYTES = 524288000;

export const maxDuration = 300;

export async function POST(request) {
  const expectedSecret = process.env.CRON_SECRET;
  const suppliedSecret = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!isValidSecret(expectedSecret, suppliedSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const supabase = createAdminClient();
  const { data: claims, error } = await supabase.rpc(
    "claim_due_instagram_posts",
    { batch_size: 1 },
  );
  if (error) throw error;

  const results = [];
  for (const claim of claims || []) {
    try {
      results.push(await processClaim(supabase, claim));
    } catch (processingError) {
      await markFailed(supabase, claim, processingError);
      results.push({ postId: claim.post_id, status: "failed" });
    }
  }

  const { data: youtubeClaims, error: youtubeClaimError } = await supabase.rpc(
    "claim_due_youtube_posts",
    { batch_size: 1 },
  );
  if (youtubeClaimError) throw youtubeClaimError;
  for (const claim of youtubeClaims || []) {
    try {
      results.push(await processYouTubeClaim(supabase, claim));
    } catch (processingError) {
      if (processingError.transient) {
        await deferYouTubeClaim(supabase, claim, processingError);
        results.push({ postId: claim.post_id, platform: "youtube", status: "processing" });
      } else {
        await failYouTubeClaim(supabase, claim, processingError);
        results.push({ postId: claim.post_id, platform: "youtube", status: "failed" });
      }
    }
  }

  return NextResponse.json({ processed: results.length, results });
}

async function processClaim(supabase, claim) {
  const { data: post, error: postError } = await supabase
    .from("scheduled_posts")
    .select(
      "id,user_id,account_id,drive_file_id,video_name,caption,status,container_id,media_storage_path,instagram_accounts!inner(instagram_user_id,default_caption),media_items:scheduled_post_media(id,drive_file_id,media_name,mime_type,position,storage_path,instagram_container_id)",
    )
    .eq("id", claim.post_id)
    .single();
  if (postError) throw postError;

  const accessToken = await getInstagramAccessToken(post.account_id);

  if (post.container_id) {
    return pollContainer(supabase, post, claim, accessToken);
  }

  if (post.media_items?.length) {
    return processSelectedMediaPost(supabase, post, claim, accessToken);
  }

  const driveAccessToken = await getDriveAccessToken(post.user_id);
  const videoResponse = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(post.drive_file_id)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${driveAccessToken}` },
      cache: "no-store",
    },
  );

  if (!videoResponse.ok) {
    throw new Error(
      `The scheduled video "${post.video_name}" is missing from Google Drive or Algomedia no longer has access (HTTP ${videoResponse.status}). Reconnect Drive or replace the file.`,
    );
  }

  const contentLength = Number(videoResponse.headers.get("content-length") || 0);
  if (contentLength > MAX_VIDEO_BYTES) {
    throw new Error("The video is larger than the 500 MB upload limit.");
  }

  const contentType = videoResponse.headers.get("content-type") || "video/mp4";
  if (!contentType.startsWith("video/")) {
    throw new Error("The selected Drive file is not a video.");
  }

  const videoBytes = Buffer.from(await videoResponse.arrayBuffer());
  if (videoBytes.length > MAX_VIDEO_BYTES) {
    throw new Error("The video is larger than the 500 MB upload limit.");
  }

  const storagePath = `${post.user_id}/${post.account_id}/${post.id}`;
  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, videoBytes, {
      contentType,
      upsert: true,
    });
  if (uploadError) throw uploadError;

  const { data: signedUrlData, error: signedUrlError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_SECONDS);
  if (signedUrlError) throw signedUrlError;

  const videoUrl = new URL(
    signedUrlData.signedUrl,
    process.env.NEXT_PUBLIC_SUPABASE_URL,
  ).toString();
  const container = await metaPost(
    `/${post.instagram_accounts.instagram_user_id}/media`,
    accessToken,
    {
      media_type: "REELS",
      video_url: videoUrl,
      caption: post.caption ?? post.instagram_accounts.default_caption ?? "",
      share_to_feed: "true",
    },
  );

  const { error: updateError } = await supabase
    .from("scheduled_posts")
    .update({
      status: "processing",
      container_id: container.id,
      media_storage_path: storagePath,
      retry_after: new Date(Date.now() + 60_000).toISOString(),
      claim_token: null,
      claimed_at: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id);
  if (updateError) throw updateError;

  return { postId: post.id, status: "processing" };
}

async function processSelectedMediaPost(supabase, post, claim, accessToken) {
  const media = [...post.media_items].sort((left, right) => left.position - right.position);
  const driveAccessToken = await getDriveAccessToken(post.user_id);
  let totalBytes = media.reduce(
    (total, item) => total + (item.storage_path ? Number(item.size_bytes) || 0 : 0),
    0,
  );
  if (totalBytes > MAX_VIDEO_BYTES) {
    throw new Error("The selected media exceed the 500 MB total per-post limit.");
  }

  for (const item of media) {
    if (item.storage_path) continue;

    const storagePath = `${post.user_id}/${post.account_id}/${post.id}/media-${item.position}`;
    const { data: savedItem, error: savePathError } = await supabase
      .from("scheduled_post_media")
      .update({ storage_path: storagePath })
      .eq("id", item.id)
      .eq("post_id", post.id)
      .select("id")
      .maybeSingle();
    if (savePathError) throw savePathError;
    if (!savedItem) throw new Error("Could not save the temporary media path.");

    const response = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(item.drive_file_id)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${driveAccessToken}` },
        cache: "no-store",
      },
    );
    if (!response.ok) {
      throw new Error(
        `The scheduled media "${item.media_name}" is missing from Google Drive or Algomedia no longer has access (HTTP ${response.status}). Reconnect Drive or replace the file.`,
      );
    }

    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > MAX_VIDEO_BYTES) {
      throw new Error(`"${item.media_name}" exceeds the 500 MB per-post limit.`);
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    totalBytes += bytes.length;
    if (totalBytes > MAX_VIDEO_BYTES) {
      throw new Error("The selected media exceed the 500 MB total per-post limit.");
    }

    const { data: sizedItem, error: sizeError } = await supabase
      .from("scheduled_post_media")
      .update({ size_bytes: bytes.length })
      .eq("id", item.id)
      .eq("post_id", post.id)
      .select("id")
      .maybeSingle();
    if (sizeError) throw sizeError;
    if (!sizedItem) throw new Error("Could not save the selected media size.");

    const contentType = response.headers.get("content-type")?.split(";")[0] || "";
    if (
      (item.mime_type === "image/jpeg" && contentType !== "image/jpeg") ||
      (item.mime_type.startsWith("video/") && !contentType.startsWith("video/"))
    ) {
      throw new Error(`"${item.media_name}" no longer has its selected media type.`);
    }

    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, bytes, {
        contentType: item.mime_type,
        upsert: true,
      });
    if (uploadError) throw uploadError;
    item.storage_path = storagePath;
    item.size_bytes = bytes.length;
  }

  const caption = post.caption ?? post.instagram_accounts.default_caption ?? "";
  if (media.length === 1) {
    const mediaUrl = await getStagedSignedUrl(supabase, media[0].storage_path);
    const container = await createMediaContainer(
      post,
      accessToken,
      media[0],
      mediaUrl,
      caption,
      false,
    );
    await saveProcessingContainer(supabase, post, claim, container.id);
    return { postId: post.id, status: "processing" };
  }

  for (const item of media) {
    if (item.instagram_container_id) continue;
    const mediaUrl = await getStagedSignedUrl(supabase, item.storage_path);
    const childContainer = await createMediaContainer(
      post,
      accessToken,
      item,
      mediaUrl,
      "",
      true,
    );
    const { data: savedItem, error: saveContainerError } = await supabase
      .from("scheduled_post_media")
      .update({ instagram_container_id: childContainer.id })
      .eq("id", item.id)
      .eq("post_id", post.id)
      .select("id")
      .maybeSingle();
    if (saveContainerError) throw saveContainerError;
    if (!savedItem) throw new Error("Could not save the Instagram carousel item.");
    item.instagram_container_id = childContainer.id;
  }

  for (const item of media) {
    const container = await metaGet(`/${item.instagram_container_id}`, accessToken, {
      fields: "status_code",
    });
    if (container.status_code === "IN_PROGRESS") {
      await deferClaim(supabase, post, claim);
      return { postId: post.id, status: "processing" };
    }
    if (container.status_code !== "FINISHED") {
      throw new Error(
        `Instagram could not process "${item.media_name}" for the carousel (${container.status_code || "unknown status"}).`,
      );
    }
  }

  const carousel = await metaPost(
    `/${post.instagram_accounts.instagram_user_id}/media`,
    accessToken,
    {
      media_type: "CAROUSEL",
      children: media.map((item) => item.instagram_container_id).join(","),
      caption,
    },
  );
  await saveProcessingContainer(supabase, post, claim, carousel.id);
  return { postId: post.id, status: "processing" };
}

async function createMediaContainer(post, accessToken, item, mediaUrl, caption, isCarouselItem) {
  const params = {
    ...(isCarouselItem ? { is_carousel_item: "true" } : { caption }),
  };
  if (item.mime_type === "image/jpeg") {
    params.image_url = mediaUrl;
  } else {
    params.media_type = isCarouselItem ? "VIDEO" : "REELS";
    params.video_url = mediaUrl;
    if (!isCarouselItem) params.share_to_feed = "true";
  }

  return metaPost(
    `/${post.instagram_accounts.instagram_user_id}/media`,
    accessToken,
    params,
  );
}

async function getStagedSignedUrl(supabase, storagePath) {
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(storagePath, SIGNED_URL_SECONDS);
  if (error) throw error;
  return new URL(data.signedUrl, process.env.NEXT_PUBLIC_SUPABASE_URL).toString();
}

async function saveProcessingContainer(supabase, post, claim, containerId) {
  const { data, error } = await supabase
    .from("scheduled_posts")
    .update({
      status: "processing",
      container_id: containerId,
      retry_after: new Date(Date.now() + 60_000).toISOString(),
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
  if (!data) throw new Error("Could not save the Instagram media container.");
}

async function deferClaim(supabase, post, claim) {
  const { data, error } = await supabase
    .from("scheduled_posts")
    .update({
      retry_after: new Date(Date.now() + 60_000).toISOString(),
      claim_token: null,
      claimed_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Could not schedule the next Instagram processing check.");
}

async function pollContainer(supabase, post, claim, accessToken) {
  const container = await metaGet(`/${post.container_id}`, accessToken, {
    fields: "status_code",
  });

  if (container.status_code === "IN_PROGRESS") {
    const { error } = await supabase
      .from("scheduled_posts")
      .update({
        retry_after: new Date(Date.now() + 60_000).toISOString(),
        claim_token: null,
        claimed_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", post.id)
      .eq("claim_token", claim.claim_id);
    if (error) throw error;
    return { postId: post.id, status: "processing" };
  }

  if (container.status_code !== "FINISHED") {
    throw new Error(`Instagram video processing ended with ${container.status_code || "an unknown status"}.`);
  }

  const published = await metaPost(
    `/${post.instagram_accounts.instagram_user_id}/media_publish`,
    accessToken,
    { creation_id: post.container_id },
  );

  const { error: updateError } = await supabase
    .from("scheduled_posts")
    .update({
      status: "published",
      instagram_media_id: published.id,
      published_at: new Date().toISOString(),
      retry_after: null,
      claim_token: null,
      claimed_at: null,
      error_message: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", post.id)
    .eq("claim_token", claim.claim_id);
  if (updateError) throw updateError;

  try {
    await cleanupTemporaryMedia(supabase, post);
  } catch (removeError) {
    console.error("Instagram post published, but temporary media cleanup failed.", removeError);
    return {
      postId: post.id,
      status: "published",
      cleanupWarning: true,
    };
  }

  return { postId: post.id, status: "published" };
}

async function cleanupTemporaryMedia(supabase, post) {
  const paths = [
    post.media_storage_path,
    ...(post.media_items || []).map((item) => item.storage_path),
  ].filter(Boolean);
  const uniquePaths = [...new Set(paths)];
  if (uniquePaths.length === 0) return;

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove(uniquePaths);
  if (error) throw error;
}

async function markFailed(supabase, claim, error) {
  const { data: post, error: postError } = await supabase
    .from("scheduled_posts")
    .select("id,media_storage_path,media_items:scheduled_post_media(storage_path)")
    .eq("id", claim.post_id)
    .eq("claim_token", claim.claim_id)
    .maybeSingle();
  if (postError) throw postError;

  const { error: updateError } = await supabase
    .from("scheduled_posts")
    .update({
      status: "failed",
      error_message: error.message.slice(0, 1000),
      claim_token: null,
      claimed_at: null,
      retry_after: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", claim.post_id)
    .eq("claim_token", claim.claim_id);
  if (updateError) throw updateError;

  if (post) await cleanupTemporaryMedia(supabase, post);
}

function isValidSecret(expected, supplied) {
  if (!expected || !supplied) return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return (
    expectedBytes.length === suppliedBytes.length &&
    timingSafeEqual(expectedBytes, suppliedBytes)
  );
}
