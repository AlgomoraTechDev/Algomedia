import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getNextAvailableDailySlot } from "../../../../../../lib/scheduling/daily-slots";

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
  if (!Array.isArray(body?.times) || body.times.length < 1 || body.times.length > 24 ||
      body.times.some((time) => typeof time !== "string" || !TIME_PATTERN.test(time)) ||
      new Set(body.times).size !== body.times.length || typeof body.timezone !== "string") {
    return NextResponse.json({ error: "Provide unique daily times in HH:mm format and a valid time zone." }, { status: 400 });
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: body.timezone });
  } catch {
    return NextResponse.json({ error: "Invalid time zone." }, { status: 400 });
  }

  const { data: account, error: accountError } = await supabase
    .from("youtube_accounts")
    .update({ schedule_times: body.times.map((time) => `${time}:00`).sort(), timezone: body.timezone, updated_at: new Date().toISOString() })
    .eq("id", accountId)
    .eq("user_id", user.id)
    .select("id")
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Channel not found." }, { status: 404 });

  const { data: scheduled, error: postsError } = await supabase
    .from("scheduled_youtube_posts")
    .select("id,scheduled_at,status,manually_scheduled")
    .eq("account_id", accountId)
    .in("status", ["queued", "processing", "published"])
    .order("scheduled_at");
  if (postsError) throw postsError;
  const automatic = (scheduled || []).filter((post) => post.status === "queued" && !post.manually_scheduled);
  const occupied = new Set((scheduled || [])
    .filter((post) => post.status !== "queued" || post.manually_scheduled)
    .map((post) => new Date(post.scheduled_at).getTime()));
  let next = new Date();
  for (const post of automatic) {
    next = getNextAvailableDailySlot(next, body.times.map((time) => `${time}:00`), body.timezone, occupied);
    occupied.add(next.getTime());
    const { error } = await supabase.from("scheduled_youtube_posts")
      .update({ scheduled_at: next.toISOString(), updated_at: new Date().toISOString() })
      .eq("id", post.id).eq("user_id", user.id);
    if (error) throw error;
  }
  return NextResponse.json({ times: [...body.times].sort(), timezone: body.timezone, rescheduledCount: automatic.length });
}
