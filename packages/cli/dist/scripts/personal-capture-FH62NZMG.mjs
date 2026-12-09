import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-B7HEQB73.mjs";
import "./chunk-6T23A4DL.mjs";
import "./chunk-D6QUSPIR.mjs";
import "./chunk-WH64XQWF.mjs";
import {
  DaemonClient
} from "./chunk-7HXV7EAH.mjs";
import {
  readBadge
} from "./chunk-WGLFGZUR.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-SHZNB2NB.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-CWT3FI4S.mjs";
import "./chunk-WVFMDOJX.mjs";
import "./chunk-AOQ2WWCZ.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-6BIVL2BE.mjs";
import "./chunk-Z256234B.mjs";
import "./chunk-UUZ2S4KK.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-U5SGTULG.mjs";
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
