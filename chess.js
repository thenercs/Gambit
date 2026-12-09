/* ChessLite: just enough chess to turn a finished game's moves (SAN, as the
 * sites give them) into the engine's move format (UCI). Pure functions, no
 * dependencies, never touches any web page. */
var ChessLite = (function () {
  var FILES = 'abcdefgh';
  var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  var KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  var KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  var ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  function sqName(s) { return FILES[s & 7] + ((s >> 3) + 1); }
  function sqIndex(n) { return (n.charCodeAt(1) - 49) * 8 + (n.charCodeAt(0) - 97); }
  function colorOf(p) { return p >= 'A' && p <= 'Z' ? 'w' : 'b'; }
  function other(c) { return c === 'w' ? 'b' : 'w'; }
  function at(b, r, f) { return (r < 0 || r > 7 || f < 0 || f > 7) ? undefined : b[r * 8 + f]; }

  function fromFen(fen) {
    var p = fen.trim().split(/\s+/);
    var board = [];
    for (var i = 0; i < 64; i++) board.push(null);
    var rows = p[0].split('/');
    for (var i2 = 0; i2 < 8; i2++) {
      var r = 7 - i2, f = 0;
      for (var k = 0; k < rows[i2].length; k++) {
        var ch = rows[i2][k];
        if (ch >= '1' && ch <= '8') f += +ch; else { board[r * 8 + f] = ch; f++; }
      }
    }
    return { board: board, turn: p[1] || 'w', castling: (p[2] && p[2] !== '-') ? p[2] : '', ep: (p[3] && p[3] !== '-') ? sqIndex(p[3]) : -1 };
  }
  function startPosition() { return fromFen(START_FEN); }
  function toFen(pos) {
    var rows = [];
    for (var r = 7; r >= 0; r--) {
      var row = '', e = 0;
      for (var f = 0; f < 8; f++) { var p = pos.board[r * 8 + f]; if (!p) e++; else { if (e) { row += e; e = 0; } row += p; } }
      if (e) row += e; rows.push(row);
    }
    return rows.join('/') + ' ' + pos.turn + ' ' + (pos.castling || '-') + ' ' + (pos.ep >= 0 ? sqName(pos.ep) : '-') + ' 0 1';
  }

  function attacked(pos, sq, by) {
    var b = pos.board, r = sq >> 3, f = sq & 7, i, d, rr, ff, p;
    var dr = by === 'w' ? -1 : 1;
    var pawn = by === 'w' ? 'P' : 'p', N = by === 'w' ? 'N' : 'n', K = by === 'w' ? 'K' : 'k';
    var B = by === 'w' ? 'B' : 'b', R = by === 'w' ? 'R' : 'r', Q = by === 'w' ? 'Q' : 'q';
    if (at(b, r + dr, f - 1) === pawn || at(b, r + dr, f + 1) === pawn) return true;
    for (i = 0; i < 8; i++) {
      if (at(b, r + KN[i][0], f + KN[i][1]) === N) return true;
      if (at(b, r + KG[i][0], f + KG[i][1]) === K) return true;
    }
    for (i = 0; i < 4; i++) {
      d = DIAG[i]; rr = r + d[0]; ff = f + d[1];
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        p = b[rr * 8 + ff];
        if (p) { if (p === B || p === Q) return true; break; }
        rr += d[0]; ff += d[1];
      }
      d = ORTH[i]; rr = r + d[0]; ff = f + d[1];
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        p = b[rr * 8 + ff];
        if (p) { if (p === R || p === Q) return true; break; }
        rr += d[0]; ff += d[1];
      }
    }
    return false;
  }

  function mk(from, to, piece, promo, cap, ep, castle) {
    return { from: from, to: to, piece: piece, promo: promo, cap: cap, ep: ep, castle: castle };
  }

  function genPseudo(pos) {
    var b = pos.board, us = pos.turn, them = other(us), moves = [];
    for (var s = 0; s < 64; s++) {
      var p = b[s];
      if (!p || colorOf(p) !== us) continue;
      var t = p.toLowerCase(), r = s >> 3, f = s & 7, i, d, rr, ff, tp;
      if (t === 'p') {
        var dir = us === 'w' ? 1 : -1, startR = us === 'w' ? 1 : 6, promR = us === 'w' ? 7 : 0, r1 = r + dir;
        var addPawn = function (to, cap) {
          if ((to >> 3) === promR) { ['q', 'r', 'b', 'n'].forEach(function (x) { moves.push(mk(s, to, p, x, cap, false, 0)); }); }
          else moves.push(mk(s, to, p, '', cap, false, 0));
        };
        if (r1 >= 0 && r1 <= 7) {
          if (!b[r1 * 8 + f]) {
            addPawn(r1 * 8 + f, false);
            if (r === startR && !b[(r + 2 * dir) * 8 + f]) moves.push(mk(s, (r + 2 * dir) * 8 + f, p, '', false, false, 0));
          }
          for (var df = -1; df <= 1; df += 2) {
            ff = f + df;
            if (ff < 0 || ff > 7) continue;
            var target = r1 * 8 + ff; tp = b[target];
            if (tp && colorOf(tp) === them) addPawn(target, true);
            else if (!tp && target === pos.ep) moves.push(mk(s, target, p, '', true, true, 0));
          }
        }
      } else if (t === 'n' || t === 'k') {
        var offs = t === 'n' ? KN : KG;
        for (i = 0; i < 8; i++) {
          rr = r + offs[i][0]; ff = f + offs[i][1];
          if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
          tp = b[rr * 8 + ff];
          if (!tp || colorOf(tp) === them) moves.push(mk(s, rr * 8 + ff, p, '', !!tp, false, 0));
        }
        if (t === 'k') {
          if (us === 'w' && s === 4) {
            if (pos.castling.indexOf('K') >= 0 && b[7] === 'R' && !b[5] && !b[6] &&
                !attacked(pos, 4, 'b') && !attacked(pos, 5, 'b') && !attacked(pos, 6, 'b')) moves.push(mk(4, 6, p, '', false, false, 'K'));
            if (pos.castling.indexOf('Q') >= 0 && b[0] === 'R' && !b[1] && !b[2] && !b[3] &&
                !attacked(pos, 4, 'b') && !attacked(pos, 3, 'b') && !attacked(pos, 2, 'b')) moves.push(mk(4, 2, p, '', false, false, 'Q'));
          } else if (us === 'b' && s === 60) {
            if (pos.castling.indexOf('k') >= 0 && b[63] === 'r' && !b[61] && !b[62] &&
                !attacked(pos, 60, 'w') && !attacked(pos, 61, 'w') && !attacked(pos, 62, 'w')) moves.push(mk(60, 62, p, '', false, false, 'K'));
            if (pos.castling.indexOf('q') >= 0 && b[56] === 'r' && !b[57] && !b[58] && !b[59] &&
                !attacked(pos, 60, 'w') && !attacked(pos, 59, 'w') && !attacked(pos, 58, 'w')) moves.push(mk(60, 58, p, '', false, false, 'Q'));
          }
        }
      } else {
        var dirs = t === 'b' ? DIAG : (t === 'r' ? ORTH : DIAG.concat(ORTH));
        for (i = 0; i < dirs.length; i++) {
          d = dirs[i]; rr = r + d[0]; ff = f + d[1];
          while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
            tp = b[rr * 8 + ff];
            if (!tp) moves.push(mk(s, rr * 8 + ff, p, '', false, false, 0));
            else { if (colorOf(tp) === them) moves.push(mk(s, rr * 8 + ff, p, '', true, false, 0)); break; }
            rr += d[0]; ff += d[1];
          }
        }
      }
    }
    return moves;
  }

  function makeMove(pos, m) {
    var b = pos.board.slice(), us = pos.turn, p = b[m.from];
    b[m.from] = null;
    if (m.ep) b[m.to + (us === 'w' ? -8 : 8)] = null;
    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : p;
    if (m.castle === 'K') { if (us === 'w') { b[7] = null; b[5] = 'R'; } else { b[63] = null; b[61] = 'r'; } }
    else if (m.castle === 'Q') { if (us === 'w') { b[0] = null; b[3] = 'R'; } else { b[56] = null; b[59] = 'r'; } }
    var c = pos.castling;
    if (p === 'K') c = c.replace('K', '').replace('Q', '');
    if (p === 'k') c = c.replace('k', '').replace('q', '');
    if (m.from === 0 || m.to === 0) c = c.replace('Q', '');
    if (m.from === 7 || m.to === 7) c = c.replace('K', '');
    if (m.from === 56 || m.to === 56) c = c.replace('q', '');
    if (m.from === 63 || m.to === 63) c = c.replace('k', '');
    var ep = (p.toLowerCase() === 'p' && Math.abs(m.to - m.from) === 16) ? (m.from + m.to) / 2 : -1;
    return { board: b, turn: other(us), castling: c, ep: ep };
  }

  function kingSq(pos, color) {
    var k = color === 'w' ? 'K' : 'k';
    for (var i = 0; i < 64; i++) if (pos.board[i] === k) return i;
    return -1;
  }
  function inCheck(pos) { return attacked(pos, kingSq(pos, pos.turn), other(pos.turn)); }

  function legalMoves(pos) {
    var us = pos.turn;
    return genPseudo(pos).filter(function (m) {
      var np = makeMove(pos, m);
      return !attacked(np, kingSq(np, us), other(us));
    });
  }

  function perft(pos, depth) {
    if (depth === 0) return 1;
    var ms = legalMoves(pos), n = 0;
    for (var i = 0; i < ms.length; i++) n += depth === 1 ? 1 : perft(makeMove(pos, ms[i]), depth - 1);
    return n;
  }

  function moveToUci(m) { return sqName(m.from) + sqName(m.to) + (m.promo || ''); }

  function moveToSan(pos, m) {
    var t = m.piece.toLowerCase(), s;
    if (m.castle) s = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else {
      s = '';
      if (t === 'p') {
        if (m.cap) s += FILES[m.from & 7];
      } else {
        s += t.toUpperCase();
        var same = legalMoves(pos).filter(function (o) { return o.piece === m.piece && o.to === m.to && o.from !== m.from; });
        if (same.length) {
          var sameFile = same.some(function (o) { return (o.from & 7) === (m.from & 7); });
          var sameRank = same.some(function (o) { return (o.from >> 3) === (m.from >> 3); });
          if (!sameFile) s += FILES[m.from & 7];
          else if (!sameRank) s += ((m.from >> 3) + 1);
          else s += sqName(m.from);
        }
      }
      if (m.cap) s += 'x';
      s += sqName(m.to);
      if (m.promo) s += '=' + m.promo.toUpperCase();
    }
    var next = makeMove(pos, m);
    if (inCheck(next)) s += legalMoves(next).length ? '+' : '#';
    return s;
  }

  function sanToMove(pos, san) {
    var s = san.replace(/[+#!?]+$/g, '').replace(/\s+/g, '');
    var legal = legalMoves(pos);
    if (/^[O0]-[O0](-[O0])?$/.test(s)) {
      var kind = s.length >= 5 ? 'Q' : 'K';
      for (var i = 0; i < legal.length; i++) if (legal[i].castle === kind) return legal[i];
      return null;
    }
    var m = /^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(?:=?([QRBNqrbn]))?$/.exec(s);
    if (!m) return null;
    var piece = m[1] || 'P', ff = m[2], rr = m[3], to = sqIndex(m[4]), promo = m[5] ? m[5].toLowerCase() : '';
    var c = legal.filter(function (x) {
      if (pos.board[x.from].toUpperCase() !== piece || x.to !== to) return false;
      if ((x.promo || '') !== promo) return false;
      if (ff && (x.from & 7) !== FILES.indexOf(ff)) return false;
      if (rr && (x.from >> 3) !== (+rr - 1)) return false;
      return true;
    });
    return c.length === 1 ? c[0] : null;
  }

  /* Pull the SAN moves out of a PGN (or a bare "e4 e5 Nf3" string). */
  function parseMoves(text) {
    var t = String(text || '');
    t = t.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
    t = t.replace(/^\s*\[.*\]\s*$/gm, ' ');
    var prev;
    do { prev = t; t = t.replace(/\([^()]*\)/g, ' '); } while (t !== prev);
    t = t.replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ');
    return t.split(/\s+/).filter(function (x) {
      return x && x !== '1-0' && x !== '0-1' && x !== '1/2-1/2' && x !== '*';
    });
  }

  return {
    START_FEN: START_FEN, fromFen: fromFen, startPosition: startPosition, legalMoves: legalMoves,
    makeMove: makeMove, inCheck: inCheck, perft: perft, sanToMove: sanToMove, moveToUci: moveToUci, moveToSan: moveToSan,
    parseMoves: parseMoves, sqName: sqName, sqIndex: sqIndex, toFen: toFen
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ChessLite;
