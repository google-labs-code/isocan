import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-42BJX6UX.mjs";
import "./chunk-N3RNIZYG.mjs";
import "./chunk-NDEU7C2K.mjs";
import "./chunk-FHMTDI6Y.mjs";
import {
  DaemonClient
} from "./chunk-MHPZDTCI.mjs";
import {
  readBadge
} from "./chunk-ZVQCGNUS.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-6WPLJ7LK.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4HHM3NK.mjs";
import "./chunk-HHGIRZIB.mjs";
import "./chunk-X46DHTO2.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-VTVKTAKU.mjs";
import "./chunk-4JLCB3JN.mjs";
import "./chunk-RDD2HAIQ.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-A5T23AXK.mjs";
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
