import sharp from "sharp";
import type { Options } from "./options.ts";
import { type Raster, toRaster } from "./raster.ts";

const CSS_WIDTH = 640;
const URL_MARGIN_MM = 12;
const MM_PER_INCH = 25.4;

/** Loads what is printed on each page, at the size and resolution of the paper. */
export async function loadPrints(sources: string[], options: Options): Promise<Raster[]> {
  const prints: Raster[] = [];
  for (const [i, source] of sources.entries()) {
    const screensBefore = sources.slice(0, i).filter((earlier) => earlier === source).length;
    prints.push(isUrl(source) ? await loadUrl(source, screensBefore, options) : await loadImage(source, options));
  }
  return prints;
}

export function isUrl(source: string): boolean {
  return /^https?:\/\//i.test(source);
}

async function loadImage(path: string, { dpi, page_height }: Options): Promise<Raster> {
  const image = sharp(path, { autoOrient: true });
  return toRaster(image.resize({ height: Math.round((page_height * dpi) / MM_PER_INCH) }));
}

async function loadUrl(url: string, screensBefore: number, options: Options): Promise<Raster> {
  const pixels = (mm: number) => Math.round((mm * options.dpi) / MM_PER_INCH);
  const margin = pixels(URL_MARGIN_MM);
  const width = pixels(options.page_width) - 2 * margin;
  const height = pixels(options.page_height) - 2 * margin;
  if (width < 1 || height < 1) throw new Error(`A URL needs a page larger than ${2 * URL_MARGIN_MM} mm each way.`);

  const screenshot = await takeScreenshot(url, screensBefore, Math.round((CSS_WIDTH * height) / width), width / CSS_WIDTH);
  return toRaster(
    sharp(screenshot)
      .resize({ width, height, fit: "fill" })
      .extend({ top: margin, bottom: margin, left: margin, right: margin, background: "white" }),
  );
}

async function takeScreenshot(url: string, screensBefore: number, height: number, deviceScaleFactor: number): Promise<Buffer> {
  await using view = new Bun.WebView({ backend: { type: "chrome", url: false } });
  await view.navigate("about:blank");
  await view.cdp("Emulation.setDeviceMetricsOverride", { width: CSS_WIDTH, height, deviceScaleFactor, mobile: false });
  await view.cdp("Emulation.setScrollbarsHidden", { hidden: true });
  await view.navigate(url);
  await view.evaluate(`(async () => {
    await document.fonts.ready;
    scrollBy({ top: ${screensBefore * height}, behavior: "instant" });
    await Promise.all([...document.images]
      .filter((image) => { const box = image.getBoundingClientRect(); return box.bottom > 0 && box.top < innerHeight; })
      .map((image) => image.decode().catch(() => {})));
  })()`);
  return await view.screenshot({ encoding: "buffer", format: "png" });
}
