import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-24UZXLU6.mjs";
import "./chunk-Z3DWTFHY.mjs";
import "./chunk-KW7TCD2C.mjs";
import "./chunk-3GQWCAEH.mjs";
import {
  DaemonClient
} from "./chunk-XDN5W6O5.mjs";
import {
  readBadge
} from "./chunk-R7WVOR4E.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-T2XNIXOD.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-H5OCUZRJ.mjs";
import "./chunk-IPU2BCDC.mjs";
import "./chunk-TJIUR7JD.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-CHR7WWOR.mjs";
import "./chunk-NPC5J4XZ.mjs";
import "./chunk-E2XLOA74.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-QTTGWFRR.mjs";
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
