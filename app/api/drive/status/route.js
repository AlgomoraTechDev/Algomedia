import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { createAdminClient } from "../../../../lib/supabase/admin";

export async function GET() {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ connected: false }, { status: 401 });

  const { data, error } = await createAdminClient()
    .from("drive_connections")
    .select("email,connected_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) throw error;
  return NextResponse.json({
    connected: Boolean(data),
    email: data?.email || null,
    connectedAt: data?.connected_at || null,
  });
}
