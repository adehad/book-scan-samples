# /// script
# requires-python = ">=3.12"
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
STORED = "https://github.com/adehad/book-scan-samples/releases/download/reference-results-2"
# What the build downloads instead of making: the other programs' pictures, and the finished pages of
# pre-releases that need more time or memory than Read the Docs gives a build.
SHA256 = {
    "reference-pictures.zip": "2742d96c8633ad959f4ded3fffe56223a37a0f635fbf35301d99a5b8aad1d81e",
    "scantailor-v1.0.0-rc2.zip": "2c5e5f5791fbe6f79982704e9b5bd03355a6819323709e26b078aebc65b4c583",
    "scantailor-v1.0.0-rc3.zip": "35077b4a3eca00be81c6cffedcf6a663e7422e1007180ab042070774fba46301",
    "scantailor-v1.0.0-rc4.zip": "5bde078326323c0087194e1b130adb0e9c4391fd356a8f16b70f778eef8ba466",
    "scantailor-v1.0.0-rc5.zip": "ed577d9b5b1ec041a45df72da85fe62a175a0196d1c4ab08790f3a561b1c381b",
    "scantailor-v1.0.0-rc6.zip": "53a967f78b3ccf2766bdbeadfe51151f16113647e9d47693730888233369b919",
}
IMAGE_WIDTH = 1200
SMALL_WIDTH = 600
THUMBNAIL_WIDTH = 168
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
COLOUR_DPI = 300
AUTOMATIC = {"dewarp": True}
RUNS = ("tuned", "auto")
SUFFIXES = {None: "", "left": "_1L", "right": "_2R"}
# Label and icon of each mode in settings.json.
MODES = {
    "black-and-white": ("Black and white", "contrast"),
    "colour": ("Colour", "palette"),
    "mixed": ("Mixed", "image"),
    "inks": ("Flat inks", "droplets"),
}
type Settings = dict[str, dict]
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


def run_scantailor(cli: Path, pages: Path, folder: Path, settings: Settings | None) -> Path:
    """Run every stage, with each page's own settings or with automatic ones for None."""
    folder.mkdir(parents=True)
    project, output = folder / "project.json", folder / "output"
    subprocess.run([cli, "create", pages, project, "--output-dir", output], check=True, stdout=subprocess.DEVNULL)
    apply_settings(project, settings)
    subprocess.run([cli, "run", "--workers", WORKERS, project], check=True, stdout=subprocess.DEVNULL)
    return output


def apply_settings(project: Path, settings: Settings | None) -> None:
    data = json.loads(project.read_text(encoding="utf-8"))
    data["stage_defaults"]["deskew_auto_oblique"] = True
    if settings:
        data["stage_params"]["page_split"] = [
            {"page": {"image_id": image["id"], "sub_page": 0}, "params": {"layout_type": "single-uncut"}}
            for image in data["images"]
            if page_settings(settings, Path(image["id"]["file_path"]).stem, None).get("split") == "one-page"
        ]
    # The split isn't known yet, so name the whole page and both halves.
    data["stage_params"]["output"] = [
        {
            "page": {"image_id": image["id"], "sub_page": number},
            "params": output_params(
                page_settings(settings, Path(image["id"]["file_path"]).stem, part) if settings else AUTOMATIC
            ),
        }
        for image in data["images"]
        for number, part in enumerate((None, "left", "right"))
    ]
    project.write_text(json.dumps(data), encoding="utf-8")


def page_settings(settings: Settings, name: str, part: str | None) -> dict:
    return settings.get(f"{name}-{part}") or settings.get(name) or {}


def output_params(chosen: dict) -> dict:
    mode = chosen.get("mode", "black-and-white")
    params = {"dewarping": {"mode": "auto" if chosen.get("dewarp") else "off"}}
    if mode in ("colour", "mixed"):
        params["color_mode"] = {"colour": "colorOrGray", "mixed": "mixed"}[mode]
        params["output_dpi"] = {"horizontal": COLOUR_DPI, "vertical": COLOUR_DPI}
    if chosen.get("even_light"):
        params["color_common"] = {"normalize_illumination": True, "filling_color": "white"}
    if "pictures" in chosen:
        params["picture_shape"] = {"shape": chosen["pictures"]}
    params["binarization"] = {"method": chosen.get("threshold", "otsu"), "color_segmenter": {"enabled": mode == "inks"}}
    return params


def label_settings(chosen: dict, part: str | None) -> list[dict]:
    """Name each setting for the page. The ids are the ones that a program's gaps use."""
    mode = chosen.get("mode", "black-and-white")
    labels = [(mode, *MODES[mode])]
    if mode != "colour":
        method = chosen.get("threshold", "otsu")
        labels.append((method, f"{method.capitalize()} threshold", "contrast"))
    if chosen.get("even_light"):
        labels.append(("even_light", "Even out the light", "sun"))
    if "pictures" in chosen:
        labels.append((chosen["pictures"], f"{chosen['pictures'].capitalize()} pictures", "image"))
    labels.append(("dewarp", "Dewarping", "spline") if chosen.get("dewarp") else ("flat", "No dewarping", "scan-line"))
    if part:
        labels.append(("split", "Split into two pages", "columns-2"))
    elif "split" in chosen:
        labels.append(("one-page", "Keep as one page", "scan"))
    return [{"id": name, "label": label, "icon": icon} for name, label, icon in labels]


def ink(image: np.ndarray) -> np.ndarray:
    return cv2.adaptiveThreshold(image, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 31, 12)


def place(finished: Path, source_ink: np.ndarray, scale: float) -> tuple[float, np.ndarray]:
    """Shrink a finished page to the frame's scale and move it to where it fits the source best.

    It is only moved, never turned or stretched, so a different skew angle stays visible.
    A nearly blank page and a page of solid black have nothing to fit, so they are centred.
    """
    with Image.open(finished) as opened:
        dpi = float(opened.info["dpi"][0])
        page = np.asarray(opened.convert("RGB" if opened.mode in ("RGB", "P") else "L"))
    page = cv2.resize(page, None, fx=scale / dpi, fy=scale / dpi, interpolation=cv2.INTER_AREA)
    height, width = source_ink.shape
    down, across = height // 2, width // 2
    page = cv2.copyMakeBorder(page, down, down, across, across, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    gray = page
    if page.ndim == 3:
        gray, page = cv2.cvtColor(page, cv2.COLOR_RGB2GRAY), cv2.cvtColor(page, cv2.COLOR_RGB2BGR)
    solid = is_solid(gray, round(BLOCK * scale / SHRINK))
    page_ink = ink(gray)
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
    # The margins score by chance, so only look where most of the ink is in view.
    height, width = source.shape
    seen = cv2.boxFilter(np.float32(page), -1, (width, height), anchor=(0, 0), borderType=cv2.BORDER_CONSTANT)
    seen = seen[: fit.shape[0], : fit.shape[1]]
    fit[seen < seen.max() / 2] = 0
    _, score, _, (x, y) = cv2.minMaxLoc(fit)
    return score, x, y


def finished_pages(output: Path, name: str, part: str | None = None) -> list[Path]:
    """Find the pages made from a scan, or only the asked half if the program split it."""
    half = output / f"{name}{SUFFIXES[part]}.tif"
    if half.exists():
        return [half]
    return [p for p in sorted(output.glob("*.tif")) if re.fullmatch(re.escape(name) + r"(_1L|_2R)?", p.stem)]


def compare(
    frame: dict, sample: dict, chosen: dict, pages: Path, ours: Path, others: list[str], gaps: dict, out: Path
) -> dict:
    """Write ScanTailor's pictures of one page, and list which of the other programs' pictures are in `out`."""
    key = "-".join(filter(None, [frame["name"], frame["part"]]))
    zoom = IMAGE_WIDTH / frame["width"]
    size = (IMAGE_WIDTH, round(frame["height"] * zoom))
    source = cv2.imread(str(pages / f"{frame['name']}.tif"))
    # Smoothing first keeps small print from breaking up, since warpAffine does not average.
    if zoom < 1:
        source = cv2.GaussianBlur(source, (0, 0), 0.4 / zoom)
    source = cv2.warpAffine(source, zoom * np.array(frame["source_to_frame"]), size, borderValue=(70, 70, 70))
    write_both(out / "source", key, source)
    write(out / "thumbnail" / f"{key}.webp", shrink(source, THUMBNAIL_WIDTH), 70)
    source_ink = ink(cv2.cvtColor(source, cv2.COLOR_BGR2GRAY))
    made = {run: [] for run in RUNS}
    missing = {run: {program: dict(found) for program, found in gaps[run].get(key, {}).items()} for run in RUNS}
    for run in RUNS:
        output = ours / run
        placed = [
            place(p, source_ink, frame["dpi"] * zoom) for p in finished_pages(output, frame["name"], frame["part"])
        ]
        if placed:
            write_both(out / run / "scantailor", key, max(placed, key=lambda item: item[0])[1])
            made[run].append("scantailor")
            if frame["part"] and not (output / f"{frame['name']}{SUFFIXES[frame['part']]}.tif").exists():
                missing[run].setdefault("scantailor", {})["split"] = "kept both pages together"
        made[run] += [program for program in others if (out / run / program / f"{key}.webp").exists()]
    return {
        "key": key,
        "height": size[1],
        "made": made,
        "gaps": missing,
        "settings": {"tuned": label_settings(chosen, frame["part"]), "auto": label_settings(AUTOMATIC, frame["part"])},
        "why": chosen["why"],
        **{field: sample[field] for field in ("title", "year", "exercises", "tags", "item", "rights")},
    }


def shrink(image: np.ndarray, width: int) -> np.ndarray:
    scale = width / image.shape[1]
    return cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)


def write_both(folder: Path, key: str, image: np.ndarray) -> None:
    write(folder / f"{key}.webp", image, 75)
    write(folder / "small" / f"{key}.webp", shrink(image, SMALL_WIDTH), 70)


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
    settings = json.loads((ROOT / "settings.json").read_text(encoding="utf-8"))
    cv2.setNumThreads(1)
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        reference = fetch_stored("reference-pictures.zip", work / "reference", args.stored)
        programs = json.loads((reference / "programs.json").read_text(encoding="utf-8"))
        gaps = json.loads((reference / "gaps.json").read_text(encoding="utf-8"))
        names = [name for name in samples if name not in LEFT_OUT]
        subprocess.run([sys.executable, ROOT / "prepare.py", work / "pages", "--max-dpi", "300", *names], check=True)
        stored = f"scantailor-{release}.zip"
        print(f"{'Fetching the pages of' if stored in SHA256 else 'Running'} ScanTailor {release}", flush=True)
        if stored in SHA256:
            ours = fetch_stored(stored, work / "ours", args.stored)
            place_run = "on a desktop computer, because it needs more than this site's build server gives"
        else:
            cli = fetch_scantailor(release, work)
            ours = work / "ours"
            ours.mkdir()
            for run in RUNS:
                run_scantailor(cli, work / "pages", work / "run" / run, settings if run == "tuned" else None).rename(
                    ours / run
                )
            place_run = "on the server that built this site"
        shutil.copytree(reference / "img", args.out / "img", dirs_exist_ok=True)
        others = [program["id"] for program in programs]
        print("Comparing", flush=True)
        with ThreadPoolExecutor(min(4, os.cpu_count() or 1)) as pool:
            scans = list(
                pool.map(
                    lambda f: compare(
                        f,
                        samples[f["name"]],
                        page_settings(settings, f["name"], f["part"]),
                        work / "pages",
                        ours,
                        others,
                        gaps,
                        args.out / "img",
                    ),
                    frames,
                )
            )
    scantailor = {
        "id": "scantailor",
        "name": f"adehad/py-scantailor {release}",
        "short": f"py-scantailor {release.removeprefix('v')}",
        "url": f"{RELEASES}/tag/{release}",
        "method": f"The Linux build of {release} ran on the command line, {place_run}.",
    }
    data = {
        "release": release,
        "width": IMAGE_WIDTH,
        "small": SMALL_WIDTH,
        "programs": [scantailor, *programs],
        "scans": scans,
    }
    (args.out / "data.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    shutil.copy(SITE / "index.html", args.out / "index.html")
    print(f"Wrote {len(scans)} pages to {args.out}")


if __name__ == "__main__":
    main()
