/** In-app text prompt and yes/no question (replace window.prompt and window.confirm). */
import { useEffect, useState } from 'react';
import { useApp } from '../state/app';
import { Button, Modal } from './kit';

export function TextPromptHost() {
  const p = useApp((a) => a.textPrompt);
  const [value, setValue] = useState('');
  useEffect(() => setValue(p?.value ?? ''), [p]);
  if (!p) return null;
  const ok = () => value.trim() && p.resolve(value.trim());
  return (
    <Modal title={p.title} onClose={() => p.resolve(null)} width={420} testId="text-prompt"
      footer={<><Button onClick={() => p.resolve(null)}>Cancel</Button><Button variant="primary" disabled={!value.trim()} onClick={ok} data-testid="text-prompt-ok">{p.confirm ?? 'OK'}</Button></>}>
      <label className="block space-y-1">
        <span className="text-[12px] text-mute">{p.label}</span>
        <input autoFocus className="w-full" value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') p.resolve(null); }} data-testid="text-prompt-input" />
      </label>
    </Modal>
  );
}

export function ConfirmHost() {
  const p = useApp((a) => a.confirmPrompt);
  if (!p) return null;
  return (
    <Modal title={p.title} onClose={() => p.resolve(false)} width={440} testId="confirm-prompt"
      footer={<><Button onClick={() => p.resolve(false)} data-testid="confirm-cancel">Cancel</Button><Button variant={p.danger ? 'danger' : 'primary'} autoFocus onClick={() => p.resolve(true)} data-testid="confirm-ok">{p.confirm}</Button></>}>
      <p className="whitespace-pre-line text-[12px] text-mute">{p.message}</p>
    </Modal>
  );
}
