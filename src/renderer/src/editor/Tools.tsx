/** Tool strip (left) and the context-sensitive tool options bar (top). */
import { useTools, type ToolId } from '../state/app';
import { Icon, type IconName } from '../ui/icons';
import { cx, Slider, Select, Toggle, ColorInput, IconButton } from '../ui/kit';
import { COMMANDS, effectiveShortcut } from '../engine/commands';

const TOOLS: { id: ToolId; icon: IconName; label: string; cmd: string; hint: string }[] = [
  { id: 'move', icon: 'move', label: 'Move', cmd: 'tool.move', hint: 'Drag the active layer' },
  { id: 'brush', icon: 'brush', label: 'Brush', cmd: 'tool.brush', hint: 'Paint in 2D or directly on the 3D model. Alt+click picks a colour' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser', cmd: 'tool.eraser', hint: 'Erase in 2D or on the model' },
  { id: 'fill', icon: 'fill', label: 'Paint bucket', cmd: 'tool.fill', hint: '2D: fill similar colours. 3D: fill the clicked component' },
  { id: 'gradient', icon: 'gradient', label: 'Gradient', cmd: 'tool.gradient', hint: 'Drag to fill primary → secondary' },
  { id: 'picker', icon: 'picker', label: 'Colour picker', cmd: 'tool.picker', hint: 'Pick from the texture (2D or 3D)' },
  { id: 'select-rect', icon: 'select', label: 'Rectangle select', cmd: 'tool.marquee', hint: 'Shift adds, Alt subtracts' },
  { id: 'select-ellipse', icon: 'ellipse', label: 'Ellipse select', cmd: 'tool.ellipse', hint: 'Shift adds, Alt subtracts' },
  { id: 'lasso', icon: 'lasso', label: 'Lasso', cmd: 'tool.lasso', hint: 'Freehand selection' },
  { id: 'wand', icon: 'wand', label: 'Magic wand', cmd: 'tool.wand', hint: 'Select similar colours' },
  { id: 'clone', icon: 'clone', label: 'Clone stamp', cmd: 'tool.clone', hint: 'Alt+click sets the source' },
  { id: 'text', icon: 'text', label: 'Text', cmd: 'tool.text', hint: 'Click to add live text' },
  { id: 'shape', icon: 'shape', label: 'Shape', cmd: 'tool.shape', hint: 'Drag to draw a live vector shape' },
  { id: 'decal', icon: 'decal', label: 'Decal', cmd: 'tool.decal', hint: '2D: place an editable decal. 3D: project it onto the model' },
  { id: 'component', icon: 'component', label: 'Component select', cmd: 'tool.component', hint: 'Click a weapon part (magazine, barrel…) in 3D or 2D' },
];

export function Toolbox() {
  const t = useTools();
  const sc = (cmd: string) => {
    const c = COMMANDS.find((x) => x.id === cmd);
    return c ? effectiveShortcut(c) : undefined;
  };
  return (
    <div className="flex w-11 shrink-0 flex-col items-center gap-0.5 border-r border-line bg-panel py-2" data-testid="toolbox">
      {TOOLS.map((x) => (
        <button
          key={x.id}
          type="button"
          title={`${x.label}${sc(x.cmd) ? ` (${sc(x.cmd)})` : ''}\n${x.hint}`}
          aria-label={x.label}
          aria-pressed={t.tool === x.id}
          data-testid={`tool-${x.id}`}
          onClick={() => t.set({ tool: x.id })}
          className={cx('focus-ring flex h-8 w-8 items-center justify-center rounded-md transition-colors', t.tool === x.id ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')}
        >
          <Icon name={x.icon} size={17} />
        </button>
      ))}
      <div className="mt-2 flex flex-col items-center gap-1">
        <div className="relative h-10 w-10">
          <label className="absolute left-0 top-0 h-6 w-6 cursor-pointer rounded border border-line2 shadow" style={{ background: t.primary }} title="Primary colour">
            <input type="color" className="sr-only" value={t.primary} onChange={(e) => t.set({ primary: e.target.value })} data-testid="primary-color" />
          </label>
          <label className="absolute bottom-0 right-0 h-6 w-6 cursor-pointer rounded border border-line2" style={{ background: t.secondary }} title="Secondary colour">
            <input type="color" className="sr-only" value={t.secondary} onChange={(e) => t.set({ secondary: e.target.value })} />
          </label>
        </div>
        <IconButton icon="swap" size={13} title="Swap colours (X)" onClick={() => t.swap()} className="h-5 w-5" />
      </div>
    </div>
  );
}

export function ToolOptions() {
  const t = useTools();
  const brushy = ['brush', 'eraser', 'clone'].includes(t.tool);
  return (
    <div className="flex h-9 shrink-0 items-center gap-4 overflow-x-auto border-b border-line bg-panel px-3 text-[12px]" data-testid="tool-options">
      <span className="flex items-center gap-1.5 font-medium text-fg">
        <Icon name={TOOLS.find((x) => x.id === t.tool)?.icon ?? 'brush'} size={14} />
        {TOOLS.find((x) => x.id === t.tool)?.label}
      </span>
      {(brushy || t.tool === 'fill' || t.tool === 'gradient') && (
        <div className="w-52 shrink-0"><Slider compact label="Opacity" value={t.opacity} min={0.01} max={1} step={0.01} onChange={(v) => t.set({ opacity: v })} /></div>
      )}
      {brushy && (
        <>
          <div className="w-52 shrink-0"><Slider compact label="Size" value={t.size} min={1} max={500} onChange={(v) => t.set({ size: v })} unit="px" /></div>
          <div className="w-52 shrink-0"><Slider compact label="Hardness" value={t.hardness} min={0} max={1} step={0.01} onChange={(v) => t.set({ hardness: v })} /></div>
          <div className="w-52 shrink-0"><Slider compact label="Flow" value={t.flow} min={0.01} max={1} step={0.01} onChange={(v) => t.set({ flow: v })} /></div>
          <div className="w-52 shrink-0"><Slider compact label="Spacing" value={t.spacing} min={0.05} max={1} step={0.01} onChange={(v) => t.set({ spacing: v })} /></div>
          <Toggle label="Mirror X" checked={t.symmetryX} onChange={(v) => t.set({ symmetryX: v })} title="Mirror strokes horizontally across the texture (2D)" />
          <Toggle label="Pen pressure" checked={t.pressure} onChange={(v) => t.set({ pressure: v })} />
          <Toggle label="Only selected part" checked={t.restrictToComponent} onChange={(v) => t.set({ restrictToComponent: v })} title="3D painting only affects the selected component" />
          <Toggle label="Layer mask" checked={t.maskEdit} onChange={(v) => t.set({ maskEdit: v })} title="Paint on the active layer's mask (Q): white reveals, black hides" />
        </>
      )}
      {(t.tool === 'fill' || t.tool === 'wand') && (
        <>
          <div className="w-52 shrink-0"><Slider compact label="Tolerance" value={t.tolerance} min={0} max={255} onChange={(v) => t.set({ tolerance: v })} /></div>
          <Toggle label="Contiguous" checked={t.contiguous} onChange={(v) => t.set({ contiguous: v })} />
          {t.tool === 'fill' && <Toggle label="Sample all layers" checked={t.sampleAll} onChange={(v) => t.set({ sampleAll: v })} />}
        </>
      )}
      {t.tool === 'gradient' && <Toggle label="Radial" checked={t.gradientRadial} onChange={(v) => t.set({ gradientRadial: v })} />}
      {['select-rect', 'select-ellipse', 'lasso', 'wand'].includes(t.tool) && (
        <Select value={t.selectMode} onChange={(v) => t.set({ selectMode: v })} options={[{ value: 'replace', label: 'New selection' }, { value: 'add', label: 'Add (Shift)' }, { value: 'subtract', label: 'Subtract (Alt)' }]} />
      )}
      {t.tool === 'shape' && (
        <>
          <Select value={t.shapeKind} onChange={(v) => t.set({ shapeKind: v })} options={[{ value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }, { value: 'line', label: 'Line' }, { value: 'polygon', label: 'Polygon' }, { value: 'star', label: 'Star' }]} />
          <Toggle label="Filled" checked={t.shapeFill} onChange={(v) => t.set({ shapeFill: v })} />
          <div className="w-52 shrink-0"><Slider compact label="Stroke" value={t.shapeStrokeWidth} min={1} max={64} onChange={(v) => t.set({ shapeStrokeWidth: v })} /></div>
        </>
      )}
      {t.tool === 'text' && (
        <>
          <input className="w-36" value={t.font} onChange={(e) => t.set({ font: e.target.value })} title="Font family" aria-label="Font" />
          <div className="w-52 shrink-0"><Slider compact label="Size" value={t.fontSize} min={6} max={512} onChange={(v) => t.set({ fontSize: v })} /></div>
          <div className="w-52 shrink-0"><Slider compact label="Weight" value={t.fontWeight} min={100} max={900} step={100} onChange={(v) => t.set({ fontWeight: v })} /></div>
        </>
      )}
      {t.tool === 'decal' && (
        <>
          <span className="text-mute">{t.decalImage ? t.decalName : 'No decal chosen (Decals panel)'}</span>
          <div className="w-52 shrink-0"><Slider compact label="Size" value={t.decalSize} min={8} max={2048} onChange={(v) => t.set({ decalSize: v })} unit="px" /></div>
          <div className="w-52 shrink-0"><Slider compact label="Rotation" value={t.decalRotation} min={-180} max={180} onChange={(v) => t.set({ decalRotation: v })} unit="°" /></div>
          <Toggle label="Mirror" checked={t.decalMirror} onChange={(v) => t.set({ decalMirror: v })} />
        </>
      )}
      {t.tool === 'picker' && <ColorInput value={t.primary} onChange={(v) => t.set({ primary: v })} />}
      {t.tool === 'component' && <span className="text-mute">Click a part to select it · Ctrl+click (2D) selects a single UV island · Edit → Select component makes it a selection</span>}
    </div>
  );
}
