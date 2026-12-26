export type Vec3 = [number, number, number];
export type Point = [number, number];

export interface CameraPose {
  /** Millimetres from the target, or 0 for a view without perspective. */
  distance: number;
  tiltX: number;
  tiltY: number;
  rotation: number;
  /** Pixels per millimetre at the target. */
  scale: number;
  target: Vec3;
}

/** World axes: x to the right, y down the page, z away from the camera. Image points are relative to the target's. */
export class Camera {
  readonly perspective: boolean;
  private readonly rows: [Vec3, Vec3, Vec3];
  private readonly rayTerms: Float64Array;

  constructor(readonly pose: CameraPose) {
    this.perspective = pose.distance > 0;
    this.rows = viewRotation(pose);
    this.rayTerms = this.findRayTerms();
  }

  project([x, y, z]: Vec3): Point {
    const { target, distance, scale } = this.pose;
    const offset: Vec3 = [x - target[0], y - target[1], z - target[2]];
    const [right, down, away] = this.rows.map((row) => dot(row, offset)) as Vec3;
    if (!this.perspective) return [right * scale, down * scale];
    if (away + distance <= 0) throw new Error("The page reaches behind the camera. Raise --camera-distance.");
    const zoom = (scale * distance) / (away + distance);
    return [right * zoom, down * zoom];
  }

  /** Writes the origin and then the direction of the ray through an image point into `ray`. */
  castRay(u: number, v: number, ray: Float64Array): void {
    const terms = this.rayTerms;
    ray[0] = terms[0] + terms[1] * u + terms[2] * v;
    ray[1] = terms[3] + terms[4] * u + terms[5] * v;
    ray[2] = terms[6] + terms[7] * u + terms[8] * v;
    ray[3] = terms[9] + terms[10] * u + terms[11] * v;
    ray[4] = terms[12] + terms[13] * u + terms[14] * v;
    ray[5] = terms[15] + terms[16] * u + terms[17] * v;
  }

  /**
   * One number per plane through the camera parallel to the spine.
   * A point of the page and the ray that sees it share the same number, whatever their y.
   */
  sweepOfPoint(x: number, z: number): number {
    const { target, distance } = this.pose;
    const away = this.rows[2];
    if (!this.perspective) return x - (z * away[0]) / away[2];
    return (x - target[0] + away[0] * distance) / (z - target[2] + away[2] * distance);
  }

  sweepOfRay(ray: Float64Array): number {
    const slope = ray[3] / ray[5];
    return this.perspective ? slope : ray[0] - ray[2] * slope;
  }

  /** Every ray component is `constant + a * u + b * v`. Lists those three numbers for each of the six. */
  private findRayTerms(): Float64Array {
    const { target, distance, scale } = this.pose;
    const [right, down, away] = this.rows;
    const slopes = [0, 1, 2].map((i) => [right[i] / scale, down[i] / scale]);
    const origins = target.map((value, i) => (this.perspective ? [value - away[i] * distance, 0, 0] : [value, ...slopes[i]]));
    const directions = away.map((value, i) => (this.perspective ? [value * distance, ...slopes[i]] : [value, 0, 0]));
    return Float64Array.from([...origins, ...directions].flat());
  }
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** Turns the page in its own plane first, then tilts the view over the bottom and the right edge. */
function viewRotation({ tiltX, tiltY, rotation }: CameraPose): [Vec3, Vec3, Vec3] {
  const [sx, cx, sy, cy, sr, cr] = [tiltX, tiltY, rotation].flatMap((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return [Math.sin(angle), Math.cos(angle)];
  });
  const right: Vec3 = [cr, -sr, 0];
  const down: Vec3 = [sr, cr, 0];
  const mix = (a: Vec3, p: number, b: Vec3, q: number) => a.map((value, i) => value * p + b[i] * q) as Vec3;
  const tiltedRight = mix(right, cy, [0, 0, 1], sy);
  const tiltedAway = mix(right, -sy, [0, 0, 1], cy);
  return [tiltedRight, mix(down, cx, tiltedAway, sx), mix(down, -sx, tiltedAway, cx)];
}
