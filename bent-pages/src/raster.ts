import sharp, { type Sharp } from "sharp";

/** Eight-bit RGB pixels, row by row. */
export interface Raster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export async function toRaster(image: Sharp): Promise<Raster> {
  const { data, info } = await image
    .flatten({ background: "white" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`Expected 3 colour channels, got ${info.channels}.`);
  return { width: info.width, height: info.height, data };
}

export async function writePng(path: string, { width, height, data }: Raster, dpi: number): Promise<void> {
  await sharp(data, { raw: { width, height, channels: 3 } })
    .withDensity(dpi)
    .png()
    .toFile(path);
}

/** Joins pages of equal height from left to right. */
export function joinPages(pages: Raster[]): Raster {
  if (pages.length === 1) return pages[0];
  const width = pages.reduce((sum, page) => sum + page.width, 0);
  const height = pages[0].height;
  const data = new Uint8Array(width * height * 3);
  let left = 0;
  for (const page of pages) {
    for (let y = 0; y < height; y++) {
      data.set(page.data.subarray(y * page.width * 3, (y + 1) * page.width * 3), (y * width + left) * 3);
    }
    left += page.width;
  }
  return { width, height, data };
}
