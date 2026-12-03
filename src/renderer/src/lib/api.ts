import type { StudioApi } from '@shared/api';

/** The preload bridge. All file system, game and install access goes through it. */
export const api: StudioApi = window.studio;

export function errorMessage(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err);
  // strip Electron's IPC wrapper text
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
