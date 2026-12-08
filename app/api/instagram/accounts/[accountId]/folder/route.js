import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getDriveAccessToken, listVideosInFolder } from "../../../../../../lib/google/drive";
import { getNextAvailableDailySlot } from "../../../../../../lib/scheduling/daily-slots";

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
    typeof body.folderId !== "string" ||
    !body.folderId ||
    typeof body.folderName !== "string" ||
    !body.folderName
  ) {
    return NextResponse.json(
      { error: "A Google Drive folder must be selected." },
      { status: 400 },
    );
  }

  const { data: account, error: accountError } = await supabase
    .from("instagram_accounts")
    .select("id,drive_folder_id,schedule_times,timezone")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) {
    logFolderError("account lookup", accountError);
    return NextResponse.json(
      { error: "Could not load this Instagram account." },
      { status: 500 },
    );
  }
  if (!account) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  let accessToken;
  try {
    accessToken = await getDriveAccessToken(user.id);
  } catch (error) {
    logFolderError("Drive token refresh", error);
    return NextResponse.json(
      { error: "Could not access Google Drive. Reconnect Google Drive and try again." },
      { status: 401 },
    );
  }

  let videos;
  try {
    videos = await listVideosInFolder(accessToken, body.folderId);
  } catch (error) {
    logFolderError("folder video listing", error);
    return NextResponse.json(
      { error: "Could not read videos in that folder. Check its Drive permissions and try again." },
      { status: 502 },
    );
  }

  const { error: updateError } = await supabase
    .from("instagram_accounts")
    .update({
      drive_folder_id: body.folderId,
      drive_folder_name: body.folderName,
      updated_at: new Date().toISOString(),
    })
    .eq("id", account.id)
    .eq("user_id", user.id);
  if (updateError) {
    logFolderError("folder assignment update", updateError);
    return NextResponse.json(
      { error: "Could not save the selected folder to this account." },
      { status: 500 },
    );
  }

  const { data: existingPosts, error: existingError } = await supabase
    .from("scheduled_posts")
    .select("drive_file_id,scheduled_at,status")
    .eq("account_id", account.id);
  if (existingError) {
    logFolderError("scheduled post lookup", existingError);
    return NextResponse.json(
      { error: "Could not check the account's existing queue." },
      { status: 500 },
    );
  }

  const existingIds = new Set((existingPosts || []).map((post) => post.drive_file_id));
  const occupiedSlots = new Set(
    (existingPosts || [])
      .filter((post) => ["queued", "processing", "published"].includes(post.status))
      .map((post) => new Date(post.scheduled_at).getTime()),
  );
  const newVideos = videos.filter((video) => !existingIds.has(video.id));
  let nextTime = new Date();
  let posts;
  try {
    posts = newVideos.map((video) => {
      nextTime = getNextAvailableDailySlot(
        nextTime,
        account.schedule_times,
        account.timezone,
        occupiedSlots,
      );
      occupiedSlots.add(nextTime.getTime());
      return {
        account_id: account.id,
        user_id: user.id,
        drive_file_id: video.id,
        video_name: video.name,
        caption: null,
        scheduled_at: nextTime.toISOString(),
      };
    });
  } catch (error) {
    logFolderError("queue schedule calculation", error);
    return NextResponse.json(
      { error: "Could not schedule videos. Check this account's daily posting schedule." },
      { status: 400 },
    );
  }

  if (posts.length > 0) {
    const { error: insertError } = await supabase
      .from("scheduled_posts")
      .insert(posts);
    if (insertError) {
      logFolderError("scheduled post insert", insertError);
      return NextResponse.json(
        { error: "Could not add the folder's videos to the queue." },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({
    folderName: body.folderName,
    videoCount: videos.length,
    queuedCount: posts.length,
  });
}

function logFolderError(operation, error) {
  console.error(`Drive folder operation failed during ${operation}.`, {
    error:
      error instanceof Error
        ? error.message
        : error?.message || "Unexpected error.",
    code: error?.code,
    details: error?.details,
    hint: error?.hint,
  });
}
