import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../lib/auth/server";
import { validateProduct, normalizeProduct } from "../../../lib/products";
import { getDriveAccessToken } from "../../../lib/google/drive";
import {
  createProduct,
  listProducts,
  verifyProductVideo,
} from "../../../lib/google/drive-products";

export async function GET() {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  try {
    const token = await getDriveAccessToken(user.id);
    const [
      products,
      { data: instagramAccounts, error: instagramError },
      { data: youtubeAccounts, error: youtubeError },
    ] = await Promise.all([
      listProducts(token),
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
      products,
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
    console.error("Could not load Algomedia products.", error);
    return driveFailure(error, "Could not load products from Google Drive.");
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
  const validationError = validateProduct(body);
  if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

  try {
    const token = await getDriveAccessToken(user.id);
    const output = await verifyProductVideo(token, body.outputDriveFileId.trim());
    if (body.outputDriveFileName && body.outputDriveFileName !== output.name) {
      return NextResponse.json({ error: "The rendered video name no longer matches Google Drive." }, { status: 409 });
    }
    const product = normalizeProduct({
      ...body,
      outputDriveFileName: output.name,
    });
    const file = await createProduct(token, product);
    return NextResponse.json({ file, product }, { status: 201 });
  } catch (error) {
    console.error("Could not save an Algomedia product to Google Drive.", error);
    return driveFailure(error, "Could not save this product to Google Drive.");
  }
}

function driveFailure(error, message) {
  if (error.status === 403) {
    return NextResponse.json(
      { error: "Reconnect Google Drive and approve file access to create and manage product files." },
      { status: 403 },
    );
  }
  if (error.message?.includes("Connect Google Drive")) {
    return NextResponse.json({ error: "Connect Google Drive to use Products." }, { status: 409 });
  }
  if (error.status === 400) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json(
    { error: error.message || message },
    { status: error.status === 401 ? 401 : 502 },
  );
}
