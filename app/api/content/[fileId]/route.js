import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import {
  deleteContentStory,
  getContentStory,
  updateContentStory,
  verifyContentCharacterImages,
} from "../../../../lib/google/drive-content";
import { getDriveAccessToken } from "../../../../lib/google/drive";
import {
  normalizeContentStory,
  validateContentStory,
} from "../../../../lib/content-stories";

export async function GET(_request, context) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;

  try {
    const token = await getDriveAccessToken(user.id);
    const result = await getContentStory(token, fileId);
    const validationError = validateContentStory(result.story);
    if (validationError) {
      return NextResponse.json({ error: "This Drive content file has invalid story data." }, { status: 422 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Could not open an Algomedia content file.", error);
    return driveFailure(error, "Could not open this story from Google Drive.");
  }
}

export async function PATCH(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;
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
    const existing = await getContentStory(token, fileId);
    const savedStory = normalizeContentStory(body, existing.story);
    const file = await updateContentStory(token, fileId, savedStory);
    return NextResponse.json({ file, story: savedStory });
  } catch (error) {
    console.error("Could not update an Algomedia content file.", error);
    return driveFailure(error, "Could not update this story in Google Drive.");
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

export async function DELETE(_request, context) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { fileId } = await context.params;

  try {
    const token = await getDriveAccessToken(user.id);
    await deleteContentStory(token, fileId);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error("Could not delete an Algomedia content file.", error);
    return driveFailure(error, "Could not delete this story from Google Drive.");
  }
}

function driveFailure(error, message) {
  if (error.status === 403) {
    return NextResponse.json(
      { error: "Reconnect Google Drive and approve file access to create and manage Algomedia content files." },
      { status: 403 },
    );
  }
  if (error.status === 404) {
    return NextResponse.json({ error: "This content file was not found in your Google Drive." }, { status: 404 });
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
