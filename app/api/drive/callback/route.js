import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "../../../../lib/auth/server";
import { encryptToken } from "../../../../lib/crypto/tokens";
import {
  createOAuthState,
  getAppUrl,
  isValidOAuthState,
} from "../../../../lib/oauth/state";
import { createAdminClient } from "../../../../lib/supabase/admin";

export async function GET(request) {
  const requestUrl = new URL(request.url);
  const callbackState = requestUrl.searchParams.get("state");
  const cookieStore = await cookies();
  const savedState = cookieStore.get("algomedia_google_oauth_state")?.value;
  const response = NextResponse.redirect(
    new URL("/dashboard", getAppUrl(request)),
  );
  response.cookies.set("algomedia_google_oauth_state", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  if (!isValidOAuthState(savedState, callbackState)) {
    return redirectWithError(response, request, "google-state");
  }

  const { user } = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));

  const code = requestUrl.searchParams.get("code");
  if (!code) return redirectWithError(response, request, "google-oauth");

  const redirectUri = `${getAppUrl(request)}/api/drive/callback`;
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      code,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    cache: "no-store",
  });
  const tokens = await tokenResponse.json();
  if (!tokenResponse.ok || !tokens.access_token) {
    return redirectWithError(response, request, "google-token");
  }

  const { data: existing, error: existingError } = await createAdminClient()
    .from("drive_connections")
    .select("refresh_token_encrypted")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existingError) throw existingError;

  const encryptedRefreshToken = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existing?.refresh_token_encrypted;
  if (!encryptedRefreshToken) {
    return redirectWithError(response, request, "google-refresh-token");
  }

  const profileResponse = await fetch(
    `https://www.googleapis.com/oauth2/v2/userinfo?access_token=${encodeURIComponent(tokens.access_token)}`,
    { cache: "no-store" },
  );
  const profile = profileResponse.ok ? await profileResponse.json() : {};

  const { error: saveError } = await createAdminClient()
    .from("drive_connections")
    .upsert(
      {
        user_id: user.id,
        email: profile.email || null,
        refresh_token_encrypted: encryptedRefreshToken,
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    );
  if (saveError) throw saveError;

  return response;
}

function redirectWithError(response, request, reason) {
  const url = new URL("/dashboard", request.url);
  url.searchParams.set("error", reason);
  const errorResponse = NextResponse.redirect(url);
  response.cookies.getAll().forEach((cookie) =>
    errorResponse.cookies.set(cookie),
  );
  return errorResponse;
}
