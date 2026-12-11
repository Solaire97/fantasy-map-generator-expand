// Heights for an area added to a map: gradient noise cut at the sea level that gives the requested share of land
import { SEA_LEVEL } from "@/utils/height-utils";
import { lerp, lim, minmax } from "@/utils/number-utils";

export const TERRAIN_STYLES = ["mixed", "continents", "archipelago"] as const;
export type TerrainStyle = (typeof TERRAIN_STYLES)[number];

export interface TerrainSpec {
  points: [number, number][]; // grid points, any cell not listed in `cells` is left out
  cells: number[]; // the cells to give heights to
  spacing: number; // grid step in pixels
  size: number; // the shorter side of the old map in cells: landmasses are sized by it
  style: TerrainStyle;
  share: number; // share of land in the area, 0–100
  random: () => number;
}

// wavelength of the landmasses as a fraction of `size`, and of the mountain ridges
const WAVELENGTH: Record<TerrainStyle, number> = { continents: 0.6, mixed: 0.4, archipelago: 0.18 };
const RIDGE_WAVELENGTH = 0.12;
const MIN_WAVELENGTH = 6; // cells: below it a landmass is a speck

type Noise2D = (x: number, y: number) => number;

/** classic 2D gradient noise in [-1, 1], its permutation rolled from the given source of randomness */
export function createNoise(random: () => number): Noise2D {
  const order = Array.from({ length: 256 }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const perm = Uint8Array.from({ length: 512 }, (_, i) => order[i & 255]);

  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (hash: number, x: number, y: number) => {
    const angle = (hash & 7) * (Math.PI / 4);
    return Math.cos(angle) * x + Math.sin(angle) * y;
  };

  return (x, y) => {
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [xf, yf] = [x - xi, y - yi];
    const [u, v] = [fade(xf), fade(yf)];
    const [x0, y0] = [xi & 255, yi & 255];
    const aa = perm[perm[x0] + y0];
    const ab = perm[perm[x0] + y0 + 1];
    const ba = perm[perm[x0 + 1] + y0];
    const bb = perm[perm[x0 + 1] + y0 + 1];
    const bottom = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
    const top = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);
    return minmax(lerp(bottom, top, v) * Math.SQRT2, -1, 1);
  };
}

/** layers of noise, each twice as fine and `gain` as strong as the one before; in [-1, 1] */
function fractal(noise: Noise2D, x: number, y: number, octaves: number, gain = 0.5): number {
  let [sum, amplitude, total, frequency] = [0, 1, 0, 1];
  for (let octave = 0; octave < octaves; octave++) {
    sum += amplitude * noise(x * frequency + octave * 17.3, y * frequency - octave * 9.1);
    total += amplitude;
    amplitude *= gain;
    frequency *= 2;
  }
  return sum / total;
}

/** heights for the listed cells, in the order of `cells` */
export function generateNewTerrain(spec: TerrainSpec): Uint8Array {
  const { points, cells, spacing, size, style, share, random } = spec;
  const noise = createNoise(random);
  const ridges = createNoise(random);
  const wavelength = Math.max(WAVELENGTH[style] * size, MIN_WAVELENGTH) * spacing;
  const ridgeLength = Math.max(RIDGE_WAVELENGTH * size, MIN_WAVELENGTH) * spacing;
  const [offsetX, offsetY] = [random() * 1000, random() * 1000]; // the same seed rolls the same terrain

  const values = Float64Array.from(cells, cell => {
    const [x, y] = points[cell];
    const [nx, ny] = [x + offsetX, y + offsetY];
    const base = fractal(noise, nx / wavelength, ny / wavelength, 5);
    if (style !== "mixed") return base;
    return base * 0.7 + fractal(noise, ny / (wavelength * 0.45), nx / (wavelength * 0.45), 4) * 0.3;
  });

  // the sea level cuts the noise where the requested share of the cells stays above it
  const sorted = Float64Array.from(values).sort();
  const landShare = minmax(share, 0, 100) / 100;
  const cut = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - landShare)))] ?? 0;
  const [lowest, highest] = [sorted[0] ?? 0, sorted[sorted.length - 1] ?? 0];

  return Uint8Array.from(values, (value, index) => {
    if (value < cut || landShare === 0) {
      const depth = (cut - value) / (cut - lowest || 1); // 0 at the shore, 1 in the deep
      return lim(Math.round(SEA_LEVEL - 1 - 14 * depth ** 0.7));
    }

    const [x, y] = points[cells[index]];
    const height = (value - cut) / (highest - cut || 1); // 0 at the shore, 1 on the summit
    const ridge = 1 - Math.abs(fractal(ridges, (x + offsetY) / ridgeLength, (y + offsetX) / ridgeLength, 3));
    return lim(Math.round(SEA_LEVEL + 3 + 34 * height ** 0.9 + 32 * ridge ** 2 * height ** 1.3));
  });
}
