import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-MCJ2CKGX.mjs";
import "./chunk-HAFTVMU2.mjs";
import "./chunk-WJY2EF5E.mjs";
import "./chunk-BVYQ2JPG.mjs";
import {
  DaemonClient
} from "./chunk-BVM4SN4Q.mjs";
import {
  readBadge
} from "./chunk-4NJNP6JF.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-RPXAIFUL.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-ZUYKD5P2.mjs";
import "./chunk-VR2JNOMP.mjs";
import "./chunk-IOL4YFNP.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-FTOLG5S4.mjs";
import "./chunk-UE64SHS2.mjs";
import "./chunk-F6XZDXPK.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-EDXEVBIM.mjs";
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
