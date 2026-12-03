/**
 * Minimal glTF 2.0 binary (GLB) reader tailored to OpenAssetTools XModel exports.
 *
 * OAT writes one skinned primitive per XSurface ("surfN" nodes) sharing a single
 * interleaved vertex buffer, with inverse bind matrices that cancel the joint
 * transforms at bind pose. Vertex positions are therefore already in glTF model
 * space (Y-up, game units = inches). Texture URIs point at loose .dds files that
 * do not exist next to cached models, so textures are resolved separately from
 * the material name (see MaterialInfo).
 */

export interface GlbDocument {
  json: GltfJson;
  bin: Uint8Array | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface GltfJson {
  asset: { version: string; generator?: string };
  scenes?: { nodes: number[] }[];
  scene?: number;
  nodes: { name?: string; mesh?: number; skin?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials?: { name?: string }[];
  accessors?: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; min?: number[]; max?: number[] }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { byteLength: number; uri?: string }[];
  skins?: { joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  images?: { uri?: string }[];
}

export interface MeshPrimitiveData {
  surfaceIndex: number;
  nodeName: string;
  materialName: string;
  positions: Float32Array;
  normals: Float32Array | null;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  indices: Uint32Array;
  /** name of the joint with the largest summed weight on this primitive */
  dominantJoint: string | null;
  /** per-vertex dominant joint name index into `jointNames` (or -1) */
  vertexJoint: Int16Array | null;
}

export interface ModelData {
  name: string;
  primitives: MeshPrimitiveData[];
  jointNames: string[];
  /** parent joint index per joint (-1 for roots) */
  jointParents: number[];
  materialNames: string[];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46;
}

export function parseGlb(bytes: Uint8Array): GlbDocument {
  if (!isGlb(bytes)) throw new Error('Not a GLB file');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`Unsupported GLB version ${version}`);
  const total = Math.min(dv.getUint32(8, true), bytes.length);
  let off = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= total) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (off + 8 + len > total) throw new Error('Truncated GLB chunk');
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data)) as GltfJson;
    else if (type === 0x004e4942) bin = data;
    off += 8 + len; // chunk lengths are 4-byte aligned by spec
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin };
}

function readAccessor(doc: GlbDocument, index: number): { data: Float32Array | Uint32Array | Uint16Array | Uint8Array | Int16Array | Int8Array; size: number; count: number; normalized: boolean; componentType: number } {
  const acc = doc.json.accessors?.[index];
  if (!acc) throw new Error(`Missing accessor ${index}`);
  const size = COMPONENTS[acc.type];
  const count = acc.count;
  const ctor = (() => {
    switch (acc.componentType) {
      case 5126: return Float32Array;
      case 5125: return Uint32Array;
      case 5123: return Uint16Array;
      case 5121: return Uint8Array;
      case 5122: return Int16Array;
      case 5120: return Int8Array;
      default: throw new Error(`Unsupported accessor component type ${acc.componentType}`);
    }
  })();
  const out = new ctor(count * size);
  if (acc.bufferView === undefined) return { data: out, size, count, normalized: !!acc.normalized, componentType: acc.componentType };
  const bv = doc.json.bufferViews?.[acc.bufferView];
  if (!bv || !doc.bin) throw new Error('Accessor references missing buffer');
  const elemBytes = ctor.BYTES_PER_ELEMENT * size;
  const stride = bv.byteStride || elemBytes;
  const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  if (base + stride * (count - 1) + elemBytes > doc.bin.length) throw new Error('Accessor out of buffer bounds');
  const dv = new DataView(doc.bin.buffer, doc.bin.byteOffset, doc.bin.byteLength);
  for (let i = 0; i < count; i++) {
    const o = base + i * stride;
    for (let c = 0; c < size; c++) {
      const p = o + c * ctor.BYTES_PER_ELEMENT;
      let v: number;
      switch (acc.componentType) {
        case 5126: v = dv.getFloat32(p, true); break;
        case 5125: v = dv.getUint32(p, true); break;
        case 5123: v = dv.getUint16(p, true); break;
        case 5121: v = dv.getUint8(p); break;
        case 5122: v = dv.getInt16(p, true); break;
        default: v = dv.getInt8(p); break;
      }
      out[i * size + c] = v;
    }
  }
  return { data: out, size, count, normalized: !!acc.normalized, componentType: acc.componentType };
}

function toFloat(a: ReturnType<typeof readAccessor>): Float32Array {
  if (a.data instanceof Float32Array) return a.data;
  const out = new Float32Array(a.data.length);
  const div = a.normalized ? (a.componentType === 5121 ? 255 : a.componentType === 5123 ? 65535 : 1) : 1;
  for (let i = 0; i < a.data.length; i++) out[i] = a.data[i] / div;
  return out;
}

/** Material names referenced by the model, in file order (cheap: no geometry decoding). */
export function glbMaterialNames(bytes: Uint8Array): string[] {
  const doc = parseGlb(bytes);
  return (doc.json.materials ?? []).map((m) => m.name ?? '');
}

/**
 * Extracts every triangle primitive with its own compact vertex set
 * (the shared OAT vertex buffer is split so each surface has only its vertices).
 */
export function extractModel(bytes: Uint8Array, name: string): ModelData {
  const doc = parseGlb(bytes);
  const json = doc.json;
  const jointNames: string[] = [];
  const jointParents: number[] = [];
  const skin = json.skins?.[0];
  if (skin) {
    for (const j of skin.joints) jointNames.push(json.nodes[j]?.name ?? `joint${j}`);
    const nodeToJoint = new Map<number, number>();
    skin.joints.forEach((n, i) => nodeToJoint.set(n, i));
    const parentOfNode = new Map<number, number>();
    json.nodes.forEach((n, i) => n.children?.forEach((c) => parentOfNode.set(c, i)));
    for (const n of skin.joints) {
      const p = parentOfNode.get(n);
      jointParents.push(p !== undefined && nodeToJoint.has(p) ? (nodeToJoint.get(p) as number) : -1);
    }
  }
  const materialNames = (json.materials ?? []).map((m) => m.name ?? '');
  const primitives: MeshPrimitiveData[] = [];
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  const cache = new Map<number, ReturnType<typeof readAccessor>>();
  const acc = (i: number) => {
    let a = cache.get(i);
    if (!a) { a = readAccessor(doc, i); cache.set(i, a); }
    return a;
  };
  let surfaceIndex = 0;
  json.nodes.forEach((node) => {
    if (node.mesh === undefined) return;
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) return;
    for (const prim of mesh.primitives) {
      if (prim.mode !== undefined && prim.mode !== 4) continue;
      const posA = acc(prim.attributes.POSITION);
      const idxA = prim.indices !== undefined ? acc(prim.indices) : null;
      const srcIdx: ArrayLike<number> = idxA ? idxA.data : Array.from({ length: posA.count }, (_, i) => i);
      // remap to compact vertex range
      const remap = new Map<number, number>();
      const indices = new Uint32Array(srcIdx.length);
      for (let i = 0; i < srcIdx.length; i++) {
        const v = srcIdx[i];
        let m = remap.get(v);
        if (m === undefined) { m = remap.size; remap.set(v, m); }
        indices[i] = m;
      }
      const n = remap.size;
      const order = new Uint32Array(n);
      for (const [src, dst] of remap) order[dst] = src;
      const pick = (a: Float32Array, size: number) => {
        const out = new Float32Array(n * size);
        for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = a[order[i] * size + c];
        return out;
      };
      const positions = pick(toFloat(posA), 3);
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < 3; c++) {
          const v = positions[i * 3 + c];
          if (v < bmin[c]) bmin[c] = v;
          if (v > bmax[c]) bmax[c] = v;
        }
      }
      const normals = prim.attributes.NORMAL !== undefined ? pick(toFloat(acc(prim.attributes.NORMAL)), 3) : null;
      const uvs = prim.attributes.TEXCOORD_0 !== undefined ? pick(toFloat(acc(prim.attributes.TEXCOORD_0)), 2) : null;
      let colors: Float32Array | null = null;
      if (prim.attributes.COLOR_0 !== undefined) {
        const ca = acc(prim.attributes.COLOR_0);
        const cf = toFloat(ca);
        colors = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < ca.size; c++) colors[i * 4 + c] = cf[order[i] * ca.size + c];
          if (ca.size === 3) colors[i * 4 + 3] = 1;
        }
      }
      let dominantJoint: string | null = null;
      let vertexJoint: Int16Array | null = null;
      if (prim.attributes.JOINTS_0 !== undefined && prim.attributes.WEIGHTS_0 !== undefined && jointNames.length) {
        const ja = acc(prim.attributes.JOINTS_0).data;
        const wa = toFloat(acc(prim.attributes.WEIGHTS_0));
        const totals = new Float64Array(jointNames.length);
        vertexJoint = new Int16Array(n);
        for (let i = 0; i < n; i++) {
          const s = order[i];
          let best = -1, bw = -1;
          for (let k = 0; k < 4; k++) {
            const w = wa[s * 4 + k];
            const j = ja[s * 4 + k];
            if (w > 0 && j < totals.length) totals[j] += w;
            if (w > bw) { bw = w; best = j; }
          }
          vertexJoint[i] = best;
        }
        let bi = 0;
        for (let j = 1; j < totals.length; j++) if (totals[j] > totals[bi]) bi = j;
        dominantJoint = jointNames[bi] ?? null;
      }
      primitives.push({
        surfaceIndex: surfaceIndex++,
        nodeName: node.name ?? '',
        materialName: prim.material !== undefined ? materialNames[prim.material] ?? '' : '',
        positions, normals, uvs, colors, indices, dominantJoint, vertexJoint,
      });
    }
  });
  if (!primitives.length) throw new Error(`Model ${name} contains no triangle geometry`);
  return { name, primitives, jointNames, jointParents, materialNames, boundsMin: bmin, boundsMax: bmax };
}
