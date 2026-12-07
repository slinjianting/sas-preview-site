// AI Q&A panel: OpenAI-compatible chat completions, settings in localStorage only,
// question directory grouped by chapter / card, export to JSON / Markdown.
(() => {
  "use strict";
  const SKEY = "sas-ai:settings:v1";
  const HKEY = "sas-ai:history:v1";
  const OPEN_KEY = "sas-ai:open";
  const C = window.SAS_COURSE;
  const CARDS = window.SAS_CARDS || [];
  const BY_ID = Object.fromEntries(CARDS.map((c) => [c.id, c]));
  const NOTES = window.SAS_NOTES || {};
  const chId = window.SAS_CHAPTER_ID || null;
  const MAX_NOTES = 12000;
  const TIMEOUT_MS = 120000;

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const parse = (s, fb) => { try { const v = JSON.parse(s); return v == null ? fb : v; } catch { return fb; } };
  const ls = {
    get(k, fb) { try { return parse(localStorage.getItem(k), fb); } catch { return fb; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  };

  // ---------------------------------------------------------------- settings / history
  const defaults = { baseUrl: "https://api.deepseek.com", apiKey: "", model: "deepseek-flash", stream: true };
  const stored = ls.get(SKEY, null);
  let settings = Object.assign({}, defaults, (stored && typeof stored === "object") ? stored : {});
  let history = ls.get(HKEY, []);
  if (!Array.isArray(history)) history = [];
  const saveHistory = () => ls.set(HKEY, history);
  const configured = () => !!(settings.baseUrl && settings.apiKey && settings.model);
  const onlyKeyMissing = () => !!(settings.baseUrl && settings.model && !settings.apiKey);
  const configHint = () => onlyKeyMissing() ? "只需在设置里填一次 DeepSeek API Key" : "还没有设置服务，先到「设置」填写。";

  function endpoint(base) {
    let u = String(base || "").trim().replace(/\/+$/, "");
    if (!/\/chat\/completions$/.test(u)) u += "/chat/completions";
    return u;
  }
  function checkUrl(base) {
    let u;
    try { u = new URL(endpoint(base)); } catch { return "Base URL 格式不对，应类似 https://api.example.com/v1"; }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol === "https:") return null;
    if (u.protocol === "http:" && local) return null;
    if (u.protocol === "http:") return "出于安全限制，只允许 https 地址（本机 localhost / 127.0.0.1 除外）。请把 Base URL 改成 https 开头。";
    return "Base URL 必须以 https:// 开头。";
  }

  // ---------------------------------------------------------------- context
  let pinned = null;            // card id chosen explicitly
  let viewingCard = null;       // card whose thread is shown (from directory)
  function cardInView() {
    const cards = [...document.querySelectorAll("article.card[id]")];
    if (!cards.length) return null;
    const line = window.innerHeight * 0.35;
    let best = null;
    for (const el of cards) {
      const r = el.getBoundingClientRect();
      if (r.top <= line) best = el; else break;
    }
    return (best || cards[0]).id;
  }
  const contextCard = () => viewingCard || pinned || cardInView();
  const chapterOf = (card) => card ? card.chapter : null;
  const chapterTitle = (id) => { const c = C.chapters.find((x) => x.id === id); return c ? `第 ${c.number} 章 · ${c.shortZh}` : "整门课"; };

  function cardText(c) {
    const lines = [`${c.label}（${c.titleEn} / ${c.titleZh}），讲义 §${c.section}，${c.page}`,
      "讲义原文：", c.en, "中文学习层：", c.zh, "精讲（自编）：", c.jj];
    if (c.remark) lines.push("讲义注记：", c.remark);
    (c.examples || []).forEach((e) => lines.push(`Example ${e.num}（${e.page}）原文：`, e.en, `例题分析（自编）：`, e.an));
    if (c.q && c.q.length) lines.push("五问：", c.q.map((x, i) => `${i + 1}. ${x[0]} —— ${x[1]}`).join("\n"));
    return lines.join("\n").replace(/<[^>]+>/g, "");
  }
  function systemPrompt(c) {
    const head = [
      "你是一个学习网站里的数学助教。网站是 SAS（Sequences and Series，数列与级数）课程的离线预习站，内容依据 Yi Zhang 的讲义 J1SASZhang202425（四章：基础、数列、级数、幂级数），讲次参考 Haoren Xiong 的课件。",
      "网站把讲义里的每个定义、定理、推论、引理做成一张卡片，编号与讲义一致（如 Def 13、Thm 14）。每张卡的结构是：讲义原文、中文学习层、精讲、例题原文、例题分析（自编）、五问。",
      "回答要求：用中文；数学公式用标准 LaTeX，行内写 $...$，独立公式写 $$...$$；可以用简单的 Markdown（标题、列表、加粗）。",
      "数学符号：所有数学符号和表达式都要严格放进 $...$ 或 $$...$$，不能出现未闭合的定界符。不要在公式外直接写裸的 LaTeX 命令，也不要把 Unicode 符号和 LaTeX 混用（例如不要一边写 ε、一边写 \\varepsilon）。记号必须与当前卡片和讲义一致（如 \\mathbb{N} 从 1 开始、用 \\varepsilon、a_n、\\lim_{n\\to\\infty}）；下标、上标、绝对值、不等号方向、量词顺序（如先写 $\\forall\\varepsilon>0$，再写 $\\exists N$）都要写对。输出前先自查一遍符号。",
      "以讲义为准：引用定义、定理时用讲义编号；讲义里没有的内容要说明是你自己的补充；不确定就直说，不要编造讲义编号、页码或原文。",
      "学生在预习，解释时先说直觉，再给严谨表述；若学生问证明，给出关键步骤，不必长篇。"
    ].join("\n");
    if (!c) return head + "\n\n（学生当前没有选中具体卡片。）";
    let notes = NOTES[c.section] || "";
    if (notes.length > MAX_NOTES) notes = notes.slice(0, MAX_NOTES) + "\n……（已截断）";
    return head + "\n\n【学生正在看的卡片】\n" + cardText(c) +
      (notes ? `\n\n【讲义 §${c.section} 原文（由 PDF 自动提取，公式排版可能错乱，仅供参考）】\n` + notes : "");
  }

  // ---------------------------------------------------------------- markdown (small, escape-first)
  function md(src) {
    const store = [];
    const keep = (html) => `\u0000${store.push(html) - 1}\u0000`;
    let s = String(src || "").replace(/\r\n?/g, "\n");
    s = s.replace(/```[^\n]*\n([\s\S]*?)(```|$)/g, (m, code) => keep(`<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`));
    s = s.replace(/`([^`\n]+)`/g, (m, code) => keep(`<code>${esc(code)}</code>`));
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (m) => keep(esc(m)));
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (m) => keep(esc(m)));
    s = s.replace(/\\\(([\s\S]+?)\\\)/g, (m) => keep(esc(m)));
    s = s.replace(/\$(?!\s)([^$\n]+?)\$/g, (m) => keep(esc(m)));
    s = esc(s);
    const inline = (t) => t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    const out = [];
    let list = null, para = [];
    const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join("<br>"))}</p>`); para = []; } };
    const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`); list = null; } };
    for (const line of s.split("\n")) {
      let m;
      if (!line.trim()) { flushPara(); flushList(); continue; }
      if ((m = line.match(/^\s*(#{1,6})\s+(.*)$/))) { flushPara(); flushList(); const lv = Math.min(5, m[1].length + 2); out.push(`<h${lv}>${inline(m[2])}</h${lv}>`); continue; }
      if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) { flushPara(); if (!list || list.tag !== "ul") { flushList(); list = { tag: "ul", items: [] }; } list.items.push(m[1]); continue; }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) { flushPara(); if (!list || list.tag !== "ol") { flushList(); list = { tag: "ol", items: [] }; } list.items.push(m[1]); continue; }
      if ((m = line.match(/^\s*&gt;\s?(.*)$/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
      if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1] += " " + line.trim(); continue; }
      flushList(); para.push(line);
    }
    flushPara(); flushList();
    return out.join("").replace(/\u0000(\d+)\u0000/g, (m, i) => store[+i]);
  }
  function splitIncompleteMath(src) {
    const s = String(src || "");
    let i = 0;
    const n = s.length;
    while (i < n) {
      if (s.startsWith("$$", i)) {
        const j = s.indexOf("$$", i + 2);
        if (j < 0) return { body: s.slice(0, i), tail: s.slice(i) };
        i = j + 2; continue;
      }
      if (s.startsWith("\\[", i)) {
        const j = s.indexOf("\\]", i + 2);
        if (j < 0) return { body: s.slice(0, i), tail: s.slice(i) };
        i = j + 2; continue;
      }
      if (s.startsWith("\\(", i)) {
        const j = s.indexOf("\\)", i + 2);
        if (j < 0) return { body: s.slice(0, i), tail: s.slice(i) };
        i = j + 2; continue;
      }
      if (s[i] === "$") {
        const j = s.indexOf("$", i + 1);
        if (j < 0) return { body: s.slice(0, i), tail: s.slice(i) };
        i = j + 1; continue;
      }
      i += 1;
    }
    return { body: s, tail: "" };
  }
  function renderAnswer(el, text, final) {
    const { body, tail } = splitIncompleteMath(text);
    el.innerHTML = md(body) + (tail ? `<code class="math-pending">${esc(tail)}</code>` : "");
    if (window.SAS_MATH && (final || body)) window.SAS_MATH.renderAI(el);
  }
  function scrollPanelTo(el, align) {
    const scroller = views.ask;
    if (!el || !scroller) return;
    const s = scroller.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pad = 8;
    scroller.scrollTop += align === "start" ? (r.top - s.top - pad) : (r.bottom - s.bottom + pad);
  }

  // ---------------------------------------------------------------- errors
  class AIError extends Error { constructor(msg, kind) { super(msg); this.kind = kind; } }
  function httpError(status, body) {
    let detail = "";
    const j = parse(body, null);
    if (j && j.error) detail = typeof j.error === "string" ? j.error : (j.error.message || "");
    else if (body) detail = String(body).slice(0, 200);
    const tail = detail ? `\n服务端说明：${detail}` : "";
    if (status === 401 || status === 403) return new AIError(`API Key 无效或没有权限（HTTP ${status}）。请检查 Key 是否填对、是否过期，以及这个 Key 能否使用所填的模型。${tail}`, "auth");
    if (status === 404) return new AIError(`接口地址或模型不存在（HTTP 404）。请检查 Base URL（通常以 /v1 结尾）和模型名。${tail}`, "notfound");
    if (status === 429) return new AIError(`请求太频繁，或账户额度已用完（HTTP 429）。请稍后再试或检查额度。${tail}`, "rate");
    if (status === 400 || status === 422) return new AIError(`请求被服务拒绝（HTTP ${status}），常见原因是模型名写错或参数不被支持。${tail}`, "bad");
    if (status >= 500) return new AIError(`服务端出错（HTTP ${status}），请稍后再试。${tail}`, "server");
    return new AIError(`请求失败（HTTP ${status}）。${tail}`, "http");
  }
  let lastCsp = null;
  document.addEventListener("securitypolicyviolation", (e) => { if (e.violatedDirective && e.violatedDirective.startsWith("connect-src")) lastCsp = e.blockedURI; });

  // ---------------------------------------------------------------- request
  async function chat(messages, onDelta, signal) {
    const bad = checkUrl(settings.baseUrl);
    if (bad) throw new AIError(bad, "url");
    const url = endpoint(settings.baseUrl);
    const body = { model: settings.model, messages, stream: !!settings.stream };
    let res;
    lastCsp = null;
    try {
      res = await fetch(url, {
        method: "POST", signal, mode: "cors", credentials: "omit", referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${settings.apiKey}` },
        body: JSON.stringify(body)
      });
    } catch (err) {
      if (err && err.name === "AbortError") throw err;
      await new Promise((r) => setTimeout(r, 0));
      if (lastCsp) throw new AIError("请求被本页面的安全策略拦截：只允许 https 地址或本机 localhost。请检查 Base URL。", "csp");
      if (navigator.onLine === false) throw new AIError("网络已断开，请连上网络后再试。", "offline");
      throw new AIError("请求没能完成：可能是网络不通、Base URL 写错，或者该服务不允许从浏览器网页直接调用（CORS 跨域限制）。\n可以先在设置里点「测试连接」；若确认地址和网络都没问题，就需要换一个支持浏览器直接调用的服务，或在本机架一个转发代理。", "network");
    }
    if (!res.ok) throw httpError(res.status, await res.text().catch(() => ""));
    const ctype = res.headers.get("content-type") || "";
    let full = "";
    if (ctype.includes("text/event-stream") && res.body && res.body.getReader) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "", done = false;
      while (!done) {
        const r = await reader.read();
        if (r.done) break;
        buf += dec.decode(r.value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") { done = true; break; }
          const j = parse(data, null);
          if (!j) continue;
          if (j.error) throw new AIError(`服务端返回错误：${j.error.message || JSON.stringify(j.error)}`, "stream");
          const d = j.choices && j.choices[0] && (j.choices[0].delta || j.choices[0].message);
          const piece = d && typeof d.content === "string" ? d.content : "";
          if (piece) { full += piece; onDelta(full); }
        }
      }
      if (done) try { reader.cancel(); } catch { /* ignore */ }
    } else {
      const text = await res.text();
      const j = parse(text, null);
      if (!j) throw new AIError("返回内容不是 OpenAI 兼容的 JSON 格式，请检查 Base URL 是否指向 /v1 接口。", "format");
      if (j.error) throw new AIError(`服务端返回错误：${j.error.message || JSON.stringify(j.error)}`, "api");
      const m = j.choices && j.choices[0] && (j.choices[0].message || j.choices[0].delta);
      full = m && typeof m.content === "string" ? m.content : "";
      if (!full) throw new AIError("服务端返回了空回答，或格式不是 OpenAI 兼容格式。", "format");
      onDelta(full);
    }
    if (!full) throw new AIError("服务端没有返回任何内容。", "empty");
    return full;
  }

  // ---------------------------------------------------------------- DOM
  let panel, views = {}, tabs, ctxBox, thread, input, sendBtn, stopBtn, fab, toggleBtns = [];
  let controller = null, busy = false;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function build() {
    const shell = document.querySelector(".shell");
    if (!shell) return false;
    panel = document.createElement("aside");
    panel.className = "ai-panel";
    panel.id = "ai-panel";
    panel.setAttribute("aria-label", "AI 助教");
    panel.innerHTML = `
      <div class="ai-top"><h2>AI 助教</h2><button class="btn btn-small" type="button" data-ai-close aria-label="关闭 AI 面板">关闭</button></div>
      <div class="ai-tabs" role="tablist">
        <button type="button" role="tab" id="ai-tab-ask" aria-controls="ai-view-ask" aria-selected="true">提问</button>
        <button type="button" role="tab" id="ai-tab-dir" aria-controls="ai-view-dir" aria-selected="false">提问目录</button>
        <button type="button" role="tab" id="ai-tab-set" aria-controls="ai-view-set" aria-selected="false">设置</button>
      </div>
      <div class="ai-view" id="ai-view-ask" role="tabpanel" aria-labelledby="ai-tab-ask">
        <div class="ai-ctx" id="ai-ctx"></div>
        <div id="ai-thread" aria-live="polite"></div>
      </div>
      <div class="ai-view" id="ai-view-dir" role="tabpanel" aria-labelledby="ai-tab-dir" hidden></div>
      <div class="ai-view" id="ai-view-set" role="tabpanel" aria-labelledby="ai-tab-set" hidden>
        <form id="ai-form" novalidate>
          <p class="key-note">API Key 只保存在这个浏览器的 localStorage 里，不会上传到别处；不要把它分享给别人，也不要在公共电脑上保存。</p>
          <div class="form-row"><label for="ai-base">Base URL</label><input id="ai-base" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://api.deepseek.com"><small>已预填 DeepSeek：https://api.deepseek.com（不必加 /v1）。也可以改成其他 OpenAI 兼容地址；会自动补上 /chat/completions。</small></div>
          <div class="form-row"><label for="ai-key">API Key</label><input id="ai-key" type="password" autocomplete="off" spellcheck="false" placeholder="在此填写 DeepSeek API Key"></div>
          <div class="form-row"><label for="ai-model">模型名</label><input id="ai-model" type="text" autocomplete="off" spellcheck="false" placeholder="deepseek-flash"></div>
          <label class="check"><input id="ai-stream" type="checkbox"> 流式输出（边生成边显示；若服务不支持会自动按普通方式显示）</label>
          <label class="check"><input id="ai-show" type="checkbox"> 显示 Key</label>
          <div class="dir-tools"><button class="btn btn-primary" type="submit">保存</button><button class="btn" type="button" id="ai-test">测试连接</button><button class="btn btn-quiet" type="button" id="ai-clear-set">清除设置</button></div>
          <p class="help" id="ai-set-msg" role="status"></p>
        </form>
        <p class="help">每次提问会把：一段说明本站的系统提示、你当前所看卡片的全部内容（原文、中文、精讲、例题、五问），以及该卡所在讲义小节的原文（从 PDF 提取）一起发给你填写的服务。</p>
        <p class="help">安全说明：本站的内容安全策略（CSP）原本禁止一切联网；为了让你能自填服务地址，现在只放开了 connect-src：允许 https 地址，以及本机 http://localhost、http://127.0.0.1（方便本地模型）。页面不会向任何其他地方发送数据，也不加载外部脚本。</p>
      </div>
      <div class="ai-ask" id="ai-ask">
        <label class="sr-only" for="ai-input">输入问题</label>
        <textarea id="ai-input" placeholder="针对当前卡片提问。Ctrl/⌘ + Enter 发送"></textarea>
        <div class="row"><small id="ai-status"></small><span><button class="btn btn-small" type="button" id="ai-stop" hidden>停止</button> <button class="btn btn-primary btn-small" type="button" id="ai-send">发送</button></span></div>
      </div>`;
    shell.append(panel);
    fab = document.createElement("button");
    fab.type = "button"; fab.className = "btn ai-fab"; fab.textContent = "AI 助教"; fab.setAttribute("aria-controls", "ai-panel"); fab.setAttribute("aria-expanded", "false");
    document.body.append(fab);
    views = { ask: panel.querySelector("#ai-view-ask"), dir: panel.querySelector("#ai-view-dir"), set: panel.querySelector("#ai-view-set") };
    tabs = [...panel.querySelectorAll('[role="tab"]')];
    ctxBox = panel.querySelector("#ai-ctx");
    thread = panel.querySelector("#ai-thread");
    input = panel.querySelector("#ai-input");
    sendBtn = panel.querySelector("#ai-send");
    stopBtn = panel.querySelector("#ai-stop");
    toggleBtns = [fab, ...document.querySelectorAll("[data-ai-toggle]")];
    toggleBtns.forEach((b) => b.addEventListener("click", () => (isOpen() ? close() : open())));
    panel.querySelector("[data-ai-close]").addEventListener("click", () => close());
    tabs.forEach((t) => t.addEventListener("click", () => showTab(t.id.replace("ai-tab-", ""))));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen() && !e.defaultPrevented) close();
    });
    sendBtn.addEventListener("click", send);
    stopBtn.addEventListener("click", () => controller && controller.abort());
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });
    initForm();
    return true;
  }

  const isOpen = () => document.body.classList.contains("ai-open");
  function open(tab, opts) {
    document.body.classList.add("ai-open");
    toggleBtns.forEach((b) => b.setAttribute("aria-expanded", "true"));
    try { sessionStorage.setItem(OPEN_KEY, "1"); } catch { /* ignore */ }
    showTab(tab || (configured() ? "ask" : "set"), opts);
  }
  function close() {
    document.body.classList.remove("ai-open");
    toggleBtns.forEach((b) => b.setAttribute("aria-expanded", "false"));
    try { sessionStorage.removeItem(OPEN_KEY); } catch { /* ignore */ }
  }
  function showTab(name, opts) {
    const keepPin = !!(opts && opts.keepPin);
    if (name === "ask" && !keepPin) { pinned = null; viewingCard = null; }
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.id === "ai-tab-" + name)));
    Object.entries(views).forEach(([k, v]) => { v.hidden = k !== name; });
    panel.querySelector("#ai-ask").hidden = name !== "ask";
    if (name === "ask") refreshAsk();
    if (name === "dir") renderDir();
  }

  // ---------------------------------------------------------------- ask view
  function refreshAsk() {
    const id = contextCard();
    const c = BY_ID[id];
    let mode = viewingCard ? "（从提问目录打开）" : pinned ? "（已固定）" : "（跟随阅读位置）";
    if (!c) {
      ctxBox.innerHTML = `当前上下文：<strong>整门课</strong>（这个页面没有卡片，只发送系统提示）`;
    } else {
      ctxBox.innerHTML = `当前卡片：<strong>${esc(c.label)}　${esc(c.titleZh)}</strong> ${mode}<br>${esc(chapterTitle(c.chapter))}，讲义 §${esc(c.section)}，${esc(c.page)}` +
        ((pinned || viewingCard) ? `<br><button class="btn btn-small" type="button" id="ai-unpin">改为跟随阅读位置</button>` : "");
      const un = ctxBox.querySelector("#ai-unpin");
      if (un) un.addEventListener("click", () => { pinned = null; viewingCard = null; refreshAsk(); });
    }
    if (window.SAS_MATH) window.SAS_MATH.render(ctxBox);
    const key = c ? c.id : "_course";
    if (!busy && shownCard !== key) renderThread(key);
    if (!configured()) panel.querySelector("#ai-status").textContent = configHint();
    else if (!busy) panel.querySelector("#ai-status").textContent = `模型：${settings.model}`;
  }
  function msgHTML(item) {
    return `<div class="msg" data-item="${esc(item.id)}"><div class="msg-q">${esc(item.q)}</div><div class="msg-a"></div><div class="msg-meta">${esc(new Date(item.at).toLocaleString("zh-CN", { hour12: false }))}　${esc(item.model || "")}${item.partial ? "　回答不完整（已停止）" : ""}</div></div>`;
  }
  let shownCard = null;
  function renderThread(cardId, focusId) {
    shownCard = cardId;
    const items = history.filter((h) => (h.cardId || "_course") === cardId);
    thread.innerHTML = items.length ? items.map(msgHTML).join("") : `<p class="help">这张卡还没有提问记录。可以问：这个条件为什么需要？能举个反例吗？证明的关键一步是什么？</p>`;
    items.forEach((it) => { const el = thread.querySelector(`[data-item="${CSS.escape(it.id)}"] .msg-a`); if (el) renderAnswer(el, it.a, true); });
    const target = focusId ? thread.querySelector(`[data-item="${CSS.escape(focusId)}"]`) : thread.lastElementChild;
    if (target) scrollPanelTo(target, focusId ? "start" : "end");
  }

  async function send() {
    if (busy) return;
    const q = input.value.trim();
    const status = panel.querySelector("#ai-status");
    if (!q) { input.focus(); return; }
    if (!configured()) { status.textContent = onlyKeyMissing() ? "只需在设置里填一次 DeepSeek API Key" : "请先在「设置」里填写 Base URL、API Key 和模型名。"; showTab("set"); return; }
    const id = contextCard();
    const c = BY_ID[id] || null;
    const cardKey = c ? c.id : "_course";
    if (!thread.querySelector(".msg")) thread.innerHTML = "";
    const item = { id: uid(), at: Date.now(), chapter: c ? c.chapter : null, cardId: c ? c.id : null, cardLabel: c ? c.label : "整门课", cardTitle: c ? c.titleZh : "", q, a: "", model: settings.model };
    thread.insertAdjacentHTML("beforeend", msgHTML(item));
    const box = thread.lastElementChild;
    const ans = box.querySelector(".msg-a");
    ans.innerHTML = `<p class="help">正在请求……</p>`;
    scrollPanelTo(box, "end");
    const prior = history.filter((h) => (h.cardId || "_course") === cardKey && !h.partial).slice(-2);
    const messages = [{ role: "system", content: systemPrompt(c) }];
    prior.forEach((h) => { messages.push({ role: "user", content: h.q }); messages.push({ role: "assistant", content: h.a }); });
    messages.push({ role: "user", content: q });
    busy = true; sendBtn.disabled = true; stopBtn.hidden = false; input.value = "";
    status.textContent = "生成中……";
    controller = new AbortController();
    const timer = setTimeout(() => controller.abort("timeout"), TIMEOUT_MS);
    let last = 0, text = "";
    try {
      text = await chat(messages, (full) => {
        text = full;
        const now = Date.now();
        if (now - last > 120) { last = now; renderAnswer(ans, full, false); }
      }, controller.signal);
      item.a = text;
      renderAnswer(ans, text, true);
      history.push(item); saveHistory();
      status.textContent = `已保存到提问目录。模型：${settings.model}`;
    } catch (err) {
      if (err && err.name === "AbortError") {
        const timeout = controller.signal.reason === "timeout";
        if (text) {
          item.a = text; item.partial = true;
          renderAnswer(ans, text, true);
          history.push(item); saveHistory();
          box.querySelector(".msg-meta").textContent += "　回答不完整（" + (timeout ? "超时" : "已停止") + "）";
        } else {
          ans.innerHTML = `<div class="msg-err">${timeout ? "等待超时（超过 2 分钟没有完成），请稍后重试。" : "已停止。"}</div>`;
        }
        status.textContent = timeout ? "超时" : "已停止";
      } else {
        const msg = err instanceof AIError ? err.message : `出现意外错误：${err && err.message ? err.message : err}`;
        ans.innerHTML = `<div class="msg-err" role="alert">${esc(msg).replace(/\n/g, "<br>")}</div>`;
        status.textContent = "请求失败，问题没有保存。";
        input.value = q;
      }
    } finally {
      clearTimeout(timer);
      busy = false; sendBtn.disabled = false; stopBtn.hidden = true; controller = null;
    }
  }

  // ---------------------------------------------------------------- directory
  function groups() {
    const order = (h) => {
      const c = BY_ID[h.cardId];
      return c ? c.order : 1e6;
    };
    const byCh = new Map();
    [...history].sort((a, b) => order(a) - order(b) || a.at - b.at).forEach((h) => {
      const ch = h.chapter || "_course";
      if (!byCh.has(ch)) byCh.set(ch, new Map());
      const m = byCh.get(ch);
      const k = h.cardId || "_course";
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(h);
    });
    const chOrder = [...C.chapters.map((c) => c.id), "_course"];
    return [...byCh.entries()].sort((a, b) => chOrder.indexOf(a[0]) - chOrder.indexOf(b[0]));
  }
  function renderDir() {
    const v = views.dir;
    if (!history.length) {
      v.innerHTML = `<p class="help">还没有提问记录。提问成功后会自动保存在这里（只存在这个浏览器里），按章节和卡片归类。</p>`;
      return;
    }
    const parts = [`<div class="dir-tools"><button class="btn btn-small" type="button" data-export="md">导出 Markdown</button><button class="btn btn-small" type="button" data-export="json">导出 JSON</button><button class="btn btn-quiet btn-small" type="button" data-clear-all>全部删除</button></div>`,
      `<p class="help">共 ${history.length} 个问题。点问题可回看；点「删除」只删这一条。</p>`];
    for (const [ch, cards] of groups()) {
      parts.push(`<div class="dir-ch"><h3>${esc(ch === "_course" ? "整门课（未选卡片）" : chapterTitle(ch))}</h3>`);
      for (const [cid, items] of cards) {
        const c = BY_ID[cid];
        parts.push(`<div class="dir-card"><div class="dir-card-h">${esc(c ? c.label + "　" + c.titleZh : "未关联卡片")}</div><ul>`);
        items.forEach((h) => parts.push(`<li><button class="open" type="button" data-open="${esc(h.id)}" title="${esc(h.q)}">${esc(h.q)}</button><button class="btn btn-quiet btn-small" type="button" data-del="${esc(h.id)}" aria-label="删除这个问题：${esc(h.q.slice(0, 30))}">删除</button></li>`));
        parts.push("</ul></div>");
      }
      parts.push("</div>");
    }
    v.innerHTML = parts.join("");
    if (window.SAS_MATH) window.SAS_MATH.render(v);
    v.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => openItem(b.dataset.open)));
    v.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
      const h = history.find((x) => x.id === b.dataset.del);
      if (!h || !confirm(`删除这个问题？\n${h.q.slice(0, 80)}`)) return;
      history = history.filter((x) => x.id !== h.id); saveHistory(); shownCard = null; renderDir();
    }));
    v.querySelector("[data-clear-all]").addEventListener("click", () => {
      if (!confirm(`删除全部 ${history.length} 个问题？此操作不能撤销，建议先导出。`)) return;
      history = []; saveHistory(); shownCard = null; renderDir();
    });
    v.querySelectorAll("[data-export]").forEach((b) => b.addEventListener("click", () => exportAs(b.dataset.export)));
  }
  function openItem(id) {
    const h = history.find((x) => x.id === id);
    if (!h) return;
    viewingCard = h.cardId && BY_ID[h.cardId] ? h.cardId : null;
    showTab("ask", { keepPin: true });
    renderThread(h.cardId || "_course", id);
    if (h.cardId && h.chapter === chId) {
      const el = document.getElementById(h.cardId);
      if (el) el.scrollIntoView({ block: "start" });
    }
  }
  function exportAs(kind) {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    let blob, name;
    if (kind === "json") {
      blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), site: "SAS preview v3", items: history }, null, 2)], { type: "application/json" });
      name = `sas-ai-questions-${stamp}.json`;
    } else {
      const lines = ["# SAS 预习站 · AI 提问记录", "", `导出时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`, ""];
      for (const [ch, cards] of groups()) {
        lines.push(`## ${ch === "_course" ? "整门课（未选卡片）" : chapterTitle(ch)}`, "");
        for (const [cid, items] of cards) {
          const c = BY_ID[cid];
          lines.push(`### ${c ? `${c.label} ${c.titleZh}（讲义 §${c.section}，${c.page}）` : "未关联卡片"}`, "");
          items.forEach((h) => {
            lines.push(`**问**（${new Date(h.at).toLocaleString("zh-CN", { hour12: false })}，${h.model || ""}）：${h.q}`, "", "**答**：", "", h.a + (h.partial ? "\n\n（回答不完整）" : ""), "", "---", "");
          });
        }
      }
      blob = new Blob([lines.join("\n")], { type: "text/markdown" });
      name = `sas-ai-questions-${stamp}.md`;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ---------------------------------------------------------------- settings form
  function initForm() {
    const f = panel.querySelector("#ai-form");
    const base = f.querySelector("#ai-base"), key = f.querySelector("#ai-key"), model = f.querySelector("#ai-model"), stream = f.querySelector("#ai-stream"), show = f.querySelector("#ai-show");
    const msg = panel.querySelector("#ai-set-msg");
    const fill = () => { base.value = settings.baseUrl; key.value = settings.apiKey; model.value = settings.model; stream.checked = settings.stream !== false; };
    fill();
    show.addEventListener("change", () => { key.type = show.checked ? "text" : "password"; });
    const read = () => ({ baseUrl: base.value.trim(), apiKey: key.value.trim(), model: model.value.trim(), stream: stream.checked });
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      const s = read();
      if (!s.baseUrl || !s.apiKey || !s.model) { msg.textContent = "三项都要填写：Base URL、API Key、模型名。"; return; }
      const bad = checkUrl(s.baseUrl);
      if (bad) { msg.textContent = bad; return; }
      settings = s;
      msg.textContent = ls.set(SKEY, settings) ? "已保存（只保存在这个浏览器里）。" : "浏览器禁止了本地存储，设置只在本次打开期间有效。";
    });
    panel.querySelector("#ai-test").addEventListener("click", async () => {
      const s = read();
      if (!s.baseUrl || !s.apiKey || !s.model) { msg.textContent = "先填写三项再测试。"; return; }
      const keep = settings; settings = Object.assign({}, s, { stream: false });
      msg.textContent = "测试中……";
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
      try {
        await chat([{ role: "user", content: "请只回复：连接成功" }], () => {}, ctl.signal);
        msg.textContent = "连接成功。记得点「保存」。";
      } catch (err) {
        msg.textContent = err && err.name === "AbortError" ? "测试超时（30 秒）。" : (err instanceof AIError ? err.message : String(err));
      } finally { clearTimeout(t); settings = keep; }
    });
    panel.querySelector("#ai-clear-set").addEventListener("click", () => {
      if (!confirm("清除已保存的 Base URL、API Key 和模型名？（提问记录不受影响）")) return;
      ls.del(SKEY); settings = Object.assign({}, defaults); fill(); msg.textContent = "已清除。";
    });
  }

  // ---------------------------------------------------------------- public
  function askAbout(cardId) {
    pinned = BY_ID[cardId] ? cardId : null;
    viewingCard = null;
    open(configured() ? "ask" : "set", { keepPin: true });
    if (configured()) input.focus({ preventScroll: true });
  }
  function init() {
    if (!build()) return;
    let wasOpen = false;
    try { wasOpen = sessionStorage.getItem(OPEN_KEY) === "1"; } catch { /* ignore */ }
    if (wasOpen) open();
    let raf = 0;
    window.addEventListener("scroll", () => {
      if (!isOpen() || pinned || viewingCard || busy) return;
      cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { const v = views.ask; if (!v.hidden) refreshAsk(); });
    }, { passive: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.SAS_AI = { open, close, askAbout, _systemPrompt: (id) => systemPrompt(BY_ID[id] || null), _md: md, _endpoint: endpoint, _checkUrl: checkUrl, _splitIncompleteMath: splitIncompleteMath, _defaults: { baseUrl: defaults.baseUrl, model: defaults.model } };
})();
