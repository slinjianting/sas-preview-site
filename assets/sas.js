// SAS shell: course store (v2 with v1 migration), theme/language controls, resume target.
(() => {
  "use strict";

  const KEY = "sas-learning:v2";
  const KEY_V1 = "sas-learning:v1";
  const root = document.documentElement;
  const COURSE = window.SAS_COURSE;
  const stationIds = Object.keys(COURSE.stations);
  const practiceIds = COURSE.chapters.map((c) => "practice-" + c.id);
  const validIds = new Set([...stationIds, ...practiceIds]);
  const chapterIds = COURSE.chapters.map((c) => c.id);

  const parse = (s, fb) => { try { const v = JSON.parse(s); return v === null ? fb : v; } catch { return fb; } };
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);

  function emptyCourse() {
    return { completed: [], answers: {}, lessonProgress: {}, last: null };
  }
  function emptyData() {
    return { version: 3, theme: "system", languageMode: "bilingual", course: emptyCourse(), migratedFromV1: false };
  }
  function normalizeCourse(v) {
    const base = emptyCourse();
    if (!isObj(v)) return base;
    const last = isObj(v.last) && chapterIds.includes(v.last.page) && typeof v.last.section === "string" ? { page: v.last.page, section: v.last.section, at: Number(v.last.at) || 0 } : null;
    return {
      completed: Array.isArray(v.completed) ? [...new Set(v.completed.filter((id) => validIds.has(id)))] : [],
      answers: isObj(v.answers) ? v.answers : {},
      lessonProgress: isObj(v.lessonProgress) ? v.lessonProgress : {},
      last
    };
  }

  // v1 stored everything under weeks.week1 (one page). Map it to the chapter model; v1 itself is left untouched.
  function migrateV1(raw) {
    const old = parse(raw, null);
    if (!isObj(old)) return null;
    const w = isObj(old.weeks) ? old.weeks.week1 : null;
    const out = { theme: old.theme, languageMode: old.languageMode, course: emptyCourse() };
    if (isObj(w)) {
      const done = Array.isArray(w.completed) ? w.completed : [];
      const completed = [];
      done.forEach((id) => {
        if (stationIds.includes(id)) completed.push(id);
        else if (id === "practice") practiceIds.forEach((p) => completed.push(p));
      });
      out.course.completed = completed;
      out.course.answers = isObj(w.answers) ? w.answers : {};
      out.course.lessonProgress = isObj(w.lessonProgress) ? w.lessonProgress : {};
      const cs = w.currentSection;
      if (typeof cs === "string" && COURSE.stations[cs]) out.course.last = { page: COURSE.stations[cs].chapter, section: cs, at: 0 };
      else if (cs === "practice") out.course.last = { page: "ch4", section: "practice", at: 0 };
    }
    return out;
  }

  function load() {
    let raw = null, rawV1 = null;
    try { raw = localStorage.getItem(KEY); rawV1 = localStorage.getItem(KEY_V1); } catch { /* storage may be disabled for local files */ }
    let data = parse(raw, null);
    if (!isObj(data)) {
      data = emptyData();
      const m = rawV1 ? migrateV1(rawV1) : null;
      if (m) {
        data.theme = m.theme; data.languageMode = m.languageMode; data.course = m.course; data.migratedFromV1 = true;
      }
    }
    data.version = 3;
    data.theme = ["system", "light", "dark"].includes(data.theme) ? data.theme : "system";
    data.languageMode = ["english", "bilingual", "chinese"].includes(data.languageMode) ? data.languageMode : "bilingual";
    data.course = normalizeCourse(data.course);
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* ignore */ }
    return data;
  }

  let data = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* in-memory only */ } }

  const getCourse = () => data.course;
  function updateCourse(patch) {
    data.course = normalizeCourse({ ...data.course, ...patch });
    save();
    document.dispatchEvent(new CustomEvent("sas:progress"));
    return data.course;
  }
  function setLast(page, section) {
    if (!chapterIds.includes(page) || !section) return;
    const cur = data.course.last;
    if (cur && cur.page === page && cur.section === section) return;
    data.course.last = { page, section, at: Date.now() };
    save();
  }
  function chapterKeys(chId) {
    const c = COURSE.chapters.find((x) => x.id === chId);
    return c ? [...c.stations, "practice-" + chId] : [];
  }
  function chapterProgress(chId) {
    const keys = chapterKeys(chId);
    return { completed: keys.filter((k) => data.course.completed.includes(k)).length, total: keys.length };
  }
  function courseProgress() {
    const total = stationIds.length + practiceIds.length;
    return { completed: [...stationIds, ...practiceIds].filter((k) => data.course.completed.includes(k)).length, total };
  }
  function resetChapter(chId, questionIds = []) {
    const keys = new Set(chapterKeys(chId));
    const answers = { ...data.course.answers };
    questionIds.forEach((q) => { delete answers[q]; });
    const lp = { ...data.course.lessonProgress };
    Object.entries(COURSE.lessonIndex).forEach(([id, l]) => { if (l.chapter === chId) delete lp[id]; });
    const last = data.course.last && data.course.last.page === chId ? null : data.course.last;
    return updateCourse({ completed: data.course.completed.filter((k) => !keys.has(k)), answers, lessonProgress: lp, last });
  }
  function firstIncomplete() {
    for (const c of COURSE.chapters) {
      for (const k of chapterKeys(c.id)) {
        if (!data.course.completed.includes(k)) return { page: c.id, section: k.startsWith("practice") ? "practice" : k };
      }
    }
    return { page: "ch4", section: "practice" };
  }
  // where "继续上次学习" goes: the last section actually read, else the first unfinished station
  function resumeTarget() {
    const last = data.course.last;
    if (last) return { page: last.page, section: last.section, fromLast: true, href: `./${last.page}.html#${last.section}` };
    const t = firstIncomplete();
    return { ...t, fromLast: false, href: `./${t.page}.html#${t.section}` };
  }

  function effectiveTheme(theme) {
    if (theme === "light" || theme === "dark") return theme;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  function applyTheme(theme) {
    const t = ["system", "light", "dark"].includes(theme) ? theme : "system";
    data.theme = t;
    root.dataset.theme = t;
    root.dataset.effectiveTheme = effectiveTheme(t);
    root.style.colorScheme = root.dataset.effectiveTheme;
    save();
  }
  function setTheme(theme) {
    applyTheme(theme);
    document.dispatchEvent(new CustomEvent("sas:themechange", { detail: { theme: data.theme, effectiveTheme: effectiveTheme(data.theme) } }));
  }
  function setLanguageMode(mode) {
    const m = ["english", "bilingual", "chinese"].includes(mode) ? mode : "bilingual";
    data.languageMode = m;
    save();
    root.dataset.languageMode = m;
    document.dispatchEvent(new CustomEvent("sas:languagechange", { detail: { mode: m } }));
  }

  function renderThemeControl() {
    document.querySelectorAll("[data-theme-control]").forEach((host) => {
      if (host.querySelector("select")) return;
      const label = document.createElement("label");
      label.className = "theme-control";
      const text = document.createElement("span");
      text.className = "sr-only";
      text.textContent = "主题";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "选择主题");
      select.innerHTML = '<option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>';
      select.value = data.theme;
      select.addEventListener("change", () => setTheme(select.value));
      label.append(text, select);
      host.append(label);
    });
  }
  function renderLanguageControl() {
    document.querySelectorAll(".top-actions").forEach((host) => {
      if (host.querySelector("[data-language-control]")) return;
      const label = document.createElement("label");
      label.className = "language-control theme-control";
      label.dataset.languageControl = "";
      const text = document.createElement("span");
      text.className = "sr-only";
      text.textContent = "语言模式";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "语言模式");
      select.innerHTML = '<option value="bilingual">中英对照</option><option value="chinese">只看中文</option><option value="english">只看英文原文</option>';
      select.value = data.languageMode;
      select.addEventListener("change", () => setLanguageMode(select.value));
      label.append(text, select);
      host.append(label);
    });
  }

  applyTheme(data.theme);
  root.dataset.languageMode = data.languageMode;

  window.SAS_STORE = {
    KEY, KEY_V1,
    getData: () => data, save,
    getCourse, updateCourse, setLast, resetChapter,
    chapterKeys, chapterProgress, courseProgress, resumeTarget,
    setTheme, setLanguageMode,
    getTheme: () => data.theme, getLanguageMode: () => data.languageMode,
    effectiveTheme: () => effectiveTheme(data.theme),
    migratedFromV1: () => data.migratedFromV1,
    _migrateV1ForTest: migrateV1
  };

  document.addEventListener("DOMContentLoaded", () => {
    renderThemeControl();
    renderLanguageControl();
  });

  if (window.matchMedia) {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const notify = () => {
      root.dataset.effectiveTheme = effectiveTheme(data.theme);
      root.style.colorScheme = root.dataset.effectiveTheme;
      if (data.theme === "system") document.dispatchEvent(new CustomEvent("sas:themechange", { detail: { theme: "system", effectiveTheme: effectiveTheme("system") } }));
    };
    if (media.addEventListener) media.addEventListener("change", notify); else if (media.addListener) media.addListener(notify);
  }
})();
