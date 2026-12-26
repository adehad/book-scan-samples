import type { Vec3 } from "./camera.ts";
import type { Options } from "./options.ts";
import { gaussianTable, randomIntegers } from "./random.ts";
import type { Raster } from "./raster.ts";
import type { Scene } from "./scene.ts";

const SWEEP_STEPS = 32768;
const LAMP_HEIGHT_MM = 350;
/** The scan samples the page this many times across and down each pixel. */
const SUBPIXELS = 2;
const SAMPLES = SUBPIXELS ** 2;

/** Takes the picture of the bent pages. */
export function renderScan(scene: Scene, flat: Raster, options: Options): Raster {
  const { width, height, origin, camera, scale, curve } = scene;
  const next = randomIntegers(options.seed);
  const lamp = new Lamp(placeLamp(scene, next), options.uneven_light);
  const noise = gaussianTable(next, options.noise);
  const seen = seenFromCamera(scene, options.shadow);
  const [paperRed, paperGreen, paperBlue] = options.paper.map((level) => level / 255 / SAMPLES);
  const [surroundRed, surroundGreen, surroundBlue] = options.surround;

  const data = new Uint8ClampedArray(width * height * 3);
  const ray = new Float64Array(6);
  const print = new Float64Array(3);

  for (let py = 0, out = 0; py < height; py++) {
    for (let px = 0; px < width; px++, out += 3) {
      print[0] = print[1] = print[2] = 0;
      let covered = 0;
      let pageShade = 0;
      for (let sample = 0; sample < SAMPLES; sample++) {
        const across = ((sample % SUBPIXELS) + 0.5) / SUBPIXELS;
        const along = (Math.floor(sample / SUBPIXELS) + 0.5) / SUBPIXELS;
        camera.castRay(px + across - origin[0], py + along - origin[1], ray);
        if (ray[5] <= 0) continue;
        const position = (camera.sweepOfRay(ray) - seen.start) / seen.step;
        if (!(position >= 0 && position < SWEEP_STEPS)) continue;
        const i = Math.floor(position);
        const part = position - i;
        const depth = seen.depth[i] + (seen.depth[i + 1] - seen.depth[i]) * part;
        const time = (depth - ray[2]) / ray[5];
        const y = ray[1] + time * ray[4];
        const flatY = y * scale;
        if (flatY < 0 || flatY >= flat.height) continue;
        addSample(flat, seen.flatX[i] + (seen.flatX[i + 1] - seen.flatX[i]) * part, flatY, print);
        if (covered++ === 0) {
          pageShade = seen.gutter[i] * lamp.light(ray[0] + time * ray[3], y, depth, seen.leanSine[i], seen.leanCosine[i]);
        }
      }

      let surroundShade = 0;
      if (covered < SAMPLES) {
        const time = ray[5] > 0 ? (curve.height - ray[2]) / ray[5] : 0;
        const light = lamp.light(ray[0] + time * ray[3], ray[1] + time * ray[4], curve.height, 0, 1);
        surroundShade = (1 - covered / SAMPLES) * light;
      }
      const a = next();
      const b = next();
      data[out] = print[0] * paperRed * pageShade + surroundRed * surroundShade + noise[a & 0xffff];
      data[out + 1] = print[1] * paperGreen * pageShade + surroundGreen * surroundShade + noise[a >>> 16];
      data[out + 2] = print[2] * paperBlue * pageShade + surroundBlue * surroundShade + noise[b & 0xffff];
    }
  }
  return { width, height, data };
}

/** What the camera sees at evenly spaced sweeps, from the left end of the paper to the right end. */
function seenFromCamera({ camera, curve, extent, scale }: Scene, shadow: number) {
  const [first, last] = extent;
  const pointAt = (i: number) => {
    const s = first + ((last - first) * i) / SWEEP_STEPS;
    const depth = curve.depth(Math.abs(s));
    return { s, depth, sweep: camera.sweepOfPoint(Math.sign(s) * curve.x(Math.abs(s)), depth) };
  };
  const start = pointAt(0).sweep;
  const step = (pointAt(SWEEP_STEPS).sweep - start) / SWEEP_STEPS;
  const flatX = new Float64Array(SWEEP_STEPS + 1);
  const gutter = new Float64Array(SWEEP_STEPS + 1);
  const leanSine = new Float64Array(SWEEP_STEPS + 1);
  const leanCosine = new Float64Array(SWEEP_STEPS + 1);
  const depth = new Float64Array(SWEEP_STEPS + 1);

  const fill = (i: number, s: number, depthThere: number) => {
    const lean = curve.angle(Math.abs(s)) * Math.sign(s);
    flatX[i] = (s - first) * scale;
    depth[i] = depthThere;
    gutter[i] = 1 - shadow * curve.closeness(Math.abs(s)) ** 3;
    leanSine[i] = Math.sin(lean);
    leanCosine[i] = Math.cos(lean);
  };

  let filled = 0;
  let before = pointAt(0);
  for (let i = 1; i <= SWEEP_STEPS; i++) {
    const after = pointAt(i);
    if (after.sweep <= before.sweep) {
      throw new Error(
        "The page hides part of itself from this camera. Lower --curl or --tilt-y, or raise --curl-reach or --camera-distance.",
      );
    }
    for (; filled <= SWEEP_STEPS && start + filled * step <= after.sweep; filled++) {
      const part = (start + filled * step - before.sweep) / (after.sweep - before.sweep);
      fill(filled, before.s + (after.s - before.s) * part, before.depth + (after.depth - before.depth) * part);
    }
    before = after;
  }
  // Rounding can leave the last entry just past the end of the paper.
  for (; filled <= SWEEP_STEPS; filled++) fill(filled, before.s, before.depth);
  return { start, step, flatX, depth, gutter, leanSine, leanCosine };
}

function placeLamp({ camera, pages, extent, scale }: Scene, next: () => number): Vec3 {
  const angle = (2 * Math.PI * next()) / 2 ** 32;
  const [x, y] = camera.pose.target;
  const halfWidth = (extent[1] - extent[0]) / 2;
  const halfHeight = pages[0].height / scale / 2;
  return [x + halfWidth * Math.cos(angle), y + halfHeight * Math.sin(angle), -LAMP_HEIGHT_MM];
}

class Lamp {
  constructor(
    private readonly place: Vec3,
    private readonly strength: number,
  ) {}

  /** Light on paper that leans towards the spine, relative to flat paper straight under the lamp. */
  light(x: number, y: number, z: number, leanSine: number, leanCosine: number): number {
    if (this.strength === 0) return 1;
    const dx = this.place[0] - x;
    const dy = this.place[1] - y;
    const dz = this.place[2] - z;
    const square = dx * dx + dy * dy + dz * dz;
    const facing = Math.max(0, -leanSine * dx - leanCosine * dz) / Math.sqrt(square);
    return 1 - this.strength * (1 - (facing * LAMP_HEIGHT_MM * LAMP_HEIGHT_MM) / square);
  }
}

/** Adds the colour at a point of the flat pages, using Catmull-Rom interpolation. */
function addSample({ width, height, data }: Raster, x: number, y: number, sum: Float64Array): void {
  const left = Math.floor(x - 0.5);
  const top = Math.floor(y - 0.5);
  const tx = x - 0.5 - left;
  const ty = y - 0.5 - top;
  const wx0 = ((2 - tx) * tx - 1) * tx * 0.5;
  const wx1 = ((3 * tx - 5) * tx * tx + 2) * 0.5;
  const wx2 = ((4 - 3 * tx) * tx + 1) * tx * 0.5;
  const wx3 = (tx - 1) * tx * tx * 0.5;
  const x0 = clampIndex(left - 1, width) * 3;
  const x1 = clampIndex(left, width) * 3;
  const x2 = clampIndex(left + 1, width) * 3;
  const x3 = clampIndex(left + 2, width) * 3;
  for (let j = 0; j < 4; j++) {
    const row = clampIndex(top - 1 + j, height) * width * 3;
    const wy =
      j === 0 ? ((2 - ty) * ty - 1) * ty * 0.5
      : j === 1 ? ((3 * ty - 5) * ty * ty + 2) * 0.5
      : j === 2 ? ((4 - 3 * ty) * ty + 1) * ty * 0.5
      : (ty - 1) * ty * ty * 0.5;
    const a = row + x0;
    const b = row + x1;
    const c = row + x2;
    const d = row + x3;
    sum[0] += wy * (wx0 * data[a] + wx1 * data[b] + wx2 * data[c] + wx3 * data[d]);
    sum[1] += wy * (wx0 * data[a + 1] + wx1 * data[b + 1] + wx2 * data[c + 1] + wx3 * data[d + 1]);
    sum[2] += wy * (wx0 * data[a + 2] + wx1 * data[b + 2] + wx2 * data[c + 2] + wx3 * data[d + 2]);
  }
}

function clampIndex(i: number, length: number): number {
  return i < 0 ? 0 : i >= length ? length - 1 : i;
}
