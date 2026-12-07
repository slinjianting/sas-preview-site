// Two-level course navigation (chapter -> station), scroll spy (aria-current + hash + storage), mobile drawer.
(() => {
  "use strict";
  const C = window.SAS_COURSE;
  const S = window.SAS_STORE;
  const chId = window.SAS_CHAPTER_ID || null;
  let rail = null, listKind = null, toggle = null, scrim = null, mq = null;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function stationLink(id, here) {
    const st = C.stations[id];
    const href = here ? `#${id}` : `./${st.chapter}.html#${id}`;
    const secs = st.sections.length ? `§${st.sections[0]}${st.sections.length > 1 ? "–§" + st.sections[st.sections.length - 1] : ""}` : "";
    return `<li><a class="nav-link nav-station" href="${href}" data-section-link="${id}" data-key="${id}"${here ? " data-here" : ""}><span class="nav-index">${st.index}</span><span class="nav-text"><span class="nav-title">${esc(st.titleZh)}</span><small>${esc(secs)}，${esc(st.pages)}，${st.cards} 张卡</small></span><span class="nav-done" aria-hidden="true">✓</span></a></li>`;
  }

  function build() {
    const parts = [];
    parts.push('<div class="rail-label">课程目录</div><nav aria-label="章节与站点"><ul class="nav-tree">');
    parts.push('<li><a class="nav-link nav-top" href="./index.html"><span class="nav-index">总</span><span class="nav-text"><span class="nav-title">课程总图</span><small>四章与讲次对照</small></span></a></li>');
    C.chapters.forEach((c) => {
      const here = c.id === chId;
      const p = S.chapterProgress(c.id);
      parts.push(`<li class="nav-chapter${here ? " is-current-chapter" : ""}" data-chapter="${c.id}">`);
      parts.push(`<div class="nav-chapter-row"><a class="nav-link nav-chapter-link" href="./${c.page}"><span class="nav-index">${c.number}</span><span class="nav-text"><span class="nav-title">第 ${c.number} 章 · ${esc(c.shortZh)}</span><small data-chapter-count="${c.id}">${p.completed} / ${p.total} 已完成</small></span></a>`);
      parts.push(`<button class="nav-toggle" type="button" aria-expanded="${here}" aria-controls="sub-${c.id}" aria-label="展开或收起第 ${c.number} 章的站点"><span aria-hidden="true">▾</span></button></div>`);
      parts.push(`<ul class="nav-sub" id="sub-${c.id}"${here ? "" : " hidden"}>`);
      if (here) parts.push('<li><a class="nav-link nav-station" href="#overview" data-section-link="overview" data-here><span class="nav-index">•</span><span class="nav-text"><span class="nav-title">本章概览</span><small>卡片目录</small></span></a></li>');
      c.stations.forEach((id) => parts.push(stationLink(id, here)));
      parts.push(`<li><a class="nav-link nav-station" href="${here ? "#practice" : `./${c.page}#practice`}" data-section-link="practice" data-key="practice-${c.id}"${here ? " data-here" : ""}><span class="nav-index">练</span><span class="nav-text"><span class="nav-title">练习与复盘</span><small>${c.practice} 题</small></span><span class="nav-done" aria-hidden="true">✓</span></a></li>`);
      parts.push("</ul></li>");
    });
    parts.push('</ul><ul class="nav-tree nav-extra">');
    parts.push(`<li><a class="nav-link nav-top" href="./glossary.html" data-here-list="glossary"><span class="nav-index">术</span><span class="nav-text"><span class="nav-title">术语表</span><small>中英术语</small></span></a></li>`);
    parts.push(`<li><a class="nav-link nav-top" href="./sources.html" data-here-list="sources"><span class="nav-index">索</span><span class="nav-text"><span class="nav-title">出处索引</span><small>编号与页码</small></span></a></li>`);
    parts.push('</ul></nav><div class="rail-note">衬线体是讲义原文；中文与分析是学习层（自编）。</div>');
    rail.innerHTML = parts.join("");
    if (listKind) {
      const a = rail.querySelector(`[data-here-list="${listKind}"]`);
      if (a) a.setAttribute("aria-current", "page");
    }
    rail.querySelectorAll(".nav-toggle").forEach((btn) => btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!open));
      document.getElementById(btn.getAttribute("aria-controls")).hidden = open;
    }));
  }

  function refreshProgress() {
    const done = S.getCourse().completed;
    rail.querySelectorAll("[data-key]").forEach((a) => a.classList.toggle("is-done", done.includes(a.dataset.key)));
    C.chapters.forEach((c) => {
      const p = S.chapterProgress(c.id);
      const node = rail.querySelector(`[data-chapter-count="${c.id}"]`);
      if (node) node.textContent = `${p.completed} / ${p.total} 已完成`;
    });
  }

  // ---------------------------------------------------------------- scroll spy
  let current = null;
  let userMoved = false;
  let sections = [];
  function setCurrent(id) {
    if (!id || id === current) return;
    current = id;
    rail.querySelectorAll("[aria-current]").forEach((a) => { if (a.hasAttribute("data-here")) a.removeAttribute("aria-current"); });
    const link = rail.querySelector(`.nav-link[data-here][data-section-link="${CSS.escape(id)}"]`);
    if (link) {
      link.setAttribute("aria-current", "location");
      const r = link.getBoundingClientRect(), box = rail.getBoundingClientRect();
      if (r.top < box.top + 8 || r.bottom > box.bottom - 8) rail.scrollTop += (r.top - box.top) - box.height / 2;
    }
    // a passive arrival at the top of a page (no hash, no scrolling yet) must not overwrite the saved position
    if (userMoved || location.hash) {
      try { history.replaceState(null, "", `#${id}`); } catch { /* file:// in some browsers */ }
      S.setLast(chId, id);
    }
    document.dispatchEvent(new CustomEvent("sas:sectionchange", { detail: { id } }));
  }
  function startSpy() {
    if (!sections.length || !("IntersectionObserver" in window)) return;
    const visible = new Set();
    const pick = () => { const s = sections.find((x) => visible.has(x.id)); if (s) setCurrent(s.id); };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) visible.add(e.target.id); else visible.delete(e.target.id); });
      pick();
    }, { rootMargin: "-30% 0px -65% 0px", threshold: 0 });
    sections.forEach((s) => io.observe(s));
    const onScroll = () => {
      userMoved = true;
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) setCurrent(sections[sections.length - 1].id);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("hashchange", () => { userMoved = true; });
  }

  // ---------------------------------------------------------------- drawer (narrow screens)
  function isOpen() { return document.body.classList.contains("drawer-open"); }
  function sync() { rail.inert = mq.matches && !isOpen(); if (!mq.matches && isOpen()) closeDrawer(false); }
  function openDrawer() {
    document.body.classList.add("drawer-open");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
    if (scrim) scrim.hidden = false;
    rail.inert = false;
    const target = rail.querySelector('[aria-current]') || rail.querySelector(".nav-link");
    if (target) target.focus({ preventScroll: true });
  }
  function closeDrawer(restoreFocus = true) {
    document.body.classList.remove("drawer-open");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
    if (scrim) scrim.hidden = true;
    rail.inert = mq.matches;
    if (restoreFocus && toggle) toggle.focus({ preventScroll: true });
  }
  function startDrawer() {
    if (toggle) toggle.addEventListener("click", () => (isOpen() ? closeDrawer() : openDrawer()));
    if (scrim) scrim.addEventListener("click", () => closeDrawer());
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) closeDrawer(); });
    rail.addEventListener("click", (e) => { if (e.target.closest("a.nav-link") && mq.matches) closeDrawer(false); });
    if (mq.addEventListener) mq.addEventListener("change", sync); else mq.addListener(sync);
    sync();
  }

  function init() {
    rail = document.getElementById("rail");
    if (!rail) return;
    listKind = document.body.dataset.listPage || null;
    toggle = document.getElementById("drawer-toggle");
    scrim = document.getElementById("drawer-scrim");
    mq = window.matchMedia("(max-width: 52rem)");
    sections = chId ? [...document.querySelectorAll("#content section.chapter[data-section]")] : [];
    build();
    refreshProgress();
    document.addEventListener("sas:progress", refreshProgress);
    startDrawer();
    startSpy();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.SAS_NAV = { setCurrent, current: () => current, openDrawer, closeDrawer };
})();
