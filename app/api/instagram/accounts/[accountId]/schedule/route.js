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
  const { data: updatedAccount, error: updateError } = await supabase
    .from("instagram_accounts")
    .update({ schedule_times: times, timezone: body.timezone })
    .eq("id", account.id)
    .eq("user_id", user.id)
    .select("schedule_times,timezone")
    .maybeSingle();
  if (updateError) {
    logScheduleError("account schedule update", updateError);
    return NextResponse.json(
      { error: "Could not save the posting schedule." },
      { status: 500 },
    );
  }
  if (!updatedAccount) {
    return NextResponse.json(
      { error: "The posting schedule was not saved. Refresh and try again." },
      { status: 409 },
    );
  }

  const savedTimes = (updatedAccount.schedule_times || [])
    .map((time) => time.slice(0, 5))
    .sort();
  if (
    JSON.stringify(savedTimes) !== JSON.stringify([...body.times].sort()) ||
    updatedAccount.timezone !== body.timezone
  ) {
    console.error("Posting schedule did not match the saved settings.", {
      accountId: account.id,
      savedTimes,
      savedTimezone: updatedAccount.timezone,
    });
    return NextResponse.json(
      { error: "The saved schedule did not match your settings. Please try again." },
      { status: 500 },
    );
  }

  const { data: scheduledPosts, error: postsError } = await supabase
    .from("scheduled_posts")
    .select("id,scheduled_at,status,manually_scheduled")
    .eq("account_id", account.id)
    .in("status", ["queued", "processing", "published"])
    .order("scheduled_at");
  if (postsError) throw postsError;

  const queuedPosts = (scheduledPosts || []).filter(
    (post) => post.status === "queued" && !post.manually_scheduled,
  );
  const occupiedSlots = new Set(
    (scheduledPosts || [])
      .filter((post) => post.status !== "queued" || post.manually_scheduled)
      .map((post) => new Date(post.scheduled_at).getTime()),
  );
  let nextTime = new Date();
  for (const post of queuedPosts || []) {
    nextTime = getNextAvailableDailySlot(
      nextTime,
      times,
      body.timezone,
      occupiedSlots,
    );
    occupiedSlots.add(nextTime.getTime());
    const { data: updatedPost, error: postUpdateError } = await supabase
      .from("scheduled_posts")
      .update({ scheduled_at: nextTime.toISOString() })
      .eq("id", post.id)
      .eq("user_id", user.id)
      .select("id")
      .maybeSingle();
    if (postUpdateError) {
      logScheduleError("queued post reschedule", postUpdateError);
      return NextResponse.json(
        { error: "The schedule was saved, but queued posts could not be rescheduled." },
        { status: 500 },
      );
    }
    if (!updatedPost) {
      return NextResponse.json(
        { error: "The schedule was saved, but a queued post was not rescheduled." },
        { status: 409 },
      );
    }
  }

  return NextResponse.json({
    times: savedTimes,
    timezone: updatedAccount.timezone,
    rescheduledCount: queuedPosts.length,
  });
}

function logScheduleError(operation, error) {
  console.error(`Posting schedule operation failed during ${operation}.`, {
    error: error instanceof Error ? error.message : "Unexpected error.",
    code: error?.code,
    details: error?.details,
    hint: error?.hint,
  });
}
