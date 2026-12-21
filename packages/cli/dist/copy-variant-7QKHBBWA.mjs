import { createRequire as __isocanCreateRequire } from "node:module";
const require = __isocanCreateRequire(import.meta.url);
import {
  applyCopy,
  validateCopyPayload
} from "./chunk-QXA3TTU6.mjs";
import {
  readWire,
  renderWire
} from "./chunk-GBPSSUW2.mjs";
import "./chunk-XBCICSRJ.mjs";
import {
  wireCopyFile
} from "./chunk-KD4SICEA.mjs";
import "./chunk-SGXD6ULG.mjs";
import "./chunk-NPOAWZKU.mjs";
import {
  FIDELITY_PROP
} from "./chunk-LSW7SOJK.mjs";
import "./chunk-5NDVMWWX.mjs";
import "./chunk-GUY4UN4O.mjs";
import "./chunk-VK3MKXRI.mjs";
import "./chunk-K4TDP4L5.mjs";
import "./chunk-BEULJO3A.mjs";
import "./chunk-CHE5XIMQ.mjs";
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
