import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-EJET3JMK.mjs";
import "./chunk-FFVSBTY7.mjs";
import "./chunk-3PQD3BVT.mjs";
import "./chunk-ZCKYEDJX.mjs";
import {
  DaemonClient
} from "./chunk-7A4GZLJD.mjs";
import {
  readBadge
} from "./chunk-ORBMVSQE.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-CFDJVM3X.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-ICEUSK6N.mjs";
import "./chunk-XOKMSCKU.mjs";
import "./chunk-CZ7ZKAR5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-3EN4CVEG.mjs";
import "./chunk-4I5V6HSG.mjs";
import "./chunk-XU75QNV4.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-BRXTI3JL.mjs";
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
