/* UciEngine: talks to a Stockfish web worker using the standard UCI text
 * protocol. Only ever asked about finished games' positions. */
function UciEngine(worker) {
  var self = this;
  this.w = worker;
  this.handler = null;
  this.chain = Promise.resolve();
  worker.onmessage = function (e) {
    var line = typeof e.data === 'string' ? e.data : String(e.data == null ? '' : e.data);
    if (self.handler) self.handler(line);
  };
}
UciEngine.prototype._wait = function (test, ms, what) {
  var self = this;
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { self.handler = null; reject(new Error('Engine timed out waiting for ' + what)); }, ms);
    self.handler = function (line) {
      if (test(line)) { clearTimeout(timer); self.handler = null; resolve(line); }
    };
  });
};
UciEngine.prototype.init = async function () {
  var p = this._wait(function (l) { return l.trim() === 'uciok'; }, 20000, 'uciok');
  this.w.postMessage('uci');
  await p;
  this.w.postMessage('setoption name Threads value 1');
  this.w.postMessage('setoption name Hash value 16');
  p = this._wait(function (l) { return l.trim() === 'readyok'; }, 20000, 'readyok');
  this.w.postMessage('isready');
  await p;
};
/* Full analysis: {cp, best, pv:[uci...], cp2} (cp from the side to move's view;
 * cp2 = score of the second-best line when multipv = 2, else null). */
UciEngine.prototype.analyse = function (ucis, depth, multipv) {
  var self = this;
  this.chain = this.chain.then(function () { return self._eval(ucis, depth, multipv || 1, true); });
  return this.chain;
};
/* Resolves to the score in centipawns from the side-to-move's point of view. */
UciEngine.prototype.evaluate = function (ucis, depth) {
  var self = this;
  this.chain = this.chain.then(function () { return self._eval(ucis, depth); });
  return this.chain;
};
/* Same as analyse, but from any position given as FEN (used by the free-play board). */
UciEngine.prototype.analyseFen = function (fen, depth, multipv, onInfo) {
  var self = this;
  this.chain = this.chain.catch(function () {}).then(function () {
    self.onInfo = onInfo || null;
    return self._eval(null, depth, multipv || 1, true, fen).then(function (r) { self.onInfo = null; return r; });
  });
  return this.chain;
};
/* Stops the current search (the pending promise still resolves with what was found). */
UciEngine.prototype.stop = function () { try { this.w.postMessage('stop'); } catch (e) {} };
UciEngine.prototype._eval = function (ucis, depth, multipv, full, fen) {
  var self = this, lines = {}, mp = multipv || 1;
  function toCp(kind, v) { return kind === 'cp' ? v : (v === 0 ? -10000 : (v > 0 ? 1 : -1) * (10000 - Math.min(Math.abs(v), 100) * 10)); }
  var done = new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { self.handler = null; reject(new Error('Engine timed out analysing a position')); }, 60000);
    self.handler = function (line) {
      if (line.indexOf('info ') === 0 && line.indexOf(' score ') > 0 && line.indexOf('bound') < 0) {
        var m = /score (cp|mate) (-?\d+)/.exec(line);
        if (m) {
          var k = /multipv (\d+)/.exec(line);
          var pv = / pv (.*)$/.exec(line);
          var dm = / depth (\d+)/.exec(line);
          lines[k ? parseInt(k[1], 10) : 1] = { cp: toCp(m[1], parseInt(m[2], 10)), mate: m[1] === 'mate' ? parseInt(m[2], 10) : null,
            pv: pv ? pv[1].trim().split(/\s+/) : [], depth: dm ? +dm[1] : 0 };
          if (self.onInfo && (!k || k[1] === '1')) self.onInfo(lines[1]);
        }
      } else if (line.indexOf('bestmove') === 0) {
        clearTimeout(timer); self.handler = null;
        var l1 = lines[1] || { cp: 0, pv: [] };
        if (!full) return resolve(l1.cp);
        var bm = /^bestmove (\S+)/.exec(line);
        resolve({ cp: l1.cp, mate: l1.mate, best: bm && bm[1] !== '(none)' ? bm[1] : null, pv: l1.pv, depth: l1.depth,
          cp2: lines[2] ? lines[2].cp : null, pv2: lines[2] ? lines[2].pv : null });
      }
    };
  });
  this.w.postMessage('setoption name MultiPV value ' + mp);
  this.w.postMessage(fen ? 'position fen ' + fen : 'position startpos' + (ucis.length ? ' moves ' + ucis.join(' ') : ''));
  this.w.postMessage('go depth ' + depth);
  return done;
};
UciEngine.prototype.quit = function () { try { this.w.postMessage('quit'); } catch (e) {} if (this.w.terminate) this.w.terminate(); };
if (typeof module !== 'undefined' && module.exports) module.exports = UciEngine;
