// Hub: per-chapter progress and the resume link.
(() => {
  "use strict";
  const C = window.SAS_COURSE;
  const S = window.SAS_STORE;
  document.addEventListener("DOMContentLoaded", () => {
    C.chapters.forEach((c) => {
      const p = S.chapterProgress(c.id);
      const n = document.querySelector(`[data-prog="${c.id}"]`);
      if (n) n.textContent = `${p.completed} / ${p.total} 站已读`;
    });
    const t = S.resumeTarget();
    const a = document.getElementById("resume-link");
    const hint = document.getElementById("resume-hint");
    if (a) {
      a.href = t.href;
      const ch = C.chapters.find((x) => x.id === t.page);
      const st = C.stations[t.section];
      const where = `第 ${ch ? ch.number : "?"} 章` + (st ? `「${st.titleZh}」` : t.section === "practice" ? "练习" : "");
      a.textContent = t.fromLast ? "继续上次的位置" : "从头开始预习";
      if (hint) hint.textContent = t.fromLast ? `上次读到${where}` : `将从${where}开始`;
    }
  });
})();
