/* Runs the Stockfish web worker and works through finished games one at a time.
 * Results (one number per game) are saved to storage and shown in the popup. */
(function () {
  var DEPTH = 12; // overridden per request
  var CANDIDATES = ['stockfish.js', 'stockfish-19-lite-single.js', 'stockfish-18-lite-single.js',
    'stockfish-17.1-lite-single.js', 'stockfish-nnue-17-lite-single.js', 'stockfish-nnue-16-single.js'];
  var engine = null, queue = [], seen = {}, running = false, done = 0, total = 0;

  // Offscreen documents have no chrome.storage: report to the background worker, which saves.
  function setStatus(state, msg) {
    chrome.runtime.sendMessage({ target: 'background', type: 'status',
      status: { state: state, done: done, total: total, msg: msg || '', at: Date.now() } }, function () { void chrome.runtime.lastError; });
  }
  function saveResult(key, value) {
    return new Promise(function (res) {
      chrome.runtime.sendMessage({ target: 'background', type: 'result', key: key, value: value }, function () { void chrome.runtime.lastError; res(); });
    });
  }

  async function startEngine() {
    if (engine) return engine;
    var url = null, tried = [];
    for (var i = 0; i < CANDIDATES.length && !url; i++) {
      var u = chrome.runtime.getURL('engine/' + CANDIDATES[i]);
      try { var r = await fetch(u); if (r.ok) url = u; else tried.push(CANDIDATES[i] + ' (' + r.status + ')'); } catch (e) { tried.push(CANDIDATES[i]); }
    }
    if (!url) { var m = new Error('Looked in ' + chrome.runtime.getURL('engine/') + ' for: ' + tried.join(', ')); m.code = 'missing'; throw m; }
    var e = new UciEngine(new Worker(url));
    await e.init();
    engine = e;
    return e;
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        var g = queue.shift();
        setStatus('running');
        var eng = await startEngine();
        try {
          var r = await ChessrAccuracy.analyseGameFull(g.movesText, g.color, eng, g.depth || DEPTH, null, g.ratings);
          await saveResult(g.key, r.accuracy === null ? -1 : { a: r.accuracy, c: r.counts, ac: r.accuracies, d: r.detail, r: r.rating });
        } catch (err) {
          if (/timed out/.test(String(err && err.message))) { engine = null; try { eng.quit(); } catch (x) {} throw err; }
          await saveResult(g.key, -1); // unreadable game: remember, do not retry forever
        }
        done++;
      }
      setStatus('idle');
    } catch (err) {
      queue = []; seen = {};
      if (err && err.code === 'missing') setStatus('missing', err.message);
      else setStatus('error', String(err && err.message ? err.message : err));
    }
    running = false;
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || msg.target !== 'offscreen' || msg.type !== 'analyse') return;
    (msg.games || []).forEach(function (g) {
      if (seen[g.key]) return;
      seen[g.key] = true; g.depth = msg.depth || DEPTH; queue.push(g); total++;
    });
    sendResponse({ ok: true });
    run();
  });
})();
