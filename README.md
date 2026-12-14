# Algomedia

Algomedia is a Next.js application for scheduling Instagram photos, Reels, and carousels, plus YouTube videos, from Google Drive. Supabase provides email/password authentication, application sessions, database access, and scheduled-post storage. Firebase is used only for the Google sign-in step; its Google ID token is exchanged for a Supabase session.

Each connected Instagram account or YouTube channel has its own monthly calendar, daily posting times, time zone, and publishing history. Drive-folder videos are added to automatic queues. Supabase Cron calls the publishing endpoint to upload due content.

## Requirements

- Node.js and npm
- A Supabase project
- A Firebase project with Google Authentication enabled
- A Google Cloud project with the Google Drive API and Google Picker API enabled
- The YouTube Data API v3 enabled in the same Google Cloud project
- A Meta developer app configured for Instagram API with Unified Login, and an Instagram professional account
- A Vercel project for production hosting

## Local setup

1. Copy `.env.example` to `.env.local` and fill in the values described below. Keep `.env.local` private and never commit it.
2. In Supabase, enable Email and Google under **Authentication > Providers**. The Google provider must be enabled because Firebase's Google ID token is exchanged for a Supabase session. Set the Supabase project's allowed redirect URLs for localhost and the production domain.
3. In Firebase, enable Google under **Authentication > Sign-in method**, add `localhost` and your production domain under **Authorized domains**, and copy the Firebase web app settings into the matching `NEXT_PUBLIC_FIREBASE_*` variables.
4. In Google Cloud:
   - Enable **Google Drive API** and **Google Picker API**.
   - Create a **Web application** OAuth client. Add `http://localhost:3000` as an authorized JavaScript origin. Add these authorized redirect URIs: `http://localhost:3000/api/drive/callback`, `https://<firebase-project-id>.firebaseapp.com/__/auth/handler`, and `https://<supabase-project-ref>.supabase.co/auth/v1/callback`. Add the production Drive callback and production app origin when deploying.
   - Use this OAuth client's ID and secret in Firebase, Supabase's Google provider, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`.
   - Create an API key restricted to the Google Picker API and your local/production website origins. Set it as `NEXT_PUBLIC_GOOGLE_API_KEY`.
   - Set `NEXT_PUBLIC_GOOGLE_APP_ID` to the Google Cloud project number.
   - If the OAuth consent screen is in Testing mode, Google's refresh tokens for external users can expire after seven days. Move the app to an appropriate production/publishing status before relying on unattended Drive access.
   - Add `http://localhost:3000/api/youtube/callback` and the production `/api/youtube/callback` URL as authorized redirect URIs for the same OAuth client.
   - YouTube connection requests the `youtube.upload`, `youtube.readonly`, and `youtube.force-ssl` scopes. Complete Google's OAuth consent-screen verification and publishing requirements before connecting users outside your test group. Existing channels must reconnect and approve the added playlist-write permission; choose the same channel to update its existing connection.
5. In Meta for Developers, select a **Business** app configured with **Instagram API with Unified Login**:
   - Create a configuration with `instagram_basic` and `instagram_content_publish`, and choose the Instagram professional-account asset. Do not request Facebook Pages or ad accounts for this workflow.
   - Register the HTTPS callback URL `https://<your-domain>/api/meta/callback` in the configuration. For local testing, use an HTTPS tunnel and set `APP_URL` to that tunnel origin; Meta does not accept `http://localhost` here.
   - Set `META_APP_ID`, `META_APP_SECRET`, and `META_LOGIN_CONFIG_ID`. The Meta App ID and App Secret are under **App settings > Basic**. The Configuration ID appears in the selected Unified Login configuration.
   - Unified Login lets each user choose Instagram or Facebook login; users do not need a Facebook account or Page if they choose Instagram. They must have an Instagram **Business** or **Creator** account and access to a business portfolio. Meta requires Advanced Access and app review before users outside the app's roles can connect.
6. Apply [the initial Supabase migration](./supabase/migrations/20261207143000_social_publishing.sql), [the Unified Login schema migration](./supabase/migrations/20261207160000_instagram_login.sql), [the calendar/media migration](./supabase/migrations/20261208110000_calendar_media.sql), [the YouTube scheduling migration](./supabase/migrations/20261208120000_youtube_scheduling.sql), [the YouTube playlist/audience migration](./supabase/migrations/20261208150000_youtube_playlist_audience.sql), [the YouTube upload-defaults migration](./supabase/migrations/20261208160000_youtube_upload_defaults.sql), and [the Content Studio planning and YouTube title migration](./supabase/migrations/20261210160000_content_planning_youtube_titles.sql) in the Supabase SQL Editor. Apply each migration once, in order; do not rerun the initial migration if its tables already exist. These create the account/queue tables, access policies, private media bucket, queue-claim functions, Unified Login metadata, account defaults, scheduled YouTube channel storage, playlist/audience fields, title numbering, and story/scene references on scheduled posts. Story documents and scene planning data remain in the user's Google Drive.
7. Set the server-only variables:
   - `SUPABASE_SERVICE_ROLE_KEY`: the Supabase service-role key. Never prefix it with `NEXT_PUBLIC_`.
   - `TOKEN_ENCRYPTION_KEY`: generate a base64-encoded 32-byte key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Set it in local and Vercel server environments, and keep the same value so stored tokens remain decryptable.
   - `CRON_SECRET`: generate a separate random value with the same command. This protects the publishing endpoint.
   - `APP_URL`: `http://localhost:3000` locally; use the exact HTTPS production origin in Vercel, without a trailing slash.
   - `META_GRAPH_API_VERSION`: the Meta Graph API version configured for your app (defaults to `v27.0`).
8. Install and start the app:

   ```sh
   npm install
   npm run dev
   ```

Open `http://localhost:3000`. Sign in, choose **Add account**, then connect Instagram or YouTube. Each channel can use a Drive folder for automatic scheduling and a calendar for manually scheduled posts. The dashboard's **Content studio** page has a planning calendar for scene dates, prompt-ready/video-ready milestones, and scheduled posts. Stories, target accounts, captions, scene prompts, dates, Drive media references, character descriptions, and character image references are saved as JSON text files in an **Algomedia Content** folder in the signed-in user's Google Drive. Save a ChatGPT conversation URL on a story to reopen and continue that conversation later. Save the story's Google Flow project URL to open that project from a scene; Algomedia copies the scene prompt to the clipboard, and character reference images can be copied individually for pasting into Flow. Flow prompt/image handoff is clipboard-based and requires the user to paste the prompt and reference images in Flow. Selecting target accounts does not schedule posts: save the story and explicitly schedule each scene to the selected account. Scene planning dates are separate from post publish dates. Google Drive connection requests the `drive.readonly` and `drive.file` scopes; reconnect Drive and approve file access to enable Content Studio. YouTube upload defaults include audience, tags, category, and description; per-video metadata can be edited before upload. A blank YouTube title uses the channel's configured title prefix and next number, falling back to the Drive filename when no prefix is set. YouTube videos are uploaded privately within 24 hours of their scheduled time, then YouTube publishes them at that time. Algomedia currently caps a YouTube upload at 500 MB.

## Environment variables

| Variable | Purpose | Public |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key | Yes |
| `NEXT_PUBLIC_FIREBASE_*` | Firebase web application configuration | Yes |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google OAuth web client ID | Yes |
| `NEXT_PUBLIC_GOOGLE_API_KEY` | Restricted Google Picker API key | Yes |
| `NEXT_PUBLIC_GOOGLE_APP_ID` | Google Cloud project number for Picker | Yes |
| `GOOGLE_CLIENT_SECRET` | Google OAuth web client secret for Drive refresh access | No |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side Supabase service access | No |
| `TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte encryption key for stored OAuth tokens | No |
| `CRON_SECRET` | Bearer secret for the scheduled publishing endpoint | No |
| `APP_URL` | Application origin used for OAuth callbacks | No |
| `META_APP_ID` | Meta developer app ID | Used server-side |
| `META_APP_SECRET` | Meta developer app secret | No |
| `META_LOGIN_CONFIG_ID` | Unified Login configuration ID from the Instagram setup | Used server-side |
| `META_GRAPH_API_VERSION` | Meta Graph API version | No |

## Production setup

1. Deploy the application to Vercel. Add all required variables from `.env.example` to the Vercel project's environment settings. Use production OAuth callback URLs:
   - Google Drive: `https://<your-domain>/api/drive/callback`
   - Instagram Unified Login: `https://<your-domain>/api/meta/callback`
   - YouTube: `https://<your-domain>/api/youtube/callback`
2. Add the production origin and callback URLs to the relevant Google, Firebase, Supabase, and Instagram Unified Login settings. Set `APP_URL` to `https://<your-domain>` and redeploy after changing Vercel variables.
3. In the Supabase SQL Editor, run [the scheduler setup](./supabase/scheduler.sql) once. Replace the Vercel URL and cron-secret placeholders with the production endpoint and the exact `CRON_SECRET` configured in Vercel. The script uses Supabase Vault for those values and schedules a check every minute.
4. Confirm the cron job is running in Supabase's Cron dashboard. A post is published when its schedule is due and the Vercel endpoint can access Drive, Supabase Storage, and the Meta Graph API.

The publishing route allows up to 300 seconds per invocation and processes one Instagram post and one YouTube video per call. Instagram media is staged in private Supabase Storage. YouTube uses resumable uploads and stores its encrypted upload-session URI so interrupted transfers can continue. YouTube API uploads must meet Google's OAuth, quota, and channel requirements.
