import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-KOXYLFRF.mjs";
import {
  DaemonClient
} from "./chunk-TCHDVJP3.mjs";
import {
  readBadge
} from "./chunk-HHXFBXXW.mjs";
import "./chunk-IIWBHCEO.mjs";
import "./chunk-S5PLSW7A.mjs";
import "./chunk-I3TR2XXF.mjs";
import "./chunk-HXYWHAM2.mjs";
import "./chunk-G2SZL74T.mjs";
import "./chunk-PUX77TEZ.mjs";
import "./chunk-V2WUMOB7.mjs";
import "./chunk-JQKWESFQ.mjs";
import "./chunk-QJVTOJ7E.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-LVGA7VDQ.mjs";
import {
  normalizeHomeUrl
} from "./chunk-FVOQJHAA.mjs";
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
