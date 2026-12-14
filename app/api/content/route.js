import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth/server";
import {
  createContentStory,
  listContentStories,
  verifyContentCharacterImages,
} from "../../../lib/google/drive-content";
import { getDriveAccessToken } from "../../../lib/google/drive";
import {
  normalizeContentStory,
  validateContentStory,
} from "../../../lib/content-stories";

export async function GET() {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const token = await getDriveAccessToken(user.id);
    const [
      { data: instagramAccounts, error: instagramError },
      { data: youtubeAccounts, error: youtubeError },
    ] = await Promise.all([
      supabase
        .from("instagram_accounts")
        .select("id,username,timezone,schedule_times,default_caption")
        .eq("user_id", user.id)
        .order("username"),
      supabase
        .from("youtube_accounts")
        .select("id,title,timezone,schedule_times,default_description,default_made_for_kids,default_tags,default_category_id,default_video_title_prefix,next_video_title_number")
        .eq("user_id", user.id)
        .order("title"),
    ]);
    if (instagramError) throw instagramError;
    if (youtubeError) throw youtubeError;
    return NextResponse.json({
      stories: await listContentStories(token),
      accounts: [
        ...(instagramAccounts || []).map((account) => ({
          ...account,
          platform: "instagram",
          name: `@${account.username}`,
        })),
        ...(youtubeAccounts || []).map((account) => ({
          ...account,
          platform: "youtube",
          name: account.title,
        })),
      ],
    });
  } catch (error) {
    console.error("Could not list Algomedia content in Google Drive.", error);
    return driveFailure(error, "Could not load content from Google Drive.");
  }
}

export async function POST(request) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const validationError = validateContentStory(body);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  try {
    if (!(await targetsBelongToUser(supabase, user.id, body.targets || []))) {
      return NextResponse.json({ error: "One or more selected social accounts are no longer connected to your profile." }, { status: 400 });
    }
    const token = await getDriveAccessToken(user.id);
    await verifyContentCharacterImages(token, body.characters || []);
    const story = normalizeContentStory(body);
    const file = await createContentStory(token, story);
    return NextResponse.json({ file, story }, { status: 201 });
  } catch (error) {
    console.error("Could not save an Algomedia content story to Google Drive.", error);
    return driveFailure(error, "Could not save this story to Google Drive.");
  }
}

async function targetsBelongToUser(supabase, userId, targets) {
  const instagramIds = [...new Set(targets.filter((target) => target.platform === "instagram").map((target) => target.accountId))];
  const youtubeIds = [...new Set(targets.filter((target) => target.platform === "youtube").map((target) => target.accountId))];
  const checks = await Promise.all([
    instagramIds.length
      ? supabase.from("instagram_accounts").select("id").eq("user_id", userId).in("id", instagramIds)
      : Promise.resolve({ data: [], error: null }),
    youtubeIds.length
      ? supabase.from("youtube_accounts").select("id").eq("user_id", userId).in("id", youtubeIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (checks[0].error) throw checks[0].error;
  if (checks[1].error) throw checks[1].error;
  return checks[0].data.length === instagramIds.length &&
    checks[1].data.length === youtubeIds.length;
}

function driveFailure(error, message) {
  if (error.status === 403) {
    return NextResponse.json(
      { error: "Reconnect Google Drive and approve file access to create and manage Algomedia content files." },
      { status: 403 },
    );
  }
  if (error.message?.includes("Connect Google Drive")) {
    return NextResponse.json({ error: "Connect Google Drive to use Content Studio." }, { status: 409 });
  }
  if (error.status === 400) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json(
    { error: error.message || message },
    { status: error.status === 401 ? 401 : 502 },
  );
}
