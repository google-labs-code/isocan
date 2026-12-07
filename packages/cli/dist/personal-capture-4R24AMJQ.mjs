import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-STYBP4K7.mjs";
import {
  DaemonClient
} from "./chunk-XD6NSDQK.mjs";
import {
  readBadge
} from "./chunk-KE2FEK3M.mjs";
import "./chunk-XWVVN736.mjs";
import "./chunk-LQPC57BY.mjs";
import "./chunk-NGO6WNGP.mjs";
import "./chunk-EKEAKL7A.mjs";
import "./chunk-T6AFKZVQ.mjs";
import "./chunk-VGT5DJCJ.mjs";
import "./chunk-EDFALNHX.mjs";
import "./chunk-TYODREMR.mjs";
import "./chunk-LVXLBCTQ.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-RMSZMZXI.mjs";
import {
  normalizeHomeUrl
} from "./chunk-3IDJVYOE.mjs";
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
