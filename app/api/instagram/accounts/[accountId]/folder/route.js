import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getDriveAccessToken, listVideosInFolder } from "../../../../../../lib/google/drive";
import { getNextDailySlot } from "../../../../../../lib/scheduling/daily-slots";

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
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  const accessToken = await getDriveAccessToken(user.id);
  const videos = await listVideosInFolder(accessToken, body.folderId);
  const { error: updateError } = await supabase
    .from("instagram_accounts")
    .update({
      drive_folder_id: body.folderId,
      drive_folder_name: body.folderName,
      updated_at: new Date().toISOString(),
    })
    .eq("id", account.id)
    .eq("user_id", user.id);
  if (updateError) throw updateError;

  const { data: existingPosts, error: existingError } = await supabase
    .from("scheduled_posts")
    .select("drive_file_id")
    .eq("account_id", account.id);
  if (existingError) throw existingError;

  const existingIds = new Set((existingPosts || []).map((post) => post.drive_file_id));
  const newVideos = videos.filter((video) => !existingIds.has(video.id));
  let nextTime = new Date();
  const posts = newVideos.map((video) => {
    nextTime = getNextDailySlot(
      nextTime,
      account.schedule_times,
      account.timezone,
    );
    return {
      account_id: account.id,
      user_id: user.id,
      drive_file_id: video.id,
      video_name: video.name,
      caption: video.name.replace(/\.[^.]+$/, ""),
      scheduled_at: nextTime.toISOString(),
    };
  });

  if (posts.length > 0) {
    const { error: insertError } = await supabase
      .from("scheduled_posts")
      .insert(posts);
    if (insertError) throw insertError;
  }

  return NextResponse.json({
    folderName: body.folderName,
    videoCount: videos.length,
    queuedCount: posts.length,
  });
}
