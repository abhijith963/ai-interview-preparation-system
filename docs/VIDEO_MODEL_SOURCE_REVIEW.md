# Video model source review

Reviewed 6 November 2026. This is an engineering evidence record, not legal advice or approval to distribute the application.

## Published information

- The locally installed `@mediapipe/tasks-vision` 0.10.21 package identifies its software license as Apache-2.0. Its pinned runtime and model hashes and a copy of Apache-2.0 are listed in the bundled [third-party notice](../apps/web/public/THIRD_PARTY_VIDEO_ASSETS.md).
- Google's [Face Landmarker documentation](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker#models) describes a bundle containing face detection, landmark and blendshape models, and links their model cards. The [BlazeFace](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf), [Face Mesh V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf) and [Blendshape V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf) cards each identify Apache-2.0 for the model they describe. This application does not use blendshape output to infer emotion.
- Google's [Pose Landmarker documentation](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker#models) describes detector and landmarker models in the Lite bundle, and links the [BlazePose GHUM 3D model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf). That card identifies Apache-2.0 for the described model; it does not by itself establish the terms of every component in the exact downloaded bundle.
- The current [MediaPipe API terms](https://developers.google.com/edge/mediapipe/legal/tos) say input media is processed on-device, describe API usage/performance data sent to Google, and make the app developer responsible for applicable informed consent. The app's scoped network check on the pinned version is not proof that every platform or version behaves identically.

## Inventory of the pinned bundles

The two `.task` files in this checkout are ZIP archives. A read-only inventory on 6 November 2026 found the following members:

| Pinned bundle | Archive members |
| --- | --- |
| Face landmarker | `face_detector.tflite`, `face_landmarks_detector.tflite`, `face_blendshapes.tflite`, `geometry_pipeline_metadata_landmarks.binarypb` |
| Pose landmarker lite | `pose_detector.tflite`, `pose_landmarks_detector.tflite` |

The [upstream pose-landmarker graph](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/pose_landmarker/pose_landmarker_graph.cc) references the two pose filenames, and Google's [pose documentation](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker#models) describes the detector and landmarker in the bundle. The member names do not independently prove the identity, license, training provenance or redistribution rights of the exact binaries. No standalone license or notice file appears in the top-level archive listings; that does not establish whether metadata or other obligations exist within the binary components. The source review and human release review remain necessary.

## Material limitations and release follow-up

The [BlazeFace card](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf) describes faces looking away as out of scope and notes sensitivity to pose and lighting. In this application, head-turn estimates are calculated only when face landmarks are detected. Consequently, a substantial turn may cause face detection to fail and be omitted from the head-turn denominator; a low reported value must not be read as proof that the person consistently faced the camera. The [pose model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20BlazePose%20GHUM%203D.pdf) also identifies conditions, including a non-visible head, that are outside its described use. Neither card validates this app's interview-specific measurements or their fairness.

Before redistribution, confirm which components and third-party notices are present in the exact pinned task bundles and runtime, the applicable terms and obligations for those components, and the intended distribution environment. The upstream model-card licenses and package metadata are evidence, not a complete component-by-component license determination. Also evaluate consent and privacy obligations, accessibility, and real-device performance with diverse participants before representing the experimental measurements as reliable. No such legal or empirical sign-off has been obtained here.
