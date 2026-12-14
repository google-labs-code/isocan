import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-XNFLZAWY.mjs";
import "./chunk-SLMK2SRF.mjs";
import "./chunk-X6CECGUB.mjs";
import "./chunk-ZTVA3NV5.mjs";
import {
  DaemonClient
} from "./chunk-5D4JWETP.mjs";
import {
  readBadge
} from "./chunk-THT7TUFO.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-TYLHW2XG.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-GGCJGMR2.mjs";
import "./chunk-4OP5SDHW.mjs";
import "./chunk-43XB7F4I.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-LEC3BYSN.mjs";
import "./chunk-PLXKSRLP.mjs";
import "./chunk-DG75QX72.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-BLAXNBOR.mjs";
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
