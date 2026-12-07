import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";

export async function DELETE(request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { accountId } = await context.params;
  const { error } = await supabase
    .from("instagram_accounts")
    .delete()
    .eq("id", accountId)
    .eq("user_id", user.id);
  if (error) throw error;

  return NextResponse.json({ deleted: true });
}
