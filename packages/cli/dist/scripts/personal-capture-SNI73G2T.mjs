import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-CIPBTPJG.mjs";
import "./chunk-764S4VQQ.mjs";
import "./chunk-Y7AZFVFI.mjs";
import "./chunk-7LP7XT3I.mjs";
import {
  DaemonClient
} from "./chunk-HEIQWELJ.mjs";
import {
  readBadge
} from "./chunk-EUQSQD7O.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-FZK6PSXR.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-QKDLFLA5.mjs";
import "./chunk-7J5DZ7AC.mjs";
import "./chunk-4HZDYVFX.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-7GPCC2CG.mjs";
import "./chunk-HDIMJYYZ.mjs";
import "./chunk-RRHGPXIO.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-KU6YRAAP.mjs";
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
