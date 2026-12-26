import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { PageCurve } from "../src/curve.ts";
import { generate } from "../src/generate.ts";
import { parseCommand } from "../src/options.ts";
import { type Raster, toRaster } from "../src/raster.ts";
import type { Truth } from "../src/truth.ts";

const DPI = 100;
const PAGE = { width: 600, height: 900 };
const PAGE_HEIGHT_MM = (PAGE.height / DPI) * 25.4;
const MARKER_RADIUS = 5;

type Channels = [number, number, number];
interface Marker {
  colour: Channels;
  column: number;
  row: number;
}

const RED: Channels = [255, 0, 0];
const GREEN: Channels = [0, 255, 0];
const BLUE: Channels = [0, 0, 255];
const CYAN: Channels = [0, 255, 255];
const MAGENTA: Channels = [255, 0, 255];
const YELLOW: Channels = [255, 255, 0];
/** One marker near the spine, one in the middle and one near the outer edge. */
const LEFT_MARKERS: Marker[] = [
  { colour: RED, column: 31, row: 5 },
  { colour: GREEN, column: 16, row: 22 },
  { colour: BLUE, column: 2, row: 41 },
];
const RIGHT_MARKERS: Marker[] = [
  { colour: CYAN, column: 1, row: 40 },
  { colour: MAGENTA, column: 5, row: 3 },
  { colour: YELLOW, column: 30, row: 23 },
];

let folder: string;
let leftPage: string;
let rightPage: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "bent-pages-"));
  leftPage = await drawPage("left.png", LEFT_MARKERS);
  rightPage = await drawPage("right.png", RIGHT_MARKERS);
});

afterAll(() => rm(folder, { recursive: true, force: true }));

async function drawPage(name: string, markers: Marker[]): Promise<string> {
  const circles = markers.map(({ colour, column, row }) => {
    const [x, y] = [(column / 32) * PAGE.width, (row / 44) * PAGE.height];
    return `<circle cx="${x}" cy="${y}" r="${MARKER_RADIUS}" fill="rgb(${colour})"/>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE.width}" height="${PAGE.height}">${circles.join("")}</svg>`;
  const path = join(folder, name);
  await sharp(Buffer.from(svg)).flatten({ background: "white" }).png().toFile(path);
  return path;
}

async function run(name: string, flags: string): Promise<{ out: string; truth: Truth }> {
  const out = join(folder, name);
  const shared = ["--dpi", `${DPI}`, "--page-height", `${PAGE_HEIGHT_MM}`, "--paper", "#ffffff", "--surround", "#808080", "--out", out];
  await generate(parseCommand([...shared, ...flags.split(" ")])!);
  return { out, truth: await Bun.file(join(out, "truth.json")).json() };
}

/** Centre of the pixels of one colour, looking through the whole image. */
function findMarker({ width, height, data }: Raster, colour: Channels): [number, number] {
  let [sum, sumX, sumY] = [0, 0, 0];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 3) {
      let bright = 255;
      let dark = 0;
      for (let c = 0; c < 3; c++) {
        if (colour[c] > 0) bright = Math.min(bright, data[i + c]);
        else dark = Math.max(dark, data[i + c]);
      }
      const strength = bright - dark;
      if (strength < 40) continue;
      sum += strength;
      sumX += strength * (x + 0.5);
      sumY += strength * (y + 0.5);
    }
  }
  expect(sum).toBeGreaterThan(0);
  return [sumX / sum, sumY / sum];
}

/** Largest distance in pixels between a marker found in the scan and its place in the grid. */
async function largestMarkerError(out: string, truth: Truth): Promise<number> {
  const scan = await toRaster(sharp(join(out, "scan.png")));
  const errors = truth.pages.flatMap((page) => {
    const markers = page.side === "left" ? LEFT_MARKERS : RIGHT_MARKERS;
    return markers.map(({ colour, column, row }) => {
      const [x, y] = findMarker(scan, colour);
      const [expectedX, expectedY] = page.grid.scan[row][column];
      return Math.hypot(x - expectedX, y - expectedY);
    });
  });
  return Math.max(...errors);
}

test("the curve keeps lengths along the paper and drops by the curl height", () => {
  const curve = new PageCurve(26, 85);
  const step = 0.05;
  let walked = 0;
  let largestGap = 0;
  for (let i = 0; i < 3000; i++) {
    const [from, to] = [i * step, (i + 1) * step];
    walked += Math.hypot(curve.x(to) - curve.x(from), curve.depth(to) - curve.depth(from));
    largestGap = Math.max(largestGap, Math.abs(walked - to));
  }
  expect(largestGap).toBeLessThan(0.001);
  expect(curve.depth(0)).toBeCloseTo(26, 6);
  expect(curve.angle(0)).toBeGreaterThan(curve.angle(20));
  expect(curve.angle(85)).toBe(0);
});

test("markers on a curled spread seen in perspective lie where the grid says", async () => {
  const { out, truth } = await run("curled", `--preset handheld --page ${leftPage} --page ${rightPage}`);
  const error = await largestMarkerError(out, truth);
  console.log(`Largest marker error: ${error.toFixed(3)} px`);
  expect(error).toBeLessThan(1);
});

test("the seed decides every byte of the scan", async () => {
  const flags = `--preset handheld --dpi 40 --page ${rightPage} --seed`;
  const scans = [];
  for (const [name, seed] of [["first", 7], ["again", 7], ["other", 8]]) {
    const { out } = await run(`${name}`, `${flags} ${seed}`);
    scans.push(await Bun.file(join(out, "scan.png")).bytes());
  }
  expect(Bun.hash(scans[1])).toBe(Bun.hash(scans[0]));
  expect(Bun.hash(scans[2])).not.toBe(Bun.hash(scans[0]));
});

test.each(["0", "600"])("a flat page under a straight camera at distance %s keeps its geometry", async (distance) => {
  const flags = `--curl 0 --rotation 0 --margin 0 --camera-distance ${distance} --page ${rightPage}`;
  const { out, truth } = await run(`flat-${distance}`, flags);
  const { flat_x, flat_y, scan } = truth.pages[0].grid;
  expect(truth.scan).toEqual(truth.flat);
  const gaps = scan.flatMap((row, j) => row.map(([x, y], i) => Math.hypot(x - flat_x[i], y - flat_y[j])));
  expect(Math.max(...gaps)).toBeLessThan(0.001);
  expect(await largestMarkerError(out, truth)).toBeLessThan(0.1);
});
