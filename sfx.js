/* Gambit sound effects. Every sound is made on the fly with the Web Audio API:
 * no audio files, nothing downloaded. Sfx.play(name) is a no-op while sounds are off. */
var Sfx = (function () {
  'use strict';
  var ctx = null, out = null, on = true, vol = 0.6, noiseBuf = null, lastTap = 0;

  function ac() {
    if (!on) return null;
    if (!ctx) {
      var C = window.AudioContext || window.webkitAudioContext; if (!C) return null;
      try { ctx = new C(); } catch (e) { return null; }
      out = ctx.createGain(); out.gain.value = vol;
      var comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
      out.connect(comp); comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function noise() {
    if (noiseBuf) return noiseBuf;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  function env(g, t, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  // a pitched note; o.to slides the pitch, o.lp adds a low-pass filter
  function tone(t, f, dur, o) {
    o = o || {};
    var osc = ctx.createOscillator(), g = ctx.createGain(), node = osc;
    osc.type = o.type || 'sine'; osc.frequency.setValueAtTime(f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.slide || dur));
    if (o.detune) osc.detune.value = o.detune;
    if (o.lp) { var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.lp; osc.connect(lp); node = lp; }
    node.connect(g); g.connect(out);
    env(g, t, o.a || 0.005, o.gain || 0.3, dur);
    osc.start(t); osc.stop(t + dur + 0.05);
  }
  // filtered noise: wood knocks, whooshes, sparkle
  function hiss(t, dur, o) {
    o = o || {};
    var src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise(); bp.type = o.kind || 'bandpass'; bp.Q.value = o.q || 1.2;
    bp.frequency.setValueAtTime(o.f || 1200, t);
    if (o.to) bp.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    src.connect(bp); bp.connect(g); g.connect(out);
    env(g, t, o.a || 0.002, o.gain || 0.4, dur);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  }
  // a piece set down on a wooden board
  function knock(t, bright, gain) {
    hiss(t, 0.055, { f: 1100 * (bright || 1), q: 1.4, gain: 0.55 * (gain || 1) });
    tone(t, 190 * (bright || 1), 0.07, { to: 110, gain: 0.32 * (gain || 1) });
  }
  function chord(t, freqs, dur, o) { freqs.forEach(function (f, i) { tone(t + (o && o.roll ? i * o.roll : 0), f, dur, o); }); }

  var SOUNDS = {
    tap: function (t) { tone(t, 900, 0.045, { to: 620, gain: 0.14 }); }, // soft tap
    toggle: function (t) { tone(t, 1600, 0.03, { gain: 0.08, type: 'triangle' }); tone(t + 0.04, 2100, 0.03, { gain: 0.07, type: 'triangle' }); },
    move: function (t) { knock(t, 1, 1); },
    capture: function (t) { knock(t, 1.35, 1.25); knock(t + 0.028, 0.9, 0.9); },
    castle: function (t) { knock(t, 1, 0.9); knock(t + 0.11, 1.1, 0.9); },
    check: function (t) { knock(t, 1.1, 1); tone(t + 0.02, 1320, 0.28, { type: 'triangle', gain: 0.14 }); tone(t + 0.02, 1980, 0.2, { gain: 0.05 }); },
    mate: function (t) {
      knock(t, 1.3, 1.4); tone(t, 70, 0.7, { to: 45, gain: 0.45 });
      chord(t + 0.12, [523, 659, 784, 1047], 1.1, { type: 'triangle', gain: 0.11, roll: 0.06 });
    },
    correct: function (t) { chord(t, [659, 831, 988], 0.42, { type: 'triangle', gain: 0.16, roll: 0.07 }); tone(t + 0.21, 1976, 0.5, { gain: 0.05 }); },
    wrong: function (t) { tone(t, 220, 0.16, { type: 'square', lp: 900, to: 180, gain: 0.12 }); tone(t + 0.17, 175, 0.26, { type: 'square', lp: 700, to: 130, gain: 0.12 }); },
    reveal: function (t) { hiss(t, 0.45, { f: 500, to: 2600, q: 0.8, gain: 0.12, a: 0.15 }); tone(t + 0.1, 784, 0.5, { type: 'triangle', gain: 0.07 }); },
    hint: function (t) { tone(t, 1568, 0.8, { gain: 0.13 }); tone(t, 3136, 0.5, { gain: 0.04 }); tone(t + 0.12, 2093, 0.7, { gain: 0.07 }); },
    xp: function (t, n) {
      tone(t, 660, 0.12, { type: 'triangle', gain: 0.12 }); tone(t + 0.06, 990, 0.16, { type: 'triangle', gain: 0.12 });
      var k = Math.max(4, Math.min(12, n || 6));
      for (var i = 0; i < k; i++) tone(t + 0.25 + i * (1.3 / k), 900 + i * (900 / k), 0.06, { gain: 0.05, type: 'sine' });
    },
    mastered: function (t) { chord(t, [784, 988, 1175, 1568], 0.7, { type: 'triangle', gain: 0.1, roll: 0.05 }); },
    levelup: function (t) {
      var notes = [523, 659, 784, 1047];
      notes.forEach(function (f, i) { tone(t + i * 0.11, f, 0.22, { type: 'sawtooth', lp: 2600, gain: 0.09 }); tone(t + i * 0.11, f, 0.22, { type: 'triangle', gain: 0.08 }); });
      chord(t + 0.48, [1047, 1319, 1568, 2093], 1.6, { type: 'sawtooth', lp: 3000, gain: 0.05, a: 0.04 });
      chord(t + 0.48, [523, 784], 1.6, { type: 'triangle', gain: 0.1, a: 0.04 });
      tone(t + 0.48, 65, 0.9, { to: 40, gain: 0.4 });
      hiss(t + 0.45, 1.4, { f: 6000, q: 0.7, gain: 0.08, a: 0.05, kind: 'highpass' });
      for (var i = 0; i < 10; i++) tone(t + 0.6 + i * 0.09, 2000 + Math.random() * 2500, 0.12, { gain: 0.035 });
    },
    brilliant: function (t) {
      hiss(t, 0.5, { f: 400, to: 5000, q: 0.9, gain: 0.16, a: 0.2 });
      var scale = [1047, 1175, 1319, 1568, 1760, 2093, 2349, 2637, 3136, 3520];
      scale.forEach(function (f, i) { tone(t + 0.12 + i * 0.035, f, 0.25, { gain: 0.06 }); });
      chord(t + 0.5, [784, 988, 1175, 1480], 1.2, { type: 'triangle', gain: 0.08, a: 0.02 });
      tone(t + 0.5, 98, 0.6, { to: 60, gain: 0.35 });
      for (var i = 0; i < 8; i++) tone(t + 0.6 + i * 0.07, 2500 + Math.random() * 2000, 0.1, { gain: 0.03 });
    },
    blunder: function (t) { tone(t, 150, 0.35, { type: 'triangle', to: 95, gain: 0.18 }); },
    flame: function (t) { hiss(t, 0.35, { f: 300, to: 1800, q: 0.7, gain: 0.14, a: 0.08 }); tone(t + 0.12, 880, 0.3, { type: 'triangle', gain: 0.06 }); },
    open: function (t) { hiss(t, 0.18, { f: 900, to: 2400, q: 0.9, gain: 0.05, a: 0.05 }); },
    refresh: function (t) { tone(t, 1200, 0.07, { type: 'triangle', gain: 0.07 }); tone(t + 0.07, 1600, 0.09, { type: 'triangle', gain: 0.06 }); }
  };

  function play(name, arg) {
    var fn = SOUNDS[name]; if (!fn || !ac()) return;
    if (name === 'tap') { var n = Date.now(); if (n - lastTap < 60) return; lastTap = n; }
    try { fn(ctx.currentTime + 0.01, arg); } catch (e) { /* sound is never worth an error */ }
  }
  function config(enabled, volume) {
    on = enabled !== false;
    if (typeof volume === 'number') vol = volume;
    if (out) out.gain.value = vol;
    if (!on && ctx && ctx.state === 'running') ctx.suspend();
  }
  return { play: play, config: config, names: Object.keys(SOUNDS) };
})();
