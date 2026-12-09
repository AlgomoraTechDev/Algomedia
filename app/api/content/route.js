import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth/server";
import {
  createContentStory,
  listContentStories,
} from "../../../lib/google/drive-content";
import { getDriveAccessToken } from "../../../lib/google/drive";
import {
  normalizeContentStory,
  validateContentStory,
} from "../../../lib/content-stories";

export async function GET() {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const token = await getDriveAccessToken(user.id);
    return NextResponse.json({ stories: await listContentStories(token) });
  } catch (error) {
    console.error("Could not list Algomedia content in Google Drive.", error);
    return driveFailure(error, "Could not load content from Google Drive.");
  }
}

export async function POST(request) {
  const { user } = await getCurrentUser();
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
    const token = await getDriveAccessToken(user.id);
    const story = normalizeContentStory(body);
    const file = await createContentStory(token, story);
    return NextResponse.json({ file, story }, { status: 201 });
  } catch (error) {
    console.error("Could not save an Algomedia content story to Google Drive.", error);
    return driveFailure(error, "Could not save this story to Google Drive.");
  }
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
  return NextResponse.json(
    { error: error.message || message },
    { status: error.status === 401 ? 401 : 502 },
  );
}
