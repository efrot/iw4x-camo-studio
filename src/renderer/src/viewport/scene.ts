/**
 * Three.js preview scene: model meshes with the IW4 material, cameras (orbit / first person),
 * on-demand rendering, picking, comparison split, depth readback for 3D painting occlusion and
 * offscreen renders for showcase output.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelData } from '@shared/formats/glb';
import { triangleIslands } from '@shared/mesh/surface';
import type { PixelBuffer } from '@shared/document/composite';
import { applyRig, createEnvironment, createIw4Material, RIGS, FLAT, type Iw4Uniforms } from './iw4material';
import type { RenderMode } from '../state/app';

export interface MeshInfo {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial & { uniforms: Iw4Uniforms }>;
  prim: number;
  materialName: string;
  dominantJoint: string | null;
  vertexJoint: Int16Array | null;
  /** the model's full triangle list; the geometry may draw a subset (hidden attachment bones) */
  origIndex: Uint32Array;
  /** drawn face → original face, when bones are hidden (null = all faces drawn) */
  faceMap: Int32Array | null;
  /** bounds of the drawn faces (null = whole geometry) */
  drawnBox: THREE.Box3 | null;
  /** hidden through the Parts menu */
  primHidden: boolean;
  triIsland: Int32Array;
  islandBase: number;
  /** textures as in the game (for comparison) and as edited */
  original: { color: THREE.Texture; detail: THREE.Texture; hasDetail: number; detailScale: THREE.Vector2 };
  edited: { color: THREE.Texture; detail: THREE.Texture; hasDetail: number; detailScale: THREE.Vector2 };
}

export interface PickResult {
  info: MeshInfo;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  island: number;
  joint: string | null;
  faceIndex: number;
  uv: THREE.Vector2 | null;
}

export class PreviewScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
  readonly controls: OrbitControls;
  readonly root = new THREE.Group();
  meshes: MeshInfo[] = [];
  model: ModelData | null = null;
  jointNames: string[] = [];
  private envs: { authentic: THREE.Texture; studio: THREE.Texture };
  private needsRender = true;
  private disposed = false;
  /** framing asked for while the canvas had no size yet; done on the first real resize */
  private pendingFrame = false;
  mode: RenderMode = 'authentic';
  compare = false;
  compareSplit = 0.5;
  firstPerson = false;
  autoRotate = false;
  exposure = 1;
  private wire: THREE.LineSegments | null = null;
  private grid: THREE.GridHelper;
  onFrame: (() => void) | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setClearColor(0x1a1c20, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.add(this.root);
    this.grid = new THREE.GridHelper(200, 40, 0x34373d, 0x26282d);
    this.scene.add(this.grid);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.addEventListener('change', () => this.invalidate());
    this.envs = { authentic: createEnvironment(this.renderer, false), studio: createEnvironment(this.renderer, true) };
    this.camera.position.set(40, 15, 60);
    this.renderer.setAnimationLoop(() => this.frame());
  }

  invalidate(): void {
    this.needsRender = true;
  }

  resize(w: number, h: number): void {
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    if (this.pendingFrame && w > 0 && h > 0) {
      this.pendingFrame = false;
      this.frame3d();
    }
    this.invalidate();
  }

  /** A canvas without size (not laid out yet) gives no usable aspect ratio to frame the camera with. */
  private get sized(): boolean {
    return this.camera.aspect > 0.01 && Number.isFinite(this.camera.aspect);
  }

  private frame(): void {
    if (this.disposed) return;
    const moving = this.controls.update();
    if (this.autoRotate && !this.firstPerson) {
      this.root.rotation.y += 0.006;
      this.needsRender = true;
    }
    if (!this.needsRender && !moving) return;
    this.needsRender = false;
    this.render();
    this.onFrame?.();
  }

  render(target: THREE.WebGLRenderTarget | null = null): void {
    const r = this.renderer;
    const env = this.mode === 'studio' ? this.envs.studio : this.envs.authentic;
    const modeId = { authentic: 0, studio: 1, albedo: 2, mask: 3, uv: 4, normals: 5, wire: 0 }[this.mode];
    for (const m of this.meshes) {
      const u = m.mesh.material.uniforms;
      u.mode.value = modeId;
      u.envMap.value = env;
      u.exposure.value = this.exposure;
      applyRig(u, this.mode === 'studio' ? RIGS.studio : RIGS.authentic);
    }
    this.scene.background = null;
    r.setRenderTarget(target);
    const size = new THREE.Vector2();
    if (target) size.set(target.width, target.height);
    else r.getDrawingBufferSize(size).divideScalar(r.getPixelRatio());
    if (this.wire) this.wire.visible = this.mode === 'wire';
    this.grid.visible = !this.firstPerson;
    if (this.compare && !target) {
      const splitX = Math.round(size.x * this.compareSplit);
      r.setScissorTest(true);
      this.useTextures('original');
      r.setScissor(0, 0, splitX, size.y);
      r.setViewport(0, 0, size.x, size.y);
      r.render(this.scene, this.camera);
      this.useTextures('edited');
      r.setScissor(splitX, 0, size.x - splitX, size.y);
      r.render(this.scene, this.camera);
      r.setScissorTest(false);
    } else {
      this.useTextures('edited');
      r.render(this.scene, this.camera);
    }
    r.setRenderTarget(null);
  }

  private useTextures(which: 'original' | 'edited'): void {
    for (const m of this.meshes) {
      const t = m[which];
      const u = m.mesh.material.uniforms;
      u.colorMap.value = t.color;
      u.detailMap.value = t.detail;
      u.hasDetail.value = t.hasDetail;
      u.detailScale.value = t.detailScale;
    }
  }

  setModel(model: ModelData): void {
    this.clearModel();
    this.model = model;
    this.jointNames = model.jointNames;
    let islandBase = 0;
    model.primitives.forEach((p, pi) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
      if (p.normals) g.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3));
      else g.computeVertexNormals();
      if (p.uvs) g.setAttribute('uv', new THREE.BufferAttribute(p.uvs, 2));
      else g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((p.positions.length / 3) * 2), 2));
      if (p.colors) g.setAttribute('color', new THREE.BufferAttribute(p.colors, p.colors.length / (p.positions.length / 3)));
      g.setIndex(new THREE.BufferAttribute(p.indices, 1));
      g.setAttribute('hl', new THREE.BufferAttribute(new Float32Array(p.positions.length / 3), 1));
      try {
        g.computeTangents();
      } catch {
        g.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array((p.positions.length / 3) * 4), 4));
      }
      g.computeBoundingSphere();
      g.computeBoundingBox();
      const mat = createIw4Material();
      mat.uniforms.hasColor.value = p.colors ? 1 : 0;
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = p.materialName;
      this.root.add(mesh);
      const isl = p.uvs ? triangleIslands({ positions: p.positions, normals: p.normals, uvs: p.uvs, indices: p.indices }) : { tri: new Int32Array(p.indices.length / 3), count: 1 };
      const blank = { color: FLAT.grey as THREE.Texture, detail: FLAT.grey as THREE.Texture, hasDetail: 0, detailScale: new THREE.Vector2(1, 1) };
      this.meshes.push({ mesh, prim: pi, materialName: p.materialName, dominantJoint: p.dominantJoint, vertexJoint: p.vertexJoint, origIndex: p.indices, faceMap: null, drawnBox: null, primHidden: false, triIsland: isl.tri, islandBase, original: { ...blank }, edited: { ...blank } });
      islandBase += isl.count;
    });
    this.wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.35 }));
    this.wire.visible = false;
    this.root.add(this.wire);
    this.rebuildWire();
    this.grid.position.y = model.boundsMin[1] - 0.5;
    this.frame3d();
    this.invalidate();
  }

  clearModel(): void {
    for (const m of this.meshes) {
      m.mesh.geometry.dispose();
      m.mesh.material.dispose();
      this.root.remove(m.mesh);
    }
    if (this.wire) {
      this.wire.geometry.dispose();
      this.root.remove(this.wire);
      this.wire = null;
    }
    this.meshes = [];
    this.model = null;
  }

  /** Wireframe edges of the drawn triangles of visible meshes. */
  private rebuildWire(): void {
    if (!this.wire) return;
    const out: number[] = [];
    for (const m of this.meshes) {
      if (!m.mesh.visible) continue;
      const I = m.mesh.geometry.index!.array, P = m.mesh.geometry.getAttribute('position').array as Float32Array;
      for (let t = 0; t < I.length; t += 3)
        for (const [a, b] of [[I[t], I[t + 1]], [I[t + 1], I[t + 2]], [I[t + 2], I[t]]]) out.push(P[a * 3], P[a * 3 + 1], P[a * 3 + 2], P[b * 3], P[b * 3 + 1], P[b * 3 + 2]);
    }
    this.wire.geometry.dispose();
    this.wire.geometry = new THREE.BufferGeometry();
    this.wire.geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  }

  private visibleBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    for (const m of this.meshes) {
      if (!m.mesh.visible) continue;
      if (m.drawnBox) box.union(m.drawnBox.clone().applyMatrix4(m.mesh.matrixWorld));
      else box.expandByObject(m.mesh);
    }
    if (box.isEmpty() && this.model) box.set(new THREE.Vector3(...this.model.boundsMin), new THREE.Vector3(...this.model.boundsMax));
    return box;
  }

  /**
   * Camera distance (from the box centre, looking back along dir) at which every corner of the
   * box is inside both fields of view. 'sphere' fits the bounding sphere instead, which stays
   * valid while the model turns (turntables).
   */
  private fitDistance(box: THREE.Box3, dir: THREE.Vector3, aspect: number, fit: 'box' | 'sphere'): number {
    const tv = Math.tan((this.camera.fov * Math.PI) / 360), th = tv * aspect;
    const c = box.getCenter(new THREE.Vector3());
    if (fit === 'sphere') {
      const r = box.getSize(new THREE.Vector3()).length() / 2;
      return r / Math.sin(Math.min(Math.atan(tv), Math.atan(th)));
    }
    const fwd = dir.clone().normalize().negate();
    const worldUp = Math.abs(fwd.y) > 0.98 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(fwd, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd);
    let d = 0;
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(c);
      const z = p.dot(fwd);
      d = Math.max(d, Math.abs(p.dot(right)) / th - z, Math.abs(p.dot(up)) / tv - z);
    }
    return d;
  }

  private placeCamera(box: THREE.Box3, dir: THREE.Vector3, d: number): void {
    const c = box.getCenter(new THREE.Vector3());
    if (!Number.isFinite(d) || d <= 0 || ![c.x, c.y, c.z].every(Number.isFinite)) {
      // never leave the camera at an infinite or undefined position (that shows an empty view)
      this.pendingFrame = true;
      return;
    }
    const s = box.getSize(new THREE.Vector3()).length();
    this.camera.near = Math.max(0.05, s / 500);
    this.camera.far = s * 50;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.camera.position.copy(c).add(dir.clone().normalize().multiplyScalar(d));
    this.controls.enabled = true;
    this.controls.update();
    this.invalidate();
  }

  /** Frame the camera on the visible model. */
  frame3d(): void {
    if (!this.model) return;
    if (!this.sized) {
      this.pendingFrame = true;
      return;
    }
    if (this.firstPerson) {
      this.setFirstPerson(true);
      return;
    }
    this.camera.fov = 40;
    const box = this.visibleBox();
    const dir = new THREE.Vector3(0.15, 0.22, 0.95);
    this.placeCamera(box, dir, this.fitDistance(box, dir, this.camera.aspect, 'box') * 1.12);
  }

  /**
   * Orbit the camera to a fixed angle around the visible model (degrees; azimuth 0 = the side
   * frame3d shows, elevation positive = from above). distance 1 = the model just fills the frame.
   */
  setOrbit(azimuth: number, elevation: number, distance = 1, aspect = this.camera.aspect, fit: 'box' | 'sphere' = 'box'): void {
    if (!this.model) return;
    if (this.firstPerson) this.setFirstPerson(false);
    this.camera.fov = 40;
    const az = (azimuth * Math.PI) / 180, el = (elevation * Math.PI) / 180;
    const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const box = this.visibleBox();
    this.placeCamera(box, dir, this.fitDistance(box, dir, aspect, fit) * distance);
  }

  /** Saves the camera and model rotation; the returned function restores them. */
  snapshotView(): () => void {
    const pos = this.camera.position.clone(), tgt = this.controls.target.clone(), rot = this.root.rotation.y, fov = this.camera.fov, fp = this.firstPerson;
    return () => {
      this.root.rotation.y = rot;
      if (fp) {
        this.setFirstPerson(true);
        return;
      }
      this.firstPerson = false;
      this.controls.enabled = true;
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);
      this.controls.update();
      this.invalidate();
    };
  }

  /** Static first-person view: camera at the view model origin looking down +X (IW4 view space). */
  setFirstPerson(on: boolean): void {
    this.firstPerson = on;
    if (on) {
      this.root.rotation.set(0, 0, 0);
      this.camera.fov = 65;
      this.camera.near = 0.5;
      this.camera.far = 2000;
      this.camera.position.set(0, 0, 0);
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(100, 0, 0);
      this.camera.updateProjectionMatrix();
      this.controls.enabled = false;
      this.invalidate();
    } else {
      this.controls.enabled = true;
      this.frame3d();
    }
  }

  setVisibility(hiddenJoint: (joint: string | null, info: MeshInfo) => boolean): void {
    for (const m of this.meshes) {
      m.primHidden = hiddenJoint(m.dominantJoint, m);
      m.mesh.visible = !m.primHidden && m.mesh.geometry.index!.count > 0;
    }
    this.rebuildWire();
    this.invalidate();
  }

  /**
   * Hides the triangles skinned to the given joints (by index), as the game does for a weapon's
   * hideTags: the base weapon hides every attachment, an attachment variant shows its own.
   * Picking keeps reporting original face indices through faceMap.
   */
  setHiddenJoints(hidden: ReadonlySet<number>): void {
    for (const m of this.meshes) {
      const I = m.origIndex, VJ = m.vertexJoint;
      let keep: number[] | null = null;
      if (VJ && hidden.size) {
        keep = [];
        for (let t = 0; t < I.length / 3; t++)
          if (!hidden.has(VJ[I[t * 3]]) && !hidden.has(VJ[I[t * 3 + 1]]) && !hidden.has(VJ[I[t * 3 + 2]])) keep.push(t);
        if (keep.length === I.length / 3) keep = null;
      }
      const g = m.mesh.geometry;
      if (!keep) {
        if (m.faceMap) g.setIndex(new THREE.BufferAttribute(I, 1));
        m.faceMap = null;
        m.drawnBox = null;
      } else {
        const idx = new Uint32Array(keep.length * 3);
        const P = g.getAttribute('position').array as Float32Array;
        const box = new THREE.Box3();
        const v = new THREE.Vector3();
        keep.forEach((t, k) => {
          for (let c = 0; c < 3; c++) {
            const vi = I[t * 3 + c];
            idx[k * 3 + c] = vi;
            box.expandByPoint(v.set(P[vi * 3], P[vi * 3 + 1], P[vi * 3 + 2]));
          }
        });
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        m.faceMap = Int32Array.from(keep);
        m.drawnBox = keep.length ? box : null;
      }
      m.mesh.visible = !m.primHidden && g.index!.count > 0;
    }
    this.rebuildWire();
    this.invalidate();
  }

  setHighlight(pred: (m: MeshInfo) => number): void {
    for (const m of this.meshes) m.mesh.material.uniforms.highlight.value.w = pred(m);
    this.invalidate();
  }

  /** Per-island highlight (0 none … 1 full) via a vertex attribute; fn gets the mesh and its local island id. */
  setIslandHighlight(fn: (m: MeshInfo, localIsland: number) => number): void {
    for (const m of this.meshes) {
      const attr = m.mesh.geometry.getAttribute('hl') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      arr.fill(0);
      const I = m.origIndex;
      let any = false;
      for (let t = 0; t < m.triIsland.length; t++) {
        const v = fn(m, m.triIsland[t]);
        if (v <= 0) continue;
        any = true;
        for (let k = 0; k < 3; k++) arr[I[t * 3 + k]] = Math.max(arr[I[t * 3 + k]], v);
      }
      if (any || attr.version > 0) attr.needsUpdate = true;
    }
    this.invalidate();
  }

  pick(clientX: number, clientY: number): PickResult | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects(this.meshes.filter((m) => m.mesh.visible).map((m) => m.mesh), false);
    const h = hits[0];
    if (!h || h.faceIndex == null) return null;
    const info = this.meshes.find((m) => m.mesh === h.object)!;
    const inv = new THREE.Matrix4().copy(info.mesh.matrixWorld).invert();
    const point = h.point.clone().applyMatrix4(inv);
    const normal = (h.face?.normal ?? new THREE.Vector3(0, 1, 0)).clone();
    const face = info.faceMap ? info.faceMap[h.faceIndex] : h.faceIndex;
    const vi = info.origIndex[face * 3];
    const jIdx = info.vertexJoint ? info.vertexJoint[vi] : -1;
    return { info, point, normal, island: info.islandBase + info.triIsland[face], joint: jIdx >= 0 ? this.jointNames[jIdx] ?? null : info.dominantJoint, faceIndex: face, uv: h.uv ? h.uv.clone() : null };
  }

  /** Model-space units per screen pixel at a model-space point. */
  unitsPerPixel(p: THREE.Vector3): number {
    const wp = p.clone().applyMatrix4(this.root.matrixWorld);
    const d = wp.distanceTo(this.camera.position);
    const h = this.canvas.clientHeight || 1;
    return (2 * d * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
  }

  /** Direction from a model-space point toward the camera, in model space. */
  viewDirAt(p: THREE.Vector3): [number, number, number] {
    const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const camLocal = this.camera.position.clone().applyMatrix4(inv);
    const v = camLocal.sub(p).normalize();
    return [v.x, v.y, v.z];
  }

  /** Renders depth for occlusion tests; returns a tester for model-space points. */
  depthTester(): (x: number, y: number, z: number) => boolean {
    const w = Math.max(1, Math.floor(this.canvas.clientWidth / 2)), h = Math.max(1, Math.floor(this.canvas.clientHeight / 2));
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType });
    const depthMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      vertexShader: 'varying float vD; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vD; void main(){ gl_FragColor = vec4(vD, 0.0, 0.0, 1.0); }',
    });
    const prevGrid = this.grid.visible;
    this.grid.visible = false;
    const wireVis = this.wire?.visible ?? false;
    if (this.wire) this.wire.visible = false;
    this.scene.overrideMaterial = depthMat;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.setRenderTarget(rt);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const buf = new Float32Array(w * h * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    this.renderer.setRenderTarget(null);
    this.scene.overrideMaterial = null;
    this.renderer.setClearColor(0x1a1c20, 1);
    this.grid.visible = prevGrid;
    if (this.wire) this.wire.visible = wireVis;
    rt.dispose();
    depthMat.dispose();
    const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.root.matrixWorld);
    const view = new THREE.Matrix4().multiplyMatrices(this.camera.matrixWorldInverse, this.root.matrixWorld);
    const v = new THREE.Vector4();
    return (x, y, z) => {
      v.set(x, y, z, 1).applyMatrix4(m);
      if (v.w <= 0) return false;
      const sx = Math.floor(((v.x / v.w) * 0.5 + 0.5) * w), sy = Math.floor(((v.y / v.w) * 0.5 + 0.5) * h);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
      const d = buf[(sy * w + sx) * 4];
      v.set(x, y, z, 1).applyMatrix4(view);
      const myD = -v.z;
      return d <= 0 || myD <= d * 1.01 + 0.3;
    };
  }

  /** Offscreen render at any size (for showcase images, GIFs, videos). */
  renderImage(width: number, height: number, transparent = false): PixelBuffer {
    const rt = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
    const aspect = this.camera.aspect;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const prevGrid = this.grid.visible;
    this.grid.visible = false;
    // the target is linear (no output conversion), so give the clear colour as linear values
    // that store the same bytes as the on-screen background
    if (transparent) this.renderer.setClearColor(0x000000, 0);
    else this.renderer.setClearColor(new THREE.Color().setRGB(0x1a / 255, 0x1c / 255, 0x20 / 255, THREE.LinearSRGBColorSpace), 1);
    this.render(rt);
    const data = new Uint8Array(width * height * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, width, height, data);
    this.renderer.setClearColor(0x1a1c20, 1);
    this.grid.visible = prevGrid;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    rt.dispose();
    // flip rows (GL origin is bottom-left)
    const out = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) out.set(data.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    if (!transparent) for (let i = 3; i < out.length; i += 4) out[i] = 255;
    this.invalidate();
    return { width, height, data: out };
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.clearModel();
    this.controls.dispose();
    this.envs.authentic.dispose();
    this.envs.studio.dispose();
    this.renderer.dispose();
  }
}

/** Data texture wrapper for RGBA bytes (no colour conversion; the shader handles gamma). */
export function makeTexture(data: Uint8ClampedArray | Uint8Array, w: number, h: number, repeat = true): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}
