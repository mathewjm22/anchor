(function () {
  'use strict';
  var ID = 'anchor-worksheets-link';
  var OLD = /(?:^|\/)worksheets\/((?:dt|er|ie|mind|gen)-[a-z0-9-]+?-p\d+)\.jpe?g(?:[?#].*)?$/i;
  var MODS = { 'mindfulness': 'mind', 'distress tolerance': 'dt', 'emotion regulation': 'er', 'interpersonal effectiveness': 'ie', 'general': 'gen' };
  var LABEL = /(mindfulness|distress tolerance|emotion regulation|interpersonal effectiveness|general)\s+worksheet\s+(\d+[a-z]?)\s*[\u00b7\u2022\-]\s*p\.\s*\d+/i;
  var skip = /[?&]old=1/.test(location.search);
  // The guided check-in session draws the real worksheet pages itself (and saves answers on them).
  // Never redirect images or links that live inside it, or the session is lost mid-skill.
  var KEEP = '#as-overlay, #as-drawer, #as-history, .wp, .wpm';
  function inSession(el) { return !!(el && el.closest && el.closest(KEEP)); }
  function sessionOpen() { var o = document.getElementById('as-overlay'); return !!(o && o.classList.contains('open')); }

  function formUrl(src) {
    var m = OLD.exec(String(src || ''));
    if (!m) return null;
    var p = /^(dt|er|ie|mind|gen)-(.+?)-p\d+$/i.exec(m[1]);
    if (!p) return null;
    return '/forms.html#/w/' + p[1].toLowerCase() + '_' + p[2].toLowerCase().replace(/^ws/, '');
  }

  // 1) Links to the old page images
  document.addEventListener('click', function (e) {
    if (skip) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (inSession(a)) return;
    var u = a && formUrl(a.getAttribute('href'));
    if (u) { e.preventDefault(); e.stopPropagation(); location.assign(u); }
  }, true);

  // 2) window.open of an old image
  var realOpen = window.open;
  window.open = function (url) {
    var u = !skip && !sessionOpen() && formUrl(url);
    if (u) { location.assign(u); return null; }
    return realOpen.apply(window, arguments);
  };

  // 3) An old page image shown full size inside the app
  function check(img) {
    if (skip || !img || img.tagName !== 'IMG' || inSession(img)) return;
    var u = formUrl(img.getAttribute('src') || img.currentSrc);
    if (!u) return;
    setTimeout(function () {
      if (img.isConnected && !inSession(img) && !sessionOpen() && img.getBoundingClientRect().width >= 200) location.assign(u);
    }, 150);
  }
  // 4) The in-app "actual worksheet" viewer, found by its visible label
  var timer = null;
  function textCheck() {
    timer = null;
    if (skip || !document.body || sessionOpen()) return;
    var txt = document.body.innerText || '';
    if (!/actual worksheet/i.test(txt)) return;
    var m = LABEL.exec(txt);
    if (m) location.assign('/forms.html#/w/' + MODS[m[1].toLowerCase()] + '_' + m[2].toLowerCase());
  }
  function scheduleText() { if (!timer) timer = setTimeout(textCheck, 250); }
  function watch() {
    if (!window.MutationObserver) return;
    new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType !== 1) return;
          if (/actual worksheet/i.test(n.textContent || '')) scheduleText();
          if (n.tagName === 'IMG') check(n);
          else if (n.querySelectorAll) n.querySelectorAll('img').forEach(check);
        });
        if (m.type === 'attributes' && m.target.tagName === 'IMG') check(m.target);
      });
      if (!document.getElementById(ID) && tries++ < 20) addButton();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }

  // Worksheets button in the top bar
  var tries = 0;
  function addButton() {
    if (document.getElementById(ID) || !document.body) return;
    var a = document.createElement('a');
    a.id = ID;
    a.href = '/forms.html';
    a.className = 'no-print';
    a.title = 'Worksheets';
    a.setAttribute('aria-label', 'Worksheets');
    // A line icon that matches the other header buttons (it used to be a 📝 emoji).
    a.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/></svg>';
    var anchor = document.getElementById('btn-settings-modal');
    if (anchor && anchor.parentNode) {
      // Borrow the settings button's classes so theme colors, borders and size stay identical.
      a.className = (anchor.className || '') + ' no-print';
      a.style.cssText = 'text-decoration:none;justify-content:center';
      anchor.parentNode.insertBefore(a, anchor);
    } else {
      a.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:40;min-width:48px;min-height:48px;border-radius:999px;border:1px solid #D8D6CA;background:#FFFCF6;box-shadow:0 4px 14px rgba(0,0,0,.2);text-decoration:none;color:#1C332B';
      document.body.appendChild(a);
    }
  }
  function start() {
    addButton();
    watch();
    document.querySelectorAll('img').forEach(check);
    window.__anchorLinkLoaded = true;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
