import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-JKVS75A6.mjs";
import {
  DaemonClient
} from "./chunk-AXQZEDUV.mjs";
import {
  readBadge
} from "./chunk-EZTQGGX2.mjs";
import "./chunk-736AZM3U.mjs";
import "./chunk-3QBFYGS5.mjs";
import "./chunk-6PRJR4A6.mjs";
import "./chunk-YD3C7OH7.mjs";
import "./chunk-5ZVJ5QPU.mjs";
import "./chunk-KO5IOXLP.mjs";
import "./chunk-MYVXTHPA.mjs";
import "./chunk-7IDITJWO.mjs";
import "./chunk-XDEEAJOH.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-LKQ3RTM2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-YJHHKG3D.mjs";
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
