import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import { getDriveAccessToken } from "../../../../lib/google/drive";

export async function GET() {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const accessToken = await getDriveAccessToken(user.id);
  return NextResponse.json(
    { accessToken },
    { headers: { "Cache-Control": "no-store" } },
  );
}
