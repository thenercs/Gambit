/* Turns engine scores for every position of a finished game into an accuracy
 * percentage, using the same win-chance idea Lichess documents publicly. It is
 * Chessr's own estimate: it will not match chess.com's or Lichess's number
 * exactly (different engine, depth and fine details). */
var ChessrAccuracy = (function () {
  var CL = (typeof module !== 'undefined' && module.exports) ? require('./chess.js') : ChessLite;

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function winPercent(cp) {
    if (cp >= 9000) return 100;
    if (cp <= -9000) return 0;
    cp = clamp(cp, -1000, 1000);
    return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  }
  function moveAccuracy(before, after) {
    var diff = Math.max(0, before - after);
    return clamp(103.1668100711649 * Math.exp(-0.06 * diff) - 3.166924740191411 + 1, 0, 100);
  }
  function stddev(a) {
    var m = a.reduce(function (s, x) { return s + x; }, 0) / a.length;
    return Math.sqrt(a.reduce(function (s, x) { return s + (x - m) * (x - m); }, 0) / a.length);
  }

  /* wp: win chance (0-100) for White after 0,1,2...N plies. color: whose accuracy. */
  function gameAccuracy(wp, color) {
    var n = wp.length - 1;
    if (n < 1) return null;
    var win = clamp(Math.floor(n / 10), 2, 8);
    var accs = [], weights = [];
    for (var i = 0; i < n; i++) {
      var mover = i % 2 === 0 ? 'w' : 'b';
      if (mover !== color) continue;
      var before = mover === 'w' ? wp[i] : 100 - wp[i];
      var after = mover === 'w' ? wp[i + 1] : 100 - wp[i + 1];
      accs.push(moveAccuracy(before, after));
      weights.push(clamp(stddev(wp.slice(i, i + win)), 0.5, 12));
    }
    if (!accs.length) return null;
    var sw = 0, swa = 0, inv = 0;
    for (var k = 0; k < accs.length; k++) { sw += weights[k]; swa += weights[k] * accs[k]; inv += 1 / Math.max(accs[k], 0.001); }
    return swa / sw; // tuned against 98 chess.com game-review values (see notes)
  }

  /* engine.evaluate(ucis, depth) -> centipawns for the side to move. */
  async function analyseGame(movesText, color, engine, depth, onProgress) {
    var sans = CL.parseMoves(movesText);
    if (sans.length < 2) throw new Error('Game too short to analyse');
    var pos = CL.startPosition(), ucis = [], positions = [pos];
    for (var i = 0; i < sans.length; i++) {
      var m = CL.sanToMove(pos, sans[i]);
      if (!m) throw new Error('Could not read move ' + (i + 1) + ' (' + sans[i] + ')');
      ucis.push(CL.moveToUci(m));
      pos = CL.makeMove(pos, m);
      positions.push(pos);
    }
    var wp = [];
    for (var j = 0; j < positions.length; j++) {
      var p = positions[j], cp;
      if (CL.legalMoves(p).length === 0) {
        // game over on the board: mated side loses, otherwise stalemate
        cp = CL.inCheck(p) ? (p.turn === 'w' ? -10000 : 10000) : 0;
      } else {
        var side = await engine.evaluate(ucis.slice(0, j), depth);
        cp = p.turn === 'w' ? side : -side;
      }
      wp.push(winPercent(cp));
      if (onProgress) onProgress(j + 1, positions.length);
    }
    return gameAccuracy(wp, color);
  }

  /* ---------- move labels ----------
   * Follows the method Chesskit (chesskit.org) describes: win-percent loss bands, a "sacrifice"
   * test that replays the engine line, an only-good-move test against the best alternative line,
   * and forced / opening moves. Written from scratch for Chessr (no Chesskit code is used). */

  var PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  /* Catchy names, in display order. Index = the digit stored per ply. */
  var LABELS = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'forced', 'book', 'miss'];
  /* One character per ply: '0' + index (so index 10 is ':'). */
  function labelChar(l) { return String.fromCharCode(48 + LABELS.indexOf(l)); }

  function materialWhite(pos) {
    var s = 0;
    for (var i = 0; i < 64; i++) {
      var p = pos.board[i]; if (!p) continue;
      var v = PVAL[p.toLowerCase()] || 0;
      s += p === p.toUpperCase() ? v : -v;
    }
    return s;
  }
  function moveByUci(pos, u) {
    var ms = CL.legalMoves(pos);
    for (var i = 0; i < ms.length; i++) if (CL.moveToUci(ms[i]) === u) return ms[i];
    return null;
  }
  /* Plays the move and the engine's reply line (an even number of plies, stopping once the
   * captures have settled) and checks whether the mover ends up down material: a real sacrifice,
   * not a pawn trade. */
  function isSacrifice(pos, played, pv) {
    if (!pv || !pv.length) return false;
    var seq = [played].concat(pv);
    if (seq.length % 2) seq.pop();
    var start = materialWhite(pos), mover = pos.turn, q = pos, quiet = 1;
    var lost = { w: [], b: [] }; // pieces captured BY each side
    for (var i = 0; i < seq.length; i++) {
      var m = moveByUci(q, seq[i]);
      if (!m) return false;
      var victim = m.ep ? 'p' : (q.board[m.to] ? q.board[m.to].toLowerCase() : null);
      if (victim) { lost[q.turn].push(victim); quiet = 1; }
      else if (--quiet < 0) break;
      q = CL.makeMove(q, m);
    }
    var a = lost.w.slice(), b = lost.b.slice();
    for (var k = a.length - 1; k >= 0; k--) { var x = b.indexOf(a[k]); if (x >= 0) { b.splice(x, 1); a.splice(k, 1); } }
    var onlyPawns = a.concat(b).every(function (p) { return p === 'p'; });
    if (onlyPawns && Math.abs(a.length - b.length) <= 1) return false;
    var diff = materialWhite(q) - start;
    return (mover === 'w' ? diff : -diff) < 0;
  }

  /* c: before/after = mover's win % before and after the move; alt = mover's win % for the best
   * line that is NOT the played move (null if none); flags: forced, book, isBest, sac, recapture. */
  function classifyMove(c) {
    if (c.forced) return 'forced';
    var delta = c.after - c.before; // negative = the move cost something
    var losingOrEasy = c.alt === null || c.after < 50 || c.alt > 97;
    if (c.book && delta >= -2) return 'book';
    if (c.alt !== null && delta >= -2 && c.sac && !losingOrEasy) return 'brilliant';
    if (c.alt !== null && delta >= -2 && !c.recapture && !losingOrEasy) {
      var turned = delta > 10 && ((c.before < 50 && c.after > 50) || (c.before > 50 && c.after < 50));
      if (turned || c.after - c.alt > 10) return 'great';
    }
    if (c.isBest) return 'best';
    if (delta < -10 && c.oppLoss >= 10 && c.after >= 30) return 'miss';
    if (delta < -20) return 'blunder';
    if (delta < -10) return 'mistake';
    if (delta < -5) return 'inaccuracy';
    if (delta < -2) return 'good';
    return 'excellent';
  }

  /* Estimated playing strength from average centipawn loss (the public Lichess-forum formula
   * 3100 * e^(-0.01 * ACPL)), pulled toward the player's rating when it is known. */
  function eloFromAcpl(acpl, rating) {
    var raw = 3100 * Math.exp(-0.01 * acpl);
    if (!rating) return raw;
    var expected = -100 * Math.log(Math.min(rating, 3100) / 3100);
    var d = acpl - expected;
    return d >= 0 ? rating * Math.exp(-0.005 * d) : rating * Math.exp(0.005 * -d);
  }
  function estimateRatings(cps, wRating, bRating) {
    var c = cps.map(function (x) { return clamp(x, -1000, 1000); });
    var lw = 0, lb = 0, nw = 0, nb = 0;
    for (var i = 1; i < c.length; i++) {
      if (i % 2 === 1) { lw += Math.min(Math.max(0, c[i - 1] - c[i]), 1000); nw++; }
      else { lb += Math.min(Math.max(0, c[i] - c[i - 1]), 1000); nb++; }
    }
    if (!nw || !nb) return null;
    return { w: Math.round(eloFromAcpl(lw / nw, wRating || bRating)), b: Math.round(eloFromAcpl(lb / nb, bRating || wRating)),
             acplW: Math.round(lw / nw), acplB: Math.round(lb / nb) };
  }

  /* Analyses every position (best move, score, 2nd line) and returns both sides' accuracy and
   * estimated rating, a label per ply and the label counts for `color`. */
  async function analyseGameFull(movesText, color, engine, depth, onProgress, ratings) {
    var sans = CL.parseMoves(movesText);
    if (sans.length < 2) throw new Error('Game too short to analyse');
    var pos = CL.startPosition(), ucis = [], playedSans = [], positions = [pos];
    for (var i = 0; i < sans.length; i++) {
      var m = CL.sanToMove(pos, sans[i]);
      if (!m) throw new Error('Could not read move ' + (i + 1) + ' (' + sans[i] + ')');
      ucis.push(CL.moveToUci(m));
      playedSans.push(CL.moveToSan(pos, m));
      pos = CL.makeMove(pos, m);
      positions.push(pos);
    }
    var wp = [], info = [];
    for (var j = 0; j < positions.length; j++) {
      var p = positions[j], res;
      if (CL.legalMoves(p).length === 0) {
        var cpT = CL.inCheck(p) ? (p.turn === 'w' ? -10000 : 10000) : 0;
        res = { cp: cpT, best: null, pv: [], cp2: null, pv2: null, terminal: true };
      } else {
        var r = await engine.analyse(ucis.slice(0, j), depth, 2);
        var sign = p.turn === 'w' ? 1 : -1;
        res = { cp: sign * r.cp, best: r.best, pv: r.pv || [], cp2: r.cp2 === null || r.cp2 === undefined ? null : sign * r.cp2,
                pv2: r.pv2 || null };
      }
      wp.push(winPercent(res.cp));
      info.push(res);
      if (onProgress) onProgress(j + 1, positions.length);
    }
    var counts = {};
    LABELS.forEach(function (l) { counts[l] = 0; });
    var labels = '';
    for (var k = 0; k < ucis.length; k++) {
      var mover = k % 2 === 0 ? 'w' : 'b';
      var mine = function (x) { return mover === 'w' ? x : 100 - x; };
      var before = info[k], after = info[k + 1];
      // best line that is not the move that was played
      var altCp = null;
      if (before.best && before.best !== ucis[k]) altCp = before.cp;
      else if (before.cp2 !== null) altCp = before.cp2;
      var recapture = false;
      if (k > 0 && ucis[k - 1].slice(2, 4) === ucis[k].slice(2, 4)) {
        recapture = !!positions[k - 1].board[CL.sqIndex(ucis[k - 1].slice(2, 4))];
      }
      var label = classifyMove({
        before: mine(wp[k]), after: mine(wp[k + 1]), alt: altCp === null ? null : mine(winPercent(altCp)),
        forced: CL.legalMoves(positions[k]).length === 1,
        book: k < 8,
        isBest: before.best === ucis[k] || (after.terminal && after.cp !== 0),
        sac: !after.terminal && isSacrifice(positions[k], ucis[k], after.pv),
        recapture: recapture,
        oppLoss: k > 0 ? Math.max(0, (mover === 'w' ? 100 - wp[k - 1] : wp[k - 1]) - (mover === 'w' ? 100 - wp[k] : wp[k])) : 0
      });
      labels += labelChar(label);
      if (mover === color) counts[label]++;
    }
    var rt = ratings || {};
    var est = estimateRatings(info.map(function (x) { return x.cp; }), rt.w, rt.b);
    return {
      accuracy: gameAccuracy(wp, color),
      accuracies: { w: gameAccuracy(wp, 'w'), b: gameAccuracy(wp, 'b') },
      counts: counts,
      rating: est,
      detail: { m: ucis, s: playedSans, l: labels, e: info.map(function (x) { return Math.round(x.cp); }),
                b: info.map(function (x) { return x.best || ''; }), r: est }
    };
  }
  function CL_sq(name) { return (name.charCodeAt(1) - 49) * 8 + (name.charCodeAt(0) - 97); }

  return { winPercent: winPercent, moveAccuracy: moveAccuracy, gameAccuracy: gameAccuracy, analyseGame: analyseGame,
           analyseGameFull: analyseGameFull, classifyMove: classifyMove, LABELS: LABELS, isSacrifice: isSacrifice,
           estimateRatings: estimateRatings };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ChessrAccuracy;
