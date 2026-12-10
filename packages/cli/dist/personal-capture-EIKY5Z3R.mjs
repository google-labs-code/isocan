import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-TO6Q67JH.mjs";
import {
  DaemonClient
} from "./chunk-CHGLXFPM.mjs";
import {
  readBadge
} from "./chunk-ZYQQFLKQ.mjs";
import "./chunk-BJWGSTFO.mjs";
import "./chunk-5WWGCSEQ.mjs";
import "./chunk-K5OS6OAL.mjs";
import "./chunk-SJIL6P36.mjs";
import "./chunk-TNLIHE53.mjs";
import "./chunk-EFKZMRGB.mjs";
import "./chunk-3UCWROWK.mjs";
import "./chunk-3M6IFIAK.mjs";
import "./chunk-AI3VHUPL.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-M6X3XZJH.mjs";
import {
  normalizeHomeUrl
} from "./chunk-COIGMXLW.mjs";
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
