import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import {
  DEFAULT_YOUTUBE_CATEGORY_ID,
  isValidYouTubeCategoryId,
  isValidYouTubeTags,
} from "../../../../../lib/youtube-metadata";

export async function PATCH(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { accountId } = await context.params;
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
  if (Object.hasOwn(body, "defaultDescription")) {
    if (typeof body.defaultDescription !== "string" || body.defaultDescription.length > 5000) {
      return NextResponse.json({ error: "The default description must be 5,000 characters or fewer." }, { status: 400 });
    }
    changes.default_description = body.defaultDescription;
  }
  if (Object.hasOwn(body, "defaultMadeForKids")) {
    if (body.defaultMadeForKids !== null && typeof body.defaultMadeForKids !== "boolean") {
      return NextResponse.json({ error: "Choose a valid default audience declaration." }, { status: 400 });
    }
    changes.default_made_for_kids = body.defaultMadeForKids;
  }
  if (Object.hasOwn(body, "defaultTags")) {
    if (!isValidYouTubeTags(body.defaultTags)) {
      return NextResponse.json({ error: "Default tags must be comma-separated entries totaling no more than 500 characters." }, { status: 400 });
    }
    changes.default_tags = body.defaultTags;
  }
  if (Object.hasOwn(body, "defaultCategoryId")) {
    if (!isValidYouTubeCategoryId(body.defaultCategoryId)) {
      return NextResponse.json({ error: "Choose a valid YouTube video category." }, { status: 400 });
    }
    changes.default_category_id = body.defaultCategoryId;
  }
  if (Object.hasOwn(body, "defaultVideoTitlePrefix")) {
    if (typeof body.defaultVideoTitlePrefix !== "string" || body.defaultVideoTitlePrefix.trim().length > 90) {
      return NextResponse.json({ error: "The common video title must be 90 characters or fewer." }, { status: 400 });
    }
    changes.default_video_title_prefix = body.defaultVideoTitlePrefix.trim();
  }
  if (!Object.keys(changes).length) {
    return NextResponse.json({ error: "Provide at least one upload default to save." }, { status: 400 });
  }
  changes.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from("youtube_accounts")
    .update(changes)
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("id,default_description,default_made_for_kids,default_tags,default_category_id,default_video_title_prefix,next_video_title_number")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Channel not found." }, { status: 404 });
  return NextResponse.json({
    defaultDescription: data.default_description,
    defaultMadeForKids: data.default_made_for_kids,
    defaultTags: data.default_tags,
    defaultCategoryId: data.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID,
    defaultVideoTitlePrefix: data.default_video_title_prefix || "",
    nextVideoTitleNumber: data.next_video_title_number || 1,
  });
}

export async function DELETE(_request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { accountId } = await context.params;
  const { data: processing, error: postsError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,status,upload_session_uri_encrypted")
    .eq("account_id", accountId)
    .or("status.eq.processing,upload_session_uri_encrypted.not.is.null")
    .limit(1);
  if (postsError) throw postsError;
  if (processing?.length) {
    return NextResponse.json({ error: "A YouTube upload is processing or needs recovery. Resolve it before disconnecting this channel." }, { status: 409 });
  }
  const { data, error } = await supabase
    .from("youtube_accounts")
    .delete()
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Channel not found." }, { status: 404 });
  return NextResponse.json({ disconnected: true });
}
