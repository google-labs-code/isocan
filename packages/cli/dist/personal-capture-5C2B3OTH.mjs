import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-EUX3QC57.mjs";
import {
  DaemonClient
} from "./chunk-MX3IOHJ5.mjs";
import {
  readBadge
} from "./chunk-D55257ZJ.mjs";
import "./chunk-7IBSIVDI.mjs";
import "./chunk-SLPDNMOI.mjs";
import "./chunk-WO7AR64D.mjs";
import "./chunk-KLARFLMM.mjs";
import "./chunk-5QLA7V57.mjs";
import "./chunk-MLKZL5M3.mjs";
import "./chunk-7LB2FERY.mjs";
import "./chunk-W5FLQSTH.mjs";
import "./chunk-BYQOB44B.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-4EOCI35A.mjs";
import {
  normalizeHomeUrl
} from "./chunk-5IA72VJC.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-NJJSBJHO.mjs";
import "./chunk-3QGMLCSN.mjs";
import "./chunk-236HKTFA.mjs";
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
