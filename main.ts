// Turkey Run: Thanksgiving Escape — make.fun entry (Node 22, standard library only).
// The game is this directory's game/ folder: plain static files a desktop browser
// loads offline (game/index.html + game.js, no library, no network request).
// This script copies game/ and screenshots/ from beside this file into the output
// directory and writes output/dossier.json, the summary the judge reads, using
// the vendored make.fun library. It never deletes the output directory itself:
// the grader mounts /output, so only its contents are ever replaced.
//
// Run outside the grader's container with MAKEFUN_OUTPUT_DIR standing in for
// /output, e.g.:
//   MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Fail fast with a readable message if the entry is incomplete, instead of
// letting a copy of a missing folder throw a bare filesystem error.
const gameDir = join(here, 'game');
if (!existsSync(join(gameDir, 'index.html'))) {
  console.error(`error: ${gameDir} has no index.html — nothing to hand in.`);
  process.exit(1);
}

try {
  mkdirSync(out, { recursive: true });
  cpSync(gameDir, join(out, 'game'), { recursive: true });
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
} catch (err) {
  console.error(`error: could not stage the entry into ${out}: ${err.message}`);
  process.exit(1);
}

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes;
// the others refuse an entry the scorer would refuse (more than 4 screenshots or
// one over 256 KiB; more than 993 files in game/ or 48 MiB of game files in all,
// or a path under game/ over 1000 bytes).
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 163840,
    screenshots: { max: 4, max_bytes: 262144 },
    game_max_files: 993,
    game_max_bytes: 50331648,
    game_path_max_bytes: 1000,
  }),
);
