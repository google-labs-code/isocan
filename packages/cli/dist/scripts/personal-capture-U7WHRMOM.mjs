import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import "./chunk-YDICMYBT.mjs";
import "./chunk-ADDPAUQG.mjs";
import "./chunk-JLVR7OHP.mjs";
import "./chunk-ULXSDX2S.mjs";
import {
  DaemonClient
} from "./chunk-ONRHBA2Z.mjs";
import {
  readBadge
} from "./chunk-UQKNT56W.mjs";
import "./chunk-2ZAY35XO.mjs";
import "./chunk-EH75SSN3.mjs";
import "./chunk-PKQBK4R5.mjs";
import "./chunk-HQHSPRJX.mjs";
import "./chunk-7YELEZMV.mjs";
import "./chunk-RSKG736V.mjs";
import "./chunk-U4ZPMZI4.mjs";
import "./chunk-GUJIQH3T.mjs";
import "./chunk-P7WE2MQT.mjs";
import "./chunk-KBUXZG36.mjs";
import "./chunk-ESHDD3G2.mjs";
import {
  normalizeHomeUrl
} from "./chunk-BXB66JIE.mjs";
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
