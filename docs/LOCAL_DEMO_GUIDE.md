# Local demonstration guide

The preserved sample is stored on this computer, not in a cloud account. Keep the project directory and its ignored `.mongodb/manual-sample` folder intact. Do not delete, move, restore over, or share this folder; it contains private account and interview data. On 6 November 2026, a separate owner-only local physical backup was made after clean shutdown and checked using an isolated working copy; see [BACKUP_RESTORE.md](BACKUP_RESTORE.md). It is a point-in-time copy, not an encrypted, off-machine, scheduled or continuously current backup.

## Before the demonstration

1. Open `http://127.0.0.1:5184` on the same computer. If it is already running, leave it running and sign in with the email and password used for the sample.
2. Open **History** and select the completed interview. Confirm the results are visible. Viewing existing results does not require creating a new interview.
3. Port `5183` is a separate temporary test environment; it may show different interviews. Another browser on the same computer must use port `5184` and sign in to the same account. Browser sign-in sessions are separate, but the account's saved interviews live in the local database.
4. A network connection and available Groq quota are needed for provider-backed features such as new AI questions, evaluation and transcription. Opening an existing report should not consume that quota. Device permissions and browser audio settings may also affect microphone, camera and playback.

If the preserved demo is not running, open a terminal in the repository and run:

```bash
node --env-file=apps/api/.env scripts/start-preserved-demo.mjs
```

Keep that terminal open while using the app. This command requires the existing local database, MongoDB installed on the computer and the local environment file already configured. It does not download the sample from GitHub. If startup fails, do not delete the database or run a restore to make it work; investigate the message first. Never put API keys or passwords in a screenshot or shared document.

For a later session where you only need to review saved reports and want this application to make no AI-provider calls, start it with `AI_PROVIDER_ENABLED=false` in the environment. This must be set before starting the server and requires a coordinated restart if it is already running; it has not been applied to the current demo. New AI questions, evaluations, transcription and provider-generated speech will not work until the app is restarted with provider calls enabled again. Browser-native speech may still work. Do not start or retry an AI interview in this mode merely to inspect history, since unsuccessful interview operations can create or change an interview's retry state. This application switch does not restrict other apps or provide a provider-account spending cap.

## Features and limitations

The running backend only picks up backend code changes when restarted. If it was started before a feature was added, that feature may not appear until a coordinated restart; do not restart during an active interview. Some camera feedback is experimental, and the system does not establish emotion, personality, honesty, or hiring suitability. Real-device and broader live-provider validation remain incomplete; show the features as practice assistance, not a validated hiring assessment.

### Low-quota mentor walkthrough

1. Sign in to the account that owns the sample. If History is empty, check the exact account email under Account: this local database contains two similarly spelled addresses. Open the completed sample from History to show the saved questions, answers and available feedback. A read-only check on 7 November confirmed that this sample is a video interview with ten saved answers and stored voice and camera observations; it does not contain STAR answers. Opening an existing report does not request AI evaluation.
2. Open Interview Setup to show the Technical, HR and hiring manager, Behavioral / STAR and Mixed round choices; the interviewer styles; and the optional conversational follow-ups. Showing the setup does not require starting an interview. The AI may ask follow-ups, but their exact wording and number are not guaranteed.
3. Explain that Behavioral / STAR feedback identifies Situation, Task, Action and Result in the answer. Camera observations and voice-practice estimates are separate from technical scoring; they are not emotion, confidence, honesty or hiring-suitability judgments. Camera-analysis consent is separate from camera permission. The face-detection and head-turn indicators can miss observations, and filler counts may include ordinary words.
4. If you choose to demonstrate a new live interview, including a new STAR example, its AI questions, evaluation and audio transcription use provider quota. English **Play question** uses a browser or offline voice; only the separately selected online Groq voice can use provider quota. Allow camera and microphone access only if needed, and review the transcript before submitting. Hindi support is experimental and spoken Hindi depends on an available browser voice. A full live-provider run of all combinations and model accuracy across people and conditions remain unverified. If a new live request fails or is rate-limited, show the saved result and setup choices instead; do not describe simulated tests as live results.

The local backup is a point-in-time copy. New practice after that backup is not automatically included; don’t assume the report download can restore an account.

The report download saves a local copy and may contain sensitive answers. It is not a complete account backup and cannot be imported to restore an interview. For recovery and production backup limitations, see [BACKUP_RESTORE.md](BACKUP_RESTORE.md).
## Offline question voice

The preserved-demo launcher can use a local English Flite voice from `.local-tts/flite/usr` (with `bin/flite` and `lib/`), which is intentionally excluded from Git. On this machine it is installed from the verified Arch Linux Flite 2.2-2 x86-64 package; its license is retained under `usr/share/licenses/flite/`. This local installation is specific to this machine and is not automatically installed when the repository is cloned. Other machines need a compatible local installation. The regular API launcher supports absolute `LOCAL_SPEECH_EXECUTABLE` and optional `LOCAL_SPEECH_LIBRARY_DIRECTORY` environment paths; see [DEPLOYMENT.md](DEPLOYMENT.md). The preserved-demo launcher continues to use its own local installation path.

For English recorded interviews, **Play question** uses the browser voice and then the local voice; it does not call Groq. The separate **Use online Groq voice** control explicitly sends the question to Groq and may consume quota or incur charges. Hindi playback still requires a Hindi browser voice. Local speech generates a temporary WAV in a private temporary directory and removes it after reading it; an abnormal process or machine termination may leave temporary files behind.
