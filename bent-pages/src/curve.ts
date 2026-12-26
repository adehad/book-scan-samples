const STEPS = 4096;
const STEEPEST_ANGLE = (80 * Math.PI) / 180;

/**
 * Cross-section of a page, addressed by the distance `s` along the paper from the spine.
 * The paper makes the angle `angleAtSpine * (1 - s / reach)^2` with the table and is flat beyond `reach`.
 * All lengths are in millimetres.
 */
export class PageCurve {
  readonly angleAtSpine: number;
  private readonly xs = new Float64Array(STEPS + 1);
  private readonly depths = new Float64Array(STEPS + 1);

  constructor(
    readonly height: number,
    readonly reach: number,
  ) {
    this.angleAtSpine = angleForHeight(height, reach);
    const step = reach / STEPS;
    for (let i = 0; i < STEPS; i++) {
      this.xs[i + 1] = this.xs[i] + Math.cos(this.angle((i + 0.5) * step)) * step;
    }
    for (let i = STEPS - 1; i >= 0; i--) {
      this.depths[i] = this.depths[i + 1] + Math.sin(this.angle((i + 0.5) * step)) * step;
    }
  }

  /** Angle between the paper and the table, in radians. */
  angle(s: number): number {
    return this.angleAtSpine * this.closeness(s) ** 2;
  }

  /** 1 at the spine, falling evenly to 0 where the page becomes flat. */
  closeness(s: number): number {
    return Math.max(0, 1 - s / this.reach);
  }

  /** Distance from the spine measured on the table. */
  x(s: number): number {
    return s >= this.reach ? this.xs[STEPS] + s - this.reach : this.interpolate(this.xs, s);
  }

  /** How far the paper lies below its flat part. */
  depth(s: number): number {
    return s >= this.reach ? 0 : this.interpolate(this.depths, s);
  }

  private interpolate(table: Float64Array, s: number): number {
    const position = (s / this.reach) * STEPS;
    const i = Math.min(STEPS - 1, Math.floor(position));
    return table[i] + (table[i + 1] - table[i]) * (position - i);
  }
}

function heightForAngle(angleAtSpine: number, reach: number): number {
  let sum = 0;
  for (let i = 0; i < STEPS; i++) sum += Math.sin(angleAtSpine * ((i + 0.5) / STEPS) ** 2);
  return (sum / STEPS) * reach;
}

function angleForHeight(height: number, reach: number): number {
  if (height === 0) return 0;
  const highest = heightForAngle(STEEPEST_ANGLE, reach);
  if (height > highest) {
    throw new Error(`A curl of ${height} mm needs a --curl-reach above ${reach} mm, which allows ${highest.toFixed(1)} mm.`);
  }
  let low = 0;
  let high = STEEPEST_ANGLE;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (heightForAngle(middle, reach) < height) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}
