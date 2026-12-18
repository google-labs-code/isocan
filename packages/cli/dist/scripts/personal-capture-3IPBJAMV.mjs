import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-RT3V5IRC.mjs";
import "./chunk-A75JPGJX.mjs";
import "./chunk-OB6N66EM.mjs";
import "./chunk-OQOPHATH.mjs";
import {
  DaemonClient
} from "./chunk-P336QYHW.mjs";
import {
  readBadge
} from "./chunk-WDYI4QNY.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-PTMFBFFL.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-SNNQQT2B.mjs";
import "./chunk-7DIOGKLX.mjs";
import "./chunk-T3W3NKX5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-EWU444EM.mjs";
import "./chunk-G6SAKMGV.mjs";
import "./chunk-C6RILTPI.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-AZXKKRZM.mjs";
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
