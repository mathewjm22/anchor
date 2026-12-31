/* Anchor test mode
   ------------------------------------------------------------------
   Add ?p=y to the address (e.g. https://your-app/?p=y) to try the app without recording anything.
   - Every /api/* call carries X-Anchor-Test: 1. The Worker then runs normally (AI, reads, timing)
     but skips all database writes, so no entry, reminder, chat message or skill result is saved.
   - Changes the page makes to localStorage are kept in memory only and vanish on reload,
     so test entries never reach this phone's saved history either.
   - A small badge shows that test mode is on and how long each API call took.
   Test mode lasts for this browser tab (it survives in-app navigation such as forms.html).
   Turn it off with ?p=n, the badge's "Exit" button, or by closing the tab.
   Load this file first in <head>, before any other script. */
(function () {
  'use strict';
  var FLAG = 'anchor_test_mode';
  var ON = /^(y|yes|1|on|true|test)$/i;
  var OFF = /^(n|no|0|off|false)$/i;

  var param = null;
  try { param = new URLSearchParams(location.search).get('p'); } catch (e) {}
  try {
    if (param != null && ON.test(param)) sessionStorage.setItem(FLAG, '1');
    else if (param != null && OFF.test(param)) sessionStorage.removeItem(FLAG);
  } catch (e) {}

  var active = false;
  try { active = sessionStorage.getItem(FLAG) === '1'; } catch (e) { active = param != null && ON.test(param); }
  window.AnchorTestMode = active;
  if (!active) return;

  document.documentElement.classList.add('anchor-test-mode');

  /* ---- 1. localStorage: in-memory overlay ---- */
  // Settings that are fine to keep: the access passphrase, light/dark choice and today's color theme.
  var PASS_THROUGH = /^(anchor_access_token_v1|anchor_color_mode_v1|anchor_clay_theme_)/;
  var overlay = Object.create(null);
  var REMOVED = {};
  try {
    var proto = Storage.prototype;
    var realGet = proto.getItem, realSet = proto.setItem, realRemove = proto.removeItem;
    var isLocal = function (store) { try { return store === window.localStorage; } catch (e) { return false; } };
    proto.getItem = function (k) {
      k = String(k);
      if (isLocal(this) && !PASS_THROUGH.test(k) && k in overlay) return overlay[k] === REMOVED ? null : overlay[k];
      return realGet.call(this, k);
    };
    proto.setItem = function (k, v) {
      k = String(k);
      if (isLocal(this) && !PASS_THROUGH.test(k)) { overlay[k] = String(v); return; }
      return realSet.call(this, k, v);
    };
    proto.removeItem = function (k) {
      k = String(k);
      if (isLocal(this) && !PASS_THROUGH.test(k)) { overlay[k] = REMOVED; return; }
      return realRemove.call(this, k);
    };
  } catch (e) { console.warn('[Anchor test mode] storage overlay unavailable', e); }

  /* ---- 2. fetch: tag API calls and time them ---- */
  var calls = [];
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  if (realFetch) {
    window.fetch = function (input, init) {
      var url;
      try { url = new URL(typeof input === 'string' ? input : (input && input.url) || String(input), location.href); } catch (e) { url = null; }
      if (!url || url.origin !== location.origin || url.pathname.indexOf('/api/') !== 0) return realFetch(input, init);

      init = Object.assign({}, init || {});
      var headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
      headers.set('X-Anchor-Test', '1');
      init.headers = headers;

      var name = url.pathname.replace(/^\/api\//, '');
      var t0 = performance.now();
      return realFetch(input, init).then(function (res) {
        var st = res.headers.get('Server-Timing') || '';
        var m = /worker;dur=(\d+)/.exec(st);
        record({ name: name, ms: Math.round(performance.now() - t0), worker: m ? Number(m[1]) : null, status: res.status, confirmed: res.headers.get('X-Anchor-Test-Mode') === '1' });
        return res;
      }, function (err) {
        record({ name: name, ms: Math.round(performance.now() - t0), worker: null, status: 'failed', confirmed: false });
        throw err;
      });
    };
  }

  /* ---- 3. Badge ---- */
  var badge, lastEl, listEl;
  function fmt(ms) { return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms'; }
  function record(c) {
    calls.unshift(c);
    if (calls.length > 12) calls.length = 12;
    try { console.info('[Anchor test mode] ' + c.name + ' → ' + c.status + ' in ' + fmt(c.ms) + (c.worker != null ? ' (worker ' + fmt(c.worker) + ')' : '')); } catch (e) {}
    render();
  }
  function render() {
    if (!badge) return;
    var c = calls[0];
    lastEl.textContent = c ? fmt(c.ms) : 'not saving';
    lastEl.title = c ? 'Last call: ' + c.name : '';
    listEl.innerHTML = '';
    if (!calls.length) {
      var li0 = document.createElement('li'); li0.textContent = 'No API calls yet.'; listEl.appendChild(li0);
    }
    calls.forEach(function (x) {
      var li = document.createElement('li');
      var ok = typeof x.status === 'number' && x.status < 400;
      li.innerHTML = '<span class="atm-n"></span><span class="atm-t"></span>';
      li.firstChild.textContent = x.name;
      li.lastChild.textContent = (ok ? '' : x.status + ' · ') + fmt(x.ms) + (x.worker != null ? ' (server ' + fmt(x.worker) + ')' : '');
      if (!ok) li.className = 'atm-bad';
      if (ok && !x.confirmed) li.title = 'This response did not confirm test mode. Is the Worker deployed with the test-mode update?';
      listEl.appendChild(li);
    });
  }
  function mount() {
    var css = document.createElement('style');
    css.textContent =
      '#anchor-test-badge{position:fixed;top:max(8px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:2147483000;font:600 11.5px/1.25 Inter,system-ui,sans-serif;color:#4A3B12;}' +
      '#anchor-test-badge>button{display:flex;align-items:center;gap:6px;border:1px solid #E9C46A;background:#FFF3C4;color:inherit;border-radius:999px;padding:4px 10px;box-shadow:0 6px 18px rgba(74,59,18,.18);cursor:pointer;white-space:nowrap;font:inherit}' +
      '#anchor-test-badge .atm-last{font-weight:500;opacity:.8}' +
      '#anchor-test-badge .atm-panel{display:none;margin-top:6px;background:#FFFBEA;border:1px solid #E9C46A;border-radius:14px;padding:10px 12px;min-width:250px;box-shadow:0 10px 28px rgba(74,59,18,.2)}' +
      '#anchor-test-badge.open .atm-panel{display:block}' +
      '#anchor-test-badge ul{list-style:none;margin:6px 0 8px;padding:0;max-height:220px;overflow:auto;font-weight:500}' +
      '#anchor-test-badge li{display:flex;justify-content:space-between;gap:12px;padding:3px 0;border-bottom:1px dashed rgba(74,59,18,.15)}' +
      '#anchor-test-badge li.atm-bad{color:#9B2C2C}' +
      '#anchor-test-badge .atm-exit{width:100%;border:0;border-radius:10px;padding:8px;background:#4A3B12;color:#FFF3C4;font:inherit;cursor:pointer}' +
      '@media print{#anchor-test-badge{display:none}}';
    document.head.appendChild(css);
    badge = document.createElement('div');
    badge.id = 'anchor-test-badge';
    badge.className = 'no-print';
    badge.innerHTML =
      '<button type="button" aria-expanded="false" aria-label="Test mode is on. Nothing is saved. Tap for API timings."><span aria-hidden="true">🧪</span><span>Test</span><span class="atm-last"></span></button>' +
      '<div class="atm-panel" role="region" aria-label="Test mode details"><div>Nothing you enter is saved. Recent API calls:</div><ul></ul>' +
      '<button type="button" class="atm-exit">Exit test mode</button></div>';
    lastEl = badge.querySelector('.atm-last');
    listEl = badge.querySelector('ul');
    var toggle = badge.firstChild;
    toggle.addEventListener('click', function () {
      var open = badge.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    badge.querySelector('.atm-exit').addEventListener('click', function () {
      try { sessionStorage.removeItem(FLAG); } catch (e) {}
      var u = new URL(location.href);
      u.searchParams.delete('p');
      location.replace(u.pathname + u.search + u.hash);
    });
    document.body.appendChild(badge);
    render();
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
