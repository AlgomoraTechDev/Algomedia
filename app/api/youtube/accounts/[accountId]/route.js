import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";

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
  if (typeof body?.defaultDescription !== "string" || body.defaultDescription.length > 5000) {
    return NextResponse.json({ error: "The default description must be 5,000 characters or fewer." }, { status: 400 });
  }
  const { data, error } = await supabase
    .from("youtube_accounts")
    .update({ default_description: body.defaultDescription, updated_at: new Date().toISOString() })
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("id,default_description")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Channel not found." }, { status: 404 });
  return NextResponse.json({ defaultDescription: data.default_description });
}

export async function DELETE(_request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { accountId } = await context.params;
  const { data: processing, error: postsError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,status,upload_session_uri_encrypted")
    .eq("account_id", accountId)
    .or("status.eq.processing,upload_session_uri_encrypted.not.is.null")
    .limit(1);
  if (postsError) throw postsError;
  if (processing?.length) {
    return NextResponse.json({ error: "A YouTube upload is processing or needs recovery. Resolve it before disconnecting this channel." }, { status: 409 });
  }
  const { data, error } = await supabase
    .from("youtube_accounts")
    .delete()
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) return NextResponse.json({ error: "Channel not found." }, { status: 404 });
  return NextResponse.json({ disconnected: true });
}
