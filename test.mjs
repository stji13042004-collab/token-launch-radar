// Model + gate-shape checks against the kit snapshot: node test.mjs <snapshot.json>
import { readFileSync } from 'node:fs';
import { boardIssue, buildBoard, parseSnapshot } from './lib/model.ts';

const snapshot = parseSnapshot(readFileSync(process.argv[2], 'utf8'));
const { rows, live, comps, global_median, set_aside_above_floor } = buildBoard(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue) { console.error('FAIL board:', issue); process.exit(1); }
const again = buildBoard(snapshot).rows;
if (JSON.stringify(rows) !== JSON.stringify(again)) { console.error('FAIL determinism'); process.exit(1); }
const watch = rows.filter((r) => r.segment === 'watchlist').length;
console.log(`ok: ${rows.length} rows (${watch} watchlist, ${rows.length - watch} early), `
  + `${live.length} live shown, ${comps.length} categories, global median ${global_median}x, `
  + `${set_aside_above_floor} set aside`);
for (const r of rows.slice(0, 10))
  console.log(`#${r.rank} ${r.name} [${r.segment}/${r.category}] TVL $${(r.tvl_usd / 1e6).toFixed(0)}M `
    + `implied $${(r.implied_value_usd / 1e6).toFixed(1)}M (${(r.implied_low_usd / 1e6).toFixed(1)}-${(r.implied_high_usd / 1e6).toFixed(1)}) `
    + `mult ${r.model.category_multiple} pri ${r.priority} conf ${r.confidence}`);
const topPri = [...rows].sort((a, b) => b.priority - a.priority).slice(0, 5);
console.log('top priority:', topPri.map((r) => `${r.name}(${r.priority},#${r.rank})`).join(', '));
