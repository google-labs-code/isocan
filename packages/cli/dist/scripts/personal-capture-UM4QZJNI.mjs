import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-APRREOXM.mjs";
import "./chunk-2324UMRA.mjs";
import "./chunk-GXERSKJ4.mjs";
import "./chunk-2DAVAUBC.mjs";
import {
  DaemonClient
} from "./chunk-J33QAZL6.mjs";
import {
  readBadge
} from "./chunk-VIASQ5G3.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-MCTQPCHJ.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-ZVTNQWTB.mjs";
import "./chunk-3UH5OBVZ.mjs";
import "./chunk-NVGI464C.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-O2IUPN4Z.mjs";
import "./chunk-YNJ4NGLO.mjs";
import "./chunk-ILXFMJ76.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-E7BP5NGG.mjs";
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
