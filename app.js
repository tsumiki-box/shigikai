/* 市議会 答弁ノート
 * データ: data.enc（共通：年の一覧・名簿）と data-<年>.enc（年ごと）。どれも合言葉で暗号化。
 *        確認用に data.json があれば、暗号化していない .json を読む。年のデータは選んだ年の分だけ読む。
 * 暗号: PBKDF2(SHA-256) で鍵を作り AES-GCM。中身は gzip した JSON。
 */
"use strict";

const SUMMARY_KYOKU = ["市長・副市長", "都市整備局", "道路交通局"];
const STANCES = ["実施する", "進める", "検討する", "注視する", "困難", "説明", "答えを控える"];
const KEY_STORE = "gikai-note-key";
const YEAR_STORE = "gikai-note-year";
const $ = (s) => document.querySelector(s);
const view = $("#view");

let D = null;              // 今の年のデータ（共通＋その年）
let IDX = {};              // 今の年の索引
let COMMON = null;         // 共通（years・meibo）
let KEY = null;            // 暗号化版の鍵（確認用の .json のときは null）
let PLAIN = false;         // 確認用の .json を読んでいるか
let CUR = null;            // 今見ている年（西暦）
const YEARS = new Map();   // 年 → {data, idx}（読み込んだ年だけ）
const ALL = { meeting: new Map(), thread: new Map() };  // 読み込んだ全部の年の会議・やりとり
const wareki = (y) => `令和${y - 2018}年`;

/* ---------- 読み込み・合言葉 ---------- */
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));

async function gunzipJSON(buf) {
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}
async function deriveKey(pass, enc) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b64(enc.salt), iterations: enc.iter },
    base, { name: "AES-GCM", length: 256 }, true, ["decrypt"]);
}
async function decrypt(enc, key) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(enc.iv) }, key, b64(enc.data));
  return gunzipJSON(plain);
}

async function fetchData(name) {
  if (PLAIN) {
    const r = await fetch(`${name}.json`, { cache: "no-store" });
    if (!r.ok) throw new Error(name);
    return r.json();
  }
  const r = await fetch(`${name}.enc`, { cache: "no-store" });
  if (!r.ok) throw new Error(name);
  return decrypt(await r.json(), KEY);
}

async function boot() {
  // 確認用（暗号化していないデータ）
  try {
    const r = await fetch("data.json", { cache: "no-store" });
    if (r.ok) { PLAIN = true; start(await r.json()); return; }
  } catch (e) { /* なければ暗号化版へ */ }

  const r = await fetch("data.enc", { cache: "no-store" });
  if (!r.ok) { $("#loading").textContent = "データが見つかりません。"; return; }
  const enc = await r.json();
  const saved = localStorage.getItem(KEY_STORE);
  if (saved) {
    try {
      KEY = await crypto.subtle.importKey("raw", b64(saved), "AES-GCM", false, ["decrypt"]);
      start(await decrypt(enc, KEY)); return;
    } catch (e) { localStorage.removeItem(KEY_STORE); KEY = null; }
  }
  $("#loading").hidden = true;
  $("#lock").hidden = false;
  $("#lockForm").onsubmit = async (ev) => {
    ev.preventDefault();
    $("#lockErr").hidden = true;
    const btn = ev.target.querySelector("button");
    btn.disabled = true; btn.textContent = "確かめています…";
    try {
      KEY = await deriveKey($("#pass").value, enc);
      const data = await decrypt(enc, KEY);
      if ($("#remember").checked) localStorage.setItem(KEY_STORE, toB64(await crypto.subtle.exportKey("raw", KEY)));
      $("#lock").hidden = true;
      start(data);
    } catch (e) {
      $("#lockErr").hidden = false;
    } finally { btn.disabled = false; btn.textContent = "ひらく"; }
  };
}

async function start(common) {
  COMMON = common;
  const saved = +localStorage.getItem(YEAR_STORE);
  const first = COMMON.years.includes(saved) ? saved : COMMON.years[0];
  const sel = $("#yearSel");
  sel.innerHTML = COMMON.years.map((y) => `<option value="${y}">${wareki(y)}</option>`).join("");
  sel.onchange = () => changeYear(+sel.value);
  try { await useYear(first); } catch (e) { view.innerHTML = `<p class="loading">データを読めませんでした。</p>`; return; }
  sel.hidden = false;
  $("#tabs").hidden = false;
  initYougo();
  window.addEventListener("hashchange", route);
  route();
}

// 年のデータを読んで（まだなら）、その年を「今の年」にする
async function loadYear(y) {
  if (YEARS.has(y)) return YEARS.get(y);
  const data = await fetchData(`data-${y}`);
  const entry = { data, idx: buildIndex(data) };
  YEARS.set(y, entry);
  return entry;
}
async function useYear(y) {
  if (!YEARS.has(y)) view.innerHTML = `<p class="loading">${wareki(y)}を読み込み中…</p>`;
  const e = await loadYear(y);
  CUR = y;
  D = { ...COMMON, ...e.data };
  IDX = e.idx;
  localStorage.setItem(YEAR_STORE, String(y));
  $("#yearSel").value = String(y);
}
async function changeYear(y) {
  await useYear(y);
  const { path } = params();
  // その年にしかない画面（会議・やりとり・議案）を開いていたら、一覧へ戻る
  if (["m", "t", "gi"].includes(path[0])) location.hash = "#/";
  else if (path[0] === "gian") location.hash = "#/gian";
  else route();
}
async function loadAllYears() {
  for (const y of COMMON.years) await loadYear(y);
}

/* ---------- 索引 ---------- */
function buildIndex(data) {
  const IDX = {};
  for (const m of data.meetings) ALL.meeting.set(m.id, m);
  for (const t of data.threads) ALL.thread.set(t.id, t);
  IDX.meeting = ALL.meeting;   // 会議・やりとりは、どの年のものでも引けるようにする（年をまたぐ検索のため）
  IDX.thread = ALL.thread;
  IDX.topics = [];
  IDX.byAsker = new Map();
  IDX.kyoku = new Map();   // 局 → {roles: Map(役職→回数), threads:Set, answers:回数}
  for (const t of data.threads) {
    if (t.asker) {
      if (!IDX.byAsker.has(t.asker)) IDX.byAsker.set(t.asker, []);
      IDX.byAsker.get(t.asker).push(t);
    }
    const seqKyoku = new Map(t.items.map((i) => [i[0], i[4]]));
    for (const i of t.items) {
      if (i[1] !== "◎" || !i[4]) continue;
      if (!IDX.kyoku.has(i[4])) IDX.kyoku.set(i[4], { roles: new Map(), threads: new Set(), answers: 0 });
      const k = IDX.kyoku.get(i[4]);
      k.roles.set(i[3], (k.roles.get(i[3]) || 0) + 1);
      k.threads.add(t.id); k.answers++;
    }
    t.topics.forEach((tp, n) => {
      tp._t = t; tp._n = n;
      tp._kyoku = [...new Set((tp.refs || []).map((r) => seqKyoku.get(r)).filter((k) => k && SUMMARY_KYOKU.includes(k)))];
      tp._stances = (tp.stance || "").split("／").map((s) => s.trim());
      IDX.topics.push(tp);
    });
  }
  IDX.tags = countBy(IDX.topics.flatMap((tp) => tp.tags || []));
  IDX.meibo = new Map(COMMON.meibo.members.map((g) => [g.name, g]));
  return IDX;
}
const countBy = (arr) => [...arr.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1]);

/* ---------- 用語集（言葉をタップすると下から説明が出る） ---------- */
let YG = null;   // {byWord: Map(言葉→項目), re: 正規表現}
function initYougo() {
  const y = COMMON.yougo;
  if (!y || YG) return;
  const byWord = new Map();
  for (const t of y.terms) for (const w of [t.term, ...(t.aliases || [])]) byWord.set(w, t);
  const words = [...byWord.keys()].sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  YG = { byWord, re: new RegExp(words.join("|"), "g") };
  const sheet = document.createElement("div");
  sheet.id = "yg";
  sheet.hidden = true;
  sheet.innerHTML = `<div class="yg-back"></div><section class="yg-sheet" role="dialog" aria-modal="true" aria-labelledby="ygTitle">
    <button class="yg-close" type="button" aria-label="閉じる">×</button><div class="yg-body"></div></section>`;
  document.body.append(sheet);
  sheet.querySelector(".yg-back").onclick = closeTerm;
  sheet.querySelector(".yg-close").onclick = closeTerm;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTerm(); });
  // 言葉のボタンは、どの画面のものもここで受ける（details の見出しの中でも開け閉めさせない）
  document.addEventListener("click", (e) => {
    const b = e.target.closest(".term");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    openTerm(b.dataset.t);
  }, true);
}
// 文の中の用語を、タップできる言葉にする（1つの画面で同じ用語は最初の1回だけ）。seen は画面ごとに共有する Set
function tl(text, seen = new Set()) {
  const s = String(text ?? "");
  if (!YG) return esc(s);
  let out = "", last = 0;
  for (const m of s.matchAll(YG.re)) {
    const t = YG.byWord.get(m[0]);
    if (seen.has(t.term)) continue;
    seen.add(t.term);
    out += esc(s.slice(last, m.index)) + termBtn(t.term, m[0]);
    last = m.index + m[0].length;
  }
  return out + esc(s.slice(last));
}
function termBtn(term, label = term) {
  return `<button type="button" class="term" data-t="${esc(term)}">${esc(label)}</button>`;
}
function openTerm(word) {
  const t = YG && YG.byWord.get(word);
  if (!t) return;
  const L = COMMON.yougo.links;
  const seen = new Set([t.term]);
  const src = (t.src || []).map(([k, label]) => k === "data" ? `会議録で確認：${esc(label)}`
    : L[k] ? `<a href="${esc(L[k])}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label)).join("<br>");
  const body = $("#yg .yg-body");
  body.innerHTML = `<h2 id="ygTitle">${esc(t.term)}</h2>
    <p class="yg-short">${tl(t.short, seen)}</p>
    ${t.tatoe ? `<p class="yg-tatoe"><b>たとえると</b>${esc(t.tatoe)}</p>` : ""}
    <h3>くわしく</h3>${t.detail.map((p) => `<p>${tl(p, seen)}</p>`).join("")}
    ${t.nenpyo ? `<a class="card" href="#/kaigi?nenpyo=1">議会の1年の流れを見る ›</a>` : ""}
    ${src ? `<div class="yg-src"><b>根拠・出典</b>${src}</div>` : ""}`;
  body.querySelectorAll('a[href^="#/"]').forEach((a) => a.addEventListener("click", closeTerm));
  const box = $("#yg");
  box.hidden = false;
  body.scrollTop = 0;
  requestAnimationFrame(() => box.classList.add("open"));
}
function closeTerm() {
  const box = $("#yg");
  if (!box || box.hidden) return;
  box.classList.remove("open");
  setTimeout(() => { box.hidden = true; }, 200);
}
// 議会の1年の流れ（議会タブの上。ふだんはたたんでおく）
function nenpyoHTML(open) {
  const y = COMMON.yougo;
  if (!y || !y.nenpyo) return "";
  const seen = new Set();
  return `<details class="nenpyo" ${open ? "open" : ""}><summary>議会の1年の流れ</summary>
    <table>${y.nenpyo.map(([mon, txt]) => `<tr><th>${esc(mon)}</th><td>${tl(txt, seen)}</td></tr>`).join("")}</table>
    <p class="muted">${esc(y.nenpyo_note || "")} 下線の言葉は、押すと説明が出ます。</p></details>`;
}

/* ---------- 部品 ---------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const enc = encodeURIComponent;
function date(m) { return `${m.year}年${m.month}月${m.day}日`; }
function stanceBadges(stance) {
  return (stance || "").split("／").map((s) => {
    const base = STANCES.find((x) => s.trim().startsWith(x)) || "説明";
    return `<span class="stance st-${base}">${esc(s.trim())}</span>`;
  }).join(" ");
}
function hl(text, q) {
  const t = esc(text);
  if (!q) return t;
  return t.split(esc(q)).join(`<mark>${esc(q)}</mark>`);
}
function snippet(text, q, n = 60) {
  const i = text.indexOf(q);
  if (i < 0) return esc(text.slice(0, n * 2)) + (text.length > n * 2 ? "…" : "");
  const s = Math.max(0, i - n), e = Math.min(text.length, i + q.length + n);
  return (s > 0 ? "…" : "") + hl(text.slice(s, e), q) + (e < text.length ? "…" : "");
}
function askerLabel(t) { return t.asker ? `${t.asker} 議員` : "（市の説明・報告）"; }
function answerers(t) {
  return [...new Set(t.items.filter((i) => i[1] === "◎").map((i) => i[3]))];
}
function topicCard(tp, opts = {}) {
  const t = tp._t, m = IDX.meeting.get(t.meeting);
  const promises = (tp.promises || []).length
    ? `<div class="promise">${tp.promises.map(esc).join("<br>")}</div>` : "";
  return `<a class="card topic" href="#/t/${t.id}/${tp._n}">
    <div class="meta">${date(m)}・${esc(m.label)}${opts.noAsker ? "" : "・" + esc(askerLabel(t))}</div>
    <div class="row"><span class="ttl">${hl(tp.title, opts.q)}</span>${stanceBadges(tp.stance)}</div>
    <div class="qa"><b>答弁</b>${esc(tp.answerer)}：${opts.full ? hl(tp.answer, opts.q) : snippet(tp.answer, opts.q || "", 50)}</div>
    ${opts.full ? promises : ""}
  </a>`;
}
function threadCard(t) {
  const m = IDX.meeting.get(t.meeting);
  const titles = t.topics.length
    ? `<div class="chips">${t.topics.map((tp) => `<span class="chip">${esc(tp.title)}</span>`).join("")}</div>`
    : `<div class="muted">${esc(firstText(t).slice(0, 70))}…</div>`;
  return `<a class="card" href="#/t/${t.id}">
    <div class="meta">${date(m)}・${esc(m.label)}</div>
    <div class="ttl">${esc(askerLabel(t))}</div>
    <div class="meta">答弁：${esc(answerers(t).slice(0, 5).join("、"))}${answerers(t).length > 5 ? " ほか" : ""}</div>
    ${titles}
  </a>`;
}
function firstText(t) { const q = t.items.find((i) => i[1] === "◆") || t.items[0]; return q ? q[5] : ""; }
const LONG = 700;
function speechHTML(i, opts = {}) {
  const who = i[1] === "◆" ? `${i[2]} 議員` : `${i[3]}（${i[2]}）`;
  const text = i[5].trim().replace(/[ 　]*\n[ 　\n]*/g, "\n");
  const body = (s) => (opts.q ? hl(s, opts.q) : esc(s));
  // 長い発言（本会議の代表質問など）は、頭だけ出して「全部読む」で開く
  const inner = text.length > LONG
    ? `${body(text.slice(0, 220))}…<details><summary>全部読む（${text.length.toLocaleString()}字）</summary>${body(text)}</details>`
    : body(text);
  return `<div class="speech ${i[1] === "◆" ? "q" : "a"} ${opts.hl ? "hl" : ""}" id="s${i[0]}"><span class="who">${esc(who)}</span>${inner}</div>`;
}
function params() {
  const h = location.hash.slice(1); const qi = h.indexOf("?");
  return { path: (qi < 0 ? h : h.slice(0, qi)).split("/").filter(Boolean).map(decodeURIComponent),
           q: new URLSearchParams(qi < 0 ? "" : h.slice(qi + 1)) };
}
function setTab(name) {
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === name));
}
function more(list, render, step = 30, id = "more") {
  // たくさんあるときは少しずつ出す
  let shown = 0;
  const box = document.createElement("div");
  const btn = document.createElement("button");
  btn.className = "more";
  const step1 = () => {
    box.insertAdjacentHTML("beforeend", list.slice(shown, shown + step).map(render).join(""));
    shown += step;
    btn.hidden = shown >= list.length;
    btn.textContent = `もっと見る（あと${list.length - shown}件）`;
  };
  btn.onclick = step1;
  step1();
  const wrap = document.createElement("div"); wrap.id = id; wrap.append(box, btn);
  return wrap;
}

/* ---------- 画面 ---------- */
let routeSeq = 0;
// 画面ごとのスクロール位置（年と画面のアドレスごと）。一覧などに戻ったとき、前に見ていた位置に戻す
const SCROLL = new Map();
let lastScrollKey = "";
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
async function route() {
  const seq = ++routeSeq;
  if (lastScrollKey) SCROLL.set(lastScrollKey, window.scrollY);
  lastScrollKey = "";
  const { path, q } = params();
  const [p0, p1, p2] = path;
  // リンクに年が入っている画面（会議・やりとり・議案）は、その年に切り替えてから出す
  const y = ["m", "t", "gi"].includes(p0) ? +String(p1 || "").slice(0, 4)
    : p0 === "gian" && q.get("s") ? +q.get("s").slice(0, 4) : 0;
  try {
    if (y && y !== CUR && COMMON.years.includes(y)) await useYear(y);
    if (p0 === "search" && q.get("all") === "1") {
      if (COMMON.years.some((x) => !YEARS.has(x))) view.innerHTML = `<p class="loading">全部の年を読み込み中…</p>`;
      await loadAllYears();
    }
  } catch (e) { view.innerHTML = `<p class="loading">データを読めませんでした。</p>`; return; }
  if (seq !== routeSeq) return;   // 読み込み中に別の画面へ移った
  show(p0, p1, p2, q);
  lastScrollKey = `${CUR}|${location.hash}`;
  window.scrollTo(0, SCROLL.get(lastScrollKey) || 0);
}
function show(p0, p1, p2, q) {
  if (!p0) return home();
  if (p0 === "kaigi") return kaigi(q);
  if (p0 === "m") return meeting(p1);
  if (p0 === "t") return thread(p1, p2);
  if (p0 === "giin") return giin(q);
  if (p0 === "g") return member(p1);
  if (p0 === "toben") return toben();
  if (p0 === "k") return kyoku(p1, q);
  if (p0 === "search") return search(q);
  if (p0 === "gian") return gian(q);
  if (p0 === "gi") return gianItem(p1, p2);
  if (p0 === "kaiha") return kaiha(p1);
  if (p0 === "iin") return iinkai(p1);
  home();
}

/* ---------- 議案と議決結果 ---------- */
const VOTE = { "○": "賛成", "×": "反対", "△": "一部反対" };
const KIND_ORDER = ["予算", "条例", "議案", "決算", "人事", "議員提出", "意見書案", "決議案", "請願", "陳情", "その他"];
function gianGroup(it) {
  if (it.kind === "議案") {
    if (/予算/.test(it.title)) return "予算";
    if (/条例/.test(it.title)) return "条例";
    if (/同意|任命|選任/.test(it.title)) return "人事";
    return "議案";
  }
  if (/決算/.test(it.title)) return "決算";
  if (it.kind === "諮問") return "人事";
  if (it.kind === "議員派遣案") return "議員提出";
  return KIND_ORDER.includes(it.kind) ? it.kind : "その他";
}
function gianNo(it) { return it.no ? `${it.kind === "議案" ? "第" + it.no + "号議案" : it.kind + "第" + it.no + "号"}` : ""; }
function hasVotes(it) { return it.votes || it.parts; }
function split(it) {
  const all = [it.votes, ...(it.parts || []).map((p) => p.votes), ...(it.amendments || []).map((a) => a.votes)].filter(Boolean);
  return all.some((v) => /[×△]/.test(v));
}
function againstText(votes, kaiha) {
  if (!votes) return "";
  const no = [], part = [];
  [...votes].forEach((v, i) => { if (v === "×") no.push(kaiha[i]); if (v === "△") part.push(kaiha[i]); });
  if (!no.length && !part.length) return `<span class="stance st-実施する">全会一致</span>`;
  return (no.length ? `<span class="stance st-困難">反対</span> ${esc(no.join("、"))}` : "")
    + (part.length ? ` <span class="stance st-検討する">一部反対</span> ${esc(part.join("、"))}` : "");
}
function resultBadge(r) {
  const cls = /否決|不採択/.test(r) ? "st-困難" : /可決|同意|認定|採択|承認|許可/.test(r) ? "st-進める" : "st-説明";
  return `<span class="stance ${cls}">${esc(r.length > 14 ? r.slice(0, 14) + "…" : r)}</span>`;
}

// 会議の日付から、その会議が入っている会期（○月議会）を探す。会期の外（閉会中の委員会など）は null
function sessionOf(m) {
  const d = m.year * 10000 + m.month * 100 + m.day;
  let next = null;
  for (const s of D.giketsu || []) {
    const r = s.title.match(/（(\d+)月(\d+)日(?:～(\d+)月(\d+)日)?）/);
    if (!r) continue;
    const from = s.year * 10000 + +r[1] * 100 + +r[2];
    const to = r[3] ? s.year * 10000 + +r[3] * 100 + +r[4] : from;
    if (from <= d && d <= to) return s;
    // 決算特別委員会は会期の外で開かれ、決算はそのあとの臨時会で議決される → 次の会期につなぐ
    if (/決算特別委員会/.test(m.label) && d < from && (!next || from < next[0])) next = [from, s];
  }
  return next ? next[1] : null;
}
function sessionButton(m) {
  const s = sessionOf(m);
  if (!s) return "";
  const name = s.title.replace(/（.*/, "").replace(/^令和\d+年/, "");
  const voted = s.items.filter(hasVotes);
  const nSplit = voted.filter(split).length;
  return `<a class="card sess" href="#/gian?s=${enc(s.id)}">
    <div class="ttl">この会期（${esc(name)}）の議案と賛否 ›</div>
    <div class="meta">議案${voted.length}件・意見が分かれたもの${nSplit}件</div></a>`;
}

function gian(q) {
  setTab("gian");
  const sessions = [...(D.giketsu || [])].sort((a, b) => b.id.localeCompare(a.id));  // 新しい議会から
  if (!sessions.length) { view.innerHTML = `<h1>議案</h1><p class="muted">データがありません。</p>`; return; }
  const sid = q.get("s") || sessions[0].id;
  const s = sessions.find((x) => x.id === sid) || sessions[0];
  const onlySplit = q.get("f") === "split";
  const link = (id, f) => `#/gian?s=${enc(id)}${f ? "&f=split" : ""}`;
  const voted = s.items.map((it, i) => [it, i]).filter(([it]) => hasVotes(it) && (!onlySplit || split(it)));
  const groups = new Map(KIND_ORDER.map((k) => [k, []]));
  for (const [it, i] of voted) groups.get(gianGroup(it)).push([it, i]);
  const others = s.items.map((it, i) => [it, i]).filter(([it]) => !hasVotes(it));
  const nSplit = s.items.filter((it) => hasVotes(it) && split(it)).length;
  let html = `<h1>議案と議決結果</h1>
    <div class="chips">${sessions.map((x) => `<a class="chip ${x.id === s.id ? "on" : ""}" href="${link(x.id, onlySplit)}">${esc(x.title.replace(/（.*/, "").replace(/^令和\d+年/, ""))}</a>`).join("")}</div>
    <div class="muted">${esc(s.title)}</div>
    <div class="chips"><a class="chip ${onlySplit ? "" : "on"}" href="${link(s.id, false)}">すべて</a>
      <a class="chip ${onlySplit ? "on" : ""}" href="${link(s.id, true)}">意見が分かれたもの（${nSplit}）</a>
      <a class="chip" href="#/kaiha">会派から見る</a></div>
    ${gianFlowHTML()}`;
  // 種類（予算・条例…）ごとに見出しをたためるようにする。最初はいちばん上だけ開く（意見が分かれたものだけのときは全部開く）
  const filled = [...groups].filter(([, list]) => list.length);
  const okey = `${s.id}|${onlySplit ? "split" : "all"}`;
  if (!GIAN_OPEN.has(okey)) GIAN_OPEN.set(okey, new Set(onlySplit ? filled.map(([g]) => g) : filled.slice(0, 1).map(([g]) => g)));
  const open = GIAN_OPEN.get(okey);
  const seen = new Set();
  for (const [g, list] of filled) {
    const nSp = list.filter(([it]) => split(it)).length;
    const sub = onlySplit ? "" : nSp ? `意見が分かれたもの ${nSp}件` : "すべて全会一致";
    html += `<details class="month" data-k="${esc(g)}"${open.has(g) ? " open" : ""}>
      <summary><span class="mh"><span>${tl(g, seen)}</span>${sub ? `<span class="msub">${sub}</span>` : ""}</span><span class="count">${list.length}件</span></summary>`
      + list.map(([it, i]) => `
      <a class="card" href="#/gi/${enc(s.id)}/${i}">
        <div class="row"><span class="meta">${esc(gianNo(it))}${it.date ? "・" + it.date.slice(5).replace("-", "/") + "議決" : ""}</span>${resultBadge(it.result)}</div>
        <div class="ttl">${esc(it.title)}</div>
        ${it.desc ? `<div class="desc">${esc(it.desc)}</div>` : ""}
        <div class="meta">${it.parts ? "会計ごとに賛否が分かれています" : againstText(it.votes, s.kaiha)}${(it.amendments || []).length ? "・修正案あり" : ""}</div>
      </a>`).join("") + `</details>`;
  }
  if (!onlySplit && others.length) html += `<details><summary>採決のない${tl("報告")}・選挙など（${others.length}）</summary>${others.map(([it]) =>
    `<div class="card"><div class="meta">${esc(gianNo(it))}</div><div>${esc(it.title)}</div><div class="meta">${esc(it.result)}</div></div>`).join("")}</details>`;
  html += `<p class="note">出どころ：<a href="${esc(s.url)}" target="_blank" rel="noopener">市議会「会議結果」</a>と、会派ごとの賛否のPDF${s.pdfs.map((u, k) => ` <a href="${esc(u)}" target="_blank" rel="noopener">[${k + 1}]</a>`).join("")}。賛否はPDFから機械で読み取ったものです。大事なときは元のPDFで確かめてください。</p>`;
  view.innerHTML = html;
  view.querySelectorAll("details.month").forEach((d) => d.addEventListener("toggle", () => {
    d.open ? open.add(d.dataset.k) : open.delete(d.dataset.k);
  }));
}
const GIAN_OPEN = new Map(); // 開いている種類（議会と「すべて／意見が分かれたもの」ごと。議案を開いて戻っても同じ形にする）

// 議案タブの上の「議案はどう決まる？」（ふだんはたたんでおく）。根拠は会議規則35条・84条と会議録
function gianFlowHTML() {
  const seen = new Set();
  const steps = [
    ["出す", "市長（または議員）が議案を出す。定例会・臨時会の初日の本会議で、市長が中身を説明する。"],
    ["預ける", "本会議での質疑のあと、議長が担当の常任委員会に付託する。翌年度の予算は予算特別委員会に付託する。"],
    ["調べる", "委員会でくわしく質問し、委員会として「可決すべき」などの結論を出す。"],
    ["決める", "最終日の本会議で、委員長報告 → 討論 → 採決。可決・否決が決まるのはここ。"],
  ];
  return `<details class="nenpyo"><summary>議案はどう決まる？</summary>
    <table>${steps.map(([h, t], i) => `<tr><th>${i + 1}. ${h}</th><td>${tl(t, seen)}</td></tr>`).join("")}</table>
    <p class="muted">議案が出されて決まるのは、定例会と臨時会（どちらも本会議）だけです。委員会は本会議から議案を預かって調べる場で、委員会だけで可決・否決が決まることはありません。
    閉会中の常任委員会やテーマごとの特別委員会は、主に市の報告を聞いて質問する場です。決算は、決算特別委員会で審査したあと、次の臨時会で認定します。
    下線の言葉は、押すと説明が出ます。</p>
    <p class="muted">根拠：<a href="${esc(COMMON.yougo?.links?.["会議規則"] || "#")}" target="_blank" rel="noopener">広島市議会会議規則</a>35条・84条、令和6・7年の会議録。</p></details>`;
}

// 委員会の画面の上に、その会議と議案の関係を一言出す
function meetingRole(m) {
  let t = "";
  if (m.kind === "常任委員会") {
    t = sessionOf(m)
      ? "この委員会は、本会議から付託された議案をくわしく調べる場です。可決・否決は、そのあとの本会議で決まります。"
      : "会期の外に開かれる委員会で、議案の審査はありません。主に市の報告を聞いて質問する場です。";
  } else if (m.kind === "特別委員会") {
    t = "テーマごとに、主に市の報告を聞いて質問する場です。議案を決めるのは本会議です。";
  } else if (m.kind === "予算・決算") {
    t = /決算/.test(m.label)
      ? "前の年度の決算を調べる場です。委員会の結論のあと、次の臨時会（本会議）で決算を認定します。"
      : "翌年度の予算などを調べる場です。委員会で採決したあと、本会議で議決して決まります。";
  }
  return t ? `<p class="note">${tl(t)}</p>` : "";
}

const DESC_SRC = {
  "資料": "市の「市長提出議案の内容」（説明資料）をもとに、AIが短くまとめました。",
  "会議録": "会議録の趣旨説明をもとに、AIが短くまとめました。",
  "件名": "件名と会議録をもとに、AIが短くまとめました。",
};

function voteTable(votes, kaiha, notes) {
  return `<div class="card">${[...votes].map((v, i) => `<div class="row"><span>${esc(kaiha[i])}</span>
    <span class="stance ${v === "○" ? "st-進める" : v === "×" ? "st-困難" : "st-検討する"}">${VOTE[v] || v}</span></div>`).join("")}
    ${(notes || []).length ? `<div class="meta">${esc(notes.join("、"))}</div>` : ""}</div>`;
}

function gianItem(sid, idx) {
  setTab("gian");
  const s = (D.giketsu || []).find((x) => x.id === sid);
  const it = s && s.items[+idx];
  if (!it) return gian(new URLSearchParams());
  const z = (n) => String(n).replace(/[0-9]/g, (d) => "０１２３４５６７８９"[d]);
  const kw = it.kind === "議案" && it.no ? `第${z(it.no)}号議案` : it.title.replace(/について$/, "").slice(0, 20);
  let html = `<a class="back" href="#/gian?s=${enc(s.id)}">‹ ${esc(s.title.replace(/（.*/, ""))}</a>
    <div class="meta">${tl(gianNo(it))}${it.date ? "・" + it.date + " 議決" : ""}</div>
    <h1>${esc(it.title)}</h1><div>${resultBadge(it.result)} <span class="muted">${esc(it.result)}</span></div>`;
  if (it.desc) html += `<h2>どんな議案？</h2><div class="card"><div>${esc(it.desc)}</div>
    <div class="meta">${DESC_SRC[it.desc_src] || ""}</div></div>`;
  if (it.votes) html += `<h2>会派ごとの賛否</h2>${voteTable(it.votes, s.kaiha, it.notes)}`;
  for (const p of it.parts || []) html += `<h2>${esc(p.label)}</h2>${voteTable(p.votes, s.kaiha, p.notes)}`;
  for (const a of it.amendments || []) html += `<h2>この議案に対する修正案</h2><p class="muted">修正案が可決されたかどうかは、元のPDFか会議録で確かめてください。</p>${voteTable(a.votes, s.kaiha, a.notes)}`;
  html += `<h2>関連</h2>
    <a class="card" href="#/search?q=${enc(kw)}">会議録で「${esc(kw)}」を探す</a>
    ${s.naiyo && it.kind === "議案" ? `<a class="card" href="${esc(s.naiyo)}" target="_blank" rel="noopener">議案の内容（市のページ）↗</a>` : ""}
    <p class="note">賛否は会派ごとです。「一部反対」は、その会派の一部の議員が反対したことを示します（だれかはPDFに書かれていません）。</p>`;
  view.innerHTML = html;
}

function kaiha(name) {
  setTab("gian");
  const sessions = D.giketsu || [];
  const names = [...new Set(sessions.flatMap((s) => s.kaiha))];
  if (!name) {
    view.innerHTML = `<a class="back" href="#/gian">‹ 議案</a><h1>会派から見る</h1>
      <p class="muted">会派ごとに、反対・一部反対した議案を並べます。</p>
      ${names.map((n) => {
        let c = 0;
        for (const s of sessions) { const k = s.kaiha.indexOf(n); if (k < 0) continue;
          for (const it of s.items) for (const v of [it.votes, ...(it.parts || []).map((p) => p.votes), ...(it.amendments || []).map((a) => a.votes)])
            if (v && /[×△]/.test(v[k])) c++; }
        const members = D.meibo.members.filter((g) => g.kaiha === n).length;
        return `<a class="card row" href="#/kaiha/${enc(n)}"><span class="ttl">${esc(n)}</span><span class="count">反対など${c}件${members ? `・今${members}人` : ""}</span></a>`;
      }).join("")}`;
    return;
  }
  const rows = [];
  for (const s of sessions) {
    const k = s.kaiha.indexOf(name);
    if (k < 0) continue;
    s.items.forEach((it, i) => {
      const marks = [];
      if (it.votes && /[×△]/.test(it.votes[k])) marks.push(VOTE[it.votes[k]]);
      (it.parts || []).forEach((p) => { if (/[×△]/.test(p.votes[k])) marks.push(`${VOTE[p.votes[k]]}（${p.label.slice(0, 12)}…）`); });
      (it.amendments || []).forEach((a) => { if (/[×△]/.test(a.votes[k])) marks.push(`修正案に${VOTE[a.votes[k]]}`); });
      if (it.amendments && it.amendments.some((a) => a.votes[k] === "○")) marks.push("修正案に賛成");
      if (marks.length) rows.push([s, it, i, marks]);
    });
  }
  const members = D.meibo.members.filter((g) => g.kaiha === name);
  view.innerHTML = `<a class="back" href="#/kaiha">‹ 会派の一覧</a><h1>${esc(name)}</h1>
    ${members.length ? `<div class="chips">${members.map((g) => `<a class="chip" href="#/g/${enc(g.name)}">${esc(g.name)}</a>`).join("")}</div>` : ""}
    <h2>反対・一部反対した議案など（${rows.length}）</h2>
    ${rows.map(([s, it, i, marks]) => `<a class="card" href="#/gi/${enc(s.id)}/${i}">
      <div class="meta">${esc(s.title.replace(/（.*/, ""))}・${esc(gianNo(it))}</div>
      <div class="ttl">${esc(it.title)}</div><div class="meta">${esc(marks.join("、"))}・結果：${esc(it.result)}</div></a>`).join("") || `<p class="muted">ありません。</p>`}`;
}

function home() {
  setTab("home");
  const hasSum = IDX.topics.length > 0;
  view.innerHTML = `
    ${COMMON.years.length > 1 ? `<div class="years">${COMMON.years.map((y) =>
      `<button class="yr ${y === CUR ? "on" : ""}" onclick="changeYear(${y})">${wareki(y)}<small>${y}年</small></button>`).join("")}</div>` : ""}
    <h1 class="yearh">${wareki(CUR)}（${CUR}年）の議会</h1>
    <form class="search" onsubmit="location.hash='#/search?q='+encodeURIComponent(this.q.value);return false;">
      <input name="q" type="search" placeholder="言葉で探す（例：アストラム、バス、宇賀大橋）">
      <button>検索</button>
    </form>
    <div class="chips">${HOME_WORDS.map((w) => `<a class="chip" href="#/search?q=${enc(w)}">${esc(w)}</a>`).join("")}</div>
    ${hasSum ? "" : `<p class="note">${wareki(CUR)}は、AIの要約をまだ作っていません。会議の全文、検索、議案の賛否は見られます。</p>`}
    <h2>議員から探す</h2>
    <form class="search" onsubmit="return goMember(this.n.value)">
      <input name="n" list="giinNames" placeholder="議員の名前・よみ（例：ながた）" autocomplete="off">
      <button>開く</button>
    </form>
    <datalist id="giinNames">${D.meibo.members.map((g) => `<option value="${esc(g.name)}">${esc(g.yomi || "")}</option>`).join("")}</datalist>
    <a class="card row" href="#/giin"><span class="ttl">議員の一覧</span><span class="count">区別・会派別</span></a>
    ${latestCard()}
    <h2>局ごとに見る</h2>
    <div class="chips">${hasSum ? SUMMARY_KYOKU.filter((k) => k !== "都市整備局").map((k) => `<a class="chip" href="#/k/${enc(k)}">${esc(k)}</a>`).join("") : ""}
      <a class="chip" href="#/toben">${hasSum ? "ほかの局" : "局ごとの答弁"}</a></div>
    <p class="note">データ：広島市議会 会議録検索システムの公開分。要約はAIが作ったもので、まちがいがあり得ます。大事なところは全文で確かめてください。
    要約があるのは、市長・副市長、都市整備局、道路交通局の答弁です（令和7年）。<br>
    2026年12月時点で、常任委員会は令和7年8月まで、特別委員会は5月までしか公開されていません。</p>
    ${localStorage.getItem(KEY_STORE) ? `<button class="more" onclick="if(confirm('この端末に覚えた合言葉を消しますか？')){localStorage.removeItem('${KEY_STORE}');location.reload();}">この端末の合言葉を消す</button>` : ""}`;
}

// ホームの検索の下に並べる言葉（道路交通局の答弁でよく出るもの。全文を探すので、要約のない年でも使える）
const HOME_WORDS = ["アストラム", "バス", "路面電車", "自転車", "渋滞", "交通安全", "高速道路", "広島駅", "西風新都", "駐車場", "タクシー", "橋"];
// 名前（またはよみ）から議員の画面を開く。1人に決まらないときは議員の一覧へ
function goMember(v) {
  const s = v.trim().replace(/\s/g, "");
  if (!s) { location.hash = "#/giin"; return false; }
  const all = [...IDX.meibo.values(), ...[...IDX.byAsker.keys()].filter((n) => !IDX.meibo.has(n)).map((n) => ({ name: n }))];
  const hit = all.filter((g) => g.name === s).concat(all.filter((g) => g.name !== s && (g.name.includes(s) || (g.yomi || "").replace(/\s/g, "").includes(s))));
  location.hash = hit.length >= 1 && (hit[0].name === s || hit.length === 1) ? `#/g/${enc(hit[0].name)}` : "#/giin";
  return false;
}
// いちばん新しい月の会議へ（議会タブはいちばん新しい月を開いて見せる）
function latestCard() {
  const m = [...D.meetings].sort((a, b) => b.year - a.year || b.month - a.month || b.day - a.day)[0];
  if (!m) return "";
  const names = meetingGroups(D.meetings.filter((x) => x.year === m.year && x.month === m.month)).map((g) => g.short).join("・");
  return `<h2>いちばん新しい議会</h2>
    <a class="card" href="#/kaigi"><div class="row"><span class="ttl">${m.year}年${m.month}月の会議 ›</span></div><div class="meta">${esc(names)}</div></a>`;
}

function meetingRow(m, label) {
  const n = topicCount(m);
  return `<a class="card" href="#/m/${m.id}">
    <div class="row"><span class="ttl">${esc(label || m.label)}</span><span class="count">${m.threads.length}件${n ? `・要約${n}` : ""}</span></div>
    <div class="meta">${date(m)}（${esc(m.no)}）</div></a>`;
}

function kaigi(q) {
  setTab("kaigi");
  const kinds = ["すべて", "本会議", "予算・決算", "常任委員会", "特別委員会", "議会運営委員会"];
  const kind = q.get("kind") || "すべて";
  const list = D.meetings.filter((m) => kind === "すべて" || m.kind === kind)
    .sort((a, b) => b.year - a.year || b.month - a.month || b.day - a.day);
  let html = `<h1>議会</h1>${nenpyoHTML(q.get("nenpyo") === "1")}<div class="chips">${kinds.map((k) =>
    `<a class="chip ${k === kind ? "on" : ""}" href="#/kaigi?kind=${enc(k)}">${k}</a>`).join("")}</div>`;
  if (kind === "特別委員会" && COMMON.themes) html += `<h2>テーマ別に見る</h2>${Object.keys(COMMON.themes).map((n) =>
    `<a class="card row" href="#/iin/${enc(n)}"><span class="ttl">${esc(n)}</span><span class="count">令和6年から</span></a>`).join("")}<h2>会議の一覧</h2>`;
  // 月ごとに分け、見出しをたためるようにする。見出しの下にその月の会議名を小さく出す。「すべて」のときは、2回以上ある会議のまとまりを1つのカードにたたむ
  const months = [];
  for (const m of list) {
    const ym = `${m.year}年${m.month}月`;
    if (!months.length || months[months.length - 1].ym !== ym) months.push({ ym, items: [] });
    months[months.length - 1].items.push(m);
  }
  const key = `${CUR}|${kind}`;
  if (!MONTH_OPEN.has(key)) MONTH_OPEN.set(key, new Set(months.length ? [months[0].ym] : []));
  const open = MONTH_OPEN.get(key);
  for (const { ym, items } of months) {
    const groups = meetingGroups(items);
    const sub = groups.map((g) => g.short).join("・");
    const hasSum = items.some((m) => topicCount(m) > 0);
    html += `<details class="month" data-ym="${ym}"${open.has(ym) ? " open" : ""}>
      <summary><span class="mh"><span>${ym}${hasSum ? ' <span class="tag">要約あり</span>' : ""}</span>
        <span class="msub">${esc(sub)}</span></span><span class="count">${items.length}件</span></summary>
      ${groups.map((g) => kind !== "すべて" || g.items.length === 1 ? g.items.map(meetingRow).join("") : groupCard(g, `${ym}|${g.key}`, open)).join("")}
    </details>`;
  }
  view.innerHTML = html;
  view.querySelectorAll("details.month, details.grp").forEach((d) => d.addEventListener("toggle", (e) => {
    e.stopPropagation();
    const k = d.dataset.ym || d.dataset.g;
    d.open ? open.add(k) : open.delete(k);
  }));
}
// 月の中の会議を、まとまり（本会議／予算・決算／常任委員会／特別委員会／議会運営委員会）ごとに分ける
const MEETING_ORDER = ["本会議", "予算・決算", "常任委員会", "特別委員会", "議会運営委員会"];
function topicCount(m) { return m.threads.reduce((s, id) => s + IDX.thread.get(id).topics.length, 0); }
function meetingGroups(items) {
  const by = new Map();
  for (const m of items) {
    if (!by.has(m.kind)) by.set(m.kind, []);
    by.get(m.kind).push(m);
  }
  const order = (k) => (MEETING_ORDER.indexOf(k) + 1) || 99;
  return [...by].sort((a, b) => order(a[0]) - order(b[0])).map(([k, ms]) => {
    const base = (m) => m.label.replace(/\s*第\d+分科会/, "");
    const names = [...new Set(ms.map(base))];
    let title, short;
    if (k === "本会議" || k === "予算・決算") {
      title = names.join("・");
      short = names.map((n) => n.replace(/（.*?）/g, "")).join("・");
    } else if (k === "常任委員会" || k === "特別委員会") {
      title = names.length === 1 ? names[0] : k;
      short = names.length === 1 ? names[0] : `${k}${names.length}つ`;
    } else { title = short = k; }
    return { key: k, kind: k, title, short, names, items: ms };
  });
}
function groupCard(g, gid, open) {
  const ms = g.items;
  const n = ms.reduce((s, m) => s + topicCount(m), 0);
  const days = [...new Set(ms.map((m) => m.day))].sort((a, b) => a - b).map((d) => `${d}日`).join("・");
  let meta = days;
  if ((g.kind === "常任委員会" || g.kind === "特別委員会") && g.names.length > 1)
    meta = g.names.map((x) => x.replace(/委員会$/, "")).join("・");
  else if (g.kind === "議会運営委員会") meta += "（会議の段取りを決める会議）";
  else if (ms.some((m) => /分科会/.test(m.label))) meta += "（分科会を含む）";
  return `<details class="card unei grp" data-g="${esc(gid)}"${open.has(gid) ? " open" : ""}>
    <summary><div class="row"><span class="ttl">${esc(g.title)}</span><span class="count">${ms.length}回${n ? `・要約${n}` : ""}</span></div>
    <div class="meta">${esc(meta)}</div></summary>
    ${ms.map((m) => meetingRow(m, shortLabel(m.label, g.title))).join("")}</details>`;
}
// まとまりの中では、見出しと同じ部分を省く（例：「決算特別委員会 第3分科会（令和6年度）」→「第3分科会」）
function shortLabel(label, title) {
  if (label === title) return label;
  const base = title.replace(/（.*?）$/, "");
  return label.startsWith(base) ? label.slice(base.length).replace(/（.*?）$/, "").trim() || label : label;
}
const MONTH_OPEN = new Map(); // 開いている月（年と種類ごと。一覧に戻っても同じ形にする）

function meeting(id) {
  setTab("kaigi");
  const m = IDX.meeting.get(id);
  if (!m) return home();
  const ts = m.threads.map((x) => IDX.thread.get(x));
  view.innerHTML = `<a class="back" href="#/kaigi">‹ 議会の一覧</a>
    <h1>${tl(m.label)}</h1><div class="muted">${date(m)}（${esc(m.no)}）</div>
    ${meetingRole(m)}
    ${sessionButton(m)}
    ${COMMON.themes?.[m.label] ? `<a class="card row" href="#/iin/${enc(m.label)}"><span class="ttl">この委員会をテーマ別に見る</span><span class="count">令和6年から</span></a>` : ""}
    ${ts.length ? agendaCards(ts) : `<p class="muted">質問と答弁はありません（議事の進行だけの日です）。</p>`}`;
}
// 特別委員会は、テーマ（局長の説明で示された議題）ごとの段に分けて並べる。ほかの会議はそのまま
function agendaCards(ts) {
  if (!ts.some((t) => t.agenda)) return ts.map(threadCard).join("");
  let html = "", big = null, small = null;
  for (const t of ts) {
    const a = t.agenda || { big: "", small: "" };
    if (a.big !== big) { html += `<h2 class="agb">${esc(a.big || "（テーマなし）")}</h2>`; big = a.big; small = null; }
    if (a.small && a.small !== small) { html += `<h3 class="ags">${esc(a.small)}</h3>`; }
    small = a.small;
    html += threadCard(t);
  }
  return `<p class="note">局長の説明で示されたテーマごとに分けています。各テーマは「市の説明 → その説明への質疑」の順です。</p>${html}`;
}

// 特別委員会のテーマ別（年をまたいで、同じテーマの会議を古い順に）
function iinkai(name) {
  setTab("kaigi");
  const bigs = COMMON.themes?.[name];
  if (!bigs) return home();
  const thLink = ([id, asker, titles]) => `<a class="iin-t" href="#/t/${id}"><b>${asker ? esc(asker) + " 議員" : "市の説明"}</b>${titles.length ? `<span>${titles.map(esc).join("・")}</span>` : ""}</a>`;
  const entry = (e) => `<div class="card iin-e"><a class="meta" href="#/m/${e.m}">${e.y}年${e.mo}月${e.d}日（${wareki(e.y)}）の会議 ›</a>${e.t.map(thLink).join("")}</div>`;
  view.innerHTML = `<a class="back" href="#/kaigi?kind=${enc("特別委員会")}">‹ 議会の一覧</a>
    <h1>${tl(name)}</h1><div class="muted">テーマ別（会議は古い順）</div>
    <p class="note">テーマは、局長の説明の言葉から読み取ったものです。同じテーマの説明と質疑を、会議をまたいで並べています。</p>
    ${bigs.map((b, i) => `<details class="month" data-k="${esc(b.big)}"${(IIN_OPEN.get(name) || new Set([bigs[0].big])).has(b.big) ? " open" : ""}><summary><span class="mh"><span>${esc(b.big)}</span>
      <span class="msub">${b.smalls.reduce((n, s) => n + s.entries.length, 0)}回の会議</span></span></summary>
      ${b.smalls.map((sm) => `${sm.small ? `<h3 class="ags">${esc(sm.small)}</h3>` : ""}${sm.entries.map(entry).join("")}`).join("")}
    </details>`).join("")}`;
  if (!IIN_OPEN.has(name)) IIN_OPEN.set(name, new Set([bigs[0].big]));
  const open = IIN_OPEN.get(name);
  view.querySelectorAll("details.month").forEach((d) => d.addEventListener("toggle", () => {
    d.open ? open.add(d.dataset.k) : open.delete(d.dataset.k);
  }));
}
const IIN_OPEN = new Map(); // テーマ別の画面で開いているテーマ（戻っても同じ形にする）

// 答弁書のくわしさの要約（question_full・answer_full）があるときの形：要点 → 質問 → 答弁（段落ごと）
function fullQA(tp, seen) {
  const paras = tp.answer_full.split(/\n\s*\n/).map((p) => `<p>${tl(p.trim(), seen)}</p>`).join("");
  return `<div class="qa yoten"><b>要点</b>${tl(tp.answer, seen)}</div>
      <div class="dsho"><div class="lbl">質問</div><p>${tl(tp.question_full, seen)}</p>
      <div class="lbl">答弁（${esc(tp.answerer)}）</div>${paras}</div>`;
}
function thread(id, topicN) {
  const t = IDX.thread.get(id);
  if (!t) return home();
  const m = IDX.meeting.get(t.meeting);
  const focus = topicN !== undefined ? t.topics[+topicN] : null;
  const refs = new Set(focus ? focus.refs : []);
  const seen = new Set();   // 用語のリンクは、この画面で最初の1回だけ
  const metaHTML = `<div class="muted">${date(m)}・${tl(m.label, seen)}</div>`;
  const topicsHTML = t.topics.map((tp, n) => `
    <div class="card topic" id="tp${n}">
      <div class="row"><span class="ttl">${esc(tp.title)}</span>${stanceBadges(tp.stance)}</div>
      ${tp.answer_full ? fullQA(tp, seen) : `<div class="qa"><b>質問</b>${tl(tp.question, seen)}</div>
      <div class="qa"><b>答弁</b>${esc(tp.answerer)}：${tl(tp.answer, seen)}</div>`}
      ${(tp.promises || []).length ? `<div class="promise">${tp.promises.map(esc).join("<br>")}</div>` : ""}
      <div class="chips">${(tp.tags || []).map((g) => `<a class="tag" href="#/search?tag=${enc(g)}">${esc(g)}</a>`).join("")}</div>
      <details ${focus === tp ? "open" : ""}><summary>この論点の発言を読む（${tp.refs.length}件）</summary>
        ${t.items.filter((i) => tp.refs.includes(i[0])).map((i) => speechHTML(i)).join("")}
      </details>
    </div>`).join("");
  view.innerHTML = `<a class="back" href="#/m/${m.id}">‹ ${esc(m.label)}（${m.month}/${m.day}）</a>
    <h1>${t.asker ? `<a href="#/g/${enc(t.asker)}">${esc(t.asker)}</a> 議員` : "市の説明・報告"}</h1>
    ${metaHTML}
    ${t.topics.length ? `<h2>論点の要約（AI）</h2>${topicsHTML}` :
      (t.type === "説明"
        ? `<p class="note">これは議員の質問がない、市の説明・報告の部分です。今は要約していません（要約しているのは、質問と答弁のやりとりです）。</p>`
        : `<p class="note">このやりとりには要約がありません（要約しているのは、${SUMMARY_KYOKU.join("、")}が答えたやりとりです）。</p>`)}
    <h2>全文（${t.items.length}件の発言）</h2>
    <details ${t.topics.length ? "" : "open"}><summary>ひらく</summary>
      ${t.items.map((i) => speechHTML(i, { hl: refs.has(i[0]) })).join("")}
    </details>`;
  if (focus) document.getElementById("tp" + topicN)?.scrollIntoView();
}

function giin(q) {
  setTab("giin");
  const by = q.get("by") || "ku";
  const members = D.meibo.members;
  const groups = new Map();
  for (const g of members) {
    const k = by === "kaiha" ? g.kaiha : g.ku;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(g);
  }
  const row = (name, sub) => {
    const ts = IDX.byAsker.get(name) || [];
    const n = ts.reduce((s, t) => s + t.topics.length, 0);
    return `<a class="card row" href="#/g/${enc(name)}"><span><span class="ttl">${esc(name)}</span>
      <span class="meta"> ${esc(sub)}</span></span><span class="count">質問${ts.length}・要約${n}</span></a>`;
  };
  let html = `<h1>議員</h1>
    <div class="chips"><a class="chip ${by === "ku" ? "on" : ""}" href="#/giin?by=ku">区別</a>
    <a class="chip ${by === "kaiha" ? "on" : ""}" href="#/giin?by=kaiha">会派別</a></div>
    <p class="muted">名簿：市議会ホームページ（${esc(D.meibo.updated)}更新）。質問の数は、会議録の「やりとり」の数です。</p>`;
  for (const [k, gs] of groups) {
    html += `<h2>${esc(k)}（${gs.length}人）</h2>` + gs.map((g) =>
      row(g.name, (by === "kaiha" ? g.ku : g.kaiha) + (g.yaku ? `・${g.yaku}` : ""))).join("");
  }
  const others = [...IDX.byAsker.keys()].filter((n) => !IDX.meibo.has(n));
  if (others.length) html += `<h2>名簿にない質問者</h2><p class="muted">今の名簿に載っていない人（退職など）です。</p>` +
    others.map((n) => row(n, "")).join("");
  view.innerHTML = html;
}

function member(name) {
  setTab("giin");
  const g = IDX.meibo.get(name);
  const ts = (IDX.byAsker.get(name) || []).slice().sort((a, b) => {
    const A = IDX.meeting.get(a.meeting), B = IDX.meeting.get(b.meeting);
    return B.year - A.year || B.month - A.month || B.day - A.day;
  });
  const tps = ts.flatMap((t) => t.topics);
  view.innerHTML = `<a class="back" href="#/giin">‹ 議員の一覧</a>
    <h1>${esc(name)} 議員</h1>
    <div class="muted">${g ? `${esc(g.ku)}・${esc(g.kaiha)}${g.yaku ? "・" + esc(g.yaku) : ""}（${esc(g.yomi)}）` : "今の名簿にはいません"}</div>
    ${tps.length ? `<h2>要約のある論点（${tps.length}）</h2>` : ""}
    <div id="tps"></div>
    <h2>質問したやりとり（${ts.length}）</h2>
    <div id="ths"></div>`;
  $("#tps").append(more(tps, (tp) => topicCard(tp, { noAsker: true }), 20, "m1"));
  $("#ths").append(more(ts, threadCard, 20, "m2"));
}

function toben() {
  setTab("home");
  const ks = [...IDX.kyoku].sort((a, b) =>
    (IDX.topics.length ? SUMMARY_KYOKU.includes(b[0]) - SUMMARY_KYOKU.includes(a[0]) : 0) || b[1].answers - a[1].answers);
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>局ごとの答弁</h1>
    <p class="muted">局ごとの答弁の数です。委員会では課長も答えます。課長がどの局かは、役職名から推定しているものがあります。</p>
    ${ks.map(([k, v]) => `<a class="card row" href="#/k/${enc(k)}"><span class="ttl">${esc(k)}${SUMMARY_KYOKU.includes(k) && IDX.topics.length ? ' <span class="tag">要約あり</span>' : ""}</span>
      <span class="count">答弁${v.answers}回</span></a>`).join("")}`;
}

function kyoku(name, q) {
  setTab("home");
  const k = IDX.kyoku.get(name);
  if (!k) return toben();
  const role = q.get("role") || "";
  const stance = q.get("stance") || "";
  const roles = [...k.roles].sort((a, b) => b[1] - a[1]);
  const link = (r, s) => `#/k/${enc(name)}?role=${enc(r)}&stance=${enc(s)}`;
  let html = `<a class="back" href="#/">‹ ホーム</a><h1>${esc(name)}</h1>
    <h2>役職</h2><div class="chips"><a class="chip ${role ? "" : "on"}" href="${link("", stance)}">すべて</a>
    ${roles.map(([r, n]) => `<a class="chip ${r === role ? "on" : ""}" href="${link(r, stance)}">${esc(r)} ${n}</a>`).join("")}</div>`;
  if (SUMMARY_KYOKU.includes(name) && IDX.topics.length) {
    let tps = IDX.topics.filter((tp) => tp._kyoku.includes(name));
    if (role) tps = tps.filter((tp) => tp.answerer.includes(role));
    if (stance) tps = tps.filter((tp) => tp._stances.some((s) => s.startsWith(stance)));
    tps.sort(byDateDesc);
    html += `<h2>答弁の姿勢</h2><div class="chips"><a class="chip ${stance ? "" : "on"}" href="${link(role, "")}">すべて</a>
      ${STANCES.map((s) => `<a class="chip ${s === stance ? "on" : ""}" href="${link(role, s)}">${s}</a>`).join("")}</div>
      <h2>論点（${tps.length}）</h2><div id="list"></div>`;
    view.innerHTML = html;
    $("#list").append(more(tps, (tp) => topicCard(tp), 25));
  } else {
    const ans = [];
    for (const id of k.threads) {
      const t = IDX.thread.get(id);
      for (const i of t.items) if (i[1] === "◎" && i[4] === name && (!role || i[3] === role)) ans.push([t, i]);
    }
    ans.sort((a, b) => byDateDesc({ _t: a[0] }, { _t: b[0] }));
    html += `<p class="note">この局の答弁には要約がありません。全文から抜き出して並べています。</p><h2>答弁（${ans.length}）</h2><div id="list"></div>`;
    view.innerHTML = html;
    $("#list").append(more(ans, ([t, i]) => {
      const m = IDX.meeting.get(t.meeting);
      return `<a class="card" href="#/t/${t.id}"><div class="meta">${date(m)}・${esc(m.label)}・${esc(askerLabel(t))}</div>
        <div class="ttl">${esc(i[3])}</div><div class="muted">${esc(i[5].slice(0, 90))}…</div></a>`;
    }, 25));
  }
}
function byDateDesc(a, b) {
  const A = IDX.meeting.get(a._t.meeting), B = IDX.meeting.get(b._t.meeting);
  return B.year - A.year || B.month - A.month || B.day - A.day;
}

function search(q) {
  setTab("search");
  const word = (q.get("q") || "").trim();
  const tag = q.get("tag") || "";
  const all = q.get("all") === "1" && COMMON.years.length > 1;
  const sets = all ? COMMON.years.map((y) => YEARS.get(y)) : [YEARS.get(CUR)];
  const topics = sets.flatMap((s) => s.idx.topics);
  const tags = all ? countBy(topics.flatMap((tp) => tp.tags || [])) : IDX.tags;
  const A = all ? "&all=1" : "";
  const url = (o) => "#/search?" + new URLSearchParams(o).toString();
  let html = `<h1>検索</h1>
    <form class="search" onsubmit="location.hash='#/search?q='+encodeURIComponent(this.q.value)+'${A}';return false;">
      <input name="q" type="search" value="${esc(word)}" placeholder="言葉で探す"><button>検索</button></form>
    ${COMMON.years.length > 1 ? `<div class="chips">
      <a class="chip ${all ? "" : "on"}" href="${url({ ...(word && { q: word }), ...(tag && { tag }) })}">${wareki(CUR)}だけ</a>
      <a class="chip ${all ? "on" : ""}" href="${url({ ...(word && { q: word }), ...(tag && { tag }), all: 1 })}">全部の年</a></div>` : ""}
    <div class="chips">${tags.slice(0, 30).map(([t]) => `<a class="chip ${t === tag ? "on" : ""}" href="#/search?tag=${enc(t)}${A}">${esc(t)}</a>`).join("")}</div>`;
  if (!word && !tag) { view.innerHTML = html + `<p class="muted">言葉を入れるか、テーマを選んでください。</p>`; return; }

  let tps = topics;
  if (tag) tps = tps.filter((tp) => (tp.tags || []).includes(tag));
  if (word) tps = tps.filter((tp) => [tp.title, tp.question, tp.answer, tp.question_full || "", tp.answer_full || "", ...(tp.promises || [])].some((s) => s.includes(word)));
  tps = tps.slice().sort(byDateDesc);

  const hits = [];
  if (word) {
    for (const s of sets) for (const t of s.data.threads) for (const i of t.items) if (i[5].includes(word)) hits.push([t, i]);
    hits.sort((a, b) => byDateDesc({ _t: a[0] }, { _t: b[0] }));
  }
  html += `<h2>要約の論点（${tps.length}）</h2><div id="r1"></div>`;
  if (word) html += `<h2>全文の発言（${hits.length}）</h2><p class="muted">要約のない局の答弁も、ここで探せます。</p><div id="r2"></div>`;
  view.innerHTML = html;
  $("#r1").append(more(tps, (tp) => topicCard(tp, { q: word }), 20, "m1"));
  if (word) $("#r2").append(more(hits, ([t, i]) => {
    const m = IDX.meeting.get(t.meeting);
    const who = i[1] === "◆" ? `${i[2]} 議員` : i[3];
    return `<a class="card" href="#/t/${t.id}"><div class="meta">${date(m)}・${esc(m.label)}</div>
      <div class="ttl">${esc(who)}</div><div>${snippet(i[5], word)}</div></a>`;
  }, 20, "m2"));
}

boot();
