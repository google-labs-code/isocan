import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-QMMUSK2N.mjs";
import {
  DaemonClient
} from "./chunk-PADZEUOC.mjs";
import {
  readBadge
} from "./chunk-DPTAUWKK.mjs";
import "./chunk-G7VLPB2G.mjs";
import "./chunk-7TZ2NOBM.mjs";
import "./chunk-YGOM24N7.mjs";
import "./chunk-AV5WWBQV.mjs";
import "./chunk-KXVYLCEH.mjs";
import "./chunk-W7RNBB3R.mjs";
import "./chunk-J3NGWGVN.mjs";
import "./chunk-3ZGZLYLO.mjs";
import "./chunk-I4VPV5BG.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-NSHNBTSZ.mjs";
import {
  normalizeHomeUrl
} from "./chunk-35CP3PFG.mjs";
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
