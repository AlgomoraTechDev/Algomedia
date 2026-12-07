import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser } from "../../../../lib/auth/server";
import {
  assertTokenEncryptionConfigured,
  encryptToken,
} from "../../../../lib/crypto/tokens";
import { getMetaApiVersion, metaGet } from "../../../../lib/meta/graph";
import {
  getAppUrl,
  isValidOAuthState,
} from "../../../../lib/oauth/state";
import { createAdminClient } from "../../../../lib/supabase/admin";

export async function GET(request) {
  const requestUrl = new URL(request.url);
  const cookieStore = await cookies();
  const savedState = cookieStore.get("algomedia_meta_oauth_state")?.value;
  const response = NextResponse.redirect(
    new URL("/dashboard", getAppUrl(request)),
  );
  response.cookies.set("algomedia_meta_oauth_state", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });

  if (
    !isValidOAuthState(
      savedState,
      requestUrl.searchParams.get("state"),
    )
  ) {
    return redirectWithError(response, request, "meta-state");
  }

  const { user } = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));

  const code = requestUrl.searchParams.get("code");
  if (!code) return redirectWithError(response, request, "meta-oauth");

  try {
    assertTokenEncryptionConfigured();
  } catch (error) {
    console.error("Instagram token storage is not configured.", error.message);
    return redirectWithError(response, request, "meta-storage-config");
  }

  const version = getMetaApiVersion();
  const tokenUrl = new URL(
    `https://graph.facebook.com/${version}/oauth/access_token`,
  );
  tokenUrl.search = new URLSearchParams({
    client_id: process.env.META_APP_ID || "",
    client_secret: process.env.META_APP_SECRET || "",
    redirect_uri: `${getAppUrl(request)}/api/meta/callback`,
    code,
  }).toString();

  const tokenResponse = await fetch(tokenUrl, { cache: "no-store" });
  const tokenResult = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenResult.access_token) {
    console.error("Meta OAuth token exchange failed.", {
      status: tokenResponse.status,
      error:
        tokenResult.error?.message ||
        tokenResult.error_message ||
        "No access token returned.",
      errorCode: tokenResult.error?.code,
      errorSubcode: tokenResult.error?.error_subcode,
    });
    return redirectWithError(response, request, "meta-token");
  }

  const accessToken = tokenResult.access_token;
  const business = await metaGet("/me", accessToken, {
    fields: "client_business_id",
  });
  const businessId = business.client_business_id;
  if (!businessId) {
    return redirectWithError(response, request, "meta-business");
  }

  const linkedAccounts = await getAssignedInstagramAccounts(accessToken);
  if (linkedAccounts.length === 0) {
    return redirectWithError(response, request, "meta-no-instagram");
  }

  const supabase = createAdminClient();
  const expiresAt = tokenResult.expires_in
    ? new Date(Date.now() + tokenResult.expires_in * 1000).toISOString()
    : null;

  for (const instagram of linkedAccounts) {
    const { data: account, error: accountError } = await supabase
      .from("instagram_accounts")
      .upsert(
        {
          user_id: user.id,
          instagram_user_id: String(instagram.id),
          username: instagram.username || String(instagram.id),
          page_id: null,
          business_id: String(businessId),
          login_config_id: process.env.META_LOGIN_CONFIG_ID || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,instagram_user_id" },
      )
      .select("id")
      .single();

    if (accountError) throw accountError;

    const { error: secretError } = await supabase
      .from("instagram_account_secrets")
      .upsert(
        {
          account_id: account.id,
          instagram_access_token_encrypted: encryptToken(accessToken),
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "account_id" },
      );
    if (secretError) throw secretError;
  }

  return response;
}

async function getAssignedInstagramAccounts(accessToken) {
  const accounts = [];
  const version = getMetaApiVersion();
  let url = new URL(
    `https://graph.facebook.com/${version}/me/assigned_instagram_accounts`,
  );
  url.search = new URLSearchParams({
    fields: "id,username",
    limit: "100",
    access_token: accessToken,
  }).toString();

  while (url) {
    const accountResponse = await fetch(url, { cache: "no-store" });
    const result = await accountResponse.json();
    if (!accountResponse.ok || result.error) {
      throw new Error(
        result.error?.message ||
          result.error_message ||
          "Could not read Instagram accounts shared with this integration.",
      );
    }

    accounts.push(...(result.data || []));
    url = result.paging?.next ? new URL(result.paging.next) : null;
  }

  return accounts;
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
