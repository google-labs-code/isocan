/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { CanvasContents, CoreModule, ModuleEdge, ModuleKind } from "@isocan/core";

/** Binary glTF 2.0 MIME type. */
export const GLB_MIME = "model/gltf-binary";

/** 3D Model item kind registered with core. */
export const MODEL3D_KIND: ModuleKind = {
  id: "model3d",
  mimes: [GLB_MIME],
  extensions: ["glb"],
  label: "3D Model",
  noun: "3D model",
  icon: "drawing",
};

/** Item property keys owned by this module. */
export const MODEL3D_PROPS = {
  camera: "model3d.camera",
  posterItem: "model3d.posterItem",
} as const;

/** GLB 2.0 binary container constants (glTF 2.0 §4.4). */
export const GLB_MAGIC = 0x46546c67; // "glTF" little-endian
export const GLB_JSON_CHUNK_TYPE = 0x4e4f534a; // "JSON"
export const GLB_BIN_CHUNK_TYPE = 0x004e4942; // "BIN\0"
export const MAX_GLB_JSON_BYTES = 8 * 1024 * 1024;
const MAX_GLB_JSON_NODES = 250_000;
const MAX_GLB_TRAILING_CHUNKS = 32;

/** Parsed GLB 2.0 header and containment check result. */
export interface GlbHeaderResult {
  valid: boolean;
  version?: number;
  byteLength?: number;
  jsonByteLength?: number;
  binByteLength?: number;
  meshCount?: number;
  nodeCount?: number;
  hasExternalRefs?: boolean;
  error?: string;
}

/**
 * Pure GLB 2.0 container & containment validator.
 *
 * Verifies the `glTF` magic (`0x46546C67`), version 2, exact byte length,
 * 4-byte aligned JSON chunk, `asset.version === "2.0"`, trailing chunk layout,
 * embedded buffer bounds, and rejects external `uri` references (anything other
 * than `data:` URIs, ignoring `extras`) so uploaded GLBs are self-contained.
 */
export function parseGlbHeader(bytes: Uint8Array): GlbHeaderResult {
  const size = bytes.byteLength;
  if (size < 24 || size % 4 !== 0) {
    return {
      valid: false,
      byteLength: size,
      error: "GLB must be at least 24 bytes and 4-byte aligned",
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== GLB_MAGIC) {
    return {
      valid: false,
      byteLength: size,
      error: `invalid GLB magic 0x${magic.toString(16).padStart(8, "0")} (expected 0x46546c67)`,
    };
  }

  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  if (version !== 2) {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      error: `unsupported GLB version ${version} (expected 2)`,
    };
  }
  if (declaredLength !== size) {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      error: `GLB header length ${declaredLength} does not match buffer size ${size}`,
    };
  }

  const jsonLength = view.getUint32(12, true);
  const jsonType = view.getUint32(16, true);
  if (jsonType !== GLB_JSON_CHUNK_TYPE) {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      error: "first GLB chunk must be JSON (0x4e4f534a)",
    };
  }
  if (jsonLength === 0 || jsonLength % 4 !== 0 || 20 + jsonLength > size) {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      error: "invalid GLB JSON chunk length",
    };
  }
  if (jsonLength > MAX_GLB_JSON_BYTES) {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      jsonByteLength: jsonLength,
      error: "GLB JSON chunk exceeds the 8 MiB limit",
    };
  }

  let scene: Record<string, unknown>;
  try {
    const jsonBytes = bytes.subarray(20, 20 + jsonLength);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(jsonBytes);
    const parsed: unknown = JSON.parse(decoded);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { valid: false, version, byteLength: declaredLength, error: "GLB JSON chunk must be a JSON object" };
    }
    scene = parsed as Record<string, unknown>;
  } catch {
    return { valid: false, version, byteLength: declaredLength, error: "GLB JSON chunk is not valid UTF-8 JSON" };
  }

  const asset = scene.asset as { version?: unknown } | undefined;
  if (!asset || typeof asset !== "object" || asset.version !== "2.0") {
    return {
      valid: false,
      version,
      byteLength: declaredLength,
      error: 'GLB scene JSON must declare asset.version === "2.0"',
    };
  }

  // Containment check: no external URI references (skipping `extras` metadata).
  const queue: unknown[] = [scene];
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.pop();
    if (++visited > MAX_GLB_JSON_NODES) {
      return {
        valid: false,
        version,
        byteLength: declaredLength,
        error: "GLB scene JSON exceeds maximum node traversal limit",
      };
    }
    if (!current || typeof current !== "object") continue;
    for (const [key, child] of Object.entries(current)) {
      if (key === "extras") continue;
      if (key === "uri") {
        if (typeof child !== "string" || !/^data:[^,]+,/i.test(child)) {
          return {
            valid: false,
            version,
            byteLength: declaredLength,
            jsonByteLength: jsonLength,
            hasExternalRefs: true,
            error: "GLB contains external URI references; only self-contained GLB 2.0 files are allowed",
          };
        }
      }
      if (child && typeof child === "object") queue.push(child);
    }
  }

  // Validate trailing chunks (optional BIN chunk must be first trailing chunk).
  let offset = 20 + jsonLength;
  let binLength: number | undefined;
  let trailingChunks = 0;
  while (offset < size) {
    if (++trailingChunks > MAX_GLB_TRAILING_CHUNKS || offset + 8 > size) {
      return { valid: false, version, byteLength: declaredLength, error: "malformed trailing GLB chunks" };
    }
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    if (chunkLen % 4 !== 0 || offset + 8 + chunkLen > size || chunkType === GLB_JSON_CHUNK_TYPE) {
      return { valid: false, version, byteLength: declaredLength, error: "invalid trailing GLB chunk header" };
    }
    if (chunkType === GLB_BIN_CHUNK_TYPE) {
      if (trailingChunks !== 1 || binLength !== undefined) {
        return { valid: false, version, byteLength: declaredLength, error: "duplicate or misplaced BIN chunk in GLB" };
      }
      binLength = chunkLen;
    }
    offset += 8 + chunkLen;
  }

  // Validate embedded buffer lengths against BIN chunk.
  if (scene.buffers !== undefined) {
    if (!Array.isArray(scene.buffers)) {
      return { valid: false, version, byteLength: declaredLength, error: "GLB scene.buffers must be an array" };
    }
    for (const [index, rawBuf] of scene.buffers.entries()) {
      const buf = rawBuf as { byteLength?: unknown; uri?: unknown } | null;
      if (!buf || typeof buf !== "object" || !Number.isSafeInteger(buf.byteLength) || (buf.byteLength as number) < 1) {
        return { valid: false, version, byteLength: declaredLength, error: "GLB buffer entry has invalid byteLength" };
      }
      if (
        buf.uri === undefined &&
        (index !== 0 ||
          binLength === undefined ||
          (buf.byteLength as number) > binLength ||
          binLength - (buf.byteLength as number) > 3)
      ) {
        return { valid: false, version, byteLength: declaredLength, error: "GLB embedded buffer length does not match BIN chunk" };
      }
    }
  }

  const meshCount = Array.isArray(scene.meshes) ? scene.meshes.length : 0;
  const nodeCount = Array.isArray(scene.nodes) ? scene.nodes.length : 0;

  return {
    valid: true,
    version,
    byteLength: declaredLength,
    jsonByteLength: jsonLength,
    ...(binLength !== undefined ? { binByteLength: binLength } : {}),
    meshCount,
    nodeCount,
    hasExternalRefs: false,
  };
}

/** Orbit camera pose stored on `model3d.camera` as `"az,el,dist"`. */
export interface CameraPose {
  azimuth: number;
  elevation: number;
  distance: number;
}

/** Default orbit camera pose when `model3d.camera` is unset. */
export const DEFAULT_CAMERA_POSE: CameraPose = {
  azimuth: 35,
  elevation: 20,
  distance: 3,
};

/** Parse `"az,el,dist"` into a validated `CameraPose`, or `null` when invalid. */
export function parseCameraPose(raw: string | undefined): CameraPose | null {
  if (typeof raw !== "string") return null;
  const parts = raw.split(",").map((s) => s.trim());
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  const [azimuth, elevation, distance] = parts.map(Number);
  if (
    azimuth === undefined ||
    elevation === undefined ||
    distance === undefined ||
    !Number.isFinite(azimuth) ||
    !Number.isFinite(elevation) ||
    !Number.isFinite(distance) ||
    distance <= 0
  ) {
    return null;
  }
  return { azimuth, elevation, distance };
}

/** Format a `CameraPose` into the canonical `"az,el,dist"` property string. */
export function formatCameraPose(pose: CameraPose): string {
  const round = (n: number) => Math.round(n * 100) / 100;
  return `${round(pose.azimuth)},${round(pose.elevation)},${round(pose.distance)}`;
}

/** Maximum reference inputs accepted by a 3D model build (photo, silhouette, depth, normals, masks; OS1 ADR 0371). */
export const MODEL3D_MAX_INPUTS = 6;

/** Hard overall deadline (ms) for server-side Make 3D GLB builds (OS1 `33bf15b7`). */
export const MAKE3D_DEADLINE_MS = 120_000;

/** Maximum concurrent server-side Make 3D builds per instance (OS1 `33bf15b7`). */
export const MAKE3D_MAX_CONCURRENT_BUILDS = 2;

/**
 * Official NB3 rainbow depth palette anchors from near (0) to far (1)
 * (OS1 ADR 0371 `b3db9f22`).
 */
const DEPTH_RAINBOW_ANCHORS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 0, 0.0],       // near: black
  [128, 0, 255, 0.16],  // violet
  [0, 0, 255, 0.32],    // blue
  [0, 255, 255, 0.48],  // cyan
  [0, 255, 0, 0.64],    // green
  [255, 255, 0, 0.78],  // yellow
  [255, 0, 0, 0.90],    // red
  [255, 255, 255, 1.0], // far: white
];

/**
 * Decode an NB3 rainbow depth pixel `(r, g, b)` onto `[0, 1]` by nearest point
 * on the anchor polyline (OS1 ADR 0371 `b3db9f22`).
 */
export function decodeDepthRainbowPixel(r: number, g: number, b: number): number {
  let bestDistSq = Infinity;
  let bestT = 0;
  for (let i = 0; i < DEPTH_RAINBOW_ANCHORS.length - 1; i++) {
    const [r0, g0, b0, t0] = DEPTH_RAINBOW_ANCHORS[i]!;
    const [r1, g1, b1, t1] = DEPTH_RAINBOW_ANCHORS[i + 1]!;
    const dr = r1 - r0;
    const dg = g1 - g0;
    const db = b1 - b0;
    const lenSq = dr * dr + dg * dg + db * db;
    const proj = lenSq > 0 ? Math.max(0, Math.min(1, ((r - r0) * dr + (g - g0) * dg + (b - b0) * db) / lenSq)) : 0;
    const pr = r0 + proj * dr;
    const pg = g0 + proj * dg;
    const pb = b0 + proj * db;
    const distSq = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestT = t0 + proj * (t1 - t0);
    }
  }
  return bestT;
}

/**
 * Decode an NB3 surface-normal pixel via `R=(1-nx)/2, G=(1+ny)/2, B=(1+nz)/2`
 * into a unit-length 3D normal vector (OS1 ADR 0371).
 */
export function decodeNormalMapPixel(
  r: number,
  g: number,
  b: number,
): { readonly nx: number; readonly ny: number; readonly nz: number } {
  const nx = 1 - (2 * r) / 255;
  const ny = (2 * g) / 255 - 1;
  const nz = (2 * b) / 255 - 1;
  const mag = Math.hypot(nx, ny, nz);
  if (mag <= 1e-6) return { nx: 0, ny: 0, nz: 1 };
  return { nx: nx / mag, ny: ny / mag, nz: nz / mag };
}

/** Input grid for building a deterministic relief GLB mesh (OS1 ADR 0371 `b3db9f22`). */
export interface ReliefGlbInput {
  /** Grid columns (>= 2, <= 256). */
  readonly width: number;
  /** Grid rows (>= 2, <= 256). */
  readonly height: number;
  /** Normalized `[0, 1]` height samples in row-major order (`width * height`). */
  readonly heights: ArrayLike<number>;
  /** Physical width of the mesh in scene units (default `1.0`). */
  readonly widthUnits?: number;
  /** Relief depth amplitude in scene units (default `0.2`). */
  readonly depthScale?: number;
  /** Optional embedded PNG texture bytes (`image/png`, self-contained in BIN chunk). */
  readonly pngTexture?: Uint8Array;
}

function pad4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * Minimal, dependency-free glTF 2.0 binary (`GLB`) relief mesh writer
 * (OS1 ADR 0371 `b3db9f22`): converts a height grid (and optional embedded PNG
 * texture) into a self-contained GLB validated with `parseGlbHeader`, with zero
 * headless browser or Three.js dependencies.
 */
export function buildReliefGlb(input: ReliefGlbInput): Uint8Array {
  const cols = Math.trunc(input.width);
  const rows = Math.trunc(input.height);
  if (!(cols >= 2 && cols <= 256 && rows >= 2 && rows <= 256)) {
    throw new Error(`relief grid dimensions must be between 2x2 and 256x256 (got ${input.width}x${input.height})`);
  }
  const vertexCount = cols * rows;
  if (input.heights.length < vertexCount) {
    throw new Error(`relief heights length (${input.heights.length}) is smaller than ${cols}x${rows}`);
  }
  const widthUnits = input.widthUnits && Number.isFinite(input.widthUnits) && input.widthUnits > 0 ? input.widthUnits : 1.0;
  const heightUnits = widthUnits * (rows / cols);
  const depthScale = input.depthScale !== undefined && Number.isFinite(input.depthScale) ? input.depthScale : 0.2;

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let row = 0; row < rows; row++) {
    const v = row / (rows - 1);
    const y = (0.5 - v) * heightUnits;
    for (let col = 0; col < cols; col++) {
      const u = col / (cols - 1);
      const x = (u - 0.5) * widthUnits;
      const idx = row * cols + col;
      const rawH = Number(input.heights[idx] ?? 0);
      const clampedH = Number.isFinite(rawH) ? Math.max(0, Math.min(1, rawH)) : 0;
      const z = clampedH * depthScale;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;

      // Track accessor bounds from stored Float32Array values to satisfy glTF 2.0 ACCESSOR_MAX_MISMATCH.
      const fx = positions[idx * 3]!;
      const fy = positions[idx * 3 + 1]!;
      const fz = positions[idx * 3 + 2]!;
      if (fx < minX) minX = fx;
      if (fy < minY) minY = fy;
      if (fz < minZ) minZ = fz;
      if (fx > maxX) maxX = fx;
      if (fy > maxY) maxY = fy;
      if (fz > maxZ) maxZ = fz;
    }
  }

  const quadCount = (cols - 1) * (rows - 1);
  const indices = new Uint32Array(quadCount * 6);
  let ptr = 0;
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - 1; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const posBytes = new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength);
  const uvBytes = new Uint8Array(uvs.buffer, uvs.byteOffset, uvs.byteLength);
  const idxBytes = new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength);
  const texBytes = input.pngTexture && input.pngTexture.byteLength > 0 ? input.pngTexture : null;

  const posOffset = 0;
  const uvOffset = pad4(posOffset + posBytes.byteLength);
  const idxOffset = pad4(uvOffset + uvBytes.byteLength);
  const texOffset = pad4(idxOffset + idxBytes.byteLength);
  const binByteLength = pad4(texOffset + (texBytes ? texBytes.byteLength : 0));

  const binChunk = new Uint8Array(binByteLength);
  binChunk.set(posBytes, posOffset);
  binChunk.set(uvBytes, uvOffset);
  binChunk.set(idxBytes, idxOffset);
  if (texBytes) binChunk.set(texBytes, texOffset);

  const bufferViews: Array<Record<string, unknown>> = [
    { buffer: 0, byteOffset: posOffset, byteLength: posBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: uvOffset, byteLength: uvBytes.byteLength, target: 34962 },
    { buffer: 0, byteOffset: idxOffset, byteLength: idxBytes.byteLength, target: 34963 },
  ];
  if (texBytes) {
    bufferViews.push({ buffer: 0, byteOffset: texOffset, byteLength: texBytes.byteLength });
  }

  const gltf: Record<string, unknown> = {
    asset: { version: "2.0", generator: "@isocan/model3d relief-writer" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "relief" }],
    meshes: [
      {
        name: "relief",
        primitives: [
          {
            attributes: { POSITION: 0, TEXCOORD_0: 1 },
            indices: 2,
            ...(texBytes ? { material: 0 } : {}),
          },
        ],
      },
    ],
    buffers: [{ byteLength: binByteLength }],
    bufferViews,
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: vertexCount,
        type: "VEC3",
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: vertexCount,
        type: "VEC2",
      },
      {
        bufferView: 2,
        componentType: 5125,
        count: indices.length,
        type: "SCALAR",
      },
    ],
  };

  if (texBytes) {
    gltf.images = [{ bufferView: 3, mimeType: "image/png" }];
    gltf.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
    gltf.textures = [{ sampler: 0, source: 0 }];
    gltf.materials = [
      {
        name: "relief-surface",
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.0,
          roughnessFactor: 0.85,
        },
        doubleSided: true,
      },
    ];
  }

  const rawJson = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPaddedLen = pad4(rawJson.byteLength);
  const jsonChunk = new Uint8Array(jsonPaddedLen);
  jsonChunk.fill(0x20); // glTF 2.0 §4.4 requires space padding on JSON chunk
  jsonChunk.set(rawJson, 0);

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binByteLength;
  const glb = new Uint8Array(totalLength);
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);

  // 12-byte GLB header
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);

  // JSON chunk header + payload
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, GLB_JSON_CHUNK_TYPE, true);
  glb.set(jsonChunk, 20);

  // BIN chunk header + payload
  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, binByteLength, true);
  view.setUint32(binHeaderOffset + 4, GLB_BIN_CHUNK_TYPE, true);
  glb.set(binChunk, binHeaderOffset + 8);

  const check = parseGlbHeader(glb);
  if (!check.valid) {
    throw new Error(`generated relief GLB failed validation: ${check.error ?? "unknown error"}`);
  }
  return glb;
}

/* -------------------------------------------------------------------------- */
/* Procedural 3D mode routing (`relief` | `diorama` | `full`, ADR 0320 A4/B1) */
/* -------------------------------------------------------------------------- */

/** Supported procedural 3D generation modes (OS1 ADR 0320 Amendment `61f00537`). */
export const MODEL3D_MODES = ["relief", "diorama", "full"] as const;
/** Union of procedural 3D generation modes routing between `make3d` and headless `server` (ADR 0320). */
export type Model3dMode = (typeof MODEL3D_MODES)[number];
const MODEL3D_MODE_SET: ReadonlySet<string> = new Set(MODEL3D_MODES);

/**
 * Route procedural 3D generation between deterministic depth/layer `make3d`
 * (`relief` / `diorama`) and headless `server` mesh generation (`full`, default)
 * per OS1 ADR 0320 Wave 2A (`61f00537`).
 */
export function resolveModel3dMode(
  rawMode?: string | null,
): { readonly mode: Model3dMode; readonly driver: "make3d" | "server" } {
  const normalized = (rawMode ?? "full").trim().toLowerCase();
  const mode: Model3dMode = MODEL3D_MODE_SET.has(normalized) ? (normalized as Model3dMode) : "full";
  return {
    mode,
    driver: mode === "relief" || mode === "diorama" ? "make3d" : "server",
  };
}

/**
 * **The record both surfaces register** (Open Stitch phase 3).
 *
 * Adds the `model3d` kind (`model/gltf-binary`, `.glb`), owns `model3d.camera`
 * and `model3d.posterItem`, remaps `model3d.posterItem` on copy, and emits an
 * edge from a 3D model to its captured poster image.
 */
export const model3dModule: CoreModule = {
  name: "@isocan/model3d",
  kinds: [MODEL3D_KIND],
  propertyKeys: [MODEL3D_PROPS.camera, MODEL3D_PROPS.posterItem],
  itemReferenceProperties: [MODEL3D_PROPS.posterItem],
  edges(canvas: CanvasContents): ModuleEdge[] {
    const out: ModuleEdge[] = [];
    for (const item of Object.values(canvas.items)) {
      const posterId = item.properties?.[MODEL3D_PROPS.posterItem];
      if (!posterId) continue;
      const poster = canvas.items[posterId];
      if (poster) out.push({ from: item, to: poster });
    }
    return out;
  },
};

export default model3dModule;
