"""Small exploratory check using a public dataset, not a model-accuracy study.

Downloads UCI's published archive into memory, processes a deterministic subset
in a private temporary directory, prints aggregate counts, and removes the copy.
Requires Pillow, a built web app, and Playwright's Chromium browser.
"""
import hashlib
import io
import json
import os
from pathlib import PurePosixPath
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile

from PIL import Image


URL = "https://archive.ics.uci.edu/static/public/124/cmu%2Bface%2Bimages.zip"
SHA256 = "01a8b6cc58ac2f825f72abd6cf2b393df067c6529d96f7a90b22dede71b142cc"
MAX_ARCHIVE_BYTES = 25_000_000
POSES = ("straight", "left", "right")
EXPRESSION = os.environ.get("CMU_REFERENCE_EXPRESSION", "neutral")
if EXPRESSION not in ("neutral", "happy", "sad", "angry"):
    raise ValueError("Unsupported reference expression.")


def main():
    with urllib.request.urlopen(URL, timeout=60) as response:
        archive = response.read(MAX_ARCHIVE_BYTES + 1)
    if len(archive) > MAX_ARCHIVE_BYTES or hashlib.sha256(archive).hexdigest() != SHA256:
        raise ValueError("The public archive is oversized or differs from the pinned version.")
    with zipfile.ZipFile(io.BytesIO(archive)) as outer:
        entry = outer.getinfo("faces.tar.gz")
        if entry.file_size > 12_000_000:
            raise ValueError("Unexpected embedded archive size.")
        inner = outer.read(entry)
    selected = {}
    with tarfile.open(fileobj=io.BytesIO(inner), mode="r:gz") as data:
        for entry in data:
            if not entry.isfile() or entry.size > 100_000:
                continue
            name = PurePosixPath(entry.name).name
            for pose in POSES:
                suffix = f"_{pose}_{EXPRESSION}_open.pgm"
                if name.endswith(suffix):
                    subject = name[:-len(suffix)]
                    stream = data.extractfile(entry)
                    selected.setdefault(subject, {})[pose] = stream.read()
        subjects = sorted(subject for subject, poses in selected.items() if all(p in poses for p in POSES))
        if not subjects or (EXPRESSION == "neutral" and len(subjects) != 20):
            raise ValueError(f"The pinned dataset has an unexpected reference subset size: {len(subjects)}.")
    with tempfile.TemporaryDirectory(prefix="cmu-pose-reference-") as directory:
        os.chmod(directory, 0o700)
        images = []
        for subject in subjects:
            for pose in POSES:
                with Image.open(io.BytesIO(selected[subject][pose])) as image:
                    if image.size != (128, 120):
                        raise ValueError("Unexpected reference image dimensions.")
                    image.save(os.path.join(directory, f"sample-{len(images)}.png"))
                images.append({"path": f"sample-{len(images)}.png", "label": "front" if pose == "straight" else "turned"})
        manifest = os.path.join(directory, "manifest.json")
        with open(manifest, "w", encoding="utf-8") as file:
            json.dump({"source": f"CMU Face Images, UCI, 1997; all complete subjects, {EXPRESSION} and eyes open", "images": images}, file)
        result = subprocess.run(["node", "scripts/head-pose-reference-evaluation.mjs", manifest], capture_output=True, text=True, check=True, timeout=240)
        output = json.loads(result.stdout)
        output["referenceSubjects"] = len(subjects)
        output["referenceExpression"] = EXPRESSION
        print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
