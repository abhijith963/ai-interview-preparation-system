# Deployment Preparation

No external deployment has been performed and no paid platform has been selected. These instructions outline a static frontend + Node API + MongoDB deployment; they do not establish production readiness. Video analysis is experimental and its real-device, live-provider, and broader accuracy checks remain outstanding.

## Runtime requirements

### Frontend

- Node.js 22.12+ for the build step
- Build command: `npm ci && npm run build -w @ai-interview/web`
- Publish directory: `apps/web/dist`
- SPA rewrite/fallback: all non-file routes must serve `index.html`
- Build variable: `VITE_API_BASE_URL=https://<api-origin>/api/v1`
- HTTPS in production

### Backend

- Node.js 22.12+
- Install command: `npm ci`
- Start command: `npm run start -w @ai-interview/api`
- A long-running Node web service capable of outbound HTTPS to MongoDB and Groq
- Set `API_PORT` to the platform-assigned listening port if the platform does not route port 4000
- Health endpoint: `GET /api/v1/health`
- No persistent local disk is required because resumes are stored in MongoDB GridFS

### MongoDB

- A MongoDB connection reachable from the backend
- Support for ordinary collections, TTL indexes, and GridFS
- A least-privilege database user and TLS connection string for a hosted database
- Network access restricted to the backend where practical
- Sufficient capacity for resume binaries and interview documents

## Required production environment

Backend secrets/settings:

```dotenv
NODE_ENV=production
API_PORT=<platform port>
WEB_ORIGIN=https://<exact frontend origin>
MONGODB_URI=mongodb+srv://<database user>:<password>@<cluster>/<database>
SESSION_SECRET=<new cryptographically random string, at least 32 characters>
SESSION_NAME=ai_interview_sid
SESSION_TTL_HOURS=24
GROQ_API_KEY=<server-only project key>
GROQ_MODEL=openai/gpt-oss-20b
GROQ_TRANSCRIPTION_MODEL=whisper-large-v3-turbo
GROQ_REQUEST_TIMEOUT_MS=30000
GROQ_MAX_RETRIES=1
MAX_AUDIO_SIZE_BYTES=25000000
MAX_CONCURRENT_AUDIO_UPLOADS=4
MAX_RESUME_SIZE_BYTES=5242880
RATE_LIMIT_AUTH_15M=30
RATE_LIMIT_PROVIDER_15M=240
RATE_LIMIT_PROVIDER_DAY=500
RATE_LIMIT_AUDIO_15M=60
RATE_LIMIT_LOCAL_SPEECH_15M=60
RATE_LIMIT_CREATE_HOUR=20
RATE_LIMIT_RESUME_HOUR=20
```

Frontend build setting:

```dotenv
VITE_API_BASE_URL=https://<api origin>/api/v1
```

Never put `GROQ_API_KEY`, `SESSION_SECRET`, or MongoDB credentials in a `VITE_` variable or committed file. Use the hosting provider's encrypted environment settings and rotate any value accidentally exposed.

For optional offline English question playback on the regular API server, install a compatible Flite executable and set `LOCAL_SPEECH_EXECUTABLE` to its absolute path. Set `LOCAL_SPEECH_LIBRARY_DIRECTORY` to an absolute library directory only if the executable needs separately supplied shared libraries; leave both settings unset to disable this fallback. Explicitly configured missing executables or invalid library directories prevent startup. Use only trusted executables and libraries with appropriate licenses. The included preserved-demo voice is local to that computer, ignored by Git, and the packaged Linux x86-64 installation has not been validated on other platforms or hosting environments. Offline speech uses a private temporary directory, normally removed after use; configure suitable temporary storage and consider cleanup after abnormal termination. Local speech is limited per process to two concurrent jobs and separately rate-limited per user; production load, distributed capacity, and deployment-specific privacy controls remain unverified.

## CORS, cookies, sessions, and domains

- `WEB_ORIGIN` must exactly match the single browser origin, including `https://` and without an unrelated alternate origin.
- Production sets `Secure` and `HttpOnly` on the opaque session cookie and trusts one reverse proxy hop.
- Credentialed browser requests require HTTPS and the API must continue returning CORS credentials only to `WEB_ORIGIN`.
- State-changing requests with a mismatched or opaque `Origin` are rejected. In production, all state-changing requests must include an `Origin` exactly matching `WEB_ORIGIN`; non-browser API clients and health checks that perform mutations must set it explicitly. Read-only health checks do not need it. Verify this behavior through the actual proxy and client setup.
- The current cookie uses `SameSite=Lax`. Deploy the frontend and API as same-site hosts (for example `app.example.com` and `api.example.com`) or route `/api` through the same public site. Unrelated default platform domains such as `project.vercel.app` and `project.onrender.com` are cross-site and are not a valid final arrangement for the current cookie policy.
- If unrelated cross-site domains are required, that is a deliberate security change: use `SameSite=None; Secure` and add appropriate CSRF protection before release. Do not make that change only to silence a cookie problem.
- MongoDB-backed server sessions allow logout/revocation and survive API restarts. Use one stable `SESSION_SECRET` across instances.

## Groq production configuration

Create a server-side Groq project key with access/billing for the configured structured-output-capable model. The application uses chat completions with strict Zod-derived JSON schema output, bounded retry/timeout, and server-only transcription. Monitor usage in the Groq project because a 10-question interview requires multiple provider calls. Never expose the key in frontend code, logs, screenshots, or support messages.

## Request and cost controls

Transcription uploads use in-memory multipart handling. `MAX_CONCURRENT_AUDIO_UPLOADS` limits simultaneous audio uploads and transcriptions per API process (default 4); excess requests receive HTTP 503 `AUDIO_UPLOAD_BUSY` with `Retry-After`. A client may retry the same recording or type instead. A slot remains held while transcription is in progress even if its client disconnects. This is not a cluster-wide limit, a queue, a complete memory bound, or a provider-spending limit; configure it alongside the audio-size limit, instance memory and proxy timeouts, and perform production load testing. Restart API processes to apply configuration changes.

MongoDB-backed fixed-window limits protect authentication by IP and interview creation, provider-related requests, résumé uploads, and transcription uploads by account. Limits and windows are listed in [environment settings](setup/ENVIRONMENT.md). A denied request returns HTTP 429 with `Retry-After`; answers are not accepted when the limit rejects the request. HMAC-derived identifiers are stored instead of raw account IDs or IP addresses, and TTL indexes remove expired buckets. Account deletion removes its account-scoped buckets; hashed IP buckets expire independently because an IP can be shared.

All API instances must use the same MongoDB database and `SESSION_SECRET` for the limits to be shared. Production currently trusts one proxy hop: configure a trusted reverse proxy that overwrites forwarded client-IP headers, and do not expose the API directly behind that setting. Fixed windows can burst around their boundaries, and IP limits alone do not stop distributed abuse. Limits count requests, not tokens or money; retries and a single request can result in several provider calls. Set provider-side spending caps and alerts, monitor usage, and perform a security/load review before public deployment. Rate-limit storage errors fail closed for protected operations; health and read-only routes remain separate.

The interrupted-operation recovery fence requires every active API worker to run the token-aware version. Before rolling out this change, drain older workers and let their in-flight interview requests finish or stop; do not reclaim their operations while older unfenced code can still write. A recovery can issue another provider call, so it is not an exactly-once billing guarantee. The ten-minute stale threshold assumes server clocks are synchronized and provider operations normally finish within it; check provider timeout/retry settings and clock synchronization before changing the threshold or deploying multiple instances.

## Monitoring and recovery

The standard API startup emits one JSON event per finished or aborted HTTP request, with a server-generated request ID, a coarse endpoint category, method, status and duration. It deliberately excludes URLs, query strings, headers, bodies and account identifiers. Logger errors do not interrupt requests. Configure restricted, time-limited log storage and alerts for error rate, latency, denied requests and health checks; review proxy, database and hosting logs independently, as those may capture sensitive data. These events are not distributed traces and do not report token use, provider spend or root causes. The preserved local demo uses a separate startup script and does not emit these events.

Follow the [backup and restore runbook](BACKUP_RESTORE.md). An isolated synthetic restore drill passed, but a deployment-specific drill and an appropriate production backup service remain release requirements; the existing local snapshot is not a production backup.

## Simplest platform options

These are recommendations, not selections, and their plans should be rechecked immediately before provisioning:

1. **Simplest single-provider presentation deployment:** Render static site for `apps/web/dist` plus a Render Node web service for the API, using custom subdomains under one domain, and MongoDB Atlas. Render currently documents free static sites and free web services for hobby/testing, but free APIs spin down after 15 minutes and may take about a minute to wake; Render explicitly says free services are not for production.
2. **Frontend alternative:** Vercel Hobby can host the Vite static frontend for personal/non-commercial projects at no monthly charge. Use a custom same-site domain or same-origin proxy arrangement with the API; do not combine unrelated default Vercel/Render domains without the cookie/CSRF change above.
3. **Database:** MongoDB Atlas documents one non-expiring Free (`M0`) cluster per project for learning and proof-of-concept use. Move to a backed-up paid tier before storing important public-user data.

Groq API usage is separately billed and is not made free by a hosting tier. Free hosting cold starts can exceed the desired interview experience; a low-cost always-on backend is preferable for a live college demonstration.

Current official references (checked 21 August 2026):

- [Render free services and limitations](https://render.com/docs/free)
- [Vercel Hobby plan](https://vercel.com/docs/plans/hobby)
- [MongoDB Atlas Free cluster](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/)

## Pre-deployment checklist

- Review all pending repository changes and obtain approval before committing or pushing them to a deployment remote.
- Run `npm ci`, `npm run check`, and `npm audit` from a clean checkout.
- Provision MongoDB and verify indexes/session TTL creation.
- Configure production secrets and exact origins; never copy development secrets.
- Build the frontend using the final API URL.
- Confirm SPA rewrites and `/api/v1/health`.
- Run registration, login, resume deletion, one complete interview, logout/login, and account deletion against the deployed environment.
- Confirm browser cookies are Secure/HttpOnly and persist across navigation.
- Confirm logs contain no resume/answer text or secrets.
- Set budget alerts/limits for Groq and the chosen hosting account.
- Document who owns the database, API key, domain, and data-deletion requests.
- Review model asset terms and notices, and complete the relevant [real-device video validation](VIDEO_REAL_DEVICE_VALIDATION.md) before relying on the experimental feature in a demonstration.

Actual deployment also depends on the validation, privacy, security, and operational requirements appropriate to the intended audience, in addition to platform/domain choice, credentials, and authorization to create external resources.
