import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { createAdminClient } from "../../../../../lib/supabase/admin";

const STORAGE_BUCKET = "instagram-media";

export async function PATCH(request, context) {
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
    typeof body.defaultCaption !== "string" ||
    body.defaultCaption.length > 2200
  ) {
    return NextResponse.json(
      { error: "Account default captions are limited to 2,200 characters." },
      { status: 400 },
    );
  }

  const { data, error } = await supabase
    .from("instagram_accounts")
    .update({ default_caption: body.defaultCaption })
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("default_caption")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  return NextResponse.json({ defaultCaption: data.default_caption });
}

export async function DELETE(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { accountId } = await context.params;
  const { data: posts, error: postsError } = await supabase
    .from("scheduled_posts")
    .select("id,status,media_storage_path,media_items:scheduled_post_media(storage_path)")
    .eq("account_id", accountId)
    .eq("user_id", user.id);
  if (postsError) throw postsError;
  if ((posts || []).some((post) => post.status === "processing")) {
    return NextResponse.json(
      { error: "This account has a post processing now. Wait for it to finish before disconnecting." },
      { status: 409 },
    );
  }

  const paths = [
    ...(posts || []).map((post) => post.media_storage_path),
    ...(posts || []).flatMap((post) =>
      (post.media_items || []).map((item) => item.storage_path),
    ),
  ].filter(Boolean);
  if (paths.length > 0) {
    const { error: cleanupError } = await createAdminClient()
      .storage.from(STORAGE_BUCKET)
      .remove([...new Set(paths)]);
    if (cleanupError) {
      console.error("Could not clean temporary media before disconnecting account.", cleanupError);
      return NextResponse.json(
        { error: "Could not clean up temporary media. The account was not disconnected." },
        { status: 500 },
      );
    }
  }

  const { error } = await supabase
    .from("instagram_accounts")
    .delete()
    .eq("id", accountId)
    .eq("user_id", user.id);
  if (error) throw error;

  return NextResponse.json({ deleted: true });
}
