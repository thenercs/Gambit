/* Chessr's own artwork: pieces, time-control icons, result icons, logo. All hand-drawn SVG, no external assets. */
var ChessrArt = (function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';

  // Pieces are drawn in a 100 x 100 box. `fill` / `line` are chosen by the caller.
  var PIECE = {
    p: '<circle cx="50" cy="30" r="13"/><path d="M36 76 C38 56 43 50 50 46 C57 50 62 56 64 76Z"/><rect x="29" y="76" width="42" height="9" rx="4"/>',
    r: '<path d="M31 20h12v9h14v-9h12v22H31z"/><path d="M36 42h28l3 34H33z"/><rect x="27" y="76" width="46" height="9" rx="4"/>',
    n: '<path d="M28 78C29 60 36 52 43 46 36 46 29 50 23 57L21 48C25 38 35 28 46 24V14l9 7C70 23 80 38 77 60L75 78z"/><rect x="26" y="78" width="50" height="8" rx="4"/>',
    b: '<circle cx="50" cy="17" r="6"/><path d="M50 25C66 36 69 54 58 65L66 76H34L42 65C31 54 34 36 50 25Z"/><rect x="28" y="76" width="44" height="9" rx="4"/>',
    q: '<circle cx="21" cy="30" r="5"/><circle cx="50" cy="20" r="5.5"/><circle cx="79" cy="30" r="5"/><path d="M26 70L21 36 38 54 50 27 62 54 79 36 74 70z"/><rect x="26" y="70" width="48" height="14" rx="5"/>',
    k: '<rect x="46" y="8" width="8" height="26" rx="2"/><rect x="37" y="16" width="26" height="8" rx="2"/><path d="M28 78C26 60 33 48 50 43 67 48 74 60 72 78z"/><rect x="26" y="76" width="48" height="10" rx="5"/>'
  };

  function el(tag, attrs, html) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (html) e.innerHTML = html;
    return e;
  }
  /* A piece as an SVG group positioned at (x, y) with size s. */
  function piece(type, white, x, y, s) {
    var g = el('g', { transform: 'translate(' + x + ' ' + y + ') scale(' + (s / 100) + ')',
      fill: white ? '#F7F3E8' : '#243044', stroke: white ? '#1B2432' : '#E9E3D2', 'stroke-width': white ? 3.2 : 2.6,
      'stroke-linejoin': 'round', 'paint-order': 'stroke' }, PIECE[type]);
    if (type === 'n') g.appendChild(el('circle', { cx: 53, cy: 38, r: 3.4, fill: white ? '#1B2432' : '#E9E3D2', stroke: 'none' }));
    if (type === 'b') g.appendChild(el('path', { d: 'M44 46h12M50 40v12', fill: 'none', 'stroke-width': 3, 'stroke-linecap': 'round' }));
    return g;
  }

  var I = function (inner, vb) { return '<svg xmlns="' + NS + '" viewBox="' + (vb || '0 0 24 24') + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'; };

  /* Filled 100x100 icons (the Chessr icon set). `currentColor` = navy in light mode, cream in dark. */
  var F = function (inner) { return '<svg xmlns="' + NS + '" viewBox="0 0 100 100" aria-hidden="true">' + inner + '</svg>'; };
  var AMBER = '#F2B84B';
  var BULLET = '<g transform="rotate(45 50 50) translate(50 50) scale(.95) translate(-50 -50)"><path d="M50 10C62 20 67 34 67 48V56H33V48C33 34 38 20 50 10Z" fill="' + AMBER + '"/>' +
    '<rect x="33" y="60" width="34" height="22" rx="2" fill="currentColor"/><rect x="29" y="85" width="42" height="6" rx="2" fill="currentColor"/></g>';
  var BLITZ = '<g stroke-linejoin="round" stroke-width="2"><polygon points="60,8 31.6,50.6 67.5,50.6 74,40 54,40" fill="' + AMBER + '" stroke="' + AMBER + '"/>' +
    '<polygon points="32,50 28,56 47,56 38,92 67.1,50" fill="currentColor" stroke="currentColor"/></g>';
  var RAPID = '<rect x="42" y="6" width="16" height="7" rx="2" fill="' + AMBER + '"/><rect x="46.5" y="12" width="7" height="10" fill="' + AMBER + '"/>' +
    '<path d="M17 56A33 33 0 0 1 83 56" fill="none" stroke="' + AMBER + '" stroke-width="9"/><path d="M83 56A33 33 0 0 1 17 56" fill="none" stroke="currentColor" stroke-width="9"/>' +
    '<path d="M50 56V37" stroke="' + AMBER + '" stroke-width="7" stroke-linecap="round"/><path d="M50 56L63 63" stroke="currentColor" stroke-width="7" stroke-linecap="round"/><circle cx="50" cy="56" r="4" fill="' + AMBER + '"/>';
  var I = function (inner, vb) { return '<svg xmlns="' + NS + '" viewBox="' + (vb || '0 0 24 24') + '" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + '</svg>'; };

  var ICON = {
    bullet: F(BULLET), blitz: F(BLITZ), rapid: F(RAPID),
    // results: the mark is cut out of the disc (masks live in popup.html)
    win: F('<circle cx="50" cy="50" r="44" fill="var(--win)" mask="url(#m-win)"/>'),
    loss: F('<circle cx="50" cy="50" r="44" fill="var(--loss)" mask="url(#m-loss)"/>'),
    draw: F('<circle cx="50" cy="50" r="44" fill="var(--draw)" mask="url(#m-draw)"/>'),
    flame: F('<path d="M50 6C52 22 70 32 74 52C78 74 64 92 50 92C34 92 22 78 24 60C25 50 31 44 36 38C37 46 41 50 44 50C42 34 44 18 50 6Z" fill="#F26B2E" stroke="#F26B2E" stroke-width="3" stroke-linejoin="round"/>' +
      '<path d="M50 54C56 63 64 68 62 78C60 86 55 89 50 89C42 89 36 84 38 76C39 68 46 66 50 54Z" fill="' + AMBER + '"/>'),
    flameOff: F('<path d="M50 6C52 22 70 32 74 52C78 74 64 92 50 92C34 92 22 78 24 60C25 50 31 44 36 38C37 46 41 50 44 50C42 34 44 18 50 6Z" fill="currentColor" opacity=".28"/>'),
    overview: F('<rect x="10" y="54" width="22" height="36" rx="5" fill="currentColor"/><rect x="39" y="34" width="22" height="56" rx="5" fill="' + AMBER + '"/><rect x="68" y="14" width="22" height="76" rx="5" fill="currentColor"/>'),
    analysis: F('<circle cx="42" cy="42" r="30" fill="none" stroke="currentColor" stroke-width="9"/><path d="M65 65L88 88" stroke="' + AMBER + '" stroke-width="12" stroke-linecap="round"/>' +
      '<rect x="28" y="28" width="14" height="14" rx="2" fill="' + AMBER + '"/><rect x="42" y="42" width="14" height="14" rx="2" fill="' + AMBER + '"/>' +
      '<rect x="42" y="28" width="14" height="14" rx="2" fill="currentColor"/><rect x="28" y="42" width="14" height="14" rx="2" fill="currentColor"/>'),
    back: F('<path d="M86 50H20M44 24L18 50L44 76" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>'),
    gear: I('<path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
    refresh: I('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
    chevron: I('<path d="M9 5l7 7-7 7"/>'),
    down: I('<path d="M6 9l6 6 6-6"/>'),
    next: I('<path d="M9 5l7 7-7 7"/>'),
    prev: I('<path d="M15 5l-7 7 7 7"/>'),
    first: I('<path d="M6 5v14M18 5l-7 7 7 7"/>'),
    last: I('<path d="M18 5v14M6 5l7 7-7 7"/>'),
    flip: I('<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/>'),
    clock: I('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    trash: I('<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>'),
    plus: I('<path d="M12 5v14M5 12h14"/>'),
    check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    download: I('<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'),
    cpu: I('<rect x="6" y="6" width="12" height="12" rx="2.5"/><path d="M9.5 2.5v3.5M14.5 2.5v3.5M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>'),
    share: I('<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M6 12.5v6a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-6"/>'),
    pgn: I('<path d="M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5A1.5 1.5 0 0 1 7.5 3.5z"/><path d="M14 3.5V8h4M9.5 12.5h5M9.5 16h5"/>'),
    copy: I('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>'),
    star: I('<path d="M12 3.6l2.6 5.2 5.8.9-4.2 4.1 1 5.7L12 16.8l-5.2 2.7 1-5.7-4.2-4.1 5.8-.9z"/>'),
    flag: I('<path d="M5.5 21V4"/><path d="M5.5 4.5h11l-2.2 4 2.2 4h-11"/>'),
    bell: I('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>'),
    train: F('<rect x="10" y="10" width="80" height="80" rx="20" fill="var(--win)"/><circle cx="50" cy="50" r="22" fill="none" stroke="#F7F3E8" stroke-width="7"/><circle cx="50" cy="50" r="7" fill="#F7F3E8"/>'),
    bulb: I('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>'),
    eye: I('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
    stats: F('<rect x="10" y="10" width="80" height="80" rx="20" fill="var(--amber)"/><path d="M30 68V54M50 68V34M70 68V46" stroke="#13202F" stroke-width="9" stroke-linecap="round"/>'),
    morning: I('<path d="M4 18h16M7 14.5a5 5 0 0 1 10 0" stroke="var(--amber)"/><path d="M12 4v3M5.2 7.6l1.6 1.6M18.8 7.6l-1.6 1.6"/>'),
    afternoon: I('<circle cx="12" cy="12" r="4" fill="var(--amber)" stroke="var(--amber)"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>'),
    evening: I('<path d="M4 18h16M7 14.5a5 5 0 0 1 10 0" stroke="var(--amber)"/><path d="M12 10V5M9.5 7.5 12 10l2.5-2.5"/>'),
    night: I('<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" fill="var(--amber)" stroke="var(--amber)"/>')
  };
  /* Hidden masks used by the result icons (inserted once into the page). */
  var DEFS = '<svg xmlns="' + NS + '" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
    '<mask id="m-win" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><path d="M30 52L45 67L72 36" fill="none" stroke="#000" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></mask>' +
    '<mask id="m-loss" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><path d="M34 34L66 66M66 34L34 66" fill="none" stroke="#000" stroke-width="10" stroke-linecap="round"/></mask>' +
    '<mask id="m-draw" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><path d="M32 42H68M32 58H68" fill="none" stroke="#000" stroke-width="9" stroke-linecap="round"/></mask>' +
    '</defs></svg>';

  var LOGO = '<svg xmlns="' + NS + '" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="23" fill="#13202F"/><g transform="translate(3.45 2.5) scale(.95)" fill="#F7F3E8" stroke="#13202F" stroke-width="2" stroke-linejoin="round">' + PIECE.n + '<circle cx="53" cy="38" r="3.4" fill="#13202F" stroke="none"/></g></svg>';

  // Move labels (Chessr names): colour, the mark drawn on the badge, and a short description.
  var RATING = {
    brilliant: { verb: 'is brilliant', name: 'Brilliant', color: '#1BACA6', mark: '!!', tip: 'A sound sacrifice' },
    great: { verb: 'is a great move', name: 'Great', color: '#5C8BB0', mark: '!', tip: 'The only good move' },
    best: { verb: 'is best', name: 'Best', color: '#81B64C', mark: '\u2605', tip: 'The engine\u2019s top choice' },
    excellent: { verb: 'is excellent', name: 'Excellent', color: '#96BC4B', mark: '\u2713', tip: 'Almost as good as the best' },
    good: { verb: 'is good', name: 'Good', color: '#95AF8A', mark: '\u2022', tip: 'Gave a little away' },
    book: { verb: 'is a book move', name: 'Book', color: '#A88865', mark: '\u2261', tip: 'Opening theory' },
    inaccuracy: { verb: 'is an inaccuracy', name: 'Inaccuracy', color: '#F2B84B', mark: '?!', tip: 'Not the best' },
    mistake: { verb: 'is a mistake', name: 'Mistake', color: '#F08A3E', mark: '?', tip: 'Gave away a lot' },
    miss: { verb: 'is a miss', name: 'Miss', color: '#EE6B55', mark: '\u2715', tip: 'Missed the chance the opponent gave' },
    blunder: { verb: 'is a blunder', name: 'Blunder', color: '#E5534B', mark: '??', tip: 'Threw the position away' },
    forced: { verb: 'was forced', name: 'Forced', color: '#9AA3AF', mark: '\u25A1', tip: 'The only legal move' }
  };
  function ratingBadge(key, size) {
    var r = RATING[key], s = size || 20;
    var span = document.createElement('span');
    span.className = 'rbadge';
    span.style.cssText = 'width:' + s + 'px;height:' + s + 'px;background:' + r.color + ';font-size:' + Math.round(s * (r.mark.length > 1 ? .5 : .62)) + 'px';
    span.textContent = r.mark; span.title = r.name; span.setAttribute('role', 'img'); span.setAttribute('aria-label', r.name);
    return span;
  }

  return { piece: piece, ICON: ICON, DEFS: DEFS, LOGO: LOGO, RATING: RATING, ratingBadge: ratingBadge, el: el, NS: NS };
})();
