import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-2W7L3UVC.mjs";
import {
  DaemonClient
} from "./chunk-PSQPKSQF.mjs";
import {
  readBadge
} from "./chunk-BNYV6MSR.mjs";
import "./chunk-32B6KUCE.mjs";
import "./chunk-JELSZY2X.mjs";
import "./chunk-IIYASQLV.mjs";
import "./chunk-2EFBHZUH.mjs";
import "./chunk-6FXOICNV.mjs";
import "./chunk-5INT46O6.mjs";
import "./chunk-VQPCAW2Q.mjs";
import "./chunk-65CGJGGT.mjs";
import "./chunk-3G74P6YT.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-MG7GYO7N.mjs";
import {
  normalizeHomeUrl
} from "./chunk-XOUUAHAX.mjs";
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
