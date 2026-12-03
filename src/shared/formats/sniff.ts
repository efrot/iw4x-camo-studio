/**
 * Content-based file type detection. Extensions are only used as a tie-breaker
 * for formats without a reliable signature (TGA, OBJ).
 */
import { isDds } from './dds';
import { isIwi } from './iwi';
import { isPng } from './png';
import { looksLikeTga } from './tga';

export type SniffedKind =
  | 'png' | 'jpeg' | 'webp' | 'bmp' | 'gif' | 'tiff' | 'svg' | 'tga' | 'dds' | 'iwi'
  | 'psd' | 'psb' | 'zip' | 'glb' | 'gltf' | 'obj' | 'fbx' | 'xmodel_export' | 'xmodel_bin'
  | 'json' | 'unknown';

export type SniffCategory = 'image' | 'layered' | 'archive' | 'model' | 'data' | 'unknown';

export interface SniffResult {
  kind: SniffedKind;
  category: SniffCategory;
  label: string;
  /** set when the extension disagrees with the content */
  extensionMismatch?: string;
}

const LABELS: Record<SniffedKind, [SniffCategory, string]> = {
  png: ['image', 'PNG image'],
  jpeg: ['image', 'JPEG image'],
  webp: ['image', 'WebP image'],
  bmp: ['image', 'BMP image'],
  gif: ['image', 'GIF image'],
  tiff: ['image', 'TIFF image'],
  svg: ['image', 'SVG vector graphic'],
  tga: ['image', 'TGA image'],
  dds: ['image', 'DDS texture'],
  iwi: ['image', 'IWI texture (Infinity Ward)'],
  psd: ['layered', 'Photoshop document (PSD)'],
  psb: ['layered', 'Photoshop large document (PSB)'],
  zip: ['archive', 'ZIP-based archive'],
  glb: ['model', 'glTF binary model (GLB)'],
  gltf: ['model', 'glTF model (JSON)'],
  obj: ['model', 'Wavefront OBJ model'],
  fbx: ['model', 'Autodesk FBX model'],
  xmodel_export: ['model', 'XMODEL_EXPORT model'],
  xmodel_bin: ['model', 'XMODEL_BIN model'],
  json: ['data', 'JSON document'],
  unknown: ['unknown', 'Unknown format'],
};

const EXT_KIND: Record<string, SniffedKind> = {
  png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', bmp: 'bmp', gif: 'gif', tif: 'tiff', tiff: 'tiff',
  svg: 'svg', tga: 'tga', dds: 'dds', iwi: 'iwi', psd: 'psd', psb: 'psb', zip: 'zip', iwd: 'zip', ora: 'zip',
  iw4camo: 'zip', iw4camopack: 'zip', glb: 'glb', gltf: 'gltf', obj: 'obj', fbx: 'fbx',
  xmodel_export: 'xmodel_export', xmodel_bin: 'xmodel_bin', json: 'json',
};

function startsWith(bytes: Uint8Array, sig: number[] | string, offset = 0): boolean {
  const arr = typeof sig === 'string' ? Array.from(sig, (c) => c.charCodeAt(0)) : sig;
  if (bytes.length < offset + arr.length) return false;
  for (let i = 0; i < arr.length; i++) if (bytes[offset + i] !== arr[i]) return false;
  return true;
}

function asciiHead(bytes: Uint8Array, n = 2048): string {
  let s = '';
  const len = Math.min(n, bytes.length);
  for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

export function extensionOf(name: string): string {
  const m = /\.([^.\\/]+)$/.exec(name.toLowerCase());
  return m ? m[1] : '';
}

export function sniff(bytes: Uint8Array, fileName = ''): SniffResult {
  const ext = extensionOf(fileName);
  let kind: SniffedKind = 'unknown';
  if (isPng(bytes)) kind = 'png';
  else if (startsWith(bytes, [0xff, 0xd8, 0xff])) kind = 'jpeg';
  else if (startsWith(bytes, 'RIFF') && startsWith(bytes, 'WEBP', 8)) kind = 'webp';
  else if (startsWith(bytes, 'GIF87a') || startsWith(bytes, 'GIF89a')) kind = 'gif';
  else if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) kind = 'tiff';
  else if (startsWith(bytes, '8BPS')) kind = bytes[5] === 2 ? 'psb' : 'psd';
  else if (isDds(bytes)) kind = 'dds';
  else if (isIwi(bytes)) kind = 'iwi';
  else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) kind = 'zip';
  else if (startsWith(bytes, 'glTF')) kind = 'glb';
  else if (startsWith(bytes, 'Kaydara FBX Binary')) kind = 'fbx';
  else if (startsWith(bytes, '*LZ4')) kind = 'xmodel_bin';
  else if (startsWith(bytes, 'BM') && bytes.length > 26) kind = 'bmp';
  else {
    const head = asciiHead(bytes).replace(/^﻿/, '');
    const trimmed = head.trimStart();
    if (/^<\?xml[\s\S]*<svg|^<svg/i.test(trimmed) || (/<svg[\s>]/i.test(head) && ext === 'svg')) kind = 'svg';
    else if (trimmed.startsWith('{')) kind = /"asset"\s*:/.test(head) ? 'gltf' : 'json';
    else if (/^\s*(\/\/[^\n]*\n\s*)*MODEL\b/m.test(head) && /VERSION\s+\d+/.test(head)) kind = 'xmodel_export';
    else if (/^(v|vn|vt|f|o|g|mtllib|usemtl|#)\s/m.test(head) && (ext === 'obj' || /^v\s+-?[\d.]/m.test(head))) kind = 'obj';
    else if (/; FBX \d/.test(head)) kind = 'fbx';
    else if (looksLikeTga(bytes) && (ext === 'tga' || ext === '')) kind = 'tga';
  }
  const [category, label] = LABELS[kind];
  const res: SniffResult = { kind, category, label };
  const extKind = EXT_KIND[ext];
  if (ext && extKind && kind !== 'unknown' && extKind !== kind) {
    res.extensionMismatch = `File is named .${ext} but its contents are ${label}`;
  }
  return res;
}
