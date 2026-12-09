/* Keeps the toolbar badge up to date and hands FINISHED games to the engine
 * page for accuracy estimates. Chessr has no content scripts: it never reads
 * or touches the chess.com / Lichess pages, and never looks at a game in
 * progress. */
importScripts('lib.js');

var REFRESH_ALARM = 'chessr-refresh';

function setBadge(text, color) {
  chrome.action.setBadgeText({ text: text });
  if (color) chrome.action.setBadgeBackgroundColor({ color: color });
}

async function ensureOffscreen() {
  try {
    var ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (ctx && ctx.length) return;
  } catch (e) { /* older Chrome: fall through and try to create */ }
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen.html', reasons: ['WORKERS'],
      justification: 'Run a chess engine on finished games to estimate accuracy'
    });
  } catch (e) {
    if (String(e && e.message).indexOf('single offscreen') < 0) throw e;
  }
}

async function sendToOffscreen(games, depth) {
  await ensureOffscreen();
  for (var i = 0; i < 8; i++) {
    try {
      var r = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'analyse', games: games, depth: depth });
      if (r && r.ok) return;
    } catch (e) { /* page still loading */ }
    await new Promise(function (res) { setTimeout(res, 500); });
  }
}

async function queueAnalysis(settings, pending) {
  if (!settings.engineOn || !pending || !pending.length) return;
  await sendToOffscreen(pending.slice(0, 40), settings.depth);
}

// Stop-loss and break reminders. Each fires once per session.
async function checkAlerts(settings, s) {
  if (!s || !s.active) return;
  if (!settings.stopLoss && !settings.breakGames && !settings.breakMin && !settings.breakLosses) return;
  var st = await new Promise(function (r) { chrome.storage.local.get('alertState', function (o) { r(o.alertState || {}); }); });
  if (st.start !== s.start) st = { start: s.start };
  var fired = false;
  function notify(id, title, message) {
    if (st[id]) return;
    st[id] = true; fired = true;
    chrome.notifications.create('chessr-' + id + '-' + s.start, {
      type: 'basic', iconUrl: 'icons/icon128.png', title: title, message: message
    });
  }
  if (settings.stopLoss && s.net <= -settings.stopLoss) notify('stop', 'Stop-loss reached', 'You are down ' + Math.abs(s.net) + ' elo this session. Time for a break?');
  if (settings.breakGames && s.games.length >= settings.breakGames) notify('games', 'Break reminder', s.games.length + ' games played this session.');
  if (settings.breakLosses) {
    // losses in a row at the end of the session; one reminder per losing run
    var run = 0, i = s.games.length - 1;
    while (i >= 0 && s.games[i].outcome === 'L') { run++; i--; }
    if (run >= settings.breakLosses) {
      var first = s.games[i + 1];
      notify('loss' + first.end, run + ' losses in a row', 'A short break now often saves rating. Gambit will be here when you are back.');
    }
  }
  if (settings.breakMin && (Date.now() - s.start) / 60000 >= settings.breakMin) notify('time', 'Break reminder', 'You have been playing for over ' + settings.breakMin + ' minutes.');
  if (fired || st.start !== undefined) chrome.storage.local.set({ alertState: st });
}

// Rating goals: one notification when a goal is reached.
async function checkGoals(settings, all) {
  var goals = settings.goals || {}, changed = false;
  Object.keys(goals).forEach(function (f) {
    var g = goals[f]; if (!g || g.done) return;
    var latest = null; all.forEach(function (x) { if (x.fmt === f && typeof x.rating === 'number' && x.end >= (g.set || 0)) latest = x.rating; });
    if (latest !== null && latest >= g.target) {
      g.done = true; changed = true;
      chrome.notifications.create('chessr-goal-' + f + '-' + g.target, { type: 'basic', iconUrl: 'icons/icon128.png',
        title: 'Goal reached: ' + g.target + ' in ' + f, message: 'You hit ' + latest + '. Set a new goal in Your Stats.' });
    }
  });
  if (changed) await Chessr.saveSettings(Object.assign({}, settings, { goals: goals }));
}

async function refresh() {
  try {
    var settings = await Chessr.loadSettings();
    if (!Chessr.activeAccounts(settings).length) return setBadge('');
    var data = await Chessr.getSessionData(settings);
    var s = data.session;
    if (!s) return setBadge('');
    queueAnalysis(settings, s.pending);
    checkAlerts(settings, s);
    checkGoals(settings, data.all);
    if (!s.active || !settings.badge) return setBadge('');
    var text = (s.net > 0 ? '+' : '') + s.net;
    setBadge(text, s.net > 0 ? '#1F8A70' : (s.net < 0 ? '#C2463F' : '#6B7885'));
  } catch (e) {
    setBadge('');
  }
}

function schedule() {
  chrome.alarms.create(REFRESH_ALARM, { periodInMinutes: 0.5 }); // new games are fetched and analysed within ~30 s
  refresh();
}

chrome.runtime.onInstalled.addListener(function () {
  chrome.storage.local.get('trackingSince', function (o) { if (!o.trackingSince) chrome.storage.local.set({ trackingSince: Date.now() }); });
  // analyses from older versions use other move labels: drop them so games are analysed again
  chrome.storage.local.get(null, function (all) {
    var old = Object.keys(all || {}).filter(function (k) { return /^acc\d:/.test(k) && k.indexOf(Chessr.ACC) !== 0; });
    if (old.length) chrome.storage.local.remove(old);
  });
  schedule();
});
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(function (a) { if (a.name === REFRESH_ALARM) refresh(); });
// Only re-fetch when the user's settings change, not when analysis results are saved.
chrome.storage.onChanged.addListener(function (changes) {
  if (changes.settings) refresh();
});
// The popup passes along finished games that still need an estimate.
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (msg && msg.target === 'background') {
    if (msg.type === 'result') { var o = {}; o[Chessr.ACC + msg.key] = msg.value; chrome.storage.local.set(o, function () { sendResponse({ ok: true }); }); return true; }
    if (msg.type === 'testNotification') {
      chrome.notifications.create('chessr-test-' + Date.now(), { type: 'basic', iconUrl: 'icons/icon128.png', title: 'Break reminders are on', message: 'This is how Gambit reminds you to take a break. It never touches your game.' });
      sendResponse({ ok: true }); return;
    }
    if (msg.type === 'status') { chrome.storage.local.set({ engineStatus: msg.status }); sendResponse({ ok: true }); }
    return;
  }
  if (msg && msg.type === 'analyse' && !msg.target) {
    Chessr.loadSettings().then(function (s) { return sendToOffscreen((msg.games || []).slice(0, 40), msg.depth || s.depth); });
    sendResponse({ ok: true });
  }
});
