import "server-only";
import { decryptToken } from "../crypto/tokens";
import { createAdminClient } from "../supabase/admin";

export async function getInstagramAccessToken(accountId) {
  const supabase = createAdminClient();
  const { data: secret, error } = await supabase
    .from("instagram_account_secrets")
    .select("instagram_access_token_encrypted,expires_at")
    .eq("account_id", accountId)
    .single();
  if (error) throw error;
  if (!secret.instagram_access_token_encrypted) {
    throw new Error("Reconnect this Instagram account using Meta Unified Login.");
  }

  return decryptToken(secret.instagram_access_token_encrypted);
}
