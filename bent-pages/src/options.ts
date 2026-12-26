import { parseArgs } from "node:util";

export type Colour = [number, number, number];

export interface Shape {
  curl: number;
  curl_reach: number;
  camera_distance: number;
  tilt_x: number;
  tilt_y: number;
  rotation: number;
  margin: number;
  shadow: number;
  uneven_light: number;
  noise: number;
  paper: Colour;
  surround: Colour;
}

export interface Options extends Shape {
  seed: number;
  dpi: number;
  page_height: number;
  page_width: number;
  spine: "left" | "right";
  size?: [number, number];
}

export interface Command {
  pages: string[];
  out: string;
  preset: string;
  options: Options;
}

export const PRESETS: Record<string, Shape> = {
  flatbed: {
    curl: 6, curl_reach: 32, camera_distance: 0, tilt_x: 0, tilt_y: 0, rotation: 0.5, margin: 5,
    shadow: 0.6, uneven_light: 0, noise: 1.5, paper: [250, 247, 238], surround: [206, 206, 202],
  },
  overhead: {
    curl: 14, curl_reach: 60, camera_distance: 600, tilt_x: 0, tilt_y: 0, rotation: 0.4, margin: 12,
    shadow: 0.4, uneven_light: 0.25, noise: 2, paper: [244, 236, 216], surround: [38, 38, 40],
  },
  handheld: {
    curl: 26, curl_reach: 85, camera_distance: 380, tilt_x: 14, tilt_y: 4, rotation: 2, margin: 12,
    shadow: 0.45, uneven_light: 0.7, noise: 4, paper: [240, 229, 204], surround: [92, 72, 56],
  },
};

const DEFAULTS = { preset: "overhead", out: "out", seed: 1, dpi: 300, page_height: 225, page_width: 150 };

/** Limits of every option that takes a number, and its line in the help text. */
const NUMBERS: Record<string, [number, number, string]> = {
  curl: [0, 100, "depth of the spine below the flat part of the page, mm"],
  curl_reach: [1, 1000, "distance from the spine, along the paper, where the curl starts, mm"],
  camera_distance: [0, 1e5, "camera to page, mm; 0 removes perspective"],
  tilt_x: [-45, 45, "camera lean towards the bottom edge, degrees"],
  tilt_y: [-45, 45, "camera lean towards the right edge, degrees"],
  rotation: [-45, 45, "clockwise turn of the page in the scan, degrees"],
  margin: [0, 1000, "surround around the pages, mm"],
  shadow: [0, 1, "darkness of the gutter at the spine"],
  uneven_light: [0, 1, "strength of a lamp whose place comes from the seed"],
  noise: [0, 100, "standard deviation of the sensor noise, grey levels of 255"],
  seed: [0, 2 ** 32 - 1, "seed for the noise and the lamp"],
  dpi: [20, 2400, "resolution of the scan and the flat pages"],
  page_height: [10, 2000, "height of the paper, mm"],
  page_width: [10, 2000, "width of the paper for a URL, mm; an image keeps its proportions"],
};

const TEXTS: Record<string, string> = {
  page: "image file or http(s) URL; give it twice for a left and a right page",
  out: "output folder",
  preset: Object.keys(PRESETS).join(", "),
  spine: "side of a single page that is bound: left or right",
  size: "scan size in pixels, such as 2400x3200; fits the pages when left out",
  paper: "paper tint, such as #f4ecd8",
  surround: "colour around the pages, such as #262628",
};

export function helpText(): string {
  const lines = [...Object.entries(TEXTS), ...Object.entries(NUMBERS).map(([name, row]) => [name, row[2]])];
  return [
    "Usage: bun src/cli.ts --page <image or URL> [--page <image or URL>] [options]",
    "",
    ...lines.map(([name, text]) => `  --${toFlag(name).padEnd(17)}${text}`),
  ].join("\n");
}

/** Reads the command line, or returns null when it asks for help. */
export function parseCommand(argv: string[]): Command | null {
  const names = [...Object.keys(TEXTS), ...Object.keys(NUMBERS)];
  const { values } = parseArgs({
    // parseArgs refuses a separate value that starts with a dash, such as a negative angle.
    args: argv.flatMap((arg, i) => (isNegative(arg) ? [] : isNegative(argv[i + 1]) ? [`${arg}=${argv[i + 1]}`] : [arg])),
    options: {
      help: { type: "boolean", short: "h" },
      ...Object.fromEntries(names.map((name) => [toFlag(name), { type: "string" as const, multiple: name === "page" }])),
    },
  }) as { values: Record<string, unknown> };
  if (values.help) return null;

  const text = (name: string) => values[toFlag(name)] as string | undefined;
  const pages = (values.page as string[] | undefined) ?? [];
  if (pages.length < 1 || pages.length > 2) throw new Error("Give --page once or twice.");

  const preset = text("preset") ?? DEFAULTS.preset;
  if (!Object.hasOwn(PRESETS, preset)) throw new Error(`--preset must be one of ${Object.keys(PRESETS).join(", ")}.`);
  const spine = text("spine") ?? "left";
  if (spine !== "left" && spine !== "right") throw new Error("--spine must be left or right.");

  const { seed, dpi, page_height, page_width } = DEFAULTS;
  const options: Options = { ...PRESETS[preset], seed, dpi, page_height, page_width, spine };
  for (const name of Object.keys(NUMBERS)) {
    const value = text(name);
    if (value !== undefined) Object.assign(options, { [name]: parseNumber(name, value) });
  }
  for (const name of ["paper", "surround"] as const) {
    const value = text(name);
    if (value !== undefined) options[name] = parseColour(name, value);
  }
  const size = text("size");
  if (size !== undefined) options.size = parseSize(size);
  return { pages, out: text("out") ?? DEFAULTS.out, preset, options };
}

function toFlag(name: string): string {
  return name.replaceAll("_", "-");
}

function isNegative(arg: string | undefined): boolean {
  return arg !== undefined && /^-[\d.]/.test(arg);
}

function parseNumber(name: string, text: string): number {
  const [least, most] = NUMBERS[name];
  const value = text.trim() === "" ? NaN : Number(text);
  if (!(value >= least && value <= most)) throw new Error(`--${toFlag(name)} must be a number from ${least} to ${most}.`);
  if (name === "seed" && !Number.isInteger(value)) throw new Error("--seed must be a whole number.");
  return value;
}

function parseColour(name: string, text: string): Colour {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(text);
  if (!match) throw new Error(`--${name} must be a colour such as #f4ecd8.`);
  return match.slice(1).map((part) => parseInt(part, 16)) as Colour;
}

function parseSize(text: string): [number, number] {
  const match = /^(\d+)x(\d+)$/.exec(text);
  if (!match) throw new Error("--size must look like 2400x3200.");
  return [Number(match[1]), Number(match[2])];
}
