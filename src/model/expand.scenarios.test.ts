// Expand on real generated maps: the old map stays where it is with all its data, the new area gets terrain
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sides } from "./expand";
import { generateMap, living, newViolations, violations } from "./real-map.testing";

const { Expand } = await import("./expand");
const { MapRestoration } = await import("./map-restoration");

const sides = (given: Partial<Sides>): Sides => ({ north: 0, south: 0, west: 0, east: 0, ...given });
const expand = (
  given: Partial<Sides>,
  terrain: "sea" | "mixed" | "continents" | "archipelago" = "mixed",
  rivers = true
) =>
  MapRestoration.transaction(() =>
    Expand.apply({ sides: sides(given), terrain, seed: "scenario", landShare: 40, rivers })
  );

/** the old map as it is to be found again after the lattice moved: by position */
function snapshot() {
  const { points } = grid;
  return {
    heights: points.map(([x, y], cell) => [x, y, grid.cells.h[cell]] as const),
    burgs: living(pack.burgs).map(burg => [burg.i, burg.name, burg.culture, burg.x, burg.y] as const),
    counts: {
      burgs: living(pack.burgs).length,
      states: living(pack.states).length,
      cultures: living(pack.cultures).length,
      markers: pack.markers.length,
      zones: pack.zones.length
    },
    rivers: pack.rivers.map(river => river.name),
    landCells: grid.cells.h.filter(height => height >= 20).length
  };
}

function expectOldMapKept(before: ReturnType<typeof snapshot>, shiftX: number, shiftY: number) {
  const key = (x: number, y: number) => `${Math.round(x * 100)}|${Math.round(y * 100)}`;
  const heights = new Map(grid.points.map(([x, y], cell) => [key(x, y), grid.cells.h[cell]]));
  // new terrain next to a valley mouth can turn a land depression of the old map into a lake: nothing else changes
  const changed = before.heights.filter(([x, y, height]) => heights.get(key(x + shiftX, y + shiftY)) !== height);
  expect(changed.length).toBeLessThanOrEqual(Math.ceil(before.heights.length / 200));
  for (const [x, y, height] of changed) {
    expect(height).toBeGreaterThanOrEqual(20);
    expect(heights.get(key(x + shiftX, y + shiftY))).toBe(19);
  }

  const burgs = new Map(living(pack.burgs).map(burg => [burg.i, burg]));
  for (const [i, name, culture] of before.burgs) {
    expect(burgs.get(i)?.name).toBe(name);
    expect(burgs.get(i)?.culture).toBe(culture);
  }
  const { rivers, landCells: _land, heights: _, burgs: __, ...kept } = before;
  expect({
    burgs: living(pack.burgs).length,
    states: living(pack.states).length,
    cultures: living(pack.cultures).length,
    markers: pack.markers.length,
    zones: pack.zones.length
  }).toEqual(kept.counts);
  for (const name of rivers) expect(pack.rivers.map(river => river.name)).toContain(name);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Expand", () => {
  const cases: [string, Partial<Sides>][] = [
    ["east", { east: 200 }],
    ["west", { west: 200 }],
    ["north", { north: 150 }],
    ["south", { south: 150 }],
    ["all sides", { north: 100, south: 100, west: 150, east: 150 }]
  ];

  for (const [name, given] of cases) {
    it(`grows the map to the ${name}, keeping the old map and adding land`, async () => {
      await generateMap({ seed: `expand-${name}` });
      const [before, sound, { width, height }] = [snapshot(), violations(), { ...options.map.graph }];
      const plan = Expand.plan({
        sides: sides(given),
        terrain: "mixed",
        seed: "scenario",
        landShare: 40,
        rivers: true
      });

      expand(given);

      expect(options.map.graph.width).toBe(plan.width);
      expect(options.map.graph.height).toBe(plan.height);
      expect(plan.width * plan.height).toBeGreaterThan(width * height);
      expectOldMapKept(before, plan.shift.x, plan.shift.y);
      expect(snapshot().landCells).toBeGreaterThan(before.landCells);
      expect(newViolations(sound)).toEqual([]);
    });
  }

  it("leaves the new area open sea on request", async () => {
    await generateMap({ seed: "expand-sea" });
    const [before, sound] = [snapshot(), violations()];
    const plan = Expand.plan({ sides: sides({ east: 200 }), terrain: "sea", seed: "x", landShare: 0, rivers: false });

    expand({ east: 200 }, "sea", false);

    expectOldMapKept(before, plan.shift.x, plan.shift.y);
    expect(snapshot().landCells).toBe(before.landCells);
    expect(pack.rivers.length).toBe(before.rivers.length);
    expect(newViolations(sound)).toEqual([]);
  });

  it("makes the same new area from the same seed", async () => {
    await generateMap({ seed: "expand-repeat" });
    const heights = () => Array.from(grid.cells.h);
    const start = structuredClone({ options, grid: grid.points });
    expand({ east: 200 });
    const first = heights();

    await generateMap({ seed: "expand-repeat" });
    expect(grid.points).toEqual(start.grid);
    expand({ east: 200 });

    expect(heights()).toEqual(first);
  });

  it("rolls the map back when the request cannot be met", async () => {
    await generateMap({ seed: "expand-rollback" });
    const before = snapshot();
    const { width, height } = options.map.graph;

    expect(() => expand({ east: 1e6 })).toThrow();

    expect(options.map.graph).toMatchObject({ width, height });
    expectOldMapKept(before, 0, 0);
  });
});
