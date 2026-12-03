/** Procedural generator settings (shared by the Generator panel and Properties → "Edit generator"). */
import { create } from 'zustand';
import { STYLES, STYLE_MAP, defaultParams } from '@shared/generate/styles';
import type { ProceduralSpec } from '@shared/document/model';

export interface GeneratorState {
  style: string;
  seed: number;
  params: Record<string, number>;
  palette: string[];
  scale: number;
  space: 'tile' | 'uv' | 'object';
  /** group layer being regenerated (null = add new) */
  editingGroupId: string | null;
  set(p: Partial<Omit<GeneratorState, 'set' | 'setStyle' | 'loadSpec'>>): void;
  setStyle(id: string): void;
  loadSpec(spec: ProceduralSpec, groupId: string | null): void;
}

const first = STYLES[0];

export const useGenerator = create<GeneratorState>((set, get) => ({
  style: first.id,
  seed: 1337,
  params: defaultParams(first),
  palette: [...first.palette],
  scale: 4,
  space: 'tile',
  editingGroupId: null,
  set: (p) => set(p),
  setStyle: (id) => {
    const s = STYLE_MAP.get(id);
    if (!s) return;
    set({ style: id, params: defaultParams(s), palette: [...s.palette], editingGroupId: get().editingGroupId });
  },
  loadSpec: (spec, groupId) => {
    const s = STYLE_MAP.get(spec.style);
    if (!s) return;
    const params = defaultParams(s);
    for (const [k, v] of Object.entries(spec.params)) if (typeof v === 'number') params[k] = v;
    set({ style: spec.style, seed: spec.seed, params, palette: [...spec.palette], scale: typeof spec.params.scale === 'number' ? spec.params.scale : 4, space: spec.space, editingGroupId: groupId });
  },
}));
