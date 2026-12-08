import { NextResponse } from "next/server";
import { getCurrentUser } from "../../../../../../lib/auth/server";
import { getYouTubeAccessToken } from "../../../../../../lib/google/youtube";
import { listYouTubePlaylists } from "../../../../../../lib/google/youtube-playlists";

export async function GET(_request, context) {
  const { user, supabase } = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const { accountId } = await context.params;
  const { data: account, error: accountError } = await supabase
    .from("youtube_accounts")
    .select("id")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account) return NextResponse.json({ error: "Channel not found." }, { status: 404 });

  try {
    const accessToken = await getYouTubeAccessToken(account.id);
    const playlists = await listYouTubePlaylists(accessToken);
    return NextResponse.json({ playlists });
  } catch (error) {
    console.error("Could not load playlists for the YouTube channel.", error);
    if (error.status === 403) {
      return NextResponse.json(
        { error: "YouTube playlist access is unavailable. Reconnect this channel and approve the requested permissions." },
        { status: 403 },
      );
    }
    return NextResponse.json(
      { error: "Could not load YouTube playlists. Check the channel connection and try again." },
      { status: error.status === 401 ? 401 : 502 },
    );
  }
}
