// Runs inside a page shared by HiveDesk (src/devchat/lan.js adds it at the end of <body>): reloads when the
// agents write a file, shows the cursors of everyone on the page with their names, sends this visitor's cursor,
// and on the computer that builds it (inside the HiveDesk window, ?hdedit=1) lets the person edit the page in
// place: click a text to type over it, change its color, make it bigger or smaller, move it up or down, remove
// it. Every edit is sent to the HiveDesk window, which writes it into the real file.
//
// Guests (a phone, a friend on the network) get a sealed page instead (window.__hdSealed): the key comes from
// the link's fragment (#k=...), which never reaches any server; the page and each of its files are fetched by a
// sealed path and opened here with AES-256-GCM (crypto.subtle when the browser offers it, gcm.js otherwise),
// then written into the document with blob addresses; cursor and reload frames are sealed both ways.
(function () {
  'use strict';
  if (window.__hdLive) return;
  window.__hdLive = true;
  var KEY = '__HD_KEY__';
  var BASE = '/s/' + KEY + '/__hd/';
  var PREFIX = '/s/' + KEY + '/';
  var sealed = window.__hdSealed === 1;
  var L = window.__hdLabels || {};
  var me = { id: Math.random().toString(36).slice(2, 10), name: '' };
  try { me.name = localStorage.getItem('hd.name') || ''; } catch (e) { /* storage off */ }
  var params = new URLSearchParams(location.search);
  var embedded = window.parent !== window;
  var editing = !sealed && embedded && params.get('hdedit') === '1';
  if (!me.name) me.name = params.get('hdname') || (embedded ? 'HiveDesk' : 'Guest ' + me.id.slice(0, 3).toUpperCase());
  var labels = { color: 'Color', bigger: 'Bigger', smaller: 'Smaller', up: 'Move up', down: 'Move down', remove: 'Remove', name: L.name || 'Your name' };

  // ---- sealing (guests only) ----
  var te = new TextEncoder();
  var td = new TextDecoder();
  var secret = null;
  var gcm = null;
  var subtleKey = null;
  function b64d(s) {
    s = String(s || '').replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function b64e(u) {
    var s = '';
    for (var i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function sealText(text, aad) {
    var iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    var ct = gcm.seal(iv, te.encode(text), te.encode(aad));
    var out = new Uint8Array(12 + ct.length);
    out.set(iv, 0);
    out.set(ct, 12);
    return b64e(out);
  }
  function openSync(u, aad) { return u.length < 28 ? null : gcm.open(u.subarray(0, 12), u.subarray(12), te.encode(aad)); }
  function openBytes(u, aad) {
    if (!subtleKey || u.length < 28) return Promise.resolve(openSync(u, aad));
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12), additionalData: te.encode(aad), tagLength: 128 }, subtleKey, u.subarray(12))
      .then(function (b) { return new Uint8Array(b); }, function () { return null; });
  }
  function readKey() {
    var store = 'hd.k.' + KEY;
    var m = /(?:^#|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(location.hash);
    if (m) { try { sessionStorage.setItem(store, m[1]); } catch (e) { /* storage off */ } return m[1]; }
    try { return sessionStorage.getItem(store); } catch (e) { return null; }
  }
  function fetchFile(p) {
    return fetch(BASE + 'f?q=' + sealText(p, 'hd1:path'), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status === 403 ? 'key' : 'missing'); return r.arrayBuffer(); })
      .then(function (buf) { return openBytes(new Uint8Array(buf), 'hd1:file:' + p); })
      .then(function (pt) {
        if (!pt) throw new Error('key');
        var n = (pt[0] << 8) | pt[1];
        return { type: td.decode(pt.subarray(2, 2 + n)), data: pt.subarray(2 + n) };
      });
  }
  // a relative address of the page as a path of the site, or null (other sites, data, anchors)
  function resolve(ref, from) {
    ref = String(ref || '').trim();
    if (!ref || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
    try { return decodeURIComponent(new URL(ref, 'http://x/' + from).pathname.slice(1)); } catch (e) { return null; }
  }
  function anchorOf(ref) { var i = String(ref).indexOf('#'); return i >= 0 ? String(ref).slice(i + 1) : ''; }
  var blobs = {};
  function blobUrl(p) {
    if (!blobs[p]) {
      blobs[p] = fetchFile(p).then(function (f) {
        if (/text\/css/.test(f.type)) return cssRewrite(td.decode(f.data), p).then(function (css) { return URL.createObjectURL(new Blob([css], { type: 'text/css' })); });
        return URL.createObjectURL(new Blob([f.data], { type: f.type }));
      }).catch(function () { return ''; });
    }
    return blobs[p];
  }
  function cssRewrite(css, from) {
    var jobs = [];
    var re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
    var m;
    while ((m = re.exec(css))) {
      (function (ref) {
        var p = resolve(ref, from);
        if (p !== null) jobs.push(blobUrl(p).then(function (u) { return [ref, u]; }));
      })(m[2]);
    }
    return Promise.all(jobs).then(function (pairs) {
      var map = {};
      pairs.forEach(function (x) { if (x[1]) map[x[0]] = x[1]; });
      return css.replace(re, function (all, q, ref) { return map[ref] ? 'url("' + map[ref] + '")' : all; });
    });
  }
  var ATTRS = [['img', 'src'], ['script', 'src'], ['link', 'href'], ['source', 'src'], ['video', 'src'], ['video', 'poster'], ['audio', 'src'], ['track', 'src'], ['input', 'src'], ['embed', 'src'], ['object', 'data']];
  function rewrite(html, page) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var jobs = [];
    ATTRS.forEach(function (pair) {
      Array.prototype.forEach.call(doc.querySelectorAll(pair[0] + '[' + pair[1] + ']'), function (node) {
        if (pair[0] === 'link' && !/stylesheet|icon|preload|manifest/i.test(node.getAttribute('rel') || '')) return;
        var p = resolve(node.getAttribute(pair[1]), page);
        if (p === null) return;
        jobs.push(blobUrl(p).then(function (u) { node.setAttribute(pair[1], u); }));
      });
    });
    Array.prototype.forEach.call(doc.querySelectorAll('[srcset]'), function (node) { node.removeAttribute('srcset'); });
    Array.prototype.forEach.call(doc.querySelectorAll('style'), function (node) { jobs.push(cssRewrite(node.textContent, page).then(function (t) { node.textContent = t; })); });
    Array.prototype.forEach.call(doc.querySelectorAll('[style*="url("]'), function (node) { jobs.push(cssRewrite(node.getAttribute('style'), page).then(function (t) { node.setAttribute('style', t); })); });
    Array.prototype.forEach.call(doc.querySelectorAll('a[href], iframe[src]'), function (node) {
      var attr = node.tagName === 'A' ? 'href' : 'src';
      var ref = node.getAttribute(attr);
      var p = resolve(ref, page);
      if (p === null) return;
      var a = anchorOf(ref);
      node.setAttribute(attr, PREFIX + p.split('/').map(encodeURIComponent).join('/') + '#k=' + secret + (a ? '&a=' + encodeURIComponent(a) : ''));
    });
    return Promise.all(jobs).then(function () { return '<!doctype html>' + doc.documentElement.outerHTML; });
  }
  function bootMessage(text) { var p = document.getElementById('hd-boot'); if (p) p.textContent = text; }
  function boot() {
    secret = readKey();
    if (!secret) { bootMessage(L.noKey || 'This link is missing its secret key.'); return Promise.reject(new Error('no key')); }
    var raw = b64d(secret);
    gcm = window.HdGcm.create(raw);
    var ready = window.isSecureContext && window.crypto && crypto.subtle
      ? crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']).then(function (k) { subtleKey = k; }, function () { subtleKey = null; })
      : Promise.resolve();
    var page = decodeURIComponent(location.pathname.slice(PREFIX.length));
    if (!page || /\/$/.test(page)) page += 'index.html';
    return ready.then(function () { return fetchFile(page); }).then(function (f) {
      if (/text\/html/.test(f.type)) return rewrite(td.decode(f.data), page);
      var u = URL.createObjectURL(new Blob([f.data], { type: f.type }));
      return '<!doctype html><html><body style="margin:0"><img alt="" style="max-width:100%" src="' + u + '"></body></html>';
    }).then(function (html) {
      document.open();
      document.write(html);
      document.close();
      var m = /(?:^#|&)a=([^&]+)/.exec(location.hash);
      if (m) setTimeout(function () { var t = document.getElementById(decodeURIComponent(m[1])); if (t) t.scrollIntoView(); }, 200);
    }, function (err) {
      bootMessage(err && err.message === 'key' ? (L.badKey || 'The key does not match.') : (L.badKey || 'This page could not be opened.'));
      throw err;
    });
  }

  function whenParsed(fn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn); else fn(); }
  if (sealed) boot().then(function () { whenParsed(start); }, function () { /* message shown */ });
  else start();

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.setAttribute('data-hd-ui', '1');
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }

  function start() {
  var layer = el('div', 'position:absolute;left:0;top:0;width:100%;height:0;pointer-events:none;z-index:2147483646');
  document.body.appendChild(layer);

  // reload when a file changes (a short wait groups the writes of one step)
  var reloadTimer = null;
  var es = null;
  var cursors = {};
  function onFrame(type, d) {
    if (type === 'reload') { clearTimeout(reloadTimer); reloadTimer = setTimeout(function () { location.reload(); }, 250); }
    if (type === 'cursor') drawCursor(d);
    if (type === 'left' && d && cursors[d.id]) { cursors[d.id].remove(); delete cursors[d.id]; }
  }
  try { es = new EventSource(BASE + 'events' + (sealed ? '?sealed=1' : '')); } catch (e) { es = null; }
  if (es && sealed) {
    es.addEventListener('m', function (ev) {
      var pt = openSync(b64d(ev.data), 'hd1:frame');
      if (!pt) return;
      try { var f = JSON.parse(td.decode(pt)); onFrame(f.t, f.d); } catch (e) { /* bad frame */ }
    });
  } else if (es) {
    ['reload', 'cursor', 'left'].forEach(function (type) {
      es.addEventListener(type, function (ev) { try { onFrame(type, JSON.parse(ev.data)); } catch (e) { /* bad frame */ } });
    });
  }

  // other people's cursors
  function drawCursor(c) {
    if (!c || c.id === me.id || (c.page && c.page !== location.pathname)) return;
    var d = cursors[c.id];
    if (!d) {
      d = el('div', 'position:absolute;transition:transform .12s linear;font:600 11px system-ui,sans-serif');
      d.appendChild(el('div', 'width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:14px solid ' + c.color + ';transform:rotate(-30deg)'));
      var tag = el('div', 'margin:2px 0 0 10px;padding:2px 6px;border-radius:4px;color:#fff;background:' + c.color + ';white-space:nowrap');
      d.appendChild(tag);
      d._tag = tag;
      layer.appendChild(d);
      cursors[c.id] = d;
    }
    d._tag.textContent = c.name;
    d.style.transform = 'translate(' + Math.round(c.x * document.documentElement.clientWidth) + 'px,' + Math.round(c.y) + 'px)';
  }

  // this visitor's cursor (a mouse, or a finger on a phone), a few times a second at most
  var last = 0;
  function frameBody(obj) { return sealed ? sealText(JSON.stringify(obj), 'hd1:frame') : JSON.stringify(obj); }
  function sendCursor(x, y) {
    var now = Date.now();
    if (now - last < 90) return;
    last = now;
    var body = frameBody({ id: me.id, name: me.name, x: x, y: y, page: location.pathname });
    try { fetch(BASE + 'cursor', { method: 'POST', headers: { 'content-type': sealed ? 'text/plain' : 'application/json' }, body: body, keepalive: true }); } catch (e) { /* offline */ }
  }
  var onPointer = function (e) { sendCursor(e.pageX / Math.max(1, document.documentElement.clientWidth), e.pageY); };
  document.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('pointerdown', onPointer, { passive: true });
  window.addEventListener('pagehide', function () { try { navigator.sendBeacon(BASE + 'cursor', frameBody({ id: me.id, left: true })); } catch (e) { /* closing */ } });

  // a guest's name chip (phones and friends), with a lock when the page came sealed
  if (!embedded) {
    var chip = el('button', 'position:fixed;right:10px;bottom:10px;z-index:2147483647;display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:6px;border:1px solid rgba(0,0,0,.2);background:#fff;color:#111;font:600 12px system-ui,sans-serif;pointer-events:auto');
    var chipName = el('span', '', me.name);
    if (sealed) {
      var lock = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      lock.setAttribute('viewBox', '0 0 24 24');
      lock.setAttribute('width', '14');
      lock.setAttribute('height', '14');
      lock.setAttribute('fill', 'none');
      lock.setAttribute('stroke', '#047857');
      lock.setAttribute('stroke-width', '1.5');
      lock.setAttribute('aria-hidden', 'true');
      lock.innerHTML = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>';
      chip.appendChild(lock);
    }
    chip.appendChild(chipName);
    chip.title = sealed ? (L.e2e || 'End-to-end encrypted') + ' · ' + labels.name : labels.name;
    chip.addEventListener('click', function () {
      var n = window.prompt(labels.name, me.name);
      if (n && n.trim()) { me.name = n.trim().slice(0, 32); chipName.textContent = me.name; try { localStorage.setItem('hd.name', me.name); } catch (e) { /* storage off */ } }
    });
    document.body.appendChild(chip);
  }

  if (!editing) return;

  // ---- in place editing (inside the HiveDesk window only) ----
  function pathOf(node) {
    var out = [];
    while (node && node !== document.body && node.parentElement) {
      var kids = Array.prototype.filter.call(node.parentElement.children, function (k) { return !k.hasAttribute('data-hd-ui') && !k.hasAttribute('data-hd-live'); });
      out.unshift(kids.indexOf(node));
      node = node.parentElement;
    }
    return node === document.body ? out : null;
  }
  function leaf(node) {
    return Array.prototype.every.call(node.children, function (k) { return k.tagName === 'BR'; }) && (node.textContent || '').trim().length > 0;
  }
  function post(at, change) { window.parent.postMessage({ __hdedit: 1, at: at, change: change, page: location.pathname }, '*'); }

  var box = el('div', 'position:absolute;pointer-events:none;outline:2px solid #2563EB;outline-offset:2px;border-radius:2px;display:none');
  var bar = el('div', 'position:absolute;display:none;gap:4px;padding:4px;border-radius:6px;background:#111827;pointer-events:auto;box-shadow:0 4px 14px rgba(0,0,0,.25)');
  layer.appendChild(box);
  layer.appendChild(bar);
  var current = null;
  var original = '';

  function btn(text, title, fn) {
    var b = el('button', 'min-width:28px;height:26px;border:0;border-radius:4px;background:#374151;color:#fff;font:600 12px system-ui,sans-serif;cursor:pointer');
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); fn(); });
    return b;
  }
  function at(node) { return { path: pathOf(node), tag: node.tagName.toLowerCase(), text: (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) }; }
  function place() {
    if (!current) return;
    var r = current.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = (r.left + scrollX) + 'px'; box.style.top = (r.top + scrollY) + 'px';
    box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    bar.style.display = 'flex';
    bar.style.left = Math.max(4, r.left + scrollX) + 'px';
    bar.style.top = Math.max(4, r.top + scrollY - 36) + 'px';
  }
  function paintBar() {
    while (bar.firstChild) bar.removeChild(bar.firstChild);
    var color = el('input', 'width:28px;height:26px;padding:0;border:0;background:none;cursor:pointer');
    color.type = 'color';
    color.title = labels.color;
    color.setAttribute('aria-label', labels.color);
    color.addEventListener('change', function () { if (current) post(at(current), { style: { color: color.value } }); });
    var size = function (k) { return function () { var px = parseFloat(getComputedStyle(current).fontSize) || 16; post(at(current), { style: { 'font-size': Math.round(px * k) + 'px' } }); }; };
    bar.appendChild(color);
    bar.appendChild(btn('A+', labels.bigger, size(1.15)));
    bar.appendChild(btn('A-', labels.smaller, size(1 / 1.15)));
    bar.appendChild(btn('↑', labels.up, function () { post(at(current), { move: 'up' }); }));
    bar.appendChild(btn('↓', labels.down, function () { post(at(current), { move: 'down' }); }));
    bar.appendChild(btn('✕', labels.remove, function () { post(at(current), { remove: true }); }));
  }
  function finishText() {
    if (!current || current.contentEditable !== 'true') return;
    current.contentEditable = 'false';
    var now = current.innerText.replace(/ /g, ' ').trim();
    if (now !== original) post({ path: pathOf(current), tag: current.tagName.toLowerCase(), text: original }, { text: now });
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || t.closest('[data-hd-ui]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (current && current !== t) finishText();
    current = t;
    paintBar();
    place();
    if (leaf(t)) {
      original = t.innerText.replace(/ /g, ' ').trim();
      t.contentEditable = 'true';
      t.focus();
    }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (!current || current.contentEditable !== 'true') return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishText(); }
    if (e.key === 'Escape') { current.innerText = original; current.contentEditable = 'false'; }
  }, true);
  document.addEventListener('focusout', function (e) { if (e.target === current) finishText(); }, true);
  window.addEventListener('scroll', place, { passive: true });
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data || e.data.__hdlabels !== 1) return;
    for (var k in labels) if (typeof e.data[k] === 'string') labels[k] = e.data[k];
    if (current) paintBar();
  });
  window.parent.postMessage({ __hdready: 1 }, '*');
  }
})();
