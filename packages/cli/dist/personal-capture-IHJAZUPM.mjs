import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-M2TFCUJ2.mjs";
import {
  DaemonClient
} from "./chunk-HBPIA7UZ.mjs";
import {
  readBadge
} from "./chunk-L3DUQBXS.mjs";
import "./chunk-2ZIFLSFQ.mjs";
import "./chunk-OT3RA6FC.mjs";
import "./chunk-LDK32LNU.mjs";
import "./chunk-Q263I5YG.mjs";
import "./chunk-6N6GNBTJ.mjs";
import "./chunk-RC6344BB.mjs";
import "./chunk-J4ONNAXT.mjs";
import "./chunk-OPN3C7VV.mjs";
import "./chunk-ZW3TOSLH.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-VW3NN4TT.mjs";
import {
  normalizeHomeUrl
} from "./chunk-UEKM3U73.mjs";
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
