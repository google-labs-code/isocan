import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-D46EOQY7.mjs";
import {
  DaemonClient
} from "./chunk-KEGNSVGT.mjs";
import {
  readBadge
} from "./chunk-5TK2J43U.mjs";
import "./chunk-EED6ERMJ.mjs";
import "./chunk-QJLZA76D.mjs";
import "./chunk-M6FN3RJV.mjs";
import "./chunk-TWVU3VMN.mjs";
import "./chunk-NSC7MVMS.mjs";
import "./chunk-CSMPG4EV.mjs";
import "./chunk-6JPJPAPK.mjs";
import "./chunk-JZNXNW32.mjs";
import "./chunk-TGB3ZVLC.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-T3GT4FNM.mjs";
import {
  normalizeHomeUrl
} from "./chunk-EO7GVP7G.mjs";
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
