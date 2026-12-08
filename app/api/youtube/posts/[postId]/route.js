import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";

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
  const { data: post, error: lookupError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,status")
    .eq("id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!post) return NextResponse.json({ error: "Scheduled video not found." }, { status: 404 });
  if (!(["queued", "failed"].includes(post.status))) {
    return NextResponse.json({ error: "Only queued or failed videos can be edited." }, { status: 409 });
  }

  const changes = {};
  if (Object.hasOwn(body, "title")) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 100 || /[<>]/.test(body.title)) {
      return NextResponse.json({ error: "Video title must be 1–100 characters." }, { status: 400 });
    }
    changes.title = body.title.trim();
  }
  if (Object.hasOwn(body, "description")) {
    if (body.description !== null && (typeof body.description !== "string" || body.description.length > 5000)) {
      return NextResponse.json({ error: "Video description must be 5,000 characters or fewer." }, { status: 400 });
    }
    changes.description = body.description;
  }
  if (body.status === "queued" && post.status === "failed") {
    changes.status = "queued";
    changes.error_message = null;
    changes.attempts = 0;
  }
  if (!Object.keys(changes).length) return NextResponse.json({ error: "No valid changes were provided." }, { status: 400 });
  changes.updated_at = new Date().toISOString();

  const { error: updateError } = await supabase
    .from("scheduled_youtube_posts")
    .update(changes)
    .eq("id", post.id)
    .eq("user_id", user.id);
  if (updateError) throw updateError;
  return NextResponse.json({ updated: true });
}

export async function DELETE(_request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { postId } = await context.params;
  const { data: post, error: lookupError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,status,upload_session_uri_encrypted")
    .eq("id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!post) return NextResponse.json({ error: "Scheduled video not found." }, { status: 404 });
  if (post.upload_session_uri_encrypted) {
    return NextResponse.json({ error: "This video has an upload session that needs recovery. Retry it before removing it." }, { status: 409 });
  }
  if (!["queued", "failed"].includes(post.status)) {
    return NextResponse.json({ error: "Only queued or failed videos can be removed." }, { status: 409 });
  }
  const { data, error } = await supabase
    .from("scheduled_youtube_posts")
    .delete()
    .eq("id", postId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Only queued or failed videos can be removed." }, { status: 409 });
  return NextResponse.json({ removed: true });
}
