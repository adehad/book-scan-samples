import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Command } from "./options.ts";
import { isUrl, loadPrints } from "./print.ts";
import { joinPages, writePng } from "./raster.ts";
import { renderScan } from "./render.ts";
import { type Page, Scene, type Side } from "./scene.ts";
import { describeTruth, type Truth } from "./truth.ts";

/** Writes `scan.png`, `flat.png` and `truth.json` into the output folder. */
export async function generate({ pages: sources, out, preset, options }: Command): Promise<Truth> {
  const prints = await loadPrints(sources, options);
  const singleSide: Side = options.spine === "left" ? "right" : "left";
  const sides: Side[] = prints.length === 2 ? ["left", "right"] : [singleSide];
  let flatX = 0;
  const pages = prints.map(({ width, height }, i): Page => {
    const page = { side: sides[i], width, height, flatX };
    flatX += width;
    return page;
  });

  const scene = new Scene(pages, options);
  const flat = joinPages(prints);
  const scan = renderScan(scene, flat, options);
  const names = sources.map((source) => (isUrl(source) ? source : basename(source)));
  const truth = describeTruth(scene, names, preset, options);

  await mkdir(out, { recursive: true });
  await writePng(join(out, "scan.png"), scan, options.dpi);
  await writePng(join(out, "flat.png"), flat, options.dpi);
  await Bun.write(join(out, "truth.json"), `${JSON.stringify(truth)}\n`);
  return truth;
}
