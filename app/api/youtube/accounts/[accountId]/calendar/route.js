import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getDriveAccessToken, getDriveFileMetadata } from "../../../../../../lib/google/drive";
import { verifyContentSceneMedia } from "../../../../../../lib/google/drive-content";
import { getYouTubeAccessToken } from "../../../../../../lib/google/youtube";
import { getYouTubePlaylist } from "../../../../../../lib/google/youtube-playlists";
import { allocateYouTubeVideoTitles } from "../../../../../../lib/google/youtube-titles";
import { localDateTimeToDate } from "../../../../../../lib/scheduling/daily-slots";
import {
  DEFAULT_YOUTUBE_CATEGORY_ID,
  isValidYouTubeCategoryId,
  isValidYouTubeTags,
  titleFromDriveFileName,
} from "../../../../../../lib/youtube-metadata";

const MAX_VIDEO_BYTES = 524288000;
const MAX_TITLE_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 5000;

export async function GET(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { accountId } = await context.params;
  const month = new URL(request.url).searchParams.get("month") || "";
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match || Number(match[1]) < 1000) {
    return NextResponse.json({ error: "Provide a valid calendar month." }, { status: 400 });
  }

  const { data: account, error: accountError } = await supabase
    .from("youtube_accounts")
    .select("id,title,handle,timezone,schedule_times,drive_folder_name,default_description,default_made_for_kids,default_tags,default_category_id,default_video_title_prefix,next_video_title_number")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Channel not found." }, { status: 404 });

  let start;
  let end;
  try {
    start = localDateTimeToDate(`${match[1]}-${match[2]}-01`, "00:00", account.timezone);
    const nextMonth = new Date(Date.UTC(Number(match[1]), Number(match[2]), 1));
    end = localDateTimeToDate(
      `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01`,
      "00:00",
      account.timezone,
    );
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const { data: posts, error: postsError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,account_id,drive_file_id,video_name,title,description,tags,category_id,scheduled_at,status,youtube_video_id,error_message,published_at,created_at,manually_scheduled,made_for_kids,playlist_id,playlist_title,playlist_item_id,content_story_file_id,content_scene_id")
    .eq("account_id", account.id)
    .or(
      `and(scheduled_at.gte.${start.toISOString()},scheduled_at.lt.${end.toISOString()}),and(published_at.gte.${start.toISOString()},published_at.lt.${end.toISOString()})`,
    )
    .order("scheduled_at", { ascending: true });
  if (postsError) throw postsError;
  return NextResponse.json({ account, posts: posts || [] });
}

export async function POST(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { accountId } = await context.params;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body?.date !== "string" ||
    typeof body?.time !== "string" ||
    typeof body?.driveFileId !== "string" ||
    !body.driveFileId.trim() ||
    (body.title !== undefined &&
      body.title !== null &&
      (typeof body.title !== "string" ||
        body.title.trim().length > MAX_TITLE_LENGTH ||
        /[<>]/.test(body.title))) ||
    (body.madeForKids !== undefined &&
      body.madeForKids !== null &&
      typeof body.madeForKids !== "boolean") ||
    (body.playlistId !== undefined &&
      body.playlistId !== null &&
      (typeof body.playlistId !== "string" ||
        !body.playlistId.trim() ||
        body.playlistId.trim().length > 128)) ||
    (body.tags !== undefined && !isValidYouTubeTags(body.tags)) ||
    (body.categoryId !== undefined && !isValidYouTubeCategoryId(body.categoryId)) ||
    (body.descriptionOverride !== undefined && body.descriptionOverride !== null &&
      (typeof body.descriptionOverride !== "string" || body.descriptionOverride.length > MAX_DESCRIPTION_LENGTH))
  ) {
    return NextResponse.json(
      { error: "Choose a video and valid upload details. Titles are optional (up to 100 characters); descriptions are limited to 5,000 characters and tags to 500 characters." },
      { status: 400 },
    );
  }

  const { data: account, error: accountError } = await supabase
    .from("youtube_accounts")
    .select("id,timezone,schedule_times,default_made_for_kids,default_tags,default_category_id,default_video_title_prefix")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Channel not found." }, { status: 404 });
  const madeForKids = typeof body.madeForKids === "boolean"
    ? body.madeForKids
    : account.default_made_for_kids;
  if (typeof madeForKids !== "boolean") {
    return NextResponse.json(
      { error: "Choose an audience declaration for this video or set a channel default in YouTube upload settings." },
      { status: 400 },
    );
  }
  const tags = body.tags ?? account.default_tags ?? [];
  const categoryId = body.categoryId ?? account.default_category_id ?? DEFAULT_YOUTUBE_CATEGORY_ID;
  if (!isValidYouTubeTags(tags) || !isValidYouTubeCategoryId(categoryId)) {
    return NextResponse.json({ error: "The channel has invalid upload defaults. Update its YouTube upload settings." }, { status: 409 });
  }
  let playlist = null;
  if (body.playlistId) {
    try {
      const youtubeToken = await getYouTubeAccessToken(account.id);
      playlist = await getYouTubePlaylist(youtubeToken, body.playlistId.trim());
    } catch (error) {
      console.error("Could not verify the selected YouTube playlist.", error);
      return NextResponse.json(
        {
          error:
            error.status === 403
              ? "Reconnect this YouTube channel to authorize playlist access."
              : "Could not verify the selected YouTube playlist.",
        },
        { status: error.status === 403 ? 403 : 502 },
      );
    }
    if (!playlist) {
      return NextResponse.json(
        { error: "Choose a playlist that belongs to this YouTube channel." },
        { status: 400 },
      );
    }
  }
  if (!(account.schedule_times || []).some((time) => time.slice(0, 5) === body.time)) {
    return NextResponse.json({ error: "Choose one of this channel’s configured posting times." }, { status: 400 });
  }

  let scheduledAt;
  try {
    scheduledAt = localDateTimeToDate(body.date, body.time, account.timezone);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (scheduledAt.getTime() <= Date.now()) {
    return NextResponse.json({ error: "Choose a future date and posting time." }, { status: 400 });
  }

  const { data: occupied, error: occupiedError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id")
    .eq("account_id", account.id)
    .eq("scheduled_at", scheduledAt.toISOString())
    .in("status", ["queued", "processing", "published"])
    .limit(1)
    .maybeSingle();
  if (occupiedError) throw occupiedError;
  if (occupied) return NextResponse.json({ error: "That posting time is already used for this channel." }, { status: 409 });

  let metadata;
  let driveToken;
  try {
    driveToken = await getDriveAccessToken(user.id);
    metadata = await getDriveFileMetadata(driveToken, body.driveFileId.trim());
  } catch (error) {
    return NextResponse.json({ error: error.message || "Could not access the selected Drive video." }, { status: 502 });
  }
  if (body.contentStoryFileId !== undefined || body.contentSceneId !== undefined) {
    if (
      typeof body.contentStoryFileId !== "string" ||
      typeof body.contentSceneId !== "string"
    ) {
      return NextResponse.json({ error: "Choose a valid saved story and scene." }, { status: 400 });
    }
    try {
      await verifyContentSceneMedia(
        driveToken,
        body.contentStoryFileId,
        body.contentSceneId,
        "youtube",
        account.id,
        [body.driveFileId.trim()],
      );
    } catch (error) {
      return NextResponse.json({ error: error.message }, { status: error.status || 400 });
    }
  }
  if (metadata.trashed || !metadata.mimeType?.startsWith("video/")) {
    return NextResponse.json({ error: "Choose a video file that is still available in Google Drive." }, { status: 400 });
  }
  if (Number(metadata.size || 0) > MAX_VIDEO_BYTES) {
    return NextResponse.json({ error: "The video is larger than the 500 MB upload limit." }, { status: 400 });
  }

  const { data: existing, error: existingError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id")
    .eq("account_id", account.id)
    .eq("drive_file_id", metadata.id)
    .maybeSingle();
  if (existingError) throw existingError;
  if (existing) return NextResponse.json({ error: "This Drive video is already in this channel’s schedule." }, { status: 409 });

  const fallbackTitle = titleFromDriveFileName(metadata.name);
  const title = body.title?.trim()
    ? body.title.trim()
    : (
      await allocateYouTubeVideoTitles(
        supabase,
        account.id,
        account.default_video_title_prefix,
        1,
        [fallbackTitle],
      )
    )[0];
  const { data: post, error: insertError } = await supabase
    .from("scheduled_youtube_posts")
    .insert({
      account_id: account.id,
      user_id: user.id,
      drive_file_id: metadata.id,
      video_name: metadata.name,
      title,
      description: body.descriptionOverride ?? null,
      tags,
      category_id: categoryId,
      playlist_id: playlist?.id || null,
      playlist_title: playlist?.snippet?.title || null,
      made_for_kids: madeForKids,
      scheduled_at: scheduledAt.toISOString(),
      manually_scheduled: true,
      content_story_file_id: body.contentStoryFileId || null,
      content_scene_id: body.contentSceneId || null,
    })
    .select("id,scheduled_at")
    .single();
  if (insertError?.code === "23505") {
    return NextResponse.json({ error: "This Drive video is already in this channel’s schedule." }, { status: 409 });
  }
  if (insertError) throw insertError;
  return NextResponse.json({ id: post.id, scheduledAt: post.scheduled_at }, { status: 201 });
}
