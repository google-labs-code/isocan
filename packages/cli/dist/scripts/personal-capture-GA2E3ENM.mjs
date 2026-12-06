import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-4GDLM3Z6.mjs";
import "./chunk-JTA7CAU7.mjs";
import "./chunk-FU75ZU7K.mjs";
import "./chunk-7OYJ2ZR4.mjs";
import {
  DaemonClient
} from "./chunk-FQ4G6IXS.mjs";
import {
  readBadge
} from "./chunk-EJAMG4U2.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-PUIIKP2T.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-WPFKPKXF.mjs";
import "./chunk-W2TDVUPO.mjs";
import "./chunk-K4F3JZFV.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-JPBNXW2J.mjs";
import "./chunk-KWYAH7LS.mjs";
import "./chunk-DZ2WKMMM.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-KJ7FBWKR.mjs";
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
