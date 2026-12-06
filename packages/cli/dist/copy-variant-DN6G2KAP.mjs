import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import {
  applyCopy,
  validateCopyPayload
} from "./chunk-D2R6ZLSK.mjs";
import {
  wireCopyFile
} from "./chunk-KD4SICEA.mjs";
import "./chunk-SGXD6ULG.mjs";
import "./chunk-ZFHWFUKT.mjs";
import "./chunk-XBCICSRJ.mjs";
import {
  readWire,
  renderWire
} from "./chunk-3SIDURRS.mjs";
import "./chunk-NPOAWZKU.mjs";
import {
  FIDELITY_PROP
} from "./chunk-FNYNBMJ7.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-VK3MKXRI.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-XOM7KLVW.mjs";
import "./chunk-XQT7HWLH.mjs";
import "./chunk-236HKTFA.mjs";
import "./chunk-JYOOXWJZ.mjs";

// packages/modules/wireframe/src/copy-variant.ts
function wireCopyVariant(html, edits, by, sourceId) {
  const spec = readWire(html);
  if (!spec) throw new Error("this wireframe's spec could not be read");
  const file = wireCopyFile(html, edits);
  if (!file.ok) throw new Error(file.reason);
  const next = applyCopy(spec, validateCopyPayload(spec, file.file), by);
  return { html: renderWire({ ...next, variantOf: sourceId }), properties: { [FIDELITY_PROP]: "wireframe" } };
}
export {
  wireCopyVariant
};
