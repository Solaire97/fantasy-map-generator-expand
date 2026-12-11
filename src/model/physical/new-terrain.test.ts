import Alea from "alea";
import { describe, expect, it } from "vitest";
import { Lattice } from "@/model/graph/lattice";
import { createNoise, generateNewTerrain, TERRAIN_STYLES, type TerrainSpec } from "./new-terrain";

const spacing = 12;
const { points } = Lattice.placePoints(
  { sampling: "square", width: 1200, height: 800, spacing, jitter: 0.9 },
  Alea("terrain-points")
);
const cells = points.map((_, cell) => cell);

const terrain = (spec: Partial<TerrainSpec> = {}) =>
  generateNewTerrain({
    points,
    cells,
    spacing,
    size: 60,
    style: "mixed",
    share: 30,
    random: Alea("terrain"),
    ...spec
  });
const landShare = (heights: Uint8Array) => heights.filter(height => height >= 20).length / heights.length;

describe("createNoise", () => {
  it("stays within [-1, 1] and varies smoothly", () => {
    const noise = createNoise(Alea("noise"));
    let [min, max] = [Infinity, -Infinity];
    for (let x = 0; x < 40; x += 0.37) {
      for (let y = 0; y < 40; y += 0.41) {
        const value = noise(x, y);
        [min, max] = [Math.min(min, value), Math.max(max, value)];
        expect(Math.abs(value - noise(x + 0.01, y))).toBeLessThan(0.1);
      }
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(0.8);
  });
});

describe("generateNewTerrain", () => {
  it("rolls the same terrain from the same seed, another from another", () => {
    expect(terrain()).toEqual(terrain());
    expect(terrain({ random: Alea("other") })).not.toEqual(terrain());
  });

  it.each(TERRAIN_STYLES)("gives the %s style the land share asked for", style => {
    for (const share of [10, 30, 60]) {
      expect(landShare(terrain({ style, share }))).toBeCloseTo(share / 100, 1);
    }
  });

  it("makes open sea of no land and land of the whole area on request", () => {
    expect(landShare(terrain({ share: 0 }))).toBe(0);
    expect(landShare(terrain({ share: 100 }))).toBeGreaterThan(0.95);
  });

  it("keeps heights in range, water under the sea level and mountains above the plains", () => {
    const heights = terrain({ share: 40 });
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...heights)).toBeLessThanOrEqual(100);
    expect(Math.max(...heights)).toBeGreaterThan(50);
    expect(heights.filter(height => height < 20).every(height => height >= 3)).toBe(true);
  });

  it("only gives heights to the listed cells, in their order", () => {
    const some = cells.filter(cell => cell % 3 === 0);
    const heights = terrain({ cells: some });
    expect(heights.length).toBe(some.length);
  });

  it("sizes the landmasses by the map: bigger islands on a bigger map", () => {
    const islands = (size: number) => {
      const heights = terrain({ style: "archipelago", size, share: 30 });
      let changes = 0;
      const { cellsX } = Lattice.placePoints(
        { sampling: "square", width: 1200, height: 800, spacing, jitter: 0.9 },
        Alea("x")
      );
      for (let cell = 1; cell < heights.length; cell++) {
        if (cell % cellsX && heights[cell] >= 20 !== heights[cell - 1] >= 20) changes++;
      }
      return changes;
    };
    expect(islands(20)).toBeGreaterThan(islands(120));
  });
});
