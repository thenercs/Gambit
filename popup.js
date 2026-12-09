/* Gambit popup: login, home, session overview, latest games, analysis board, settings. */
(function () {
  'use strict';
  var A = ChessrArt, ICON = A.ICON, CL = ChessLite;
  var $bar = document.getElementById('bar'), $view = document.getElementById('view'), $loader = document.getElementById('loader'), $layer = document.getElementById('layer');
  document.body.insertAdjacentHTML('afterbegin', A.DEFS);

  var BOARDS = { chessr: ['#EFE8D6', '#89A0B6'], sage: ['#E9ECDC', '#7A9C86'], ocean: ['#DCE6F0', '#5D7FA3'], sand: ['#EEE3CC', '#B08A5B'], slate: ['#C9CED6', '#4C5766'] };
  var LABELS = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'forced', 'book', 'miss'];
  var LEGEND = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder', 'forced'];
  var BAD = ['inaccuracy', 'mistake', 'miss', 'blunder'];
  var FORMATS = ['bullet', 'blitz', 'rapid'], FNAME = { bullet: 'Bullet', blitz: 'Blitz', rapid: 'Rapid' };
  var RANGES = [['session', 'Session'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']];
  var DAY = 864e5;

  var settings = null, data = { session: null, all: [], streak: null, errors: [] }, engineStatus = null;
  var stack = ['home'], reloadTimer = null, armedDelete = false, loginSite = 'chess.com', loginError = '';
  var ui = { gfmt: 'all', grange: 'session', from: null, to: null, zoom: null, gLimit: 60, older: '' };

  /* ---------- helpers ---------- */
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; }
  function icon(name, cls) { var s = h('span', cls || 'ico'); s.innerHTML = ICON[name]; return s; }
  function sgn(n) { return n > 0 ? '+' + n : (n < 0 ? '\u2212' + Math.abs(n) : '0'); }
  function cls3(n) { return n > 0 ? 'up' : (n < 0 ? 'down' : ''); }
  function hm(ms) { return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function dur(ms) { var m = Math.max(1, Math.round(ms / 6e4)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
  function ago(ms) { var m = Math.max(1, Math.round(ms / 6e4)); if (m < 60) return m + 'm'; var hh = Math.floor(m / 60); return hh < 24 ? hh + 'h' : Math.floor(hh / 24) + 'd'; }
  function outName(o) { return o === 'W' ? 'Win' : (o === 'L' ? 'Loss' : 'Draw'); }
  function outIcon(o) { return o === 'W' ? 'win' : (o === 'L' ? 'loss' : 'draw'); }
  function tcText(g) { return g.tc ? (/[s½]/.test(g.tc) || g.tc.indexOf('+') > 0 ? g.tc : g.tc + ' min') : FNAME[g.fmt] || ''; }
  function dayTitle(ms) {
    var k = Chessr.dayKey(ms), now = Date.now();
    if (k === Chessr.dayKey(now)) return 'Today';
    if (k === Chessr.dayKey(now - DAY)) return 'Yesterday';
    var d = new Date(ms), opts = { weekday: 'long', day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('en-GB', opts);
  }
  function reduced() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function applyTheme() {
    document.documentElement.dataset.theme = settings.theme;
    var b = BOARDS[settings.boardTheme] || BOARDS.chessr;
    document.documentElement.style.setProperty('--sq-l', b[0]); document.documentElement.style.setProperty('--sq-d', b[1]);
    Sfx.config(settings.sound !== false, { low: 0.3, med: 0.6, high: 1 }[settings.soundVol || 'med']);
  }
  // a soft tick for every button; actions with their own sound play it on top
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('button, .sw, select');
    if (t && !t.classList.contains('quiet')) Sfx.play(t.classList.contains('sw') ? 'toggle' : 'tap');
  }, true);
  // the right piece sound for a move from oldPos to newPos
  function moveSound(oldPos, newPos, castle) {
    if (!oldPos || !newPos) return;
    if (CL.inCheck(newPos)) { Sfx.play(CL.legalMoves(newPos).length ? 'check' : 'mate'); return; }
    var a = 0, b = 0; for (var i = 0; i < 64; i++) { if (oldPos.board[i]) a++; if (newPos.board[i]) b++; }
    Sfx.play(castle ? 'castle' : (b < a ? 'capture' : 'move'));
  }
  function save(patch) { Object.assign(settings, patch); applyTheme(); return Chessr.saveSettings(settings); }
  function current() { return stack[stack.length - 1]; }
  function nav(v) { closePop(); stack.push(v); render(true); }
  function back() {
    closePop(); var was = current();
    if (stack.length > 1) stack.pop();
    if (was === 'analysis') leaveAnalysis();
    if (was === 'train') leaveTrain();
    if (was === 'settings' && dirty) { dirty = false; render(true); load(true); return; }
    render(true);
  }
  function home() { closePop(); if (current() === 'analysis') leaveAnalysis(); if (current() === 'train') leaveTrain(); stack = ['home']; render(true); }
  function gameByKey(k) { for (var i = 0; i < data.all.length; i++) if (Chessr.gameKey(data.all[i]) === k) return data.all[i]; return null; }
  function setLoading(on) { $loader.hidden = !on; }
  function requestAnalysis(list) {
    if (!settings.engineOn || !list.length) return;
    chrome.runtime.sendMessage({ type: 'analyse', games: list.slice(0, 40), depth: settings.depth }, function () { void chrome.runtime.lastError; });
  }

  /* ---------- header ---------- */
  function tbtn(name, label, on, extra) {
    var b = h('button', 'tbtn' + (extra ? ' ' + extra : '')); b.title = label; b.setAttribute('aria-label', label); b.appendChild(icon(name));
    b.addEventListener('click', on); return b;
  }
  function renderBar() {
    $bar.textContent = '';
    var v = current();
    if (v === 'home' || v === 'login') {
      var who = h('button', 'who'); who.setAttribute('aria-label', 'Accounts');
      var lg = h('span', 'logo'); lg.innerHTML = A.LOGO; who.appendChild(lg);
      var acc = settings ? Chessr.activeAccounts(settings) : [], d = h('div');
      if (v === 'login' || !acc.length) { d.appendChild(h('b', '', 'Gambit')); d.appendChild(h('small', '', 'Chess Tilt Tracker')); }
      else {
        d.appendChild(h('b', 'raw', acc[0].name + (acc.length > 1 ? ' +' + (acc.length - 1) : '')));
        d.appendChild(h('small', 'raw', acc.map(function (a) { return a.site === 'lichess' ? 'Lichess' : 'Chess.com'; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' · ')));
      }
      who.appendChild(d);
      if (v === 'home') who.addEventListener('click', function () { nav('settings'); });
      $bar.appendChild(who);
      if (v === 'home') {
        $bar.appendChild(tbtn('analysis', 'Games and analysis', function () { nav('games'); }));
        $bar.appendChild(tbtn('refresh', 'Refresh', function () { load(true); }, 'spin'));
        $bar.appendChild(tbtn('gear', 'Settings', function () { nav('settings'); }));
      }
      return;
    }
    $bar.appendChild(tbtn('back', 'Back', back, 'back'));
    var titles = { games: 'Latest games', session: 'Session', settings: 'Settings', stats: 'Your Stats', train: 'Train Your Mistakes' };
    var g = v === 'analysis' && an ? an.g : null;
    var tt = h('div', 'title' + (g ? ' two' : ''));
    if (titles[v]) tt.textContent = titles[v];
    else {
      var t1 = h('div', '', 'Vs '); t1.appendChild(h('span', 'raw', g ? g.opp : 'opponent')); tt.appendChild(t1);
      if (g && g.opening) { var t2 = h('small', 'opn', g.opening); t2.title = g.opening; tt.appendChild(t2); }
    }
    $bar.appendChild(tt);
    $bar.appendChild(h('span', 'spacer'));
    if (v === 'analysis' && an && (an.g.detail || an.g.movesText)) $bar.appendChild(tbtn('pgn', 'Export PGN', function (ev) { ev.stopPropagation(); openPgn(an.g); }));
    if (v === 'analysis' && an && an.g.detail) $bar.appendChild(tbtn('flip', 'Flip board', function () { an.flip = !an.flip; buildAnalysis(); }));
    if (v === 'session' && data.session) $bar.appendChild(tbtn('share', 'Share session recap', function (ev) { ev.stopPropagation(); openRecap(); }));
  }

  /* ---------- login ---------- */
  function renderLogin() {
    var w = h('div', 'login');
    var big = h('div', 'big'); big.innerHTML = A.LOGO; w.appendChild(big);
    w.appendChild(h('h2', '', 'Welcome to Gambit')); w.appendChild(h('p', '', 'Track your session and review your games.'));
    var sites = h('div', 'sites');
    [['chess.com', 'Chess.com', 'p'], ['lichess', 'Lichess', 'n']].forEach(function (s) {
      var b = h('button', 'site'); b.setAttribute('aria-pressed', String(loginSite === s[0]));
      var sv = A.el('svg', { viewBox: '0 0 100 100' }); sv.appendChild(A.piece(s[2], true, 0, 0, 100)); b.appendChild(sv); b.appendChild(h('span', 'raw', s[1]));
      b.addEventListener('click', function () { loginSite = s[0]; render(false); }); sites.appendChild(b);
    });
    w.appendChild(sites);
    var inp = h('input', 'field'); inp.placeholder = 'Username'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Username');
    w.appendChild(inp);
    var go = h('button', 'cta', 'Continue'); go.disabled = true; w.appendChild(go);
    var er = h('p', 'err', loginError); w.appendChild(er);
    inp.addEventListener('input', function () { go.disabled = !inp.value.trim(); });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && inp.value.trim()) go.click(); });
    go.addEventListener('click', async function () {
      var name = inp.value.trim(); go.disabled = true; go.textContent = 'Checking\u2026'; er.textContent = '';
      var probe = Object.assign({}, settings, { accounts: [{ site: loginSite, name: name, active: true }] });
      var res = await Chessr.getSessionData(probe);
      if (res.errors.length && !res.all.length) { loginError = res.errors[0]; go.textContent = 'Continue'; go.disabled = false; er.textContent = loginError; return; }
      loginError = '';
      await save({ accounts: settings.accounts.concat([{ site: loginSite, name: name, active: true }]) });
      stack = ['home']; load(true);
    });
    $view.appendChild(w); setTimeout(function () { inp.focus(); }, 60);
  }

  /* ---------- home ---------- */
  function renderHome() {
    var s = data.session, wrap = h('div', 'home');
    $view.appendChild(wrap);
    if (!data.all.length) {
      var e = h('div', 'empty'); e.appendChild(icon('analysis')); e.appendChild(h('div', '', 'No games found yet. Play a game and refresh.'));
      wrap.appendChild(e); errors(wrap); return;
    }
    // status + streak
    var sr = h('div', 'statusrow');
    var lv = h('span', 'live' + (s && s.active ? ' on' : '')); lv.appendChild(h('i'));
    lv.appendChild(h('span', '', s ? (s.active ? 'Live session \u00b7 ' + dur(s.lastEnd - s.start + 6e4) : 'Last session ended ' + ago(Date.now() - s.lastEnd) + ' ago') : 'No session'));
    sr.appendChild(lv);
    var st = data.streak || { count: 0 }, sb = h('button', 'streak' + (st.count ? '' : ' off'));
    sb.setAttribute('aria-label', st.count + '-day streak. Show streak days');
    sb.appendChild(icon(st.count ? 'flame' : 'flameOff')); sb.appendChild(h('span', '', String(st.count)));
    sb.addEventListener('click', function (ev) { ev.stopPropagation(); openStreak(); });
    sr.appendChild(sb); wrap.appendChild(sr);

    if (s) {
      // hero: session elo + W/D/L, session overview button
      var hero = h('div', 'card hero'), top = h('div', 'top'), l = h('div');
      l.appendChild(h('div', 'lbl', 'Session elo'));
      var big = h('div', 'big ' + (s.net > 0 ? 'up-t' : (s.net < 0 ? 'down-t' : '')), sgn(s.net)); l.appendChild(big);
      top.appendChild(l);
      var wld = h('div', 'wld');
      [['W', s.w, 'wins'], ['D', s.d, 'draws'], ['L', s.l, 'losses']].forEach(function (x) {
        var d = h('div'); d.setAttribute('role', 'img'); d.setAttribute('aria-label', x[1] + ' ' + x[2]); d.title = x[1] + ' ' + x[2];
        d.appendChild(icon(outIcon(x[0]))); d.appendChild(h('b', '', String(x[1]))); wld.appendChild(d);
      });
      top.appendChild(wld); hero.appendChild(top);
      var ov = h('button', 'rowbtn'); ov.appendChild(icon('overview'));
      var t = h('span'); t.appendChild(h('b', '', 'Session Overview'));
      ov.appendChild(t); ov.appendChild(icon('chevron', 'ico chev'));
      ov.addEventListener('click', function () { nav('session'); }); hero.appendChild(ov);
      wrap.appendChild(hero);
    }

    // ratings per format
    var fm = FORMATS.filter(function (f) { return settings.formats[f]; });
    if (settings.eloMode !== 'combined' && fm.length) {
      var rates = h('div', 'rates'); rates.style.gridTemplateColumns = 'repeat(' + fm.length + ', minmax(0, 1fr))';
      fm.forEach(function (f) {
        var d = s && s.ratings[f], latest = (d && d.now) || (s && s.latest && s.latest[f]) || latestRating(f);
        var tile = h('div', 'card rate' + (d ? '' : ' idle')); tile.title = FNAME[f] + (d ? ': ' + d.games + ' games this session' : ': not played this session');
        var hd = h('div', 'h'); hd.appendChild(icon(f)); hd.appendChild(h('span', '', FNAME[f])); tile.appendChild(hd);
        var v = h('div', 'v'); v.appendChild(h('b', '', latest ? String(latest) : '\u2013'));
        v.appendChild(h('span', 'chip ' + cls3(d ? d.net : 0), d ? sgn(d.net) : '\u2013')); tile.appendChild(v);
        rates.appendChild(tile);
      });
      wrap.appendChild(rates);
    }
    wrap.appendChild(graphCard());
    var sc = h('div', 'card statcard');
    function entry(ic, title, sub, view, badgeTxt) {
      var b = h('button', 'rowbtn'); b.appendChild(icon(ic));
      var tx = h('span'); tx.appendChild(h('b', '', title)); tx.appendChild(h('small', '', sub)); b.appendChild(tx);
      if (badgeTxt) b.appendChild(h('span', 'due', badgeTxt));
      b.appendChild(icon('chevron', 'ico chev')); b.addEventListener('click', function () { nav(view); }); sc.appendChild(b);
    }
    entry('stats', 'Your Stats', 'Goals, openings, time of day and tilt', 'stats');
    var tq = trainQueue();
    entry('train', 'Train Your Mistakes', tq.total ? (tq.due.length ? tq.due.length + ' positions waiting' : 'All caught up') : 'Built from your analysed games', 'train', tq.due.length ? String(Math.min(99, tq.due.length)) : '');
    wrap.appendChild(sc);
    errors(wrap);
  }
  function latestRating(f) { for (var i = data.all.length - 1; i >= 0; i--) if (data.all[i].fmt === f && typeof data.all[i].rating === 'number') return data.all[i].rating; return null; }
  function errors(parent) {
    (data.errors || []).forEach(function (m) { parent.appendChild(h('p', 'err', m)); });
    if (engineStatus && engineStatus.state === 'missing') parent.appendChild(h('p', 'err', 'Stockfish files are missing from the engine folder.'));
    else if (engineStatus && engineStatus.state === 'error') parent.appendChild(h('p', 'err', 'Engine problem: ' + engineStatus.msg));
  }

  /* ---------- graph ---------- */
  function rangeGames() {
    var now = Date.now(), list;
    if (ui.grange === 'session') list = data.session ? data.session.games.slice() : [];
    else {
      var from = ui.grange === 'day' ? now - DAY : ui.grange === 'week' ? now - 7 * DAY : ui.grange === 'month' ? now - 30 * DAY : (ui.from || now - 7 * DAY);
      var to = ui.grange === 'custom' && ui.to ? ui.to : now;
      list = data.all.filter(function (g) { return g.end >= from && g.end <= to; });
    }
    if (ui.gfmt !== 'all') list = list.filter(function (g) { return g.fmt === ui.gfmt; });
    return list;
  }
  /* Points to plot. 'all' formats: running elo change. One format: the rating itself. */
  function series(list, fmt) {
    var pts = [];
    if (fmt === 'all') {
      var cum = 0; pts.push({ v: 0, g: null });
      list.forEach(function (g) { if (typeof g.delta === 'number') cum += g.delta; pts.push({ v: cum, g: g }); });
    } else {
      list.forEach(function (g, i) {
        if (typeof g.rating !== 'number') return;
        if (!pts.length && typeof g.delta === 'number') pts.push({ v: g.rating - g.delta, g: null });
        pts.push({ v: g.rating, g: g });
      });
    }
    return pts;
  }
  function graphCard() {
    var card = h('div', 'card graph');
    var head = h('div', 'ghead');
    var pk = h('label', 'picker'), sel = h('select'); sel.setAttribute('aria-label', 'Time control shown in the graph');
    [['all', 'All formats']].concat(FORMATS.filter(function (f) { return settings.formats[f]; }).map(function (f) { return [f, FNAME[f]]; })).forEach(function (o) {
      var op = h('option', '', o[1]); op.value = o[0]; if (o[0] === ui.gfmt) op.selected = true; sel.appendChild(op);
    });
    sel.addEventListener('change', function () { ui.gfmt = sel.value; ui.zoom = null; refreshGraph(); });
    pk.appendChild(sel); pk.appendChild(icon('down')); head.appendChild(pk);
    var seg = h('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Time range');
    RANGES.forEach(function (r) {
      var b = h('button', '', r[1]); b.setAttribute('aria-pressed', String(ui.grange === r[0]));
      if (r[0] === 'custom') { b.textContent = '\u22EF'; b.title = 'Custom dates'; b.setAttribute('aria-label', 'Custom dates'); }
      b.addEventListener('click', function () { ui.grange = r[0]; ui.zoom = null; refreshGraph(); });
      seg.appendChild(b);
    });
    head.appendChild(seg); card.appendChild(head);
    var body = h('div'); body.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0'; card.appendChild(body);
    function refreshGraph() {
      Array.prototype.forEach.call(seg.children, function (b, i) { b.setAttribute('aria-pressed', String(RANGES[i][0] === ui.grange)); });
      body.textContent = '';
      if (ui.grange === 'custom') {
        var c = h('div', 'custom'), fi = h('input'), ti = h('input');
        fi.type = ti.type = 'date'; fi.setAttribute('aria-label', 'From date'); ti.setAttribute('aria-label', 'To date');
        var f0 = new Date(ui.from || Date.now() - 7 * DAY), t0 = new Date(ui.to || Date.now());
        fi.value = Chessr.dayKey(f0.getTime()); ti.value = Chessr.dayKey(t0.getTime());
        if (!ui.from) { ui.from = new Date(fi.value + 'T00:00:00').getTime(); ui.to = new Date(ti.value + 'T23:59:59').getTime(); }
        function upd() { if (fi.value) ui.from = new Date(fi.value + 'T00:00:00').getTime(); if (ti.value) ui.to = new Date(ti.value + 'T23:59:59').getTime(); ui.zoom = null; refreshGraph(); }
        fi.addEventListener('change', upd); ti.addEventListener('change', upd);
        c.appendChild(h('span', '', 'From')); c.appendChild(fi); c.appendChild(h('span', '', 'To')); c.appendChild(ti); body.appendChild(c);
      }
      var list = rangeGames(), pts = series(list, ui.gfmt);
      if (ui.zoom) pts = pts.slice(ui.zoom[0], ui.zoom[1] + 1);
      var sum = h('div', 'gsum'), games = pts.filter(function (p) { return p.g; });
      var net = pts.length > 1 ? pts[pts.length - 1].v - pts[0].v : 0;
      var nb = h('b', ui.gfmt === 'all' || pts.length < 2 ? (net > 0 ? 'up-t' : net < 0 ? 'down-t' : '') : '', ui.gfmt === 'all' ? sgn(net) : (pts.length ? String(pts[pts.length - 1].v) : '\u2013'));
      sum.appendChild(nb);
      var w = 0, l = 0; games.forEach(function (p) { if (p.g.outcome === 'W') w++; else if (p.g.outcome === 'L') l++; });
      sum.appendChild(h('small', '', (ui.gfmt !== 'all' && pts.length > 1 ? sgn(net) + ' \u00b7 ' : '') + games.length + (games.length === 1 ? ' game' : ' games') + (games.length ? ' \u00b7 ' + w + 'W ' + l + 'L' : '')));
      if (ui.zoom) { var rs = h('button', 'reset', 'Reset zoom'); rs.addEventListener('click', function () { ui.zoom = null; refreshGraph(); }); sum.appendChild(rs); }
      body.appendChild(sum);
      var box = h('div', 'gbox'); body.appendChild(box);
      requestAnimationFrame(function () {
        drawLine(box, pts, { fmt: ui.gfmt, zoomable: true, onZoom: function (a, b) { var base = ui.zoom ? ui.zoom[0] : 0; ui.zoom = [base + a, base + b]; refreshGraph(); } });
      });
    }
    refreshGraph();
    return card;
  }

  /* Line graph with area, hover scrubber + tooltip, click to open a game, drag to zoom. */
  function drawLine(box, pts, opt) {
    box.textContent = '';
    var W = Math.max(120, box.clientWidth), H = Math.max(60, box.clientHeight);
    if (pts.length < 2) { box.appendChild(h('div', 'gempty', pts.length ? 'Play another game to draw a line.' : 'No games in this range.')); return; }
    var L = opt.small ? 4 : 34, R = 8, T = 10, B = opt.small ? 6 : 10;
    var vals = pts.map(function (p) { return p.v; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (opt.fmt === 'all') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (hi === lo) { hi += 5; lo -= 5; } else { var pad = (hi - lo) * .1; hi += pad; lo -= pad; }
    function X(i) { return L + (W - L - R) * i / (pts.length - 1); }
    function Y(v) { return T + (H - T - B) * (hi - v) / (hi - lo); }
    var uid = 'g' + Math.random().toString(36).slice(2, 7);
    var svg = A.el('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': opt.fmt === 'all' ? 'Elo change per game' : 'Rating per game' });
    var defs = A.el('defs');
    defs.innerHTML = '<linearGradient id="' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F2B84B" stop-opacity=".34"/><stop offset="1" stop-color="#F2B84B" stop-opacity="0"/></linearGradient>';
    svg.appendChild(defs);
    if (!opt.small) {
      var ticks = opt.fmt === 'all' ? [0, Math.round(Math.max.apply(null, vals)), Math.round(Math.min.apply(null, vals))] : [Math.round(Math.max.apply(null, vals)), Math.round(Math.min.apply(null, vals))];
      var used = [];
      ticks.forEach(function (v) {
        var y = Y(v); if (used.some(function (u) { return Math.abs(u - y) < 12; })) return; used.push(y);
        svg.appendChild(A.el('line', { x1: L, x2: W - R, y1: y, y2: y, stroke: 'var(--line)', 'stroke-dasharray': v === 0 && opt.fmt === 'all' ? '0' : '2 4' }));
        var t = A.el('text', { x: L - 6, y: y + 3.5, 'text-anchor': 'end', class: 'axis' }); t.textContent = opt.fmt === 'all' ? sgn(v) : String(v); svg.appendChild(t);
      });
    }
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1); }).join(' ');
    var base = opt.fmt === 'all' ? Y(0) : H - B;
    var area = A.el('path', { d: d + ' L' + X(pts.length - 1).toFixed(1) + ' ' + base + ' L' + X(0).toFixed(1) + ' ' + base + ' Z', fill: 'url(#' + uid + ')', class: 'area' });
    svg.appendChild(area);
    var line = A.el('path', { d: d, class: 'line' }); svg.appendChild(line);
    var guide = A.el('line', { x1: 0, x2: 0, y1: T - 4, y2: H - B, class: 'guide' }); svg.appendChild(guide);
    var selR = A.el('rect', { x: 0, y: T - 4, width: 0, height: H - B - T + 4, class: 'sel', rx: 4 }); selR.style.display = 'none'; svg.appendChild(selR);
    var col = { W: 'var(--win)', L: 'var(--loss)', D: 'var(--draw)' }, dots = [], many = pts.length > 45;
    pts.forEach(function (p, i) {
      if (!p.g) return;
      var c = A.el('circle', { cx: X(i), cy: Y(p.v), r: many ? 0 : (opt.small ? 2.6 : 3.6), fill: col[p.g.outcome], stroke: 'var(--surface)', 'stroke-width': 1.6, class: 'dot' });
      if (!many && !reduced()) { c.style.opacity = 0; c.style.transition = 'opacity .25s ' + (0.3 + 0.5 * i / pts.length).toFixed(2) + 's, r .18s'; }
      svg.appendChild(c); dots[i] = c;
    });
    box.appendChild(svg);
    // draw-in animation
    if (!reduced()) {
      var len = 0; try { len = line.getTotalLength(); } catch (e) { len = 800; }
      line.style.strokeDasharray = len; line.style.strokeDashoffset = len; line.getBoundingClientRect();
      line.style.transition = 'stroke-dashoffset .9s cubic-bezier(.3,.7,.2,1)'; line.style.strokeDashoffset = 0;
      dots.forEach(function (c) { if (c) c.style.opacity = 1; });
    }
    area.classList.add('on');

    var tip = h('div', 'tip'); box.appendChild(tip);
    var hot = -1, drag = null;
    function idxAt(ev) {
      var r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) * W / r.width;
      return Math.max(0, Math.min(pts.length - 1, Math.round((x - L) / ((W - L - R) / (pts.length - 1)))));
    }
    function show(i) {
      if (hot >= 0 && dots[hot]) dots[hot].setAttribute('r', many ? 0 : (opt.small ? 2.6 : 3.6));
      hot = i;
      if (i < 0 || !pts[i].g) { tip.classList.remove('on'); guide.style.opacity = 0; return; }
      if (dots[i]) dots[i].setAttribute('r', opt.small ? 4.5 : 6);
      guide.setAttribute('x1', X(i)); guide.setAttribute('x2', X(i)); guide.style.opacity = 1;
      var g = pts[i].g; tip.textContent = '';
      var tb = h('b', '', 'Vs '); tb.appendChild(h('span', 'raw', g.opp)); if (g.oppRating) tb.appendChild(document.createTextNode(' (' + g.oppRating + ')')); tip.appendChild(tb);
      var r = h('div', 'r'); r.style.color = col[g.outcome]; r.appendChild(icon(outIcon(g.outcome)));
      r.appendChild(h('span', '', outName(g.outcome) + '  ' + (typeof g.delta === 'number' ? sgn(g.delta) : ''))); tip.appendChild(r);
      var when = (Date.now() - g.end > DAY ? new Date(g.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' : '') + hm(g.end);
      tip.appendChild(h('small', '', tcText(g) + ' \u00b7 ' + when + (typeof g.accuracy === 'number' ? ' \u00b7 ' + g.accuracy.toFixed(1) + '%' : '')));
      var br = box.getBoundingClientRect(), px = X(i) * br.width / W, py = Y(pts[i].v) * br.height / H;
      var tw = 150;
      tip.style.left = Math.max(-4, Math.min(br.width - tw + 4, px - tw / 2)) + 'px';
      tip.style.top = (py > br.height / 2 ? py - 74 : py + 12) + 'px';
      tip.classList.add('on');
    }
    svg.addEventListener('pointerdown', function (ev) { if (!opt.zoomable) return; drag = { a: idxAt(ev), moved: false }; svg.setPointerCapture(ev.pointerId); });
    svg.addEventListener('pointermove', function (ev) {
      var i = idxAt(ev);
      if (drag) {
        if (i !== drag.a) drag.moved = true;
        if (drag.moved) {
          var a = Math.min(drag.a, i), b = Math.max(drag.a, i);
          selR.style.display = ''; selR.setAttribute('x', X(a)); selR.setAttribute('width', Math.max(1, X(b) - X(a)));
          tip.classList.remove('on'); return;
        }
      }
      if (i !== hot) show(i);
    });
    svg.addEventListener('pointerleave', function () { if (!drag) show(-1); });
    svg.addEventListener('pointerup', function (ev) {
      var i = idxAt(ev);
      if (drag && drag.moved) {
        var a = Math.min(drag.a, i), b = Math.max(drag.a, i); drag = null; selR.style.display = 'none';
        if (b - a >= 2 && opt.onZoom) opt.onZoom(a, b); return;
      }
      drag = null;
      if (pts[i] && pts[i].g) openGame(Chessr.gameKey(pts[i].g));
    });
    svg.addEventListener('dblclick', function () { if (opt.onZoom && ui.zoom) { ui.zoom = null; render(false); } });
  }

  /* ---------- streak popover ---------- */
  function closePop() { $layer.textContent = ''; $layer.classList.remove('on'); }
  function openStreak() {
    closePop(); Sfx.play('flame');
    var st = data.streak || { count: 0, days: {}, best: 0, today: false };
    $layer.classList.add('on');
    var p = h('div', 'pop'); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Streak');
    var ph = h('div', 'ph'); ph.appendChild(icon(st.count ? 'flame' : 'flameOff'));
    var t = h('div'); t.appendChild(h('b', '', st.count + (st.count === 1 ? '-day streak' : '-day streak')));
    t.appendChild(h('small', '', st.count ? (st.today ? 'You played today. Keep it going!' : 'Play today to keep your streak.') : 'Play a game to start a streak.'));
    ph.appendChild(t); p.appendChild(ph);
    var cal = h('div', 'cal');
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach(function (d) { cal.appendChild(h('span', 'dn', d)); });
    var now = new Date(), todayK = Chessr.dayKey(now.getTime());
    var start = new Date(now); start.setHours(12, 0, 0, 0);
    var dow = (start.getDay() + 6) % 7; start.setDate(start.getDate() - dow - 28);
    // days that belong to the current streak
    var run = {}, c = new Date(now); c.setHours(12, 0, 0, 0); if (!st.today) c.setDate(c.getDate() - 1);
    for (var k = 0; k < st.count; k++) { run[Chessr.dayKey(c.getTime())] = true; c.setDate(c.getDate() - 1); }
    for (var i = 0; i < 35; i++) {
      var d = new Date(start); d.setDate(start.getDate() + i);
      var key = Chessr.dayKey(d.getTime()), n = st.days[key] || 0;
      var cell = h('span', 'd' + (n ? ' on' : '') + (run[key] ? ' run' : '') + (key === todayK ? ' today' : '') + (d > now ? ' fut' : ''), String(d.getDate()));
      cell.title = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + (n ? ': ' + n + (n === 1 ? ' game' : ' games') : ': no games');
      cal.appendChild(cell);
    }
    p.appendChild(cal);
    p.appendChild(h('div', 'note', 'Longest streak: ' + st.best + (st.best === 1 ? ' day' : ' days') + '. A day counts when you finish at least one game' +
      (st.since ? ', starting ' + new Date(st.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) + ' when Gambit began tracking.' : '.')));
    $layer.appendChild(p);
    p.addEventListener('click', function (e) { e.stopPropagation(); });
  }
  $layer.addEventListener('click', closePop);

  /* ---------- session overview ---------- */
  function renderSession() {
    var s = data.session;
    if (!s) { $view.appendChild(h('div', 'empty', 'No session yet.')); return; }
    var g = s.games, accs = g.filter(function (x) { return typeof x.accuracy === 'number'; });
    var grid = h('div', 'sgrid');
    function tile(label, val, cl) { var t = h('div', 'card stile'); t.appendChild(h('small', '', label)); t.appendChild(h('b', cl || '', val)); grid.appendChild(t); }
    tile('Games', String(g.length));
    tile('Score', s.w + '\u2013' + s.d + '\u2013' + s.l);
    tile('Win rate', Math.round(100 * s.w / g.length) + '%');
    tile('Elo', sgn(s.net), s.net > 0 ? 'up-t' : s.net < 0 ? 'down-t' : '');
    tile('Time played', dur(s.lastEnd - s.start + 6e4));
    tile('Accuracy', accs.length ? (accs.reduce(function (a, x) { return a + x.accuracy; }, 0) / accs.length).toFixed(1) + '%' : '\u2013');
    $view.appendChild(grid);

    // highlights
    var best = null, worst = null, run = 0, maxRun = 0, lrun = 0, maxL = 0, topAcc = null;
    g.forEach(function (x) {
      if (x.outcome === 'W') { run++; lrun = 0; if (!best || (x.oppRating || 0) > (best.oppRating || 0)) best = x; }
      else if (x.outcome === 'L') { lrun++; run = 0; if (!worst || (x.oppRating || 9999) < (worst.oppRating || 9999)) worst = x; }
      else { run = 0; lrun = 0; }
      maxRun = Math.max(maxRun, run); maxL = Math.max(maxL, lrun);
      if (typeof x.accuracy === 'number' && (!topAcc || x.accuracy > topAcc.accuracy)) topAcc = x;
    });
    $view.appendChild(h('div', 'sh', 'Highlights'));
    var hl = h('div', 'card hl');
    function line(label, val, gm) {
      var r = h('div'); r.appendChild(h('span', '', label)); var vb = h('b', gm ? 'raw' : '', val); vb.title = val; r.appendChild(vb);
      if (gm) { r.style.cursor = 'pointer'; r.addEventListener('click', function () { openGame(Chessr.gameKey(gm)); }); }
      hl.appendChild(r);
    }
    line('Best win', best ? best.opp + (best.oppRating ? ' (' + best.oppRating + ')' : '') : '\u2013', best);
    line('Toughest loss', worst ? worst.opp + (worst.oppRating ? ' (' + worst.oppRating + ')' : '') : '\u2013', worst);
    line('Most accurate game', topAcc ? topAcc.accuracy.toFixed(1) + '% vs ' + topAcc.opp : '\u2013', topAcc);
    line('Longest win run', maxRun + (maxRun === 1 ? ' game' : ' games'));
    line('Longest losing run', maxL + (maxL === 1 ? ' game' : ' games'));
    line('Started', hm(s.start) + (Chessr.dayKey(s.start) !== Chessr.dayKey(Date.now()) ? ', ' + dayTitle(s.start) : ''));
    $view.appendChild(hl);

    $view.appendChild(h('div', 'sh', 'Per time control'));
    FORMATS.filter(function (f) { return settings.formats[f]; }).forEach(function (f) {
      var list = g.filter(function (x) { return x.fmt === f; }), r = s.ratings[f];
      var c = h('div', 'card fcard' + (list.length ? '' : ' idle'));
      var fh = h('div', 'fh'); fh.appendChild(icon(f)); fh.appendChild(h('b', '', FNAME[f]));
      fh.appendChild(h('span', 'chip ' + cls3(r ? r.net : 0), r ? sgn(r.net) : '\u2013')); c.appendChild(fh);
      if (!list.length) { c.appendChild(h('div', 'fs', 'Not played this session')); $view.appendChild(c); return; }
      var w = 0, d = 0, l = 0; list.forEach(function (x) { if (x.outcome === 'W') w++; else if (x.outcome === 'D') d++; else l++; });
      var first = list[0], startR = typeof first.delta === 'number' ? first.rating - first.delta : first.rating;
      var fs = h('div', 'fs');
      function stat(lbl, v) { var sp = h('span', '', lbl + ' '); sp.appendChild(h('b', '', v)); fs.appendChild(sp); }
      stat('Games', String(list.length)); stat('Score', w + '\u2013' + d + '\u2013' + l); stat('Rating', startR + ' \u2192 ' + (r && r.now ? r.now : '\u2013'));
      c.appendChild(fs);
      var box = h('div', 'gbox'); c.appendChild(box);
      $view.appendChild(c);
      requestAnimationFrame(function () { drawLine(box, series(list, f), { fmt: f }); });
    });
  }

  /* ---------- latest games ---------- */
  function renderGames() {
    var all = data.all.slice().reverse();
    if (!all.length) { $view.appendChild(h('div', 'empty', 'No games yet.')); return; }
    var shown = all.slice(0, ui.gLimit), lastDay = null, list = null;
    shown.forEach(function (g) {
      var dk = Chessr.dayKey(g.end);
      if (dk !== lastDay) {
        lastDay = dk;
        var dayGames = all.filter(function (x) { return Chessr.dayKey(x.end) === dk; }), net = 0;
        dayGames.forEach(function (x) { if (typeof x.delta === 'number') net += x.delta; });
        var hd = h('div', 'dayh'); hd.appendChild(h('span', '', dayTitle(g.end)));
        hd.appendChild(h('small', '', dayGames.length + (dayGames.length === 1 ? ' game' : ' games') + ' \u00b7 ' + sgn(net)));
        $view.appendChild(hd);
        list = h('div', 'glist'); $view.appendChild(list);
      }
      list.appendChild(gameRow(g));
    });
    if (all.length > ui.gLimit) {
      var more = h('button', 'more', 'Show more'); more.addEventListener('click', function () { ui.gLimit += 60; render(false); }); $view.appendChild(more);
    } else {
      var older = h('button', 'more'); older.textContent = ui.older === 'none' ? 'No older games found' : 'Load earlier games';
      if (ui.older === 'none') older.disabled = true;
      older.addEventListener('click', async function () {
        older.disabled = true; older.textContent = ''; older.appendChild(h('span', 'mini-ring')); older.appendChild(document.createTextNode(' Loading\u2026'));
        var res = await Chessr.loadOlder(settings);
        data = res; ui.older = res.added ? '' : 'none'; ui.gLimit += 200; render(false);
      });
      $view.appendChild(older);
    }
    errors($view);
  }
  function gameRow(g) {
    var b = h('button', 'grow'); b.setAttribute('aria-label', outName(g.outcome) + ' against ' + g.opp);
    var fi = h('span', 'fi'); fi.appendChild(icon(g.fmt)); fi.title = FNAME[g.fmt] + (g.tc ? ', ' + tcText(g) : ''); b.appendChild(fi);
    var mid = h('span', 'mid'), opp = h('span', 'opp');
    opp.appendChild(h('b', 'raw', g.opp)); if (g.oppRating) opp.appendChild(h('small', '', String(g.oppRating))); mid.appendChild(opp);
    var res = h('span', 'res'); res.appendChild(icon(outIcon(g.outcome)));
    if (typeof g.accuracy === 'number') { var a = h('span', 'acc', g.accuracy.toFixed(1) + '%'); a.appendChild(h('small', '', 'Accuracy')); res.appendChild(a); }
    else {
      var w = h('span', 'acc wait');
      if (!g.movesText || g.failed) w.textContent = 'No review';
      else if (settings.analysis === 'manual' || !settings.engineOn || !isSessionGame(g)) w.textContent = 'Tap to analyse';
      else { w.appendChild(h('span', 'mini-ring')); w.appendChild(document.createTextNode('Analysing')); }
      res.appendChild(w);
    }
    mid.appendChild(res); b.appendChild(mid);
    var rt = h('span', 'rt');
    rt.appendChild(h('span', 'dl ' + (g.delta > 0 ? 'up-t' : g.delta < 0 ? 'down-t' : 'muted'), typeof g.delta === 'number' ? sgn(g.delta) : '\u2013'));
    var tm = h('span', 'tm'); tm.appendChild(icon('clock')); tm.appendChild(document.createTextNode(hm(g.end))); rt.appendChild(tm);
    b.appendChild(rt);
    b.addEventListener('click', function () { openGame(Chessr.gameKey(g)); });
    return b;
  }
  function isSessionGame(g) { return !!(data.session && data.session.games.indexOf(g) >= 0); }

  /* ================= analysis board ================= */
  var an = null; // { key, g, ply, flip, pos[], explore, sel, els{}, dom }
  var S = 35;
  var live = { eng: null, token: 0, failed: false };

  function openGame(k) {
    var g = gameByKey(k); if (!g) return;
    closePop();
    if (!g.detail && g.movesText && !g.failed) requestAnalysis([Chessr.pendingOf(g)]);
    an = { key: k, g: g, ply: 0, flip: false, pos: null, explore: null, sel: -1, els: {}, dom: null };
    if (current() !== 'analysis') stack.push('analysis');
    render(true);
  }
  function leaveAnalysis() { an = null; live.token++; if (live.eng) live.eng.stop(); }
  function buildPositions(g) {
    var pos = CL.startPosition(), out = [pos];
    g.detail.m.forEach(function (u) { var m = byUci(pos, u); if (m) pos = CL.makeMove(pos, m); out.push(pos); });
    return out;
  }
  function byUci(pos, u) { var ms = CL.legalMoves(pos); for (var i = 0; i < ms.length; i++) if (CL.moveToUci(ms[i]) === u) return ms[i]; return null; }
  function labelAt(i) { return LABELS[an.g.detail.l.charCodeAt(i) - 48] || 'excellent'; }
  function winPct(cp) { if (cp >= 9000) return 100; if (cp <= -9000) return 0; cp = Math.max(-1000, Math.min(1000, cp)); return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); }
  function fmtEval(cp, mate) {
    if (mate !== null && mate !== undefined) return (mate > 0 ? 'M' : '\u2212M') + Math.abs(mate);
    if (Math.abs(cp) >= 9000) { var n = 10000 - Math.abs(cp); return n <= 0 ? (cp > 0 ? '1\u20130' : '0\u20131') : (cp > 0 ? 'M' : '\u2212M') + Math.max(1, Math.ceil(n / 20)); }
    var v = Math.round(cp / 10) / 10; return (v > 0 ? '+' : v < 0 ? '\u2212' : '') + Math.abs(v).toFixed(1);
  }
  function myColor() { return an.g.color; }
  function bottomColor() { return an.flip ? (myColor() === 'w' ? 'b' : 'w') : myColor(); }
  function sqXY(sq) { var f = sq & 7, r = sq >> 3, w = bottomColor() === 'w'; return { x: (w ? f : 7 - f) * S, y: (w ? 7 - r : r) * S }; }
  function sqAt(x, y) { var c = Math.floor(x / S), r = Math.floor(y / S); if (c < 0 || c > 7 || r < 0 || r > 7) return -1; var w = bottomColor() === 'w'; return (w ? 7 - r : r) * 8 + (w ? c : 7 - c); }
  function curPos() { return an.explore ? an.explore.pos[an.explore.idx] : an.pos[an.ply]; }

  function renderAnalysis() {
    if (!an) { $view.appendChild(h('div', 'waiting', 'Game not found.')); return; }
    var g = an.g = gameByKey(an.key) || an.g;
    if (!g.detail) {
      var w = h('div', 'waiting');
      if (g.movesText && settings.engineOn && !g.failed) { w.appendChild(h('div', 'ring')); w.appendChild(h('span', '', 'Analysing this game\u2026')); }
      else w.appendChild(h('span', '', !g.movesText || g.failed ? 'This game cannot be reviewed.' : 'Turn on Stockfish in Settings to review games.'));
      $view.appendChild(w); errors($view); return;
    }
    if (!an.pos) an.pos = buildPositions(g);
    buildAnalysis();
  }
  function pieceSvg(p) { var s = A.el('svg', { viewBox: '0 0 100 100' }); s.appendChild(A.piece(p.toLowerCase(), p === p.toUpperCase(), 0, 0, 100)); return s; }
  function pbar(color) {
    var g = an.g, mine = color === g.color, d = g.detail, est = g.est || d.r;
    var b = h('div', 'pbar'), disc = h('span', 'disc ' + color); disc.appendChild(pieceSvg(color === 'w' ? 'K' : 'k')); b.appendChild(disc);
    var nm = h('span', 'nm'), nb = h('b'); nb.appendChild(h('span', 'raw', mine ? accName(g) : g.opp));
    if (mine) nb.appendChild(h('span', 'you', 'You'));
    nm.appendChild(nb);
    var rating = mine ? (typeof g.delta === 'number' ? g.rating - g.delta : g.rating) : g.oppRating;
    nm.appendChild(h('small', '', (color === 'w' ? 'White' : 'Black') + (rating ? ' \u00b7 ' + rating : ''))); b.appendChild(nm);
    var acc = g.accs ? g.accs[color] : null; if (mine && typeof g.accuracy === 'number') acc = g.accuracy;
    var s1 = h('span', 'st'); s1.appendChild(h('b', '', typeof acc === 'number' ? acc.toFixed(1) : '\u2013')); s1.appendChild(h('small', '', 'Accuracy')); b.appendChild(s1);
    var s2 = h('span', 'st'); s2.appendChild(h('b', '', est ? String(est[color]) : '\u2013')); s2.appendChild(h('small', '', 'Game Rating')); s2.title = 'Estimated playing strength in this game'; b.appendChild(s2);
    return b;
  }
  function accName(g) {
    var acc = (settings.accounts || []).filter(function (a) { return g.acct === a.site + '|' + a.name.toLowerCase(); })[0];
    return acc ? acc.name : 'You';
  }

  function buildAnalysis() {
    $view.textContent = ''; renderBar();
    var g = an.g, wrap = h('div', 'an');
    var top = bottomColor() === 'w' ? 'b' : 'w';
    wrap.appendChild(pbar(top));
    var brow = h('div', 'brow');
    var ev = h('div', 'evalbar' + (bottomColor() === 'b' ? ' flip' : '')); ev.setAttribute('role', 'img');
    var fill = h('div', 'fill'), lbl = h('div', 'lbl'); ev.appendChild(fill); ev.appendChild(lbl); brow.appendChild(ev);
    var board = h('div', 'board'), sqs = h('div', 'sqs'), pcs = h('div', 'pcs');
    var arrows = A.el('svg', { class: 'arrows', viewBox: '0 0 280 280' });
    var cells = [];
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
      var w = bottomColor() === 'w', file = w ? c : 7 - c, rank = w ? 7 - r : r, id = rank * 8 + file;
      var cell = h('div', 'sq ' + ((file + rank) % 2 ? 'l' : 'd'));
      if (settings.coords) { if (c === 0) cell.appendChild(h('span', 'cr', String(rank + 1))); if (r === 7) cell.appendChild(h('span', 'cf', 'abcdefgh'[file])); }
      cells[id] = cell; sqs.appendChild(cell);
    }
    board.appendChild(sqs); board.appendChild(pcs); board.appendChild(arrows);
    brow.appendChild(board); wrap.appendChild(brow);
    wrap.appendChild(pbar(bottomColor()));
    var cap = h('div', 'cap'); wrap.appendChild(cap);
    var ml = h('div', 'mlist'), inner = h('div', 'inner'); ml.appendChild(inner); wrap.appendChild(ml);
    var nv = h('div', 'nav'); wrap.appendChild(nv);
    $view.appendChild(wrap);
    an.dom = { ev: ev, fill: fill, lbl: lbl, board: board, pcs: pcs, arrows: arrows, cells: cells, cap: cap, inner: inner, nav: nv };
    an.els = {};
    placeAll(curPos());
    boardInput(board);
    update(null);
  }

  /* ---------- pieces ---------- */
  function mkPiece(p, sq, fadeIn) {
    var el = h('div', 'pc' + (fadeIn ? ' in' : '')); el.appendChild(pieceSvg(p)); el.dataset.p = p;
    var xy = sqXY(sq); el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)';
    an.dom.pcs.appendChild(el); return el;
  }
  function placeAll(pos) {
    an.dom.pcs.textContent = ''; an.els = {};
    for (var i = 0; i < 64; i++) if (pos.board[i]) an.els[i] = mkPiece(pos.board[i], i);
  }
  /* Moves piece elements from oldPos to newPos. movers = [[from, to], ...] slide; the rest appear/disappear. */
  function transition(oldPos, newPos, movers, silent) {
    var next = {}, used = {};
    if (movers.length && !silent) moveSound(oldPos, newPos, movers.length > 1);
    movers.forEach(function (mv) {
      var el = an.els[mv[0]]; if (!el) return;
      used[mv[0]] = true; next[mv[1]] = el;
      var xy = sqXY(mv[1]); el.classList.remove('drag'); el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)';
      var p = newPos.board[mv[1]];
      if (p && el.dataset.p !== p) { el.textContent = ''; el.appendChild(pieceSvg(p)); el.dataset.p = p; }
    });
    Object.keys(an.els).forEach(function (k) {
      k = +k; if (used[k]) return;
      var el = an.els[k];
      if (!next[k] && newPos.board[k] && newPos.board[k] === oldPos.board[k]) next[k] = el; else el.remove();
    });
    for (var i = 0; i < 64; i++) if (newPos.board[i] && !next[i]) next[i] = mkPiece(newPos.board[i], i, true);
    an.els = next;
  }
  function moversFor(pos, m, reverse) {
    var list = [[m.from, m.to]];
    if (m.castle) {
      var w = pos.turn === 'w', rf = m.castle === 'K' ? (w ? 7 : 63) : (w ? 0 : 56), rt = m.castle === 'K' ? (w ? 5 : 61) : (w ? 3 : 59);
      list.push([rf, rt]);
    }
    return reverse ? list.map(function (x) { return [x[1], x[0]]; }) : list;
  }

  /* ---------- navigation ---------- */
  function go(p) {
    if (!an || !an.g.detail) return;
    var n = an.g.detail.m.length; p = Math.max(0, Math.min(n, p));
    if (an.explore) { an.explore = null; live.token++; placeAll(an.pos[an.ply]); }
    if (p === an.ply) { update(null); return; }
    var from = an.ply, oldPos = an.pos[from], newPos = an.pos[p];
    an.ply = p; an.sel = -1;
    if (p === from + 1) transition(oldPos, newPos, moversFor(oldPos, byUci(oldPos, an.g.detail.m[from])));
    else if (p === from - 1) transition(oldPos, newPos, moversFor(newPos, byUci(newPos, an.g.detail.m[p]), true));
    else transition(oldPos, newPos, []);
    update(p === from + 1 ? 'fwd' : null);
  }
  function exploreGo(i) {
    var ex = an.explore; i = Math.max(0, Math.min(ex.moves.length, i));
    if (i === ex.idx) return;
    var from = ex.idx, oldPos = ex.pos[from], newPos = ex.pos[i];
    if (i === from + 1) transition(oldPos, newPos, moversFor(oldPos, byUci(oldPos, ex.moves[from])));
    else if (i === from - 1) transition(oldPos, newPos, moversFor(newPos, byUci(newPos, ex.moves[i]), true));
    else transition(oldPos, newPos, []);
    ex.idx = i; an.sel = -1; update(null);
  }
  function step(d) {
    if (!an) return;
    if (an.explore) { if (an.explore.idx + d < 0) { backToGame(); return; } exploreGo(an.explore.idx + d); }
    else go(an.ply + d);
  }
  function backToGame() { if (!an.explore) return; var pos = curPos(); an.explore = null; live.token++; transition(pos, an.pos[an.ply], []); an.sel = -1; update(null); }
  function playMove(m) {
    var pos = curPos(), u = CL.moveToUci(m);
    if (!an.explore && an.ply < an.g.detail.m.length && u === an.g.detail.m[an.ply]) { go(an.ply + 1); return; }
    if (!an.explore) an.explore = { base: an.ply, pos: [pos], moves: [], sans: [], idx: 0 };
    var ex = an.explore;
    ex.pos.length = ex.idx + 1; ex.moves.length = ex.idx; ex.sans.length = ex.idx;
    var np = CL.makeMove(pos, m);
    ex.sans.push(CL.moveToSan(pos, m)); ex.moves.push(u); ex.pos.push(np); ex.idx++;
    transition(pos, np, moversFor(pos, m)); an.sel = -1; update(null);
  }

  /* ---------- input: click or drag pieces ---------- */
  function legalFrom(pos, sq) { return CL.legalMoves(pos).filter(function (m) { return m.from === sq; }); }
  function pickMove(moves, to) {
    var c = moves.filter(function (m) { return m.to === to; });
    return c.filter(function (m) { return !m.promo || m.promo === 'q'; })[0] || c[0] || null;
  }
  function ownPiece(pos, sq) { var p = pos.board[sq]; return p && ((p === p.toUpperCase()) === (pos.turn === 'w')); }
  function boardInput(board) {
    var drag = null;
    function local(ev) { var r = board.getBoundingClientRect(); return { x: (ev.clientX - r.left) * 280 / r.width, y: (ev.clientY - r.top) * 280 / r.height }; }
    board.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return;
      var pos = curPos(), p = local(ev), sq = sqAt(p.x, p.y); if (sq < 0) return;
      if (an.sel >= 0 && an.sel !== sq) {
        var m = pickMove(legalFrom(pos, an.sel), sq);
        if (m) { playMove(m); return; }
      }
      if (!ownPiece(pos, sq)) { an.sel = -1; marks(); return; }
      an.sel = sq; marks();
      var el = an.els[sq]; if (!el) return;
      drag = { sq: sq, el: el, id: ev.pointerId, moved: false, sx: p.x, sy: p.y };
      board.setPointerCapture(ev.pointerId);
    });
    board.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var p = local(ev);
      if (!drag.moved && Math.abs(p.x - drag.sx) + Math.abs(p.y - drag.sy) < 4) return;
      drag.moved = true; drag.el.classList.add('drag');
      drag.el.style.transform = 'translate(' + (p.x - S / 2) + 'px,' + (p.y - S / 2) + 'px)';
    });
    function end(ev) {
      if (!drag) return;
      var d = drag; drag = null;
      var p = local(ev), to = sqAt(p.x, p.y), pos = curPos();
      if (d.moved) {
        var m = to >= 0 ? pickMove(legalFrom(pos, d.sq), to) : null;
        if (m) { d.el.classList.remove('drag'); var xy = sqXY(to); d.el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)'; playMove(m); return; }
        d.el.classList.remove('drag'); var back0 = sqXY(d.sq); d.el.style.transform = 'translate(' + back0.x + 'px,' + back0.y + 'px)';
      }
    }
    board.addEventListener('pointerup', end);
    board.addEventListener('pointercancel', end);
  }
  function marks() {
    var pos = curPos(), cells = an.dom.cells;
    cells.forEach(function (c) { c.classList.remove('q-sel', 'q-dot', 'q-cap'); });
    if (an.sel < 0) return;
    cells[an.sel].classList.add('q-sel');
    legalFrom(pos, an.sel).forEach(function (m) { cells[m.to].classList.add(pos.board[m.to] || m.ep ? 'q-cap' : 'q-dot'); });
  }

  /* ---------- update everything that depends on the current position ---------- */
  function update(dir) {
    var g = an.g, d = g.detail, ex = an.explore, pos = curPos(), cells = an.dom.cells;
    // highlights: last move + check
    cells.forEach(function (c) { c.classList.remove('q-last', 'q-check'); });
    var lastU = ex ? (ex.idx ? ex.moves[ex.idx - 1] : (an.ply ? d.m[an.ply - 1] : null)) : (an.ply ? d.m[an.ply - 1] : null);
    if (lastU) { cells[CL.sqIndex(lastU.slice(0, 2))].classList.add('q-last'); cells[CL.sqIndex(lastU.slice(2, 4))].classList.add('q-last'); }
    if (CL.inCheck(pos)) for (var i = 0; i < 64; i++) if (pos.board[i] === (pos.turn === 'w' ? 'K' : 'k')) cells[i].classList.add('q-check');
    marks();
    an.dom.board.querySelectorAll('.badge,.fx,.endmark').forEach(function (x) { x.remove(); });
    an.dom.arrows.textContent = '';
    var cap = an.dom.cap; cap.textContent = ''; cap.classList.remove('shine');

    if (!ex) {
      var cp = d.e[an.ply];
      setEval(cp, null);
      if (an.ply === 0) {
        var t0 = h('span', 'ctext'); t0.appendChild(h('b', '', 'Starting position')); t0.appendChild(h('small', '', 'Drag a piece to try your own moves'));
        cap.appendChild(t0);
      } else {
        var k = an.ply - 1, lab = labelAt(k), R = A.RATING[lab], to = CL.sqIndex(d.m[k].slice(2, 4));
        var rb = h('span', 'rb', R.mark); rb.style.background = R.color; cap.appendChild(rb);
        var tx = h('span', 'ctext'), tb2 = h('b'); tb2.appendChild(h('span', 'raw', (Math.floor(k / 2) + 1) + (k % 2 ? '\u2026 ' : '. ') + d.s[k]));
        tb2.appendChild(document.createTextNode(' ' + R.verb)); tx.appendChild(tb2);
        var sub = R.tip;
        if (BAD.indexOf(lab) >= 0 && d.b[k]) { var bm = byUci(an.pos[k], d.b[k]); if (bm) { sub = 'Best Was <i class="raw">' + CL.moveToSan(an.pos[k], bm) + '</i>'; arrow(d.b[k], 'rgba(61,186,111,.85)'); } }
        var sm0 = h('small'); if (sub.indexOf('<i') >= 0) sm0.innerHTML = sub; else sm0.textContent = sub; tx.appendChild(sm0); cap.appendChild(tx);
        badge(to, R);
        if (lab === 'brilliant' && dir === 'fwd') { geniusFx(to); setTimeout(function () { Sfx.play('brilliant'); }, 60); }
        else if (dir === 'fwd' && (lab === 'blunder' || lab === 'miss')) setTimeout(function () { Sfx.play('blunder'); }, 120);
      }
      cap.appendChild(h('span', 'ev', fmtEval(cp)));
      if (an.ply === d.m.length) endMarks(pos);
    } else {
      var tx2 = h('span', 'ctext');
      var tb3 = h('b', '', 'Your Line'); if (ex.idx) { tb3.appendChild(document.createTextNode(': ')); tb3.appendChild(h('span', 'raw', exploreLine())); } tx2.appendChild(tb3);
      var sm = h('small', '', live.failed ? 'Engine unavailable' : 'Stockfish is thinking\u2026'); tx2.appendChild(sm); cap.appendChild(tx2);
      var evb = h('span', 'ev', '\u2026'); cap.appendChild(evb);
      an.dom.liveSub = sm; an.dom.liveEv = evb;
      if (CL.legalMoves(pos).length === 0) { var mated = CL.inCheck(pos); setEval(mated ? (pos.turn === 'w' ? -10000 : 10000) : 0, null); sm.textContent = mated ? 'Checkmate' : 'Stalemate'; evb.textContent = mated ? (pos.turn === 'w' ? '0\u20131' : '1\u20130') : '\u00bd'; }
      else liveAnalyse(pos);
    }
    moveList(); navBar();
  }
  function exploreLine() {
    var ex = an.explore, start = ex.base, out = [];
    for (var i = 0; i < ex.idx; i++) { var ply = start + i; out.push((ply % 2 === 0 ? (Math.floor(ply / 2) + 1) + '. ' : (i === 0 ? (Math.floor(ply / 2) + 1) + '\u2026 ' : '')) + ex.sans[i]); }
    return out.join(' ');
  }
  function setEval(cp, mate) {
    var wp = winPct(cp);
    an.dom.fill.style.height = wp.toFixed(1) + '%';
    var txt = fmtEval(cp, mate).replace('+', '').replace('\u2212', '');
    var whiteAhead = cp >= 0, lbl = an.dom.lbl;
    lbl.textContent = txt;
    // label sits at the end of the side that is ahead
    var whiteAtBottom = bottomColor() === 'w';
    lbl.className = 'lbl ' + ((whiteAhead === whiteAtBottom) ? 'lo' : 'hi');
    lbl.style.color = whiteAhead ? '#13202F' : '#F7F3E8';
    an.dom.ev.setAttribute('aria-label', 'Evaluation ' + fmtEval(cp, mate));
  }
  /* Final position: crown on the winner's king, a mark on the loser's, \u00bd on both after a draw. */
  function endMarks(pos) {
    var g = an.g, mated = CL.legalMoves(pos).length === 0 && CL.inCheck(pos);
    var winner = g.outcome === 'D' ? null : (g.outcome === 'W' ? g.color : (g.color === 'w' ? 'b' : 'w'));
    if (mated) winner = pos.turn === 'w' ? 'b' : 'w'; // the board decides when it is mate
    ['w', 'b'].forEach(function (c) {
      var k = -1; for (var i = 0; i < 64; i++) if (pos.board[i] === (c === 'w' ? 'K' : 'k')) k = i;
      if (k < 0) return;
      var kind = !winner ? 'draw' : (c === winner ? 'win' : (mated ? 'mate' : 'lose'));
      var xy = sqXY(k), m = h('span', 'endmark ' + kind);
      m.innerHTML = kind === 'win' ? '<svg viewBox="0 0 24 24"><path d="M4 18h16l1.5-10-5 4L12 5l-4.5 7-5-4z" fill="currentColor"/></svg>'
        : kind === 'draw' ? '\u00bd' : kind === 'mate' ? '#'
        : '<svg viewBox="0 0 24 24"><path d="M6 3v18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M7 4h11l-3 4 3 4H7z" fill="currentColor"/></svg>';
      m.title = kind === 'win' ? 'Winner' : kind === 'draw' ? 'Draw' : kind === 'mate' ? 'Checkmated' : 'Lost';
      m.style.left = Math.min(263, xy.x + S - 15) + 'px'; m.style.top = Math.max(1, xy.y - 4) + 'px';
      an.dom.board.appendChild(m);
    });
  }
  function badge(sq, R) {
    var xy = sqXY(sq), b = h('span', 'badge', R.mark);
    b.style.background = R.color; b.style.left = (xy.x + S - 13) + 'px'; b.style.top = (xy.y - 4) + 'px';
    if (xy.y < 4) b.style.top = '1px'; if (xy.x + S - 13 > 263) b.style.left = '263px';
    b.title = R.name; an.dom.board.appendChild(b);
  }
  function geniusFx(sq) {
    if (reduced()) return;
    var xy = sqXY(sq), fx = h('div', 'fx'); fx.style.left = xy.x + 'px'; fx.style.top = xy.y + 'px';
    fx.appendChild(h('span', 'rg'));
    for (var i = 0; i < 10; i++) { var p = h('span', 'pt'); p.style.setProperty('--a', (i * 36) + 'deg'); p.style.animationDelay = (i % 2 ? .05 : 0) + 's'; fx.appendChild(p); }
    fx.appendChild(h('span', 'bg', '!!'));
    an.dom.board.appendChild(fx);
    an.dom.board.classList.remove('genius'); void an.dom.board.offsetWidth; an.dom.board.classList.add('genius');
    an.dom.cap.classList.add('shine');
    setTimeout(function () { fx.remove(); }, 1000);
  }
  function arrow(u, color) {
    var a = sqXY(CL.sqIndex(u.slice(0, 2))), b = sqXY(CL.sqIndex(u.slice(2, 4)));
    var x1 = a.x + S / 2, y1 = a.y + S / 2, x2 = b.x + S / 2, y2 = b.y + S / 2, dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    if (!len) return;
    var ux = dx / len, uy = dy / len, hx = x2 - ux * 12, hy = y2 - uy * 12, w = 4.2, hw = 10;
    var pts = [[x1 + uy * w, y1 - ux * w], [hx + uy * w, hy - ux * w], [hx + uy * hw, hy - ux * hw], [x2 - ux * 2, y2 - uy * 2], [hx - uy * hw, hy + ux * hw], [hx - uy * w, hy + ux * w], [x1 - uy * w, y1 + ux * w]];
    an.dom.arrows.appendChild(A.el('polygon', { points: pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' '), fill: color }));
  }
  function moveList() {
    var inner = an.dom.inner, ex = an.explore, rows = [], cur;
    inner.textContent = '';
    if (!ex) {
      rows.push({ n: '', s: 'Start', go: 0, plain: true });
      an.g.detail.s.forEach(function (s, i) { rows.push({ n: (Math.floor(i / 2) + 1) + (i % 2 ? '\u2026' : '.'), s: s, lab: labelAt(i), go: i + 1 }); });
      cur = an.ply;
    } else {
      rows.push({ n: '', s: 'From Move ' + (Math.floor(ex.base / 2) + 1), go: 0, plain: true });
      ex.sans.forEach(function (s, i) { var ply = ex.base + i; rows.push({ n: (Math.floor(ply / 2) + 1) + (ply % 2 ? '\u2026' : '.'), s: s, go: i + 1 }); });
      cur = ex.idx;
    }
    rows.forEach(function (r, idx) {
      var b = h('button', 'mrow' + (idx === cur ? ' cur' : '')); b.appendChild(h('span', 'n', r.n)); b.appendChild(h('span', 's' + (r.plain ? '' : ' raw'), r.s));
      if (r.lab) {
        var R = A.RATING[r.lab], lb = h('span', 'lb'), ic = h('i', '', R.mark); ic.style.background = R.color;
        lb.appendChild(ic); lb.appendChild(document.createTextNode(R.name)); lb.style.color = R.color; b.appendChild(lb);
      }
      b.addEventListener('click', function () { if (ex) exploreGo(r.go); else go(r.go); });
      inner.appendChild(b);
    });
    inner.style.transform = 'translateY(' + (63 / 2 - 21 / 2 - cur * 21) + 'px)';
  }
  function navBar() {
    var nv = an.dom.nav, ex = an.explore, n = an.g.detail.m.length, at = ex ? ex.idx : an.ply, max = ex ? ex.moves.length : n;
    nv.textContent = '';
    function nb(ic, label, fn, dis) { var b = h('button'); b.title = label; b.setAttribute('aria-label', label); b.appendChild(icon(ic)); b.disabled = dis; b.addEventListener('click', fn); nv.appendChild(b); }
    nb('first', 'First move', function () { ex ? exploreGo(0) : go(0); }, at === 0);
    nb('prev', 'Previous move', function () { step(-1); }, !ex && at === 0);
    if (ex) { var bg = h('button', 'mid explore', 'Back to game'); bg.addEventListener('click', backToGame); nv.appendChild(bg); }
    else nv.appendChild(h('span', 'mid', 'Move ' + Math.ceil(at / 2) + ' of ' + Math.ceil(n / 2)));
    if (!ex) { nv.lastChild.style.display = 'grid'; nv.lastChild.style.placeItems = 'center'; }
    nb('next', 'Next move', function () { step(1); }, at === max);
    nb('last', 'Last move', function () { ex ? exploreGo(max) : go(n); }, at === max);
  }

  /* ---------- live Stockfish for your own moves ---------- */
  async function liveEngine() {
    if (live.eng) return live.eng;
    var names = ['stockfish-19-lite-single.js', 'stockfish.js', 'stockfish-18-lite-single.js', 'stockfish-17.1-lite-single.js'], url = null;
    for (var i = 0; i < names.length && !url; i++) { try { var r = await fetch('engine/' + names[i], { method: 'HEAD' }); if (r.ok) url = 'engine/' + names[i]; } catch (e) {} }
    if (!url) throw new Error('missing');
    var e = new UciEngine(new Worker(url)); await e.init(); live.eng = e; return e;
  }
  async function liveAnalyse(pos) {
    var t = ++live.token;
    var white = pos.turn === 'w' ? 1 : -1;
    function show(l, final) {
      if (t !== live.token || !an || !an.explore || !an.dom.liveSub) return;
      var cp = white * l.cp, mate = l.mate === null || l.mate === undefined ? null : white * l.mate;
      setEval(cp, mate); an.dom.liveEv.textContent = fmtEval(cp, mate);
      an.dom.arrows.textContent = '';
      var best = l.pv && l.pv[0];
      if (best) {
        arrow(best, 'rgba(78,142,247,.85)');
        var bm = byUci(pos, best), san = bm ? CL.moveToSan(pos, bm) : best;
        an.dom.liveSub.innerHTML = 'Best: <i class="raw"></i> \u00b7 Depth ' + (l.depth || '') + (final ? '' : '\u2026'); an.dom.liveSub.firstElementChild.textContent = san;
      }
    }
    try {
      var e = await liveEngine();
      if (t !== live.token) return;
      e.stop();
      var res = await e.analyseFen(CL.toFen(pos), 18, 1, function (l) { if (l.depth >= 6) show(l, false); });
      show({ cp: res.cp, mate: res.mate, pv: res.pv && res.pv.length ? res.pv : [res.best], depth: res.depth }, true);
    } catch (err) {
      live.failed = true;
      if (t === live.token && an && an.dom.liveSub) an.dom.liveSub.textContent = 'Engine unavailable';
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $layer.classList.contains('on')) { closePop(); return; }
    if (current() === 'train' && tr && tr.done && !document.querySelector('.lvup, .ratesheet') && (e.key === 'Enter' || e.key === 'ArrowRight') && !/INPUT/.test((document.activeElement || {}).tagName || '')) { e.preventDefault(); tr = null; renderTrainPick(); return; }
    if (current() !== 'analysis' || !an || !an.dom || /INPUT|SELECT/.test((document.activeElement || {}).tagName || '')) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { step(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { step(-1); e.preventDefault(); }
    else if (e.key === 'Home') { an.explore ? exploreGo(0) : go(0); e.preventDefault(); }
    else if (e.key === 'End') { an.explore ? exploreGo(an.explore.moves.length) : go(an.g.detail.m.length); e.preventDefault(); }
    else if (e.key === 'Escape') { if (an.explore) backToGame(); else back(); }
  });

  /* ================= settings ================= */
  function sec(title) { var s = h('section', 'sec'); s.appendChild(h('h3', '', title)); var c = h('div', 'card'); s.appendChild(c); $view.appendChild(s); return c; }
  function row(card, label, sub, control) {
    var r = h('div', 'set'), l = h('span'); l.appendChild(document.createTextNode(label)); if (sub) l.appendChild(h('small', '', sub));
    r.appendChild(l); if (control) r.appendChild(control); card.appendChild(r); return r;
  }
  function toggle(val, on, label) {
    var w = h('label', 'sw'), i = h('input'); i.type = 'checkbox'; i.checked = !!val; if (label) i.setAttribute('aria-label', label);
    w.appendChild(i); w.appendChild(h('i')); i.addEventListener('change', function () { on(i.checked); }); return w;
  }
  function segmented(opts, val, on) {
    var d = h('div', 'seg');
    opts.forEach(function (o) {
      var b = h('button', '', o[1]); b.setAttribute('aria-pressed', String(o[0] === val));
      b.addEventListener('click', function () { Array.prototype.forEach.call(d.children, function (c) { c.setAttribute('aria-pressed', 'false'); }); b.setAttribute('aria-pressed', 'true'); on(o[0]); });
      d.appendChild(b);
    });
    return d;
  }
  function numInput(val, min, max, on, label) {
    var i = h('input', 'num'); i.type = 'number'; i.min = min; i.max = max; i.value = val; if (label) i.setAttribute('aria-label', label);
    i.addEventListener('change', function () { var v = Math.max(min, Math.min(max, parseInt(i.value, 10) || 0)); i.value = v; on(v); }); return i;
  }
  function mini(label, ic, cls, on) { var b = h('button', 'mini' + (cls ? ' ' + cls : '')); b.appendChild(icon(ic)); b.appendChild(h('span', '', label)); b.addEventListener('click', on); return b; }
  var dirty = false;
  function changed(patch) { dirty = true; return save(patch); }

  /* little pictures for the appearance choices */
  function themeShot(t) {
    var pal = t === 'dark' ? ['#000', '#13202F', '#F7F3E8'] : ['#F7F3E8', '#FFFDF8', '#13202F'];
    var svg = '<svg viewBox="0 0 90 60" xmlns="http://www.w3.org/2000/svg">';
    if (t === 'system') svg += '<defs><clipPath id="half"><rect x="45" width="45" height="60"/></clipPath></defs>';
    function body(p, clip) {
      return '<g' + (clip ? ' clip-path="url(#half)"' : '') + '><rect width="90" height="60" fill="' + p[0] + '"/><rect x="8" y="8" width="74" height="18" rx="5" fill="' + p[1] + '"/>' +
        '<rect x="13" y="13" width="22" height="4" rx="2" fill="' + p[2] + '"/><rect x="13" y="19" width="14" height="3" rx="1.5" fill="' + p[2] + '" opacity=".4"/>' +
        '<rect x="8" y="31" width="35" height="21" rx="5" fill="' + p[1] + '"/><rect x="47" y="31" width="35" height="21" rx="5" fill="' + p[1] + '"/>' +
        '<path d="M51 47l7-6 6 3 8-8 6 4" stroke="#F2B84B" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="20" cy="42" r="5" fill="#3DBA6F"/></g>';
    }
    if (t === 'system') svg += body(['#F7F3E8', '#FFFDF8', '#13202F']) + body(['#000', '#13202F', '#F7F3E8'], true);
    else svg += body(pal);
    return svg + '</svg>';
  }
  function boardShot(k) {
    var c = BOARDS[k], s = '<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg">';
    for (var r = 0; r < 4; r++) for (var f = 0; f < 4; f++) s += '<rect x="' + f * 10 + '" y="' + r * 10 + '" width="10" height="10" fill="' + ((r + f) % 2 ? c[1] : c[0]) + '"/>';
    s += '<g transform="translate(10 10) scale(.1)"><path d="M28 78C29 60 36 52 43 46 36 46 29 50 23 57L21 48C25 38 35 28 46 24V14l9 7C70 23 80 38 77 60L75 78z" fill="#F7F3E8" stroke="#1B2432" stroke-width="5"/></g>';
    return s + '</svg>';
  }
  function previews(items, val, shot, on, cls) {
    var d = h('div', 'previews' + (cls ? ' ' + cls : ''));
    items.forEach(function (it) {
      var b = h('button', 'pv'); b.setAttribute('aria-pressed', String(it[0] === val)); b.setAttribute('aria-label', it[1]);
      var s = h('span', 'shot'); s.innerHTML = shot(it[0]); b.appendChild(s); b.appendChild(h('span', '', it[1]));
      b.addEventListener('click', function () { Array.prototype.forEach.call(d.children, function (c) { c.setAttribute('aria-pressed', 'false'); }); b.setAttribute('aria-pressed', 'true'); on(it[0]); });
      d.appendChild(b);
    });
    return d;
  }

  function renderSettings() {
    var c = sec('Accounts');
    settings.accounts.forEach(function (a, i) {
      var r = h('div', 'acct'); r.appendChild(toggle(a.active, function (v) { a.active = v; changed({ accounts: settings.accounts }); }, 'Use ' + a.name));
      r.appendChild(h('b', 'raw', a.name)); r.appendChild(h('em', 'raw', a.site === 'lichess' ? 'Lichess' : 'Chess.com'));
      var rm = h('button', 'tbtn'); rm.title = 'Remove account'; rm.setAttribute('aria-label', 'Remove ' + a.name); rm.appendChild(icon('trash'));
      rm.addEventListener('click', function () { settings.accounts.splice(i, 1); changed({ accounts: settings.accounts }); render(false); }); r.appendChild(rm); c.appendChild(r);
    });
    var add = h('div', 'set add'), sel = h('select', 'sel raw'); sel.setAttribute('aria-label', 'Site');
    [['chess.com', 'Chess.com'], ['lichess', 'Lichess']].forEach(function (o) { var op = h('option', '', o[1]); op.value = o[0]; sel.appendChild(op); });
    var nm = h('input', 'txt'); nm.placeholder = 'Username'; nm.setAttribute('aria-label', 'New account username'); nm.autocomplete = 'off';
    var ab = mini('Add', 'plus', '', function () { var v = nm.value.trim(); if (!v) return; settings.accounts.push({ site: sel.value, name: v, active: true }); changed({ accounts: settings.accounts }); render(false); });
    nm.addEventListener('keydown', function (e) { if (e.key === 'Enter') ab.click(); });
    add.appendChild(sel); add.appendChild(nm); add.appendChild(ab); c.appendChild(add);

    c = sec('Session');
    row(c, 'Break between sessions', 'Minutes without a game', numInput(settings.pauseMin, 5, 600, function (v) { changed({ pauseMin: v }); }, 'Break between sessions in minutes'));
    var fm = h('div', 'seg'); FORMATS.forEach(function (f) {
      var b = h('button', '', FNAME[f]); b.setAttribute('aria-pressed', String(settings.formats[f]));
      b.addEventListener('click', function () { settings.formats[f] = !settings.formats[f]; b.setAttribute('aria-pressed', String(settings.formats[f])); changed({ formats: settings.formats }); });
      fm.appendChild(b);
    });
    row(c, 'Time controls', null, fm);
    row(c, 'Rated games only', null, toggle(settings.ratedOnly, function (v) { changed({ ratedOnly: v }); }, 'Rated games only'));
    row(c, 'Elo on home screen', null, segmented([['perFormat', 'Per format'], ['combined', 'Combined']], settings.eloMode, function (v) { save({ eloMode: v }); }));

    c = sec('Analysis');
    row(c, 'Stockfish analysis', 'Runs on this computer', toggle(settings.engineOn, function (v) { changed({ engineOn: v }); }, 'Stockfish analysis'));
    row(c, 'Depth', 'Deeper is slower', segmented([[10, 'Fast'], [12, 'Normal'], [16, 'Deep']], settings.depth, function (v) { save({ depth: v }); }));
    row(c, 'Analyse games', null, segmented([['auto', 'Auto'], ['manual', 'Manual']], settings.analysis, function (v) { changed({ analysis: v }); }));
    row(c, 'Accuracy shown', null, segmented([['site', 'Site'], ['chessr', 'Gambit']], settings.accSource, function (v) { changed({ accSource: v }); }));
    var lg = h('div', 'set col'); lg.appendChild(h('span', '', 'Move labels'));
    var leg = h('div', 'legend');
    LEGEND.forEach(function (k) {
      var R = A.RATING[k], d = h('div'), i = h('i', '', R.mark); i.style.background = R.color; d.appendChild(i);
      var t = h('span'); t.appendChild(document.createTextNode(R.name)); t.appendChild(h('small', '', R.tip)); d.appendChild(t); leg.appendChild(d);
    });
    lg.appendChild(leg); c.appendChild(lg);
    row(c, 'Saved analyses', null, mini('Clear', 'trash', 'danger', function () {
      chrome.storage.local.get(null, function (all) {
        var ks = Object.keys(all).filter(function (k) { return /^acc\d:/.test(k); }).concat(['engineStatus']);
        chrome.storage.local.remove(ks, function () { dirty = true; });
      });
    }));

    c = sec('Appearance');
    var th = h('div', 'set col'); th.appendChild(h('span', '', 'Theme'));
    th.appendChild(previews([['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], settings.theme, themeShot, function (v) { save({ theme: v }); }));
    c.appendChild(th);
    var bt = h('div', 'set col'); bt.appendChild(h('span', '', 'Board'));
    bt.appendChild(previews(Object.keys(BOARDS).map(function (k) { return [k, k === 'chessr' ? 'Gambit' : k[0].toUpperCase() + k.slice(1)]; }), settings.boardTheme, boardShot, function (v) { save({ boardTheme: v }); }, 'b5'));
    c.appendChild(bt);
    row(c, 'Board coordinates', null, toggle(settings.coords, function (v) { save({ coords: v }); }, 'Board coordinates'));
    row(c, 'Elo badge on icon', null, toggle(settings.badge, function (v) { changed({ badge: v }); }, 'Elo badge on icon'));
    row(c, 'Sound effects', null, toggle(settings.sound !== false, function (v) { save({ sound: v }).then(function () { if (v) Sfx.play('correct'); render(false); }); }, 'Sound effects'));
    if (settings.sound !== false) row(c, 'Volume', null, segmented([['low', 'Low'], ['med', 'Medium'], ['high', 'High']], settings.soundVol || 'med', function (v) { save({ soundVol: v }).then(function () { Sfx.play('move'); }); }));
    var ls = h('select', 'sel'); ls.appendChild(h('option', '', 'English')); ls.setAttribute('aria-label', 'Language'); row(c, 'Language', null, ls);

    c = sec('Alerts');
    row(c, 'Stop-loss', 'Notify at this elo drop (0 = off)', numInput(settings.stopLoss, 0, 500, function (v) { save({ stopLoss: v }); }, 'Stop-loss'));
    row(c, 'Break after games', '0 = off', numInput(settings.breakGames, 0, 100, function (v) { save({ breakGames: v }); }, 'Break after games'));
    row(c, 'Break after minutes', '0 = off', numInput(settings.breakMin, 0, 600, function (v) { save({ breakMin: v }); }, 'Break after minutes'));
    row(c, 'Break after losses in a row', '0 = off', numInput(settings.breakLosses, 0, 20, function (v) { save({ breakLosses: v }); }, 'Break after losses in a row'));
    row(c, 'Test a reminder', 'Sent by Chrome, never on the game page', mini('Send', 'bell', '', function () { chrome.runtime.sendMessage({ target: 'background', type: 'testNotification' }, function () { void chrome.runtime.lastError; }); }));

    c = sec('Gambit');
    row(c, 'Rate Gambit', 'On the Chrome Web Store', mini('Rate', 'star', '', function () { openUrl(STORE_REVIEWS); }));
    row(c, 'Report a problem', 'Opens Gambit on GitHub', mini('Report', 'flag', '', function () { openUrl(SUPPORT_URL); }));

    c = sec('Data');
    var ex = h('div', 'btns'); ex.appendChild(mini('CSV', 'download', '', exportCsv)); ex.appendChild(mini('PGN', 'download', '', exportSessionPgn));
    row(c, 'Session games', null, ex);
    var del = mini('Delete all data', 'trash', 'danger', function () {
      if (!armedDelete) { armedDelete = true; del.classList.add('armed'); del.lastChild.textContent = 'Tap again to confirm'; setTimeout(function () { armedDelete = false; del.classList.remove('armed'); del.lastChild.textContent = 'Delete all data'; }, 4000); return; }
      chrome.storage.local.clear(function () { settings = Chessr.withDefaults({}); data = { session: null, all: [], streak: null, errors: [] }; stack = ['home']; applyTheme(); render(true); });
    });
    row(c, 'Everything Gambit Stores', null, del);
    var pv = h('div', 'privacy'); var pp = h('p'); pp.innerHTML = 'Gambit Reads Your Finished Games From The Public <span class="raw">Chess.com</span> And Lichess APIs. Analysis Runs On This Computer With Stockfish. Nothing Is Sent Anywhere Else.'; pv.appendChild(pp); void (h('p', '', 'Chessr reads your finished games from the public chess.com and Lichess APIs. Analysis runs on this computer with Stockfish. Nothing is sent anywhere else.'));
    pv.appendChild(h('p', '', 'Stored on this computer: your settings, your game history and the analysis of your games.')); c.appendChild(pv);
  }
  function exportCsv() {
    var s = data.session; if (!s) return;
    var rows = [['date', 'site', 'opponent', 'result', 'format', 'time_control', 'elo_change', 'accuracy']];
    s.games.forEach(function (g) {
      rows.push([new Date(g.end).toISOString(), g.site, g.opp, outName(g.outcome).toLowerCase(), g.fmt || '', g.tc || '',
        typeof g.delta === 'number' ? g.delta : '', typeof g.accuracy === 'number' ? g.accuracy.toFixed(1) : '']);
    });
    var csv = rows.map(function (r) { return r.map(function (v) { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'chessr-session.csv'; a.click();
  }

  function exportSessionPgn() {
    var s = data.session; if (!s) return;
    var txt = s.games.filter(function (g) { return g.detail || g.movesText; }).map(function (g) { return Chessr.toPgn(g, accName(g)); }).join('\n');
    saveFile(txt, 'gambit-session-' + Chessr.dayKey(s.start) + '.pgn', 'application/x-chess-pgn');
  }
  function saveFile(content, name, type) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type: type })); a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function flash(btn, text) {
    var old = btn.lastChild.textContent; btn.lastChild.textContent = text; btn.classList.add('done');
    setTimeout(function () { btn.lastChild.textContent = old; btn.classList.remove('done'); }, 1600);
  }


  /* ---------- rating goals ---------- */
  function goalTrend(fmt) {
    var games = data.all.filter(function (g) { return g.fmt === fmt && typeof g.rating === 'number'; });
    if (!games.length) return null;
    var acct = games[games.length - 1].acct;
    games = games.filter(function (g) { return g.acct === acct; });
    var now = games[games.length - 1].rating, from = Date.now() - 30 * DAY;
    var recent = games.filter(function (g) { return g.end >= from; });
    var out = { now: now, n: recent.length, slope: null };
    if (recent.length < 5) return out;
    // least-squares slope of rating against time, in elo per day
    var mx = 0, my = 0; recent.forEach(function (g) { mx += g.end / DAY; my += g.rating; }); mx /= recent.length; my /= recent.length;
    var num = 0, den = 0; recent.forEach(function (g) { var dx = g.end / DAY - mx; num += dx * (g.rating - my); den += dx * dx; });
    out.slope = den ? num / den : 0; out.change = recent[recent.length - 1].rating - recent[0].rating;
    return out;
  }
  function goalsCard() {
    var fm = FORMATS.filter(function (f) { return settings.formats[f]; });
    if (!fm.length) return;
    var goals = settings.goals || {};
    $view.appendChild(h('div', 'sh', 'Goals'));
    var c = h('div', 'card goals');
    fm.forEach(function (f) {
      var tr = goalTrend(f), gl = goals[f], r = h('div', 'goal');
      var top = h('div', 'gt'); top.appendChild(icon(f)); top.appendChild(h('b', '', FNAME[f]));
      var val = h('span', 'gv');
      if (gl && tr) { val.appendChild(h('b', '', String(tr.now))); val.appendChild(h('small', '', ' / ' + gl.target)); }
      else val.appendChild(h('small', '', tr ? 'Now ' + tr.now : 'No games yet'));
      top.appendChild(val);
      var edit = h('button', 'gedit', gl ? 'Edit' : 'Set goal'); top.appendChild(edit); r.appendChild(top);
      if (gl && tr) {
        var span = Math.max(1, gl.target - gl.from), done = Math.max(0, Math.min(1, (tr.now - gl.from) / span));
        var bar = h('div', 'track gbar'), fill = h('i'); fill.style.width = Math.max(2, done * 100) + '%'; bar.appendChild(fill); r.appendChild(bar);
        var msg;
        if (tr.now >= gl.target) msg = 'Goal reached. Set a new one!';
        else if (tr.slope === null) msg = 'Play 5 or more games in 30 days for an estimate.';
        else if (tr.slope < 0.2) msg = (gl.target - tr.now) + ' to go. Not on track at your current form (' + sgn(tr.change) + ' in 30 days).';
        else {
          var days = (gl.target - tr.now) / tr.slope, when = new Date(Date.now() + days * DAY);
          msg = (gl.target - tr.now) + ' to go. At ' + sgn(Math.round(tr.slope * 7)) + ' a week, around ' +
            when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: when.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined }) + '.';
          if (days > 730) msg = (gl.target - tr.now) + ' to go. At your current pace that is more than two years away.';
        }
        r.appendChild(h('small', 'gmsg', msg));
      }
      edit.addEventListener('click', function () {
        if (r.querySelector('.gform')) return;
        var form = h('div', 'gform'), inp = h('input', 'num');
        inp.type = 'number'; inp.min = 100; inp.max = 3500; inp.value = gl ? gl.target : (tr ? Math.ceil((tr.now + 100) / 50) * 50 : 1000); inp.setAttribute('aria-label', FNAME[f] + ' goal');
        form.appendChild(h('span', '', 'Target')); form.appendChild(inp);
        var ok = mini('Save', 'check', '', function () {
          var v = Math.max(100, Math.min(3500, parseInt(inp.value, 10) || 0));
          var g2 = Object.assign({}, settings.goals || {}); g2[f] = { target: v, from: tr ? Math.min(tr.now, v - 1) : v - 100, set: Date.now() };
          save({ goals: g2 }).then(function () { render(false); });
        });
        form.appendChild(ok);
        if (gl) form.appendChild(mini('Remove', 'trash', 'danger', function () { var g2 = Object.assign({}, settings.goals || {}); delete g2[f]; save({ goals: g2 }).then(function () { render(false); }); }));
        r.appendChild(form); inp.focus(); inp.select();
        inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') ok.click(); });
      });
      c.appendChild(r);
    });
    $view.appendChild(c);
  }

  /* ================= trainer: your own mistakes, spaced repetition ================= */
  var TRAIN_LABELS = { mistake: 1, blunder: 1, miss: 1 };
  var TRAIN_PER_GAME = 4; // the biggest blunders and misses of a game, not every slip
  var BOX_DAYS = [0, 1, 3, 7]; // three correct solves in a row = mastered, and nothing waits longer than a week
  var XP_OK = 10, XP_HINT = 4, XP_MASTER = 20, XP_BRILLIANT = 25, XP_BRILLIANT_HINT = 10;
  var LEVELS = [
    { n: 'Pawn', xp: 0, p: 'P' }, { n: 'Knight', xp: 50, p: 'N' }, { n: 'Bishop', xp: 120, p: 'B' }, { n: 'Rook', xp: 220, p: 'R' },
    { n: 'Queen', xp: 350, p: 'Q' }, { n: 'King', xp: 520, p: 'K' }, { n: 'Candidate Master', xp: 740, p: 'K' },
    { n: 'Master', xp: 1020, p: 'K' }, { n: 'Grandmaster', xp: 1400, p: 'K' }
  ];
  function levelOf(xp) { var i = 0; while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].xp) i++; return i; }
  var trainState = null; // { cards: { id: { box, due, n, ok, last } }, today: { day, solved } }
  var tr = null;         // the puzzle on screen
  function loadTrainState() {
    return new Promise(function (res) { chrome.storage.local.get('trainer', function (o) { trainState = o.trainer || { cards: {} }; if (typeof trainState.xp !== 'number') trainState.xp = 0; res(trainState); }); });
  }
  function saveTrainState() { chrome.storage.local.set({ trainer: trainState }); }
  function allPuzzles() {
    var out = [];
    data.all.forEach(function (g) {
      var d = g.detail; if (!d || !d.l || !d.b) return;
      var mine = [];
      for (var i = 0; i < d.m.length; i++) {
        if ((i % 2 ? 'b' : 'w') !== g.color) continue;
        var lab = LABELS[d.l.charCodeAt(i) - 48];
        if (!TRAIN_LABELS[lab]) continue;
        var best = d.b[i]; if (!best || best === d.m[i]) continue;
        // how much winning chance the move threw away, from the mover's side
        var a = d.e[i], z = d.e[i + 1], sgn = g.color === 'w' ? 1 : -1;
        var loss = typeof a === 'number' && typeof z === 'number' ? winPct(sgn * a) - winPct(sgn * z) : 0;
        mine.push({ id: Chessr.gameKey(g) + '#' + i, g: g, ply: i, best: best, played: d.m[i], san: d.s[i], lab: lab, ev: d.e[i], loss: loss });
      }
      // nobody plays perfectly: keep only the few biggest mistakes of each game
      mine.sort(function (x, y) { return y.loss - x.loss || x.ply - y.ply; });
      mine.slice(0, TRAIN_PER_GAME).forEach(function (x) { out.push(x); });
    });
    return out;
  }
  function trainQueue() {
    var cards = (trainState && trainState.cards) || {}, now = Date.now();
    var all = allPuzzles(), due = [], fresh = [], mastered = 0, next = null;
    all.forEach(function (p) {
      var c = cards[p.id];
      if (!c) { fresh.push(p); return; }
      if (c.box >= BOX_DAYS.length - 1) mastered++;
      if (c.due > now + 7 * DAY) c.due = now + 7 * DAY; // older versions waited up to 35 days
      if (c.due <= now) due.push(p); else if (!next || c.due < next) next = c.due;
    });
    due.sort(function (a, b) { return cards[a.id].box - cards[b.id].box || cards[a.id].due - cards[b.id].due; });
    fresh.sort(function (a, b) { return b.g.end - a.g.end || a.ply - b.ply; });
    return { all: all, due: due.concat(fresh), total: all.length, mastered: mastered, next: next, seen: Object.keys(cards).length };
  }
  function leaveTrain() { if (tr) { tr.token++; } live.token++; if (live.eng) live.eng.stop(); tr = null; }
  function posAt(g, ply) { var pos = CL.startPosition(); for (var i = 0; i < ply; i++) { var m = byUci(pos, g.detail.m[i]); if (!m) return null; pos = CL.makeMove(pos, m); } return pos; }
  function grade(p, result, bril) {
    // result: 'ok' (solved), 'hint' (solved with a hint), 'fail'. Returns the XP won.
    var cards = trainState.cards, c = cards[p.id] || { box: 0, due: 0, n: 0, ok: 0 };
    var wasDue = !c.n || c.due <= Date.now(), wasBox = c.box, gain = 0, bonus = 0, lvBefore = levelOf(trainState.xp || 0);
    c.n++; c.last = Date.now();
    if (result === 'ok') { c.ok++; c.box = Math.min(BOX_DAYS.length - 1, c.box + 1); c.due = Date.now() + BOX_DAYS[c.box] * DAY; }
    else if (result === 'hint') { c.due = Date.now() + DAY; }
    else { c.box = 0; c.due = Date.now() + 10 * 6e4; } // comes back in 10 minutes
    cards[p.id] = c;
    // XP only for positions that were waiting, so practising a finished one cannot be farmed
    var xpBefore = trainState.xp || 0;
    if (wasDue && result === 'ok') { gain = bril ? XP_BRILLIANT : XP_OK; if (wasBox < BOX_DAYS.length - 1 && c.box >= BOX_DAYS.length - 1) bonus = XP_MASTER; }
    else if (wasDue && result === 'hint') gain = bril ? XP_BRILLIANT_HINT : XP_HINT;
    trainState.xp = (trainState.xp || 0) + gain + bonus;
    var day = Chessr.dayKey(Date.now());
    if (!trainState.today || trainState.today.day !== day) trainState.today = { day: day, solved: 0, tried: 0 };
    trainState.today.tried++; if (result === 'ok') trainState.today.solved++;
    saveTrainState();
    return { gain: gain, bonus: bonus, mastered: bonus > 0, up: levelOf(trainState.xp) > lvBefore, from: xpBefore, to: trainState.xp, bril: !!bril };
  }
  function xpFrac(xp) { var i = levelOf(xp), L = LEVELS[i], N = LEVELS[i + 1]; return N ? Math.min(1, (xp - L.xp) / (N.xp - L.xp)) : 1; }
  function xpStrip(opt) {
    var xp = trainState.xp || 0, i = levelOf(xp), L = LEVELS[i], N = LEVELS[i + 1];
    var box = h('div', 'xp'), disc = h('span', 'xpdisc'); disc.appendChild(pieceSvg(L.p)); box.appendChild(disc);
    var mid = h('div', 'xpmid'), top = h('div', 'xptop');
    top.appendChild(h('b', '', L.n)); top.appendChild(h('small', '', 'Level ' + (i + 1)));
    var num = h('small', 'xpnum', N ? (opt && opt.empty ? 0 : xp - L.xp) + ' / ' + (N.xp - L.xp) + ' XP' : xp + ' XP · Max');
    top.appendChild(num); mid.appendChild(top);
    var track = h('div', 'xptrack'), fill = h('i'); fill.style.width = opt && opt.empty ? '0%' : xpFrac(xp) * 100 + '%'; track.appendChild(fill); mid.appendChild(track);
    box.appendChild(mid);
    box.setAttribute('role', 'img'); box.setAttribute('aria-label', 'Level ' + (i + 1) + ', ' + L.n + (N ? ', ' + (xp - L.xp) + ' of ' + (N.xp - L.xp) + ' XP' : ', max level'));
    return box;
  }
  // grow the bar slowly from the old XP to the new, with a green +XP that rises from it
  function xpAnimate(r) {
    var strip = $view.querySelector('.xp'), total = r.gain + r.bonus; if (!strip || !total) return;
    var i0 = levelOf(r.from), i1 = levelOf(r.to), L0 = LEVELS[i0], N0 = LEVELS[i0 + 1];
    if (reduced()) { strip.replaceWith(xpStrip()); if (i1 > i0) showLevelUp(i1); return; }
    var fill = strip.querySelector('.xptrack i'), num = strip.querySelector('.xpnum'), DUR = 1700;
    var pop = h('span', 'xpgain', '+' + total + ' XP'), sr = strip.getBoundingClientRect();
    pop.style.top = (sr.top - 4) + 'px'; pop.style.right = (document.documentElement.clientWidth - sr.right + 70) + 'px';
    document.body.appendChild(pop); setTimeout(function () { pop.remove(); }, 2600);
    setTimeout(function () { Sfx.play('xp', Math.round(total / 2)); }, 350);
    strip.classList.add('gain'); fill.classList.add('grow');
    fill.style.transition = 'width ' + DUR + 'ms cubic-bezier(.25,.6,.2,1)'; void fill.offsetWidth;
    fill.style.width = (i1 > i0 ? 1 : xpFrac(r.to)) * 100 + '%';
    var from = r.from - L0.xp, to = (i1 > i0 && N0 ? N0.xp : r.to) - L0.xp, span = N0 ? N0.xp - L0.xp : 0, t0 = performance.now();
    (function tick(now) {
      var k = Math.min(1, (now - t0) / DUR), e = 1 - Math.pow(1 - k, 3);
      if (span) num.textContent = Math.round(from + (to - from) * e) + ' / ' + span + ' XP';
      if (k < 1 && strip.isConnected) requestAnimationFrame(tick);
    })(t0);
    setTimeout(function () {
      strip.classList.remove('gain'); fill.classList.remove('grow');
      if (i1 > i0 && strip.isConnected) {
        showLevelUp(i1, function () {
          var cur = $view.querySelector('.xp'); if (!cur) return;
          var nu = xpStrip({ empty: true }); cur.replaceWith(nu);
          var f2 = nu.querySelector('.xptrack i'), n2 = nu.querySelector('.xpnum'), L1 = LEVELS[i1], N1 = LEVELS[i1 + 1], t1 = performance.now();
          setTimeout(function () {
            f2.style.transition = 'width 1100ms cubic-bezier(.25,.6,.2,1)'; void f2.offsetWidth; f2.style.width = xpFrac(r.to) * 100 + '%';
            nu.classList.add('gain'); setTimeout(function () { nu.classList.remove('gain'); }, 1200);
            if (N1) (function tick(now) { var k = Math.min(1, (now - t1 - 80) / 1100); if (k > 0) n2.textContent = Math.round((r.to - L1.xp) * (1 - Math.pow(1 - k, 3))) + ' / ' + (N1.xp - L1.xp) + ' XP'; if (k < 1 && nu.isConnected) requestAnimationFrame(tick); })(t1);
          }, 120);
          setTimeout(maybeAskRating, 1700);
        });
      }
    }, DUR + 150);
  }
  // ---- rating: asked once, right after a success moment (the first level-up), never on install
  var STORE_REVIEWS = 'https://chromewebstore.google.com/detail/bkhpkabakfggkfeaghohmnlmhamnkgcf/reviews';
  var SUPPORT_URL = 'https://github.com/thenercs/Gambit/issues';
  function openUrl(u) { try { chrome.tabs.create({ url: u }); } catch (e) { window.open(u, '_blank'); } }
  function maybeAskRating() {
    chrome.storage.local.get('rateAsked', function (o) {
      if (o.rateAsked || document.querySelector('.lvup')) return;
      chrome.storage.local.set({ rateAsked: Date.now() }, showRateSheet);
    });
  }
  function showRateSheet() {
    if (document.querySelector('.ratesheet')) return;
    var back = h('div', 'rateback'), sh = h('div', 'ratesheet'), closed = false, before = document.activeElement;
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'rateT'); sh.setAttribute('aria-describedby', 'rateD');
    var st = h('span', 'ratestar'); st.appendChild(icon('star')); sh.appendChild(st);
    var t = h('b', '', 'Enjoying Gambit?'); t.id = 'rateT'; sh.appendChild(t);
    var d = h('p', '', 'A quick rating on the Chrome Web Store helps other players find it. Honest ratings only, good or bad.'); d.id = 'rateD'; sh.appendChild(d);
    var row = h('div', 'ratebtns'), later = h('button', 'ratelater', 'Not now'), go = h('button', 'ratego', 'Rate Gambit');
    later.type = go.type = 'button'; row.appendChild(later); row.appendChild(go); sh.appendChild(row);
    function close() {
      if (closed) return; closed = true; document.removeEventListener('keydown', key, true);
      sh.classList.add('out'); back.classList.add('out');
      setTimeout(function () { sh.remove(); back.remove(); if (before && before.focus) try { before.focus(); } catch (e) {} }, 220);
    }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === go ? later : go).focus(); }
      else if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') e.stopPropagation();
    }
    go.addEventListener('click', function () { openUrl(STORE_REVIEWS); close(); });
    later.addEventListener('click', close); back.addEventListener('click', close);
    document.addEventListener('keydown', key, true);
    document.body.appendChild(back); document.body.appendChild(sh); go.focus();
  }
  // the full-screen celebration for a new level
  function showLevelUp(i, done) {
    var L = LEVELS[i], ov = h('div', 'lvup'), closed = false; Sfx.play('levelup');
    ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-label', 'Level up. You are now a ' + L.n + '.'); ov.tabIndex = -1;
    ov.appendChild(h('div', 'lvrays'));
    var cols = ['#F2B84B', '#1FC8B4', '#E5534B', '#4E8EF7', '#F7F3E8', '#3DBA6F'];
    for (var k = 0; k < 90; k++) {
      var c = h('i', 'lvc'), a = Math.random() * Math.PI * 2, d = 110 + Math.random() * 330;
      c.style.setProperty('--dx', Math.round(Math.cos(a) * d) + 'px'); c.style.setProperty('--dy', Math.round(Math.sin(a) * d) + 'px');
      c.style.setProperty('--r', Math.round(Math.random() * 900 - 450) + 'deg'); c.style.background = cols[k % cols.length];
      c.style.animationDelay = (k < 45 ? 0 : .55) + Math.random() * .12 + 's'; c.style.width = (5 + Math.random() * 6) + 'px'; c.style.height = (8 + Math.random() * 8) + 'px';
      ov.appendChild(c);
    }
    var kinds = ['P', 'N', 'B', 'R', 'Q', 'K'];
    for (var j = 0; j < 16; j++) {
      var f = h('span', 'lvfall'); f.appendChild(pieceSvg(kinds[j % 6]));
      f.style.left = (Math.random() * 92) + '%'; f.style.animationDelay = (Math.random() * 2.2) + 's'; f.style.animationDuration = (2.2 + Math.random() * 1.6) + 's';
      f.style.setProperty('--r', Math.round(Math.random() * 360 - 180) + 'deg'); f.style.width = f.style.height = (22 + Math.random() * 18) + 'px';
      ov.appendChild(f);
    }
    var core = h('div', 'lvcore');
    core.appendChild(h('span', 'lvring')); core.appendChild(h('span', 'lvring r2'));
    var disc = h('div', 'lvdisc'); disc.appendChild(pieceSvg(L.p)); core.appendChild(disc);
    core.appendChild(h('div', 'lvtitle', 'Level Up!'));
    core.appendChild(h('div', 'lvnum', 'Level ' + (i + 1)));
    core.appendChild(h('div', 'lvname', L.n));
    core.appendChild(h('div', 'lvtap', 'Tap to continue'));
    ov.appendChild(core); document.body.appendChild(ov); ov.focus();
    function close() {
      if (closed) return; closed = true; document.removeEventListener('keydown', key, true);
      ov.classList.add('out'); setTimeout(function () { ov.remove(); if (done) done(); }, 260);
    }
    function key(e) { if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); close(); } }
    document.addEventListener('keydown', key, true);
    ov.addEventListener('click', close);
    setTimeout(close, 9000);
  }
  function renderTrain(pick) {
    if (!trainState) { loadTrainState().then(function () { if (current() === 'train') render(false); }); return; }
    var q = trainQueue();
    var head = h('div', 'thead');
    function chip(label, v, cl) { var d = h('div', 'tchip' + (cl ? ' ' + cl : '')); d.appendChild(h('b', '', String(v))); d.appendChild(h('small', '', ' ' + label)); head.appendChild(d); }
    var td = trainState.today && trainState.today.day === Chessr.dayKey(Date.now()) ? trainState.today : { solved: 0 };
    chip('Waiting', q.due.length, q.due.length ? 'hot' : ''); chip('Solved today', td.solved); chip('Mastered', q.mastered + ' / ' + q.total);
    if (q.total) { var xc = h('div', 'xpcard'); xc.appendChild(xpStrip()); xc.appendChild(head); $view.appendChild(xc); }
    else $view.appendChild(head);
    if (!q.total) {
      var e = h('div', 'empty'); e.appendChild(icon('train')); e.appendChild(h('div', '', 'No mistakes to train yet. When Gambit analyses your games, every mistake, miss and blunder you make becomes a position here.'));
      $view.appendChild(e); return;
    }
    var p = pick || (tr && tr.p && !tr.done ? tr.p : null) || nextPuzzle(q.due);
    if (!p) {
      var dn = h('div', 'empty'); dn.appendChild(icon('check', 'ico big'));
      dn.appendChild(h('div', '', 'All caught up. ' + (q.next ? 'The next position comes back ' + whenText(q.next) + '.' : '')));
      var any = h('button', 'more', 'Practise a random position'); any.addEventListener('click', function () { var all = q.all.slice(), pk = null; tr = null;
        for (var n = 0; n < 12 && !pk; n++) { var c = all[Math.floor(Math.random() * all.length)]; if (!sameAsLast(c) || all.length < 2) pk = c; }
        renderTrainPick(pk || all[0]); });
      dn.appendChild(any); $view.appendChild(dn); return;
    }
    buildTrain(p);
  }
  // the position on the board, without move counters: two games can reach the same position
  function puzzleKey(p) { var pos = posAt(p.g, p.ply); return pos ? CL.toFen(pos).split(' ').slice(0, 4).join(' ') + '|' + p.best : p.id; }
  // the puzzle shown last, kept with the trainer state so it also holds after the popup is reopened
  function sameAsLast(p) { var lastPuzzle = trainState && trainState.last; return !!(lastPuzzle && p && (p.id === lastPuzzle.id || puzzleKey(p) === lastPuzzle.key)); }
  function nextPuzzle(list) { for (var i = 0; i < list.length; i++) if (!sameAsLast(list[i])) return list[i]; return null; }
  function renderTrainPick(p) { $view.textContent = ''; renderBar(); renderTrain(p); }
  function whenText(ms) {
    var d = ms - Date.now(); if (d < 36e5) return 'in ' + Math.max(1, Math.round(d / 6e4)) + ' min';
    if (d < 20 * 36e5) return 'in ' + Math.round(d / 36e5) + ' h';
    if (d < 1.5 * DAY) return 'tomorrow';
    return 'on ' + new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
  }
  function buildTrain(p) {
    var lk = puzzleKey(p); if (!trainState.last || trainState.last.id !== p.id) { trainState.last = { id: p.id, key: lk }; saveTrainState(); }
    var pos = posAt(p.g, p.ply); if (!pos) { grade(p, 'ok'); return; }
    var prevMove = p.ply > 0 ? p.g.detail.m[p.ply - 1] : null;
    tr = { p: p, pos: pos, start: pos, sel: -1, els: {}, token: (tr ? tr.token : 0) + 1, done: false, hint: false, color: p.g.color };
    var card = h('div', 'card tprompt');
    var trow = h('div', 'trow'), t1 = h('b', '', (pos.turn === 'w' ? 'White' : 'Black') + ' To Move'); trow.appendChild(t1);
    var tags = h('span', 'ttags'); trow.appendChild(tags); card.appendChild(trow);
    var sub = h('small'); sub.appendChild(document.createTextNode('Vs ')); sub.appendChild(h('span', 'raw', p.g.opp));
    sub.appendChild(document.createTextNode(' · ' + new Date(p.g.end).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' · move ' + (Math.floor(p.ply / 2) + 1)));
    card.appendChild(sub); $view.appendChild(card);
    var board = h('div', 'board tboard'), sqs = h('div', 'sqs'), pcs = h('div', 'pcs'), arrows = A.el('svg', { class: 'arrows', viewBox: '0 0 280 280' }), cells = [];
    var w = tr.color === 'w';
    for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
      var file = w ? c : 7 - c, rank = w ? 7 - r : r, id = rank * 8 + file;
      var cell = h('div', 'sq ' + ((file + rank) % 2 ? 'l' : 'd'));
      if (settings.coords) { if (c === 0) cell.appendChild(h('span', 'cr', String(rank + 1))); if (r === 7) cell.appendChild(h('span', 'cf', 'abcdefgh'[file])); }
      cells[id] = cell; sqs.appendChild(cell);
    }
    board.appendChild(sqs); board.appendChild(pcs); board.appendChild(arrows);
    var bw = h('div', 'twrap'); bw.appendChild(board); $view.appendChild(bw);
    var fb = h('div', 'tfb'); $view.appendChild(fb);
    var btns = h('div', 'tbtns'); $view.appendChild(btns);
    tr.dom = { board: board, pcs: pcs, cells: cells, arrows: arrows, fb: fb, btns: btns, trow: trow, tags: tags, wrap: bw };
    var bm0 = byUci(pos, p.best), af0 = bm0 && CL.makeMove(pos, bm0);
    tr.mate1 = !!(af0 && CL.inCheck(af0) && CL.legalMoves(af0).length === 0);
    if (tr.mate1) { var mt = h('span', 'tmate'); mt.appendChild(h('i', '', '#')); mt.appendChild(document.createTextNode('Mate In 1')); mt.title = 'There is a checkmate in one move'; tags.appendChild(mt); }
    tr.bril = (trainState.bril || {})[p.id] === true;
    if (tr.bril) tPill();
    tr.brilP = tBrilliant(p, tr);
    if (prevMove) { cells[CL.sqIndex(prevMove.slice(0, 2))].classList.add('q-last'); cells[CL.sqIndex(prevMove.slice(2, 4))].classList.add('q-last'); }
    tPlace(pos);
    tInput(board);
    tButtons('start');
    tFeedback('', 'Your move. In the game you played ' + M(p.san) + ', ' + (A.RATING[p.lab] ? A.RATING[p.lab].verb.replace(/^is /, '') : p.lab) + '.', 'idle');
  }
  function tPill() {
    if (!tr || tr.dom.tags.querySelector('.tbril')) return;
    var pill = h('span', 'tbril'); pill.appendChild(document.createTextNode('Brilliant Move'));
    var lg = h('i', 'tblogo', A.RATING.brilliant.mark); pill.appendChild(lg);
    pill.title = 'A sound sacrifice. Worth ' + XP_BRILLIANT + ' XP.'; tr.dom.tags.insertBefore(pill, tr.dom.tags.firstChild);
  }
  // is the best move a sound sacrifice? Same test as the game review, run once per position and remembered
  async function tBrilliant(p, cur) {
    var memo = trainState.bril = trainState.bril || {};
    if (p.id in memo) return memo[p.id];
    var out = false;
    try {
      var start = posAt(p.g, p.ply), e = await liveEngine();
      if (!tr || tr !== cur) return false;
      e.stop();
      var r = await e.analyseFen(CL.toFen(start), 12, 2);
      if (r && r.pv && r.pv[0] === p.best && r.cp2 !== null && r.cp2 !== undefined) {
        out = ChessrAccuracy.isSacrifice(start, p.best, r.pv.slice(1)) && winPct(r.cp) >= 50 && winPct(r.cp2) <= 97;
      }
    } catch (err) { return false; }
    memo[p.id] = out; saveTrainState();
    if (out && tr === cur) { tr.bril = true; if (!tr.done) tPill(); }
    return out;
  }
  // text with chess moves in [[ ]]: the moves keep their own case (e4 must not become E4)
  function rich(tag, str) {
    var el = h(tag); String(str).split(/(\[\[.*?\]\])/).forEach(function (part) {
      if (!part) return; var m = /^\[\[(.*)\]\]$/.exec(part);
      el.appendChild(m ? h('span', 'raw', m[1]) : document.createTextNode(part));
    }); return el;
  }
  function M(san) { return '[[' + san + ']]'; }
  function tXY(sq) { var f = sq & 7, r = sq >> 3, w = tr.color === 'w'; return { x: (w ? f : 7 - f) * S, y: (w ? 7 - r : r) * S }; }
  function tAt(x, y) { var c = Math.floor(x / S), r = Math.floor(y / S); if (c < 0 || c > 7 || r < 0 || r > 7) return -1; var w = tr.color === 'w'; return (w ? 7 - r : r) * 8 + (w ? c : 7 - c); }
  function tPlace(pos) {
    tr.dom.pcs.textContent = ''; tr.els = {};
    pos.board.forEach(function (pc, sq) {
      if (!pc) return;
      var el = h('div', 'pc'); el.appendChild(pieceSvg(pc)); var xy = tXY(sq); el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)';
      tr.dom.pcs.appendChild(el); tr.els[sq] = el;
    });
  }
  function tMarks() {
    tr.dom.cells.forEach(function (c) { c.classList.remove('q-sel', 'q-dot', 'q-cap'); });
    if (tr.sel < 0 || tr.done) return;
    tr.dom.cells[tr.sel].classList.add('q-sel');
    legalFrom(tr.pos, tr.sel).forEach(function (m) { tr.dom.cells[m.to].classList.add(tr.pos.board[m.to] || m.ep ? 'q-cap' : 'q-dot'); });
  }
  function tInput(board) {
    var drag = null;
    function local(ev) { var r = board.getBoundingClientRect(); return { x: (ev.clientX - r.left) * 280 / r.width, y: (ev.clientY - r.top) * 280 / r.height }; }
    board.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0 || !tr || tr.done || tr.busy) return;
      var p = local(ev), sq = tAt(p.x, p.y); if (sq < 0) return;
      if (tr.sel >= 0 && tr.sel !== sq) { var m = tPick(legalFrom(tr.pos, tr.sel), sq); if (m) { tTry(m); return; } }
      if (!ownPiece(tr.pos, sq)) { tr.sel = -1; tMarks(); return; }
      tr.sel = sq; tMarks();
      var el = tr.els[sq]; if (!el) return;
      drag = { sq: sq, el: el, moved: false, sx: p.x, sy: p.y }; board.setPointerCapture(ev.pointerId);
    });
    board.addEventListener('pointermove', function (ev) {
      if (!drag) return; var p = local(ev);
      if (!drag.moved && Math.abs(p.x - drag.sx) + Math.abs(p.y - drag.sy) < 4) return;
      drag.moved = true; drag.el.classList.add('drag'); drag.el.style.transform = 'translate(' + (p.x - S / 2) + 'px,' + (p.y - S / 2) + 'px)';
    });
    function end(ev) {
      if (!drag) return; var d = drag; drag = null; d.el.classList.remove('drag');
      if (!d.moved || !tr) return;
      var p = local(ev), to = tAt(p.x, p.y), m = to >= 0 ? tPick(legalFrom(tr.pos, d.sq), to) : null;
      if (m) { tTry(m); return; }
      var xy = tXY(d.sq); d.el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)';
    }
    board.addEventListener('pointerup', end); board.addEventListener('pointercancel', end);
  }
  function tPick(moves, to) {
    var c = moves.filter(function (m) { return m.to === to; }); if (!c.length) return null;
    var exact = c.filter(function (m) { return CL.moveToUci(m) === tr.p.best; })[0];
    return exact || c.filter(function (m) { return !m.promo || m.promo === 'q'; })[0] || c[0];
  }
  function tMove(m) {
    var from = m.from, to = m.to, el = tr.els[from];
    if (tr.els[to]) { tr.els[to].remove(); delete tr.els[to]; }
    if (m.ep) { var cs = to + (tr.pos.turn === 'w' ? -8 : 8); if (tr.els[cs]) { tr.els[cs].remove(); delete tr.els[cs]; } }
    if (el) { var xy = tXY(to); el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)'; tr.els[to] = el; delete tr.els[from]; }
    var next = CL.makeMove(tr.pos, m);
    moveSound(tr.pos, next, !!m.castle);
    if (m.castle || m.promo) setTimeout(function () { if (tr) tPlace(next); }, 130);
    tr.dom.cells.forEach(function (c) { c.classList.remove('q-last'); });
    tr.dom.cells[from].classList.add('q-last'); tr.dom.cells[to].classList.add('q-last');
    tr.pos = next; tr.sel = -1; tMarks();
  }
  function tArrow(u, color) {
    tr.dom.arrows.textContent = '';
    var a = tXY(CL.sqIndex(u.slice(0, 2))), b = tXY(CL.sqIndex(u.slice(2, 4)));
    var x1 = a.x + S / 2, y1 = a.y + S / 2, x2 = b.x + S / 2, y2 = b.y + S / 2, dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
    var hx = x2 - ux * 12, hy = y2 - uy * 12, w = 4.5, hw = 10;
    var pts = [[x1 - uy * w, y1 + ux * w], [hx - uy * w, hy + ux * w], [hx - uy * hw, hy + ux * hw], [x2, y2], [hx + uy * hw, hy - ux * hw], [hx + uy * w, hy - ux * w], [x1 + uy * w, y1 - ux * w]];
    tr.dom.arrows.appendChild(A.el('polygon', { points: pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' '), fill: color }));
  }
  function tFeedback(title, text, kind) {
    var fb = tr.dom.fb; fb.className = 'tfb ' + (kind || ''); fb.textContent = '';
    if (kind === 'ok' || kind === 'bad' || kind === 'think' || kind === 'shown') { var ic = h('span', 'tic'); if (kind === 'think') ic.appendChild(h('span', 'mini-ring')); else ic.textContent = kind === 'ok' || kind === 'shown' ? '✓' : '✕'; fb.appendChild(ic); }
    var t = h('div', 'ttx'); if (title) t.appendChild(rich('b', title)); if (text) t.appendChild(rich('small', text)); fb.appendChild(t);
  }
  function tButtons(state) {
    var b = tr.dom.btns; b.textContent = '';
    if (state === 'start') {
      b.appendChild(mini('Hint', 'bulb', 'wide', function () {
        if (tr.done) return; tr.hint = true; var from = CL.sqIndex(tr.p.best.slice(0, 2));
        tr.dom.cells[from].classList.add('q-hint'); Sfx.play('hint'); tFeedback('Hint', 'Look at the highlighted piece.', 'idle');
      }));
      b.appendChild(mini('Show solution', 'eye', 'wide', function () { if (!tr.done) tReveal(null); }));
    } else {
      var p = tr.p;
      b.appendChild(mini('Open game', 'analysis', 'wide', function () { var k = Chessr.gameKey(p.g); leaveTrain(); openGame(k); }));
      var nx = mini('Next', 'next', 'wide primary', function () { tr = null; renderTrainPick(); });
      b.appendChild(nx); setTimeout(function () { nx.focus(); }, 50);
    }
  }
  function sanOf(pos, u) { var m = byUci(pos, u); return m ? CL.moveToSan(pos, m) : u; }
  async function tTry(m) {
    var p = tr.p, u = CL.moveToUci(m), before = tr.start, san = CL.moveToSan(tr.pos, m);
    tMove(m);
    var cur = tr;
    if (u === p.best) { tr.busy = true; try { await tr.brilP; } catch (err) {} if (tr !== cur) return; tr.busy = false; return tSolved(san, false); }
    if (u === p.played) return tReveal(M(san) + ' is the move you played in the game.');
    // another move can be just as good: ask Stockfish
    tr.busy = true; var tok = tr.token;
    tFeedback('Checking ' + M(san) + '…', 'Stockfish is looking at your move.', 'think');
    try {
      try { await tr.brilP; } catch (err2) {} if (!tr || tr.token !== tok) return;
      var e = await liveEngine(); if (!tr || tr.token !== tok) return;
      e.stop();
      var after = await e.analyseFen(CL.toFen(tr.pos), 12, 1);
      if (!tr || tr.token !== tok) return;
      var mine = -after.cp; // score from the mover's side
      var bestMine = tr.color === 'w' ? p.ev : -p.ev;
      var good = (after.mate !== null && after.mate !== undefined && after.mate < 0) || mine >= bestMine - 60 || (bestMine > 300 && mine > 250);
      tr.busy = false;
      if (good) return tSolved(san, true);
      tReveal(M(san) + ' is not it (' + M(fmtEval(tr.color === 'w' ? mine : -mine, null)) + ').');
    } catch (err) {
      if (!tr || tr.token !== tok) return; tr.busy = false;
      tReveal(M(san) + ' is not the engine’s move.');
    }
  }
  function tSolved(san, alt) {
    var bril = !!tr.bril && !alt;
    tr.done = true; var r = grade(tr.p, tr.hint ? 'hint' : 'ok', bril);
    var c = trainState.cards[tr.p.id], to = CL.sqIndex(tr.p.best.slice(2, 4));
    var mated = CL.legalMoves(tr.pos).length === 0 && CL.inCheck(tr.pos);
    if (bril) { tGenius(to); setTimeout(function () { Sfx.play('brilliant'); }, 80); }
    else { tr.dom.board.classList.add('ok'); setTimeout(function () { Sfx.play('correct'); }, mated ? 260 : 120); }
    if (r.mastered) setTimeout(function () { Sfx.play('mastered'); }, 700);
    tFeedback(bril ? M(san) + ' is brilliant!' : (mated ? M(san) + ' is checkmate!' : (alt ? M(san) + ' works too!' : M(san) + ' is correct!')),
      (bril ? A.RATING.brilliant.tip + '. ' : '') + (alt ? 'The engine’s first choice was ' + M(sanOf(tr.start, tr.p.best)) + '. ' : '') +
      (tr.hint ? 'Solved with a hint, so it comes back tomorrow.' : (r.mastered ? 'Mastered.' : 'Next review ' + whenText(c.due) + '.')), 'ok');
    tEndMarks(tr.pos);
    xpAnimate(r);
    if (!alt) tArrow(tr.p.best, 'rgba(61,186,111,.85)');
    tButtons('end');
  }
  function tGenius(sq) {
    var R = A.RATING.brilliant, xy = tXY(sq), board = tr.dom.board;
    var bd = h('span', 'badge', R.mark);
    bd.style.background = R.color; bd.style.left = Math.min(263, xy.x + S - 13) + 'px'; bd.style.top = Math.max(1, xy.y - 4) + 'px'; bd.title = R.name;
    if (reduced()) { board.appendChild(bd); return; }
    bd.style.animationDelay = '1.45s'; board.appendChild(bd);
    // the effect sits over the board but may spill past its edges
    var wrap = tr.dom.wrap, ox = board.offsetLeft, oy = board.offsetTop, cx = ox + xy.x + S / 2, cy = oy + xy.y + S / 2;
    var fx = h('div', 'bfx'); fx.style.setProperty('--cx', cx + 'px'); fx.style.setProperty('--cy', cy + 'px');
    fx.style.setProperty('--bx', (ox + 140) + 'px'); fx.style.setProperty('--by', (oy + 140) + 'px');
    var flash = h('div', 'bflash'); flash.style.left = ox + 'px'; flash.style.top = oy + 'px'; fx.appendChild(flash);
    fx.appendChild(h('div', 'brays'));
    for (var w = 0; w < 3; w++) { var ring = h('span', 'bwave'); ring.style.animationDelay = (w * 0.16) + 's'; fx.appendChild(ring); }
    var cols = ['#1FC8B4', '#7FF0E2', '#FFFFFF', '#F2B84B', '#1BACA6'];
    for (var i = 0; i < 34; i++) {
      var p = h('span', 'bspark' + (i % 4 === 0 ? ' star' : '')), a = (i / 34) * Math.PI * 2 + Math.random() * 0.3, d = 70 + Math.random() * 150;
      p.style.setProperty('--dx', Math.round(Math.cos(a) * d) + 'px'); p.style.setProperty('--dy', Math.round(Math.sin(a) * d) + 'px');
      p.style.setProperty('--r', Math.round(Math.random() * 540 - 270) + 'deg'); p.style.background = i % 4 === 0 ? 'none' : cols[i % cols.length];
      if (i % 4 === 0) { p.textContent = '\u2726'; p.style.color = cols[(i / 4) % cols.length]; }
      p.style.animationDelay = (Math.random() * 0.12) + 's'; fx.appendChild(p);
    }
    var big = h('div', 'bbig', R.mark); fx.appendChild(big);
    var dx = (ox + xy.x + S - 4.5) - (ox + 140), dy = (oy + Math.max(1, xy.y - 4) + 8.5) - (oy + 140);
    big.style.setProperty('--tx', dx + 'px'); big.style.setProperty('--ty', dy + 'px');
    fx.appendChild(h('div', 'bword', 'Brilliant!'));
    wrap.appendChild(fx);
    board.classList.remove('genius', 'bril'); void board.offsetWidth; board.classList.add('bril');
    setTimeout(function () { fx.remove(); board.classList.remove('bril'); }, 2100);
  }
  // checkmate: a crown on the winner's king and a # on the mated one, as in the game review
  function tEndMarks(pos) {
    if (CL.legalMoves(pos).length || !CL.inCheck(pos)) return;
    var winner = pos.turn === 'w' ? 'b' : 'w';
    ['w', 'b'].forEach(function (col) {
      var k = -1; for (var i = 0; i < 64; i++) if (pos.board[i] === (col === 'w' ? 'K' : 'k')) k = i;
      if (k < 0) return;
      var win = col === winner, xy = tXY(k), m = h('span', 'endmark ' + (win ? 'win' : 'mate'));
      if (win) m.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 18h16l1.5-10-5 4L12 5l-4.5 7-5-4z" fill="currentColor"/></svg>'; else { m.textContent = '#'; tr.dom.cells[k].classList.add('q-check'); }
      m.title = win ? 'Winner' : 'Checkmated';
      m.style.left = Math.min(263, xy.x + S - 15) + 'px'; m.style.top = Math.max(1, xy.y - 4) + 'px';
      tr.dom.board.appendChild(m);
    });
  }
  function tReveal(msg) {
    tr.done = true; grade(tr.p, 'fail');
    var startPos = tr.start, p = tr.p, tok = tr.token;
    tr.sel = -1; tMarks();
    Sfx.play(msg ? 'wrong' : 'reveal');
    if (msg) {
      // a wrong move: shake, then put the board back and point at the best move
      tr.dom.board.classList.add('bad');
      setTimeout(function () {
        if (!tr) return;
        tr.pos = startPos; tPlace(startPos); tr.dom.cells.forEach(function (c) { c.classList.remove('q-last', 'q-hint'); });
        tArrow(p.best, 'rgba(78,142,247,.85)');
      }, 650);
    } else {
      // Show solution: draw the arrow, then slide the best move across the board
      tr.dom.cells.forEach(function (c) { c.classList.remove('q-hint'); });
      tArrow(p.best, 'rgba(78,142,247,.85)');
      setTimeout(function () {
        if (!tr || tr.token !== tok || tr.pos !== startPos) return;
        var m = byUci(startPos, p.best), el = m && tr.els[m.from]; if (!m || !el) return;
        var from = m.from, to = m.to, cs = m.ep ? to + (startPos.turn === 'w' ? -8 : 8) : to, cap = tr.els[cs];
        if (cap) { cap.classList.add('gone'); delete tr.els[cs]; }
        var xy = tXY(to);
        el.style.transition = 'transform .5s cubic-bezier(.3,.7,.2,1)'; el.style.transform = 'translate(' + xy.x + 'px,' + xy.y + 'px)';
        tr.els[to] = el; delete tr.els[from];
        tr.dom.cells[from].classList.add('q-last'); tr.dom.cells[to].classList.add('q-last');
        var next = CL.makeMove(startPos, m); tr.pos = next;
        setTimeout(function () { if (tr && tr.token === tok) moveSound(startPos, next, !!m.castle); }, 420);
        if (m.castle || m.promo) setTimeout(function () { if (tr && tr.token === tok) tPlace(next); }, 560);
        if (CL.inCheck(next)) setTimeout(function () {
          if (!tr || tr.token !== tok) return;
          for (var i = 0; i < 64; i++) if (next.board[i] === (next.turn === 'w' ? 'K' : 'k')) tr.dom.cells[i].classList.add('q-check');
          tEndMarks(next);
        }, 450);
      }, 600);
    }
    // a wrong move gets a cross; asking to be shown the solution is not a mistake, so it gets a tick
    tFeedback('Best was ' + M(sanOf(startPos, p.best)), (msg ? msg + ' ' : '') + 'This position comes back in 10 minutes.', msg ? 'bad' : 'shown');
    tButtons('end');
  }

  /* ---------- PGN popover ---------- */
  function openPgn(g) {
    closePop();
    var pgn = Chessr.toPgn(g, accName(g));
    $layer.classList.add('on');
    var p = h('div', 'pop wide'); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Export PGN');
    var ph = h('div', 'ph'); ph.appendChild(icon('pgn'));
    var t = h('div'); t.appendChild(h('b', '', 'Export PGN'));
    t.appendChild(h('small', '', g.detail ? 'With Gambit’s move labels and evals' : 'Moves only, not analysed yet')); ph.appendChild(t); p.appendChild(ph);
    var pre = h('pre', 'pgnbox raw', pgn); p.appendChild(pre);
    var bs = h('div', 'pbtns');
    var cp = mini('Copy', 'copy', 'wide', function () {
      navigator.clipboard.writeText(pgn).then(function () { flash(cp, 'Copied'); }, function () { flash(cp, 'Copy failed'); });
    });
    var dl = mini('Download', 'download', 'wide', function () {
      saveFile(pgn, 'gambit-' + Chessr.dayKey(g.end) + '-vs-' + String(g.opp).replace(/[^\w-]+/g, '') + '.pgn', 'application/x-chess-pgn'); flash(dl, 'Saved');
    });
    bs.appendChild(cp); bs.appendChild(dl); p.appendChild(bs);
    p.appendChild(h('div', 'note', 'Paste it into any analysis board, such as Lichess → Tools → Import game.'));
    $layer.appendChild(p);
    p.addEventListener('click', function (e) { e.stopPropagation(); });
  }

  /* ---------- your stats ---------- */
  var STAT_RANGES = [['30', '30 Days'], ['90', '90 Days'], ['all', 'All']];
  function pct(x) { return x === null || x === undefined ? '–' : Math.round(x * 100) + '%'; }
  function renderStats() {
    if (!ui.srange) ui.srange = '30';
    var head = h('div', 'shead'), seg = h('div', 'seg');
    STAT_RANGES.forEach(function (r) {
      var b = h('button', '', r[1]); b.setAttribute('aria-pressed', String(ui.srange === r[0]));
      b.addEventListener('click', function () { ui.srange = r[0]; render(false); }); seg.appendChild(b);
    });
    head.appendChild(seg); $view.appendChild(head);
    var from = ui.srange === 'all' ? 0 : Date.now() - parseInt(ui.srange, 10) * DAY;
    var list = data.all.filter(function (g) { return g.end >= from; });
    if (list.length < 5) {
      goalsCard();
      $view.appendChild(h('div', 'empty', list.length ? 'Play a few more games to see your stats.' : 'No games in this period.'));
      return;
    }
    goalsCard();
    var st = Chessr.statsOf(list, settings.pauseMin * 60 * 1000);
    var grid = h('div', 'sgrid');
    function tile(label, val, cl) { var t = h('div', 'card stile'); t.appendChild(h('small', '', label)); t.appendChild(h('b', cl || '', val)); grid.appendChild(t); }
    tile('Games', String(st.total.n)); tile('Score', pct(st.total.score));
    tile('Accuracy', st.total.avgAcc === null ? '–' : st.total.avgAcc.toFixed(1) + '%');
    $view.appendChild(grid);

    // time of day
    var MIN = 3;
    var ok = st.buckets.filter(function (b) { return b.n >= MIN; });
    var best = ok.slice().sort(function (a, b) { return b.score - a.score; })[0];
    var worst = ok.slice().sort(function (a, b) { return a.score - b.score; })[0];
    $view.appendChild(h('div', 'sh', 'Time Of Day'));
    var tc = h('div', 'card bars');
    st.buckets.forEach(function (b) {
      var r = h('div', 'brow2' + (b.n < MIN ? ' thin' : '') + (best && b === best && ok.length > 1 ? ' best' : ''));
      var l = h('span', 'bl'); l.appendChild(icon(b.key)); l.appendChild(h('span', '', b.label));
      l.appendChild(h('small', '', String(b.from).padStart(2, '0') + '–' + String(b.to % 24).padStart(2, '0'))); r.appendChild(l);
      var tr = h('span', 'track'), fill = h('i'); fill.style.width = (b.score === null ? 0 : Math.max(2, b.score * 100)) + '%'; tr.appendChild(fill); r.appendChild(tr);
      var v = h('span', 'bv'); v.appendChild(h('b', '', b.n ? pct(b.score) : '–')); v.appendChild(h('small', '', b.n + (b.n === 1 ? ' game' : ' games'))); r.appendChild(v);
      r.title = b.label + ': ' + b.w + ' wins, ' + b.d + ' draws, ' + b.l + ' losses' + (b.n ? ', elo ' + sgn(b.net) : '');
      tc.appendChild(r);
    });
    if (best && worst && best !== worst && best.score - worst.score >= 0.08)
      tc.appendChild(h('div', 'snote', 'You score ' + pct(best.score) + ' in the ' + best.label.toLowerCase() + ' and ' + pct(worst.score) + ' at ' + (worst.key === 'night' ? 'night' : 'the ' + worst.label.toLowerCase()) + '.'));
    $view.appendChild(tc);

    // weekdays
    $view.appendChild(h('div', 'sh', 'Weekdays'));
    var wc = h('div', 'card week'), maxN = Math.max.apply(null, st.days.map(function (d) { return d.n; }));
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach(function (name, i) {
      var d = st.days[i], col = h('div', 'wd' + (d.n < MIN ? ' thin' : ''));
      col.appendChild(h('b', '', d.n ? pct(d.score) : '–'));
      var tr = h('span', 'vtrack'), f = h('i'); f.style.height = (d.score === null ? 0 : Math.max(3, d.score * 100)) + '%';
      f.style.opacity = d.n ? (0.45 + 0.55 * d.n / maxN).toFixed(2) : 0; tr.appendChild(f); col.appendChild(tr);
      col.appendChild(h('small', '', name)); col.title = name + ': ' + d.n + ' games, ' + d.w + '–' + d.d + '–' + d.l;
      wc.appendChild(col);
    });
    $view.appendChild(wc);

    // tilt
    $view.appendChild(h('div', 'sh', 'After A Loss'));
    var tl = h('div', 'card hl');
    function line(label, val, cl) { var r = h('div'); r.appendChild(h('span', '', label)); r.appendChild(h('b', cl || '', val)); tl.appendChild(r); }
    line('Score in the next game after a loss', st.afterLoss.n ? pct(st.afterLoss.score) + ' (' + st.afterLoss.n + ')' : '–',
      st.afterLoss.n && st.afterWin.n && st.afterLoss.score < st.afterWin.score - 0.05 ? 'down-t' : '');
    line('Score in the next game after a win', st.afterWin.n ? pct(st.afterWin.score) + ' (' + st.afterWin.n + ')' : '–');
    line('Time to next game after a loss', st.gapAfterLoss === null ? '–' : dur(st.gapAfterLoss));
    line('Time to next game after a win', st.gapAfterWin === null ? '–' : dur(st.gapAfterWin));
    $view.appendChild(tl);
    if (st.afterLoss.n >= 5 && st.afterWin.n >= 5) {
      var diff = st.afterWin.score - st.afterLoss.score;
      $view.appendChild(h('div', 'foot', diff > 0.05 ? 'Your score drops from ' + pct(st.afterWin.score) + ' to ' + pct(st.afterLoss.score) + ' right after a loss. A short break may help.' :
        'Losses do not seem to throw you off. Nice.'));
    }

    // openings
    ['w', 'b'].forEach(function (c) {
      var ops = st.openings[c].slice(0, 5);
      $view.appendChild(h('div', 'sh', c === 'w' ? 'Openings As White' : 'Openings As Black'));
      var oc = h('div', 'card bars ops');
      if (!ops.length) oc.appendChild(h('div', 'snote', 'No opening names for these games yet.'));
      ops.forEach(function (o) {
        var r = h('div', 'orow');
        var l = h('span', 'on'); l.appendChild(h('b', 'raw', o.name)); l.appendChild(h('small', '', o.n + (o.n === 1 ? ' game' : ' games') + ' · ' + o.w + '–' + o.d + '–' + o.l)); r.appendChild(l);
        var bar = h('span', 'wdl');
        [['W', o.w], ['D', o.d], ['L', o.l]].forEach(function (x) { if (!x[1]) return; var seg2 = h('i', x[0]); seg2.style.flex = String(x[1]); bar.appendChild(seg2); });
        r.appendChild(bar);
        r.appendChild(h('b', 'osc ' + (o.score >= 0.55 ? 'up-t' : o.score <= 0.45 ? 'down-t' : ''), pct(o.score)));
        oc.appendChild(r);
      });
      $view.appendChild(oc);
    });
    $view.appendChild(h('div', 'foot', 'Score counts a win as 1 and a draw as ½. Times use this computer’s clock.'));
  }

  /* ---------- session recap card (an image to share) ---------- */
  var FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';
  function loadImg(svg) {
    return new Promise(function (res) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { res(null); }; i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  }
  function rr(ctx, x, y, w, hh, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r); ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  async function drawRecap(s) {
    var W = 1200, H = 630, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var x = cv.getContext('2d');
    var NAVY = '#13202F', CREAM = '#F7F3E8', AMBER = '#F2B84B', WIN = '#3DBA6F', LOSS = '#E5534B', DRAW = '#9AA3AF', DIM = 'rgba(247,243,232,.58)', LINE = 'rgba(247,243,232,.10)';
    x.fillStyle = NAVY; x.fillRect(0, 0, W, H);
    var glow = x.createRadialGradient(W - 140, 40, 10, W - 140, 40, 560); glow.addColorStop(0, 'rgba(242,184,75,.20)'); glow.addColorStop(1, 'rgba(242,184,75,0)');
    x.fillStyle = glow; x.fillRect(0, 0, W, H);
    // header
    var logo = await loadImg(A.LOGO); if (logo) x.drawImage(logo, 64, 52, 64, 64);
    rr(x, 64.5, 52.5, 63, 63, 15); x.strokeStyle = 'rgba(247,243,232,.18)'; x.lineWidth = 1.5; x.stroke();
    x.fillStyle = CREAM; x.font = '700 34px ' + FONT; x.textBaseline = 'alphabetic'; x.fillText('Gambit', 146, 82);
    x.fillStyle = DIM; x.font = '500 20px ' + FONT; x.fillText('Session Recap', 146, 110);
    var acc = Chessr.activeAccounts(settings)[0];
    var when = new Date(s.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + '  ·  ' + hm(s.start) + '–' + hm(s.lastEnd);
    x.textAlign = 'right'; x.fillStyle = CREAM; x.font = '650 24px ' + FONT; if (acc) x.fillText(acc.name, W - 64, 82);
    x.fillStyle = DIM; x.font = '500 20px ' + FONT; x.fillText(when, W - 64, 110); x.textAlign = 'left';
    // big elo
    var col = s.net > 0 ? WIN : s.net < 0 ? LOSS : CREAM;
    x.fillStyle = DIM; x.font = '600 22px ' + FONT; x.fillText('Session Elo', 64, 198);
    x.fillStyle = col; x.font = '800 150px ' + FONT; x.fillText(sgn(s.net), 56, 338);
    // W / D / L pills
    var px = 64;
    [['W', s.w, WIN, 'Wins'], ['D', s.d, DRAW, 'Draws'], ['L', s.l, LOSS, 'Losses']].forEach(function (it) {
      var label = it[1] + ' ' + it[3]; x.font = '650 24px ' + FONT; var tw = x.measureText(label).width;
      rr(x, px, 372, tw + 58, 46, 23); x.fillStyle = 'rgba(247,243,232,.07)'; x.fill();
      x.beginPath(); x.arc(px + 23, 395, 9, 0, Math.PI * 2); x.fillStyle = it[2]; x.fill();
      x.fillStyle = CREAM; x.fillText(label, px + 42, 404); px += tw + 72;
    });
    // graph panel
    var gx = 640, gy = 160, gw = 496, gh = 260;
    rr(x, gx, gy, gw, gh, 24); x.fillStyle = 'rgba(247,243,232,.05)'; x.fill();
    var pts = s.points.map(function (p) { return p.cum; }), lo = Math.min.apply(null, pts.concat([0])), hi = Math.max.apply(null, pts.concat([0]));
    if (hi - lo < 10) { hi += 5; lo -= 5; }
    var L = gx + 28, R = gx + gw - 28, T = gy + 54, B = gy + gh - 30;
    function X(i) { return L + (R - L) * i / Math.max(1, pts.length - 1); }
    function Y(v) { return T + (B - T) * (hi - v) / (hi - lo); }
    x.fillStyle = DIM; x.font = '600 18px ' + FONT; x.fillText('Elo Over The Session', gx + 28, gy + 36);
    x.setLineDash([6, 8]); x.strokeStyle = LINE; x.lineWidth = 2; x.beginPath(); x.moveTo(L, Y(0)); x.lineTo(R, Y(0)); x.stroke(); x.setLineDash([]);
    var grad = x.createLinearGradient(0, T, 0, B); grad.addColorStop(0, 'rgba(242,184,75,.32)'); grad.addColorStop(1, 'rgba(242,184,75,0)');
    x.beginPath(); pts.forEach(function (v, i) { if (i) x.lineTo(X(i), Y(v)); else x.moveTo(X(i), Y(v)); });
    x.lineTo(X(pts.length - 1), B); x.lineTo(X(0), B); x.closePath(); x.fillStyle = grad; x.fill();
    x.beginPath(); pts.forEach(function (v, i) { if (i) x.lineTo(X(i), Y(v)); else x.moveTo(X(i), Y(v)); });
    x.strokeStyle = AMBER; x.lineWidth = 5; x.lineJoin = 'round'; x.lineCap = 'round'; x.stroke();
    s.points.forEach(function (p, i) {
      if (!p.outcome || pts.length > 40) return;
      x.beginPath(); x.arc(X(i), Y(p.cum), 7, 0, Math.PI * 2); x.fillStyle = p.outcome === 'W' ? WIN : p.outcome === 'L' ? LOSS : DRAW; x.fill();
      x.lineWidth = 3; x.strokeStyle = NAVY; x.stroke();
    });
    // stat row
    var games = s.games, accs = games.filter(function (g) { return typeof g.accuracy === 'number'; });
    var stats = [['Games', String(games.length)], ['Win Rate', Math.round(100 * s.w / games.length) + '%'],
      ['Accuracy', accs.length ? (accs.reduce(function (a, g) { return a + g.accuracy; }, 0) / accs.length).toFixed(1) + '%' : '–'],
      ['Time Played', dur(s.lastEnd - s.start + 6e4)], ['Day Streak', String((data.streak && data.streak.count) || 0)]];
    var sy = 456, sw = (W - 128 - 4 * 16) / 5;
    stats.forEach(function (it, i) {
      var sx = 64 + i * (sw + 16);
      rr(x, sx, sy, sw, 104, 20); x.fillStyle = 'rgba(247,243,232,.06)'; x.fill();
      x.fillStyle = DIM; x.font = '600 18px ' + FONT; x.fillText(it[0], sx + 22, sy + 38);
      x.fillStyle = i === 4 ? AMBER : CREAM; x.font = '750 38px ' + FONT; x.fillText(it[1], sx + 22, sy + 84);
    });
    x.fillStyle = 'rgba(247,243,232,.40)'; x.font = '500 17px ' + FONT; x.textAlign = 'right';
    x.fillText('Tracked with Gambit · Chess Tilt Tracker for Chess.com and Lichess', W - 64, 600); x.textAlign = 'left';
    return cv;
  }
  async function openRecap() {
    var s = data.session; if (!s) return;
    closePop(); $layer.classList.add('on');
    var p = h('div', 'pop wide'); p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Session recap');
    var ph = h('div', 'ph'); ph.appendChild(icon('share'));
    var t = h('div'); t.appendChild(h('b', '', 'Session Recap')); t.appendChild(h('small', '', 'An image to share on Reddit, Discord or with friends')); ph.appendChild(t); p.appendChild(ph);
    var frame = h('div', 'recap'); frame.appendChild(h('span', 'mini-ring')); p.appendChild(frame);
    $layer.appendChild(p); p.addEventListener('click', function (e) { e.stopPropagation(); });
    var cv = await drawRecap(s);
    var blob = await new Promise(function (r) { cv.toBlob(r, 'image/png'); });
    var img = h('img'); img.alt = 'Session recap: ' + sgn(s.net) + ' elo, ' + s.w + ' wins, ' + s.d + ' draws, ' + s.l + ' losses';
    img.src = URL.createObjectURL(blob); frame.textContent = ''; frame.appendChild(img);
    var bs = h('div', 'pbtns');
    var cp = mini('Copy Image', 'copy', 'wide', function () {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(function () { flash(cp, 'Copied'); }, function () { flash(cp, 'Copy failed'); });
    });
    var dl = mini('Download', 'download', 'wide', function () { saveFile(blob, 'gambit-recap-' + Chessr.dayKey(s.start) + '.png'); flash(dl, 'Saved'); });
    bs.appendChild(cp); bs.appendChild(dl); p.appendChild(bs);
  }

  /* ================= render + load ================= */
  function render(animate) {
    var keep = $view.scrollTop; renderBar(); $view.textContent = '';
    if (!settings) return;
    var v = current();
    if (!settings.accounts.length && v === 'home') v = 'login';
    if (v === 'login') { stack = ['home']; renderBarLogin(); renderLogin(); }
    else if (v === 'home') renderHome();
    else if (v === 'session') renderSession();
    else if (v === 'games') renderGames();
    else if (v === 'analysis') renderAnalysis();
    else if (v === 'settings') renderSettings();
    else if (v === 'stats') renderStats();
    else if (v === 'train') renderTrain();
    $view.classList.toggle('trainv', v === 'train');
    $view.classList.toggle('enter', !!animate && v !== 'analysis');
    if (animate && v === 'analysis') { $view.classList.add('enter'); }
    $view.scrollTop = animate ? 0 : keep;
  }
  function renderBarLogin() { stack = ['login']; renderBar(); stack = ['home']; }

  var lastCount = -1, lastDay = Chessr.dayKey(Date.now());
  /* First paint comes from stored games (instant), then the sites are asked for new ones. */
  async function quickStart() {
    try {
      settings = await Chessr.loadSettings(); applyTheme(); await loadTrainState();
      if (Chessr.activeAccounts(settings).length) {
        var stored = await Chessr.rebuild(settings);
        if (stored.all.length) { data = stored; lastCount = stored.all.length; render(true); load(false, true); return; }
      }
    } catch (e) { /* fall back to a normal load */ }
    load(true);
  }
  async function load(withLoader, quiet) {
    var rb = $bar.querySelector('.spin');
    if (withLoader) { setLoading(true); if (rb) rb.classList.add('go'); }
    else if (rb) rb.classList.add('go');
    try {
      settings = await Chessr.loadSettings(); applyTheme();
      engineStatus = await new Promise(function (res) { chrome.storage.local.get('engineStatus', function (o) { res(o.engineStatus || null); }); });
      if (Chessr.activeAccounts(settings).length) {
        data = await Chessr.getSessionData(settings);
        if (data.session && settings.engineOn && data.session.pending.length) requestAnalysis(data.session.pending);
      } else data = { session: null, all: [], streak: null, errors: [] };
    } catch (e) { data.errors = [String(e && e.message ? e.message : e)]; }
    if (withLoader) await new Promise(function (r) { setTimeout(r, 200); });
    // keep the open game in sync with fresh data
    if (an) { var g = gameByKey(an.key); if (g) { var had = !!an.g.detail; an.g = g; if (!had && g.detail && current() === 'analysis') { an.pos = null; render(false); setLoading(false); return; } } }
    var today = Chessr.dayKey(Date.now()), changedGames = data.all.length !== lastCount || today !== lastDay; lastCount = data.all.length; lastDay = today;
    // a quiet refresh only redraws when there is something new, and never under an open menu
    if (current() !== 'analysis' && current() !== 'train' && (!quiet || (changedGames && current() !== 'settings' && !$layer.classList.contains('on')))) render(!!withLoader);
    setLoading(false);
    var rb2 = $bar.querySelector('.spin'); if (rb2) rb2.classList.remove('go');
  }
  // while the popup is open, look for newly finished games every 20 seconds
  setInterval(function () { if (settings && Chessr.activeAccounts(settings).length && current() !== 'settings') load(false, true); }, 20000);
  chrome.storage.onChanged.addListener(function (changes) {
    var hit = Object.keys(changes).some(function (k) { return k.indexOf(Chessr.ACC) === 0; }) || changes.engineStatus;
    if (!hit || reloadTimer) return;
    reloadTimer = setTimeout(async function () {
      reloadTimer = null;
      if (current() === 'settings') return;
      // only analysis results changed: rebuild from storage without refetching the sites
      settings = await Chessr.loadSettings();
      engineStatus = await new Promise(function (res) { chrome.storage.local.get('engineStatus', function (o) { res(o.engineStatus || null); }); });
      if (!Chessr.activeAccounts(settings).length) return;
      var fresh = await Chessr.rebuild(settings);
      data = Object.assign(fresh, { errors: data.errors });
      if (an) {
        var g = gameByKey(an.key);
        if (g) { var had = !!an.g.detail; an.g = g; if (!had && g.detail && current() === 'analysis') { an.pos = null; render(false); } }
        if (current() === 'analysis') return;
      }
      if (current() === 'home' || current() === 'train') return; // do not redraw the graph under the mouse or a puzzle in progress
      render(false);
    }, 900);
  });

  quickStart();
})();
