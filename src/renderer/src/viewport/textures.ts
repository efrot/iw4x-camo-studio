/** GPU textures for game images and live document previews. */
import * as THREE from 'three';
import { loadGameImage } from '../engine/images';
import type { DocSession } from '../engine/session';
import { makeTexture } from './scene';

const gameTex = new Map<string, Promise<THREE.Texture | null>>();

export function gameTexture(name: string | null | undefined, mod?: string): Promise<THREE.Texture | null> {
  if (!name || name.startsWith('$')) return Promise.resolve(null);
  const key = `${name}|${mod ?? ''}`;
  let p = gameTex.get(key);
  if (!p) {
    p = loadGameImage(name).then((img) => (img ? makeTexture(img.buffer.data, img.buffer.width, img.buffer.height) : null));
    gameTex.set(key, p);
  }
  return p;
}

export function clearGameTextures(): void {
  for (const p of gameTex.values()) void p.then((t) => t?.dispose());
  gameTex.clear();
}

interface DocTextures {
  color: THREE.DataTexture;
  spec: THREE.DataTexture | null;
}

const docTex = new WeakMap<DocSession, DocTextures>();

/** Live textures fed by the session's preview buffers (re-created if the document is resized). */
export function documentTextures(s: DocSession): DocTextures {
  let t = docTex.get(s);
  const W = s.doc.width, H = s.doc.height;
  if (!t || t.color.image.width !== W || t.color.image.height !== H || t.color.image.data !== s.previewColor) {
    t?.color.dispose();
    t?.spec?.dispose();
    t = { color: makeTexture(s.previewColor, W, H), spec: null };
    docTex.set(s, t);
  }
  if (s.previewSpec && (!t.spec || t.spec.image.data !== s.previewSpec)) {
    t.spec?.dispose();
    t.spec = makeTexture(s.previewSpec, W, H);
  }
  return t;
}

export function refreshDocumentTextures(s: DocSession): void {
  const t = docTex.get(s);
  if (!t) return;
  t.color.needsUpdate = true;
  if (t.spec) t.spec.needsUpdate = true;
}
