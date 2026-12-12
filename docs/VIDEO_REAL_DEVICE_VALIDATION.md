# Real-device video validation

This protocol describes checks for the remaining real-device and live-provider evidence gaps in the [implementation plan](VIDEO_ANALYSIS_IMPLEMENTATION_PLAN.md). The specific partial run below is evidence only for the checks described; the remainder of the protocol is not automatically passed. Simulated-device tests do not establish camera-model accuracy, live transcription quality, or device compatibility.

## Partial functional run, 7 November 2026

One consenting participant used their real camera and microphone for two answers in a separate temporary interview. They reported that the camera worked and confirmed that analysis was disabled for the first answer and enabled for the second. A read-only check found no camera observations on the first answer and four camera samples on the second. This supports the tested recording/consent/save flow for that session only. The browser, device model and measurement accuracy were not recorded.

The interview used simulated questions, transcription and evaluation. Audio went only to the local test API; no raw video was uploaded and no Groq calls or preserved interview data were used. After the participant authorized closing the test, its temporary database and the two test answers were removed. The following rows remain **not run as part of this partial test**: consent withdrawal before submit, device denial, transcription failure/retry, evaluation retry/refresh, final report/history, and deletion through the app. The remaining real-provider, broader device, accuracy and fairness checks are also outstanding.

## Before testing

- Use a test account and an isolated test database; do not enter real résumé content or sensitive answers. Live transcription sends microphone audio to Groq, and question generation and evaluation also use the provider. Review the current provider terms and potential usage charges before making calls.
- Have a consenting adult participant operate the device. Explain that camera analysis is optional, that raw video remains local, and that the application saves opted-in aggregate measurements with the answer. Do not record the participant's video, audio, identity, appearance, or disability in the test log. Stop immediately if consent is withdrawn.
- Follow the README setup instructions, including a running MongoDB, a private server-side `GROQ_API_KEY`, and a strong `SESSION_SECRET`. Do not paste secrets into tickets, logs, screenshots, or chat. The browser needs a secure context (localhost or HTTPS) and permission for the actual microphone and camera.
- Note date, app commit or local changes, browser/version, operating system, and generic camera/microphone setup. Use distinct anonymous test identifiers if more than one person voluntarily participates. Do not claim a broad fairness or accuracy assessment from a single participant or a few devices.
- Run `npm run check` first; record failures without changing production data. Be aware that live AI output varies, so compare behavior and invariants, not exact generated wording or scores.

## Functional checks

Mark each case **pass**, **fail**, or **not run**, with a short, non-sensitive observation and issue reference. A missing or unavailable measurement must remain unavailable, never silently become zero or a personal judgment.

| Case | Procedure | Expected result |
| --- | --- | --- |
| No analysis | Start a video interview, leave analysis unchecked, record and submit one answer. | Audio is transcribed; no camera metrics appear for that answer. |
| Opt in | For another answer, select analysis, record a short answer with the participant in frame, stop and review. | The preview works, transcription can be edited, and available estimates and sample coverage appear separately from technical feedback. |
| Withdraw before submit | Opt in, record, then uncheck analysis before submitting. | No camera observations are submitted or shown for that answer. |
| Camera denied | Deny camera access and use microphone-only or type the answer. | A clear recovery option is offered; the interview can continue without camera metrics. |
| Microphone or transcription failure | Deny the microphone or deliberately make the provider unavailable in the isolated test environment; type an answer. | The answer can be submitted as typed, without invented voice metrics. Restore configuration afterwards. |
| Retry recorded audio | With consent, record a short answer and cause its first transcription request to fail; restore the provider and choose Retry transcription. | The same recording is transcribed without reopening the microphone or camera; the transcript can be reviewed before submission. Audio is held in browser memory until success, another recording starts, or the question is left. |
| Retry and refresh | When safe to simulate a provider evaluation failure, submit an opted-in answer, reload, then use the retry action. | The saved answer and its opted-in observations remain associated with that answer; retry does not duplicate it. |
| Session report and history | Complete a session, inspect per-answer feedback, summary, and the selected-role dashboard. | Available results and coverage are displayed; incomplete observations are marked unavailable. Other roles do not inherit this session's trend. |
| Deletion | Delete the test interview and refresh history/dashboard. | Its summary and dashboard entry disappear. Delete the dedicated test account when the test is over. |

Also check an ordinary text interview and a voice interview after the video tests; verify that recording, typed fallback, scoring, and navigation still function. Test at least the browser/device combinations your team intends to demonstrate, and document untested combinations. Do not claim Safari or assistive-technology compatibility without actually testing them.

## Exploratory measurement checks

With explicit consent, use short, separate trials under ordinary lighting: face visible, face out of frame, head roughly facing the camera, head deliberately turned, and upper-body movement. Compare the available observations and their sample counts with the intended action. Repeat with a changed camera position or lighting condition when feasible. Record the action, reported measurement, recording duration, sample count, and whether the result was plausible or unavailable; do not save facial images or personal characteristics in the log.

These are exploratory sanity checks only. Head orientation is an approximate landmark heuristic, not eye contact or attention; shoulder movement is not posture quality. Frame change can include background or camera movement. A mismatch, low coverage, or missing model output is a limitation to report, not a reason to infer a participant's emotions or suitability. Before claiming accuracy or fairness, a separately designed study needs representative voluntary participants, an appropriate reference method, documented uncertainty and failure rates, accessibility considerations, and ethical review where applicable.

## Offline labeled-image exploration

`scripts/head-pose-reference-evaluation.mjs` can exercise the built application's actual camera worker against a local, explicitly labeled image set without calling Groq or the application API. It outputs aggregate counts only: for each reference label, whether the proxy returned turned, not turned, or unavailable. Four repetitions of each still image supply the worker's minimum sample count; a result is counted as turned when at least three samples are turned. These repetitions are **not independent observations**, and they do not test video timing, sustained motion, gaze, attention, or live camera performance. Images for which the face/head data are missing are counted as unavailable, not as frontal. Reference labels and their quality are the operator's responsibility; the script does not establish ground truth.

Use only appropriately licensed or consented images and avoid saving identifiable images in the repository. Document the reference source, selection procedure, definition of `front` and `turned`, pose distribution, and any label uncertainty separately. For example, [BIWI's dataset card](https://huggingface.co/datasets/ETHZurich/biwi_kinect_head_pose) describes head-pose annotations and non-commercial research/education use; check the original terms, privacy requirements, dataset access and correct conversion of its rotation matrices before use. It has only 20 people, so results cannot be generalized broadly. [YawNet's yawpose dataset](https://github.com/PINTO0309/YawNet) is synthetic and the author describes it as CC BY 4.0; its large archive was not downloaded and synthetic images are not a substitute for a study with consenting people. Neither dataset has been evaluated with this tool.

After `npm run build`, provide an external UTF-8 JSON manifest such as:

```json
{
  "source": "describe the licensed or consented reference set",
  "images": [
    { "path": "reference-front.png", "label": "front" },
    { "path": "reference-turned.png", "label": "turned" }
  ]
}
```

Run `node scripts/head-pose-reference-evaluation.mjs /absolute/path/to/manifest.json`. Paths are relative to the manifest unless absolute; up to 100 PNG/JPEG images of at most 2 MB each are accepted. The tool reads images into local process/browser memory, does not write them, and uses a loopback-only preview server; the aggregate output omits image names and the source field. Store the manifest and images securely outside the repository and avoid including sensitive information in terminal logs or saved output. Run the harness's own tests with `node --test scripts/head-pose-evaluation-core.test.mjs scripts/head-pose-reference-evaluation.test.mjs` after building: the worker test uses a generated black image to verify that missing faces are reported as unavailable. It does not establish model accuracy.

### Small public-reference exploration, 2026-11-06

Exploratory runs used the [CMU Face Images dataset](https://archive.ics.uci.edu/dataset/124/cmu+face+images), credited to Tom Mitchell (1997), distributed by the UCI Machine Learning Repository under CC BY 4.0, DOI [10.24432/C5JC79](https://doi.org/10.24432/C5JC79). The reproducible script `python scripts/cmu-head-pose-exploration.py` downloads the pinned 21.4 MB archive and uses all 20 people with complete sets of neutral, eyes-open straight, left and right full-resolution grayscale images. It converts these 60 small 128×120 images to PNG in a private temporary directory, runs the built model locally, and removes those temporary files. It requires Pillow, Chromium and a built web app; it makes no Groq requests. The dataset's direction labels have no measured angle here; `straight` maps to `front`, and `left` and `right` to `turned`.

To select another dataset expression label, set `CMU_REFERENCE_EXPRESSION=happy` (or `sad` / `angry`) before running the script. The output states how many subjects had complete three-pose sets; counts can differ from the default neutral set and must not be treated as a controlled comparison.

In the expanded run, all 20 `front` images produced `not turned`; 27 of 40 `turned` images produced `turned`, and 13 produced unavailable head observations. None of the available observations disagreed with these coarse labels in this set. An earlier five-person subset gave 5 not turned, 7 turned and 3 unavailable, and is included within the expanded run, not an independent replication. **This is not an accuracy or fairness claim:** the 20 people and their repeated images are not independent representative samples; the images are old, grayscale, low-resolution, posed and tightly framed, with no angle ground truth. Repeating each still image four times only meets the worker's reporting threshold. The 13 unavailable results illustrate missed-coverage risk, not necessarily head-turn classification errors. This does not test webcam video, motion, real-time behavior, user populations or other conditions.

A rerun with separate coverage counters gave the same aggregate labels. For each of the 13 `turned` images with unavailable head observations, the face was detected in fewer than three of the four repeated samples; all 27 turned images with at least three detected-face samples produced head observations. All 20 straight images met both thresholds. This locates the observed missing coverage at the face-detection stage for this particular set, but does not prove the cause or establish how often other kinds of failures occur in real video. The counts are per still image, not per person or independent frame.

On 7 November, a second exploratory run selected the dataset's `happy` expression label with eyes open and all three pose labels, using every subject with a complete set. Nineteen subjects had a complete set: all 19 straight images returned not turned; of 38 left/right images, 23 returned turned and 15 were unavailable. The unavailable turned images had insufficient detected-face samples. The initial run assumed 20 complete sets and stopped without a result; the script now reports the actual complete-set count for non-neutral expressions. These are posed still images of a small, overlapping group with repeated frames, not independent samples or validation of emotion, gaze, real-interview performance, accuracy or fairness. The expression label describes the dataset selection, not a property inferred or reported by the application.

## Result record

Use one row per case and environment. Keep the record free of secrets and identifying data.

| Date | Version / changes | Browser and OS | Case | Pass / fail / not run | Observation / issue |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  | Not run |  |

Release or demonstration readiness is a team decision based on actual results, known limitations, and the supported environments. Do not mark an unrun case as passed or present experimental estimates as validated behavioral judgments.
