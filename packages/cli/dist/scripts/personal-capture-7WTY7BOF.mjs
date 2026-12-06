import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-CJWVGVTO.mjs";
import "./chunk-SH2CZHKI.mjs";
import "./chunk-DIHU5Y6V.mjs";
import "./chunk-PCDQZKFH.mjs";
import {
  DaemonClient
} from "./chunk-LINGZTTW.mjs";
import {
  readBadge
} from "./chunk-M6H7EBCJ.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-C54ORBAP.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-HEGM7MEK.mjs";
import "./chunk-LQQZB2WG.mjs";
import "./chunk-4SYVCSKB.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-HAES3JND.mjs";
import "./chunk-FR366RNY.mjs";
import "./chunk-QG4UMY4P.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-34I4TB3E.mjs";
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
