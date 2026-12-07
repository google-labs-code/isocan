import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-6VH567G6.mjs";
import "./chunk-AEVHIBED.mjs";
import "./chunk-6MAX345Z.mjs";
import "./chunk-655ANLHE.mjs";
import {
  DaemonClient
} from "./chunk-PSADD7JU.mjs";
import {
  readBadge
} from "./chunk-53FSOEGO.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-K4GWXVAW.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-AZLUESAI.mjs";
import "./chunk-ELINV233.mjs";
import "./chunk-HX65Y3HC.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-KYKO7QKO.mjs";
import "./chunk-MUO27FFP.mjs";
import "./chunk-EGAPWFKH.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-5RSJQFUM.mjs";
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
