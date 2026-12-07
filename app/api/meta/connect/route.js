import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../lib/auth/server";
import {
  createOAuthState,
  getAppUrl,
  oauthCookieOptions,
} from "../../../../lib/oauth/state";
import { getMetaApiVersion } from "../../../../lib/meta/graph";

export async function GET(request) {
  const { user } = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));

  const appId = process.env.META_APP_ID;
  const configId = process.env.META_LOGIN_CONFIG_ID;
  if (!appId || !configId || !process.env.META_APP_SECRET) {
    return NextResponse.redirect(
      new URL("/dashboard?error=meta-config", request.url),
    );
  }

  const state = createOAuthState();
  const authUrl = new URL("https://www.facebook.com/dialog/oauth");
  authUrl.search = new URLSearchParams({
    client_id: appId,
    config_id: configId,
    redirect_uri: `${getAppUrl(request)}/api/meta/callback`,
    response_type: "code",
    display: "popup",
    prompt: "login",
    state,
  }).toString();

  const response = NextResponse.redirect(authUrl);
  response.cookies.set("algomedia_meta_oauth_state", state, oauthCookieOptions());
  return response;
}
