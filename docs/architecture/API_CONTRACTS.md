# Main API Contracts

Base URL: `/api/v1`. Phase 2–4 authentication, resume, role, interview, session-result, history, competency, readiness, and dashboard contracts are implemented.

## Envelopes

```json
{
  "data": {}
}
```

```json
{
  "error": {
    "code": "STABLE_MACHINE_CODE",
    "message": "Safe user-facing message",
    "details": {}
  }
}
```

Validation errors may use `details.fields`. Hidden rubrics, raw prompts, password hashes, session secrets, OpenAI credentials, and other users' data are never returned.

## Foundation

| Method | Path | Auth | Contract |
|---|---|---|---|
| GET | `/health` | No | API process health; does not call MongoDB or OpenAI |

## Authentication and account — Phase 2

| Method | Path | Auth | Request / result |
|---|---|---|---|
| POST | `/auth/register` | No | `{ email, password, displayName?, consentVersion, consentAccepted: true }` → current user; sets session cookie |
| POST | `/auth/login` | No | `{ email, password }` → current user; sets session cookie |
| POST | `/auth/logout` | Yes | Empty → `204`; invalidates cookie/session |
| GET | `/me` | Yes | Current user and consent state |
| PATCH | `/me` | Yes | `{ selectedRoleId }` → current user with persisted approved role |
| DELETE | `/me` | Yes | `{ password, confirmation: "DELETE" }` → `204` after cascading deletion |

MVP authentication uses an opaque server-managed session cookie. The API never returns the credential itself in JSON.

## Resume — Phase 2

| Method | Path | Auth | Request / result |
|---|---|---|---|
| POST | `/resume` | Yes | Multipart field `resume`; PDF/DOCX ≤ 5 MB → deterministic extracted profile or safe failure |
| GET | `/resume` | Yes | Active resume metadata, extracted sections, detected skills, warnings, and status; never original binary/text |
| PATCH | `/resume` | Yes | `{ confirmation: true, sections }` → corrected, confirmed extracted profile |
| DELETE | `/resume` | Yes | `{ confirmation: "DELETE" }` → `204`; removes GridFS file and extracted profile |

Uploading a new resume replaces the one active resume only after new upload validation succeeds.
Confirmed resume claims may ground Phase 3 questions and consistency observations; the original binary, extracted raw text, contact-like details, and hidden claim references are not exposed by public live-question responses.

## Roles — Phase 2

| Method | Path | Auth | Result |
|---|---|---|---|
| GET | `/roles` | Yes | Four versioned role profiles with public category labels and descriptions |

## Interviews — Phase 3 implemented

| Method | Path | Auth | Request / result |
|---|---|---|---|
| POST | `/interviews` | Yes | `{ roleId, useResume }` → created session and first user-visible question |
| GET | `/interviews/:id` | Yes | Resumable safe session view and current question |
| POST | `/interviews/:id/answers` | Yes | Header `Idempotency-Key`; `{ questionId, answerText }` → evaluation, transition, next question or completion |
| POST | `/interviews/:id/retry` | Yes | Empty → retry the operation recorded in `ERROR` state |
| POST | `/interviews/:id/complete` | Yes | `{ endEarly: true }` for early termination; normal completion is automatic at answer 10 |
| GET | `/interviews/:id/report` | Yes | Completed/incomplete result safe for the owner |

Create always applies the configured 10-question length and Medium starting difficulty; clients cannot override algorithms.

Interview creation optionally accepts `roundPack` (`TECHNICAL`, `HR`, `BEHAVIORAL`, `MIXED`) and `practiceStyle` (`NEUTRAL`, `CONCISE`, `SUPPORTIVE`, `DETAIL_PROBE`). The default remains the existing technical interview. Nontechnical prompts use separate STAR feedback grounded in quotations from candidate answers; they do not receive a technical score. A mixed report's score and dimensions describe its technical questions only. HR, behavioral and mixed sessions do not affect the technical readiness or competency calculations, which remain based on complete technical-only sessions. Provider and real-device validation of all packs is still in progress.

Creation also accepts immutable `language: "en" | "hi"` (default `en`). The chosen language is returned in session and report metadata, passed to transcription, and used for prompts and descriptive feedback without translating the candidate answer before evaluation. English and Hindi technical readiness and competency views are calculated separately; the default is English and the dashboard supports a language selector. Hindi views are calculated from their own eligible sessions rather than persisted into the English competency collection. Hindi filler counts/rates are `null` because the English filler rules do not apply. Hindi question audio is available only through a matching browser voice: the English-only server speech endpoint rejects Hindi rather than synthesizing it with the wrong model. A missing browser voice must leave readable text and a clear explanation.

Dashboard `practiceTrend` is owner-, role- and language-scoped. From the latest 30 completed or ended-early sessions, it returns the newest sessions needed for up to 10 with voice observations and up to 10 with STAR feedback (a session may appear in both categories). Missing observations are not zeros. The dashboard limits each displayed category separately; these practice measurements do not change technical readiness.

Performance trend entries include `mode` for the latest six completed technical sessions of the chosen role and language; the browser's mode filter applies only to this returned window and does not recalculate readiness or search older sessions. Recent-interview and camera-history entries include mode, and camera history also includes round type. History entries include mode as well. Legacy sessions without a stored mode are treated as text by the current server; a newer browser receiving an older server response with no mode labels it unspecified.

An experimental `quietMetrics` object can be submitted only with `quietAnalysisConsent: true` for a consented `VOICE_TRANSCRIPT` in a voice or video interview. The object contains the version, analyzed duration, low-energy duration and count; the server validates bounds against the recording duration and derives the ratio. Standard answers retain the consent time with the observation; conversational turns retain explicit consent with the turn. The data is client-reported, does not enter AI prompts or scoring, and is deleted with the interview. This is not a validated speech-pause measure. Browser collection and per-answer display are being integrated behind a capability check that the server does not yet advertise; the opt-in stays hidden until end-to-end validation is complete. Real-device and noise testing remain open.

The transcription upload accepts an optional multipart field `includeDiagnostics=true`, advertised by `transcriptionDiagnostics` in capabilities. Only on that explicit request does the gateway use Groq `verbose_json` and return an optional bounded `whisper-logprob-review-v1` segment count and count below -1.0 average log probability. The threshold is an experimental decoding-review marker, not word-error rate or a measure of the speaker, accent or confidence; missing or partial metadata produces `diagnostics: null`. The normal transcription response and provider request are unchanged. The diagnostic is transient, is not stored or sent to the interviewer/evaluator, and does not alter scoring. The browser labels it experimental and asks the user to review the entire transcript. It does not implement the originally proposed saved, validated clarity metric.

### Conversational transport (foundation only)

Authenticated endpoints `GET /interviews/:id/conversation?questionId=...`, `POST /interviews/:id/conversation/turns` with `{ questionId, answerText, source?, durationMs?, videoMetrics?, videoAnalysisConsent? }` and an `Idempotency-Key`, and `POST /interviews/:id/conversation/commit` with `{ questionId }` are reserved for explicitly enabled conversational sessions. `GET /interviews/capabilities` advertises support, and interview creation accepts `conversationEnabled: true` for text, voice or video subject to normal media consent. Responses are not cached; recovery returns the owner's pending answer, recording metadata and retry key but never the internal lease. A question permits at most two follow-ups, and commit reuses the existing scoring/retry path. Each turn keeps its own source and metrics; camera observations require separate consent and never reach the AI evaluator. An optional `followUpIndex` on question-audio plays only a stored follow-up for the current owned question. Browser smoke tests use simulated AI and devices; real-device and full-session provider validation remain incomplete.

An experimental `POST /interviews/:id/conversation/turns/stream` accepts the same body and idempotency header, authentication, authorization and request limits. After initial input validation it responds as `text/event-stream` with a `processing` event followed by one `result` event containing `{data}` or `error` event containing `{error}`. The first event is not proof of persistence. Ownership and operation errors occurring after headers are sent appear as error events, not HTTP error statuses; validate the final event, never treat stream closure as success, and recover the pending or completed turn through the authenticated GET endpoint. The service continues accepted work after a client disconnect, and a retry with the same key is idempotent. The UI uses this endpoint only when `conversationTurnStream` is advertised and browser streaming primitives exist; otherwise it uses the original JSON endpoint. It does not automatically resend an uncertain request. Isolated API and browser tests cover failure, replay, access controls, disconnect recovery and compatibility with a server that does not advertise streaming. Production proxy and live-provider behavior remain untested.

The streamed client aborts its connection after 90 seconds if no complete response arrives and treats the outcome as uncertain; the server may still finish the accepted work. It checks saved state and requires the user to choose any retry. The timeout is a frontend safety limit, not a cancellation of the provider request or a guarantee against provider charges. Focused tests simulate stalls both before headers and after the processing event.

### Answer response shape

Video answer submissions may include `videoAnalysisConsent: true` and a bounded `videoMetrics` object. The server accepts these only for an owned VIDEO session; all observations are client-reported and do not affect scoring. Version `camera-observations-v1` carries one or more available observations: frame movement and its sample count, face sample/visible counts, head sample/turn counts, sustained-turn sample count and estimated seconds, or shoulder movement/sample count. Frame movement can be absent when sampling fails, independently of the models. Observation counts are validated together. Answer responses and finished reports include the recorded aggregates; finished reports also return a sample-weighted `videoSummary`. Dashboard responses include role-scoped `videoTrend` entries for completed sessions. Removing an interview removes its aggregates and its dashboard entry. Camera analysis can be omitted entirely.

Sustained-turn runs require at least three samples; nonzero sustained time requires a sustained run, and when recording duration is supplied the estimated time cannot exceed it beyond a small rounding tolerance. These consistency checks do not establish that browser-reported observations are accurate.

Voice and video interviews also accept `source: "TYPED"` when the participant uses the typed fallback. Only answers submitted as `VOICE_TRANSCRIPT` can produce voice metrics; text interviews accept typed answers only. Editing a successful transcript keeps its transcript source.

When a browser has no built-in speech synthesis, `POST /interviews/:id/question-audio` accepts `{ questionId, part }` for the owned, currently active voice/video question and returns one base64 WAV segment and its position. The server reads question text from the session rather than accepting arbitrary text. Audio is generated by Groq only when requested, is not stored by the application, and responses use `Cache-Control: no-store`. Groq model access and separate terms may be required; provider charges may apply. Playback failure never blocks answering. The browser caches segments only for the current on-screen question.

```json
{
  "data": {
    "session": {
      "id": "...",
      "status": "AWAITING_ANSWER",
      "answeredCount": 1,
      "questionCount": 10,
      "currentDifficulty": "MEDIUM"
    },
    "evaluation": {
      "answerScore": 74,
      "dimensionScores": {
        "technicalAccuracy": 4,
        "responseRelevance": 4,
        "logicalStructure": 3,
        "communicationClarity": 3,
        "professionalCertainty": 3
      },
      "strengths": [],
      "missingOrIncorrectPoints": [],
      "improvementAdvice": [],
      "resumeConsistency": {
        "status": "NOT_APPLICABLE",
        "claim": null,
        "explanation": null
      }
    },
    "nextQuestion": {
      "id": "...",
      "questionText": "...",
      "difficulty": "MEDIUM",
      "position": 2
    }
  }
}
```

`nextQuestion` is `null` on completion. The example values illustrate shape, not a reference evaluation.

## History and analytics — Phase 4 implemented

| Method | Path | Auth | Result |
|---|---|---|---|
| GET | `/dashboard?roleId=...` | Yes | Current preparation-readiness snapshot, competency categories/skills, weak topics, trend series, recent sessions, and disclaimer |
| GET | `/competencies?roleId=...` | Yes | Role-specific skill scores, evidence counts/confidence, difficulty coverage, trend, and category view |
| GET | `/weak-topics?roleId=...` | Yes | Weak topics, needs-more-evidence skills, and deterministic recommendations |
| GET | `/readiness?roleId=...` | Yes | Readiness percentage, components, evidence level, missing evidence, explanation, and disclaimer |
| GET | `/interviews?page=...&pageSize=...` | Yes | Paginated completed and incomplete history ordered newest first |
| DELETE | `/interviews/:id` | Yes | `{ confirmation: "DELETE" }` → deletion result and completed-session analytics recalculation confirmation |

## Main status codes

- `200` read/update/result
- `201` account/interview/upload creation
- `204` successful logout/deletion
- `400` malformed request
- `401` unauthenticated
- `403` not permitted
- `404` missing owned resource (also used to avoid ownership disclosure)
- `409` invalid state, duplicate email, or conflicting submission
- `413` resume too large
- `415` unsupported resume type
- `422` valid JSON but domain validation failed
- `429` basic rate limit
- `502` unusable AI/provider response
- `503` temporary provider/database unavailability
