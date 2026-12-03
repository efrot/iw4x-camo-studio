/**
 * 3D model inputs: game weapon models (GLB dumped by OAT), user models (GLB/GLTF/OBJ/FBX/
 * XMODEL_EXPORT) and a generic built-in preview model for use without a game install.
 */
import { extractModel, type ModelData, type MeshPrimitiveData } from '@shared/formats/glb';
import { sniff } from '@shared/formats/sniff';
import { api } from '../lib/api';

const modelCache = new Map<string, Promise<ModelData>>();

export function loadGameModel(name: string, mod?: string): Promise<ModelData> {
  const key = `${name}|${mod ?? ''}`;
  let p = modelCache.get(key);
  if (!p) {
    p = api.game.model(name, mod).then((bytes) => extractModel(bytes, name));
    p.catch(() => modelCache.delete(key));
    modelCache.set(key, p);
  }
  return p;
}

function bounds(prims: MeshPrimitiveData[]): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const p of prims)
    for (let i = 0; i < p.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p.positions[i + k]);
        max[k] = Math.max(max[k], p.positions[i + k]);
      }
  return { min, max };
}

function finish(name: string, prims: MeshPrimitiveData[], jointNames: string[] = []): ModelData {
  if (!prims.length) throw new Error(`${name} contains no triangle meshes`);
  const b = bounds(prims);
  return { name, primitives: prims, jointNames, jointParents: jointNames.map(() => -1), materialNames: [...new Set(prims.map((p) => p.materialName))], boundsMin: b.min, boundsMax: b.max };
}

function computeNormals(pos: Float32Array, idx: Uint32Array): Float32Array {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ex = pos[b] - pos[a], ey = pos[b + 1] - pos[a + 1], ez = pos[b + 2] - pos[a + 2];
    const fx = pos[c] - pos[a], fy = pos[c + 1] - pos[a + 1], fz = pos[c + 2] - pos[a + 2];
    const nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    for (const v of [a, b, c]) { n[v] += nx; n[v + 1] += ny; n[v + 2] += nz; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Wavefront OBJ (v/vt/vn/f, groups/materials become primitives). */
export function parseObj(text: string, name: string): ModelData {
  const v: number[] = [], vt: number[] = [], vn: number[] = [];
  const groups = new Map<string, { key: Map<string, number>; pos: number[]; uv: number[]; nrm: number[]; idx: number[] }>();
  let cur = 'default';
  const lines = text.split(/\r?\n/);
  if (lines.length > 5_000_000) throw new Error('OBJ file is too large');
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const parts = line.split(/\s+/);
    switch (parts[0]) {
      case 'v': v.push(+parts[1], +parts[2], +parts[3]); break;
      case 'vt': vt.push(+parts[1], 1 - +(parts[2] ?? 0)); break;
      case 'vn': vn.push(+parts[1], +parts[2], +parts[3]); break;
      case 'usemtl': case 'g': case 'o': if (parts[1]) cur = parts.slice(1).join(' '); break;
      case 'f': {
        let g = groups.get(cur);
        if (!g) groups.set(cur, (g = { key: new Map(), pos: [], uv: [], nrm: [], idx: [] }));
        const ids: number[] = [];
        for (const ref of parts.slice(1)) {
          let id = g.key.get(ref);
          if (id === undefined) {
            const [pi, ti, ni] = ref.split('/').map((x) => (x ? parseInt(x, 10) : NaN));
            const P = pi < 0 ? v.length / 3 + pi : pi - 1, T = ti < 0 ? vt.length / 2 + ti : ti - 1, N = ni < 0 ? vn.length / 3 + ni : ni - 1;
            id = g.pos.length / 3;
            g.pos.push(v[P * 3] ?? 0, v[P * 3 + 1] ?? 0, v[P * 3 + 2] ?? 0);
            g.uv.push(Number.isFinite(T) ? vt[T * 2] ?? 0 : 0, Number.isFinite(T) ? vt[T * 2 + 1] ?? 0 : 0);
            g.nrm.push(Number.isFinite(N) ? vn[N * 3] ?? 0 : 0, Number.isFinite(N) ? vn[N * 3 + 1] ?? 0 : 0, Number.isFinite(N) ? vn[N * 3 + 2] ?? 0 : 0);
            g.key.set(ref, id);
          }
          ids.push(id);
        }
        for (let i = 1; i + 1 < ids.length; i++) g.idx.push(ids[0], ids[i], ids[i + 1]);
        break;
      }
    }
  }
  const prims: MeshPrimitiveData[] = [];
  let si = 0;
  for (const [mat, g] of groups) {
    if (!g.idx.length) continue;
    const positions = new Float32Array(g.pos), indices = new Uint32Array(g.idx);
    const hasN = g.nrm.some((x) => x !== 0);
    prims.push({ surfaceIndex: si++, nodeName: mat, materialName: mat, positions, normals: hasN ? new Float32Array(g.nrm) : computeNormals(positions, indices), uvs: new Float32Array(g.uv), colors: null, indices, dominantJoint: null, vertexJoint: null });
  }
  return finish(name, prims);
}

/** Call of Duty XMODEL_EXPORT (text) — the format exported by Maya/Blender CoD tools. */
export function parseXmodelExport(text: string, name: string): ModelData {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const bones: string[] = [];
  const verts: { p: number[]; bone: number }[] = [];
  const objects = new Map<number, string>();
  const materials: string[] = [];
  const prims = new Map<number, { pos: number[]; uv: number[]; nrm: number[]; joint: number[] }>();
  let i = 0;
  let curVert = -1;
  const next = () => lines[i++] ?? '';
  while (i < lines.length) {
    const l = next();
    const p = l.split(/\s+/);
    if (p[0] === 'BONE' && p.length >= 4) bones[+p[1]] = p.slice(3).join(' ').replace(/"/g, '');
    else if (p[0] === 'VERT' && p.length === 2 && verts.length < 2_000_000) {
      curVert = +p[1];
      verts[curVert] = { p: [0, 0, 0], bone: 0 };
    } else if (p[0] === 'OFFSET' && curVert >= 0) verts[curVert].p = [+p[1], +p[2], +p[3]];
    else if (p[0] === 'BONES' && curVert >= 0) { /* count */ }
    else if (p[0] === 'BONE' && p.length === 3 && curVert >= 0) verts[curVert].bone = verts[curVert].bone || +p[1];
    else if (p[0] === 'TRI' && p.length >= 3) {
      curVert = -1;
      const obj = +p[1], mat = +p[2];
      let g = prims.get(mat);
      if (!g) prims.set(mat, (g = { pos: [], uv: [], nrm: [], joint: [] }));
      void obj;
      const corner: { v: number; n: number[]; uv: number[] }[] = [];
      for (let k = 0; k < 3; k++) {
        const vl = next().split(/\s+/);
        const c = { v: +vl[1], n: [0, 0, 1], uv: [0, 0] };
        for (let s = 0; s < 4; s++) {
          const q = (lines[i] ?? '').split(/\s+/);
          if (q[0] === 'NORMAL') c.n = [+q[1], +q[2], +q[3]];
          else if (q[0] === 'UV') c.uv = [+q[2], +q[3]];
          else if (q[0] !== 'COLOR') break;
          i++;
        }
        corner.push(c);
      }
      // XMODEL is Z-up; convert to Y-up like the game GLBs
      for (const c of [corner[0], corner[2], corner[1]]) {
        const vv = verts[c.v] ?? { p: [0, 0, 0], bone: 0 };
        g.pos.push(vv.p[0], vv.p[2], -vv.p[1]);
        g.nrm.push(c.n[0], c.n[2], -c.n[1]);
        g.uv.push(c.uv[0], c.uv[1]);
        g.joint.push(vv.bone);
      }
    } else if (p[0] === 'OBJECT' && p.length >= 3) objects.set(+p[1], p.slice(2).join(' ').replace(/"/g, ''));
    else if (p[0] === 'MATERIAL' && p.length >= 3) materials[+p[1]] = p[2].replace(/"/g, '');
  }
  const out: MeshPrimitiveData[] = [];
  for (const [mat, g] of prims) {
    const n = g.pos.length / 3;
    const indices = new Uint32Array(n);
    for (let k = 0; k < n; k++) indices[k] = k;
    out.push({ surfaceIndex: out.length, nodeName: materials[mat] ?? `material${mat}`, materialName: materials[mat] ?? `material${mat}`, positions: new Float32Array(g.pos), normals: new Float32Array(g.nrm), uvs: new Float32Array(g.uv), colors: null, indices, dominantJoint: null, vertexJoint: Int16Array.from(g.joint) });
  }
  return finish(name, out, bones.map((b, k) => b ?? `bone${k}`));
}

/** FBX via three.js' loader, converted to our model data. */
export async function parseFbx(bytes: Uint8Array, name: string): Promise<ModelData> {
  const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
  const THREE = await import('three');
  const group = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '');
  group.updateMatrixWorld(true);
  const prims: MeshPrimitiveData[] = [];
  group.traverse((o) => {
    const mesh = o as InstanceType<typeof THREE.Mesh>;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().toNonIndexed();
    geo.applyMatrix4(mesh.matrixWorld);
    const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), nrm = geo.getAttribute('normal');
    if (!pos) return;
    const positions = new Float32Array(pos.array as ArrayLike<number>);
    const indices = new Uint32Array(pos.count).map((_, k) => k);
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    prims.push({
      surfaceIndex: prims.length, nodeName: mesh.name || `mesh${prims.length}`, materialName: mat?.name || mesh.name || `material${prims.length}`, positions,
      normals: nrm ? new Float32Array(nrm.array as ArrayLike<number>) : computeNormals(positions, indices),
      uvs: uv ? Float32Array.from(uv.array as ArrayLike<number>, (v, k) => (k % 2 ? 1 - v : v)) : null, colors: null, indices, dominantJoint: null, vertexJoint: null,
    });
  });
  return finish(name, prims);
}

/** Any supported model file → model data. */
export async function parseModelFile(bytes: Uint8Array, name: string): Promise<ModelData> {
  const s = sniff(bytes, name);
  switch (s.kind) {
    case 'glb': return extractModel(bytes, name);
    case 'gltf': {
      // only self-contained glTF (embedded data: URIs) is accepted; external files are not read
      const json = JSON.parse(new TextDecoder().decode(bytes));
      if ((json.buffers ?? []).some((b: { uri?: string }) => b.uri && !b.uri.startsWith('data:'))) throw new Error('This .gltf references external .bin files. Export as .glb (binary) instead.');
      const glb = gltfToGlb(json);
      return extractModel(glb, name);
    }
    case 'obj': return parseObj(new TextDecoder().decode(bytes), name);
    case 'fbx': return parseFbx(bytes, name);
    case 'xmodel_export': return parseXmodelExport(new TextDecoder().decode(bytes), name);
    case 'xmodel_bin': throw new Error('XMODEL_BIN (LZ4-compressed) is not supported. Export the model as XMODEL_EXPORT (text) instead.');
    default: throw new Error(`${name} is not a supported 3D model (${s.label})`);
  }
}

function gltfToGlb(json: { buffers?: { uri?: string; byteLength: number }[] }): Uint8Array {
  const bufs = (json.buffers ?? []).map((b) => {
    const m = /^data:[^;]*;base64,(.*)$/.exec(b.uri ?? '');
    if (!m) throw new Error('Unsupported buffer URI');
    const bin = atob(m[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  });
  // merge buffers into one BIN chunk
  const total = bufs.reduce((n, b) => n + ((b.length + 3) & ~3), 0);
  const bin = new Uint8Array(total);
  const offsets: number[] = [];
  let o = 0;
  for (const b of bufs) { offsets.push(o); bin.set(b, o); o += (b.length + 3) & ~3; }
  const j = JSON.parse(JSON.stringify(json));
  j.buffers = [{ byteLength: total }];
  for (const bv of j.bufferViews ?? []) { bv.byteOffset = (bv.byteOffset ?? 0) + offsets[bv.buffer ?? 0]; bv.buffer = 0; }
  let js = new TextEncoder().encode(JSON.stringify(j));
  const pad = (4 - (js.length % 4)) % 4;
  if (pad) { const t = new Uint8Array(js.length + pad).fill(0x20); t.set(js); js = t; }
  const len = 12 + 8 + js.length + 8 + bin.length;
  const out = new Uint8Array(len);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, len, true);
  dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4e4f534a, true); out.set(js, 20);
  dv.setUint32(20 + js.length, bin.length, true); dv.setUint32(24 + js.length, 0x004e4942, true); out.set(bin, 28 + js.length);
  return out;
}

// ---------------------------------------------------------------- generic preview model

/**
 * A simple rifle-shaped model with a clean UV layout, used when no game is installed (or no
 * weapon is chosen). It is clearly labelled as generic in the UI.
 */
export function genericRifle(): ModelData {
  const joints = ['j_gun', 'j_barrel', 'j_stock', 'tag_clip', 'j_grip', 'j_handguard', 'tag_scope'];
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [], jnt: number[] = [];
  const cells = 8;
  let cell = 0;
  const rect = () => {
    const c = cell++;
    const x = (c % cells) / cells, y = Math.floor(c / cells) / cells;
    const m = 0.006;
    return [x + m, y + m, x + 1 / cells - m, y + 1 / cells - m];
  };
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], j: number, r = rect()) => {
    const base = pos.length / 3;
    for (const [p, t] of [[a, [r[0], r[3]]], [b, [r[2], r[3]]], [c, [r[2], r[1]]], [d, [r[0], r[1]]]] as const) {
      pos.push(...p); nrm.push(...n); uv.push(t[0], t[1]); jnt.push(j);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, j: number) => {
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], j);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], j);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], j);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], j);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], j);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], j);
  };
  const cyl = (x0: number, x1: number, cy: number, cz: number, r: number, j: number, seg = 16) => {
    const rc = rect();
    const base = pos.length / 3;
    for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2;
      const ny = Math.cos(a), nz = Math.sin(a);
      for (const x of [x0, x1]) {
        pos.push(x, cy + ny * r, cz + nz * r); nrm.push(0, ny, nz);
        uv.push(rc[0] + ((x - x0) / (x1 - x0)) * (rc[2] - rc[0]), rc[1] + (s / seg) * (rc[3] - rc[1])); jnt.push(j);
      }
    }
    for (let s = 0; s < seg; s++) {
      const a = base + s * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  };
  box(-6, -1.2, -1.1, 8, 2.2, 1.1, 0); // receiver
  cyl(8, 26, 1.2, 0, 0.55, 1); // barrel
  box(8, -0.6, -1.3, 18, 2.0, 1.3, 5); // handguard
  box(-17, -2.2, -0.9, -6, 1.8, 0.9, 2); // stock
  box(0, -7.5, -0.7, 3.2, -1.2, 0.7, 3); // magazine
  box(-5, -5.5, -0.7, -2.5, -1.2, 0.7, 4); // grip
  cyl(-3, 6, 3.6, 0, 1.0, 6); // scope
  const positions = new Float32Array(pos), indices = new Uint32Array(idx);
  const prim: MeshPrimitiveData = { surfaceIndex: 0, nodeName: 'generic', materialName: 'generic_weapon', positions, normals: new Float32Array(nrm), uvs: new Float32Array(uv), colors: null, indices, dominantJoint: 'j_gun', vertexJoint: Int16Array.from(jnt) };
  return finish('Generic preview rifle', [prim], joints);
}
