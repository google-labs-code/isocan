import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-O2CY5RMQ.mjs";
import "./chunk-54GH4GOX.mjs";
import "./chunk-KAGXOA5Z.mjs";
import "./chunk-4TJIDNOO.mjs";
import {
  DaemonClient
} from "./chunk-4NETZXT2.mjs";
import {
  readBadge
} from "./chunk-6RG57X4B.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-XXGTNAFC.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-SGHO3IIK.mjs";
import "./chunk-WPTNZZ5P.mjs";
import "./chunk-FRIQVAQC.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-4NWVUZJI.mjs";
import "./chunk-WVMSLJO7.mjs";
import "./chunk-HQ62J7DM.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-FOGGNBZT.mjs";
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
