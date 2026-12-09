/* Chessr core logic. Shared by the popup and the background worker.
 * No dependencies. Only talks to the public chess.com and lichess APIs. */
var Chessr = (function () {
  // A session = games where no gap between two games is longer than this.
  var SESSION_GAP_MS = 60 * 60 * 1000;
  var DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

  var DEFAULTS = {
    accounts: [],            // [{ site: 'chess.com' | 'lichess', name: string, active: bool }]
    engineOn: true, depth: 12, analysis: 'auto', accSource: 'site',
    pauseMin: 60, formats: { bullet: true, blitz: true, rapid: true }, ratedOnly: true, eloMode: 'perFormat',
    theme: 'system', badge: true, boardTheme: 'chessr', coords: true, sound: true, soundVol: 'med',
    stopLoss: 50, breakGames: 0, breakMin: 90, breakLosses: 3, goals: {}
  };

  function withDefaults(s) {
    s = s || {};
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) { out[k] = s[k] === undefined ? DEFAULTS[k] : s[k]; });
    out.formats = Object.assign({}, DEFAULTS.formats, s.formats || {});
    out.goals = Object.assign({}, s.goals || {});
    // older versions stored one username per site
    if ((!s.accounts || !s.accounts.length) && (s.chesscomUser || s.lichessUser)) {
      out.accounts = [];
      if (s.chesscomUser) out.accounts.push({ site: 'chess.com', name: s.chesscomUser.trim(), active: true });
      if (s.lichessUser) out.accounts.push({ site: 'lichess', name: s.lichessUser.trim(), active: true });
    }
    out.accounts = out.accounts.filter(function (a) { return a && a.name; }).map(function (a) {
      return { site: a.site, name: String(a.name).trim(), active: a.active !== false };
    });
    return out;
  }

  function loadSettings() {
    return new Promise(function (resolve) {
      chrome.storage.local.get(['settings', 'chesscomUser', 'lichessUser', 'engineOn'], function (s) {
        var raw = s.settings || { chesscomUser: s.chesscomUser, lichessUser: s.lichessUser, engineOn: s.engineOn };
        resolve(withDefaults(raw));
      });
    });
  }

  function saveSettings(settings) {
    return new Promise(function (resolve) { chrome.storage.local.set({ settings: withDefaults(settings) }, resolve); });
  }

  function activeAccounts(settings) { return settings.accounts.filter(function (a) { return a.active; }); }

  /* ---------- Stockfish estimates cache (written by the engine page) ---------- */

  var ACC = 'acc5:'; // bump when the analysis format changes so games are analysed again
  function gameKey(g) { return g.site + '|' + g.id; }

  function loadAccuracyCache() {
    // newer Chrome can list keys without reading the (large) game history
    if (chrome.storage.local.getKeys) {
      return chrome.storage.local.getKeys().then(function (keys) {
        var ks = keys.filter(function (k) { return k.indexOf(ACC) === 0; });
        return ks.length ? new Promise(function (r) { chrome.storage.local.get(ks, r); }) : {};
      }).then(function (all) {
        var out = {};
        Object.keys(all || {}).forEach(function (k) { out[k.slice(ACC.length)] = all[k]; });
        return out;
      });
    }
    return new Promise(function (resolve) {
      chrome.storage.local.get(null, function (all) {
        var out = {};
        Object.keys(all || {}).forEach(function (k) { if (k.indexOf(ACC) === 0) out[k.slice(ACC.length)] = all[k]; });
        resolve(out);
      });
    });
  }

  /* ---------- time controls ---------- */

  function fmtOf(cls) {
    if (cls === 'bullet' || cls === 'ultraBullet') return 'bullet';
    if (cls === 'blitz') return 'blitz';
    if (cls === 'rapid' || cls === 'classical') return 'rapid';
    return null;
  }
  function tcLabel(initialSec, incSec) {
    if (typeof initialSec !== 'number' || isNaN(initialSec)) return '';
    var base = initialSec < 60 ? (initialSec === 30 ? '\u00bd' : initialSec + 's') : String(Math.round(initialSec / 60));
    return base + (incSec ? '+' + incSec : '');
  }

  /* ---------- openings ---------- */

  function pgnTag(pgn, tag) {
    if (!pgn) return null;
    var m = new RegExp('\\[' + tag + ' "([^"]*)"\\]').exec(pgn);
    return m && m[1] && m[1] !== '?' ? m[1] : null;
  }
  /* chess.com gives an opening page URL such as
   * .../openings/Italian-Game-Two-Knights-Defense-Modern-Bishops-Opening-5.d3
   * The name is the slug up to the first move number. */
  function openingFromUrl(url) {
    if (!url) return null;
    var slug = String(url).split('?')[0].split('/').pop();
    try { slug = decodeURIComponent(slug); } catch (e) { /* keep as is */ }
    slug = slug.replace(/-\d+\..*$/, '').replace(/-?\.{3}.*$/, '').replace(/-with-\d.*$/, '');
    var name = slug.replace(/Caro-Kann/g, 'Caro\u2010Kann').replace(/-/g, ' ').replace(/\s+/g, ' ').trim().replace(/\u2010/g, '-');
    name = name.replace(/\bQueens\b/g, 'Queen\u2019s').replace(/\bKings\b/g, 'King\u2019s').replace(/\bBishops\b/g, 'Bishop\u2019s')
      .replace(/\bAlekhines\b/g, 'Alekhine\u2019s').replace(/\bPetrovs\b/g, 'Petrov\u2019s').replace(/\bBirds\b/g, 'Bird\u2019s');
    // chess.com slugs have no colon: put one after the opening family, as Lichess does
    var fam = openingFamily(name);
    if (fam && name.length > fam.length) name = fam + ': ' + name.slice(fam.length).trim();
    return name || null;
  }
  /* Older stored chess.com games have no opening field yet: read it from their PGN. */
  function openingOf(g) {
    if (g.opening) return g.opening;
    if (g.site === 'chess.com' && g.movesText) return openingFromUrl(pgnTag(g.movesText, 'ECOUrl'));
    return null;
  }
  /* Family = the part before the first colon or variation word, so stats group sensibly. */
  function openingFamily(name) {
    if (!name) return null;
    var n = name.split(':')[0].split(',')[0];
    var m = /^(.*?\b(Opening|Defense|Defence|Game|Gambit|Attack|System|Countergambit))\b/.exec(n);
    return (m ? m[1] : n).trim();
  }

  /* ---------- chess.com ---------- */

  function normalizeChessCom(raw, username, opts) {
    opts = opts || {};
    var u = username.toLowerCase();
    var out = [];
    raw.forEach(function (g) {
      if ((opts.ratedOnly !== false && !g.rated) || g.rules !== 'chess' || g.time_class === 'daily') return;
      var whiteIsMe = g.white.username.toLowerCase() === u;
      var blackIsMe = g.black.username.toLowerCase() === u;
      if (!whiteIsMe && !blackIsMe) return;
      var me = whiteIsMe ? g.white : g.black;
      var outcome = me.result === 'win' ? 'W' : (DRAWS.has(me.result) ? 'D' : 'L');
      var acc = g.accuracies && typeof g.accuracies[whiteIsMe ? 'white' : 'black'] === 'number' ? g.accuracies[whiteIsMe ? 'white' : 'black'] : null;
      var tcp = String(g.time_control || '').split('+');
      out.push({ site: 'chess.com', id: g.url, acct: 'chess.com|' + u, rated: !!g.rated, end: g.end_time * 1000, outcome: outcome, rating: me.rating, cls: g.time_class, fmt: fmtOf(g.time_class),
        tc: tcLabel(parseInt(tcp[0], 10), parseInt(tcp[1], 10) || 0), siteAcc: acc, accuracy: acc,
        opp: (whiteIsMe ? g.black : g.white).username, link: g.url, oppRating: (whiteIsMe ? g.black : g.white).rating,
        color: whiteIsMe ? 'w' : 'b', movesText: (g.pgn && (!g.initial_setup || g.initial_setup.indexOf('rnbqkbnr/pppppppp') === 0)) ? g.pgn : null,
        opening: openingFromUrl(g.eco || pgnTag(g.pgn, 'ECOUrl')), eco: pgnTag(g.pgn, 'ECO') });
    });
    out.sort(function (a, b) { return a.end - b.end; });
    // chess.com gives no rating change per game, so work it out from the
    // rating after this game minus the rating after the previous game in the
    // same time control. The first game we can see per time control has no
    // reference point, so its change is unknown (null).
    var last = {};
    out.forEach(function (g) {
      var prev = last[g.cls];
      g.delta = prev === undefined ? null : g.rating - prev;
      last[g.cls] = g.rating;
    });
    return out;
  }

  async function fetchChessCom(username, opts, monthsBack) {
    var now = new Date();
    // normally only the current month (one request); last month too on the first fetch / early in the month
    var back = monthsBack || (opts.full || now.getUTCDate() <= 2 ? [1, 0] : [0]);
    var months = back.map(function (k) { return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1)); });
    var raw = [];
    var found = false;
    for (var i = 0; i < months.length; i++) {
      var y = months[i].getUTCFullYear();
      var m = String(months[i].getUTCMonth() + 1).padStart(2, '0');
      var res = await fetch('https://api.chess.com/pub/player/' + encodeURIComponent(username.toLowerCase()) + '/games/' + y + '/' + m, { cache: 'no-cache' }); // revalidate so a game you just finished shows up
      if (res.status === 404) continue;
      if (!res.ok) throw new Error('chess.com returned ' + res.status);
      var data = await res.json();
      found = true;
      raw = raw.concat(data.games || []);
    }
    if (!found && !monthsBack) {
      var p = await fetch('https://api.chess.com/pub/player/' + encodeURIComponent(username.toLowerCase()));
      if (p.status === 404) throw new Error('chess.com user "' + username + '" not found');
    }
    return normalizeChessCom(raw, username, opts);
  }

  /* ---------- lichess ---------- */

  function normalizeLichess(raw, username, opts) {
    opts = opts || {};
    var u = username.toLowerCase();
    var out = [];
    raw.forEach(function (g) {
      if (g.variant && g.variant !== 'standard') return;
      if (g.status === 'aborted' || g.status === 'noStart') return;
      var w = g.players.white;
      var b = g.players.black;
      var whiteIsMe = !!(w.user && w.user.name.toLowerCase() === u);
      var blackIsMe = !!(b.user && b.user.name.toLowerCase() === u);
      if (!whiteIsMe && !blackIsMe) return;
      var me = whiteIsMe ? w : b;
      var outcome = !g.winner ? 'D' : ((g.winner === 'white') === whiteIsMe ? 'W' : 'L');
      var diff = typeof me.ratingDiff === 'number' ? me.ratingDiff : null;
      var acc = me.analysis && typeof me.analysis.accuracy === 'number' ? me.analysis.accuracy : (typeof me.accuracy === 'number' ? me.accuracy : null);
      out.push({
        site: 'lichess', id: g.id, acct: 'lichess|' + u, rated: g.rated !== false, end: g.lastMoveAt || g.createdAt, outcome: outcome,
        rating: typeof me.rating === 'number' ? me.rating + (diff || 0) : null, cls: g.speed, fmt: fmtOf(g.speed), tc: g.clock ? tcLabel(g.clock.initial, g.clock.increment) : '', delta: diff, siteAcc: acc, accuracy: acc,
        opp: ((whiteIsMe ? b : w).user || {}).name || 'Anonym', link: 'https://lichess.org/' + g.id, oppRating: (whiteIsMe ? b : w).rating,
        color: whiteIsMe ? 'w' : 'b', movesText: (g.moves && !g.initialFen) ? g.moves : null,
        opening: g.opening && g.opening.name ? g.opening.name : null, eco: g.opening && g.opening.eco ? g.opening.eco : null
      });
    });
    out.sort(function (a, b) { return a.end - b.end; });
    return out;
  }

  async function fetchLichess(username, opts, until) {
    opts = opts || {};
    var since = Date.now() - 48 * 60 * 60 * 1000;
    var url = 'https://lichess.org/api/games/user/' + encodeURIComponent(username) +
      (until ? '?until=' + until + '&max=100' : '?since=' + since + '&max=200') +
      (opts.ratedOnly === false ? '' : '&rated=true') + '&moves=true&tags=false&accuracy=true&opening=true';
    var res = await fetch(url, { headers: { Accept: 'application/x-ndjson' }, cache: 'no-cache' });
    if (res.status === 404) throw new Error('lichess user "' + username + '" not found');
    if (!res.ok) throw new Error('lichess returned ' + res.status);
    var text = await res.text();
    var raw = text.split('\n').filter(Boolean).map(function (line) { return JSON.parse(line); });
    return normalizeLichess(raw, username, opts);
  }

  /* ---------- session ---------- */

  function buildSession(games, now, gapMs) {
    now = now || Date.now();
    gapMs = gapMs || SESSION_GAP_MS;
    if (!games.length) return null;
    var sorted = games.slice().sort(function (a, b) { return a.end - b.end; });
    var start = sorted.length - 1;
    while (start > 0 && sorted[start].end - sorted[start - 1].end <= gapMs) start--;
    var s = sorted.slice(start);
    var lastEnd = s[s.length - 1].end;

    var w = 0, d = 0, l = 0, unknown = 0, cum = 0, accSum = 0, accCount = 0;
    var points = [{ n: 0, cum: 0, outcome: null }];
    var ratings = {};
    s.forEach(function (g, i) {
      if (g.outcome === 'W') w++; else if (g.outcome === 'D') d++; else l++;
      if (g.delta === null) unknown++; else cum += g.delta;
      if (typeof g.accuracy === 'number') { accSum += g.accuracy; accCount++; }
      points.push({ n: i + 1, cum: cum, outcome: g.outcome, site: g.site, game: g });
      var f = g.fmt || g.cls;
      var r = ratings[f] || (ratings[f] = { now: null, net: 0, games: 0 });
      r.games++; if (g.delta !== null && g.delta !== undefined) r.net += g.delta;
      if (typeof g.rating === 'number') r.now = g.rating;
    });
    return {
      games: s, w: w, d: d, l: l, net: cum, unknown: unknown, points: points, ratings: ratings,
      avgAccuracy: accCount ? accSum / accCount : null, accCount: accCount,
      start: s[0].end, lastEnd: lastEnd, active: now - lastEnd <= gapMs
    };
  }

  /* ---------- saved history ----------
   * Every game Chessr has seen is kept in chrome.storage.local ('history'), so the games list can
   * go back days and weeks and the graph can show longer time ranges. */
  var HISTORY_MAX = 4000;
  function storageGet(keys) { return new Promise(function (r) { chrome.storage.local.get(keys, r); }); }
  function storageSet(o) { return new Promise(function (r) { chrome.storage.local.set(o, r); }); }

  async function loadHistory() {
    var o = await storageGet(['history', 'historyMeta']);
    return { games: o.history || {}, meta: o.historyMeta || {} };
  }
  /* chess.com has no per-game rating change: work it out from consecutive games per account and
   * time class, across everything stored. */
  function fixChessComDeltas(list) {
    var last = {};
    list.slice().sort(function (a, b) { return a.end - b.end; }).forEach(function (g) {
      if (g.site !== 'chess.com') return;
      var k = (g.acct || '') + '|' + g.cls, prev = last[k];
      g.delta = prev === undefined ? null : g.rating - prev;
      last[k] = g.rating;
    });
  }
  async function mergeHistory(hist, fresh) {
    // only write when something is new or changed: the history can be several MB
    var dirty = false;
    fresh.forEach(function (g) {
      var old = hist.games[gameKey(g)];
      if (!old || old.outcome !== g.outcome || old.siteAcc !== g.siteAcc || old.rating !== g.rating || (!old.opening && g.opening)) dirty = true;
      hist.games[gameKey(g)] = g;
    });
    var list = Object.keys(hist.games).map(function (k) { return hist.games[k]; });
    fixChessComDeltas(list);
    if (list.length > HISTORY_MAX) {
      list.sort(function (a, b) { return b.end - a.end; });
      list.slice(HISTORY_MAX).forEach(function (g) { delete hist.games[gameKey(g)]; });
    }
    // only plain data is stored (no analysis fields)
    var clean = {};
    Object.keys(hist.games).forEach(function (k) {
      var g = hist.games[k], c = {};
      ['site', 'id', 'acct', 'rated', 'end', 'outcome', 'rating', 'cls', 'fmt', 'tc', 'siteAcc', 'opp', 'link', 'oppRating', 'color', 'movesText', 'delta', 'opening', 'eco']
        .forEach(function (f) { if (g[f] !== undefined) c[f] = g[f]; });
      clean[k] = c;
    });
    hist.games = clean;
    if (dirty || hist.metaDirty) await storageSet({ history: clean, historyMeta: hist.meta });
  }

  function dayKey(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /* Daily streak: days in a row (ending today, or yesterday if nothing yet today) with a game. */
  function computeStreak(games, now, since) {
    now = now || Date.now();
    var days = {}, from = since ? dayKey(since) : '';
    // only days since Chessr started tracking count (older games are history, not a streak)
    games.forEach(function (g) { var k = dayKey(g.end); if (k >= from) days[k] = (days[k] || 0) + 1; });
    var d = new Date(now), count = 0, today = !!days[dayKey(now)];
    if (!today) d.setDate(d.getDate() - 1);
    while (days[dayKey(d.getTime())]) { count++; d.setDate(d.getDate() - 1); }
    var best = 0, run = 0, keys = Object.keys(days).sort(), prev = null;
    keys.forEach(function (k) {
      var t = new Date(k + 'T12:00:00').getTime();
      run = prev !== null && Math.round((t - prev) / 864e5) === 1 ? run + 1 : 1;
      best = Math.max(best, run); prev = t;
    });
    return { count: count, today: today, days: days, best: best, since: since || null };
  }

  function visibleGames(settings, hist, cache) {
    var accts = {};
    activeAccounts(settings).forEach(function (a) { accts[a.site + '|' + a.name.toLowerCase()] = true; });
    var games = Object.keys(hist.games).map(function (k) { return Object.assign({}, hist.games[k]); }).filter(function (g) {
      if (g.acct && !accts[g.acct]) return false;
      if (settings.ratedOnly && g.rated === false) return false;
      return g.fmt && settings.formats[g.fmt];
    });
    games.forEach(function (g) {
      if (!g.opening) g.opening = openingOf(g);
      if (!g.eco && g.site === 'chess.com') g.eco = pgnTag(g.movesText, 'ECO');
      g.accuracy = typeof g.siteAcc === 'number' ? g.siteAcc : null;
      var c = cache[gameKey(g)];
      g.failed = c === -1;
      if (c && typeof c === 'object') {
        g.counts = c.c || null; g.detail = c.d || null; g.accs = c.ac || null; g.estAcc = typeof c.a === 'number' ? c.a : null;
        g.est = c.r || (c.d && c.d.r) || null;
        var pickEst = settings.accSource === 'chessr' || typeof g.siteAcc !== 'number';
        if (pickEst && g.estAcc !== null) { g.accuracy = g.estAcc; g.estimated = true; }
      }
    });
    games.sort(function (a, b) { return a.end - b.end; });
    return games;
  }
  function pendingOf(g) {
    var mine = g.rating, opp = g.oppRating;
    return { key: gameKey(g), movesText: g.movesText, color: g.color,
             ratings: g.color === 'w' ? { w: mine, b: opp } : { w: opp, b: mine } };
  }

  /* Fetch from every active account, add to the saved history, and build the session.
   * Returns { session, all, streak, errors }. One account failing does not stop the others. */
  async function getSessionData(settings) {
    var accts = activeAccounts(settings);
    var hist = await loadHistory();
    var known = {};
    Object.keys(hist.games).forEach(function (k) { known[hist.games[k].acct] = true; });
    var results = await Promise.allSettled(accts.map(function (a) {
      // everything is stored; the rated filter is applied when showing
      var opts = { ratedOnly: false, full: !known[a.site + '|' + a.name.toLowerCase()] };
      return a.site === 'lichess' ? fetchLichess(a.name, opts) : fetchChessCom(a.name, opts);
    }));
    var fresh = [], errors = [];
    results.forEach(function (r) {
      if (r.status === 'fulfilled') fresh = fresh.concat(r.value);
      else errors.push(r.reason && r.reason.message ? r.reason.message : String(r.reason));
    });
    await mergeHistory(hist, fresh);
    return buildAll(settings, hist, errors);
  }
  async function buildAll(settings, hist, errors) {
    var cache = await loadAccuracyCache();
    var all = visibleGames(settings, hist, cache);
    var ts = (await storageGet('trackingSince')).trackingSince;
    if (!ts) { ts = Date.now(); await storageSet({ trackingSince: ts }); }
    var session = buildSession(all, undefined, settings.pauseMin * 60 * 1000);
    if (session) {
      session.latest = {};
      all.forEach(function (g) { if (g.fmt && typeof g.rating === 'number') session.latest[g.fmt] = g.rating; });
      var todo = session.games.filter(function (g) { return !g.detail && g.movesText && !g.failed; });
      session.estCount = session.games.filter(function (g) { return g.estimated; }).length;
      session.pendingAll = todo.map(pendingOf);
      session.pending = settings.analysis === 'manual' ? [] : session.pendingAll;
    }
    return { session: session, all: all, streak: computeStreak(all, undefined, ts), errors: errors || [], meta: hist.meta };
  }
  /* Same result as getSessionData but from what is stored (no network). */
  async function rebuild(settings) { return buildAll(settings, await loadHistory(), []); }
  /* Loads games older than everything stored (one chess.com month / 100 Lichess games per
   * account per call). Returns the same shape as getSessionData plus `added`. */
  async function loadOlder(settings) {
    var hist = await loadHistory(), fresh = [], errors = [];
    var accts = activeAccounts(settings);
    for (var i = 0; i < accts.length; i++) {
      var a = accts[i], tag = a.site + '|' + a.name.toLowerCase();
      try {
        if (a.site === 'lichess') {
          var oldest = Infinity;
          Object.keys(hist.games).forEach(function (k) { var g = hist.games[k]; if (g.acct === tag && g.end < oldest) oldest = g.end; });
          if (oldest === Infinity) oldest = Date.now();
          fresh = fresh.concat(await fetchLichess(a.name, { ratedOnly: false }, oldest - 1));
        } else {
          var back = (hist.meta[tag] && hist.meta[tag].monthsBack) || 1, got = [];
          for (var tries = 0; tries < 3 && !got.length; tries++) {
            back++;
            got = await fetchChessCom(a.name, { ratedOnly: false }, [back]);
          }
          hist.meta[tag] = { monthsBack: back }; hist.metaDirty = true;
          fresh = fresh.concat(got);
        }
      } catch (e) { errors.push(e && e.message ? e.message : String(e)); }
    }
    var before = Object.keys(hist.games).length;
    await mergeHistory(hist, fresh);
    var out = await buildAll(settings, hist, errors);
    out.added = Object.keys(hist.games).length - before;
    return out;
  }

  /* ---------- stats (time of day, weekday, after a loss, openings) ---------- */
  var BUCKETS = [['morning', 'Morning', 6, 12], ['afternoon', 'Afternoon', 12, 18], ['evening', 'Evening', 18, 24], ['night', 'Night', 0, 6]];
  function scoreOf(o) { return o === 'W' ? 1 : (o === 'D' ? 0.5 : 0); }
  function tally() { return { n: 0, w: 0, d: 0, l: 0, pts: 0, net: 0, acc: 0, accN: 0 }; }
  function addTo(t, g) {
    t.n++; t.pts += scoreOf(g.outcome);
    if (g.outcome === 'W') t.w++; else if (g.outcome === 'D') t.d++; else t.l++;
    if (typeof g.delta === 'number') t.net += g.delta;
    if (typeof g.accuracy === 'number') { t.acc += g.accuracy; t.accN++; }
  }
  function finish(t) { t.score = t.n ? t.pts / t.n : null; t.avgAcc = t.accN ? t.acc / t.accN : null; return t; }
  function median(a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }

  function statsOf(games, gapMs) {
    gapMs = gapMs || SESSION_GAP_MS;
    var list = games.slice().sort(function (a, b) { return a.end - b.end; });
    var total = tally(), hours = {}, days = [];
    BUCKETS.forEach(function (b) { hours[b[0]] = tally(); });
    for (var i = 0; i < 7; i++) days.push(tally());
    var afterLoss = tally(), afterWin = tally(), gapLoss = [], gapWin = [];
    var open = { w: {}, b: {} };
    list.forEach(function (g, i) {
      addTo(total, g);
      var d = new Date(g.end), hr = d.getHours();
      BUCKETS.forEach(function (b) { if (hr >= b[2] && hr < b[3]) addTo(hours[b[0]], g); });
      addTo(days[(d.getDay() + 6) % 7], g);
      var fam = openingFamily(g.opening);
      if (fam && g.color) { var o = open[g.color][fam] || (open[g.color][fam] = Object.assign(tally(), { name: fam })); addTo(o, g); }
      var prev = list[i - 1];
      if (prev && g.end - prev.end <= gapMs && prev.outcome !== 'D') {
        // the next game started roughly (end - previous end) after the last one; game length is unknown, so this is an upper bound
        if (prev.outcome === 'L') { addTo(afterLoss, g); gapLoss.push(g.end - prev.end); }
        else { addTo(afterWin, g); gapWin.push(g.end - prev.end); }
      }
    });
    function top(m) { return Object.keys(m).map(function (k) { return finish(m[k]); }).sort(function (a, b) { return b.n - a.n || b.score - a.score; }); }
    BUCKETS.forEach(function (b) { finish(hours[b[0]]); });
    days.forEach(finish);
    return {
      total: finish(total), buckets: BUCKETS.map(function (b) { return Object.assign(hours[b[0]], { key: b[0], label: b[1], from: b[2], to: b[3] }); }),
      days: days, afterLoss: finish(afterLoss), afterWin: finish(afterWin),
      gapAfterLoss: median(gapLoss), gapAfterWin: median(gapWin),
      openings: { w: top(open.w), b: top(open.b) }
    };
  }

  /* ---------- PGN export ----------
   * With an analysis: moves get NAGs (!!, !, ?!, ?, ??), an eval comment and the best move after mistakes. */
  var PGN_LABELS = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'forced', 'book', 'miss'];
  var NAG = { brilliant: '$3', great: '$1', inaccuracy: '$6', mistake: '$2', blunder: '$4', miss: '$2' };
  var LNAME = { brilliant: 'Brilliant', great: 'Great move', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder', miss: 'Miss' };
  function pgnDate(ms) { var d = new Date(ms); return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0'); }
  function pgnEsc(v) { return String(v === null || v === undefined || v === '' ? '?' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
  function evalStr(cp) {
    if (cp >= 9000 || cp <= -9000) { var n = Math.max(1, Math.ceil((10000 - Math.abs(cp)) / 20)); return '#' + (cp > 0 ? '' : '-') + n; }
    return (cp / 100).toFixed(2);
  }
  function resultOf(g) { if (g.outcome === 'D') return '1/2-1/2'; var whiteWon = (g.outcome === 'W') === (g.color === 'w'); return whiteWon ? '1-0' : '0-1'; }
  function toPgn(g, myName) {
    var CLx = typeof ChessLite !== 'undefined' ? ChessLite : null;
    var me = myName || 'You', opp = g.opp || '?';
    var myRating = typeof g.delta === 'number' && typeof g.rating === 'number' ? g.rating - g.delta : g.rating;
    var white = g.color === 'w' ? me : opp, black = g.color === 'w' ? opp : me;
    var res = resultOf(g);
    var fmtName = g.fmt ? g.fmt[0].toUpperCase() + g.fmt.slice(1) : 'Online';
    var tags = [
      ['Event', (g.rated === false ? 'Casual ' : 'Rated ') + fmtName + ' game'], ['Site', g.link || (g.site === 'lichess' ? 'lichess.org' : 'Chess.com')],
      ['Date', pgnDate(g.end)], ['Round', '-'], ['White', white], ['Black', black], ['Result', res],
      ['WhiteElo', g.color === 'w' ? myRating : g.oppRating], ['BlackElo', g.color === 'w' ? g.oppRating : myRating]
    ];
    if (g.eco) tags.push(['ECO', g.eco]);
    if (g.opening) tags.push(['Opening', g.opening]);
    if (g.detail) tags.push(['Annotator', 'Gambit (Stockfish)']);
    var head = tags.map(function (t) { return '[' + t[0] + ' "' + pgnEsc(t[1]) + '"]'; }).join('\n');
    var sans = g.detail ? g.detail.s : (CLx ? CLx.parseMoves(g.movesText || '') : []);
    var pos = CLx && g.detail ? CLx.startPosition() : null;
    var parts = [], prevCmt = false;
    sans.forEach(function (san, i) {
      // black's move needs its number again after a comment
      var tok = (i % 2 === 0 ? (i / 2 + 1) + '. ' : (prevCmt ? ((i + 1) / 2) + '... ' : '')) + san;
      prevCmt = false;
      if (g.detail) {
        var lab = PGN_LABELS[g.detail.l.charCodeAt(i) - 48];
        if (NAG[lab]) tok += ' ' + NAG[lab];
        var cmt = [];
        if (typeof g.detail.e[i + 1] === 'number') cmt.push('[%eval ' + evalStr(g.detail.e[i + 1]) + ']');
        if (LNAME[lab]) {
          var txt = LNAME[lab] + '.';
          var best = g.detail.b[i];
          if (pos && best && best !== g.detail.m[i] && lab !== 'brilliant' && lab !== 'great') {
            var bm = CLx.legalMoves(pos).filter(function (m) { return CLx.moveToUci(m) === best; })[0];
            if (bm) txt += ' Best was ' + CLx.moveToSan(pos, bm) + '.';
          }
          cmt.push(txt);
        }
        if (cmt.length) tok += ' {' + cmt.join(' ') + '}';
        if (pos) {
          var mv = CLx.legalMoves(pos).filter(function (m) { return CLx.moveToUci(m) === g.detail.m[i]; })[0];
          if (mv) pos = CLx.makeMove(pos, mv);
        }
        prevCmt = cmt.length > 0;
      }
      parts.push(tok);
    });
    // wrap near 80 characters, never inside a comment
    var lines = [], line = '';
    parts.concat([res]).forEach(function (w) {
      if (line && (line + ' ' + w).length > 80) { lines.push(line); line = w; } else line = line ? line + ' ' + w : w;
    });
    if (line) lines.push(line);
    return head + '\n\n' + lines.join('\n') + '\n';
  }

  var api = {
    SESSION_GAP_MS: SESSION_GAP_MS,
    loadSettings: loadSettings, saveSettings: saveSettings, withDefaults: withDefaults, activeAccounts: activeAccounts, DEFAULTS: DEFAULTS,
    fmtOf: fmtOf, tcLabel: tcLabel,
    normalizeChessCom: normalizeChessCom, normalizeLichess: normalizeLichess,
    buildSession: buildSession, getSessionData: getSessionData, gameKey: gameKey, ACC: ACC, loadOlder: loadOlder, rebuild: rebuild,
    computeStreak: computeStreak, dayKey: dayKey, statsOf: statsOf, toPgn: toPgn, openingOf: openingOf, openingFamily: openingFamily, openingFromUrl: openingFromUrl, pgnTag: pgnTag, pendingOf: pendingOf, fixChessComDeltas: fixChessComDeltas
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})();
