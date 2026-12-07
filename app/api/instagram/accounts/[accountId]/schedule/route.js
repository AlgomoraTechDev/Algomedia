import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getNextDailySlot } from "../../../../../../lib/scheduling/daily-slots";

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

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

  if (
    !Array.isArray(body.times) ||
    body.times.length < 1 ||
    body.times.length > 24 ||
    body.times.some((time) => typeof time !== "string" || !TIME_PATTERN.test(time)) ||
    new Set(body.times).size !== body.times.length ||
    typeof body.timezone !== "string"
  ) {
    return NextResponse.json(
      { error: "Provide unique daily times in HH:mm format and a valid time zone." },
      { status: 400 },
    );
  }

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: body.timezone });
  } catch {
    return NextResponse.json({ error: "Invalid time zone." }, { status: 400 });
  }

  const { data: account, error: accountError } = await supabase
    .from("instagram_accounts")
    .select("id")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Account not found." }, { status: 404 });

  const times = body.times.map((time) => `${time}:00`).sort();
  const { error: updateError } = await supabase
    .from("instagram_accounts")
    .update({ schedule_times: times, timezone: body.timezone })
    .eq("id", account.id)
    .eq("user_id", user.id);
  if (updateError) throw updateError;

  const { data: queuedPosts, error: postsError } = await supabase
    .from("scheduled_posts")
    .select("id")
    .eq("account_id", account.id)
    .eq("status", "queued")
    .order("scheduled_at");
  if (postsError) throw postsError;

  let nextTime = new Date();
  for (const post of queuedPosts || []) {
    nextTime = getNextDailySlot(nextTime, times, body.timezone);
    const { error: postUpdateError } = await supabase
      .from("scheduled_posts")
      .update({ scheduled_at: nextTime.toISOString() })
      .eq("id", post.id)
      .eq("user_id", user.id);
    if (postUpdateError) throw postUpdateError;
  }

  return NextResponse.json({ times, timezone: body.timezone });
}
