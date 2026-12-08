import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { createAdminClient } from "../../../../../lib/supabase/admin";
import { getNextAvailableDailySlot } from "../../../../../lib/scheduling/daily-slots";

const STORAGE_BUCKET = "instagram-media";

export async function PATCH(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { postId } = await context.params;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const changes = {};
  if (Object.hasOwn(body, "caption")) {
    if (body.caption !== null && typeof body.caption !== "string") {
      return NextResponse.json({ error: "Caption must be text or null." }, { status: 400 });
    }
    if (typeof body.caption === "string" && body.caption.length > 2200) {
      return NextResponse.json({ error: "Instagram captions are limited to 2,200 characters." }, { status: 400 });
    }
    const { data: captionPost, error: captionPostError } = await supabase
      .from("scheduled_posts")
      .select("status,instagram_accounts!inner(default_caption)")
      .eq("id", postId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (captionPostError) throw captionPostError;
    if (!captionPost) return NextResponse.json({ error: "Post not found." }, { status: 404 });
    if (captionPost.status === "processing" || captionPost.status === "published") {
      return NextResponse.json(
        { error: "Captions cannot be changed while a post is processing or after it is published." },
        { status: 409 },
      );
    }
    changes.caption =
      body.caption === captionPost.instagram_accounts.default_caption
        ? null
        : body.caption;
  }
  if (body.status === "queued") {
    const { data: post, error: postError } = await supabase
      .from("scheduled_posts")
      .select("id,account_id,status,instagram_accounts!inner(schedule_times,timezone)")
      .eq("id", postId)
      .eq("user_id", user.id)
      .single();
    if (postError) throw postError;
    if (post.status !== "failed") {
      return NextResponse.json(
        { error: "Only failed posts can be retried." },
        { status: 409 },
      );
    }

    const { data: occupiedPosts, error: occupiedPostsError } = await supabase
      .from("scheduled_posts")
      .select("scheduled_at")
      .eq("account_id", post.account_id)
      .in("status", ["queued", "processing", "published"]);
    if (occupiedPostsError) throw occupiedPostsError;

    const { error: mediaResetError } = await supabase
      .from("scheduled_post_media")
      .update({ storage_path: null, instagram_container_id: null })
      .eq("post_id", post.id);
    if (mediaResetError) throw mediaResetError;

    changes.status = "queued";
    changes.error_message = null;
    changes.scheduled_at = getNextAvailableDailySlot(
      new Date(),
      post.instagram_accounts.schedule_times,
      post.instagram_accounts.timezone,
      (occupiedPosts || []).map((item) => item.scheduled_at),
    ).toISOString();
    changes.retry_after = null;
    changes.claim_token = null;
    changes.claimed_at = null;
    changes.container_id = null;
    changes.instagram_media_id = null;
    changes.published_at = null;
  }
  if (Object.keys(changes).length === 0) {
    return NextResponse.json({ error: "No supported changes provided." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("scheduled_posts")
    .update(changes)
    .eq("id", postId)
    .eq("user_id", user.id)
    .select("id,status,caption,scheduled_at")
    .single();
  if (error) throw error;

  return NextResponse.json(data);
}

export async function DELETE(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { postId } = await context.params;
  const { data: post, error: postError } = await supabase
    .from("scheduled_posts")
    .select("id,status,media_storage_path")
    .eq("id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (postError) throw postError;
  if (!post) return NextResponse.json({ error: "Post not found." }, { status: 404 });
  if (post.status === "published") {
    return NextResponse.json(
      { error: "Published history is retained and cannot be deleted here." },
      { status: 409 },
    );
  }
  if (post.status !== "queued" && post.status !== "failed") {
    return NextResponse.json(
      { error: "A post cannot be deleted while it is processing." },
      { status: 409 },
    );
  }

  const { data: media, error: mediaError } = await supabase
    .from("scheduled_post_media")
    .select("storage_path")
    .eq("post_id", post.id);
  if (mediaError) throw mediaError;

  const { data: deletedPost, error: deleteError } = await supabase
    .from("scheduled_posts")
    .delete()
    .eq("id", post.id)
    .eq("user_id", user.id)
    .in("status", ["queued", "failed"])
    .select("id")
    .maybeSingle();
  if (deleteError) throw deleteError;
  if (!deletedPost) {
    return NextResponse.json(
      { error: "The post changed while you were deleting it. Refresh and try again." },
      { status: 409 },
    );
  }

  const paths = [
    post.media_storage_path,
    ...(media || []).map((item) => item.storage_path),
  ].filter(Boolean);
  if (paths.length > 0) {
    const { error: cleanupError } = await createAdminClient()
      .storage.from(STORAGE_BUCKET)
      .remove(paths);
    if (cleanupError) {
      console.error("Post deleted, but temporary media cleanup failed.", cleanupError);
      return NextResponse.json({
        deleted: true,
        cleanupWarning:
          "The scheduled post was removed, but a temporary media file could not be cleaned up.",
      });
    }
  }

  return NextResponse.json({ deleted: true });
}
