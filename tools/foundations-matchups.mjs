// Usage: node tools/foundations-matchups.mjs <matrix.json> <out.js>
import fs from 'node:fs';

function main() {
  const [inp, out] = process.argv.slice(2);
  if (!inp || !out) throw new Error('Usage: node tools/foundations-matchups.mjs <matrix.json> <out.js>');
  const M = JSON.parse(fs.readFileSync(inp, 'utf8'));
  if (M.set !== 'foundations') throw new Error('Expected a foundations matrix (set must be "foundations").');
  const D = M.decks;
  if (!Array.isArray(D) || D.length !== 5 || new Set(D).size !== 5) {
    throw new Error('Expected five distinct Foundations decks.');
  }
  if (!Number.isInteger(M.gamesPerPairing) || M.gamesPerPairing <= 0) {
    throw new Error('Expected a positive gamesPerPairing.');
  }
  if (!Array.isArray(M.results) || M.results.length !== 10) throw new Error('Expected ten pairings.');
  const idx = new Map(D.map((d, i) => [d, i]));
  const W = D.map(() => D.map(() => null));
  let games = 0, first = 0, decided = 0, draws = 0, turns = 0, cmd = 0, errors = 0;
  for (const r of M.results) {
    const i = idx.get(r.a), j = idx.get(r.b);
    if (i === undefined || j === undefined || i === j || W[i][j] !== null) {
      throw new Error('Invalid or duplicate pairing.');
    }
    for (const key of ['games', 'wa', 'wb', 'dr', 'turns', 'firstWins', 'cmd', 'errors']) {
      if (!Number.isInteger(r[key]) || r[key] < 0) throw new Error(`Invalid ${key} in ${r.a} vs ${r.b}.`);
    }
    if (!r.games || r.wa + r.wb + r.dr !== r.games || r.games + r.errors !== M.gamesPerPairing ||
        r.firstWins > r.games - r.dr || r.cmd > r.games - r.dr) {
      throw new Error(`Inconsistent game counts in ${r.a} vs ${r.b}.`);
    }
    W[i][j] = (r.wa + r.dr / 2) / r.games;
    W[j][i] = (r.wb + r.dr / 2) / r.games;
    games += r.games; first += r.firstWins; decided += r.games - r.dr;
    draws += r.dr; turns += r.turns; cmd += r.cmd; errors += r.errors;
  }
  const percent = x => Math.round(x * 1000) / 10;
  const rate = (count, total) => total ? percent(count / total) : 0;
  // Average the unrounded scores, as in matrix-report.mjs.
  const deckRate = W.map(row => {
    const values = row.filter(x => x !== null);
    return percent(values.reduce((a, b) => a + b, 0) / values.length);
  });
  const data = {
    n: M.gamesPerPairing, decks: D,
    W: W.map(row => row.map(x => x === null ? null : percent(x))),
    deckRate,
    totals: {
      games, pairings: M.results.length, firstRate: rate(first, decided),
      drawRate: rate(draws, games), avgTurns: Math.round(turns / games * 10) / 10,
      cmdRate: rate(cmd, decided), errors,
    },
  };
  for (let i = 0; i < D.length; i++) for (let j = i + 1; j < D.length; j++) {
    if (Math.abs(data.W[i][j] + data.W[j][i] - 100) > 0.100000001) {
      throw new Error(`Non-complementary matchup: ${D[i]} vs ${D[j]}.`);
    }
  }
  fs.writeFileSync(out, '// Simulated Foundations Commander matchups, written by tools/foundations-matchups.mjs.\nwindow.MTG_FND_MATCHUPS = ' + JSON.stringify(data) + ';\n');
  console.log('wrote', out);
  console.table(D.map((d, i) => ({ deck: M.names?.[d] ?? d, 'overall %': deckRate[i] })));
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
