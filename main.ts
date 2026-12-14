// Launch Radar — entry program.
//
// Reads the sealed DefiLlama snapshot (default /input/snapshot.json, or
// --input <file|dir>), scores every protocol that records no token and is
// not a wrapped/staked/bridged product of one that trades, and writes:
//   /output/board.json      ranked board, watchlist fully covered
//   /output/data.js         the same board for the dashboard page
//   /output/dashboard/      this repository's dashboard, copied
//   /output/screenshots/    this repository's screenshots, copied
//   /output/dossier.json    buildDossier over the output, written last
// Outside the grader, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
// No network, no clock, no randomness: two runs write identical bytes.

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scoreAll, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const BOARD_SIZE = 240;
const TEXT_MAX_BYTES = 65_536;

function argValue(name: string, fallback: string): string {
  const argv = process.argv.slice(2);
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && argv[at + 1]) return argv[at + 1]!;
  const withEquals = argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals ? withEquals.slice(name.length + 3) : fallback;
}

function snapshotPath(input: string): string {
  return input.endsWith('.json') ? input : join(input, 'snapshot.json');
}

function main(): void {
  const inputFile = snapshotPath(argValue('input', '/input'));
  if (!existsSync(inputFile)) {
    process.stderr.write(`launch radar: no snapshot at ${inputFile}; pass --input <snapshot.json|directory>\n`);
    process.exitCode = 1;
    return;
  }
  const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
  if (!Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) {
    process.stderr.write('launch radar: snapshot must carry protocols[] and watchlist[] arrays\n');
    process.exitCode = 1;
    return;
  }
  const out = argValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
  const repo = dirname(fileURLToPath(import.meta.url));
  mkdirSync(out, { recursive: true });

  const { rows, calibration, globalMultiple, universe } = scoreAll(snapshot, BOARD_SIZE);

  const board = {
    title: 'Launch Radar: pre-token protocols ranked by implied launch value',
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    method: 'implied = TVL x category multiple (median mcap/TVL of token-bearing peers, shrunk to global) x momentum x maturity x breadth x risk discount',
    rows: rows.map((row, index) => ({
      slug: row.slug,
      name: row.name,
      rank: index + 1,
      implied_value_usd: row.implied,
      farm_steps: row.farmSteps,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl,
      change_7d: row.change7d,
      watchlist: row.watchlist,
      tier: row.tier,
      token_recorded: row.tokenRecorded,
      implied_low_usd: row.impliedLow,
      implied_high_usd: row.impliedHigh,
      risk_grade: row.riskGrade,
      risk_score: row.riskScore,
      confidence: row.confidence,
    })),
  };
  writeFileSync(join(out, 'board.json'), `${JSON.stringify(board, null, 1)}\n`);

  // Dashboard payload: everything the page renders, nothing it must fetch.
  const payload = {
    asOf: snapshot.as_of,
    source: snapshot.source,
    floorUsd: snapshot.floor_usd,
    globalMultiple,
    universe,
    watchlistCount: snapshot.watchlist.length,
    // Only categories actually on the board: chips for bridge/CEX peer
    // groups would advertise multiples no row uses.
    calibration: calibration
      .filter((c) => rows.some((r) => r.category === c.category))
      .slice(0, 14),
    rows: rows.map((row, index) => ({ rank: index + 1, ...row })),
  };
  writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(payload)};\n`);

  cpSync(join(repo, 'dashboard'), join(out, 'dashboard'), { recursive: true });
  cpSync(join(repo, 'screenshots'), join(out, 'screenshots'), { recursive: true });
  const shots = readdirSync(join(out, 'screenshots')).filter((f) => !f.startsWith('.'));

  // Dossier last: the scorer rebuilds it from /output and compares bytes.
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: { max: 4, max_bytes: 524_288 },
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );
  process.stderr.write(
    `launch radar: ${rows.length} board rows (${rows.filter((r) => r.watchlist).length}/${snapshot.watchlist.length} watchlist), ` +
    `${shots.length} screenshots, board + data + dashboard + dossier written to ${out}\n`,
  );
}

main();
