import type { Point } from "./camera.ts";
import type { Page, Scene } from "./scene.ts";
import type { Options } from "./options.ts";

const GRID_COLUMNS = 33;
const GRID_ROWS = 45;

/** Everything a scoring script needs to compare a dewarped page with the flat one. */
export function describeTruth(scene: Scene, sources: string[], preset: string, options: Options) {
  const last = scene.pages[scene.pages.length - 1];
  return {
    scan: { width: scene.width, height: scene.height },
    flat: { width: last.flatX + last.width, height: last.height },
    preset,
    parameters: options,
    spine_angle_degrees: (scene.curve.angleAtSpine * 180) / Math.PI,
    pages: scene.pages.map((page, i) => ({
      source: sources[i],
      side: page.side,
      flat_box: { x: page.flatX, y: 0, width: page.width, height: page.height },
      outline: scene.outline(page).map(rounded),
      grid: describeGrid(scene, page),
    })),
  };
}

export type Truth = ReturnType<typeof describeTruth>;

function describeGrid(scene: Scene, page: Page) {
  const xs = Array.from({ length: GRID_COLUMNS }, (_, i) => (i / (GRID_COLUMNS - 1)) * page.width);
  const ys = Array.from({ length: GRID_ROWS }, (_, j) => (j / (GRID_ROWS - 1)) * page.height);
  return {
    columns: GRID_COLUMNS,
    rows: GRID_ROWS,
    flat_x: xs.map((x) => page.flatX + x),
    flat_y: ys,
    scan: ys.map((y) => xs.map((x) => rounded(scene.toScan(page, x, y)))),
  };
}

function rounded([x, y]: Point): Point {
  return [Number(x.toFixed(4)), Number(y.toFixed(4))];
}
