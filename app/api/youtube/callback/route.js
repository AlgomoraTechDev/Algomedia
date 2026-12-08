import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "../../../../lib/auth/server";
import { encryptToken } from "../../../../lib/crypto/tokens";
import {
  getAppUrl,
  isValidOAuthState,
} from "../../../../lib/oauth/state";
import { createAdminClient } from "../../../../lib/supabase/admin";

export async function GET(request) {
  const requestUrl = new URL(request.url);
  const callbackState = requestUrl.searchParams.get("state");
  const cookieStore = await cookies();
  const savedState = cookieStore.get("algomedia_youtube_oauth_state")?.value;
  const response = NextResponse.redirect(new URL("/dashboard", getAppUrl(request)));
  response.cookies.set("algomedia_youtube_oauth_state", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  if (!isValidOAuthState(savedState, callbackState)) {
    return redirectWithError(response, request, "youtube-state");
  }

  const { user } = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));
  const code = requestUrl.searchParams.get("code");
  if (!code) return redirectWithError(response, request, "youtube-oauth");

  const redirectUri = `${getAppUrl(request)}/api/youtube/callback`;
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
    return redirectWithError(response, request, "youtube-token");
  }

  const channelResponse = await fetch(
    "https://youtube.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
    {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      cache: "no-store",
    },
  );
  const channelResult = await channelResponse.json();
  const channel = channelResult.items?.[0];
  if (!channelResponse.ok || !channel?.id) {
    console.error("Could not load the authorized YouTube channel.", channelResult.error);
    return redirectWithError(response, request, "youtube-channel");
  }

  const admin = createAdminClient();
  const { data: account, error: accountError } = await admin
    .from("youtube_accounts")
    .upsert(
      {
        user_id: user.id,
        youtube_channel_id: channel.id,
        title: channel.snippet?.title || "YouTube channel",
        handle: channel.snippet?.customUrl || null,
        thumbnail_url: channel.snippet?.thumbnails?.default?.url || null,
        connected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,youtube_channel_id" },
    )
    .select("id")
    .single();
  if (accountError) throw accountError;

  const { data: existingSecret, error: secretError } = await admin
    .from("youtube_account_secrets")
    .select("refresh_token_encrypted")
    .eq("account_id", account.id)
    .maybeSingle();
  if (secretError) throw secretError;
  const encryptedRefreshToken = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : existingSecret?.refresh_token_encrypted;
  if (!encryptedRefreshToken) {
    return redirectWithError(response, request, "youtube-refresh-token");
  }

  const { error: saveSecretError } = await admin
    .from("youtube_account_secrets")
    .upsert(
      {
        account_id: account.id,
        refresh_token_encrypted: encryptedRefreshToken,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "account_id" },
    );
  if (saveSecretError) throw saveSecretError;

  return response;
}

function redirectWithError(response, request, reason) {
  const url = new URL("/dashboard", request.url);
  url.searchParams.set("error", reason);
  const errorResponse = NextResponse.redirect(url);
  response.cookies.getAll().forEach((cookie) => errorResponse.cookies.set(cookie));
  return errorResponse;
}
