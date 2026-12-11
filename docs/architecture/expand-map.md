# Expand Map

Tools -> Create -> Expand adds area on any side of a finished map. The old map stays where it is, point for point, with all its data; only the new area is generated.

## How it works

- **Lattice**: `Lattice.expandPoints` lays out the new, larger lattice and writes the old grid points into it, shifted by whole lattice steps (`Lattice.snapShift`). Old points are bit-identical, only the new slots are jittered. All five samplings are supported.
- **Grid**: `Grid.expand` builds the Voronoi graph on those points and returns `slots`, the new cell of every old cell.
- **Resample**: `Resample.process` takes an `expansion`. Old cells are copied to their slots (height, temperature, precipitation); cells with no parent are `outside` and get `expansion.fill`. `MapRestoration` then carries burgs, states, routes, rivers, markers, zones, labels and relief over by position, as for Transform and Submap.
- **Terrain**: `src/model/physical/new-terrain.ts` makes gradient noise (seeded) and cuts it at the sea level so the asked share of the new area is land. Near the seam the heights are blended with the old edge, so there is no cliff. Precipitation is blended the same way.
- **Rivers**: with "Generate rivers" the old rivers are locked for the run, so they keep their course and the new ones flow around them.
- **Geography**: the scale in km per pixel is kept. When the map would leave the globe its latitude and longitude are compressed (the UI shows a warning).
- **Cells**: the new map is capped at 1 000 000 cells. FMG itself offers up to 100 000, so beyond that the dialog warns: expansion takes minutes, and the map is heavy to draw and save. The points density is the step nearest to the new cell count (at most 13).

## Compatibility

The result is an ordinary FMG map: it is saved as a `.map` of the current version and loads in the upstream Generator. Old `.map` files are migrated by the usual loader first.

## Cost

Measured from a 3 000-cell map in Node, and in Chromium from a 10 000-cell one. Time grows faster than the cell count.

| Cells   | Time               | Memory                    |
| ------- | ------------------ | ------------------------- |
| 100 000 | 16 s               | 0.6 GB                    |
| 300 000 | 85 s               | 1.4 GB                    |
| 950 000 | 6.6 min (Node)     | 3.2 GB                    |
| 950 000 | 6.5 min (Chromium) | 1.8 GB heap, 316 MB `.map` |

## Known limits

- The new area has no cultures, states or burgs: use the Regenerate tools to fill it.
- Land depressions of the old map that the new terrain closes at the seam can become lakes; this affects a handful of cells at most.
- A few burgs (about 5%) are re-snapped to a pack cell at most one cell away.
- The operation is irreversible, as Transform is: save the `.map` first.

## Tests

- `src/model/expand.test.ts`, `src/model/physical/new-terrain.test.ts`, `src/model/graph/lattice.test.ts`: unit.
- `src/model/expand.scenarios.test.ts`: real generated maps (`npm run test:scenarios`).
