/** Higher-level Quick Create actions shared by panels, the home screen and the command palette. */
import type { WeaponEntry } from '@shared/types';
import type { DesignSpec } from '@shared/design/spec';
import type { DocSession } from '../engine/session';
import { newCamoDocument, newSkinDocument } from '../engine/docs';
import { applyDesign, findDesign } from '../engine/design';
import { useApp } from '../state/app';
import { useModel } from '../state/model';

/**
 * Resolves once the 3D view has loaded the model for this document (needed so weapon-skin designs
 * follow the 3D surface). Resolves false on timeout or when there is no game model to wait for.
 */
export function waitForBinding(s: DocSession, timeoutMs = 20000): Promise<boolean> {
  const ready = () => {
    const m = useModel.getState();
    return m.bindingDoc === s.id && !!m.binding && !m.loading;
  };
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const start = Date.now();
    let finished = false;
    const done = (v: boolean) => {
      if (finished) return;
      finished = true;
      clearInterval(iv);
      unsub();
      resolve(v);
    };
    const check = () => {
      if (ready()) return done(true);
      const waited = Date.now() - start;
      // no 3D view on screen (e.g. flat texture view): nothing will load the model
      if (!useModel.getState().scene && waited > 2000) return done(false);
      if (waited > timeoutMs) done(false);
    };
    const unsub = useModel.subscribe(check);
    const iv = setInterval(check, 250);
  });
}

/** Main colour map of a weapon (what "weapon skin" edits by default). */
export function primarySkinImage(w: WeaponEntry): string | null {
  if (w.primaryColorMap) return w.primaryColorMap;
  for (const m of w.materials) for (const t of m.textures) if (t.semantic === 'colorMap' && m.camoCapable) return t.image;
  for (const m of w.materials) for (const t of m.textures) if (t.semantic === 'colorMap') return t.image;
  return null;
}

/** Opens a new document for a weapon (camo slot or skin) and optionally puts a design on it. */
export async function startCreation(weapon: WeaponEntry | null, kind: 'camo' | 'skin', slot: string | null, design?: DesignSpec | null): Promise<DocSession> {
  const app = useApp.getState();
  let s: DocSession;
  if (kind === 'skin' && weapon) {
    const image = primarySkinImage(weapon);
    if (!image) throw new Error(`${weapon.displayName} has no colour texture the app can edit.`);
    s = await newSkinDocument({ weapon, image, includeSpec: true });
  } else {
    s = await newCamoDocument({ weapon, slot: slot ?? weapon?.camoSlots[0]?.id ?? null, size: 512, start: design ? 'blank' : 'original' });
  }
  if (weapon) app.pushRecentWeapon(weapon.id);
  if (design) {
    if (s.doc.kind === 'skin') await waitForBinding(s);
    await applyDesign(s, design);
  }
  return s;
}

/** Makes a weapon skin of the camo document's weapon carrying the same design. */
export async function skinFromDesign(s: DocSession): Promise<DocSession | null> {
  const app = useApp.getState();
  const weapon = app.weapon(s.doc.target.weaponId);
  if (!weapon) {
    app.toast('warn', 'Pick a weapon first', 'A weapon skin belongs to one weapon. Choose one in the weapon library.');
    return null;
  }
  return startCreation(weapon, 'skin', null, findDesign(s)?.spec ?? null);
}
