import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { getDriveAccessToken, getDriveFileMetadata } from "../../../../lib/google/drive";
import { createAdminClient } from "../../../../lib/supabase/admin";
import { validateProduct } from "../../../../lib/products";

const MAX_SOURCE_BYTES = 500 * 1024 * 1024;
const MAX_TOTAL_SOURCE_BYTES = 500 * 1024 * 1024;

export async function GET() {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { data: jobs, error } = await supabase
    .from("product_render_jobs")
    .select("id,status,payload,output_drive_file_id,output_drive_file_name,error_message,created_at,updated_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) {
    console.error("Could not list product render jobs.", error);
    return NextResponse.json(
      { error: "Could not load render jobs. Confirm the product render jobs migration is applied." },
      { status: 503 },
    );
  }
  return NextResponse.json({ jobs: jobs || [] });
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
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.title !== "string" ||
    !body.title.trim() ||
    body.title.trim().length > 160 ||
    !Array.isArray(body.clipFileIds) ||
    body.clipFileIds.length !== 5 ||
    body.clipFileIds.some((id) => typeof id !== "string" || !id.trim()) ||
    new Set(body.clipFileIds.map((id) => id.trim())).size !== 5 ||
    typeof body.musicFolderId !== "string" ||
    !body.musicFolderId.trim() ||
    !body.scheduleAccount ||
    !["instagram", "youtube"].includes(body.scheduleAccount.platform) ||
    typeof body.scheduleAccount.id !== "string" ||
    !body.scheduleAccount.id.trim() ||
    !body.draft ||
    typeof body.draft !== "object" ||
    Array.isArray(body.draft)
  ) {
    return NextResponse.json(
      { error: "Provide a title, five unique Drive video IDs, and a Drive music folder." },
      { status: 400 },
    );
  }
  const draft = {
    ...body.draft,
    title: body.title.trim(),
    outputDriveFileId: "pending-render",
    categoryId: body.draft.categoryId || "22",
    sourceClips: body.draft.sourceClips,
  };
  const draftError = validateProduct(draft);
  if (draftError) return NextResponse.json({ error: draftError }, { status: 400 });
  if (body.draft.sourceClips.some((clip, index) =>
    clip.driveFileId.trim() !== body.clipFileIds[index].trim(),
  )) {
    return NextResponse.json({ error: "The saved clip order must match the five videos being rendered." }, { status: 400 });
  }

  try {
    const accessToken = await getDriveAccessToken(user.id);
    const clips = await Promise.all(body.clipFileIds.map((id) =>
      getDriveFileMetadata(accessToken, id.trim()),
    ));
    if (clips.some((file) => file.trashed || !file.mimeType?.startsWith("video/"))) {
      return NextResponse.json({ error: "Every selected source clip must be an available Drive video." }, { status: 400 });
    }
    if (clips.some((file, index) =>
      !new RegExp("^products?\\s*\\(" + (index + 1) + "\\)(?:\\.[^.]+)?$", "i").test(file.name || ""),
    )) {
      return NextResponse.json(
        { error: "Select the five source videos in Product (1) through (5), or Products (1) through (5), order." },
        { status: 400 },
      );
    }
    if (clips.some((file) => Number(file.size || 0) > MAX_SOURCE_BYTES) ||
        clips.reduce((sum, file) => sum + Number(file.size || 0), 0) > MAX_TOTAL_SOURCE_BYTES) {
      return NextResponse.json({ error: "The five source clips must total 500 MB or less." }, { status: 400 });
    }
    const musicFolder = await getDriveFileMetadata(accessToken, body.musicFolderId.trim());
    if (musicFolder.trashed || musicFolder.mimeType !== "application/vnd.google-apps.folder") {
      return NextResponse.json({ error: "Choose an available Google Drive folder for music." }, { status: 400 });
    }

    const admin = createAdminClient();
    const { data: job, error } = await admin
      .from("product_render_jobs")
      .insert({
        user_id: user.id,
        status: "queued",
        payload: {
          title: body.title.trim(),
          scheduleAccount: {
            platform: body.scheduleAccount.platform,
            id: body.scheduleAccount.id.trim(),
          },
          clipFileIds: clips.map((file) => file.id),
          musicFolderId: musicFolder.id,
          draft: {
            sourceClips: body.draft.sourceClips,
            affiliateLinks: body.draft.affiliateLinks,
            caption: body.draft.caption || "",
            description: body.draft.description || "",
            tags: body.draft.tags || [],
            categoryId: body.draft.categoryId || "22",
            madeForKids: typeof body.draft.madeForKids === "boolean"
              ? body.draft.madeForKids
              : null,
          },
        },
      })
      .select("id,status,payload,created_at")
      .single();
    if (error) throw error;
    return NextResponse.json({ job }, { status: 202 });
  } catch (error) {
    console.error("Could not queue an Algomedia product render.", error);
    if (error.code === "42P01" || error.message?.includes("product_render_jobs")) {
      return NextResponse.json(
        { error: "Apply the product render jobs migration in Supabase before rendering products." },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { error: error.message || "Could not start the product video render." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}
