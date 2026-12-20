import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-PY6JHH47.mjs";
import {
  DaemonClient
} from "./chunk-JMPZZ2SD.mjs";
import {
  readBadge
} from "./chunk-ZGHO7M2X.mjs";
import "./chunk-FOP2CL3D.mjs";
import "./chunk-DHBIBJLY.mjs";
import "./chunk-ADJV5LYZ.mjs";
import "./chunk-FEZ7V4TI.mjs";
import "./chunk-X5FHIPYA.mjs";
import "./chunk-IG4NDZ7G.mjs";
import "./chunk-7LAE3LXU.mjs";
import "./chunk-74YIEVHD.mjs";
import "./chunk-6FB3BXUF.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-A3CDWA7E.mjs";
import {
  normalizeHomeUrl
} from "./chunk-LSW7SOJK.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-BEULJO3A.mjs";
import "./chunk-CHE5XIMQ.mjs";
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
