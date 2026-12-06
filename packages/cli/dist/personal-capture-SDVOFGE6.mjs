import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-X3MMLM5E.mjs";
import {
  DaemonClient
} from "./chunk-WNHZV3EA.mjs";
import {
  readBadge
} from "./chunk-6D7O6HDT.mjs";
import "./chunk-GUKYEJZO.mjs";
import "./chunk-P3VGDVR5.mjs";
import "./chunk-VMABI3Z7.mjs";
import "./chunk-4G5EFNOF.mjs";
import "./chunk-OVXRCIXW.mjs";
import "./chunk-SB774WSO.mjs";
import "./chunk-3NYM3Y65.mjs";
import "./chunk-ASWEA5I6.mjs";
import "./chunk-5QM2SNCU.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-F5FIMVJT.mjs";
import {
  normalizeHomeUrl
} from "./chunk-ERMX2GIY.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-XOM7KLVW.mjs";
import "./chunk-XQT7HWLH.mjs";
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
