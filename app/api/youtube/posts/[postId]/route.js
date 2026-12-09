import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { getYouTubeAccessToken } from "../../../../../lib/google/youtube";
import { getYouTubePlaylist } from "../../../../../lib/google/youtube-playlists";
import {
  isValidYouTubeCategoryId,
  isValidYouTubeTags,
} from "../../../../../lib/youtube-metadata";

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
    .select("id,status,account_id,made_for_kids,playlist_id,playlist_title,upload_session_uri_encrypted,youtube_video_id")
    .eq("id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!post) return NextResponse.json({ error: "Scheduled video not found." }, { status: 404 });
  if (!(["queued", "failed"].includes(post.status))) {
    return NextResponse.json({ error: "Only queued or failed videos can be edited." }, { status: 409 });
  }

  const metadataFields = ["title", "description", "madeForKids", "tags", "categoryId"];
  if (post.youtube_video_id && metadataFields.some((field) => Object.hasOwn(body, field))) {
    return NextResponse.json(
      { error: "YouTube has already received this video. Edit its metadata in YouTube Studio." },
      { status: 409 },
    );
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
  if (Object.hasOwn(body, "madeForKids")) {
    if (typeof body.madeForKids !== "boolean") {
      return NextResponse.json({ error: "Choose whether this video is made for kids." }, { status: 400 });
    }
    if (post.upload_session_uri_encrypted && body.madeForKids !== post.made_for_kids) {
      changes.upload_session_uri_encrypted = null;
    }
    changes.made_for_kids = body.madeForKids;
  }
  if (Object.hasOwn(body, "tags")) {
    if (!isValidYouTubeTags(body.tags)) {
      return NextResponse.json({ error: "Tags must be comma-separated entries totaling no more than 500 characters." }, { status: 400 });
    }
    changes.tags = body.tags;
  }
  if (Object.hasOwn(body, "categoryId")) {
    if (!isValidYouTubeCategoryId(body.categoryId)) {
      return NextResponse.json({ error: "Choose a valid YouTube video category." }, { status: 400 });
    }
    changes.category_id = body.categoryId;
  }
  if (Object.hasOwn(body, "playlistId")) {
    if (body.playlistId !== null && typeof body.playlistId !== "string") {
      return NextResponse.json({ error: "Choose a valid playlist or select no playlist." }, { status: 400 });
    }
    const playlistId = typeof body.playlistId === "string" ? body.playlistId.trim() : "";
    if (playlistId.length > 128) {
      return NextResponse.json({ error: "Choose a valid playlist." }, { status: 400 });
    }
    if (post.youtube_video_id && playlistId !== (post.playlist_id || "")) {
      return NextResponse.json({ error: "A playlist cannot be changed after YouTube has received the video. Manage it in YouTube Studio." }, { status: 409 });
    }
    if (playlistId && playlistId !== post.playlist_id) {
      try {
        const accessToken = await getYouTubeAccessToken(post.account_id);
        const playlist = await getYouTubePlaylist(accessToken, playlistId);
        if (!playlist) {
          return NextResponse.json({ error: "Choose a playlist that belongs to this YouTube channel." }, { status: 400 });
        }
        changes.playlist_id = playlist.id;
        changes.playlist_title = playlist.snippet?.title || "Untitled playlist";
      } catch (error) {
        console.error("Could not verify the selected YouTube playlist.", error);
        return NextResponse.json(
          { error: error.status === 403 ? "Reconnect this YouTube channel to authorize playlist access." : "Could not verify the selected YouTube playlist." },
          { status: error.status === 403 ? 403 : 502 },
        );
      }
    } else if (!playlistId && post.playlist_id) {
      changes.playlist_id = null;
      changes.playlist_title = null;
    }
  }
  if (body.status === "queued" && post.status === "failed") {
    const madeForKids = Object.hasOwn(changes, "made_for_kids")
      ? changes.made_for_kids
      : post.made_for_kids;
    if (typeof madeForKids !== "boolean") {
      return NextResponse.json({ error: "Choose the audience declaration before retrying this video." }, { status: 400 });
    }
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
    .select("id,status,upload_session_uri_encrypted,youtube_video_id,playlist_item_id")
    .eq("id", postId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!post) return NextResponse.json({ error: "Scheduled video not found." }, { status: 404 });
  if (post.upload_session_uri_encrypted) {
    return NextResponse.json({ error: "This video has an upload session that needs recovery. Retry it before removing it." }, { status: 409 });
  }
  if (post.youtube_video_id || post.playlist_item_id) {
    return NextResponse.json({ error: "YouTube has already received this video. Remove or manage it in YouTube Studio instead." }, { status: 409 });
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
