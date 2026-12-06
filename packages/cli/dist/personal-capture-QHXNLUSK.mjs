import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-IDW47ZRA.mjs";
import {
  DaemonClient
} from "./chunk-2RPV7624.mjs";
import {
  readBadge
} from "./chunk-LPMXATMZ.mjs";
import "./chunk-IYMW6ED6.mjs";
import "./chunk-A2TBOXM3.mjs";
import "./chunk-LOC44ITO.mjs";
import "./chunk-XPR3DL26.mjs";
import "./chunk-ZVNIH4H6.mjs";
import "./chunk-2MNJ6B4E.mjs";
import "./chunk-UVN75TIT.mjs";
import "./chunk-HL3RCJU5.mjs";
import "./chunk-UJDM66PD.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-OYDTT5KO.mjs";
import {
  normalizeHomeUrl
} from "./chunk-5X37SPVE.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XFLHEMLN.mjs";
import "./chunk-NHXITERP.mjs";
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
