# Book scan samples

43 real scans for testing scan clean-up software such as [ScanTailor](https://github.com/adehad/py-scantailor): page splitting, deskewing, content detection, dewarping and output.

![Every scan, turned upright](overview.jpg)

## What is here

| Folder or file | Contents |
| --- | --- |
| `scans/` | The source files, byte for byte as downloaded |
| `samples.json` | One entry per scan, described below |
| `settings.json` | The settings that suit each scan, described below |
| `prepare.py` | Converts the scans to upright TIFF files |
| `overview.jpg` | All the scans, in the order of `samples.json` |
| `bent-pages/` | A tool that bends flat pages into open-book scans |
| `site/` | Builds the [results site](https://book-scan-samples.readthedocs.io), described below |

`bent-pages` also writes the exact place of every point of the page, so you can measure how well software flattens it. See [its README](bent-pages/README.md).

## Use the scans

Many programs cannot open JPEG 2000 files. This writes TIFF files that they can, with the resolution set:

```bash
uv run prepare.py out --max-dpi 200
uv run prepare.py out music cover
```

`--max-dpi` shrinks each scan by a whole factor, but not below that resolution. The newspaper is 24 inches tall, so process it on its own if your software gives every page the same sheet size.

| Field in `samples.json` | Meaning |
| --- | --- |
| `turn_ccw` | Degrees to turn the stored pixels counter-clockwise until the page is upright. If your software applies `exif_orientation` itself, don't apply both |
| `dpi` | Resolution to assume. It comes from the source where that states one, and is an estimate for the phone photos |
| `pages` | Pages a correct page split gives. Part of a facing page doesn't count |
| `exercises` | What the scan is here to test |
| `tags` | What the scan shows, such as `spread`, `halftone`, `right-to-left` or `strong-curl` |
| `sha256`, `download`, `item`, `rights` | Checksum, source and rights of the file |

There are no expected results yet for skew angles or content boxes. For geometry with an exact answer, use `bent-pages`.

## Settings for each scan

`settings.json` says how a person would set up ScanTailor for each scan, with a short reason in `why`. A name such as `flatbed-spread-left` gives one half of a spread its own settings. A setting that is left out keeps its default.

| Field | Values | Default |
| --- | --- | --- |
| `mode` | `black-and-white`, `colour`, `mixed` for pictures among text, `inks` for black and white that keeps each ink's colour | `black-and-white` |
| `threshold` | Method that decides what is black, such as `otsu`, `sauvola`, `wolf` or `bradley` | `otsu` |
| `pictures` | Shape of the pictures in `mixed`: `free` or `rectangular` | `free` |
| `even_light` | `true` evens out the light on a colour page and makes its margins white | `false` |
| `dewarp` | `true` flattens a curved page | `false` |
| `split` | `one-page` keeps a scan that looks like a spread whole | automatic |

## See the results

[book-scan-samples.readthedocs.io](https://book-scan-samples.readthedocs.io) puts each scan next to the page that ScanTailor makes from it, with a slider, a fade or an overlay. You can compare two ScanTailor releases there, or compare ScanTailor with other programs. It opens on the pages made with `settings.json`. **Automatic** shows the same scans with one set of defaults for all of them.

The site has one version per ScanTailor release, and each version is a tag in this repository with the same name. To add a release once it has a Linux download, push its tag here:

```bash
git tag v1.0.0
git push origin v1.0.0
```

Push one tag at a time. GitHub tells Read the Docs nothing about a push of more than three tags. Read the Docs downloads that release, runs it over the scans and publishes the pages. `latest` runs the newest full release. To build the pages on a Linux x64 machine:

```bash
uv run site/build.py out --release v1.0.0
```

Automatic oblique is on for every page. The automatic run also turns on dewarping. The newspaper is left out, because its sheet size would apply to every page.

Some pages are too slow to make during the build, so it downloads them from the [reference results](https://github.com/adehad/book-scan-samples/releases/tag/reference-results-2):

| File | Contents |
| --- | --- |
| `reference-pictures.zip` | Pictures of the tuned and automatic pages of each other program, placed over the scans. `gaps.json` lists the settings that had no effect on a page |
| `reference-results-2.zip` | The full-size pages that those pictures come from. The build doesn't need them |
| `scantailor-*.zip` | Tuned and automatic pages of ScanTailor pre-releases that need more time or memory than a Read the Docs build has |

`SHA256` in `site/build.py` lists the files that the build downloads.

## What the scans are like

- **Camera originals.** Most are from the Internet Archive. They still show the scanner bed and part of the facing page, and they lie on their side. The pages are pressed under glass, so they are nearly flat.
- **Spreads.** Two flatbed scans, one phone photo and one pair of colour prints. `map-across-fold` looks like a spread but is a single picture.
- **Curl.** `curled-left`, `photo-page` and `photo-manuscript-spread` are hand-held photos of curved pages.
- **Vertical and right-to-left text.** See the next section.
- **One book.** `plain-*` and `run-*` are five pages of the same book.

## Writing directions

| Direction | Scans |
| --- | --- |
| Vertical, columns from right to left | `vertical-japanese`, `chinese-column-rules`, `chinese-tiny-tiers`, `manchu-chinese` |
| Vertical, columns from left to right | `mongolian` |
| Horizontal, right to left | `arabic-script-columns`, `arabic-script-margin-notes`, `arabic-unframed`, `urdu-nastaliq`, `hebrew-talmud` |
| Vertical and horizontal on one page | `japanese-in-english`, `chinese-sideways-latin` |
| Right to left and left to right on one page | `bitonal`, `hebrew-english-columns` |

The tags `vertical-text`, `right-to-left` and `mixed-direction` select them in `samples.json`. `right-to-left` also covers vertical text whose columns run that way.

## Not covered

- a spread from a book that reads right to left
- a table or plate printed sideways in an upright book
- a flatbed spread with a tilted spine
- a run of eight or more pages in order

## Add a scan

Add a scan only if it shows something the others do not. Any Internet Archive book with a file named `ID_orig_jp2.tar` has camera originals. This address returns one page without the rest of the archive:

```text
https://archive.org/download/ID/ID_orig_jp2.tar/ID_orig_jp2%2FID_orig_0030.jp2
```

Search for more with `format:"Single Page Original JP2 Tar"`. Add the file to `scans/` unchanged and describe it in `samples.json`. The book must be out of copyright, or its licence must allow sharing. Say which in `rights`. Read the date on the title page or colophon, because catalogue dates can be wrong by decades.

## Rights

`rights` in `samples.json` gives the terms of each scan. All the works date from before 1931, except `curled-left`, whose edition is unknown. Works published before 1931 are in the public domain in the United States. Check the rules where you live.

These files have a licence that asks for credit:

| Scan | Credit | Licence |
| --- | --- | --- |
| `curled-left` | Matt Zucker, from [page_dewarp](https://github.com/mzucker/page_dewarp) | [MIT](scans/curled-LICENSE.txt) |
| `flatbed-spread` | Kevin Desmond (TrouvéInventor), from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:1887_auxanoscope_adapt%C3%A9_pour_la_Ligue_d%27Enseignement.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `photo-manuscript-spread` | Daniel Case, from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:12th-century_vellum_book_at_NYBG%27s_Mertz_Library.jpg) | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| `newspaper` | Louisville daily journal, from the [Internet Archive](https://archive.org/details/xt7ksn012f65) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

`overview.jpg` contains small copies of all of them.
