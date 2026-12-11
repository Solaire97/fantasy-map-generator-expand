import { mean, quadtree } from "d3";
import { getPointsNumber } from "@/data/graph-density";
import { Measurers } from "@/model/annotations/measurers-generator";
import { Grid } from "@/model/graph/grid-generator";
import type { LatticeShift } from "@/model/graph/lattice";
import { Pack } from "@/model/graph/pack-generator";
import { MapRestoration } from "@/model/map-restoration";
import { Coordinates } from "@/model/physical/coordinates";
import { Features } from "@/model/physical/features-generator";
import { Ice } from "@/model/physical/ice-generator";
import { Temperature } from "@/model/physical/temperature-generator";
import type { GridGraph } from "@/types/grid-graph";
import type { PackedGraph } from "@/types/packed-graph";
import { isWater, SEA_LEVEL } from "@/utils/height-utils";

/** what an expansion adds: the cells of the new graph that no parent cell was carried to */
export interface NewArea {
  graph: GridGraph;
  parent: GridGraph;
  outside: Uint8Array; // 1 where the cell is new
}

/** growing the map keeps every parent point: the new graph is the old lattice extended by the shift */
export interface Expansion {
  shift: LatticeShift;
  seed: string;
  fill?: (area: NewArea) => void; // the heights of the new cells, the carried ones are already in place
  climate?: (area: NewArea) => void; // the precipitation of the new cells, once the temperatures are known
}

interface ResamplerProcessOptions {
  projection: (x: number, y: number) => [number, number];
  inverse: (x: number, y: number) => [number, number];
  scale: number;
  width?: number;
  height?: number;
  expansion?: Expansion;
  rivers?: "restore" | "generate";
  relief?: boolean; // carry the relief icons over
}

class Resampler {
  private smoothHeightmap() {
    grid.cells.h.forEach((height: number, newGridCell: number) => {
      const heights = [height, ...grid.cells.c[newGridCell].map((c: number) => grid.cells.h[c])];
      const meanHeight = mean(heights) as number;
      grid.cells.h[newGridCell] = isWater(newGridCell, grid) ? Math.min(meanHeight, 19) : Math.max(meanHeight, 20);
    });
  }

  private resamplePrimaryGridData(
    parentGrid: GridGraph,
    parentPack: PackedGraph,
    inverse: (x: number, y: number) => [number, number],
    scale: number,
    parentExtent: { width: number; height: number },
    expansion?: Expansion,
    carried?: Int32Array
  ): NewArea {
    grid.cells.h = new Uint8Array(grid.points.length);
    grid.cells.temp = new Int8Array(grid.points.length);
    grid.cells.prec = new Uint8Array(grid.points.length);

    const entries = parentPack.cells.p.map(([x, y], i) => [x, y, i]);
    const parentPackQ = quadtree(entries);
    const parentWaterQ = quadtree(entries.filter(([, , i]) => isWater(parentPack.cells.g[i], parentGrid)));
    const { width, height } = parentExtent;

    grid.points.forEach(([x, y]: [number, number], newGridCell: number) => {
      const [parentX, parentY] = inverse(x, y);
      const parentPackCell = parentPackQ.find(parentX, parentY, Infinity)?.[2];
      if (parentPackCell === undefined) return;
      const parentGridCell = parentPack.cells.g[parentPackCell];

      // beyond the old map is open sea, never land stretched from its edge
      const outside = parentX < 0 || parentX > width || parentY < 0 || parentY > height;
      const waterCell = outside ? parentWaterQ.find(parentX, parentY, Infinity)?.[2] : undefined;
      const depth = waterCell === undefined ? SEA_LEVEL - 1 : parentGrid.cells.h[parentPack.cells.g[waterCell]];
      grid.cells.h[newGridCell] = outside ? depth : parentGrid.cells.h[parentGridCell];
      grid.cells.temp[newGridCell] = parentGrid.cells.temp[parentGridCell];
      grid.cells.prec[newGridCell] = parentGrid.cells.prec[parentGridCell];
    });

    if (scale >= 2) this.smoothHeightmap();

    const outside = new Uint8Array(grid.points.length).fill(carried ? 1 : 0);
    carried?.forEach((newGridCell, parentGridCell) => {
      // a parent point is still where it was: its own values, not the ones of the packed cell nearest to it
      grid.cells.h[newGridCell] = parentGrid.cells.h[parentGridCell];
      grid.cells.temp[newGridCell] = parentGrid.cells.temp[parentGridCell];
      grid.cells.prec[newGridCell] = parentGrid.cells.prec[parentGridCell];
      outside[newGridCell] = 0;
    });
    const area = { graph: grid, parent: parentGrid, outside };
    expansion?.fill?.(area);
    return area;
  }

  process(config: ResamplerProcessOptions): void {
    const { projection, inverse, scale, expansion } = config;
    const parentGrid = structuredClone(grid);
    const snapshot = MapRestoration.snapshot();

    const { graph } = options.map;
    const parentExtent = { width: graph.width, height: graph.height };
    graph.width = config.width ?? graph.width;
    graph.height = config.height ?? graph.height;

    let carried: Int32Array | undefined;
    if (expansion) {
      // the cell count is the one of the extended lattice, the caller has set the density it stands for
      const expanded = Grid.expand(parentGrid, expansion.shift, expansion.seed);
      grid = expanded.graph;
      carried = expanded.slots;
    } else {
      graph.points = getPointsNumber(options.generation.graph.density);
      grid = Grid.generate(options.map.seed);
    }
    pack = {} as PackedGraph;

    const area = this.resamplePrimaryGridData(
      parentGrid,
      snapshot.pack,
      inverse,
      scale,
      parentExtent,
      expansion,
      carried
    );

    Features.markupGrid();
    Grid.addDeepDepressionLakes();
    Grid.openNearSeaLakes();

    Coordinates.calculate();
    Temperature.generate();
    expansion?.climate?.(area);

    Pack.generate();
    if (!pack.cells.i.length) throw new Error("The area holds no land");
    Features.markupPack();
    Ice.generate();
    Measurers.createDefaultRuler();

    // relief is placed anew for the new scale on the first draw, unless the caller keeps it
    MapRestoration.restore(snapshot, {
      projection,
      inverse,
      scale,
      rivers: config.rivers ?? "restore",
      relief: config.relief ?? false
    });
  }
}

export const Resample = new Resampler();
