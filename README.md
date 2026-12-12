# AI Interview Preparation System

A college-project MVP for resume-aware, adaptive software interview practice using text, recorded voice, or video. It helps students and job seekers rehearse interview questions, receive feedback, identify evidence gaps, and track preparation over time. Optional camera observations are experimental. The readiness score is a preparation indicator—not a hiring prediction or a probability of getting a job.

## What the application does

- Email/password registration with server-managed sessions and basic data-processing consent
- PDF/DOCX resume upload, extraction, review, confirmation, replacement, and deletion (5 MB maximum)
- Four target roles: Software Engineer, Frontend Developer, Backend Developer, and Full-Stack Developer
- Recoverable 10-question text, voice, and video interviews generated and evaluated through the server-side Groq API
- Optional turn-based interviewer follow-ups with saved answers and separate voice/video practice measurements
- Technical, HR, behavioral/STAR, and mixed practice rounds with selectable interviewer styles; HR prompts use a fixed question bank and STAR feedback is AI-generated
- English or Hindi interview content; Hindi question playback needs an installed Hindi browser voice, and Hindi filler metrics are not inferred
- Optional browser-side video practice observations: face visibility, approximate head orientation, frame change, and shoulder movement, with per-answer results and role-scoped session history
- Deterministic five-dimensional scoring and Easy/Medium/Hard adaptation
- Resume-grounded questions and cautious consistency observations
- Role-specific competencies, evidence confidence, weak topics, readiness, recommendations, history, and an accessible Recharts dashboard
- Account deletion that removes the user's application data
- Completed or ended-early interview results can be downloaded as a readable text report or as JSON containing the available report data. These files contain private answers and feedback; they are not database backups and cannot restore interviews into the app.

## Architecture and stack

The repository is an npm-workspaces modular monolith: one React client, one Express API, one shared configuration package, and MongoDB/GridFS. Only the API calls Groq. Authorization, state changes, final scores, adaptive decisions, competencies, and readiness calculations are deterministic backend responsibilities.

- React 19, React Router, Tailwind CSS, Recharts
- Node.js 22+, Express 5, MongoDB/Mongoose, GridFS
- Groq chat completions with Zod-validated structured outputs; Groq Whisper transcription for recorded answers
- Vitest/Testing Library, Node test runner/Supertest, Playwright, and axe-core

## Run locally

Prerequisites: Node.js 22.12 or newer, npm, and MongoDB.

```bash
npm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
npm run dev
```

Set a random `SESSION_SECRET` of at least 32 characters in `apps/api/.env`. Set `GROQ_API_KEY` to run live interviews and recorded-answer transcription; ordinary automated tests use a fake gateway and consume no API credits. The defaults expect MongoDB at `mongodb://127.0.0.1:27017/ai_interview_prep`, the API at `http://localhost:4000`, and the web app at `http://localhost:5173`.

Open `http://localhost:5173`. A normal flow is: register → optionally upload and confirm a resume → choose a role → complete 10 questions → review the result → inspect dashboard/history.

## Quick start with Docker

This is the simplest way to run the complete application on another computer. It starts the web app, API and a private MongoDB database together. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) first, then run:

```bash
git clone https://github.com/abhijith963/ai-interview-preparation-system.git
cd ai-interview-preparation-system
cp apps/api/.env.example apps/api/.env
```

Edit `apps/api/.env`: set a random `SESSION_SECRET` of at least 32 characters and add a `GROQ_API_KEY` if live question generation, evaluation or voice/video transcription is required. Then start the app:

```bash
docker compose up --build
```

Open `http://localhost:8080`. Create a new account on the first run. To stop it, press `Ctrl+C`; to start it later, run `docker compose up`. The MongoDB data is retained in Docker's `mongo_data` volume. To remove all locally stored accounts, resumes and interview history, run `docker compose down -v` only when you intentionally want to delete them.

The Docker setup is for local development and demonstrations. It does not expose MongoDB, and it is not a public production deployment. To run without Groq usage, set `AI_PROVIDER_ENABLED=false`; previously saved reports remain viewable, but new AI interviews cannot be generated or evaluated.

HR and behavioral answers receive qualitative STAR feedback grounded in the answer. Mixed-round technical scores cover technical questions only; HR, behavioral and mixed sessions do not change technical readiness. AI feedback can be wrong and should be reviewed by the learner or mentor.

Hindi interviews are kept separate from English technical readiness; the dashboard can show each language's technical analytics independently. English filler-word patterns are not applied to Hindi recordings. Language quality and real-device Hindi speech still need broader validation.

## Commands

For a previously preserved local demo, run `npm run demo` and open `http://127.0.0.1:5184`. It requires an existing `.mongodb/manual-sample` database and keeps that database on disk across restarts. The `.mongodb` directory is private local data and is ignored by Git; it should not be shared or deleted. This demo is separate from the ordinary database configured in `apps/api/.env` and from the temporary test server. It is deliberately not included in a Git clone: use Docker for a fresh portable installation.

For sign-in, safe startup and presentation notes, see the [local demonstration guide](docs/LOCAL_DEMO_GUIDE.md).

```bash
npm run dev          # API and web development servers
npm run dev:api      # API only
npm run dev:web      # web only
npm run lint
npm run test         # API, web, and shared tests
npm run build        # production web build in apps/web/dist
npm run check        # lint, all tests, and production build
npm audit
```

The optional real-provider browser smoke harness is `node scripts/final-qa-smoke.mjs`; it requires locally running web/API/MongoDB services, a funded Groq key, and its explicit environment variables. Read [Testing](docs/TESTING.md) before using it because a run creates scoped QA data and makes real provider calls.

For local, simulated-device camera analysis verification, build the web app, start its preview on port 5180, and run `node scripts/video-analysis-smoke.mjs`. This uses fake media and a mocked interview API; it does not test a real camera, microphone, or Groq account. See [the video analysis plan](docs/VIDEO_ANALYSIS_IMPLEMENTATION_PLAN.md) for metrics, limitations, and remaining validation.

Set `VIDEO_SMOKE_BROWSER=firefox` to run the same simulated-device interview in Firefox; Chromium is the default.

`node scripts/video-model-compatibility.mjs` checks local model initialization and synthetic-frame inference in Playwright Chromium, Firefox, and WebKit against the same preview. Install the corresponding browser engines and their host dependencies first. This does not test real-device capture or model accuracy.

`node scripts/video-local-integration-smoke.mjs` runs the browser against the actual local API and an isolated temporary MongoDB, with simulated media and a fake AI gateway. It exercises a complete interview, video results, dashboard history, and deletion without using a Groq key or the user's database. It requires Playwright Chromium, `/usr/bin/mongod`, and free local port 5182. Set `VIDEO_SMOKE_BROWSER=firefox` to use Playwright Firefox instead.

`node scripts/conversation-browser-smoke.mjs` tests saved follow-up turns with simulated AI. Set `CONVERSATION_SMOKE_MODE=VOICE` or `VIDEO` to use simulated recording devices, or `CONVERSATION_SMOKE_RETRY=1` to test evaluation recovery. `HR_SMOKE_COMPLETE=1 HR_SMOKE_PACK=HR node scripts/hr-rounds-browser-smoke.mjs` tests a complete HR pack; use `MIXED` to test mixed rounds. These scripts use temporary databases and simulated AI, not the preserved demo or real provider.

`node --env-file=apps/api/.env scripts/hr-live-provider-smoke.mjs` runs ten synthetic behavioral answers through the configured provider and a temporary database. It may incur provider charges and does not validate the quality or fairness of feedback across users.

`node scripts/hindi-browser-smoke.mjs` exercises a complete Hindi session with simulated AI and an isolated database. Set `HINDI_SMOKE_PACK=BEHAVIORAL` or `HINDI_SMOKE_MODE=VOICE` for other paths. `node --env-file=apps/api/.env scripts/hindi-live-session-smoke.mjs` makes live provider calls with synthetic data and may incur charges; it does not validate real speech or grading fairness.

Set `VIDEO_SMOKE_REAL_GATEWAY=1` to exercise the real Groq gateway and SDK against a local simulated provider. This verifies request formatting and the application integration without making a live Groq call.

`node --env-file=apps/api/.env scripts/video-live-provider-smoke.mjs` exercises live Groq question generation, transcription with a public sample, and evaluation against an isolated temporary database. It makes real provider calls and may incur charges; it does not test a real camera or microphone.

Set `VIDEO_SMOKE_RETRY_EVALUATION=1` to simulate an evaluation failure, reload the interview, and retry while checking that the saved video observations remain attached to the answer.

Set `VIDEO_SMOKE_ACCESSIBILITY=1` for scoped automated accessibility checks, a keyboard opt-in check, and 320-pixel reflow checks during the same local integration flow. These checks do not replace screen-reader or real-device testing.

## Documentation map

- [College-project guide](docs/PROJECT_GUIDE.md) — purpose, features, workflows, calculations, model, and APIs
- [Local environment](docs/setup/ENVIRONMENT.md)
- [Testing and final QA](docs/TESTING.md)
- [Video implementation plan](docs/VIDEO_ANALYSIS_IMPLEMENTATION_PLAN.md) and [real-device validation protocol](docs/VIDEO_REAL_DEVICE_VALIDATION.md)
- [Deployment preparation](docs/DEPLOYMENT.md)
- [Security and privacy review](docs/SECURITY_REVIEW.md)
- [Known limitations and future scope](docs/KNOWN_LIMITATIONS.md)
- [Architecture](docs/architecture/ARCHITECTURE.md) and [project structure](docs/architecture/PROJECT_STRUCTURE.md)
- [Data model](docs/architecture/DATA_MODEL.md), [HTTP contracts](docs/architecture/API_CONTRACTS.md), and [AI contracts](docs/architecture/AI_CONTRACTS.md)
- [Interview state flow](docs/architecture/INTERVIEW_STATE_FLOW.md)
- [Roles](docs/product/ROLE_PROFILES.md), [algorithms](docs/product/ALGORITHM_CONFIG.md), and [routes/user flow](docs/product/ROUTES_AND_USER_FLOW.md)
- [Implementation plan](IMPLEMENTATION_PLAN.md)

## Deployment status

Deployment configuration has been documented, but the project has not been deployed or verified as production-ready. In particular, the experimental camera feature still needs real-device and live-provider checks and broader validation. Production also requires HTTPS, a MongoDB database, a server-only Groq key, a strong session secret, exact CORS configuration, a same-site frontend/API arrangement for the current secure session-cookie policy, and the hardening described in [Known limitations](docs/KNOWN_LIMITATIONS.md). See [Deployment preparation](docs/DEPLOYMENT.md) before deploying.
