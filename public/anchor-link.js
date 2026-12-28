(function () {
  'use strict';
  var ID = 'anchor-worksheets-link';
  function add() {
    if (document.getElementById(ID)) return;
    var a = document.createElement('a');
    a.id = ID;
    a.href = '/forms.html';
    a.className = 'no-print';
    a.title = 'Worksheets';
    a.setAttribute('aria-label', 'Worksheets');
    a.textContent = '\uD83D\uDCDD';
    a.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;min-width:40px;min-height:36px;padding:0 10px;border-radius:999px;border:1px solid #D8D6CA;background:#FFFCF6;box-shadow:0 1px 2px rgba(0,0,0,.06);font-size:16px;text-decoration:none;color:#1C332B';
    var anchor = document.getElementById('btn-settings-modal');
    if (anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(a, anchor);
    } else {
      a.style.cssText += ';position:fixed;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:40;min-width:48px;min-height:48px;box-shadow:0 4px 14px rgba(0,0,0,.2)';
      document.body.appendChild(a);
    }
  }
  function start() {
    add();
    if (window.MutationObserver) {
      var tries = 0;
      new MutationObserver(function () {
        if (!document.getElementById(ID) && tries++ < 20) add();
      }).observe(document.body, { childList: true, subtree: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
