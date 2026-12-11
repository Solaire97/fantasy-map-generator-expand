// Grows the map on any side: the old cells stay where they are, the new area gets terrain of its own
import Alea from "alea";
import { POINTS_BY_DENSITY } from "@/data/graph-density";
import { Grid } from "@/model/graph/grid-generator";
import { Lattice, type LatticeShift } from "@/model/graph/lattice";
import { generateNewTerrain, type TerrainStyle } from "@/model/physical/new-terrain";
import { Precipitation } from "@/model/physical/precipitation-generator";
import { Relief } from "@/model/physical/relief-generator";
import { type Expansion, type NewArea, Resample } from "@/model/resample";
import { t } from "@/utils/i18n";
import { lerp, lim, minmax, rn } from "@/utils/number-utils";

export const SIDES = ["north", "west", "east", "south"] as const;
export type Side = (typeof SIDES)[number];
export type Sides = Record<Side, number>;

export interface ExpandRequest {
  sides: Sides; // pixels to add on each side
  terrain: "sea" | TerrainStyle; // `sea` leaves the new area open water
  seed: string;
  landShare: number; // share of the new area that is land, 0–100
  rivers: boolean; // generate rivers in the new land, the old rivers are kept
}

export interface ExpandPlan {
  shift: LatticeShift; // how far the old points move: whole cells
  added: Sides; // pixels each side really grows by
  limits: Sides; // pixels each side can grow by before the map outgrows the globe
  exceeds: boolean; // the request is beyond them: latitudes and longitudes are then compressed to fit the globe
  width: number;
  height: number;
  cells: number;
  density: number; // the density step closest to the cell count
}

export const COMFORT_CELLS = POINTS_BY_DENSITY[13]; // the most the Points slider offers; beyond it everything is slow and heavy
export const MAX_CELLS = 1_000_000;
const BLEND_CELLS = 8; // how many cells the old edge takes to give way to the generated terrain

const smoothstep = (value: number) => {
  const x = minmax(value, 0, 1);
  return x * x * (3 - 2 * x);
};

class ExpandModule {
  /** the numbers behind a request: snapped to the lattice and checked against the globe */
  plan(request: ExpandRequest): ExpandPlan {
    const { width, height } = options.map.graph;
    const { dx, dy } = Lattice.getSteps(grid.sampling, grid.spacing);
    const limits = this.getLimits();
    const wanted = Object.fromEntries(
      SIDES.map(side => [side, Math.max(Math.round(request.sides[side]) || 0, 0)])
    ) as Sides;

    const shift = Lattice.snapShift(wanted.west, wanted.north, grid);
    const east = Math.round(wanted.east / dx) * dx;
    const south = Math.round(wanted.south / dy) * dy;
    const newWidth = Math.ceil(width + shift.x + east); // never under the old lattice
    const newHeight = Math.ceil(height + shift.y + south);

    const { cellsX, cellsY } = this.countCells(newWidth, newHeight);
    const cells = cellsX * cellsY;
    const added = {
      north: rn(shift.y, 1),
      west: rn(shift.x, 1),
      east: rn(newWidth - width - shift.x, 1),
      south: rn(newHeight - height - shift.y, 1)
    };
    const exceeds = SIDES.some(side => added[side] > limits[side]);
    return {
      shift,
      added,
      limits,
      exceeds,
      width: newWidth,
      height: newHeight,
      cells,
      density: this.getDensity(cells)
    };
  }

  /** how far each side can grow before the map would reach beyond the poles or the date line */
  getLimits(): Sides {
    const { latT, latN, latS, lonW, lonE } = options.map.geography.coordinates;
    const perPixel = latT / options.map.graph.height; // degrees per pixel, the same on both axes
    const px = (degrees: number) => (perPixel > 0 ? Math.max(0, Math.floor(degrees / perPixel)) : 0);
    return { north: px(90 - latN), south: px(latS + 90), west: px(lonW + 180), east: px(180 - lonE) };
  }

  /** the lattice size of a map extent, counted as the lattice itself does */
  private countCells(width: number, height: number): { cellsX: number; cellsY: number } {
    const { dx, dy, rowOffset, triangleShift } = Lattice.getSteps(grid.sampling, grid.spacing);
    return {
      cellsX: Math.floor((width - rowOffset / 2 + 0.5 * dx - 1e-10) / dx),
      cellsY: Math.floor((height - triangleShift + 0.5 * dy - 1e-10) / dy)
    };
  }

  /** the density step whose cell count is closest, in ratio, to the given one */
  private getDensity(cells: number): number {
    const steps = Object.entries(POINTS_BY_DENSITY).map(([density, points]) => ({ density: +density, points }));
    const distance = ({ points }: { points: number }) => Math.abs(Math.log(points / cells));
    return steps.reduce((best, step) => (distance(step) < distance(best) ? step : best)).density;
  }

  /** grow the map: the old cells keep their place and their data, the new area is generated */
  apply(request: ExpandRequest): void {
    const plan = this.plan(request);
    const { added } = plan;
    if (!SIDES.some(side => added[side])) throw new Error(t("There is nothing to add"));
    if (plan.cells > MAX_CELLS) {
      throw new Error(
        t("The new map would have {{cells}} cells, the limit is {{limit}}", { cells: plan.cells, limit: MAX_CELLS })
      );
    }

    const { width, height } = options.map.graph;
    const { shift } = plan;
    const terrain = this.createTerrain(request, plan);
    const expansion: Expansion = { shift, seed: `${options.map.seed}-${request.seed}`, ...terrain };
    const hadRelief = Boolean(pack.relief?.length);
    const oldRivers = pack.rivers.map(river => [river, river.lock] as const);

    this.relocateGeography(plan);
    options.generation.graph.density = plan.density;
    options.map.graph.points = POINTS_BY_DENSITY[plan.density];

    // a locked river survives the regeneration of the rivers: every old one is kept that way
    if (request.rivers) for (const river of pack.rivers) river.lock = true;
    try {
      Resample.process({
        projection: (x, y) => [x + shift.x, y + shift.y],
        inverse: (x, y) => [x - shift.x, y - shift.y],
        scale: 1,
        width: plan.width,
        height: plan.height,
        expansion,
        rivers: request.rivers ? "generate" : "restore",
        relief: true
      });
    } finally {
      const locks = new Map(oldRivers.map(([river, lock]) => [river.i, lock]));
      for (const river of [...oldRivers.map(([old]) => old), ...(pack.rivers ?? [])]) {
        if (!locks.has(river.i)) continue; // a river generated in the new area
        if (locks.get(river.i)) river.lock = true;
        else delete river.lock;
      }
    }

    if (hadRelief) {
      const [x0, y0, x1, y1] = [shift.x, shift.y, shift.x + width, shift.y + height];
      Relief.regenerate(cell => {
        const [x, y] = pack.cells.p[cell];
        return x < x0 || x > x1 || y < y0 || y > y1;
      });
    }
  }

  /**
   * The canvas grows around the map, so km per pixel stay the same: the map keeps its place on the globe and its box
   * of latitudes and longitudes grows by the added pixels. Where the box would pass the globe it is pulled back onto it
   */
  private relocateGeography(plan: ExpandPlan): void {
    const { geography, graph } = options.map;
    const { latT, latN, lonW } = geography.coordinates;
    const perPixel = latT / graph.height;

    const newLatT = Math.min((latT * plan.height) / graph.height, 180);
    const newLonT = Math.min((plan.width / plan.height) * newLatT, 360);
    const newLatN = minmax(latN + plan.shift.y * perPixel, newLatT - 90, 90);
    const newLonE = minmax(lonW - plan.shift.x * perPixel + newLonT, newLonT - 180, 180);

    const share = (free: number, offset: number) => (free > 0 ? rn(minmax((offset / free) * 100, 0, 100), 2) : 50);
    geography.mapSize = rn((newLatT / 180) * 100, 2);
    geography.latitude = share(180 - newLatT, 90 - newLatN);
    geography.longitude = share(360 - newLonT, 180 - newLonE);
  }

  /** the heights and the precipitation of the new area; none for open sea, which the resampling gives already */
  private createTerrain(request: ExpandRequest, plan: ExpandPlan): Pick<Expansion, "fill" | "climate"> {
    if (request.terrain === "sea") return {};

    const { shift } = plan;
    let edgeCells = new Int32Array(0); // the old cell closest to every new one
    let blend = new Float32Array(0); // 0 at the old edge, 1 in the open new area

    const fill = ({ graph, parent, outside }: NewArea) => {
      const cells = Array.from(graph.cells.i).filter(cell => outside[cell]);
      const heights = generateNewTerrain({
        points: graph.points,
        cells,
        spacing: graph.spacing,
        size: Math.min(parent.cellsX, parent.cellsY),
        style: request.terrain as TerrainStyle,
        share: request.landShare,
        random: Alea(`${request.seed}-terrain`)
      });

      // the old edge gives way to the new terrain over a few cells, fewer where the new area is a thin strip
      const depth = Math.min(...SIDES.map(side => plan.added[side]).filter(Boolean));
      const reach = minmax(depth * 0.45, 3 * graph.spacing, BLEND_CELLS * graph.spacing);
      const [oldWidth, oldHeight] = [
        plan.width - plan.added.west - plan.added.east,
        plan.height - plan.added.north - plan.added.south
      ];
      edgeCells = new Int32Array(graph.points.length).fill(-1);
      blend = new Float32Array(graph.points.length);

      cells.forEach((cell, index) => {
        const [x, y] = graph.points[cell];
        const [parentX, parentY] = [x - shift.x, y - shift.y];
        const [edgeX, edgeY] = [minmax(parentX, 0, oldWidth), minmax(parentY, 0, oldHeight)];
        const weight = smoothstep(Math.hypot(parentX - edgeX, parentY - edgeY) / reach);
        const edgeCell = Grid.findCell(edgeX, edgeY, parent);
        edgeCells[cell] = edgeCell;
        blend[cell] = weight;
        graph.cells.h[cell] = lim(Math.round(lerp(parent.cells.h[edgeCell], heights[index], weight)));
      });
    };

    const climate = ({ graph, parent, outside }: NewArea) => {
      const prec = Precipitation.compute(graph.cells.h, graph.cells.temp);
      graph.cells.prec.forEach((_, cell) => {
        if (!outside[cell]) return;
        graph.cells.prec[cell] = Math.round(lerp(parent.cells.prec[edgeCells[cell]], prec[cell], blend[cell]));
      });
    };

    return { fill, climate };
  }
}

export const Expand = new ExpandModule();
