/** Root: loads settings and the weapon database, routes between setup, library and editor. */
import { Component, useEffect, type ReactNode } from 'react';
import { api, errorMessage } from './lib/api';
import { useApp, useDocs } from './state/app';
import { installShortcuts } from './engine/commands';
import { checkRecovery, startAutosave } from './engine/fileActions';
import { SetupWizard } from './screens/SetupWizard';
import { HomeScreen } from './screens/HomeScreen';
import { Editor } from './screens/Editor';
import { CommandPalette, Dialogs, DropZone, Toasts } from './dialogs/Dialogs';
import { useUpdateEvents } from './dialogs/Updates';
import { ConfirmHost, TextPromptHost } from './ui/TextPrompt';
import { TourOverlay } from './creative/Tour';
import { Button } from './ui/kit';
import { Icon } from './ui/icons';

/** Keeps a rendering bug in one screen from blanking the whole window; work stays in autosave. */
class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('UI error', error, info.componentStack);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center bg-bg p-6">
        <div className="max-w-lg space-y-3 rounded-lg border border-err/40 bg-panel p-6">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-err"><Icon name="warn" />Something went wrong in this view</div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-panel2 p-2 text-[11px] text-mute">{this.state.error.message}</pre>
          <div className="text-[12px] text-mute">Open documents are still in memory and autosaved. Try returning to the view; if it keeps failing, save your work and restart.</div>
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => this.setState({ error: null })}>Try again</Button>
            <Button onClick={() => { useApp.getState().setScreen('home'); this.setState({ error: null }); }}>Weapon library</Button>
          </div>
        </div>
      </div>
    );
  }
}

export function App() {
  const screen = useApp((a) => a.screen);
  const hasDocs = useDocs((d) => d.sessions.length > 0);
  useUpdateEvents();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const app = useApp.getState();
      try {
        await app.loadSettings();
        const st = useApp.getState().settings;
        if (st.gameDir) {
          const idx = await api.game.getIndex().catch(() => null);
          if (!cancelled) useApp.getState().setIndex(idx);
        }
        if (cancelled) return;
        useApp.getState().setScreen(st.setupComplete ? 'home' : 'setup');
        void checkRecovery();
      } catch (err) {
        useApp.getState().setScreen('home');
        useApp.getState().toast('err', 'Could not load settings', errorMessage(err));
      }
    })();
    const off = installShortcuts();
    startAutosave();
    const onError = (e: ErrorEvent) => console.error(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => {
      console.error(e.reason);
      useApp.getState().toast('err', 'Unexpected error', errorMessage(e.reason));
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    // warn before closing with unsaved work (autosave also keeps a copy)
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (useDocs.getState().sessions.some((s) => s.dirty)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      cancelled = true;
      off();
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, []);

  useEffect(() => {
    if (screen === 'editor' && !hasDocs) useApp.getState().setScreen('home');
  }, [screen, hasDocs]);

  return (
    <div className="h-full w-full">
      <ErrorBoundary>
        {screen === 'loading' && (
          <div className="flex h-full items-center justify-center bg-bg text-mute">
            <span className="mr-2 flex h-7 w-7 animate-pulse items-center justify-center rounded-md bg-accent text-black"><Icon name="palette" size={16} /></span>
            Loading…
          </div>
        )}
        {screen === 'setup' && <SetupWizard />}
        {screen === 'home' && <HomeScreen />}
        {/* the editor stays mounted while documents are open so the 3D view keeps its state */}
        {hasDocs && <div className={screen === 'editor' ? 'h-full' : 'hidden'}><Editor /></div>}
        <Dialogs />
      </ErrorBoundary>
      <CommandPalette />
      <Toasts />
      <DropZone />
      <TextPromptHost />
      <ConfirmHost />
      <TourOverlay />
    </div>
  );
}
