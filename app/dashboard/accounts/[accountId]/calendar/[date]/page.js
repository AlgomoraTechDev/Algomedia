import { notFound, redirect } from "next/navigation";
import DayDetail from "../../../../day-detail";
import { createClient } from "../../../../../../lib/supabase/server";
import { isSupabaseConfigured } from "../../../../../../lib/supabase/config";
import { localDateTimeToDate } from "../../../../../../lib/scheduling/daily-slots";

export default async function CalendarDayPage({ params }) {
  if (!isSupabaseConfigured()) redirect("/");

  const { accountId, date } = await params;
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) redirect("/");

  const { data: account, error: accountError } = await supabase
    .from("instagram_accounts")
    .select("id,timezone")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) notFound();

  try {
    localDateTimeToDate(date, "12:00", account.timezone);
  } catch {
    notFound();
  }

  return (
    <DayDetail
      email={user.email || ""}
      accountId={account.id}
      date={date}
    />
  );
}
