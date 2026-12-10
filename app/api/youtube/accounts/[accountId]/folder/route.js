import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getDriveAccessToken, listVideosInFolder } from "../../../../../../lib/google/drive";
import { getNextAvailableDailySlot } from "../../../../../../lib/scheduling/daily-slots";
import { DEFAULT_YOUTUBE_CATEGORY_ID } from "../../../../../../lib/youtube-metadata";
import { allocateYouTubeVideoTitles } from "../../../../../../lib/google/youtube-titles";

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
  if (typeof body?.folderId !== "string" || !body.folderId || typeof body.folderName !== "string" || !body.folderName) {
    return NextResponse.json({ error: "A Google Drive folder must be selected." }, { status: 400 });
  }

  const { data: account, error: accountError } = await supabase
    .from("youtube_accounts")
    .select("id,schedule_times,timezone,default_made_for_kids,default_tags,default_category_id,default_video_title_prefix")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Channel not found." }, { status: 404 });

  let videos;
  try {
    videos = await listVideosInFolder(await getDriveAccessToken(user.id), body.folderId);
  } catch (error) {
    console.error("Could not load the selected YouTube Drive folder.", error);
    return NextResponse.json({ error: "Could not read videos in that folder. Check its Drive permissions and try again." }, { status: 502 });
  }

  const { data: existing, error: existingError } = await supabase
    .from("scheduled_youtube_posts")
    .select("drive_file_id,scheduled_at,status")
    .eq("account_id", account.id);
  if (existingError) throw existingError;

  const occupied = new Set((existing || [])
    .filter((post) => ["queued", "processing", "published"].includes(post.status))
    .map((post) => new Date(post.scheduled_at).getTime()));
  const existingIds = new Set((existing || []).map((post) => post.drive_file_id));
  const newVideos = videos.filter((video) => !existingIds.has(video.id));
  let nextTime = new Date();
  let posts;
  try {
    posts = newVideos.map((video) => {
      nextTime = getNextAvailableDailySlot(nextTime, account.schedule_times, account.timezone, occupied);
      occupied.add(nextTime.getTime());
      return {
        account_id: account.id,
        user_id: user.id,
        drive_file_id: video.id,
        video_name: video.name,
        title: video.name.replace(/\.[^.]+$/, "").replace(/[<>]/g, "").slice(0, 100).trim() || "Untitled video",
        description: null,
        made_for_kids: account.default_made_for_kids,
        tags: account.default_tags || [],
        category_id: account.default_category_id || DEFAULT_YOUTUBE_CATEGORY_ID,
        scheduled_at: nextTime.toISOString(),
      };
    });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (posts.length && account.default_video_title_prefix?.trim()) {
    const titles = await allocateYouTubeVideoTitles(
      supabase,
      account.id,
      account.default_video_title_prefix,
      posts.length,
      posts.map((post) => post.title),
    );
    posts.forEach((post, index) => {
      post.title = titles[index];
    });
  }

  const { error: updateError } = await supabase
    .from("youtube_accounts")
    .update({ drive_folder_id: body.folderId, drive_folder_name: body.folderName, updated_at: new Date().toISOString() })
    .eq("id", account.id)
    .eq("user_id", user.id);
  if (updateError) throw updateError;

  if (posts.length) {
    const { error: insertError } = await supabase.from("scheduled_youtube_posts").insert(posts);
    if (insertError) throw insertError;
  }
  return NextResponse.json({ folderName: body.folderName, videoCount: videos.length, queuedCount: posts.length });
}
