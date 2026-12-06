import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-Z7HB2BRG.mjs";
import {
  DaemonClient
} from "./chunk-Z2DDVOMY.mjs";
import {
  readBadge
} from "./chunk-3XYTNYCD.mjs";
import "./chunk-UF3E3JXA.mjs";
import "./chunk-WNFGPZ4Y.mjs";
import "./chunk-RKY4PJ3I.mjs";
import "./chunk-RMA4OL4Z.mjs";
import "./chunk-OLDXGVMR.mjs";
import "./chunk-XXB27CPZ.mjs";
import "./chunk-OVPGT3SG.mjs";
import "./chunk-R6NYIKH6.mjs";
import "./chunk-XI44L3UH.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-U5K73AJA.mjs";
import {
  normalizeHomeUrl
} from "./chunk-FNYNBMJ7.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-XOM7KLVW.mjs";
import "./chunk-XQT7HWLH.mjs";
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
