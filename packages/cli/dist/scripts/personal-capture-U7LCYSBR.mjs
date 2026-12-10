import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-H7O77MQC.mjs";
import "./chunk-PFQTUTFA.mjs";
import "./chunk-NUG5FUTK.mjs";
import "./chunk-BZZ7NVU5.mjs";
import {
  DaemonClient
} from "./chunk-VAEGWVIW.mjs";
import {
  readBadge
} from "./chunk-IX4XME6J.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-CQE5NFT6.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-FK7AIHCV.mjs";
import "./chunk-K2I4KAHR.mjs";
import "./chunk-6OTKMLCK.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-O4QAXGRT.mjs";
import "./chunk-NPDE4NRW.mjs";
import "./chunk-F2643JHX.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-TK2GYOBV.mjs";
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
