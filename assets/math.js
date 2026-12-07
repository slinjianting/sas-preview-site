// Local KaTeX rendering. Site data uses \( ... \) / \[ ... \]. AI answers also allow $...$ / $$...$$.
(() => {
  "use strict";
  const errors = [];
  const aiErrors = [];
  const base = { throwOnError: false, strict: "ignore", trust: false, ignoredTags: ["script", "noscript", "style", "textarea", "option", "pre", "code"] };
  const OPTIONS = Object.assign({}, base, {
    delimiters: [{ left: "\\[", right: "\\]", display: true }, { left: "\\(", right: "\\)", display: false }],
    errorCallback: (msg) => { errors.push(String(msg)); }
  });
  const AI_OPTIONS = Object.assign({}, base, {
    delimiters: [
      { left: "$$", right: "$$", display: true }, { left: "\\[", right: "\\]", display: true },
      { left: "\\(", right: "\\)", display: false }, { left: "$", right: "$", display: false }
    ],
    errorCallback: (msg) => { aiErrors.push(String(msg)); }
  });
  const ok = () => typeof window.renderMathInElement === "function";
  function render(el) { if (el && ok()) window.renderMathInElement(el, OPTIONS); }
  function renderAI(el) { if (el && ok()) window.renderMathInElement(el, AI_OPTIONS); }
  function plain(s) {
    return String(s == null ? "" : s).replace(/\\\[|\\\]|\\\(|\\\)/g, "").replace(/\\(text|mathbb|mathrm)\{([^{}]*)\}/g, "$2").replace(/\\([a-zA-Z]+)/g, "$1").replace(/[{}]/g, "");
  }
  function stats(scope = document) {
    const root = scope.body || scope;
    const site = [...root.querySelectorAll(".katex-error")].filter((n) => !n.closest(".msg-a")).length;
    return {
      rendered: root.querySelectorAll(".katex").length,
      errorNodes: site,
      aiErrorNodes: root.querySelectorAll(".msg-a .katex-error").length,
      callbackErrors: errors.length,
      aiCallbackErrors: aiErrors.length,
      leftoverDelimiters: [...root.querySelectorAll("main")].reduce((n, m) => n + m.textContent.split("\\(").length - 1 + m.textContent.split("\\[").length - 1, 0)
    };
  }
  window.SAS_MATH = { render, renderAI, plain, errors, aiErrors, stats, OPTIONS };
  document.addEventListener("DOMContentLoaded", () => render(document.getElementById("content")));
})();
