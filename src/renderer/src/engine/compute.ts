/** Promise API over a small pool of compute workers. */
import type { ComputeJob } from '../workers/compute.worker';
import type { GenerateRequest, GenerateResult, SurfaceMap } from '@shared/generate/generator';
import type { ImageTarget } from '@shared/export/textures';
import type { Raster } from '@shared/image/raster';
import type { TransferMode, TransferSide } from '@shared/mesh/surface';
import type { PixelBuffer, PixelSource } from '@shared/document/composite';
import type { DocumentData } from '@shared/document/model';
import { documentBufferIds, type SaveProjectOptions } from '@shared/document/project';

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

const POOL = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
const workers: { w: Worker; busy: number }[] = [];
const pending = new Map<number, Pending>();
let nextId = 1;

function worker(): Worker {
  if (workers.length < POOL) {
    const w = new Worker(new URL('../workers/compute.worker.ts', import.meta.url), { type: 'module' });
    const entry = { w, busy: 0 };
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      entry.busy--;
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (!p) return;
      if (e.data.ok) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error ?? 'Worker error'));
    };
    w.onerror = (e) => {
      // fail everything queued on this worker
      for (const [id, p] of pending) {
        p.reject(new Error(e.message || 'Worker crashed'));
        pending.delete(id);
      }
    };
    workers.push(entry);
  }
  const free = workers.reduce((a, b) => (b.busy < a.busy ? b : a));
  free.busy++;
  return free.w;
}

function run<T>(job: ComputeJob, transfer: Transferable[] = []): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker().postMessage({ id, job }, transfer);
  });
}

/** Copies a raster so the caller's buffer is not detached. */
const copy = (r: Raster): Raster => ({ width: r.width, height: r.height, data: new Uint8ClampedArray(r.data) });

export const compute = {
  generate: (req: GenerateRequest, surface?: SurfaceMap) => run<GenerateResult>({ op: 'generate', req, surface }),
  iwi: (image: Raster, target: ImageTarget) => {
    const c = copy(image);
    return run<Uint8Array>({ op: 'iwi', image: c, target }, [c.data.buffer]);
  },
  dds: (image: Raster, target: Pick<ImageTarget, 'format' | 'mipmaps' | 'width' | 'height'>) => {
    const c = copy(image);
    return run<Uint8Array>({ op: 'dds', image: c, target }, [c.data.buffer]);
  },
  png: (image: Raster) => {
    const c = copy(image);
    return run<Uint8Array>({ op: 'png', image: c }, [c.data.buffer]);
  },
  transfer: (src: TransferSide, srcTex: PixelBuffer, dst: TransferSide, mode: TransferMode) =>
    run<{ buffer: PixelBuffer; matched: number; fallback: number }>({ op: 'transfer', src, srcTex, dst, mode }),
  /** Serialise a project in a worker (PNG-encodes every layer buffer). Buffers are copied, not moved. */
  project: (doc: DocumentData, src: PixelSource, opts: SaveProjectOptions) => {
    const buffers: [string, PixelBuffer][] = [];
    for (const id of documentBufferIds(doc)) {
      const b = src.get(id);
      if (!b) throw new Error(`Pixel data for '${id}' is missing; cannot save`);
      buffers.push([id, b]);
    }
    return run<Uint8Array>({ op: 'project', doc, buffers, opts });
  },
};
