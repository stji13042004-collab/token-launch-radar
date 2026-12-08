// Token Launch Radar — entrypoint (Node 22, standard library only, no network).
// Reads the sealed snapshot (/input/snapshot.json, or --input), ranks every watchlist
// protocol plus every eligible early pre-token protocol below the floor, writes
// /output/board.json and /output/data.js, copies dashboard/ + screenshots/ to
// /output, and writes /output/dossier.json with the vendored buildDossier.
// Deterministic: same snapshot in, same bytes out, twice in a row.
// Local run: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildBoard, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && process.argv[at + 1]) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq ? eq.slice(name.length + 3) : fallback;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-launch-radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { rows, live, comps, global_median, set_aside_above_floor } = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue) {
  process.stderr.write(`token-launch-radar: board would fail the gate: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({
  as_of: snapshot.as_of, floor_usd: snapshot.floor_usd,
  model: 'implied = TVL x categoryMultiple(live comps, shrunk) x growth x age x breadth',
  global_median_mcap_per_tvl: global_median, rows,
})}\n`);

const radar = {
  as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
  universe: snapshot.protocols.length, watchlist_size: snapshot.watchlist.length,
  board_size: rows.length,
  early_size: rows.filter((r) => r.segment === 'early').length,
  set_aside_above_floor, global_median, comps, rows, live,
};
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

function copyDir(from: string, to: string): string[] {
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dash = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`token-launch-radar: screenshots/ holds ${shots.length}, gate wants 3-4\n`);
  process.exit(1);
}
for (const name of [...dash, ...shots]) {
  if (/https?:\/\//.test(name)) process.exit(1);
}
// No network addresses may hide in dashboard source (the gate refuses them).
for (const name of dash) {
  const text = readFileSync(join(here, 'dashboard', name), 'utf8');
  if (/(?:href|src)\s*=\s*["']https?:\/\//i.test(text)) {
    process.stderr.write(`token-launch-radar: dashboard/${name} names a network address\n`);
    process.exit(1);
  }
}

writeFileSync(join(out, 'dossier.json'), buildDossier(out, {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
}));

process.stdout.write(
  `token-launch-radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} watchlist covered, `
  + `${rows.length} rows (${radar.early_size} early), ${live.length} live comps shown, `
  + `${set_aside_above_floor} above-floor set aside; top: ${rows[0]!.name} $${rows[0]!.implied_value_usd.toLocaleString('en-US')}\n`);
