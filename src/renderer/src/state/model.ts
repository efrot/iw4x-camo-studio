/**
 * The 3D model the active document is previewed on, plus the mapping between the model's
 * primitives / UV islands and the document texture (used by the 2D UV overlay, component
 * selection, 3D painting, decal projection, object-space generation and adaptation).
 */
import { create } from 'zustand';
import type { ModelData } from '@shared/formats/glb';
import type { WeaponEntry } from '@shared/types';
import { bakeSurface, triangleIslands, type SurfaceBake, type SurfacePrim } from '@shared/mesh/surface';
import { componentLabel } from '@shared/game/parsers';
import type { DocumentData } from '@shared/document/model';
import type { PreviewScene } from '../viewport/scene';

export interface ModelBinding {
  model: ModelData;
  weapon: WeaponEntry | null;
  /** what the preview shows, e.g. "cheytac view model" */
  label: string;
  generic: boolean;
  /** model primitives that carry the document's texture (skins) or camo (camo docs) */
  docPrims: number[];
  /** model primitive index → first island id in the document bake (only doc prims) */
  islandBase: Map<number, number>;
  /** per model primitive: island id per triangle (local) */
  triIslands: Map<number, Int32Array>;
  /** bake island id → component label */
  islandLabels: string[];
  /** bake island id → joint index (-1 = unknown), for attachment visibility */
  islandJoints: number[];
  /** component label → bake island ids */
  components: Map<string, number[]>;
  /** model-wide component labels by primitive (for parts visibility) */
  primLabels: string[];
}

interface ModelState {
  binding: ModelBinding | null;
  /** id of the document session the binding was made for */
  bindingDoc: string | null;
  /** user-imported preview model (overrides the weapon model) */
  customModel: ModelData | null;
  /** the live 3D scene (for showcase renders); not reactive */
  scene: PreviewScene | null;
  loading: string | null;
  error: string | null;
  set(p: Partial<Omit<ModelState, 'set'>>): void;
}

export const useModel = create<ModelState>((set) => ({
  binding: null,
  bindingDoc: null,
  customModel: null,
  scene: null,
  loading: null,
  error: null,
  set: (p) => set(p),
}));

function materialColorMap(w: WeaponEntry | null, material: string): string | null {
  const m = w?.materials.find((x) => x.name === material);
  return m?.textures.find((t) => t.semantic === 'colorMap')?.image ?? null;
}

export function isCamoMaterial(w: WeaponEntry | null, material: string): boolean {
  if (!w) return true;
  const m = w.materials.find((x) => x.name === material);
  if (m?.camoCapable) return true;
  return w.camoSlots.some((s) => s.materials.some((sm) => sm.base === material));
}

/** Work out which primitives show the document and build the island/component maps. */
export function bindModel(model: ModelData, weapon: WeaponEntry | null, doc: DocumentData, label: string, generic: boolean): ModelBinding {
  const docPrims: number[] = [];
  model.primitives.forEach((p, i) => {
    if (!p.uvs) return;
    if (!weapon || generic) {
      docPrims.push(i);
      return;
    }
    if (doc.kind === 'camo') {
      if (isCamoMaterial(weapon, p.materialName)) docPrims.push(i);
    } else if (doc.target.image && materialColorMap(weapon, p.materialName) === doc.target.image) docPrims.push(i);
  });
  // a skin whose image is not on this model (e.g. user picked another texture) falls back to all prims
  if (!docPrims.length) model.primitives.forEach((p, i) => p.uvs && docPrims.push(i));
  const triIslands = new Map<number, Int32Array>();
  const islandBase = new Map<number, number>();
  const islandLabels: string[] = [];
  const islandJoints: number[] = [];
  const components = new Map<string, number[]>();
  let base = 0;
  for (const pi of docPrims) {
    const p = model.primitives[pi];
    const isl = triangleIslands({ positions: p.positions, normals: p.normals, uvs: p.uvs!, indices: p.indices });
    triIslands.set(pi, isl.tri);
    islandBase.set(pi, base);
    // label each island by the joint of its first triangle's first vertex
    const firstTri = new Int32Array(isl.count).fill(-1);
    for (let t = 0; t < isl.tri.length; t++) if (firstTri[isl.tri[t]] < 0) firstTri[isl.tri[t]] = t;
    for (let k = 0; k < isl.count; k++) {
      const t = firstTri[k];
      const v = t >= 0 ? p.indices[t * 3] : -1;
      const jIdx = v >= 0 && p.vertexJoint ? p.vertexJoint[v] : -1;
      const joint = jIdx >= 0 ? model.jointNames[jIdx] ?? null : p.dominantJoint;
      const lbl = componentLabel(joint, p.materialName);
      islandLabels[base + k] = lbl;
      islandJoints[base + k] = jIdx;
      let list = components.get(lbl);
      if (!list) components.set(lbl, (list = []));
      list.push(base + k);
    }
    base += isl.count;
  }
  // islands for non-doc prims too (3D highlighting of parts that do not use this texture)
  model.primitives.forEach((p, i) => {
    if (triIslands.has(i) || !p.uvs) return;
    triIslands.set(i, triangleIslands({ positions: p.positions, normals: p.normals, uvs: p.uvs, indices: p.indices }).tri);
  });
  const primLabels = model.primitives.map((p) => componentLabel(p.dominantJoint, p.materialName));
  return { model, weapon, label, generic, docPrims, islandBase, triIslands, islandLabels, islandJoints, components, primLabels };
}

export function surfacePrims(b: ModelBinding): SurfacePrim[] {
  return b.docPrims.map((i) => {
    const p = b.model.primitives[i];
    return { positions: p.positions, normals: p.normals, uvs: p.uvs!, indices: p.indices, vertexJoint: p.vertexJoint };
  });
}

/** Bake the surface of the bound model into document texel space (cached per binding+size). */
const bakeCache = new WeakMap<ModelBinding, Map<string, SurfaceBake>>();
export function bakeFor(b: ModelBinding, W: number, H: number): SurfaceBake {
  let m = bakeCache.get(b);
  if (!m) bakeCache.set(b, (m = new Map()));
  const key = `${W}x${H}`;
  let bake = m.get(key);
  if (!bake) {
    bake = bakeSurface(surfacePrims(b), W, H, 4);
    m.set(key, bake);
  }
  return bake;
}

/** Selection mask (0/255 per texel) of the texels belonging to the given bake islands. */
export function islandMask(bake: SurfaceBake, islands: Iterable<number>): Uint8Array {
  const set = new Set(islands);
  const out = new Uint8Array(bake.width * bake.height);
  for (let i = 0; i < out.length; i++) if (bake.valid[i] && set.has(bake.island[i])) out[i] = 255;
  return out;
}
