// The canvas bridge: added by the canvas frame server (src/canvas/frame-server.js) to the page the crew
// is building. It runs inside that page, on the frame's own origin, and talks to the canvas window only
// through postMessage: it reports the layers of the page with their boxes, resolves the selectors of a
// step to boxes, makes new components pop in, answers what is under the pointer or inside a dragged area,
// and hot reloads (styles in place, anything else with the scroll position kept).
// The layer rules match src/canvas/html.js.
(function () {
  'use strict';
  if (window.__hdCanvas || window.parent === window) return;
  window.__hdCanvas = true;

  var LAYER_TAGS = ['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'form', 'h1', 'h2', 'h3', 'img', 'picture', 'video', 'canvas', 'svg', 'button', 'ul', 'ol', 'table', 'figure', 'dialog', 'iframe', 'textarea', 'select'];
  var FRAME_TAGS = ['header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'form'];
  var UTILITY = /^(?:[a-z0-9]+:)*-?(?:p[xytblr]?|m[xytblr]?|w|h|min-w|min-h|max-w|max-h|size|flex|grid|gap|gap-[xy]|text|bg|border|border-[xytblr]|rounded|shadow|ring|items|justify|content|self|place|space-[xy]|font|leading|tracking|col|cols|row|rows|inset|top|left|right|bottom|z|opacity|overflow|order|basis|grow|shrink|object|aspect|fill|stroke|from|via|to|transition|duration|ease|delay|animate|scale|rotate|translate-[xy]|skew-[xy]|origin|cursor|select|pointer-events|list|decoration|underline|uppercase|lowercase|capitalize|italic|truncate|whitespace|break|align|sr|outline|divide|backdrop|blur|drop-shadow|columns|float|clear|isolate|mix-blend|container|antialiased|static|relative|absolute|fixed|sticky|block|inline|inline-block|inline-flex|hidden|visible|invisible|table|contents|flow-root|line-clamp|tabular-nums|prose|sm|md|lg|xl|2xl|dark|group|peer)(?:-|$)/;
  var IDENT = /^-?[A-Za-z_][\w-]*$/;
  var MAX = 500;
  var SCROLL_KEY = 'hdc.scroll';

  function post(msg) {
    msg.__hdc = 1;
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* the window is gone */ }
  }

  function classes(el) {
    var c = el.getAttribute('class');
    return c ? c.split(/\s+/).filter(Boolean) : [];
  }

  function semantic(list) {
    var out = [];
    for (var i = 0; i < list.length && out.length < 2; i++) {
      var c = list[i];
      if (!c || UTILITY.test(c) || /[^\w-]/.test(c) || /^\d/.test(c)) continue;
      out.push(c);
    }
    return out;
  }

  function isLayer(el) {
    var tag = el.tagName.toLowerCase();
    if (LAYER_TAGS.indexOf(tag) >= 0) return !el.closest('svg') || tag === 'svg' && !el.parentElement.closest('svg');
    if (tag !== 'div' && tag !== 'a' && tag !== 'li') return false;
    if (el.id) return true;
    if (tag === 'div' && el.getAttribute('role')) return true;
    return semantic(classes(el)).length > 0;
  }

  function cssFor(el) {
    var tag = el.tagName.toLowerCase();
    if (el.id) return IDENT.test(el.id) ? '#' + el.id : '[id="' + el.id.replace(/["\\]/g, '\\$&') + '"]';
    return tag + semantic(classes(el)).map(function (c) { return '.' + c; }).join('');
  }

  function textOf(el) {
    return String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  function labelFor(el, text) {
    var tag = el.tagName.toLowerCase();
    if (el.id) return el.id;
    var cls = semantic(classes(el));
    if (cls.length) return cls[0];
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').slice(0, 40);
    if ((tag === 'img') && el.getAttribute('alt')) return el.getAttribute('alt').slice(0, 40);
    if (/^h[1-6]$/.test(tag) || tag === 'button' || tag === 'a') return text ? text.slice(0, 40) : tag;
    return tag;
  }

  function box(el) {
    var r = el.getBoundingClientRect();
    return { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) };
  }

  function describe(el, depth, parent) {
    var css = cssFor(el);
    var n = 0;
    try { n = Array.prototype.indexOf.call(document.querySelectorAll(css), el); } catch (e) { n = 0; }
    var text = textOf(el);
    var tag = el.tagName.toLowerCase();
    return { css: css, n: Math.max(0, n), tag: tag, label: labelFor(el, text), text: text, rect: box(el), depth: depth, parent: parent, frame: FRAME_TAGS.indexOf(tag) >= 0 || (tag === 'div' && depth === 0 && !!el.id) };
  }

  function layers() {
    var out = [];
    if (!document.body) return out;
    var walk = function (node, depth, parent) {
      for (var c = node.firstElementChild; c; c = c.nextElementSibling) {
        if (out.length >= MAX) return;
        var tag = c.tagName.toLowerCase();
        if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'noscript') continue;
        if (isLayer(c)) {
          var idx = out.length;
          out.push(describe(c, depth, parent));
          if (tag !== 'svg') walk(c, depth + 1, idx);
        } else walk(c, depth, parent);
      }
    };
    walk(document.body, 0, -1);
    return out;
  }

  function resolve(t) {
    if (!t || !t.css) return null;
    var list;
    try { list = document.querySelectorAll(t.css); } catch (e) { return null; }
    return list[t.n || 0] || list[0] || null;
  }

  var layoutTimer = 0;
  // A throttle, not a debounce: a page that animates all the time still gets its layout sent.
  function sendLayout() {
    if (layoutTimer) return;
    layoutTimer = setTimeout(function () {
      layoutTimer = 0;
      var de = document.documentElement;
      post({ t: 'layout', path: location.pathname, title: document.title, layers: layers(), docW: de.scrollWidth, docH: de.scrollHeight, vw: window.innerWidth, vh: window.innerHeight, sx: window.scrollX, sy: window.scrollY });
    }, 120);
  }

  var scrollQueued = false;
  window.addEventListener('scroll', function () {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(function () {
      scrollQueued = false;
      post({ t: 'scroll', sx: window.scrollX, sy: window.scrollY });
    });
  }, { passive: true });
  window.addEventListener('resize', sendLayout);

  function pop(el, motion) {
    if (!el.animate || motion === 'minimal' || motion === 'reduce') return;
    var frames = motion === 'light'
      ? [{ opacity: 0.2 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'scale(0.96) translateY(6px)' }, { opacity: 1, transform: 'none' }];
    try { el.animate(frames, { duration: motion === 'light' ? 180 : 420, easing: 'cubic-bezier(.16,1,.3,1)' }); } catch (e) { /* a detached element */ }
  }

  function visible(el) {
    var r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight;
  }

  function reloadStyles() {
    var links = document.querySelectorAll('link[rel~="stylesheet"]');
    Array.prototype.forEach.call(links, function (link) {
      var u;
      try { u = new URL(link.href, location.href); } catch (e) { return; }
      if (u.origin !== location.origin) return;
      u.searchParams.set('hdv', String(Date.now()));
      var next = link.cloneNode();
      next.href = u.pathname + u.search;
      next.addEventListener('load', function () { link.remove(); sendLayout(); });
      next.addEventListener('error', function () { next.remove(); });
      link.after(next);
    });
  }

  function inside(a, b) {
    var x = Math.max(a.x, b.x);
    var y = Math.max(a.y, b.y);
    var w = Math.min(a.x + a.w, b.x + b.w) - x;
    var h = Math.min(a.y + a.h, b.y + b.h) - y;
    if (w <= 0 || h <= 0 || !a.w || !a.h) return 0;
    return (w * h) / (a.w * a.h);
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.__hdc !== 1) return;
    if (d.t === 'focus') {
      var rects = [];
      var first = null;
      (d.targets || []).forEach(function (t) {
        var el = resolve(t);
        if (!el) return;
        if (!first) first = el;
        rects.push({ css: t.css, n: t.n, rect: box(el) });
        if (d.pop) pop(el, d.motion);
      });
      if (d.scroll && first && !visible(first)) first.scrollIntoView({ block: 'center', behavior: d.motion === 'full' ? 'smooth' : 'auto' });
      post({ t: 'rects', id: d.id, rects: rects });
    } else if (d.t === 'hit') {
      var el = document.elementFromPoint(d.x, d.y);
      while (el && el !== document.body && !isLayer(el)) el = el.parentElement;
      var node = el && el !== document.body && el !== document.documentElement ? describe(el, 0, -1) : null;
      post({ t: 'hit', id: d.id, node: node });
    } else if (d.t === 'area') {
      var area = { x: d.rect.x + window.scrollX, y: d.rect.y + window.scrollY, w: d.rect.w, h: d.rect.h };
      var all = layers();
      var picked = [];
      all.forEach(function (l, i) {
        if (inside(l.rect, area) < 0.6) return;
        for (var p = l.parent; p >= 0; p = all[p].parent) if (picked.indexOf(p) >= 0) return;
        picked.push(i);
      });
      post({ t: 'area', id: d.id, nodes: picked.slice(0, 8).map(function (i) { return all[i]; }) });
    } else if (d.t === 'reload') {
      if (d.kind === 'style') reloadStyles();
      else {
        try { sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ p: location.pathname, x: window.scrollX, y: window.scrollY })); } catch (e2) { /* storage off */ }
        location.reload();
      }
    } else if (d.t === 'scrollBy') {
      window.scrollBy(d.dx || 0, d.dy || 0);
    } else if (d.t === 'layout') {
      sendLayout();
    }
  });

  function start() {
    try {
      var s = JSON.parse(sessionStorage.getItem(SCROLL_KEY) || 'null');
      sessionStorage.removeItem(SCROLL_KEY);
      if (s && s.p === location.pathname) window.scrollTo(s.x, s.y);
    } catch (e) { /* storage off */ }
    sendLayout();
    if (window.MutationObserver) new MutationObserver(sendLayout).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'id', 'src', 'hidden'] });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(sendLayout);
    window.addEventListener('load', sendLayout);
    post({ t: 'ready', path: location.pathname });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
