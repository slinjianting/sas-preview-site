// Chapter page: station / practice completion, practice answers, "ask about this card".
(() => {
  "use strict";
  const S = window.SAS_STORE;
  const chId = window.SAS_CHAPTER_ID;
  function syncDone() {
    const done = S.getCourse().completed;
    document.querySelectorAll("[data-complete]").forEach((b) => {
      const on = done.includes(b.dataset.complete);
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "已完成（再点取消）" : b.dataset.label;
    });
  }
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-complete]").forEach((b) => {
      b.dataset.label = b.textContent;
      b.addEventListener("click", () => {
        const key = b.dataset.complete;
        const done = new Set(S.getCourse().completed);
        if (done.has(key)) done.delete(key); else done.add(key);
        S.updateCourse({ completed: [...done] });
        syncDone();
        document.dispatchEvent(new CustomEvent("sas:progress"));
      });
    });
    syncDone();
    document.querySelectorAll("[data-ask-card]").forEach((b) => b.addEventListener("click", () => {
      if (window.SAS_AI) window.SAS_AI.askAbout(b.dataset.askCard);
    }));
    // resume: opening with a hash to a card inside a station keeps the station as "last"
    if (location.hash && chId) {
      const t = document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (t && t.tagName === "DETAILS") t.open = true;
    }
  });
})();
