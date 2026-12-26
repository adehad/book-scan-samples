# Book scan samples

Real pages for testing scan clean-up software such as [ScanTailor](https://github.com/adehad/py-scantailor): page splitting, deskewing, content detection, dewarping and black and white output.

![Every scan, turned upright](overview.jpg)

## What is here

| Folder or file | Contents |
| --- | --- |
| `scans/` | The source files, byte for byte as downloaded |
| `samples.json` | One entry per scan: size, source, rights, SHA-256, tags, and `turn_ccw`, the degrees to turn it counter-clockwise until the text is upright |
| `overview.jpg` | All the scans, in the order of `samples.json` |
| `bent-pages/` | A tool that bends flat pages into open-book scans |

The tool also writes the exact place of every point of the page, so you can measure how well software flattens it. See [its README](bent-pages/README.md).

Most files are camera originals from the Internet Archive. They still show the scanner bed, the cover and part of the facing page, and they lie on their side. The Archive presses pages under glass, so they are nearly flat. The microfilm pages curl slightly. The two `curled` photos show a thick book held open by hand.

The Internet Archive's metadata says 300 dpi for these books, but the pages measure closer to 600. Set the resolution yourself.

## Add a scan

Any Internet Archive book with a file named `ID_orig_jp2.tar` has camera originals. This address returns one page without the rest of the archive:

```text
https://archive.org/download/ID/ID_orig_jp2.tar/ID_orig_jp2%2FID_orig_0030.jp2
```

Search for more with `format:"Single Page Original JP2 Tar"`. Add the file to `scans/` unchanged and describe it in `samples.json`. Only add a scan whose book is out of copyright or whose licence allows sharing, and say which in `rights`.

## Rights

The books were published before 1931, so they are in the public domain in the United States. Check the rules where you live. The `curled` photos are by Matt Zucker, from [page_dewarp](https://github.com/mzucker/page_dewarp), under the [MIT licence](scans/curled-LICENSE.txt).
