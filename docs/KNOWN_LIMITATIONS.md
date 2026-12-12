# Known Limitations and Future Scope

## MVP limitations

- Voice and video modes use recorded-answer transcription. Optional camera analysis provides experimental face-visibility, head-orientation, frame-change, and shoulder-movement estimates; it does not identify emotion, personality, honesty, psychological confidence, or attention. Model accuracy has not been validated across diverse users, camera setups, or accessibility needs.
- Video analysis is sampled, so missing samples and model failures produce unavailable or incomplete results rather than an interpretation. The head-turn heuristic is not calibrated; a person looking at the screen, turning toward a second monitor, or having different facial geometry may be incorrectly classified. Lighting, camera motion, background and partial bodies affect measurements. Video is not recorded or stored.
- Only four software roles and their curated skill taxonomies are supported.
- Resume parsing supports text-bearing PDF/DOCX files up to 5 MB. Scanned-image OCR, encrypted files, tables with unusual layouts, and perfect semantic extraction are not supported.
- Groq output is schema-validated but can still contain imperfect judgment. Feedback is preparation guidance, not an authoritative hiring assessment.
- HR and behavioral rounds currently draw from a fixed prompt bank. STAR feedback includes a separate question-relevance observation and requires exact candidate-answer quotations, but has not been validated on a diverse human-reviewed evaluation set; quotation checks alone do not prove that a classification or relevance observation is correct. HR, mixed and behavioral sessions are excluded from technical readiness.
- Conversational follow-ups are turn-based, not a continuous low-latency spoken conversation. Voice and video turns have isolated simulated-device browser coverage; complete sessions with real devices and the configured provider still need broader validation.
- Voice practice currently reports transcript-derived pace, word count, English filler estimates and the range of per-turn pace estimates when at least two recordings are available. The range is descriptive, not a validated delivery-stability score. The original enhancement plan's pause ratio, transcription-clarity proxy and difficulty-specific answer-length bands are not implemented or validated. The displayed pace depends on the final edited transcript and recorded duration; short recordings can make its range volatile, and filler words can be misclassified.
- Video practice offers a pre-recording camera/microphone preview and a stop-preview control. The camera image can be switched off during preview or recording, and the microphone can be muted during a take. These controls disable tracks rather than releasing the devices. A muted take retains its transcript but omits duration-derived voice and quiet-gap estimates. Stopping a recording ends the take and starts transcription. One participant confirmed camera operation and the separate analysis choice in a two-answer local test with simulated transcription; broader physical-device and live-provider validation remains needed.
- Provider word timestamps are not a validated silence detector. In one synthetic test containing 1.5 seconds of inserted silence, the largest gap reported between recognized words was 0.62 seconds. Do not infer pause ratio or speaking confidence from those timestamps.
- The optional experimental transcript-review diagnostic reports a provider decoding-likelihood threshold for segments of the original transcription. It is transient and is not a calibrated word-error rate, a clarity score, or a judgment of the speaker. A segment can be wrong without being flagged, and a flagged segment can be correct; review the entire transcript. Accents, languages, model behavior and recording conditions may affect the signal.
- A synthetic ten-answer Hindi session completed with the configured provider after one retry, but an earlier attempt failed during structured output. This does not establish consistent language, scoring or latency across users or answer types.
- The Interview Preparation Readiness Score reflects only evidence collected in this application. It is not a probability of being hired or a guaranteed placement outcome.
- The college MVP has no password reset, email verification, MFA, complete account-data export, administrator console, or institutional tenancy. Finished interviews can be downloaded individually as readable text or JSON reports, but these do not restore data into the app or include audio/video.
- The API uses one configured Groq provider/model. There is no queue, fallback provider, offline evaluation, token-based spending cap, or cost dashboard. Request limits are not a monetary guarantee; configure provider-side budgets and alerts.
- For English recorded interviews, Play question tries browser speech and then an optional locally configured Flite voice without calling Groq. The separate online Groq voice control may consume quota or incur charges and may require model-term acceptance. A participant reported hearing question playback, but the browser and whether it used browser speech or local speech were not established. The local voice must be installed and configured separately on other machines. Hindi playback requires a suitable browser voice. If speech is unavailable, the question remains readable and answering still works. Browser-native speech can have its own platform privacy behavior; application request limits are not provider spending caps.
- Free/low-cost hosting can cold-start and is unsuitable for availability guarantees. Formal load/availability targets were intentionally not MVP blockers.
- Accessibility was tested with keyboard, automated axe checks, contrast/reflow inspection, and responsive browser sizes; it is not a formal certification or a complete assistive-technology/browser matrix.

## Future product scope

- More roles and deeper role-specific question/skill taxonomies
- Calibrated human-reviewed evaluation sets and educator feedback workflows
- Broader multilingual coverage and real-device validation. Experimental Hindi support provides Hindi questions and feedback; spoken question playback depends on an installed Hindi browser voice, and Hindi filler counts are unavailable. Hindi and English technical readiness are calculated separately rather than mixed.
- Optional voice presentation feedback that avoids psychological claims
- Live coding exercises in an isolated execution environment
- Institution/placement-cell administration only after privacy and permission design
- Complete account-data export, restore/import, and expanded consent/retention controls

## Production hardening

- Email verification, password reset, MFA, advanced session controls, malware scanning, and sandboxed parsing
- Formal retention schedules, backup expiry/deletion guarantees, restore drills, regulatory workflows, and independent security review
- Persistent job queues, provider fallback, horizontal scaling verification, provider-side spending controls, advanced observability, tracing, and alerting
- Cross-browser assistive-technology testing, formal penetration/load testing, and published availability/support policies
- The full development dependency audit reports a moderate minimatch advisory through ESLint's linting dependency chain. The production-only dependency audit reports no known vulnerabilities as of this check. Resolve the development finding when a compatible upstream patch is available, and rerun the audit before release.

These items remain outstanding for a production deployment; the full project delivery plan is not complete merely because the local demonstration and simulated tests work.
