# Algomedia product render worker

This Docker service polls `product_render_jobs` in Supabase, renders queued products with FFmpeg, and stores the finished MP4 in the user's Google Drive `Algomedia Products` folder. It is separate from the Next.js app so long renders do not run inside Vercel functions.

## Input conventions

- Put five video files in a Google Drive folder with names `Product (1).mp4` through `Product (5).mp4`, or `Products (1).mp4` through `Products (5).mp4`. MOV files are also accepted when their names use either numbered pattern.
- Put exactly five HTTPS affiliate URLs, one per line and in matching order, in a `.txt`, `.csv`, or `.md` file. A line may optionally start with `1.`, `2)`, and similar numbering.
- Choose a Drive folder containing audio you own or are licensed to use. The worker randomly selects one supported audio file for each render.
- In the Products page, select one folder that contains all five videos, exactly one affiliate-links file, and at least one supported audio track. The finished video is scheduled to the selected account's next available configured posting time.
- The first clip sets the output frame dimensions (maximum 1920 pixels per side). Other clips are scaled to fit and padded; source audio is omitted. Music is mixed into an H.264/AAC MP4.

The five source files must total at most 500 MB. The completed video is limited to 15 minutes and 500 MB. Large or unusual source codecs may fail to render; the job reports its failure in the Products page and worker logs.

## Supabase setup

Apply `supabase/migrations/20261211120000_product_render_jobs.sql` to the same Supabase project used by the Vercel app. The worker uses the migration's `claim_product_render_job()` RPC to atomically claim work, and reclaims jobs whose worker heartbeat has been stale for three minutes.

## Deploy the worker

Build and deploy this directory as a Docker service on a host that supports long-running containers and has enough temporary disk space for the source clips and render:

```powershell
docker build -t algomedia-product-render-worker .
```

Set the environment variables from `.env.example` in the worker host:

- `SUPABASE_URL`: the same Supabase project URL as `NEXT_PUBLIC_SUPABASE_URL`.
- `SUPABASE_SERVICE_ROLE_KEY`: the private service-role key for that project. Never expose it in browser or public configuration.
- `TOKEN_ENCRYPTION_KEY`: exactly the same base64 32-byte key used by the Vercel app to encrypt Google Drive refresh tokens.
- `GOOGLE_CLIENT_ID`: the same value configured as `NEXT_PUBLIC_GOOGLE_CLIENT_ID`.
- `GOOGLE_CLIENT_SECRET`: the same private OAuth client secret configured in Vercel.
- `POLL_INTERVAL_MS`: optional poll interval in milliseconds (minimum 1000).

Keep the worker private to its host; it has no public HTTP endpoint. Multiple replicas can claim jobs safely through Supabase. Run `npm start` in the container; FFmpeg and ffprobe are installed by the Dockerfile.

## Local smoke check

From this directory, run `npm start` after setting the environment values. The worker should log that it is polling Supabase. A real render additionally requires an authenticated user with Drive connected, the migration applied, and a queued job.
