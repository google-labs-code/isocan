import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-R6KEO4UD.mjs";
import {
  DaemonClient
} from "./chunk-UU6FRGWN.mjs";
import {
  readBadge
} from "./chunk-MK225CXC.mjs";
import "./chunk-TV3E2FAS.mjs";
import "./chunk-YRHM7S6U.mjs";
import "./chunk-E5FQXLQQ.mjs";
import "./chunk-NT4TRTNX.mjs";
import "./chunk-M7RHJE5X.mjs";
import "./chunk-H3XTWTKD.mjs";
import "./chunk-BQHPZZYJ.mjs";
import "./chunk-QHIEQFPL.mjs";
import "./chunk-LVZ3OKNR.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-NKTRMW6O.mjs";
import {
  normalizeHomeUrl
} from "./chunk-JEMI7ABS.mjs";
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
