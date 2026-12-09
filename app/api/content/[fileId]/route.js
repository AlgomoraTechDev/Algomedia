import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import {
  deleteContentStory,
  getContentStory,
  updateContentStory,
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
  const { user } = await getCurrentUser();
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
    const token = await getDriveAccessToken(user.id);
    const story = normalizeContentStory(body);
    const file = await updateContentStory(token, fileId, story);
    return NextResponse.json({ file, story });
  } catch (error) {
    console.error("Could not update an Algomedia content file.", error);
    return driveFailure(error, "Could not update this story in Google Drive.");
  }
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
  return NextResponse.json(
    { error: error.message || message },
    { status: error.status === 401 ? 401 : 502 },
  );
}
