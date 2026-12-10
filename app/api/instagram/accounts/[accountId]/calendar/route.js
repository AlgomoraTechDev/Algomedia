import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import {
  getDriveAccessToken,
  getDriveFileMetadata,
} from "../../../../../../lib/google/drive";
import { verifyContentSceneMedia } from "../../../../../../lib/google/drive-content";
import { localDateTimeToDate } from "../../../../../../lib/scheduling/daily-slots";

const MAX_MEDIA_ITEMS = 10;
const MAX_POST_BYTES = 524288000;
const MAX_CAPTION_LENGTH = 2200;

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
    .from("instagram_accounts")
    .select("id,username,timezone,schedule_times,drive_folder_name,default_caption")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  let start;
  let end;
  try {
    const year = Number(match[1]);
    const monthNumber = Number(match[2]);
    start = localDateTimeToDate(
      `${match[1]}-${match[2]}-01`,
      "00:00",
      account.timezone,
    );
    const nextMonth = new Date(Date.UTC(year, monthNumber, 1));
    end = localDateTimeToDate(
      `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01`,
      "00:00",
      account.timezone,
    );
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const { data: posts, error: postsError } = await supabase
    .from("scheduled_posts")
    .select(
      "id,account_id,drive_file_id,video_name,caption,scheduled_at,status,error_message,published_at,created_at,media_storage_path,manually_scheduled,content_story_file_id,content_scene_id,media_items:scheduled_post_media(id,drive_file_id,media_name,mime_type,position,size_bytes,storage_path,instagram_container_id)",
    )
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

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  if (
    typeof body.date !== "string" ||
    typeof body.time !== "string" ||
    !Array.isArray(body.media) ||
    body.media.length < 1 ||
    body.media.length > MAX_MEDIA_ITEMS ||
    body.media.some(
      (item) =>
        !item ||
        typeof item.driveFileId !== "string" ||
        !item.driveFileId.trim(),
    ) ||
    new Set(body.media.map((item) => item.driveFileId?.trim())).size !==
      body.media.length ||
    (body.captionOverride !== undefined &&
      body.captionOverride !== null &&
      (typeof body.captionOverride !== "string" ||
        body.captionOverride.length > MAX_CAPTION_LENGTH))
  ) {
    return NextResponse.json(
      { error: "Choose 1–10 unique media files and provide a caption within 2,200 characters." },
      { status: 400 },
    );
  }

  const { data: account, error: accountError } = await supabase
    .from("instagram_accounts")
    .select("id,timezone,schedule_times,default_caption")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  const scheduleTimes = (account.schedule_times || []).map((time) => time.slice(0, 5));
  if (!scheduleTimes.includes(body.time)) {
    return NextResponse.json(
      { error: "Choose one of this account’s configured posting times." },
      { status: 400 },
    );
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

  const { data: occupiedSlot, error: slotError } = await supabase
    .from("scheduled_posts")
    .select("id")
    .eq("account_id", account.id)
    .eq("scheduled_at", scheduledAt.toISOString())
    .in("status", ["queued", "processing", "published"])
    .limit(1)
    .maybeSingle();
  if (slotError) throw slotError;
  if (occupiedSlot) {
    return NextResponse.json(
      { error: "That posting time is already used for this account." },
      { status: 409 },
    );
  }

  let accessToken;
  try {
    accessToken = await getDriveAccessToken(user.id);
  } catch (error) {
    console.error("Could not access Drive while scheduling media.", error);
    return NextResponse.json(
      { error: "Could not access Google Drive. Reconnect Drive and try again." },
      { status: 401 },
    );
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
        accessToken,
        body.contentStoryFileId,
        body.contentSceneId,
        "instagram",
        account.id,
        body.media.map((item) => item.driveFileId.trim()),
      );
    } catch (error) {
      return NextResponse.json({ error: error.message }, { status: error.status || 400 });
    }
  }

  let media;
  try {
    media = await Promise.all(
      body.media.map(async (selected, position) => {
        const file = await getDriveFileMetadata(
          accessToken,
          selected.driveFileId.trim(),
        );
        if (file.trashed) {
          throw new Error(`${file.name || "A selected file"} is in the Drive trash.`);
        }
        if (file.mimeType !== "image/jpeg" && !file.mimeType?.startsWith("video/")) {
          throw new Error(
            `${file.name || "A selected file"} is not a supported JPEG image or video.`,
          );
        }
        const size = Number(file.size || 0);
        if (size > MAX_POST_BYTES) {
          throw new Error(`${file.name} is larger than the 500 MB per-post limit.`);
        }
        return {
          drive_file_id: file.id,
          media_name: file.name,
          mime_type: file.mimeType,
          position,
          size,
        };
      }),
    );
  } catch (error) {
    const status = error.status === 403 || error.status === 404 ? 400 : 502;
    console.error("Could not validate selected Google Drive media.", error);
    return NextResponse.json(
      {
        error:
          error.status === 403 || error.status === 404
            ? "A selected Drive file is missing or is no longer accessible. Pick the media again."
            : error.message,
      },
      { status },
    );
  }

  const totalBytes = media.reduce((total, item) => total + item.size, 0);
  if (totalBytes > MAX_POST_BYTES) {
    return NextResponse.json(
      { error: "The selected media exceed the 500 MB total per-post limit." },
      { status: 400 },
    );
  }

  const fileIds = media.map((item) => item.drive_file_id);
  const [{ data: existingPosts, error: existingPostsError }, { data: existingMedia, error: existingMediaError }] =
    await Promise.all([
      supabase
        .from("scheduled_posts")
        .select("drive_file_id")
        .eq("account_id", account.id)
        .in("drive_file_id", fileIds),
      supabase
        .from("scheduled_post_media")
        .select("drive_file_id")
        .eq("account_id", account.id)
        .in("drive_file_id", fileIds),
    ]);
  if (existingPostsError) throw existingPostsError;
  if (existingMediaError) throw existingMediaError;
  const alreadyScheduled = new Set([
    ...(existingPosts || []).map((post) => post.drive_file_id),
    ...(existingMedia || []).map((item) => item.drive_file_id),
  ]);
  if (fileIds.some((id) => alreadyScheduled.has(id))) {
    return NextResponse.json(
      { error: "One or more selected files are already scheduled for this account." },
      { status: 409 },
    );
  }

  const firstMedia = media[0];
  const caption =
    body.captionOverride == null || body.captionOverride === account.default_caption
      ? null
      : body.captionOverride;
  const { data: post, error: insertError } = await supabase
    .from("scheduled_posts")
    .insert({
      account_id: account.id,
      user_id: user.id,
      drive_file_id: firstMedia.drive_file_id,
      video_name: firstMedia.media_name,
      caption,
      manually_scheduled: true,
      scheduled_at: scheduledAt.toISOString(),
      content_story_file_id: body.contentStoryFileId || null,
      content_scene_id: body.contentSceneId || null,
    })
    .select("id")
    .single();
  if (insertError) {
    if (insertError.code === "23505") {
      return NextResponse.json(
        { error: "One or more selected files are already scheduled for this account." },
        { status: 409 },
      );
    }
    throw insertError;
  }

  const { error: mediaInsertError } = await supabase
    .from("scheduled_post_media")
    .insert(
      media.map((item) => ({
        post_id: post.id,
        account_id: account.id,
        drive_file_id: item.drive_file_id,
        media_name: item.media_name,
        mime_type: item.mime_type,
        position: item.position,
        size_bytes: item.size,
      })),
    );
  if (mediaInsertError) {
    const { error: rollbackError } = await supabase
      .from("scheduled_posts")
      .delete()
      .eq("id", post.id)
      .eq("user_id", user.id);
    if (rollbackError) {
      console.error("Could not roll back a post after media attachment failed.", {
        postId: post.id,
        error: rollbackError.message,
      });
    }
    if (mediaInsertError.code === "23505") {
      return NextResponse.json(
        { error: "One or more selected files are already scheduled for this account." },
        { status: 409 },
      );
    }
    throw mediaInsertError;
  }

  return NextResponse.json({ id: post.id, scheduledAt: scheduledAt.toISOString() }, { status: 201 });
}
