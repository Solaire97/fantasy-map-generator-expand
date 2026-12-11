import { cellsDensityColor } from "@/data/graph-density";
import {
  COMFORT_CELLS,
  Expand,
  type ExpandPlan,
  type ExpandRequest,
  MAX_CELLS,
  SIDES,
  type Side,
  type Sides
} from "@/model/expand";
import { registerMap } from "@/model/map-history";
import { MapRestoration } from "@/model/map-restoration";
import { Options } from "@/model/options/options-model";
import { Layers } from "@/renderers/layers";
import { undraw } from "@/renderers/undraw";
import { Services } from "@/services";
import { App } from "@/ui/app-commands";
import { Dialog } from "@/ui/dialog/dialog";
import { checkbox } from "@/ui/elements/checkbox";
import { applyGraphSize, fitMapToScreen, redrawMap } from "@/ui/map/canvas";
import { resetZoom } from "@/ui/map/zoom";
import { tip } from "@/ui/tooltips";
import { sentences, t } from "@/utils/i18n";
import { log } from "@/utils/logger";
import { ensureEl, findEl } from "@/utils/node-utils";
import { generateSeed } from "@/utils/probability-utils";

const PREVIEW_SIZE = 360; // pixels of the longest side of the preview

const SIDE_LABELS: Record<Side, () => string> = {
  north: () => t("North"),
  west: () => t("West"),
  east: () => t("East"),
  south: () => t("South")
};

function open(): void {
  renderDialog();
  addListeners();
  update();
  void loadPreview();

  Dialog.open("expandTool", {
    title: t("Expand Map"),
    position: { my: "center", at: "center", of: "svg" },
    onClose: cleanup,
    buttons: [
      {
        label: t("Expand"),
        onClick: () => {
          if (expandMap()) Dialog.close("expandTool");
        }
      },
      {
        label: t("Cancel"),
        onClick: () => {
          Dialog.close("expandTool");
        }
      }
    ]
  });
}

function renderDialog(): void {
  Dialog.destroy("expandTool");

  const sideInput = (side: Side) => /* html */ `<label style="white-space: nowrap">${SIDE_LABELS[side]()}:
      <input id="expand-${side}" type="number" min="0" value="0" style="width: 5em" />
    </label>`;

  const html = /* html */ `<div id="expandTool" class="dialog">
    <div style="padding-top: 0.5em; width: 40em; font-weight: bold">
      ${t("This operation is destructive and irreversible. It will create a completely new map based on the current one. Don't forget to save the .map file to your machine first!")}
    </div>
    <p style="margin: 0.5em 0">
      ${t("The existing map stays where it is, with all its data. The new area is added around it and gets terrain of its own.")}
    </p>
    <div
      id="expandCompass"
      style="display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; justify-items: center; gap: 0.4em"
    >
      <div></div>${sideInput("north")}<div></div>
      ${sideInput("west")}
      <div id="expandPreview" style="position: relative; overflow: hidden; outline: 1px solid #666; background: repeating-linear-gradient(45deg, #d8e4ee, #d8e4ee 6px, #c4d4e2 6px, #c4d4e2 12px)">
        <canvas id="expandPreviewCanvas" style="position: absolute"></canvas>
      </div>
      ${sideInput("east")}
      <div></div>${sideInput("south")}<div></div>
    </div>
    <div id="expandInfo" style="text-align: center; margin: 0.5em 0; min-height: 3.6em"></div>
    <div
      id="expandOptions"
      style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.4em; align-items: center"
    >
      <div>${t("All sides")}</div>
      <div><input id="expandAll" type="number" min="0" value="0" style="width: 5em" /> px</div>
      <div data-tip="${t("Terrain generated in the new area. Open sea only extends the water")}">${t("New terrain")}</div>
      <div>
        <select id="expandTerrain">
          <option value="mixed">${t("Islands and continents")}</option>
          <option value="continents">${t("Continents")}</option>
          <option value="archipelago">${t("Archipelago")}</option>
          <option value="sea">${t("Open sea")}</option>
        </select>
      </div>
      <div data-tip="${t("The same seed gives the same new area")}">${t("Seed")}</div>
      <div>
        <input id="expandSeed" type="text" value="${generateSeed()}" style="width: 8em" />
        <button id="expandSeedRoll" class="icon-shuffle" data-tip="${t("Roll a new seed")}"></button>
      </div>
      <div data-tip="${t("Share of the new area that is land")}">${t("Land amount")}</div>
      <div><input id="expandShare" type="range" min="0" max="90" value="30" /> <output id="expandShareOutput">30%</output></div>
      <div></div>
      <div data-tip="${t("Create rivers in the new land. The existing rivers are kept")}">
        ${checkbox("expandRivers", t("Generate rivers"), "checked")}
      </div>
    </div>
  </div>`;
  ensureEl("dialogs").insertAdjacentHTML("beforeend", html);
}

function addListeners(): void {
  for (const side of SIDES) ensureEl(`expand-${side}`).addEventListener("input", update);
  ensureEl("expandAll").addEventListener("input", () => {
    const value = ensureEl<HTMLInputElement>("expandAll").value;
    for (const side of SIDES) ensureEl<HTMLInputElement>(`expand-${side}`).value = value;
    update();
  });
  ensureEl("expandTerrain").addEventListener("change", update);
  ensureEl("expandShare").addEventListener("input", () => {
    ensureEl<HTMLOutputElement>("expandShareOutput").value = `${ensureEl<HTMLInputElement>("expandShare").value}%`;
  });
  ensureEl("expandSeedRoll").addEventListener("click", () => {
    ensureEl<HTMLInputElement>("expandSeed").value = generateSeed();
  });
}

function cleanup(): void {
  Dialog.destroy("expandTool");
}

function readSides(): Sides {
  const read = (side: Side) => Math.max(0, Math.round(+ensureEl<HTMLInputElement>(`expand-${side}`).value || 0));
  return { north: read("north"), west: read("west"), east: read("east"), south: read("south") };
}

function readRequest(): ExpandRequest {
  return {
    sides: readSides(),
    terrain: ensureEl<HTMLSelectElement>("expandTerrain").value as ExpandRequest["terrain"],
    seed: ensureEl<HTMLInputElement>("expandSeed").value || generateSeed(),
    landShare: +ensureEl<HTMLInputElement>("expandShare").value,
    rivers: ensureEl<HTMLInputElement>("expandRivers").checked
  };
}

/** the plan for the sides as typed, with the sides snapped to the lattice shown back in the inputs */
function update(): ExpandPlan {
  const plan = Expand.plan(readRequest());
  for (const side of SIDES) {
    const tipText = t("Up to {{pixels}} px keeps the scale on the globe", { pixels: plan.limits[side] });
    ensureEl(`expand-${side}`).setAttribute("data-tip", tipText);
  }

  const { width, height } = options.map.graph;
  const tooMany = plan.cells > MAX_CELLS;
  ensureEl("expandInfo").innerHTML = [
    `${width} × ${height} → <b>${plan.width} × ${plan.height}</b> px`,
    plan.exceeds
      ? `<span style="color: #b36b00">${t("Beyond the globe: latitudes and longitudes are compressed to fit it")}</span>`
      : "",
    `<span style="color: ${cellsDensityColor(plan.cells)}">${t("{{cells}} cells", { cells: plan.cells })}</span>${tooMany ? ` — ${t("too many, the limit is {{limit}}", { limit: MAX_CELLS })}` : ""}`,
    plan.cells > COMFORT_CELLS && !tooMany
      ? `<span style="color: #b12117">${t("More than {{limit}} cells: the expansion takes minutes, and the map is heavy to draw and save", { limit: COMFORT_CELLS })}</span>`
      : ""
  ].join("<br>");

  layoutPreview(plan);
  return plan;
}

/** The frame shows the new extent, the current map placed in it */
function layoutPreview(plan: ExpandPlan): void {
  const { width, height } = options.map.graph;
  const scale = Math.min(PREVIEW_SIZE / plan.width, PREVIEW_SIZE / plan.height);
  const frame = ensureEl("expandPreview").style;
  frame.width = `${plan.width * scale}px`;
  frame.height = `${plan.height * scale}px`;

  const canvas = ensureEl("expandPreviewCanvas").style;
  canvas.width = `${width * scale}px`;
  canvas.height = `${height * scale}px`;
  canvas.left = `${plan.added.west * scale}px`;
  canvas.top = `${plan.added.north * scale}px`;
}

async function loadPreview(): Promise<void> {
  const urlOptions = { noWater: false, fullMap: true, noLabels: true, noScaleBar: true, noVignette: true, noIce: true };
  const url = await Services.ExportMap.getMapURL("png", urlOptions);

  const image = new Image();
  image.src = url;
  image.onload = () => {
    const $canvas = findEl<HTMLCanvasElement>("expandPreviewCanvas");
    if (!$canvas) return; // closed before the preview loaded
    const { width, height } = options.map.graph;
    const SCALE = 2;
    const pixels = Math.min(PREVIEW_SIZE * SCALE, Math.max(width, height));
    $canvas.width = (width * pixels) / Math.max(width, height);
    $canvas.height = (height * pixels) / Math.max(width, height);
    $canvas.getContext("2d")?.drawImage(image, 0, 0, $canvas.width, $canvas.height);
  };
}

/** returns whether the map was expanded: the dialog stays open on a request that cannot be met */
function expandMap(): boolean {
  const request = readRequest();
  const plan = Expand.plan(request);
  if (!SIDES.some(side => plan.added[side])) {
    tip(t("There is nothing to add"), false, "error", 4000);
    return false;
  }
  if (plan.cells > MAX_CELLS) {
    tip(
      t("The new map would have {{cells}} cells, the limit is {{limit}}", { cells: plan.cells, limit: MAX_CELLS }),
      false,
      "error",
      6000
    );
    return false;
  }

  log.group("expandMap");
  try {
    MapRestoration.transaction(() => {
      undraw();
      Expand.apply(request);
      App.changeCellsDensity(options.generation.graph.density); // the points control follows the new cell count
      Options.save();
      applyGraphSize();
      fitMapToScreen();
      resetZoom(0);
    });
  } catch (error) {
    log.error(error);
    redrawMap();
    const failed = t("Failed to expand the map: {{error}}", { error: (error as Error).message });
    tip(sentences(failed, t("The map is unchanged")), false, "error", 6000);
    log.groupEnd();
    return false;
  }

  Layers.drawAll();
  registerMap();
  log.groupEnd();
  return true;
}

export const ExpandTool = { open };
