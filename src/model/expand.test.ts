import { expect, it, vi } from "vitest";
import "./graph/grid-generator";
import { Grid } from "@/model/graph/grid-generator";
import { Options } from "@/model/options/options-model";
import { Expand, type ExpandRequest } from "./expand";

const setup = (coordinates = { latT: 40, latN: 60, latS: 20, lonT: 80, lonW: -10, lonE: 70 }) => {
  options = Options.getDefaultOptions();
  options.map.graph = { width: 800, height: 400, points: 2000, sampling: "square", jitter: 0.9 };
  options.map.geography.coordinates = coordinates;
  vi.stubGlobal("grid", Grid.generate("plan"));
};
const request = (sides: Partial<ExpandRequest["sides"]>): ExpandRequest => ({
  sides: { north: 0, south: 0, west: 0, east: 0, ...sides },
  terrain: "sea",
  seed: "1",
  landShare: 30,
  rivers: false
});

it("snaps the sides to whole cells and sizes the new map to hold the old lattice", () => {
  setup();
  const { spacing } = grid;
  const plan = Expand.plan(request({ west: spacing * 3.4, north: spacing * 2.2, east: 100, south: 55 }));

  expect(plan.shift.x).toBeCloseTo(spacing * 3, 5);
  expect(plan.shift.y).toBeCloseTo(spacing * 2, 5);
  expect(plan.width).toBeGreaterThanOrEqual(800 + plan.shift.x);
  expect(plan.height).toBeGreaterThanOrEqual(400 + plan.shift.y);
  expect(plan.added.east + plan.added.west).toBeCloseTo(plan.width - 800, 0);
  vi.unstubAllGlobals();
});

it("counts the cells the new lattice will have and picks the closest density", () => {
  setup();
  const plan = Expand.plan(request({ east: 800 }));
  const { cellsX, cellsY } = grid;

  expect(plan.cells).toBeGreaterThan(grid.points.length * 1.8);
  expect(plan.cells).toBeLessThan(grid.points.length * 2.2);
  expect(plan.cells).toBeCloseTo((cellsX * 2 + 1) * cellsY, -2);
  expect(plan.density).toBe(3); // 5000 cells, the step closest to ~4000
  vi.unstubAllGlobals();
});

it("flags a request that outgrows the globe and says how far each side can go", () => {
  setup({ latT: 40, latN: 85, latS: 45, lonT: 80, lonW: -10, lonE: 70 });
  const fits = Expand.plan(request({ south: 100 }));
  const exceeds = Expand.plan(request({ north: 400 }));

  expect(fits.exceeds).toBe(false);
  expect(exceeds.exceeds).toBe(true);
  expect(exceeds.limits.north).toBe(Math.floor(5 / (40 / 400))); // 5 degrees of 0.1 degree a pixel
  expect(exceeds.limits.south).toBe(Math.floor(135 / (40 / 400)));
  vi.unstubAllGlobals();
});

it("refuses nothing to add", () => {
  setup();
  expect(() => Expand.apply(request({}))).toThrow("There is nothing to add");
  vi.unstubAllGlobals();
});
