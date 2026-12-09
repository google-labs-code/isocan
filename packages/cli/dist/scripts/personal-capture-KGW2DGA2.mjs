import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-X7WD67NW.mjs";
import "./chunk-4B72JV4W.mjs";
import "./chunk-FCDUNLGB.mjs";
import "./chunk-5D2WVMSA.mjs";
import {
  DaemonClient
} from "./chunk-CO7A62W4.mjs";
import {
  readBadge
} from "./chunk-IADDUTOP.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-WTIZ6CGK.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-LJZZTTBF.mjs";
import "./chunk-OSHACIHR.mjs";
import "./chunk-XLSBNLYJ.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-2APPB7LV.mjs";
import "./chunk-AUHDKWCH.mjs";
import "./chunk-VJYB4OD2.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-WSLQMSKE.mjs";
import "./chunk-7OLMWXEB.mjs";
import "./chunk-JYOOXWJZ.mjs";

// packages/cli/src/personal-capture.ts
async function personalCaptureOwner(clientHome, home, canvasId, actor) {
  const badge = await readBadge(clientHome, home);
  if (!badge) throw new Error("Private capture requires your existing owner credential at the canvas's authoritative home.");
  const direct = new DaemonClient(home, clientHome);
  const status = await direct.personalStatus(actor.id, void 0, canvasId);
  if (normalizeHomeUrl(status.home) !== normalizeHomeUrl(home) || ![status.source, ...status.preserved].some((source) => source?.canvasId === canvasId && source.state === "live")) {
    throw new Error("This home could not verify that the selected person owns this private canvas.");
  }
  return { badge, actor };
}
export {
  personalCaptureOwner
};
