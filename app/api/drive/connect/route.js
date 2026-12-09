import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import {
  createOAuthState,
  getAppUrl,
  oauthCookieOptions,
} from "../../../../lib/oauth/state";

export async function GET(request) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET) {
    return NextResponse.redirect(
      new URL("/dashboard?error=google-config", request.url),
    );
  }

  const state = createOAuthState();
  const redirectUri = `${getAppUrl(request)}/api/drive/callback`;
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope:
      "openid email profile https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  }).toString();

  const response = NextResponse.redirect(authUrl);
  response.cookies.set("algomedia_google_oauth_state", state, oauthCookieOptions());
  return response;
}
