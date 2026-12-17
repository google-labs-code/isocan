import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-A24NGW7O.mjs";
import {
  DaemonClient
} from "./chunk-NW5RSIRP.mjs";
import {
  readBadge
} from "./chunk-HFYAJV5Y.mjs";
import "./chunk-ONKH53UX.mjs";
import "./chunk-LE2YQ7XV.mjs";
import "./chunk-MP2EOG54.mjs";
import "./chunk-ZSPZJLUZ.mjs";
import "./chunk-Y4I6G2EO.mjs";
import "./chunk-U66OLJ3X.mjs";
import "./chunk-CK5DJ4HD.mjs";
import "./chunk-HSYRIVQ2.mjs";
import "./chunk-SVMH2FYE.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-QUDUZLJK.mjs";
import {
  normalizeHomeUrl
} from "./chunk-OR3YDQ5B.mjs";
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
