import { Camera, type Point, type Vec3 } from "./camera.ts";
import { PageCurve } from "./curve.ts";
import type { Options } from "./options.ts";

const MM_PER_INCH = 25.4;
const EDGE_POINTS = 128;

export type Side = "left" | "right";

export interface Page {
  side: Side;
  /** Pixel size in the flat image. */
  width: number;
  height: number;
  /** Left edge of the page in the flat image. */
  flatX: number;
}

/** The bent pages, the camera, and the size of the picture it takes. The renderer and the ground truth both use it. */
export class Scene {
  readonly scale: number;
  readonly curve: PageCurve;
  readonly camera: Camera;
  readonly width: number;
  readonly height: number;
  /** Where the camera's target lands in the scan. */
  readonly origin: Point;

  constructor(
    readonly pages: Page[],
    options: Options,
  ) {
    this.scale = options.dpi / MM_PER_INCH;
    this.curve = new PageCurve(options.curl, options.curl_reach);
    const narrowest = Math.min(...pages.map((page) => page.width)) / this.scale;
    if (options.curl_reach > narrowest) {
      throw new Error(`--curl-reach must not exceed the page width of ${narrowest.toFixed(1)} mm.`);
    }

    const [first, last] = this.extent.map((s) => Math.sign(s) * this.curve.x(Math.abs(s)));
    this.camera = new Camera({
      distance: options.camera_distance,
      tiltX: options.tilt_x,
      tiltY: options.tilt_y,
      rotation: options.rotation,
      scale: this.scale,
      target: [(first + last) / 2, pages[0].height / this.scale / 2, 0],
    });

    const points = pages.flatMap((page) => this.outline(page, [0, 0]));
    const [left, right] = range(points.map((point) => point[0]));
    const [top, bottom] = range(points.map((point) => point[1]));
    const margin = Math.round(options.margin * this.scale);
    // The tolerance keeps rounding noise from adding a pixel to a page of whole-pixel size.
    const needed = [right - left, bottom - top].map((length) => Math.ceil(length - 1e-6));
    [this.width, this.height] = options.size ?? needed.map((length) => length + 2 * margin);
    if (this.width < needed[0] || this.height < needed[1]) {
      throw new Error(`The pages need a --size of at least ${needed.join("x")}.`);
    }
    this.origin = [
      Math.floor((this.width - needed[0]) / 2) - left,
      Math.floor((this.height - needed[1]) / 2) - top,
    ];
  }

  /** Distance along the paper from the spine to the left and right ends, negative on the left page. */
  get extent(): [number, number] {
    const width = (side: Side) => (this.pages.find((page) => page.side === side)?.width ?? 0) / this.scale;
    return [-width("left"), width("right")];
  }

  /** Scan position of a point given in pixels of the flat page. */
  toScan(page: Page, x: number, y: number, origin = this.origin): Point {
    const s = (page.side === "left" ? page.width - x : x) / this.scale;
    const direction = page.side === "left" ? -1 : 1;
    const world: Vec3 = [direction * this.curve.x(s), y / this.scale, this.curve.depth(s)];
    const [u, v] = this.camera.project(world);
    return [u + origin[0], v + origin[1]];
  }

  /** Outline of a page in the scan, clockwise from its top left corner. */
  outline(page: Page, origin = this.origin): Point[] {
    const xs = Array.from({ length: EDGE_POINTS + 1 }, (_, i) => (i / EDGE_POINTS) * page.width);
    return [
      ...xs.map((x) => this.toScan(page, x, 0, origin)),
      ...xs.reverse().map((x) => this.toScan(page, x, page.height, origin)),
    ];
  }
}

function range(values: number[]): [number, number] {
  return [Math.min(...values), Math.max(...values)];
}
