# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "opencv-python-headless", "pillow"]
# ///
"""Run a ScanTailor release over the scans and write a site that compares the results.

Usage: uv run site/build.py OUT [--release v1.0.0]

Runs on Linux x64. Without --release it takes the tag that Read the Docs is building, or
else the newest full release.
"""

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

SITE = Path(__file__).resolve().parent
ROOT = SITE.parent
RELEASES = "https://github.com/adehad/py-scantailor/releases"
STORED = "https://github.com/adehad/book-scan-samples/releases/download/reference-results-1"
# Finished pages that the build downloads instead of making. The pre-releases here need more time or
# memory than Read the Docs gives a build.
SHA256 = {
    "reference-results.zip": "2a637d27d2c345c75dc4c365cc6e02a415f67f663cb2a63978723bc5ac28abf6",
    "scantailor-v1.0.0-rc2.zip": "e75b76777185dc444ffc9a18aa9eef05c293104ce0d9fd37aa9443a69e4305b6",
    "scantailor-v1.0.0-rc3.zip": "44654dd9825020d2955c034d89a652509c74ab7c67e3084a0e08f66ac978c740",
    "scantailor-v1.0.0-rc4.zip": "ad0d15897474646a24755fb89bc13ac780fe888a0546765a40651f32f61f4d93",
    "scantailor-v1.0.0-rc5.zip": "81465d82a783857c33520584751740d5acd09bcc5463cbff648efd89f2a6b369",
    "scantailor-v1.0.0-rc6.zip": "a429d244349d3280070605f0bf878489b0e2dfe616395b2540e3cc8bb2bec39a",
}
IMAGE_WIDTH = 1200
THUMBNAIL_WIDTH = 96
# One sheet of the newspaper is 24 inches tall, and every page of a project gets the same sheet size.
LEFT_OUT = {"newspaper"}
# Early pre-releases start one worker per CPU without checking memory, and Read the Docs allows 7 GB.
WORKERS = "2"
# A page is first placed at 1/SHRINK of the size, then to the pixel within NEARBY pixels of that place.
SHRINK = 4
NEARBY = 24
# A nearly blank page matches anywhere, with a score below this.
LOWEST_FIT = 0.15
# A page is ruined when more than SOLID of its black lies in blocks at least BLOCK inches across.
SOLID = 0.9
BLOCK = 1.0
Image.MAX_IMAGE_PIXELS = None


def pick_release(asked: str | None) -> str:
    building = os.environ.get("READTHEDOCS_VERSION_NAME", "")
    if asked or re.match(r"v\d", building):
        return asked or building
    with urllib.request.urlopen(f"{RELEASES}/latest") as page:
        return page.url.rsplit("/", 1)[1]


def fetch_scantailor(release: str, folder: Path) -> Path:
    url = f"{RELEASES}/download/{release}/ScanTailor-{release}-linux-x64.tar.gz"
    with urllib.request.urlopen(url) as stream, tarfile.open(fileobj=stream, mode="r|gz") as archive:
        archive.extractall(folder, filter="data")
    return folder / "ScanTailor" / "scantailor-cli"


def fetch_stored(name: str, folder: Path, local: Path | None) -> Path:
    """Unpack a zip of finished pages, from the published release or a local folder."""
    data = (local / name).read_bytes() if local else urllib.request.urlopen(f"{STORED}/{name}").read()
    if not local and hashlib.sha256(data).hexdigest() != SHA256[name]:
        raise SystemExit(f"{name} does not match its checksum")
    zipfile.ZipFile(io.BytesIO(data)).extractall(folder)
    return folder


def run_scantailor(cli: Path, pages: Path, folder: Path) -> Path:
    project, output = folder / "project.json", folder / "output"
    subprocess.run([cli, "create", pages, project, "--output-dir", output], check=True, stdout=subprocess.DEVNULL)
    match_settings(project)
    subprocess.run([cli, "run", "--workers", WORKERS, project], check=True, stdout=subprocess.DEVNULL)
    return output


def match_settings(project: Path) -> None:
    """Turn on automatic oblique and dewarping, as the other programs' pages have them."""
    data = json.loads(project.read_text(encoding="utf-8"))
    data["stage_defaults"]["deskew_auto_oblique"] = True
    # Dewarping belongs to a page. The split isn't known yet, so name the whole page and both halves.
    data["stage_params"]["output"] = [
        {"page": {"image_id": image["id"], "sub_page": part}, "params": {"dewarping": {"mode": "auto"}}}
        for image in data["images"]
        for part in (0, 1, 2)
    ]
    project.write_text(json.dumps(data), encoding="utf-8")


def ink(image: np.ndarray) -> np.ndarray:
    return cv2.adaptiveThreshold(image, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 12)


def place(finished: Path, source_ink: np.ndarray, scale: float) -> tuple[float, np.ndarray]:
    """Shrink a finished page to the frame's scale and move it to where it fits the source best.

    It is only moved, never turned or stretched, so a different skew angle stays visible.
    A nearly blank page and a page of solid black have nothing to fit, so they are centred.
    """
    with Image.open(finished) as opened:
        dpi = float(opened.info["dpi"][0])
        page = np.asarray(opened.convert("L"))
    page = cv2.resize(page, None, fx=scale / dpi, fy=scale / dpi, interpolation=cv2.INTER_AREA)
    solid = is_solid(page, round(BLOCK * scale / SHRINK))
    height, width = source_ink.shape
    page = cv2.copyMakeBorder(page, height, height, width, width, cv2.BORDER_CONSTANT, value=255)
    page_ink = ink(page)
    score, x, y = best_fit(blocks(page_ink), blocks(source_ink))
    if solid or score < LOWEST_FIT:
        x, y = (page.shape[1] - width) // 2, (page.shape[0] - height) // 2
    else:
        left, top = max(0, x * SHRINK - NEARBY), max(0, y * SHRINK - NEARBY)
        near = page_ink[top : top + height + 2 * NEARBY, left : left + width + 2 * NEARBY]
        _, x, y = best_fit(near, source_ink)
        x, y = x + left, y + top
    return score, page[y : y + height, x : x + width]


def is_solid(page: np.ndarray, block: int) -> bool:
    small = cv2.resize(page, None, fx=1 / SHRINK, fy=1 / SHRINK, interpolation=cv2.INTER_AREA)
    black = np.uint8(small < 128)
    in_blocks = cv2.morphologyEx(black, cv2.MORPH_OPEN, np.ones((block, block), np.uint8))
    return in_blocks.sum() > SOLID * black.sum()


def blocks(sharp: np.ndarray) -> np.ndarray:
    """Blur text into blocks, which still match after dewarping has moved the letters."""
    small = cv2.resize(sharp, None, fx=1 / SHRINK, fy=1 / SHRINK, interpolation=cv2.INTER_AREA)
    return cv2.GaussianBlur(small, (0, 0), 3)


def best_fit(page: np.ndarray, source: np.ndarray) -> tuple[float, int, int]:
    fit = np.nan_to_num(cv2.matchTemplate(page, source, cv2.TM_CCOEFF_NORMED), posinf=0, neginf=0)
    _, score, _, (x, y) = cv2.minMaxLoc(fit)
    return score, x, y


def finished_pages(output: Path, name: str) -> list[Path]:
    return [p for p in sorted(output.glob("*.tif")) if re.fullmatch(re.escape(name) + r"(_1L|_2R)?", p.stem)]


def compare(frame: dict, sample: dict, pages: Path, outputs: dict[str, Path], out: Path) -> dict:
    key = "-".join(filter(None, [frame["name"], frame["part"]]))
    zoom = IMAGE_WIDTH / frame["width"]
    size = (IMAGE_WIDTH, round(frame["height"] * zoom))
    source = cv2.imread(str(pages / f"{frame['name']}.tif"))
    # Smoothing first keeps small print from breaking up, since warpAffine does not average.
    if zoom < 1:
        source = cv2.GaussianBlur(source, (0, 0), 0.4 / zoom)
    source = cv2.warpAffine(source, zoom * np.array(frame["source_to_frame"]), size, borderValue=(70, 70, 70))
    write(out / "source" / f"{key}.webp", source, 75)
    thumbnail = cv2.resize(
        source, None, fx=THUMBNAIL_WIDTH / IMAGE_WIDTH, fy=THUMBNAIL_WIDTH / IMAGE_WIDTH, interpolation=cv2.INTER_AREA
    )
    write(out / "thumbnail" / f"{key}.webp", thumbnail, 70)
    source_ink = ink(cv2.cvtColor(source, cv2.COLOR_BGR2GRAY))
    fits = {}
    for program, output in outputs.items():
        placed = [place(p, source_ink, frame["dpi"] * zoom) for p in finished_pages(output, frame["name"])]
        if placed:
            score, image = max(placed, key=lambda item: item[0])
            write(out / program / f"{key}.webp", image, 75)
            fits[program] = round(score, 2)
    return {
        "key": key,
        "height": size[1],
        "fits": fits,
        **{field: sample[field] for field in ("title", "year", "exercises", "tags", "item", "rights")},
    }


def write(path: Path, image: np.ndarray, quality: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), image, [cv2.IMWRITE_WEBP_QUALITY, quality])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out", type=Path)
    parser.add_argument("--release", help="ScanTailor release to run, such as v1.0.0")
    parser.add_argument("--stored", type=Path, help="folder with the stored zips, instead of downloading them")
    args = parser.parse_args()
    release = pick_release(args.release)
    samples = {s["name"]: s for s in json.loads((ROOT / "samples.json").read_text(encoding="utf-8"))}
    frames = json.loads((SITE / "frames.json").read_text(encoding="utf-8"))
    cv2.setNumThreads(1)
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        reference = fetch_stored("reference-results.zip", work / "reference", args.stored)
        programs = json.loads((reference / "programs.json").read_text(encoding="utf-8"))
        names = [name for name in samples if name not in LEFT_OUT]
        subprocess.run([sys.executable, ROOT / "prepare.py", work / "pages", "--max-dpi", "300", *names], check=True)
        stored = f"scantailor-{release}.zip"
        print(f"{'Fetching the pages of' if stored in SHA256 else 'Running'} ScanTailor {release}", flush=True)
        if stored in SHA256:
            ours = fetch_stored(stored, work / "output", args.stored)
            place_run = "on a desktop computer, because it needs more than this site's build server gives"
        else:
            ours = run_scantailor(fetch_scantailor(release, work), work / "pages", work)
            place_run = "on the server that built this site"
        outputs = {"scantailor": ours, **{program["id"]: reference / program["id"] for program in programs}}
        print("Comparing", flush=True)
        with ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
            scans = list(
                pool.map(lambda f: compare(f, samples[f["name"]], work / "pages", outputs, args.out / "img"), frames)
            )
    scantailor = {
        "id": "scantailor",
        "name": f"adehad/py-scantailor {release}",
        "url": f"{RELEASES}/tag/{release}",
        "settings": "600 dpi, black and white, automatic oblique and dewarping on, other settings at their defaults.",
        "method": f"The Linux build of {release} ran on the command line, {place_run}.",
    }
    data = {"release": release, "width": IMAGE_WIDTH, "programs": [scantailor, *programs], "scans": scans}
    (args.out / "data.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    shutil.copy(SITE / "index.html", args.out / "index.html")
    print(f"Wrote {len(scans)} pages to {args.out}")


if __name__ == "__main__":
    main()
