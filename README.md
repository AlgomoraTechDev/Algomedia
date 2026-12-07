# Algomedia

Algomedia is a Next.js application for Vercel. It includes Supabase email/password and Google authentication, a protected dashboard, and a Google Drive Picker for selecting a video. Video selection is currently browser-only; this version does not download, upload, schedule, or publish the video.

## Run locally

1. Create a Supabase project and copy its project URL and publishable key into `.env.local` as `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
2. In Supabase Authentication settings, enable email/password and Google sign-in. Configure Google as an OAuth provider in Supabase; add Supabase's callback URL to the Google OAuth client's authorized redirect URIs.
3. Add `http://localhost:3000/auth/callback` to the Supabase project's allowed redirect URLs. If email confirmation is enabled, new users must confirm their email before signing in.
4. Create a Google Cloud project for the Drive Picker and enable the Google Picker API and Google Drive API.
5. Create a Google API key, an OAuth 2.0 web client ID, and note the project number (used as the Picker app ID). Add `http://localhost:3000` as an authorized JavaScript origin for the OAuth client. Restrict the API key to the Google Picker API and your expected origins.
6. Add the Drive values to `.env.local`:
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: OAuth 2.0 web client ID used for Drive access
   - `NEXT_PUBLIC_GOOGLE_API_KEY`: Google API key
   - `NEXT_PUBLIC_GOOGLE_APP_ID`: numeric Google Cloud project number
7. Install and start:

   ```sh
   npm install
   npm run dev
   ```

New users can create an account from the sign-in page. If email confirmation is enabled, the configured email template should link to the app's `/auth/callback` route. The Google sign-in provider authenticates the Algomedia account; the Drive Picker separately requests `drive.readonly` permission when the user selects a video.

## Deploy to Vercel

Import the project into Vercel and set all five environment variables in the project settings. Add the deployed site's `/auth/callback` URL to Supabase's allowed redirect URLs, and add its origin to the Google OAuth client's authorized JavaScript origins and the API key's allowed website referrers. Configure the Supabase Google OAuth provider's redirect URL with the callback URL shown by Supabase, then redeploy.
