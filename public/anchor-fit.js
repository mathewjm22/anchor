/* Anchor one-line fit
   ------------------------------------------------------------------
   Short labels (buttons, chips, card titles, headings, small captions) should sit on one line.
   When one would wrap, this shrinks its text just enough to fit, down to a floor that stays
   readable (70% of its size, never under 11px). If it still can't fit at the floor, it is left
   at full size and allowed to wrap, so nothing is ever cut off or made unreadably small.
   Long sentences and paragraphs are left alone.
   Runs on load, on resize/rotation, and whenever the page changes (new cards, tab switches). */
(function () {
  'use strict';
  var SEL = [
    'button', '[role="button"]', 'a.rounded-full', 'a.rounded-xl', 'a.rounded-2xl', '.chip', '.as-tool', '.as-chip',
    'summary', 'h1', 'h2', 'h3', 'h4', 'label', '.as-title', '.as-ref', '.as-sub',
    'p.font-semibold', 'p.font-bold', 'span.font-semibold', 'span.font-bold', 'p.text-xs', 'p.text-\\[11px\\]', 'p.text-\\[12px\\]'
  ].join(',');
  var MAX_CHARS = { BUTTON: 70, A: 70, SUMMARY: 70, H1: 60, H2: 60, H3: 60, H4: 60 };
  var DEFAULT_MAX = 60;
  var SKIP = 'svg, input, textarea, select, #anchor-test-badge, .no-fit';

  function textLen(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim().length; }

  // Only plain inline content (text, icons, small spans): never containers of blocks.
  function inlineOnly(el) {
    // Tiles and cards that hold their own paragraphs or blocks are layouts, not labels.
    return !el.querySelector('p, div, ul, ol, li, h1, h2, h3, h4, br, table, section, input, textarea, select, img');
  }

  function lineCount(el) {
    var r = document.createRange();
    r.selectNodeContents(el);
    var rects = r.getClientRects();
    var fs = parseFloat(getComputedStyle(el).fontSize) || 14;
    var tops = [];
    for (var i = 0; i < rects.length; i++) {
      var q = rects[i];
      if (q.width < 1 || q.height < fs * 0.6) continue;
      var mid = q.top + q.height / 2, seen = false;
      for (var j = 0; j < tops.length; j++) if (Math.abs(tops[j] - mid) < fs * 0.6) { seen = true; break; }
      if (!seen) tops.push(mid);
    }
    return tops.length;
  }

  // !important so it also wins over stylesheet sizes marked !important.
  function setFs(el, px) { el.style.setProperty('font-size', px + 'px', 'important'); }

  function fit(el) {
    if (el.closest(SKIP) && !el.matches('button')) return;
    var n = textLen(el);
    if (!n || n > (MAX_CHARS[el.tagName] || DEFAULT_MAX)) return;
    if (!el.getClientRects().length) return; // hidden
    var key = n + '|' + (el.parentElement ? el.parentElement.clientWidth : 0);
    if (el.__fitKey === key) return;
    el.__fitKey = key;
    if (el.__fitSet) { el.style.removeProperty('font-size'); el.__fitSet = false; }
    if (!inlineOnly(el) || lineCount(el) <= 1) return;
    var base = parseFloat(getComputedStyle(el).fontSize);
    if (!base) return;
    var min = Math.max(11, base * 0.7);
    setFs(el, min);
    if (lineCount(el) > 1) { el.style.removeProperty('font-size'); return; } // can't fit readably: let it wrap
    var lo = min, hi = base;
    for (var k = 0; k < 7; k++) {
      var mid = (lo + hi) / 2;
      setFs(el, mid);
      if (lineCount(el) <= 1) lo = mid; else hi = mid;
    }
    setFs(el, Math.floor(lo * 4) / 4);
    el.__fitSet = true;
  }

  var pending = false;
  function run() {
    pending = false;
    var els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) { try { fit(els[i]); } catch (e) {} }
  }
  function schedule() {
    if (pending) return;
    pending = true;
    (window.requestAnimationFrame || setTimeout)(function () { setTimeout(run, 60); });
  }
  function resetAll() {
    var els = document.querySelectorAll(SEL);
    for (var i = 0; i < els.length; i++) els[i].__fitKey = null;
    schedule();
  }
  window.AnchorFit = { refresh: resetAll };

  function start() {
    run();
    try {
      new MutationObserver(schedule).observe(document.body, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['class', 'open', 'hidden'],
      });
    } catch (e) {}
    window.addEventListener('resize', resetAll);
    window.addEventListener('orientationchange', resetAll);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(resetAll);
    window.addEventListener('load', resetAll);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
