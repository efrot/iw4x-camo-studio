/**
 * The real-time 3D preview: loads the weapon's view model, binds game textures and the live
 * document (camo detail map or weapon texture) to the IW4 shader, and handles 3D interaction:
 * component hover/selection, painting directly on the model, picking colours and projecting
 * decals.
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { PreviewScene, type MeshInfo, type PickResult } from './scene';
import { FLAT } from './iw4material';
import { documentTextures, gameTexture, refreshDocumentTextures } from './textures';
import type { DocSession } from '../engine/session';
import { useApp, useTools, useView, type RenderMode } from '../state/app';
import { bakeFor, bindModel, useModel, type ModelBinding } from '../state/model';
import { genericRifle, loadGameModel } from '../engine/models';
import { TexelGrid, paintDab3D, projectDecal, type SurfaceBake } from '@shared/mesh/surface';
import { dab2D } from '../engine/brush';
import { parseColor, toHex, baseLayer, type RasterLayer, type DecalLayer } from '@shared/document/model';
import { renderDecal } from '@shared/document/decal';
import { componentLabel } from '@shared/game/parsers';
import { attachmentChoices, attachmentLabel, canCombine, hiddenJointIndices, hiddenTagsFor } from '@shared/game/attachments';
import type { WeaponEntry, CamoSlot } from '@shared/types';
import { errorMessage } from '../lib/api';
import { useSessionTick } from '../engine/hooks';
import { Icon } from '../ui/icons';
import { IconButton, cx, Slider, DropdownMenu, type MenuItem } from '../ui/kit';

const MODES: { id: RenderMode; label: string; title: string }[] = [
  { id: 'authentic', label: 'MW2', title: 'Authentic IW4 shading (game lighting model, sRGB math, env reflections)' },
  { id: 'studio', label: 'Studio', title: 'Modern studio lighting with soft boxes and tone mapping' },
  { id: 'albedo', label: 'Albedo', title: 'Texture inspection: final albedo (colour map + camo) without lighting' },
  { id: 'mask', label: 'Mask', title: 'Camo mask (colour map alpha): white = camo visible' },
  { id: 'uv', label: 'UV', title: 'UV checker' },
  { id: 'normals', label: 'Normals', title: 'Normal-mapped surface normals' },
  { id: 'wire', label: 'Wire', title: 'Wireframe overlay' },
];

function modOf(w: WeaponEntry | null): string | undefined {
  return w?.source === 'mod' && w.id.includes(':') ? w.id.split(':')[0] : undefined;
}

function texName(w: WeaponEntry | null, material: string, semantic: string): string | null {
  return w?.materials.find((m) => m.name === material)?.textures.find((t) => t.semantic === semantic)?.image ?? null;
}

function slotFor(w: WeaponEntry | null, id: string | null): CamoSlot | null {
  if (!w || !id) return null;
  return w.camoSlots.find((s) => s.id === id) ?? null;
}

function scaleFor(slot: CamoSlot | null, w: WeaponEntry | null, material: string): THREE.Vector2 {
  const sm = slot?.materials.find((m) => m.base === material);
  if (sm) return new THREE.Vector2(sm.detailScale[0], sm.detailScale[1]);
  const any = w?.camoSlots.flatMap((s) => s.materials).find((m) => m.base === material);
  if (any) return new THREE.Vector2(any.detailScale[0], any.detailScale[1]);
  if (slot) return new THREE.Vector2(slot.detailScale[0], slot.detailScale[1]);
  return new THREE.Vector2(2, 2);
}

/** Bind original + edited textures to every mesh. */
async function bindTextures(scene: PreviewScene, b: ModelBinding, session: DocSession, previewSlot: string | null): Promise<void> {
  const w = b.generic ? null : b.weapon;
  const mod = modOf(w);
  const doc = session.doc;
  const dt = documentTextures(session);
  const docPrims = new Set(b.docPrims);
  const camoSlot = slotFor(w, doc.kind === 'camo' ? doc.target.camoSlot ?? previewSlot : previewSlot) ?? (doc.kind === 'camo' ? w?.camoSlots[0] ?? null : null);
  const slotTex = camoSlot ? await gameTexture(camoSlot.detailImage, mod) : null;
  await Promise.all(
    scene.meshes.map(async (m) => {
      const u = m.mesh.material.uniforms;
      const [col, nrm, spc] = await Promise.all([
        gameTexture(texName(w, m.materialName, 'colorMap'), mod),
        gameTexture(texName(w, m.materialName, 'normalMap'), mod),
        gameTexture(texName(w, m.materialName, 'specularMap'), mod),
      ]);
      u.normalMap.value = nrm ?? FLAT.normal;
      u.hasNormal.value = nrm ? 1 : 0;
      u.specMap.value = spc ?? FLAT.spec;
      u.hasSpec.value = spc ? 1 : 0;
      const baseColor = col ?? FLAT.grey;
      const onDoc = docPrims.has(m.prim);
      const camoCapable = !w || w.materials.find((x) => x.name === m.materialName)?.camoCapable || w.camoSlots.some((s) => s.materials.some((sm) => sm.base === m.materialName));
      const scale = scaleFor(camoSlot, w, m.materialName);
      m.original = {
        color: baseColor,
        detail: slotTex ?? FLAT.grey,
        hasDetail: slotTex && camoCapable ? 1 : 0,
        detailScale: scale,
      };
      if (doc.kind === 'camo') {
        m.edited = { color: baseColor, detail: onDoc ? dt.color : slotTex ?? FLAT.grey, hasDetail: onDoc || (slotTex && camoCapable) ? 1 : 0, detailScale: scale };
      } else {
        m.edited = { color: onDoc ? dt.color : baseColor, detail: slotTex ?? FLAT.grey, hasDetail: slotTex && camoCapable ? 1 : 0, detailScale: scale };
        if (onDoc && dt.spec) {
          u.specMap.value = dt.spec;
          u.hasSpec.value = 1;
        }
      }
    }),
  );
  scene.invalidate();
}

interface Stroke {
  kind: '3d' | 'tile';
  grid?: TexelGrid;
  bake?: SurfaceBake;
  visible?: (x: number, y: number, z: number) => boolean;
  allow?: ((i: number) => boolean) | undefined;
  last: THREE.Vector3 | null;
  lastTile: [number, number] | null;
  carry: number;
  buffer: { width: number; height: number; data: Uint8ClampedArray };
  erase: boolean;
}

export function Viewport3D({ session }: { session: DocSession | null }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<PreviewScene | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number; r: number } | null>(null);
  useSessionTick(session, ['structure']);
  const index = useApp((s) => s.index);
  const docKind = session?.doc.kind;
  const docImage = session?.doc.target.image;
  const weaponId = session?.doc.target.weaponId ?? null;
  const weapon = useApp((s) => (weaponId ? s.index?.weapons.find((w) => w.id === weaponId) ?? null : null));
  const view = useView();
  const tool = useTools((s) => s.tool);
  const toolSize = useTools((s) => s.size);
  const { binding, customModel, loading, error } = useModel();

  // scene lifetime
  useEffect(() => {
    const canvas = canvasRef.current!, wrap = wrapRef.current!;
    const scene = new PreviewScene(canvas);
    sceneRef.current = scene;
    useModel.getState().set({ scene });
    const ro = new ResizeObserver(() => scene.resize(wrap.clientWidth, wrap.clientHeight));
    ro.observe(wrap);
    scene.resize(wrap.clientWidth, wrap.clientHeight);
    return () => {
      ro.disconnect();
      scene.dispose();
      sceneRef.current = null;
      if (useModel.getState().scene === scene) useModel.getState().set({ scene: null });
    };
  }, []);

  // load the model for the active document
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !session) return;
    let cancelled = false;
    const st = useModel.getState();
    (async () => {
      let model, label: string, generic = false;
      try {
        if (customModel) {
          model = customModel;
          label = `${customModel.name} (imported model)`;
        } else if (weapon && index) {
          st.set({ loading: `Loading ${weapon.viewModel}…`, error: null });
          model = await loadGameModel(weapon.viewModel, modOf(weapon));
          label = `${weapon.displayName} — ${weapon.viewModel}`;
        } else {
          model = genericRifle();
          label = 'Generic preview rifle (no game model)';
          generic = true;
        }
      } catch (err) {
        model = genericRifle();
        label = 'Generic preview rifle (game model could not be loaded)';
        generic = true;
        st.set({ error: errorMessage(err) });
      }
      if (cancelled) return;
      scene.setModel(model);
      const b = bindModel(model, generic ? null : weapon, session.doc, label, generic);
      session.bake = null;
      st.set({ binding: b, bindingDoc: session.id, loading: 'Loading textures…' });
      try {
        await bindTextures(scene, b, session, useView.getState().previewSlot);
      } catch (err) {
        st.set({ error: `Textures: ${errorMessage(err)}` });
      }
      if (!cancelled) st.set({ loading: null });
    })();
    return () => {
      cancelled = true;
    };
  }, [session, weapon, index, customModel, docKind, docImage]);

  // rebind textures when the preview slot / doc kind changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !session || !binding) return;
    void bindTextures(scene, binding, session, view.previewSlot);
  }, [view.previewSlot, binding, session, session?.doc.target.camoSlot]);

  // live document updates
  useEffect(() => {
    if (!session) return;
    return session.subscribe((e) => {
      const scene = sceneRef.current;
      if (!scene) return;
      if (e === 'pixels') {
        refreshDocumentTextures(session);
        scene.invalidate();
      } else if (e === 'structure') {
        // spec channel added or document resized → new textures
        const b = useModel.getState().binding;
        const dt = documentTextures(session);
        if (b) {
          for (const m of scene.meshes) if (m.edited.color !== dt.color && b.docPrims.includes(m.prim) && session.doc.kind === 'skin') m.edited.color = dt.color;
          if (dt.spec) for (const m of scene.meshes) if (b.docPrims.includes(m.prim) && session.doc.kind === 'skin') { m.mesh.material.uniforms.specMap.value = dt.spec; m.mesh.material.uniforms.hasSpec.value = 1; }
        }
        scene.invalidate();
      }
    });
  }, [session]);

  // view settings → scene
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.mode = view.renderMode;
    s.compare = view.compare;
    s.compareSplit = view.compareSplit;
    s.autoRotate = view.autoRotate;
    s.exposure = view.exposure;
    for (const m of s.meshes) m.mesh.material.uniforms.maskOverlay.value = 0;
    s.invalidate();
  }, [view.renderMode, view.compare, view.compareSplit, view.autoRotate, view.exposure]);

  useEffect(() => {
    sceneRef.current?.setFirstPerson(view.firstPerson);
  }, [view.firstPerson, binding]);

  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.setVisibility((_j, info) => view.hiddenPrims.includes(info.prim));
  }, [view.hiddenPrims, binding]);

  // attachments: hide the bones the weapon file hides (the base weapon hides every attachment)
  const framedFor = useRef<unknown>(null);
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !binding) return;
    const w = binding.generic ? null : binding.weapon;
    const tags = w ? hiddenTagsFor(w, view.attachments) : [];
    s.setHiddenJoints(hiddenJointIndices(binding.model.jointNames, binding.model.jointParents, tags));
    if (framedFor.current !== binding) {
      framedFor.current = binding;
      s.frame3d();
    }
  }, [view.attachments, binding]);

  // component highlight (hover + selection)
  useEffect(() => {
    const s = sceneRef.current;
    if (!s || !binding) return;
    const sel = view.selectedComponent, hov = view.hoverComponent;
    const extra = new Set(view.highlightIslands);
    s.setIslandHighlight((m: MeshInfo, local: number) => {
      const base = binding.islandBase.get(m.prim);
      const label = base !== undefined ? binding.islandLabels[base + local] : binding.primLabels[m.prim];
      if (base !== undefined && extra.has(base + local)) return 0.85;
      if (sel && label === sel) return 0.85;
      if (hov && label === hov) return 0.4;
      return 0;
    });
  }, [binding, view.selectedComponent, view.hoverComponent, view.highlightIslands]);

  // ------------------------------------------------------------ interaction helpers

  const isDocHit = (h: PickResult | null): h is PickResult => !!h && !!binding && binding.docPrims.includes(h.info.prim);

  const labelOf = (h: PickResult): string => {
    const base = binding?.islandBase.get(h.info.prim);
    if (base !== undefined) {
      const local = h.info.triIsland[h.faceIndex];
      return binding!.islandLabels[base + local] ?? 'Body';
    }
    return componentLabel(h.joint, h.info.materialName);
  };

  const tileCoords = (h: PickResult): [number, number] | null => {
    if (!h.uv || !session) return null;
    const ds = h.info.edited.detailScale;
    const fu = h.uv.x * ds.x, fv = h.uv.y * ds.y;
    return [(fu - Math.floor(fu)) * session.doc.width, (fv - Math.floor(fv)) * session.doc.height];
  };

  const texelOf = (h: PickResult): number => {
    if (!session) return -1;
    if (session.doc.kind === 'camo') {
      const t = tileCoords(h);
      return t ? Math.floor(t[1]) * session.doc.width + Math.floor(t[0]) : -1;
    }
    if (!h.uv) return -1;
    const u = h.uv.x - Math.floor(h.uv.x), v = h.uv.y - Math.floor(h.uv.y);
    return Math.min(session.doc.height - 1, Math.floor(v * session.doc.height)) * session.doc.width + Math.min(session.doc.width - 1, Math.floor(u * session.doc.width));
  };

  /** Tile texels per screen pixel near a hit (camo docs). */
  const tileTexelsPerPixel = (e: { clientX: number; clientY: number }, h: PickResult): number => {
    const s = sceneRef.current!;
    const h2 = s.pick(e.clientX + 6, e.clientY);
    const a = tileCoords(h), b = h2 && h2.info === h.info ? tileCoords(h2) : null;
    if (!a || !b) return 1;
    let dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
    if (dx > session!.doc.width / 2) dx = session!.doc.width - dx;
    if (dy > session!.doc.height / 2) dy = session!.doc.height - dy;
    return Math.max(0.05, Math.hypot(dx, dy) / 6);
  };

  const toast = useApp.getState().toast;

  const startStroke = (e: React.PointerEvent, h: PickResult): boolean => {
    const s = sceneRef.current!;
    if (!session || !binding) return false;
    const target = session.paintTarget();
    if (!target) {
      toast('warn', 'Select an unlocked pixel layer to paint on', 'Group, adjustment and fill layers cannot be painted. Add a new layer with the + button.');
      return false;
    }
    const erase = useTools.getState().tool === 'eraser';
    session.beginStroke(target.layer.id, target.layer.pixels, erase ? 'Erase on model' : 'Paint on model');
    const sel = session.selection;
    if (session.doc.kind === 'camo') {
      strokeRef.current = { kind: 'tile', last: null, lastTile: null, carry: 0, buffer: target.buffer, erase };
    } else {
      const bake = bakeFor(binding, session.doc.width, session.doc.height);
      session.bake = bake;
      const diag = Math.hypot(bake.boundsMax[0] - bake.boundsMin[0], bake.boundsMax[1] - bake.boundsMin[1], bake.boundsMax[2] - bake.boundsMin[2]);
      const grid = gridFor(bake, diag / 160);
      const vis = s.depthTester();
      const st = useTools.getState(), v = useView.getState();
      const allowIslands = st.restrictToComponent && v.selectedComponent ? new Set(binding.components.get(v.selectedComponent) ?? []) : null;
      const allow = allowIslands || sel ? (i: number) => (!allowIslands || allowIslands.has(bake.island[i])) && (!sel || sel.mask[i] > 127) : undefined;
      strokeRef.current = { kind: '3d', grid, bake, visible: vis, allow, last: null, lastTile: null, carry: 0, buffer: target.buffer, erase };
    }
    s.controls.enabled = false;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    continueStroke(e, h);
    return true;
  };

  const continueStroke = (e: { clientX: number; clientY: number; pressure?: number; pointerType?: string }, h: PickResult | null) => {
    const st = strokeRef.current, s = sceneRef.current;
    if (!st || !s || !session || !h) return;
    const t = useTools.getState();
    const pressure = t.pressure && e.pointerType === 'pen' ? Math.max(0.05, e.pressure ?? 1) : 1;
    const [r, g, b] = parseColor(t.primary);
    if (st.kind === 'tile') {
      const tc = tileCoords(h);
      if (!tc) return;
      const rad = Math.max(0.5, (t.size / 2) * tileTexelsPerPixel(e, h) * pressure);
      const sel = session.selection;
      const dab = (x: number, y: number) => {
        const rect = dab2D(st.buffer, { x, y, radius: rad, hardness: t.hardness, flow: t.flow * t.opacity, color: [r, g, b], erase: st.erase, wrap: true, sel: sel ? (i) => sel.mask[i] / 255 : null });
        session.strokeChanged(rect);
      };
      const W = session.doc.width, H = session.doc.height;
      if (st.lastTile) {
        // interpolate along the shortest wrapped path
        let dx = tc[0] - st.lastTile[0], dy = tc[1] - st.lastTile[1];
        if (dx > W / 2) dx -= W;
        if (dx < -W / 2) dx += W;
        if (dy > H / 2) dy -= H;
        if (dy < -H / 2) dy += H;
        const len = Math.hypot(dx, dy);
        if (len > W / 3) {
          dab(tc[0], tc[1]); // jumped to another face or tile repeat
        } else {
          const step = Math.max(0.5, rad * 2 * t.spacing);
          const n = Math.floor(len / step);
          for (let k = 1; k <= n; k++) dab(st.lastTile[0] + (dx * k) / n, st.lastTile[1] + (dy * k) / n);
          if (n === 0) return;
        }
      } else dab(tc[0], tc[1]);
      st.lastTile = tc;
      return;
    }
    const radius = Math.max(1e-3, (t.size / 2) * s.unitsPerPixel(h.point) * pressure);
    const P = st.bake!.positions;
    const visible = st.visible ? (i: number) => st.visible!(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]) : undefined;
    const dab = (p: THREE.Vector3) => {
      const rect = paintDab3D(st.grid!, st.buffer, {
        center: [p.x, p.y, p.z],
        radius,
        hardness: t.hardness,
        flow: t.flow * t.opacity,
        color: [r, g, b],
        viewDir: s.viewDirAt(p),
        erase: st.erase,
        visible,
        allow: st.allow,
      });
      session.strokeChanged(rect);
    };
    if (st.last) {
      const d = st.last.distanceTo(h.point);
      const step = Math.max(radius * 2 * t.spacing, 1e-4);
      if (d < step) return;
      if (d < radius * 8) {
        const n = Math.floor(d / step);
        for (let k = 1; k <= n; k++) dab(st.last.clone().lerp(h.point, k / n));
      } else dab(h.point);
    } else dab(h.point);
    st.last = h.point.clone();
  };

  const endStroke = () => {
    if (!strokeRef.current) return;
    strokeRef.current = null;
    session?.endStroke();
    if (sceneRef.current && !useView.getState().firstPerson) sceneRef.current.controls.enabled = true;
  };

  const pickColor = (h: PickResult) => {
    if (!session) return;
    const i = texelOf(h);
    if (i < 0) return;
    const c = session.composite('color');
    useTools.getState().set({ primary: toHex(c[i * 4], c[i * 4 + 1], c[i * 4 + 2]) });
  };

  const placeDecal = (h: PickResult) => {
    const s = sceneRef.current;
    const t = useTools.getState();
    if (!s || !session || !binding) return;
    if (!t.decalImage) {
      toast('info', 'Choose a decal first', 'Open the Decals panel and pick or import an image.');
      return;
    }
    const W = session.doc.width, H = session.doc.height;
    if (session.doc.kind === 'camo') {
      const tc = tileCoords(h);
      if (!tc) return;
      const px = tileTexelsPerPixel(lastPointer.current, h);
      const scale = (t.decalSize * px) / t.decalImage.width;
      addDecalLayer(session, t.decalImage, t.decalName, tc[0], tc[1], scale, t.decalRotation, t.decalMirror);
      return;
    }
    const bake = bakeFor(binding, W, H);
    session.bake = bake;
    const upp = s.unitsPerPixel(h.point);
    const halfW = (t.decalSize / 2) * upp;
    const halfH = halfW * (t.decalImage.height / t.decalImage.width);
    const inv = new THREE.Matrix4().copy(s.root.matrixWorld).invert();
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(inv));
    const camQ = s.camera.quaternion.clone().premultiply(q);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ).normalize();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camQ).normalize();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ).normalize();
    const rot = (-t.decalRotation * Math.PI) / 180;
    right.applyAxisAngle(fwd, rot);
    up.applyAxisAngle(fwd, rot);
    const vis = s.depthTester();
    const P = bake.positions;
    const buf = projectDecal(bake, t.decalImage, {
      origin: [h.point.x, h.point.y, h.point.z],
      right: [right.x, right.y, right.z],
      up: [up.x, up.y, up.z],
      forward: [fwd.x, fwd.y, fwd.z],
      halfWidth: halfW,
      halfHeight: halfH,
      depth: Math.max(halfW, halfH) * 0.75,
    }, { mirrorX: t.decalMirror, allow: (i) => vis(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]) || bake.valid[i] === 2 });
    const id = session.addBuffer(buf);
    const layer: RasterLayer = { ...baseLayer(`Decal: ${t.decalName || 'image'}`, { role: 'decal' }), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: W, h: H } };
    session.insertLayers([layer], 'Project decal');
  };

  const lastPointer = useRef({ clientX: 0, clientY: 0 });
  const hoverRaf = useRef(0);

  const onPointerDownCapture = (e: React.PointerEvent) => {
    lastPointer.current = { clientX: e.clientX, clientY: e.clientY };
    downRef.current = { x: e.clientX, y: e.clientY };
    if (e.button !== 0 || !session || e.altKey) return;
    const s = sceneRef.current;
    if (!s) return;
    const t = useTools.getState().tool;
    if (!['brush', 'eraser', 'picker', 'decal', 'fill'].includes(t)) return;
    const h = s.pick(e.clientX, e.clientY);
    if (!isDocHit(h)) return;
    if (t === 'brush' || t === 'eraser') {
      if (startStroke(e, h)) e.stopPropagation();
    } else if (t === 'picker') {
      pickColor(h);
      e.stopPropagation();
    } else if (t === 'decal') {
      placeDecal(h);
      e.stopPropagation();
    } else if (t === 'fill') {
      fillComponent(h);
      e.stopPropagation();
    }
  };

  const fillComponent = (h: PickResult) => {
    if (!session || !binding) return;
    const target = session.paintTarget();
    if (!target) return toast('warn', 'Select an unlocked pixel layer to fill');
    const label = labelOf(h);
    const [r, g, b] = parseColor(useTools.getState().primary);
    session.beginStroke(target.layer.id, target.layer.pixels, `Fill ${label}`);
    const D = target.buffer.data;
    if (session.doc.kind === 'camo') {
      D.fill(0);
      for (let i = 0; i < D.length; i += 4) { D[i] = r; D[i + 1] = g; D[i + 2] = b; D[i + 3] = 255; }
      session.strokeChanged(session.full);
    } else {
      const bake = bakeFor(binding, session.doc.width, session.doc.height);
      session.bake = bake;
      const islands = new Set(binding.components.get(label) ?? []);
      const sel = session.selection;
      for (let i = 0; i < bake.valid.length; i++) {
        if (!bake.valid[i] || !islands.has(bake.island[i])) continue;
        const a = sel ? sel.mask[i] / 255 : 1;
        if (a <= 0) continue;
        const p = i * 4;
        D[p] = D[p] + (r - D[p]) * a; D[p + 1] = D[p + 1] + (g - D[p + 1]) * a; D[p + 2] = D[p + 2] + (b - D[p + 2]) * a; D[p + 3] = Math.max(D[p + 3], a * 255);
      }
      session.strokeChanged(session.full);
    }
    session.endStroke();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    lastPointer.current = { clientX: e.clientX, clientY: e.clientY };
    const s = sceneRef.current;
    if (!s) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    if (strokeRef.current) {
      const h = s.pick(e.clientX, e.clientY);
      continueStroke(e, isDocHit(h) ? h : null);
      setCursor({ x: e.clientX - rect.left, y: e.clientY - rect.top, r: toolSize / 2 });
      return;
    }
    if (e.buttons) return;
    const ev = { x: e.clientX, y: e.clientY };
    if (hoverRaf.current) return;
    hoverRaf.current = requestAnimationFrame(() => {
      hoverRaf.current = 0;
      const h = s.pick(ev.x, ev.y);
      const lbl = h ? labelOf(h) : null;
      setHoverLabel(lbl);
      if (useView.getState().hoverComponent !== lbl) useView.getState().set({ hoverComponent: lbl });
      const t = useTools.getState().tool;
      setCursor(h && (t === 'brush' || t === 'eraser') && isDocHit(h) ? { x: ev.x - rect.left, y: ev.y - rect.top, r: toolSize / 2 } : null);
    });
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (strokeRef.current) {
      endStroke();
      return;
    }
    const d = downRef.current;
    downRef.current = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4 || e.button !== 0) return;
    const s = sceneRef.current;
    const t = useTools.getState().tool;
    if (!s || (t !== 'component' && t !== 'move' && t !== 'select-rect' && t !== 'wand')) return;
    const h = s.pick(e.clientX, e.clientY);
    const v = useView.getState();
    if (!h) {
      v.set({ selectedComponent: null, highlightIslands: [] });
      return;
    }
    const lbl = labelOf(h);
    v.set({ selectedComponent: v.selectedComponent === lbl && !e.shiftKey ? null : lbl });
  };

  const onLeave = () => {
    setCursor(null);
    setHoverLabel(null);
    if (useView.getState().hoverComponent) useView.getState().set({ hoverComponent: null });
  };

  const slots = weapon?.camoSlots ?? [];
  const partsItems: MenuItem[] = binding
    ? binding.model.primitives.map((p, i) => ({
        label: `${binding.primLabels[i]} · ${p.materialName}`,
        checked: !view.hiddenPrims.includes(i),
        onClick: () => view.set({ hiddenPrims: view.hiddenPrims.includes(i) ? view.hiddenPrims.filter((x) => x !== i) : [...view.hiddenPrims, i] }),
      }))
    : [];
  if (partsItems.length) partsItems.push({ separator: true }, { label: 'Show all parts', onClick: () => view.set({ hiddenPrims: [] }) });

  const attWeapon = binding && !binding.generic ? binding.weapon : null;
  const choices = attWeapon ? attachmentChoices(attWeapon) : [];
  const attItems: MenuItem[] = attWeapon && choices.length
    ? [
        { label: 'Base weapon (no attachments)', checked: !view.attachments.length, onClick: () => view.set({ attachments: [] }) },
        { separator: true },
        ...choices.map((a) => {
          const on = view.attachments.includes(a);
          return {
            label: attachmentLabel(a),
            checked: on,
            onClick: () =>
              view.set({
                attachments: on ? view.attachments.filter((x) => x !== a) : canCombine(attWeapon, view.attachments, a) ? [...view.attachments, a] : [a],
              }),
          };
        }),
      ]
    : [];

  const slotItems: MenuItem[] = [
    { label: session?.doc.kind === 'camo' ? 'Slot from document' : 'No camo', checked: !view.previewSlot, onClick: () => view.set({ previewSlot: null }) },
    ...slots.map((s) => ({ label: `${s.name} (${s.id})`, checked: view.previewSlot === s.id, onClick: () => view.set({ previewSlot: s.id }) })),
  ];

  return (
    <div className="relative h-full w-full overflow-hidden bg-bg" data-testid="viewport-3d">
      <div
        ref={wrapRef}
        className={cx('absolute inset-0', (tool === 'brush' || tool === 'eraser') && cursor ? 'cursor-none' : tool === 'picker' ? 'cursor-crosshair' : '')}
        onPointerDownCapture={onPointerDownCapture}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={endStroke}
        onPointerLeave={onLeave}
        onDoubleClick={(e) => {
          const s = sceneRef.current;
          const h = s?.pick(e.clientX, e.clientY);
          if (h) useView.getState().set({ selectedComponent: labelOf(h) });
        }}
      >
        <canvas ref={canvasRef} className="block h-full w-full" />
        {cursor && (
          <div className="pointer-events-none absolute rounded-full border border-white/80 mix-blend-difference" style={{ left: cursor.x - cursor.r, top: cursor.y - cursor.r, width: cursor.r * 2, height: cursor.r * 2 }} />
        )}
      </div>

      {/* toolbar */}
      <div className="absolute left-2 top-2 flex flex-wrap items-center gap-1 rounded-md border border-line bg-panel/90 p-1 shadow-lg backdrop-blur" data-testid="viewport-toolbar">
        {MODES.map((m) => (
          <button key={m.id} title={m.title} onClick={() => view.set({ renderMode: m.id })} className={cx('rounded px-2 py-1 text-[11px] font-medium', view.renderMode === m.id ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')}>
            {m.label}
          </button>
        ))}
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton icon="split" title="Compare original vs edited (drag the divider)" active={view.compare} onClick={() => view.set({ compare: !view.compare })} />
        <IconButton icon="person" title="First-person framing (static — weapon animations are not available)" active={view.firstPerson} onClick={() => view.set({ firstPerson: !view.firstPerson })} />
        <IconButton icon="rotate" title="Turntable" active={view.autoRotate} onClick={() => view.set({ autoRotate: !view.autoRotate })} />
        <IconButton icon="target" title="Reset camera" onClick={() => { view.set({ firstPerson: false }); sceneRef.current?.frame3d(); }} />
        {slots.length > 0 && <DropdownMenu label={<span className="flex items-center gap-1 text-[11px]"><Icon name="palette" size={14} />{view.previewSlot ?? (session?.doc.kind === 'camo' ? session.doc.target.camoSlot ?? 'Camo' : 'Camo')}</span>} items={slotItems} testId="preview-slot" />}
        {attItems.length > 0 && (
          <DropdownMenu
            label={<span className="flex items-center gap-1 text-[11px]" title="Attachments shown on the model (from the game's weapon files)"><Icon name="layers" size={14} />{view.attachments.length ? view.attachments.map(attachmentLabel).join(' + ') : 'No attachments'}</span>}
            items={attItems}
            testId="attachments"
          />
        )}
        {partsItems.length > 0 && <DropdownMenu label={<span className="flex items-center gap-1 text-[11px]"><Icon name="component" size={14} />Parts</span>} items={partsItems} />}
        <div className="ml-1 w-28" title="Exposure">
          <Slider label="" value={view.exposure} min={0.3} max={2.5} step={0.05} onChange={(v) => view.set({ exposure: v })} />
        </div>
      </div>

      {view.compare && (
        <>
          <div className="absolute top-0 bottom-0 w-px cursor-ew-resize bg-accent" style={{ left: `${view.compareSplit * 100}%` }}
            onPointerDown={(e) => {
              const wrap = wrapRef.current!;
              (e.target as Element).setPointerCapture(e.pointerId);
              const move = (ev: PointerEvent) => {
                const r = wrap.getBoundingClientRect();
                useView.getState().set({ compareSplit: Math.max(0.02, Math.min(0.98, (ev.clientX - r.left) / r.width)) });
              };
              const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}>
            <div className="absolute top-1/2 -left-2 h-8 w-4 -translate-y-1/2 rounded bg-accent" />
          </div>
          <div className="pointer-events-none absolute bottom-10 left-3 rounded bg-black/60 px-2 py-0.5 text-[11px] text-fg">Original (game)</div>
          <div className="pointer-events-none absolute bottom-10 right-3 rounded bg-black/60 px-2 py-0.5 text-[11px] text-accent">Edited</div>
        </>
      )}

      {/* status */}
      <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex items-end justify-between gap-2 text-[11px]">
        <div className="flex flex-col gap-1">
          {binding && (binding.generic
            ? <span className="rounded bg-black/55 px-2 py-0.5 text-warn" data-testid="viewport-model-label">{binding.label} · its shapes and UVs differ from any game weapon</span>
            : <span className="rounded bg-black/55 px-2 py-0.5 text-mute" data-testid="viewport-model-label">{binding.label}</span>)}
          {view.firstPerson && <span className="rounded bg-black/55 px-2 py-0.5 text-warn">Static first-person framing · weapon animations are not available</span>}
          {error && <span className="rounded bg-black/55 px-2 py-0.5 text-err">{error}</span>}
        </div>
        <div className="flex flex-col items-end gap-1">
          {hoverLabel && <span className="rounded bg-black/55 px-2 py-0.5 text-fg">{hoverLabel}{view.selectedComponent === hoverLabel ? ' (selected)' : ''}</span>}
          {loading && <span className="rounded bg-black/55 px-2 py-0.5 text-accent">{loading}</span>}
        </div>
      </div>
    </div>
  );
}

const grids = new WeakMap<SurfaceBake, TexelGrid>();
function gridFor(bake: SurfaceBake, cell: number): TexelGrid {
  let g = grids.get(bake);
  if (!g) grids.set(bake, (g = new TexelGrid(bake, cell)));
  return g;
}

/** Add a 2D decal layer (editable: position/scale/rotation/tint stay live). */
export function addDecalLayer(session: DocSession, image: { width: number; height: number; data: Uint8ClampedArray }, name: string, cx0: number, cy0: number, scale: number, rotation: number, mirror: boolean): void {
  const W = session.doc.width, H = session.doc.height;
  const src = session.addBuffer({ width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) });
  const spec = {
    source: src,
    sourceSize: [image.width, image.height] as [number, number],
    x: cx0,
    y: cy0,
    scale,
    rotation,
    mirrorX: mirror,
    mirrorY: false,
    repeat: { enabled: false, spacingX: 1.2, spacingY: 1.2 },
    tintAmount: 0,
  };
  const r = renderDecal(spec, session.store.get(src)!, W, H);
  const pix = session.addBuffer(r.buffer);
  const layer: DecalLayer = { ...baseLayer(`Decal: ${name || 'image'}`, { role: 'decal' }), type: 'decal', decal: spec, pixels: pix, bounds: r.bounds };
  session.insertLayers([layer], 'Add decal');
}
