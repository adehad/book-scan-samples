# Bent pages

This tool bends flat pages into photos and scans of an open book, and records where every part of the page went. Use it to score dewarping software against an exact answer.

![The flatbed, overhead and handheld presets](example.jpg)

## Use

It needs [Bun](https://bun.com) 1.4 or later. Pages given as a URL also need Chrome, Edge or Chromium, which Bun finds by itself. Set `BUN_CHROME_PATH` if it does not.

```bash
bun install
bun src/cli.ts --preset flatbed --page left.png --page right.png --out out/flatbed
bun src/cli.ts --preset overhead --page https://www.gutenberg.org/cache/epub/11/pg11-images.html#chap01 --out out/overhead
bun src/cli.ts --preset handheld --page page.png --seed 7 --out out/handheld
bun src/cli.ts --curl 0 --shadow 0 --rotation 0 --page page.png --out out/flat
bun test
```

One `--page` makes a single page, two make a left and a right page. If both are the same URL, the right page continues one screen further down.

Images can be PNG, JPEG, WebP or TIFF. Convert the JP2 files in `../scans` first, for example with Pillow, and crop them to one upright page.

| Output | Contents |
| --- | --- |
| `scan.png` | The picture of the bent pages |
| `flat.png` | The same print, flat, without tint, shadow, light or noise. Two pages stand side by side |
| `truth.json` | The parameters and where the page lies in the scan |

The same images, options and seed give the same bytes in `scan.png` on the same machine. A web page can change between runs. To repeat a single page made from a URL, pass its `flat.png` as the page.

## Parameters

| Option | Meaning | flatbed | overhead (default) | handheld |
| --- | --- | --- | --- | --- |
| `--curl` | Depth of the spine below the flat part of the page, mm | 6 | 14 | 26 |
| `--curl-reach` | Distance from the spine, along the paper, where the curl starts, mm | 32 | 60 | 85 |
| `--camera-distance` | Camera to page, mm. 0 removes perspective | 0 | 600 | 380 |
| `--tilt-x` | Camera lean towards the bottom edge, degrees | 0 | 0 | 14 |
| `--tilt-y` | Camera lean towards the right edge, degrees | 0 | 0 | 4 |
| `--rotation` | Clockwise turn of the page, degrees | 0.5 | 0.4 | 2 |
| `--margin` | Surround around the pages, mm | 5 | 12 | 12 |
| `--shadow` | Darkness of the gutter at the spine, 0 to 1 | 0.6 | 0.4 | 0.45 |
| `--uneven-light` | Strength of a lamp whose place comes from the seed, 0 to 1 | 0 | 0.25 | 0.7 |
| `--noise` | Standard deviation of the sensor noise, in grey levels of 255 | 1.5 | 2 | 4 |
| `--paper` | Paper tint | `#faf7ee` | `#f4ecd8` | `#f0e5cc` |
| `--surround` | Colour around the pages | `#cececa` | `#262628` | `#5c4838` |

These do not depend on the preset:

| Option | Meaning | Default |
| --- | --- | --- |
| `--seed` | Seed for the noise and the lamp | 1 |
| `--dpi` | Resolution of the scan and the flat pages | 300 |
| `--page-height` | Height of the paper, mm | 225 |
| `--page-width` | Width of the paper for a URL, mm. An image keeps its proportions | 150 |
| `--spine` | Bound side of a single page, `left` or `right` | `left` |
| `--size` | Scan size in pixels, such as `2400x3200` | Fits the pages |
| `--out` | Output folder | `out` |

## Geometry

The page is a curve in cross-section, extended straight along the spine. At a distance `s` from the spine, measured along the paper, the paper makes this angle with the table:

```text
angle(s) = angle_at_spine * (1 - s / reach)^2    for s < reach
angle(s) = 0                                     for s >= reach
```

Position and depth are the sums of `cos(angle)` and `sin(angle)` along the paper. The print therefore never stretches on the paper, and only the view shortens it. The tool picks `angle_at_spine` so that the spine lies `--curl` below the flat part.

A pinhole camera looks at the middle of the pages, or an orthographic one when the distance is 0. The dpi holds for the flat part of the paper at that middle point. The tool stops with an error if a page would hide part of itself.

The shading is an approximation: the gutter shadow follows the distance from the spine, and one lamp lights the paper by angle and distance. There is no lens distortion, blur or show-through.

## truth.json

Positions are in pixels from the top left corner of the image, so the centre of the first pixel is at (0.5, 0.5). OpenCV puts that centre at (0, 0), so subtract 0.5 there.

| Field | Contents |
| --- | --- |
| `scan`, `flat` | Width and height of the images |
| `preset`, `parameters` | Every option used, with the seed |
| `spine_angle_degrees` | Angle of the paper at the spine |
| `pages[].source`, `pages[].side` | The file name or URL, and `left` or `right` |
| `pages[].flat_box` | Where the page lies in `flat.png` |
| `pages[].outline` | Edge of the page in the scan, clockwise from its top left corner |
| `pages[].grid` | 33 columns by 45 rows, evenly spaced on the flat page, edges included |

`grid.scan[row][column]` is the `[x, y]` in `scan.png` of the point `(grid.flat_x[column], grid.flat_y[row])` in `flat.png`.

## Example image

The outer two spreads use `armory.jp2` and `music.jp2` from `../scans`. The middle one is Project Gutenberg's edition of *Alice's Adventures in Wonderland*. All three books are out of copyright in the United States.
