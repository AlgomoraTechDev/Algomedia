import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { getNextAvailableDailySlot } from "../../../../lib/scheduling/daily-slots";

export async function GET(request) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const platform = params.get("platform");
  const accountId = params.get("accountId");
  if (!["instagram", "youtube"].includes(platform) || !accountId) {
    return NextResponse.json({ error: "Choose a connected publishing account." }, { status: 400 });
  }
  const isInstagram = platform === "instagram";
  const accountTable = isInstagram ? "instagram_accounts" : "youtube_accounts";
  const postTable = isInstagram ? "scheduled_posts" : "scheduled_youtube_posts";
  const accountFields = isInstagram
    ? "id,timezone,schedule_times"
    : "id,timezone,schedule_times,default_made_for_kids";
  const { data: account, error: accountError } = await supabase
    .from(accountTable)
    .select(accountFields)
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) return NextResponse.json({ error: "Could not load the selected account." }, { status: 500 });
  if (!account) return NextResponse.json({ error: "Selected account was not found." }, { status: 404 });
  if (!isInstagram && typeof account.default_made_for_kids !== "boolean") {
    return NextResponse.json({ error: "Set the YouTube channel’s made-for-kids default before automatic scheduling." }, { status: 400 });
  }
  const { data: queued, error: queueError } = await supabase
    .from(postTable)
    .select("scheduled_at,status")
    .eq("account_id", account.id);
  if (queueError) return NextResponse.json({ error: "Could not check the selected account’s posting queue." }, { status: 500 });
  try {
    const occupied = (queued || [])
      .filter((post) => ["queued", "processing", "published"].includes(post.status))
      .map((post) => post.scheduled_at);
    const next = getNextAvailableDailySlot(new Date(), account.schedule_times, account.timezone, occupied);
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: account.timezone,
      year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(next).map(({ type, value }) => [type, value]));
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: account.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(next);
    return NextResponse.json({ date: `${parts.year}-${parts.month}-${parts.day}`, time });
  } catch (error) {
    return NextResponse.json({ error: error.message || "Could not find the next posting time." }, { status: 400 });
  }
}
