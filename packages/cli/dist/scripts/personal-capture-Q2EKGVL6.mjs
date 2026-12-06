import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-BZ254C4B.mjs";
import "./chunk-LTJCYFPH.mjs";
import "./chunk-AJF3UTLD.mjs";
import "./chunk-BUWCMCWL.mjs";
import {
  DaemonClient
} from "./chunk-TU52QIFH.mjs";
import {
  readBadge
} from "./chunk-LQC7XNFH.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-BW2BZ4OW.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-YWJ7AZVL.mjs";
import "./chunk-S5TGEP3T.mjs";
import "./chunk-4COYJCTO.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-HATRLC5N.mjs";
import "./chunk-3Z6CGI3Y.mjs";
import "./chunk-6LCQ7FTS.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-MZEGTCFL.mjs";
import "./chunk-7OLMWXEB.mjs";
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
