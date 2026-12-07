import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDriveAccessToken } from "../../../../lib/google/drive";
import { getInstagramAccessToken } from "../../../../lib/meta/access-token";
import { metaGet, metaPost } from "../../../../lib/meta/graph";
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

  return NextResponse.json({ processed: results.length, results });
}

async function processClaim(supabase, claim) {
  const { data: post, error: postError } = await supabase
    .from("scheduled_posts")
    .select(
      "id,user_id,account_id,drive_file_id,video_name,caption,status,container_id,media_storage_path,instagram_accounts!inner(instagram_user_id)",
    )
    .eq("id", claim.post_id)
    .single();
  if (postError) throw postError;

  const accessToken = await getInstagramAccessToken(post.account_id);

  if (post.container_id) {
    return pollContainer(supabase, post, claim, accessToken);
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
    throw new Error(`Google Drive download failed (${videoResponse.status}).`);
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
      caption: post.caption || "",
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

  if (post.media_storage_path) {
    const { error: removeError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove([post.media_storage_path]);
    if (removeError) {
      console.error("Instagram post published, but temporary media cleanup failed.", removeError);
      return {
        postId: post.id,
        status: "published",
        cleanupWarning: true,
      };
    }
  }

  return { postId: post.id, status: "published" };
}

async function markFailed(supabase, claim, error) {
  const { data: post } = await supabase
    .from("scheduled_posts")
    .select("media_storage_path")
    .eq("id", claim.post_id)
    .eq("claim_token", claim.claim_id)
    .maybeSingle();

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

  if (post?.media_storage_path) {
    const { error: removeError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove([post.media_storage_path]);
    if (removeError) throw removeError;
  }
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
