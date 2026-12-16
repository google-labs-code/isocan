import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-5UKJQ2WP.mjs";
import {
  DaemonClient
} from "./chunk-IEA3C2NH.mjs";
import {
  readBadge
} from "./chunk-IY5PSUNH.mjs";
import "./chunk-PJVKMIIJ.mjs";
import "./chunk-3U5ZJF6I.mjs";
import "./chunk-2RZBHQ6I.mjs";
import "./chunk-AFPSFB4U.mjs";
import "./chunk-E7H5QITT.mjs";
import "./chunk-PQ47GUQ3.mjs";
import "./chunk-CHS6HSKR.mjs";
import "./chunk-IBMWJ3G4.mjs";
import "./chunk-6K7PF2M2.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-HJEWGJYT.mjs";
import {
  normalizeHomeUrl
} from "./chunk-EPCL7EMK.mjs";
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
