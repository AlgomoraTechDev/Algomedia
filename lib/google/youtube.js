import "server-only";
import { decryptToken } from "../crypto/tokens";
import { createAdminClient } from "../supabase/admin";

export async function getYouTubeAccessToken(accountId) {
  const admin = createAdminClient();
  const { data: secret, error } = await admin
    .from("youtube_account_secrets")
    .select("refresh_token_encrypted")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw error;
  if (!secret) throw new Error("Reconnect this YouTube channel to continue publishing.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "",
      client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
      refresh_token: decryptToken(secret.refresh_token_encrypted),
      grant_type: "refresh_token",
    }),
    cache: "no-store",
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error(
      result.error_description || result.error || "Could not refresh YouTube access.",
    );
  }
  return result.access_token;
}
