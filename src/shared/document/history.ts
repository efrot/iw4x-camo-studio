/**
 * Undo/redo. Each entry stores the document structure before/after (cheap JSON without
 * pixels) plus pixel patches for buffers that were modified in place (painting). Commands
 * that replace pixels wholesale create new buffer ids instead, so the old buffer stays
 * reachable from the "before" structure.
 */
import type { DocumentData, Rect } from './model';
import { pixelIdsOf } from './model';
import type { PixelBuffer, PixelSource } from './composite';

export interface PixelPatch {
  id: string;
  rect: Rect;
  before: Uint8ClampedArray;
  after: Uint8ClampedArray;
}

export interface HistoryEntry {
  label: string;
  time: number;
  before: DocumentData;
  after: DocumentData;
  patches: PixelPatch[];
  bytes: number;
}

export function extractRect(buf: PixelBuffer, r: Rect): Uint8ClampedArray {
  const out = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const s = ((r.y + y) * buf.width + r.x) * 4;
    out.set(buf.data.subarray(s, s + r.w * 4), y * r.w * 4);
  }
  return out;
}

export function writeRect(buf: PixelBuffer, r: Rect, data: Uint8ClampedArray): void {
  for (let y = 0; y < r.h; y++) {
    const d = ((r.y + y) * buf.width + r.x) * 4;
    buf.data.set(data.subarray(y * r.w * 4, (y + 1) * r.w * 4), d);
  }
}

/** Bounding box of pixels that differ between a full-size snapshot and the current buffer. */
export function changedRect(before: Uint8ClampedArray, buf: PixelBuffer, hint?: Rect | null): Rect | null {
  const w = buf.width, h = buf.height;
  const x0 = Math.max(0, hint?.x ?? 0), y0 = Math.max(0, hint?.y ?? 0);
  const x1 = Math.min(w, hint ? hint.x + hint.w : w), y1 = Math.min(h, hint ? hint.y + hint.h : h);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  const a = before, b = buf.data;
  for (let y = y0; y < y1; y++) {
    let i = (y * w + x0) * 4;
    for (let x = x0; x < x1; x++, i += 4) {
      if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Build a patch from a snapshot taken before an in-place edit. */
export function makePatch(id: string, snapshot: Uint8ClampedArray, buf: PixelBuffer, hint?: Rect | null): PixelPatch | null {
  const r = changedRect(snapshot, buf, hint);
  if (!r) return null;
  return { id, rect: r, before: extractRect({ width: buf.width, height: buf.height, data: snapshot }, r), after: extractRect(buf, r) };
}

export function applyPatches(src: PixelSource, patches: PixelPatch[], dir: 'before' | 'after'): void {
  const list = dir === 'before' ? [...patches].reverse() : patches;
  for (const p of list) {
    const buf = src.get(p.id);
    if (buf) writeRect(buf, p.rect, dir === 'before' ? p.before : p.after);
  }
}

export function entryBytes(patches: PixelPatch[]): number {
  return patches.reduce((n, p) => n + p.before.length + p.after.length, 0) + 4096;
}

export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(public limit = 100, public byteBudget = 768 * 1024 * 1024) {}

  push(entry: HistoryEntry): void {
    this.undoStack.push(entry);
    this.redoStack = [];
    this.trim();
  }

  private trim(): void {
    let bytes = this.undoStack.reduce((n, e) => n + e.bytes, 0);
    while (this.undoStack.length > 1 && (this.undoStack.length > this.limit || bytes > this.byteBudget)) {
      bytes -= this.undoStack.shift()!.bytes;
    }
  }

  /** Returns the entry to revert (caller restores entry.before and applies patches 'before'). */
  undo(): HistoryEntry | null {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.redoStack.push(e);
    return e;
  }

  redo(): HistoryEntry | null {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.undoStack.push(e);
    return e;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Chronological list for a history panel; `current` = number of applied entries. */
  list(): { labels: { label: string; time: number }[]; current: number } {
    const all = [...this.undoStack, ...[...this.redoStack].reverse()];
    return { labels: all.map((e) => ({ label: e.label, time: e.time })), current: this.undoStack.length };
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }

  /** Every pixel buffer id reachable from any history state (for garbage collection). */
  referencedBuffers(): Set<string> {
    const ids = new Set<string>();
    const add = (d: DocumentData) => {
      for (const stack of Object.values(d.stacks)) if (stack) pixelIdsOf(stack).forEach((i) => ids.add(i));
    };
    for (const e of [...this.undoStack, ...this.redoStack]) {
      add(e.before);
      add(e.after);
      e.patches.forEach((p) => ids.add(p.id));
    }
    return ids;
  }
}

export function documentPixelIds(doc: DocumentData): Set<string> {
  const ids = new Set<string>();
  for (const stack of Object.values(doc.stacks)) if (stack) pixelIdsOf(stack).forEach((i) => ids.add(i));
  return ids;
}
