# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow"]
# ///
"""Convert the scans to upright TIFF files with their resolution set.

Usage: uv run prepare.py OUT [--max-dpi 300] [NAME ...]
"""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).parent
Image.MAX_IMAGE_PIXELS = None


def convert(sample: dict, out: Path, max_dpi: int | None) -> None:
    dpi = sample["dpi"]
    with Image.open(ROOT / sample["file"]) as scan:
        page = scan.convert("RGB") if scan.mode not in ("1", "L", "RGB") else scan.copy()
    factor = 1 if max_dpi is None or page.mode == "1" else max(1, dpi // max_dpi)
    if sample["turn_ccw"]:
        page = page.rotate(sample["turn_ccw"], expand=True)
    if factor > 1:
        page = page.reduce(factor)
    resolution = (dpi / factor, dpi / factor)
    compression = "group4" if page.mode == "1" else "tiff_lzw"
    page.save(out / f"{sample['name']}.tif", dpi=resolution, compression=compression)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("out", type=Path)
    parser.add_argument("names", nargs="*", help="scans to convert; all when left out")
    parser.add_argument("--max-dpi", type=int, help="shrink by a whole factor, but not below this")
    args = parser.parse_args()
    samples = json.loads((ROOT / "samples.json").read_text(encoding="utf-8"))
    unknown = set(args.names) - {sample["name"] for sample in samples}
    if unknown:
        parser.error(f"no such scan: {', '.join(sorted(unknown))}")
    chosen = [s for s in samples if not args.names or s["name"] in args.names]
    args.out.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda sample: convert(sample, args.out, args.max_dpi), chosen))
    print(f"Wrote {len(chosen)} pages to {args.out}")


if __name__ == "__main__":
    main()
