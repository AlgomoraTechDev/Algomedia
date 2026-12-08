import { redirect } from "next/navigation";
import { createClient } from "../../lib/supabase/server";
import { isSupabaseConfigured } from "../../lib/supabase/config";
import Dashboard from "./dashboard";

export default async function DashboardPage({ searchParams }) {
  if (!isSupabaseConfigured()) {
    return (
      <main className="page-shell">
        <section className="picker-card" aria-labelledby="setup-title">
          <p className="eyebrow">ALGOMEDIA</p>
          <h1 id="setup-title">Finish authentication setup</h1>
          <p className="intro">
            Add your Supabase project URL and publishable key to the environment
            before opening your workspace.
          </p>
        </section>
      </main>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error) throw error;
  if (!user) redirect("/");

  const query = await searchParams;
  const initialAccountId =
    typeof query?.account === "string" ? query.account : "";
  return <Dashboard email={user.email || ""} initialAccountId={initialAccountId} />;
}
