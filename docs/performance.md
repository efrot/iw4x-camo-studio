# Performance

Numbers measured by the automated tests on one machine. They are a guide, not a promise: they
depend on the CPU, the GPU driver and the size of the textures. Single runs vary by roughly ±20 %.

**Machine:** AMD Ryzen 5 3600 (6 cores), 16 GB RAM, Radeon RX 5700 XT, Windows 11, a production
build (`electron-vite build`) driven by Playwright. Measured on 2026-12-03/04.

## Large project (scenario J)

`tests/e2e/no-game.spec.ts` writes a **2048×2048 layered PSD** like a detailed weapon skin: a
background and 5 groups of 6 layers (31 pixel layers, 11 of them full size), masks, clipping,
6 blend modes and 2 adjustment layers. The app opens it, the test makes eight edits in Advanced
Studio, saves the project, reopens it and checks that the layer list is identical. Each edit is
timed from the key press or click until the result is drawn (two animation frames), starting from
an idle editor. The results are printed in the test output and attached to the test report.

| | Before the 0.2 tuning | After (3 runs) |
|---|---|---|
| Open the PSD (until the PSD assistant shows) | 6.8 s | 7.1–7.9 s |
| Hide a group | 3.2 s | 3.3–4.5 s |
| Show it again | 4.0 s | 4.0–4.2 s |
| Move a group up | 3.9 s | 3.8–4.1 s |
| Duplicate a group | 4.7 s | 5.1–5.6 s |
| **New (empty) layer** | **4.8 s** | **0.04 s** |
| Brush stroke | 0.4 s | 0.4 s |
| **Undo the stroke** | **4.7 s** | **0.6 s** |
| **Redo** | **4.7 s** | **0.6 s** |
| **Save** (`.iw4camo`, 26.8 MB) | **12.9 s** | **8.3 s** |
| Reopen the project | 9.0 s | 8.2–8.6 s |
| Memory, all app processes, after opening | 1.6 GB | 1.6–2.1 GB |

"Before" is one run of the same test before the changes below, without the idle pause between
edits. Runs without the pause sometimes counted late work of one edit in the next one, so treat
small differences as noise; the bold rows changed far beyond it.

What changed:

- **Edits that cannot change the picture are not recomposited**: renaming, locking, collapsing a
  group, adding an empty layer. The editor compares what each channel renders from before and
  after the edit (the layer tree without names and other labels; empty layers are ignored unless
  they are the base of a clipping mask).
- **Undo and redo of strokes, filters and mask edits** recomposite only the changed area, placed
  by the layer's or mask's position (the whole picture when layer effects are present, since they
  reach beyond the changed pixels). Before, every undo recomposited every layer of every channel.
- **Layer thumbnails** are sampled directly from the layer (3×3 points per thumbnail pixel).
  Before, each thumbnail update copied the whole layer (16 MB at 2048²) and uploaded it to a
  canvas, for every layer, also during painting.
- **Saving and autosave** reuse the picture the editor already shows for the preview images in the
  file, instead of recompositing all four channels on the interface thread.

`tests/unit/session-invalidation.test.ts` checks after every kind of edit that the editor's picture
equals a full recomposite, so skipping work never leaves a stale picture.

Still slow: **edits that change the whole picture** (hiding, moving or duplicating a full-size
group) recomposite every layer: 3–5 s for this 31-layer document. Merging finished layers
(Ctrl+M) or working at 1024² keeps such documents more responsive.

## Stress case: many full-size copies

Before the rewrite of scenario J, an extra run duplicated one 2048² generated pattern group (4
layers) 24 times. Each copy took longer than the last, because every copy recomposites all layers
below it: copy 1 took 1.5 s, copy 12 about 5 s, copy 24 about 28 s, 4.3 minutes in total. The app
reached about 9 GB, and saving had not finished after 9 minutes when the run was stopped. That
document (100 full-size layers) is far beyond what MW2 textures need, but it marks the limit of
the current compositor; see [known-limitations.md](known-limitations.md).

## Everyday actions

Durations of end-to-end tests on the same machine. Each includes the test's own clicks and waits,
so the action itself is faster.

| Test | Time |
|---|---|
| Quick Start: weapon → camo → design, on the stand-in rifle | 3.6 s |
| Smart designer: eight ideas generated, one applied | 3.0 s |
| Surprise me and undo | 2.1 s |
| Curated palette recolours the design | 2.0 s |
| Logo upload with background removal, plus a sticker | 2.0 s |
| Scenario A on the real Intervention (design, colours, gamertag, check, share pack) | 9.0 s |
| Scenario C: three member copies and two team weapons | 11.1 s |
| Setup: weapon database built from the game (fresh user-data folder) | 7.5 s |

## Library

All 227 designs are generated at 128×128 and checked for seams by one unit test
(`creative-tools.test.ts`); the whole unit suite (81 tests) runs in about 4 s.

## Not measured

- Memory use over a long session. Undo history has a memory budget (768 MB of pixel patches), but
  long sessions were not profiled.
- Autosave on its own. It does the same work as saving (8.3 s for the 26.8 MB project above; the
  PNG encoding of the layers runs in a background worker, how long the interface pauses was not
  measured separately).
- Start-up time on slower machines or hard disks.
- 4K displays and very high interface sizes.
