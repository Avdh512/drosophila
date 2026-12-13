/* Safe math rendering with a plain-text fallback.  KaTeX is optional: if the
   CDN is unavailable the notebook still displays the readable Unicode text. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlyNotebookMath = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function available() {
    return typeof window !== 'undefined' && !!(window.katex && typeof window.katex.render === 'function');
  }

  function render(element, latex, plain, displayMode) {
    if (!element) return;
    element.classList.add('nb-math');
    element.setAttribute('aria-label', plain || '');
    element.setAttribute('role', 'math');
    if (latex && available()) {
      try {
        window.katex.render(latex, element, {
          throwOnError: false,
          strict: false,
          trust: false,
          displayMode: !!displayMode,
          maxExpand: 1000
        });
        return true;
      } catch (e) {}
    }
    element.textContent = plain || latex || '';
    return false;
  }

  function toHtml(latex, plain, displayMode) {
    if (latex && available() && window.katex.renderToString) {
      try {
        return window.katex.renderToString(latex, {
          throwOnError: false,
          strict: false,
          trust: false,
          displayMode: !!displayMode,
          maxExpand: 1000
        });
      } catch (e) {}
    }
    return '<span class="math-fallback">' + escapeHtml(plain || latex || '') + '</span>';
  }

  return { available: available, render: render, toHtml: toHtml, escapeHtml: escapeHtml };
});
