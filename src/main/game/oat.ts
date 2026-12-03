/**
 * Runs OpenAssetTools' Unlinker as an external process (GPL-3.0 tool, invoked, not linked).
 * Arguments are passed as an array (no shell), every path is validated, and runs are cancellable.
 */
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export interface UnlinkerRun {
  zone: string;
  outDir: string;
  loadZones?: string[];
  includeAssets?: string[];
  modelFormat?: 'GLB' | 'GLTF' | 'OBJ' | 'XMODEL_EXPORT' | 'XMODEL_BIN';
  imageFormat?: 'DDS' | 'IWI';
  searchPaths?: string[];
  list?: boolean;
}

const ASSET_TYPE_RE = /^[a-z_]+$/;

function checkPath(p: string, mustExist: boolean, label: string): void {
  if (!p || !isAbsolute(p)) throw new Error(`${label} must be an absolute path`);
  if (/[\0\r\n"]/.test(p)) throw new Error(`${label} contains invalid characters`);
  if (mustExist && !existsSync(p)) throw new Error(`${label} does not exist: ${p}`);
}

export function buildUnlinkerArgs(run: UnlinkerRun): string[] {
  checkPath(run.zone, true, 'Zone file');
  const args: string[] = [];
  if (run.list) args.push('--list');
  for (const l of run.loadZones ?? []) {
    checkPath(l, true, 'Dependency zone');
    args.push('-l', l);
  }
  if (run.includeAssets?.length) {
    for (const a of run.includeAssets) if (!ASSET_TYPE_RE.test(a)) throw new Error(`Invalid asset type '${a}'`);
    args.push('--include-assets', run.includeAssets.join(','));
  }
  if (run.modelFormat) args.push('--model-format', run.modelFormat);
  if (run.imageFormat) args.push('--image-format', run.imageFormat);
  if (run.searchPaths?.length) {
    for (const s of run.searchPaths) checkPath(s, true, 'Search path');
    args.push('--search-path', run.searchPaths.join(';'));
  }
  if (!run.list) {
    checkPath(run.outDir, false, 'Output folder');
    args.push('-o', run.outDir);
  }
  args.push(run.zone);
  return args;
}

export interface RunResult {
  code: number;
  stdout: string;
  errors: string[];
}

export function runUnlinker(
  exe: string,
  run: UnlinkerRun,
  onLine?: (line: string) => void,
  signal?: AbortSignal,
): Promise<RunResult> {
  checkPath(exe, true, 'Unlinker');
  if (!statSync(exe).isFile() || !/unlinker(\.exe)?$/i.test(exe)) throw new Error('The selected file is not OpenAssetTools Unlinker.exe');
  const args = buildUnlinkerArgs(run);
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    const errors: string[] = [];
    let buf = '';
    const handle = (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stdout += s.length < 2_000_000 ? s : '';
      buf += s;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        if (/^ERROR/i.test(line)) errors.push(line);
        onLine?.(line);
      }
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', (e) => reject(e));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return reject(new Error('Cancelled'));
      resolve({ code: code ?? -1, stdout, errors });
    });
  });
}
