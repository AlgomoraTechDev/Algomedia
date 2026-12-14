import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../lib/auth/server";

export async function GET(_request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const { jobId } = await context.params;
  const { data: job, error } = await supabase
    .from("product_render_jobs")
    .select("id,status,payload,output_drive_file_id,output_drive_file_name,error_message,created_at,updated_at")
    .eq("id", jobId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error) {
    console.error("Could not read the product render status.", error);
    return NextResponse.json(
      { error: "Could not load render status. Confirm the product render jobs migration is applied." },
      { status: 503 },
    );
  }
  if (!job) return NextResponse.json({ error: "Render job not found." }, { status: 404 });
  return NextResponse.json({ job });
}
