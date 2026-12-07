import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";
import { getNextDailySlot } from "../../../../../lib/scheduling/daily-slots";

export async function PATCH(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { postId } = await context.params;
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const changes = {};
  if (typeof body.caption === "string") {
    if (body.caption.length > 2200) {
      return NextResponse.json({ error: "Instagram captions are limited to 2,200 characters." }, { status: 400 });
    }
    changes.caption = body.caption;
  }
  if (body.status === "queued") {
    const { data: post, error: postError } = await supabase
      .from("scheduled_posts")
      .select("id,account_id,status,instagram_accounts!inner(schedule_times,timezone)")
      .eq("id", postId)
      .eq("user_id", user.id)
      .single();
    if (postError) throw postError;
    if (post.status !== "failed") {
      return NextResponse.json(
        { error: "Only failed posts can be retried." },
        { status: 409 },
      );
    }

    changes.status = "queued";
    changes.error_message = null;
    changes.scheduled_at = getNextDailySlot(
      new Date(),
      post.instagram_accounts.schedule_times,
      post.instagram_accounts.timezone,
    ).toISOString();
    changes.retry_after = null;
    changes.claim_token = null;
    changes.claimed_at = null;
    changes.container_id = null;
    changes.instagram_media_id = null;
    changes.published_at = null;
  }
  if (Object.keys(changes).length === 0) {
    return NextResponse.json({ error: "No supported changes provided." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("scheduled_posts")
    .update(changes)
    .eq("id", postId)
    .eq("user_id", user.id)
    .select("id,status,caption,scheduled_at")
    .single();
  if (error) throw error;

  return NextResponse.json(data);
}
