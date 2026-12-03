/// <reference lib="webworker" />
/**
 * Heavy computations off the UI thread: procedural generation, IWI/DDS encoding (DXT
 * compression + mip chains), PNG encoding, PSD export and cross-weapon texture transfer.
 */
import { generatePattern, type GenerateRequest, type SurfaceMap } from '@shared/generate/generator';
import { encodeIwiImage, encodeDdsImage, type ImageTarget } from '@shared/export/textures';
import { encodePng } from '@shared/formats/png';
import { transferTexture, padTexture, type TransferSide, type TransferMode } from '@shared/mesh/surface';
import type { Raster } from '@shared/image/raster';
import type { PixelBuffer } from '@shared/document/composite';
import { saveProject, type SaveProjectOptions } from '@shared/document/project';
import type { DocumentData } from '@shared/document/model';

export type ComputeJob =
  | { op: 'generate'; req: GenerateRequest; surface?: SurfaceMap }
  | { op: 'iwi'; image: Raster; target: ImageTarget }
  | { op: 'dds'; image: Raster; target: Pick<ImageTarget, 'format' | 'mipmaps' | 'width' | 'height'> }
  | { op: 'png'; image: Raster }
  | { op: 'transfer'; src: TransferSide; srcTex: PixelBuffer; dst: TransferSide; mode: TransferMode }
  | { op: 'project'; doc: DocumentData; buffers: [string, PixelBuffer][]; opts: SaveProjectOptions };

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<{ id: number; job: ComputeJob }>) => {
  const { id, job } = e.data;
  try {
    let result: unknown;
    const transfer: Transferable[] = [];
    switch (job.op) {
      case 'generate': {
        const r = generatePattern(job.req, job.surface);
        r.coverage.forEach((c) => transfer.push(c.buffer));
        result = r;
        break;
      }
      case 'iwi': {
        const b = encodeIwiImage(job.image, job.target);
        transfer.push(b.buffer);
        result = b;
        break;
      }
      case 'dds': {
        const b = encodeDdsImage(job.image, job.target);
        transfer.push(b.buffer);
        result = b;
        break;
      }
      case 'png': {
        const b = encodePng(job.image, 6);
        transfer.push(b.buffer);
        result = b;
        break;
      }
      case 'transfer': {
        const r = transferTexture(job.src, job.srcTex, job.dst, job.mode);
        const padded = padTexture(r.buffer, job.dst.bake.valid, 8);
        transfer.push(padded.data.buffer);
        result = { buffer: padded, matched: r.matched, fallback: r.fallback };
        break;
      }
      case 'project': {
        const m = new Map(job.buffers);
        const b = saveProject(job.doc, { get: (k) => m.get(k) }, job.opts);
        transfer.push(b.buffer);
        result = b;
        break;
      }
    }
    self.postMessage({ id, ok: true, result }, transfer);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
