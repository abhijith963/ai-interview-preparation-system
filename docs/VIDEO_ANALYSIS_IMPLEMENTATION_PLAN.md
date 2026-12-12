# Video practice analysis implementation plan

## Goal and boundaries

Add optional, observable video practice feedback to the existing video interview. Analysis runs in the browser; only user-approved aggregates are saved with an answer. Video frames and facial landmarks are not uploaded or persisted. The existing transcript-based evaluation, adaptation, competency, and readiness calculations remain independent. Analysis failures must never block recording, transcription, or answer submission.

The original future plan proposed storing video clips. The later project discussion chose local analysis without video storage; this plan follows that privacy-preserving approach. Camera presence and looking-away estimates are approximations affected by camera positioning, lighting, disability, and hardware. Do not infer emotions, attention, personality, honesty, or hiring suitability. Do not generate a composite delivery score without validated metrics and an explicitly agreed design.

## Stages

1. **Foundation and movement:** add a separate per-answer opt-in; sample downscaled camera frames locally, calculate a bounded average frame-change indicator and sample coverage, validate/store it with the answer, and show it in live feedback and results. Recover gracefully if analysis is unavailable. Test isolation, consent, validation, retries, and existing interview paths.
2. **Face visibility:** evaluate and integrate an on-device face detector with pinned local assets, loading only after opt-in. Measure the proportion of valid samples with a detected face. Evaluate performance across lighting, devices, skin tones, glasses, and accessibility scenarios before presenting it as reliable feedback.
3. **Head orientation and posture:** prototype head orientation and pose models. Define confidence thresholds and an unavailable state; validate camera placement and sample quality before showing approximate facing-away and posture/frame-change observations. Avoid claiming eye contact or attention. Measure performance and stop processing independently if models fail.
4. **Session and dashboard:** aggregate valid observations with sample-weighted calculations, display coverage and per-answer/session summaries, and add role-scoped trends. Preserve missing-data states and ensure session/account deletion removes aggregates.
5. **Hardening and handoff:** test supported browsers, camera denial, analysis disablement, transcription failure, refresh/retry, slow devices, concurrent submission, and legacy sessions. Update privacy copy, API/data documentation and deployment guidance. Run the full project checks and a real browser smoke test with permitted camera/microphone and Groq access.

Behavioural STAR rounds, adaptive follow-ups, facial-expression classification, and real-time conversation are separate later work. They are not prerequisites for the video analysis stages above.

## Implemented prototype and remaining verification

The functionality in the first four stages is implemented as optional per-answer analysis; the real-world evaluation described in those stages remains outstanding. The app samples the webcam approximately once per second, measures frame change, and runs MediaPipe face and pose landmarkers in a worker. Face visibility is the detected-face sample count divided by valid face samples. Head turn is an experimental horizontal nose/eye landmark offset, not gaze. Sustained turn time accumulates only runs of at least three valid samples with at most 1.5 seconds between samples. Shoulder movement is the mean displacement of the midpoint between visible shoulders, normalized to the frame dimensions. Frame and shoulder comparisons do not cross gaps of more than 1.5 seconds. Invalid landmark coordinates do not contribute to head or shoulder metrics. These thresholds are engineering choices, not validated interview standards. Pose output is a movement proxy, not a judgment of posture quality.

Results are shown per answer and in a sample-weighted session summary. Recording time is shown alongside sample counts so a small number of sampled frames is not mistaken for coverage of an entire recording; old records without this duration show it as unavailable. Samples are not guaranteed for each second. The dashboard shows up to 10 completed sessions for the selected role. The user can deselect analysis before submitting an answer; deleting the interview or account removes stored aggregates. Analysis stops with recording. Face and pose models initialize independently; if neither is ready after ten seconds, model initialization stops and frame movement can still be recorded. A failed or unsupported model is omitted, and camera failure offers microphone-only or typed fallback. Video frames and landmarks are never sent to the API; microphone audio is still sent to Groq for transcription under the existing flow. Data produced by the browser is self-reported and must not be used as an authoritative assessment.

Summary calculations ignore incomplete or out-of-range legacy value/count pairs instead of assigning them zero weight as zero-valued measurements. Missing sustained-turn duration is shown as unavailable; if only some answers have a duration, the display gives its answer coverage. Isolated API and UI tests include incomplete historic records. These checks preserve missing-data semantics, not the validity of the underlying estimates.

If a model or frame conversion stops responding after initialization, its worker is stopped after a ten-second sample timeout; recording and frame movement analysis can continue. This is a recovery threshold, not a performance guarantee for slow devices.

Head and shoulder calculations omit samples if their required horizontal or vertical coordinates fall outside the frame; shoulder comparisons do not cross such a gap. A face detector can still count a detected face when the landmarks needed for head orientation are unavailable.

Real-world accuracy and fairness, broader device/browser coverage, assistive technology, and real-device permission and failure cases remain to be tested. Synthetic frame and simulated-device browser checks do not establish model accuracy. Video analysis is experimental until this validation is complete.

Google's face-detector model card identifies faces looking away as outside the described use. Since head-turn observations require a detected face, missed detections can omit larger turns rather than count them; a low observed rate is not evidence of consistently facing the camera. The camera results component displays this caveat next to the estimates; component and isolated simulated-video browser tests pass. See the [video model source review](VIDEO_MODEL_SOURCE_REVIEW.md) for citations and remaining distribution checks.

One consenting participant completed a ten-question video interview with live transcription, question generation, evaluation, and stored camera observations on 6 November 2026. The session was preserved locally. This single run is functional evidence for that setup, not a study of measurement accuracy, fairness, accessibility, or other devices.

Use the [real-device validation protocol](VIDEO_REAL_DEVICE_VALIDATION.md) to record outstanding functional and exploratory checks; the protocol is not evidence that they have been performed.

The local model-worker compatibility check was run with a synthetic no-face frame in Playwright Chromium and Firefox; both loaded the face and pose models and returned face sample counts. The simulated-device interview smoke test also passed in each browser using a mocked interview API. WebKit could not be launched on the current CachyOS host because its Playwright runtime requires unavailable system libraries. These checks do not establish real-camera or Safari compatibility. To repeat them, build the web application, start its preview on port 5180, and run `node scripts/video-model-compatibility.mjs` on a host with the three Playwright browser engines and dependencies installed. For the simulated-device interview, run `node scripts/video-analysis-smoke.mjs` and repeat with `VIDEO_SMOKE_BROWSER=firefox`.

An additional `node scripts/video-reference-image-smoke.mjs` check runs the built worker in isolated Chromium and Firefox against Google's publicly hosted `mediapipe-assets/portrait.jpg` and `pose.jpg`. The script downloads the two images into memory, checks fixed SHA-256 values, and does not save or redistribute them. The upstream [face landmarker tests](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/python/test/vision/face_landmarker_test.py) identify `portrait.jpg` as a reference. In one run both browsers detected the face in four repeated portrait frames and produced three shoulder comparisons for the pose image; both still detected the face after a fixed 85% black overlay. Four completely black frames yielded no detected face and no head-orientation observation in either browser. This is a narrow pipeline sanity check using static public samples, not evidence about real interview recordings, accuracy, fairness, lighting robustness, or redistribution rights for those images. The test image terms and provenance should be independently reviewed before any reuse outside this in-memory check.

`node scripts/video-local-integration-smoke.mjs` additionally exercises the actual browser-to-API-to-database path in Chromium and Firefox: account setup, a simulated-media video answer, ten evaluated answers, saved observations, the session report, role-specific dashboard history, and interview deletion. Set `VIDEO_SMOKE_BROWSER=firefox` to select Firefox. It uses an isolated temporary MongoDB, simulated media, and a fake AI gateway. It is not a real-camera or real-provider verification.

The same smoke check also records an analyzed take, withdraws consent, records again, and verifies that the submitted answer has no saved video observations. A component regression test separately exercises the same carry-over scenario with simulated face-model observations.

If transcription of a new take fails, the previous transcript remains editable but the new take's camera observations are detached so they cannot be accidentally submitted with that older text. The observations are restored only if retrying that same take succeeds and the user has not withdrawn consent. Clearing the transcript also clears the attached camera observations. Tests cover retry, consent withdrawal and replacement with typed text.

The simulated Chromium run additionally observed no browser requests to unexpected origins and checked the top-level fields of the ten submitted answer payloads. This is a scoped regression check, not a comprehensive network or privacy audit; microphone audio is intentionally uploaded for transcription.

Setting `VIDEO_SMOKE_REAL_GATEWAY=1` runs the same local integration flow through the application's actual Groq gateway and SDK against a local simulated provider. The check passed in Chromium and Firefox. It verifies browser audio multipart upload, structured question/evaluation request and response handling, and that video metrics do not enter provider prompts. The provider responses and media remain simulated; this is not evidence of live provider availability, transcription quality, or model accuracy.

On 6 November 2026, `node --env-file=apps/api/.env scripts/video-live-provider-smoke.mjs` passed against live Groq with an isolated temporary database: it generated a question and WAV audio segments, transcribed a public Groq speech sample, evaluated a synthetic typed answer, and returned a report with synthetic camera measurements. This uses real provider calls and may incur charges. It does not use a browser, microphone, webcam, or live participant, and does not validate audible playback or the quality of the transcript or video observations.

Setting `VIDEO_SMOKE_RETRY_EVALUATION=1` exercises an evaluation failure followed by a browser reload and retry against the real local API and temporary database. The test confirms that the original answer and its video observations persist, without accepting a duplicate answer. API-level tests also verify idempotent replay after recovery.

An additional API integration test holds evaluation open while submitting concurrent retries with the same and different idempotency keys. It verifies that neither retry changes the first answer's observations and that the answer is evaluated only once.

With `VIDEO_SMOKE_ACCESSIBILITY=1`, this integration flow also checks the video form, answer feedback, camera summary, and camera history with automated axe rules, checks for page-level horizontal overflow at 320 CSS pixels, and exercises the analysis checkbox using the keyboard. Chromium and Firefox passed these scoped checks. They do not establish assistive-technology compatibility or formal conformance.

On 6 November 2026, the current Firefox build also passed that scoped accessibility flow combined with simulated evaluation failure and retry, consent withdrawal, ten saved answers, dashboard history and deletion. The browser and application were real, but the camera, microphone and AI provider were simulated and the database was temporary.

An API integration test runs two identical ten-question video interviews with a deterministic fake AI gateway, one with video observations and one without. It checks equal technical scores, difficulty transitions, competency and readiness results, plus absence of video metrics from question-generation and evaluation inputs. This demonstrates the intended separation for the tested flow; it does not guarantee identical outputs from a real, nondeterministic model across separate runs.

### Bundled model assets

MediaPipe Tasks Vision JS/WASM is pinned to version 0.10.21. The following official float16 model files are served locally:

- Face landmarker: `https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task`, SHA-256 `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`.
- Pose landmarker lite: `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`, SHA-256 `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a`.

The MediaPipe package and its WASM are Apache-2.0 licensed; review the model terms and third-party notices before redistribution. Upgrade the vendored WASM and package together and recheck network behavior, license terms, and model accuracy before release. The bundled models and runtime add approximately 28 MB of uncompressed assets, fetched only when analysis is enabled.

The build includes a [third-party asset provenance notice](../apps/web/public/THIRD_PARTY_VIDEO_ASSETS.md). It records sources and hashes but does not replace verification of the model bundles' terms or all required notices.

## Completion criteria

- Explicit opt-in is independent of camera permission; turning it off prevents sending metrics.
- Samples are taken only while the user is recording; raw frames stay in memory on the device.
- Unsupported or failed analysis displays an informative state and the interview remains usable.
- Stored results are associated with the correct answer, retry safely, and are visible and deletable with the interview.
- Existing text, voice, video, scoring and analytics paths continue to pass their tests.
- Every displayed indicator is described as an estimate, shows sufficient coverage, and does not imply a judgment about the person.
