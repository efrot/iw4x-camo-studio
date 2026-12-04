/**
 * Reference image: a picture kept beside the weapon while designing (a real camo, a sneaker, a team
 * jersey). Its main colours can go onto the design, and clicking it picks a colour. It lives only
 * in this app window: it is not a layer, not saved in the project and never put in the game.
 */
import { useRef, useState } from 'react';
import { create } from 'zustand';
import { dominantColors } from '@shared/design/color';
import { limitSize } from '@shared/design/imageTools';
import { decodeImage } from '../engine/images';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import { Button, IconButton, Slider } from '../ui/kit';
import { Icon } from '../ui/icons';
import { Swatch } from './common';
import { applyPaletteToDesign } from './ColorsPanel';

interface ReferenceState {
  url: string | null;
  name: string;
  colors: string[];
  width: number;
  height: number;
  pixels: Uint8ClampedArray | null;
  collapsed: boolean;
  size: number;
  set: (p: Partial<ReferenceState>) => void;
}

export const useReference = create<ReferenceState>((set) => ({
  url: null, name: '', colors: [], width: 0, height: 0, pixels: null, collapsed: false, size: 260,
  set: (p) => set(p),
}));

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Decodes an image (any format the app opens) and shows it as the reference. */
export async function loadReference(bytes: Uint8Array, name: string): Promise<void> {
  const img = limitSize((await decodeImage(bytes, name)).buffer, 1024);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const colors = dominantColors(img.data, 6).map((x) => x.color);
  useReference.getState().set({ url: c.toDataURL('image/png'), name, colors, width: img.width, height: img.height, pixels: img.data, collapsed: false });
}

export async function chooseReference(): Promise<void> {
  const f = (await api.files.open({ title: 'Choose a reference image', filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga', 'dds', 'iwi', 'psd', 'tif', 'tiff', 'svg'] }] }))[0];
  if (!f) return;
  try {
    await loadReference(f.bytes, f.name);
  } catch (e) {
    useApp.getState().toast('err', 'Could not open the reference image', errorMessage(e));
  }
}

/** The floating window over the 3D view. */
export function ReferenceWindow() {
  const r = useReference();
  const app = useApp();
  const s = useDocs((d) => d.active());
  const [picked, setPicked] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  if (!r.url) return null;

  const pick = (e: React.MouseEvent<HTMLImageElement>) => {
    const el = imgRef.current;
    if (!el || !r.pixels) return;
    const box = el.getBoundingClientRect();
    const x = Math.min(r.width - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * r.width)));
    const y = Math.min(r.height - 1, Math.max(0, Math.floor(((e.clientY - box.top) / box.height) * r.height)));
    const i = (y * r.width + x) * 4;
    setPicked(toHex(r.pixels[i], r.pixels[i + 1], r.pixels[i + 2]));
  };
  const copy = (hex: string) => {
    void navigator.clipboard.writeText(hex).then(() => app.toast('info', `Copied ${hex}`, 'Paste it into any colour field.'), () => app.toast('info', hex));
  };
  const useColors = async () => {
    if (!s) return;
    if (!(await applyPaletteToDesign(s, r.colors, `Colours from ${r.name}`))) app.toast('info', 'Pick a design first', 'Reference colours go onto a design from the library. Click a colour to copy it instead.');
  };

  return (
    <div className="pointer-events-auto absolute right-3 top-12 z-20 overflow-hidden rounded-lg border border-line bg-panel/95 shadow-xl" style={{ width: r.collapsed ? 180 : r.size }} data-testid="reference-window">
      <div className="flex items-center gap-1.5 border-b border-line px-2 py-1">
        <Icon name="image" size={12} className="text-accent" />
        <span className="min-w-0 flex-1 truncate text-[11px]" title={r.name}>Reference · {r.name}</span>
        <IconButton icon={r.collapsed ? 'plus' : 'minus'} title={r.collapsed ? 'Show' : 'Minimise'} onClick={() => r.set({ collapsed: !r.collapsed })} className="h-5 w-5" />
        <IconButton icon="close" title="Close the reference" onClick={() => r.set({ url: null, pixels: null, colors: [] })} className="h-5 w-5" />
      </div>
      {!r.collapsed && (
        <div className="space-y-1.5 p-2">
          <img ref={imgRef} src={r.url} alt={r.name} onClick={pick} className="w-full cursor-crosshair rounded" title="Click to pick a colour" data-testid="reference-image" />
          <div className="flex flex-wrap gap-1">{r.colors.map((c) => <Swatch key={c} size="sm" color={c} title={`${c}: click to copy`} onClick={() => copy(c)} />)}</div>
          {picked && (
            <div className="flex items-center gap-1.5 text-[11px]" data-testid="reference-picked">
              <span className="h-4 w-4 rounded border border-black/40" style={{ background: picked }} />
              <span className="font-mono">{picked}</span>
              <button className="text-accent underline" onClick={() => copy(picked)}>Copy</button>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <Button small variant="primary" disabled={!s} onClick={() => void useColors()} data-testid="reference-use-colors">Use these colours</Button>
            <div className="flex-1"><Slider compact value={r.size} min={180} max={520} step={10} onChange={(v) => r.set({ size: v })} title="Window size" /></div>
          </div>
          <div className="text-[10px] text-dim">Only shown here: not saved in the project and never put in the game.</div>
        </div>
      )}
    </div>
  );
}
