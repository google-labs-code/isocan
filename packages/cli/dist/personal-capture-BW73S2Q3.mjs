import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-BNPGKBOM.mjs";
import {
  DaemonClient
} from "./chunk-IZIS6VRV.mjs";
import {
  readBadge
} from "./chunk-MS762HSY.mjs";
import "./chunk-YE2WRIX3.mjs";
import "./chunk-W3PX5BE7.mjs";
import "./chunk-ABPDFW6Y.mjs";
import "./chunk-AGPZX6NY.mjs";
import "./chunk-LHYBLVXJ.mjs";
import "./chunk-YIZQDC43.mjs";
import "./chunk-IQUPZ4T4.mjs";
import "./chunk-Z2X35SAA.mjs";
import "./chunk-MUI5MOPG.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-Z7OAKFYO.mjs";
import {
  normalizeHomeUrl
} from "./chunk-GCYWEKR2.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-NJJSBJHO.mjs";
import "./chunk-3QGMLCSN.mjs";
import "./chunk-236HKTFA.mjs";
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
