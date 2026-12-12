// Runs inside a page shared by HiveDesk (src/devchat/lan.js adds it at the end of <body>): reloads when the
// agents write a file, shows the cursors of everyone on the page with their names, sends this visitor's cursor,
// and on the computer that builds it (inside the HiveDesk window, ?hdedit=1) lets the person edit the page in
// place: click a text to type over it, change its color, make it bigger or smaller, move it up or down, remove
// it. Every edit is sent to the HiveDesk window, which writes it into the real file.
(function () {
  'use strict';
  if (window.__hdLive) return;
  window.__hdLive = true;
  var KEY = '__HD_KEY__';
  var BASE = '/s/' + KEY + '/__hd/';
  var me = { id: Math.random().toString(36).slice(2, 10), name: '' };
  try { me.name = localStorage.getItem('hd.name') || ''; } catch (e) { /* storage off */ }
  var params = new URLSearchParams(location.search);
  var embedded = window.parent !== window;
  var editing = embedded && params.get('hdedit') === '1';
  if (!me.name) me.name = params.get('hdname') || (embedded ? 'HiveDesk' : 'Guest ' + me.id.slice(0, 3).toUpperCase());
  var labels = { color: 'Color', bigger: 'Bigger', smaller: 'Smaller', up: 'Move up', down: 'Move down', remove: 'Remove', name: 'Your name' };

  function el(tag, css, text) {
    var e = document.createElement(tag);
    e.setAttribute('data-hd-ui', '1');
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  }
  var layer = el('div', 'position:absolute;left:0;top:0;width:100%;height:0;pointer-events:none;z-index:2147483646');
  document.body.appendChild(layer);

  // reload when a file changes (a short wait groups the writes of one step)
  var reloadTimer = null;
  var es = null;
  try { es = new EventSource(BASE + 'events'); } catch (e) { es = null; }
  if (es) {
    es.addEventListener('reload', function () { clearTimeout(reloadTimer); reloadTimer = setTimeout(function () { location.reload(); }, 250); });
    es.addEventListener('cursor', function (ev) { try { drawCursor(JSON.parse(ev.data)); } catch (e) { /* bad frame */ } });
    es.addEventListener('left', function (ev) { try { var c = cursors[JSON.parse(ev.data).id]; if (c) { c.remove(); delete cursors[JSON.parse(ev.data).id]; } } catch (e) { /* bad frame */ } });
  }

  // other people's cursors
  var cursors = {};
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

  // this visitor's cursor, a few times a second at most
  var last = 0;
  var queued = null;
  function sendCursor(x, y) {
    queued = { id: me.id, name: me.name, x: x, y: y, page: location.pathname };
    var now = Date.now();
    if (now - last < 90) return;
    last = now;
    var body = JSON.stringify(queued);
    queued = null;
    try { fetch(BASE + 'cursor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true }); } catch (e) { /* offline */ }
  }
  document.addEventListener('pointermove', function (e) { sendCursor(e.pageX / Math.max(1, document.documentElement.clientWidth), e.pageY); }, { passive: true });
  window.addEventListener('pagehide', function () { try { navigator.sendBeacon(BASE + 'cursor', JSON.stringify({ id: me.id, left: true })); } catch (e) { /* closing */ } });

  // a guest's name chip (phones and friends)
  if (!embedded) {
    var chip = el('button', 'position:fixed;right:10px;bottom:10px;z-index:2147483647;padding:6px 10px;border-radius:6px;border:1px solid rgba(0,0,0,.2);background:#fff;color:#111;font:600 12px system-ui,sans-serif;pointer-events:auto');
    chip.textContent = me.name;
    chip.title = labels.name;
    chip.addEventListener('click', function () {
      var n = window.prompt(labels.name, me.name);
      if (n && n.trim()) { me.name = n.trim().slice(0, 32); chip.textContent = me.name; try { localStorage.setItem('hd.name', me.name); } catch (e) { /* storage off */ } }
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
})();
