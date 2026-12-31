/* 広島市議会 答弁ノート
 * データ: data.enc（共通：年の一覧・名簿）と data-<年>.enc（年ごと）。どれも合言葉で暗号化。
 *        確認用に data.json があれば、暗号化していない .json を読む。年のデータは選んだ年の分だけ読む。
 * 暗号: PBKDF2(SHA-256) で鍵を作り AES-GCM。中身は gzip した JSON。
 */
"use strict";

// 戻るボタン（.back）を上の帯のすぐ下に固定するため、帯の高さを CSS に渡す
(function watchTopHeight() {
  const set = () => {
    const top = document.querySelector(".top");
    if (top) document.documentElement.style.setProperty("--top-h", top.offsetHeight + "px");
  };
  if (window.ResizeObserver) {
    const start = () => { const t = document.querySelector(".top"); if (t) new ResizeObserver(set).observe(t); set(); };
    document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", start) : start();
  } else {
    window.addEventListener("resize", set); window.addEventListener("load", set);
  }
})();

const SUMMARY_KYOKU = ["市長・副市長", "道路交通局", "都市整備局", "財政局", "危機管理室", "企画総務局", "経済観光局", "市民局", "環境局", "下水道局", "水道局", "消防局", "こども未来局", "健康福祉局", "教育委員会"]; // 局の要約が済むたびに足す（2026-12-14 財政局・危機管理室・企画総務局、12-15 経済観光局、12-18 市民局、12-19 環境局・下水道局・水道局・消防局、12-22 こども未来局・健康福祉局、12-23 教育委員会）
const STANCES = ["実施する", "進める", "検討する", "注視する", "困難", "説明", "答えを控える"];
const KEY_STORE = "gikai-note-key";
const $ = (s) => document.querySelector(s);
const view = $("#view");

let D = null;              // 今の年のデータ（共通＋その年）
let IDX = {};              // 今の年の索引
let COMMON = null;         // 共通（years・meibo）
let KEY = null;            // 暗号化版の鍵（確認用の .json のときは null）
let PLAIN = false;         // 確認用の .json を読んでいるか
let HASH = {};             // 年ごとの .enc の指紋（data.enc の外側の h。2026-12-17）
let CUR = null;            // 議会・議案の画面で見ている年（西暦）
let LY = null;             // わたしの所属・局・議員の画面で見ている年（西暦か "all"＝全部の年）
let GY = "all";            // 議員×わたしの局（#/gk）で見ている年。開いたときは全部の年
let VY = null;             // 今の画面を作っている年（西暦か "all"）
const YEARS = new Map();   // 年 → {data, idx}（読み込んだ年だけ）
const ALL = { meeting: new Map(), thread: new Map() };  // 読み込んだ全部の年の会議・やりとり
const wareki = (y) => `令和${y - 2018}年`;

/* ---------- 数え係（2026-12-15）：合言葉を入れて開いたときに、この端末で1日1回だけ「+1」を送る ----------
 * 送るのは「今週はじめてか」「この端末をはじめて数えるか」と来た道（LINE など）だけ。名前や端末を見分ける番号は送らない。
 * ?count=off で、この端末を数えない（作者用）。?count=on で、また数える。?from=〇〇 は目印（チラシなど） */
const COUNT_URL = "https://shigikai-count.tsumiki-box.workers.dev/hit";
const COUNT_STORE = "gikai-note-count", COUNT_OFF = "gikai-note-count-off";
const COUNT_TAG = (() => {
  try {
    const p = new URLSearchParams(location.search), tag = p.get("from") || "", mode = p.get("count");
    if (tag || mode) {
      p.delete("from"); p.delete("count");
      history.replaceState(history.state, "", location.pathname + (p.toString() ? "?" + p : "") + location.hash);
    }
    if (mode === "off") localStorage.setItem(COUNT_OFF, "1");
    if (mode === "on") localStorage.removeItem(COUNT_OFF);
    if (mode === "off" || mode === "on") {
      document.addEventListener("DOMContentLoaded", () => {
        const d = document.createElement("div");
        d.textContent = mode === "off" ? "この端末は、今後数えません" : "この端末を、また数えるようにしました";
        d.style.cssText = "position:fixed;left:12px;right:12px;bottom:80px;z-index:9999;padding:14px 16px;border-radius:10px;background:#22201C;color:#fff;font-size:15px;text-align:center";
        document.body.appendChild(d);
        setTimeout(() => d.remove(), 6000);
      });
    }
    return tag;
  } catch (e) { return ""; }
})();
function countHit() {
  try {
    if (localStorage.getItem(COUNT_OFF)) return;
    const now = new Date(Date.now() + 9 * 3600e3); // 日本時間
    const day = now.toISOString().slice(0, 10);
    const mon = new Date(now.getTime() - ((now.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
    const s = JSON.parse(localStorage.getItem(COUNT_STORE) || "null");
    if (s && s.d === day) return;
    let ref = ""; try { ref = new URL(document.referrer).hostname; if (ref === location.hostname) ref = ""; } catch (e) {}
    localStorage.setItem(COUNT_STORE, JSON.stringify({ d: day, w: mon }));
    navigator.sendBeacon(COUNT_URL, new Blob([JSON.stringify({ c: s ? 0 : 1, w: s && s.w === mon ? 0 : 1, t: COUNT_TAG, r: ref })], { type: "text/plain" }));
  } catch (e) { /* 数えられなくても使える */ }
}
/* よく見られたページ（2026-12-25）：開いた画面の名前だけを、この端末で1画面1日1回送る（保育園マップ・ゴミナビと同じ数え方）。
 * 送るのは画面の住所と見出しだけ。検索した言葉・保存の中身・わたしの所属がどこかは送らない（決まった名前だけ）。ホームは数えない（開いた人数と同じになるため） */
const PAGE_URL = COUNT_URL.replace(/hit$/, "page"), PAGE_STORE = "gikai-note-pages";
const PAGE_FIXED = { kaigi: "議会の一覧", gian: "議案の一覧", giin: "議員の一覧", toben: "局ごとの答弁", rank: "答弁数ランキング", search: "検索",
  fav: "保存した答弁", my: "わたしの所属", gk: "わたしの所属（議員が聞いたこと）", cal: "議会カレンダー", oshirase: "お知らせ", guide: "使い方" };
function pageOf(p0, p1, p2, q) {   // [住所, 見出し]。見つからない画面は null
  const day = (m) => `${m.year}/${m.month}/${m.day}`;
  if (p0 === "t") {
    const t = IDX.thread.get(p1) || IDX.thread.get(ALIAS.get(p1)), m = t && IDX.meeting.get(t.meeting);
    return m ? [`t/${t.id}`, `${t.asker ? `${t.asker}議員のやりとり` : t.head ? t.head.ttl : "市の説明・報告"}（${day(m)} ${m.label}）`] : null;
  }
  if (p0 === "m") { const m = IDX.meeting.get(p1); return m ? [`m/${m.id}`, `${m.label}（${day(m)}）`] : null; }
  if (p0 === "g") return IDX.meibo.has(p1) || IDX.ninki.has(p1) || IDX.byAsker.has(p1) ? [`g/${p1}`, `${p1}議員`] : null;
  if (p0 === "k") return IDX.kyoku.has(p1) ? [`k/${p1}`, `${p1}の答弁`] : null;
  if (p0 === "iin") return COMMON.themes?.[p1] ? [`iin/${p1}`, `${p1}（テーマ別）`] : null;
  if (p0 === "kaiha") return ["kaiha", "会派から見る"];
  const sid = p0 === "gi" ? p1 : p0 === "gian" ? q.get("s") : "", s = sid && (D.giketsu || []).find((x) => x.id === sid);
  if (p0 === "gi") { const it = s && s.items[+p2]; return it ? [`gi/${sid}/${+p2}`, `議案：${it.title}`] : null; }
  if (s) return [`gian/${sid}`, `議案：${s.title}`];
  return Object.hasOwn(PAGE_FIXED, p0) ? [p0, PAGE_FIXED[p0]] : null;
}
function countPage(p0, p1, p2, q) {
  try {
    if (PLAIN || !p0 || localStorage.getItem(COUNT_OFF)) return;
    const pg = pageOf(p0, p1, p2, q);
    if (!pg) return;
    const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 日本時間
    let s = JSON.parse(localStorage.getItem(PAGE_STORE) || "null");
    if (!s || s.d !== day) s = { d: day, p: [] };
    if (s.p.includes(pg[0])) return;
    s.p.push(pg[0]);
    localStorage.setItem(PAGE_STORE, JSON.stringify(s));
    navigator.sendBeacon(PAGE_URL, new Blob([JSON.stringify({ p: pg[0], n: pg[1].slice(0, 80) })], { type: "text/plain" }));
  } catch (e) { /* 数えられなくても使える */ }
}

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
  try { return await decrypt(await fetchEnc(name), KEY); } catch (e) {
    if (!HASH[name]) throw e;
    // 取っておいた分が読めなかったときは、捨ててネットから1回だけ取り直す（2026-12-17 点検の指摘）
    const cache = await openEncCache();
    if (cache) { try { await cache.delete(`${name}.enc?h=${HASH[name]}`); } catch (e2) { /* そのまま */ } }
    return decrypt(await fetchEnc(name, true), KEY);
  }
}

// 鍵つきの年のデータを読む（2026-12-17 本人の希望。開くのが遅いため）。
// data.enc の外側に年ごとの指紋（h）があれば、同じ指紋の分を端末に取っておき（Cache Storage）、次からは通信せずに使う。
// 取っておくのは、届いた中身の指紋が合ったものだけ（公開の直後に古いファイルが届いても取っておかない）。
// 指紋がない・Cache Storage が使えないときは、毎回サーバーに「変わったか」を聞く（no-cache）
const ENC_CACHE = "gikai-note-enc";
async function sha16(buf) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function openEncCache() {
  try { return "caches" in window ? await caches.open(ENC_CACHE) : null; } catch (e) { return null; }
}
// 今の指紋と合わない分（公開で変わった年・一覧から消えた年）を端末から消す（2026-12-17 点検の指摘）
async function pruneEncCache() {
  const cache = await openEncCache();
  if (!cache) return;
  try {
    for (const req of await cache.keys()) {
      const u = new URL(req.url);
      const name = u.pathname.split("/").pop().replace(/\.enc$/, "");
      if (HASH[name] !== u.searchParams.get("h")) await cache.delete(req);
    }
  } catch (e) { /* 消せなくても使える */ }
}
async function fetchEnc(name, fresh) {
  const h = HASH[name];
  const cache = h ? await openEncCache() : null;
  const url = h ? `${name}.enc?h=${h}` : `${name}.enc`;
  if (cache && !fresh) {
    try {
      const hit = await cache.match(url);
      if (hit) return JSON.parse(await hit.text());
    } catch (e) { /* 取っておいた分が読めなければ取り直す */ }
  }
  const r = await fetch(url, { cache: "no-cache" });
  if (!r.ok) throw new Error(name);
  const buf = await r.arrayBuffer();
  if (cache && (await sha16(buf)) === h) {
    try {
      // 同じ年の古い指紋の分は消す（端末の容量をふくらませない）
      for (const req of await cache.keys()) {
        const u = new URL(req.url);
        if (u.pathname.endsWith(`/${name}.enc`) && u.searchParams.get("h") !== h) await cache.delete(req);
      }
      await cache.put(url, new Response(buf));
    } catch (e) { /* 取っておけなくても使える */ }
  }
  return JSON.parse(new TextDecoder().decode(buf));
}

async function boot() {
  // 確認用（暗号化していないデータ）
  try {
    const r = await fetch("data.json", { cache: "no-store" });
    if (r.ok) { PLAIN = true; start(await r.json()); return; }
  } catch (e) { /* なければ暗号化版へ */ }

  // 通信できないときに「読み込み中…」のまま止まらないように（2026-12-21 点検）
  let enc;
  try {
    const r = await fetch("data.enc", { cache: "no-cache" });
    if (!r.ok) { $("#loading").textContent = "データが見つかりません。"; return; }
    enc = await r.json();
  } catch (e) {
    $("#loading").innerHTML = `データを読めませんでした。<br><a href="#" onclick="location.reload();return false;">もう一度読む</a>`;
    return;
  }
  HASH = enc.h && typeof enc.h === "object" ? enc.h : {};
  pruneEncCache();   // 待たずに裏で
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
  // 開いたときは、いつもいちばん新しい年から（2026-12-23。前は最後に見た年を覚えていたが、右上の年をなくしたので気づけなくなるため）
  localStorage.removeItem("gikai-note-year");
  LY = COMMON.years[0];
  try { await useYear(COMMON.years[0]); } catch (e) { view.innerHTML = `<p class="loading">データを読めませんでした。</p>`; return; }
  $("#tabs").hidden = false;
  initQs();
  if (!PLAIN) countHit(); // 確認用の画面では数えない
  initYougo();
  window.addEventListener("hashchange", route);
  route();
}

// 年のデータを読んで（まだなら）、その年を「今の年」にする
// 読み込み中の年は、もう一度頼まれても同じ読み込みを待つ（同じ年を2回同時に取らない。2026-12-17 点検の指摘）
const LOADING = new Map();
function loadYear(y) {
  if (YEARS.has(y)) return Promise.resolve(YEARS.get(y));
  if (!LOADING.has(y)) LOADING.set(y, (async () => {
    const data = await fetchData(`data-${y}`);
    const entry = { data, idx: buildIndex(data) };
    YEARS.set(y, entry);
    favSokuho(entry.idx);   // 正式に差し替わった速報の保存を付け替える（2026-12-21）
    return entry;
  })().finally(() => LOADING.delete(y)));
  return LOADING.get(y);
}
// 画面を作るときに使う年のデータ（D・IDX）を、その年のものにする。CUR（見ている年）は変えない
function viewYear(y) {
  VY = y;
  if (y === "all") { D = COMMON; IDX = allIndex(); return; }
  const e = YEARS.get(y);
  if (!e || IDX === e.idx) return;
  D = { ...COMMON, ...e.data };
  IDX = e.idx;
}
// 全部の年をまとめた索引（わたしの所属・局・議員の「全部の年」。2026-12-23）。全部の年を読んだあとに1回だけ作る
let ALL_IDX = null;
function allIndex() {
  if (ALL_IDX) return ALL_IDX;
  const xs = COMMON.years.map((y) => YEARS.get(y).idx);
  const byAsker = new Map(), kyoku = new Map();
  for (const x of xs) {
    for (const [a, ts] of x.byAsker) byAsker.set(a, [...(byAsker.get(a) || []), ...ts]);
    for (const [k, v] of x.kyoku) {
      if (!kyoku.has(k)) kyoku.set(k, { roles: new Map(), threads: new Set(), answers: 0 });
      const o = kyoku.get(k);
      for (const [r, n] of v.roles) o.roles.set(r, (o.roles.get(r) || 0) + n);
      for (const id of v.threads) o.threads.add(id);
      o.answers += v.answers;
    }
  }
  const topics = xs.flatMap((x) => x.topics);
  return ALL_IDX = { ...xs[0], topics, byAsker, kyoku, tags: countBy(topics.flatMap((tp) => tp.tags || [])), sumYear: xs.every((x) => x.sumYear) };
}
// 年のボタン（2026-12-23 本人が見本 site/mihon/nen-kirikae.jpg の案Bを選んだ。前は右上の年の欄）。
// 議会・議案・会派は年を1つ（CUR）、わたしの所属・局・議員は「全部の年」も（LY）
const yName = () => VY === "all" ? "全部の年" : wareki(VY);
function yearChips(list, v0 = "LY") {
  if (COMMON.years.length < 2) return "";
  const b = (v, label) => `<button type="button" class="chip ${VY === v ? "on" : ""}" onclick="${list ? `${v0}=${v === "all" ? "'all'" : v};route()` : `changeYear(${v})`}">${label}</button>`;
  return `<div class="chips ych">${list ? b("all", "全部の年") : ""}${COMMON.years.map((y, k) => b(y, k ? wareki(y).replace("令和", "") : wareki(y))).join("")}</div>`;
}
async function useYear(y) {
  if (!YEARS.has(y)) view.innerHTML = `<p class="loading">${wareki(y)}を読み込み中…</p>`;
  const e = await loadYear(y);
  CUR = y;
  viewYear(y);
}
async function changeYear(y) {
  // 読めなかったとき「読み込み中…」のまま止まらないように（2026-12-17 点検の指摘）
  try { await useYear(y); } catch (e) {
    view.innerHTML = `<p class="loading">データを読めませんでした。</p>`;
    return;
  }
  route();   // 年のボタンは一覧（議会・議案・会派）にしか出さないので、同じ画面を出し直すだけでよい
}
// まだ読んでいない年を順に読む。onStep(読み終えた数, 読む数, これから読む年) で進み具合を知らせる
async function loadAllYears(onStep) {
  const need = COMMON.years.filter((y) => !YEARS.has(y));
  for (let k = 0; k < need.length; k++) {
    if (onStep) onStep(k, need.length, need[k]);
    await loadYear(need[k]);
  }
}

/* ---------- 索引 ---------- */
// 委員長報告・決議案の説明など、議員の発言なのに会議録の印が「◎」（答弁）のもの（5年で48件）は、
// 答弁ではなく真ん中の普通の発言（○）にする。☆も付かず、局の答弁にも数えない（2026-12-10 本人の希望）
function fixMemberMarks(data) {
  // 決算特別委員会の分科会の「主査」（進行役の議員。令和6年に35回）も同じ（2026-12-10）
  const fix = (i) => { if (i[1] === "◎" && (i[3] === "議員" || i[3] === "主査")) i[1] = "○"; };
  for (const t of data.threads) t.items.forEach(fix);
  for (const m of data.meetings) (m.speeches || []).forEach(fix);
}
const ALIAS = new Map();   // 消えた番号 → 足した先のやりとりの番号（保存やリンクの古い番号でも開けるように）
const SOKU = { t: new Map(), s: new Map(), o: new Map() };   // 正式に差し替わった速報の番号 → 正式の番号（2026-12-21）
function buildIndex(data) {
  fixMemberMarks(data);
  const IDX = {};
  for (const m of data.meetings) ALL.meeting.set(m.id, m);
  for (const t of data.threads) ALL.thread.set(t.id, t);
  for (const [a, b] of Object.entries(data.alias || {})) ALIAS.set(a, b);   // 前の質問に足した答弁の古い番号（2026-12-11）
  // 速報→正式の引き継ぎ（2026-12-21。scripts/sokuho/hikitsugi.py）。t：やりとり　s：答弁（やりとり~発言番号）　o：会議
  const sa = data.sokuho_alias || {};
  for (const [a, b] of Object.entries(sa.t || {})) SOKU.t.set(a, b);
  for (const [a, b] of Object.entries(sa.s || {})) SOKU.s.set(a, b);
  for (const [a, b] of Object.entries(sa.o || {})) SOKU.o.set(a, b);
  IDX.meeting = ALL.meeting;   // 会議・やりとりは、どの年のものでも引けるようにする（年をまたぐ検索のため）
  IDX.thread = ALL.thread;
  IDX.topics = [];
  IDX.byAsker = new Map();
  IDX.kyoku = new Map();   // 局 → {roles: Map(役職→回数), threads:Set, answers:回数}
  // 全文の答弁の役職（全角・半角をそろえた形）。要約の答えた人の書き方を、これに合わせる（絞り込みで全文とつなぐため）
  const roleSet = new Set(data.threads.flatMap((t) => t.items.filter((i) => i[1] === "◎").map((i) => nfkc(i[3]))));
  // 役職 → その年にいちばん多く答えた局（要約の答えた人の局が、同じやりとりの全文で分からないときに使う）
  const roleTop = new Map();
  { const c = new Map();
    for (const t of data.threads) for (const i of t.items) if (i[1] === "◎" && skKyoku(i[4])) { const r = nfkc(i[3]), k = r + "|" + i[4]; c.set(k, (c.get(k) || 0) + 1); }
    for (const [k, n] of [...c].sort((a, b) => b[1] - a[1])) { const [r, ky] = k.split("|"); if (!roleTop.has(r)) roleTop.set(r, ky); } }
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
      // 要約の答えた人に名字がついているもの（例「門出（路線バス・生活交通担当課長）」、令和4・6・8年の要約に12種）は役職にまとめる（2026-12-19 本人了承）
      // あわせて、全角・半角をそろえ、全文の役職にない「企画総務局政策企画課長」のような局名つきは、全文にある「政策企画課長」にする（4種）
      if (tp.answerer) tp.answerer = tp.answerer.split("、").map(awNorm(roleSet)).join("、");
      // 絞り込みで局ごとに分けるための「局|役職」（同じやりとりの全文で答えた局、なければその年にいちばん多い局。2026-12-19）
      tp._rk = tp.answerer ? tp.answerer.split("、").map((r) => skKey(t.items.find((i) => i[1] === "◎" && nfkc(i[3]) === r && skKyoku(i[4]))?.[4] || roleTop.get(r) || "", r)) : [];
      tp._kyokuAll = [...new Set((tp.refs || []).map((r) => seqKyoku.get(r)).filter(Boolean))];
      tp._kyoku = tp._kyokuAll.filter((k) => SUMMARY_KYOKU.includes(k));
      tp._stances = (tp.stance || "").split("／").map((s) => s.trim());
      IDX.topics.push(tp);
    });
  }
  IDX.tags = countBy(IDX.topics.flatMap((tp) => tp.tags || []));
  IDX.meibo = new Map(COMMON.meibo.members.map((g) => [g.name, g]));
  // 任期ごとの名簿（新しい任期が先）。名前 → [{n: 任期, g: その任期での議員}]
  IDX.ninki = new Map();
  for (const n of COMMON.ninki || []) for (const g of n.members) {
    if (!IDX.ninki.has(g.name)) IDX.ninki.set(g.name, []);
    IDX.ninki.get(g.name).push({ n, g });
  }
  // 要約のある年か（2026-12-11）：市長・副市長か道路交通局が答えた質疑の半分以上に要約があれば「要約のある年」。
  // 令和4年は答弁のつなぎ直しで8件だけ要約があるが、ほかは要約がないので「要約のない年」として全文から拾う
  const target = data.threads.filter((t) => t.type === "質疑" && (t.kyokus || []).some((k) => k === "市長・副市長" || k === "道路交通局"));
  IDX.sumYear = target.length > 0 && target.filter((t) => t.topics.length).length * 2 >= target.length;
  return IDX;
}
const ninkiLabel = (n) => n.id.replace("-", "〜") + "年";
// 任期での区・会派（「2019〜2023年・東区・自民党・市民クラブ」など）
const ninkiSub = ({ n, g }, withLabel = true) => [withLabel ? ninkiLabel(n) : "", g.ku, g.kaiha].filter(Boolean).join("・");
// 任期の途中から・途中までの添え書き（補欠選挙で入った人・途中で退任した人）
const ninkiMid = (g) => (g.kara ? `・任期の途中から（${g.kara}〜）` : "") + (g.made ? `・任期の途中で退任（${g.made}）` : "");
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
  sheet.id = "yg"; sheet.className = "sheet";
  sheet.hidden = true;
  sheet.innerHTML = `<div class="yg-back"></div><section class="yg-sheet" role="dialog" aria-modal="true" aria-labelledby="ygTitle">
    <button class="yg-close" type="button" aria-label="閉じる">×</button><div class="yg-body"></div></section>`;
  document.body.append(sheet);
  sheet.querySelector(".yg-back").onclick = closeTerm;
  sheet.querySelector(".yg-close").onclick = closeTerm;
  sheetSwipe(sheet, closeTerm);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeTerm(); closeFav(); } });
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
  if (!YG) return escT(s);
  let out = "", last = 0;
  for (const m of s.matchAll(YG.re)) {
    const t = YG.byWord.get(m[0]);
    if (seen.has(t.term)) continue;
    seen.add(t.term);
    out += escT(s.slice(last, m.index)) + termBtn(t.term, m[0]);
    last = m.index + m[0].length;
  }
  return out + escT(s.slice(last));
}
function termBtn(term, label = term) {
  return `<button type="button" class="term" data-t="${esc(term)}">${escT(label)}</button>`;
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
// 下からせり上がる画面（用語の説明・保存）を、指で下へ払っても閉じられるようにする（2026-12-17 本人の希望）。
// 上の取っ手の辺りから、または中身がいちばん上のときに下へ引くと一緒に下がり、たくさん引くか素早く払えば閉じる。少しなら元に戻る。
// 中身を読み進めているとき（いちばん上でないとき）に始めた指の動きは、ふつうのスクロールのまま
function sheetSwipe(box, close) {
  const sh = box.querySelector(".yg-sheet"), body = box.querySelector(".yg-body"), back = box.querySelector(".yg-back");
  let st = null;   // 指を置いたときの様子
  const reset = () => { sh.style.transition = sh.style.transform = back.style.transition = back.style.opacity = ""; };
  sh.addEventListener("touchstart", (e) => {
    if (st && st.drag) return;   // 引いている途中で2本目の指が触れても、そのまま続ける
    if (e.touches.length !== 1 || e.target.closest("input, textarea, select")) { st = null; return; }
    const t = e.touches[0];
    const onTop = !body.contains(e.target) || t.clientY < body.getBoundingClientRect().top;   // 取っ手・×の辺り（中身より上）
    st = { x: t.clientX, y: t.clientY, ok: onTop || body.scrollTop < 1, drag: false, dy: 0, pts: [[e.timeStamp, 0]] };
  }, { passive: true });
  sh.addEventListener("touchmove", (e) => {
    if (!st || !st.ok) return;
    const t = e.touches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (!st.drag) {
      if (dy <= 0 || Math.abs(dx) > dy) { if (Math.abs(dx) >= 8 || dy <= -8) st.ok = false; return; }   // 上へ・横への動きは、ふつうのスクロールに任せる
      if (!e.cancelable) { st.ok = false; return; }   // ブラウザが先にスクロールを始めたときは任せる
      e.preventDefault();   // 下向きなら、動き始めのわずかな間もページを動かさない（引っ張って読み直すのも防ぐ）
      if (dy < 8) return;
      st.drag = true;
      sh.style.transition = back.style.transition = "none";
    }
    e.preventDefault();   // 引いている間は、中身のスクロールやページの読み直しをさせない
    const ny = st.dy = Math.max(0, dy);
    st.pts.push([e.timeStamp, ny]);
    while (st.pts.length > 2 && e.timeStamp - st.pts[1][0] > 100) st.pts.shift();   // 直近0.1秒ぶんだけ残して、払う速さを測る
    sh.style.transform = `translateY(${ny}px)`;
    back.style.opacity = String(Math.max(0, 1 - ny / sh.offsetHeight));
  }, { passive: false });
  sh.addEventListener("touchend", (e) => {
    if (!st || e.touches.length) return;   // 指がまだ残っているうちは決めない
    const s = st; st = null;
    if (!s.drag) return;
    const [t0, y0] = s.pts[0], v = (s.dy - y0) / Math.max(16, e.timeStamp - t0);   // 1ミリ秒あたりの px
    const shut = s.dy > Math.min(140, sh.offsetHeight * 0.3) || (v > 0.5 && s.dy > 30);
    reset();   // ここで transform を外すと、CSS の動きで今の位置から閉じる（または元へ戻る）
    if (shut) close();
  });
  sh.addEventListener("touchcancel", () => { st = null; reset(); });   // 電話などで指の動きが取り上げられたら、元へ戻すだけ
}
function closeTerm() {
  const box = $("#yg");
  if (!box || box.hidden) return;
  box.classList.remove("open");
  setTimeout(() => { box.hidden = true; }, 200);
}
// 議会の1年の流れ（議会タブの上。ふだんはたたんでおく）
// 2026-12-28 本人が案B「4つの山」を選んだ：上に12か月の帯、定例会4つを番号つきのカード、あいだの月は枠に。見本 site/mihon/nenpyo-yama.html。中身は data/yougo.json の nenpyo_yama
function nenpyoHTML(open) {
  const y = COMMON.yougo;
  const n = y && y.nenpyo_yama;
  if (!n) return "";
  const seen = new Set();
  const now = new Date().getMonth() + 1;
  const ima = (ms) => (ms || []).includes(now) ? `<span class="ny-ima">いま</span>` : "";
  const OBI = { t: "定例会", y: "予算・決算の委員会", q: "閉会中の委員会", h: "初会合" };
  const obi = `<div class="ny-obi" aria-hidden="true">${(n.obi || []).map((k, i) => `<div class="ny-${esc(k)}${i + 1 === now ? " ny-cur" : ""}"><i></i>${i + 1}</div>`).join("")}</div>
    <div class="ny-leg">${Object.entries(OBI).map(([k, t]) => `<span><i class="ny-${k}"></i>${t}</span>`).join("")}</div>`;
  let no = 0;
  const bloc = (n.bloc || []).map((b) => {
    if (b.kind === "yama") {
      no++;
      const li = (b.steps || []).map(([w, sub, bold]) => `<li${bold ? ` class="ny-goal"` : ""}>${tl(w, seen)}${sub ? `<span class="ny-w">${tl(sub, seen)}</span>` : ""}</li>`).join("");
      return `<section class="ny-yama ny-${esc(b.iro)}"><div class="ny-hd"><span class="ny-no">${no}</span><div class="ny-mh">${tl(b.midashi, seen)}${ima(b.m)}${b.sub ? `<small>${tl(b.sub, seen)}</small>` : ""}</div></div><ol>${li}</ol></section>`;
    }
    return `<div class="ny-aida${b.sen === "ten" ? " ny-ten" : ""}">${(b.lines || []).map(([h, t, k], i) =>
      `<p><b>${esc(h)}</b>${i === 0 ? ima(b.m) : ""}　${tl(t, seen)}${k ? `<small>（${tl(k, seen)}）</small>` : ""}</p>`).join("")}</div>`;
  }).join("");
  return `<details class="ny gflow" id="nenpyo" ${open ? "open" : ""}><summary>議会の1年の流れ</summary>
    ${obi}${bloc}
    <p class="muted">${esc(y.nenpyo_note || "")} 点線の下線が付いた言葉は、押すと説明が出ます。</p></details>`;
}

/* ---------- 部品 ---------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const enc = encodeURIComponent;
// 表示のときだけ、全角の英字・数字を半角にそろえる（ＩＣＯＣＡ→ICOCA、４号線→4号線）。英数字にはさまれた全角の空白も半角に
const hw = (s) => String(s ?? "")
  .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/([A-Za-z0-9])　(?=[A-Za-z0-9])/g, "$1 ");
const escT = (s) => esc(hw(s));   // 本文の文字（属性には使わない）
function date(m) { return `${m.year}年${m.month}月${m.day}日`; }
// 「説明」は全項目の約半分に付いて、ほかの姿勢が目立たないので出さない（2026-12-23 本人了承。局の画面の「答弁の姿勢」では今までどおり選べる）
function stanceBadges(stance) {
  return (stance || "").split("／").filter((s) => s.trim() && s.trim() !== "説明").map((s) => {
    const base = STANCES.find((x) => s.trim().startsWith(x)) || "説明";
    return `<span class="stance st-${base}">${esc(s.trim())}</span>`;
  }).join(" ");
}
/* ---------- 検索の言葉 ----------
 * 会議録の英数字は全角（ＩＣＯＣＡ、ＭＯＢＩＲＹ　ＤＡＹＳ）。全角・半角、大文字・小文字の違いをそろえてから探す。
 * fold は文字数を変えない（見つかった位置をそのまま元の文に使えるように）。
 */
const fold = (s) => String(s ?? "")
  .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/　/g, " ")
  .replace(/[A-Z]/g, (c) => c.toLowerCase());
// 同じ言葉の別の書き方（表記ゆれ）。どれか1つで探すと、組の全部を探す。足すときは、ふさわしい所に1行足す（2026-12-18 広げた）
// 入れるのは「書き方」だけ。平和記念公園と平和公園、路面電車と広電のような「別の言い方」は、当たりが広がりすぎるので入れない（入れるなら本人に聞く）
// 入れないもの：ぜひ/是非（是非は「よしあし」の意味もある）、ダイヤ/ダイア（オープンダイアローグに当たる）、モニタ（モニタリングに当たる）、メモリ（メモリアルに当たる）、
// ふるさと/故郷（ふるさと納税に当たる）、さらに/更に・すでに/既に などの副詞（言葉で探すことがなく、「変更に」が「変さらに」になるなど変な形を作る）
// マイナンバーカード/マイナカードは略した呼び名だが、本人に見せた一覧に入っていたので入れた
const SEARCH_ALIASES = [
  // 交通系ICカード・アプリの名前
  ["ICOCA", "イコカ"],
  ["MOBIRY DAYS", "MOBIRYDAYS", "モビリーデイズ", "モビリデイズ", "モビリーデーズ"],
  ["PASPY", "パスピー"],
  ["Suica", "スイカ"],
  ["ピースウイング", "ピースウィング"],
  ["マイナンバーカード", "マイナカード"],
  ["アストラムライン", "アストラム"],   // 略した呼び名だが、要約の見出しに34件あるので入れた（2026-12-23 本人了承）
  // 漢字・ひらがな・カタカナ
  ["子ども", "子供", "こども"],
  ["障害", "障がい", "障碍"],
  ["まちづくり", "街づくり", "町づくり", "まち作り"],
  ["まちなか", "街なか"],
  ["一人一人", "一人ひとり", "ひとりひとり"],
  ["にぎわい", "賑わい"], ["にぎわう", "賑わう"],
  ["つながり", "繋がり"], ["つながる", "繋がる"],
  ["ふれあい", "触れ合い"],
  ["いきいき", "生き生き"],
  ["くらし", "暮らし"],
  ["ねらい", "狙い"],
  ["かかわり", "関わり", "係わり"], ["かかわる", "関わる", "係わる"],
  ["ごみ", "ゴミ"],
  ["いじめ", "イジメ"],
  ["ひきこもり", "引きこもり", "引き籠もり", "引き籠り"],
  ["たばこ", "タバコ", "煙草"],
  ["がん検診", "ガン検診", "癌検診"],
  ["分かりやすい", "わかりやすい", "分かり易い"],
  ["取りまとめ", "とりまとめ", "取り纏め", "取まとめ"],
  // 数え方・年号
  ["箇所", "か所", "カ所", "ヶ所", "ケ所", "ヵ所"],
  ["か月", "カ月", "ヶ月", "ケ月", "ヵ月", "箇月"],
  ["令和元年", "令和1年"],
  // 送りがな
  ["取組", "取組み", "取り組み"], ["取り組む", "取組む"], ["取り組んで", "取組んで"], ["取り組んだ", "取組んだ"],
  ["申込", "申込み", "申し込み"], ["申し込む", "申込む"],
  ["申し出", "申出"], ["申し入れ", "申入れ"],
  ["問合せ", "問合わせ", "問い合わせ"],
  ["打合せ", "打合わせ", "打ち合わせ"],
  ["話合い", "話し合い"],
  ["取扱い", "取扱", "取り扱い"], ["取り扱う", "取扱う"],
  ["引き続き", "引続き"],
  ["受付", "受付け", "受け付け"],
  ["受け入れ", "受入れ", "受入"],
  ["手続", "手続き"],
  ["届出", "届け出"],
  ["締切", "締切り", "締め切り"],
  ["見積り", "見積もり", "見積"],
  ["乗換", "乗換え", "乗り換え"],
  ["乗継", "乗継ぎ", "乗り継ぎ"],
  ["乗合", "乗合い", "乗り合い"],
  ["乗り入れ", "乗入れ", "乗入"],
  ["乗り場", "乗場"],
  ["乗り降り", "乗降り"],
  ["待合", "待合い", "待ち合い"],
  ["割引", "割引き", "割り引き"],
  ["売上", "売上げ", "売り上げ"],
  ["貸付", "貸付け", "貸し付け"],
  ["繰越", "繰越し", "繰り越し"],
  ["払戻し", "払い戻し", "払戻"],
  ["積立", "積立て", "積み立て"],
  ["振込", "振込み", "振り込み"],
  ["振り返り", "振返り"],
  ["働きかけ", "働き掛け"],
  ["呼びかけ", "呼び掛け"],
  ["立ち上げ", "立上げ"],
  ["立ち退き", "立退き"],
  ["建て替え", "建替え", "建替"],
  ["取り壊し", "取壊し"],
  ["引き上げ", "引上げ"], ["引き下げ", "引下げ"], ["引き渡し", "引渡し"],
  ["引き継ぎ", "引継ぎ", "引継"], ["引き継ぐ", "引継ぐ"],
  ["差し押さえ", "差押え", "差押"],
  ["切り替え", "切替え", "切替"],
  ["入れ替え", "入替え", "入替"],
  ["置き換え", "置換え"],
  ["繰り返し", "繰返し"],
  // カタカナの書き方（のばす音・ウォ／ウオ など）
  ["コミュニティ", "コミュニティー"],
  ["セキュリティ", "セキュリティー"],
  ["アクセシビリティ", "アクセシビリティー"],
  ["ファシリティ", "ファシリティー"],
  ["コンピュータ", "コンピューター"],
  ["サーバ", "サーバー"],
  ["ユーザ", "ユーザー"],
  ["プリンタ", "プリンター"],
  ["カテゴリ", "カテゴリー"],
  ["ライブラリ", "ライブラリー"],
  ["エレベーター", "エレベータ"],
  ["エスカレーター", "エスカレータ"],
  ["コーディネーター", "コーディネータ"],
  ["マネージャー", "マネジャー"],
  ["マネジメント", "マネージメント"],
  ["インターフェース", "インタフェース", "インターフェイス"],
  ["ウォーカブル", "ウオーカブル"],
  ["ウォーキング", "ウオーキング"],
  ["ウォーターフロント", "ウオーターフロント"],
  ["ウェブ", "ウエブ", "WEB"],
  ["ソフトウェア", "ソフトウエア"],
  ["ハードウェア", "ハードウエア"],
  ["ウイルス", "ウィルス"],
  ["Wi-Fi", "WiFi", "ワイファイ"],
  ["ビジョン", "ヴィジョン"],
  ["デジタル", "ディジタル"],
  ["アイデア", "アイディア"],
  ["シミュレーション", "シュミレーション"],
];
const ALIAS_MAP = new Map();
for (const g of SEARCH_ALIASES) for (const w of g) ALIAS_MAP.set(fold(w), g);
const ALIAS_KEYS = [...ALIAS_MAP.keys()].sort((a, b) => b.length - a.length);
// 1つの言葉の書き方の候補（2026-12-18）。言葉の中に組の言葉があれば、組のほかの書き方に置きかえた形も足す
// 「子ども食堂」→ 子ども食堂・子供食堂・こども食堂。長い組の言葉から先に合わせる（取組み は 取組 より先）。
// 返すのは組の元の書き方（表示用）。探すときは fold する。候補が増えすぎないよう 32 までにする
function expandWord(w) {
  let outs = [""];
  for (let i = 0; i < w.length;) {
    const k = ALIAS_KEYS.find((x) => w.startsWith(x, i));
    let alts = k ? ALIAS_MAP.get(k) : [w[i]];
    if (k && outs.length * alts.length > 32) alts = [k];
    outs = outs.flatMap((o) => alts.map((a) => o + a));
    i += k ? k.length : 1;
  }
  const seen = new Set(), res = [];
  for (const o of outs) { const f = fold(o); if (!seen.has(f)) { seen.add(f); res.push(o); } }
  return res;
}
// スペースで区切った言葉ごとの組（2026-12-12）。「アストラ　山路」→ [[アストラ],[山路]]。組の全部に当てはまるものだけ出す（かつ）。
// 1つの組の中は言いかえ（どれか1つでよい）。言いかえ自体にスペースがあるもの（MOBIRY DAYS）は、全体が言いかえに当たれば区切らない
// 置きかえで足した書き方が、名前の一部のときは当たりにしない（2026-12-18 本人「外して」）。
// 「子ども」「子供」で探したとき、こども図書館・認定こども園・こども未来局などに当たって、子どもの施策の答弁が埋もれるため。
// 本人が「こども」と打ったときは外さない。「子ども図書館」のように名前そのものを探したときも外さない
// 施設・役所・委員会の名前だけを入れる。こども医療費・こども療育センター・こども家庭センターなど子どもの施策そのものは入れない
const ALIAS_SKIP = Object.fromEntries(Object.entries({
  "こども": ["こども図書館", "こども文化科学館", "こども科学館", "こども本の森", "こどもと青少年のエリア", "こども村", "こどもエコクラブ",
    "こども園", "こども未来局", "こども未来調整課", "こども青少年支援部", "こども家庭庁", "こども家庭相談コーナー", "こども・家庭支援課",
    "こども文教", "こどもゾーン"],
}).map(([m, ns]) => [fold(m), ns.map(fold)]));
// 言葉 w から置きかえで作った形 v のうち、外す名前があるもの → { m: 置きかえた書き方, names }
// others は同じ検索のほかの言葉。「子ども 図書館」なら こども図書館 を探していると見て、図書館を含む名前は外さない
function skipOf(w, v, others = []) {
  for (const [m, names] of Object.entries(ALIAS_SKIP)) {
    if (!v.includes(m) || w.includes(m)) continue;
    const ns = names.filter((n) => !v.includes(n) && !(n.includes(v) && v.length > m.length) && !others.some((o) => o && n.includes(o)));
    if (ns.length) return { m, names: ns };
  }
  return null;
}
// 文 f の i にある t が、外す名前の中にすっぽり入っているか（名前の前後にはみ出す当たりは外さない）
function inName(f, i, t, sk) {
  const c = i + t.indexOf(sk.m);
  return sk.names.some((n) => { const st = c - n.indexOf(sk.m); return st >= 0 && st <= i && i + t.length <= st + n.length && f.startsWith(n, st); });
}
// f の中の t の位置（外す名前の中は飛ばす）。skip は searchGroups が付けた表（なければふつうに探す）
function findT(f, t, from, skip) {
  const sk = skip && skip.get(t);
  let i = f.indexOf(t, from);
  if (sk) while (i >= 0 && inName(f, i, t, sk)) i = f.indexOf(t, i + 1);
  return i;
}
function hasT(f, t, skip) { return findT(f, t, 0, skip) >= 0; }
const groupsCache = new Map();
function searchGroups(q) {
  const f = fold(q).trim().replace(/\s+/g, " ");
  if (!f) return [];
  if (groupsCache.has(f)) return groupsCache.get(f);
  const skip = new Map(), keep = new Set();
  const ws = ALIAS_MAP.has(f) ? [f] : [...new Set(f.split(" "))];
  const one = (w) => {
    const vs = [...new Set(expandWord(w).map(fold))];
    for (const v of vs) { const sk = skipOf(w, v, ws.filter((x) => x !== w)); if (sk) skip.set(v, sk); else keep.add(v); }
    return Object.freeze(vs);
  };
  const r = ws.map(one);
  for (const v of keep) skip.delete(v);   // 同じ形をほかの言葉では外さないとき（「こども 子ども」）は外さない
  r.skip = skip;
  Object.freeze(r);
  if (groupsCache.size > 50) groupsCache.clear();
  groupsCache.set(f, r);
  return r;
}
// 探す言葉（そろえた形）の一覧。色を付ける所を探すのに使う
function searchTerms(q) { const g = searchGroups(q), a = g.flat(); a.skip = g.skip; return a; }
function searchWords(q) {   // 区切った言葉（元の書き方）
  const f = fold(q).trim().replace(/\s+/g, " ");
  return !f ? [] : ALIAS_MAP.has(f) ? [f] : [...new Set(f.split(" "))];
}
// 一緒に探す書き方（表示用）。組み合わせを並べず、当たった組のほかの書き方だけを出す（「取組の申込」→ 取組み・取り組み・申込み・申し込み）
function aliasesOf(q) {
  const out = [], seen = new Set();
  for (const w of searchWords(q)) for (let i = 0; i < w.length;) {
    const k = ALIAS_KEYS.find((x) => w.startsWith(x, i));
    if (k) for (const a of ALIAS_MAP.get(k)) if (fold(a) !== k && !seen.has(fold(a))) { seen.add(fold(a)); out.push(a); }
    i += k ? k.length : 1;
  }
  return out;
}
// 組の全部が、どれかの文に入っているか
function matchesAll(texts, groups) {
  const fs = texts.map(fold);
  return groups.every((g) => g.some((t) => fs.some((f) => hasT(f, t, groups.skip))));
}
// 文の中で見つかった所 [始め, 終わり] の一覧
function findRanges(text, terms) {
  const f = fold(text), out = [];
  for (const t of terms) for (let i = findT(f, t, 0, terms.skip); i >= 0; i = findT(f, t, i + t.length, terms.skip)) out.push([i, i + t.length]);
  out.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of out) { const L = merged[merged.length - 1]; if (L && r[0] <= L[1]) L[1] = Math.max(L[1], r[1]); else merged.push(r); }
  return merged;
}
function matches(text, terms) { const f = fold(text); return terms.some((t) => hasT(f, t, terms.skip)); }
// from・to を渡すと、文全体で当たりを探してから、その範囲だけを出す（切り出した端で名前が切れても、名前の中の当たりに色を付けないように）
function hl(text, q, from, to) {
  const full = String(text ?? ""), x = from ?? 0, y = to ?? full.length, s = full.slice(x, y);
  const rs = q ? findRanges(full, searchTerms(q)).map(([a, b]) => [Math.max(a, x) - x, Math.min(b, y) - x]).filter(([a, b]) => a < b) : [];
  if (!rs.length) return escT(s);
  let out = "", last = 0;
  for (const [a, b] of rs) { out += escT(s.slice(last, a)) + `<mark>${escT(s.slice(a, b))}</mark>`; last = b; }
  return out + escT(s.slice(last));
}
function snippet(text, q, n = 60) {
  const r = q ? findRanges(text, searchTerms(q))[0] : null;
  if (!r) return escT(text.slice(0, n * 2)) + (text.length > n * 2 ? "…" : "");
  const s = Math.max(0, r[0] - n), e = Math.min(text.length, r[1] + n);
  return (s > 0 ? "…" : "") + hl(text, q, s, e) + (e < text.length ? "…" : "");
}
// 説明・報告は、会議録の言葉から読んだ見出し（head.ttl）を出す（2026-12-10。scripts/setsumei_head.py）
function askerLabel(t) { return t.asker ? `${t.asker} 議員` : t.head ? t.head.ttl : "（市の説明・報告）"; }
function speakers(t) { return [...new Set(t.items.map((i) => i[1] === "◆" || i[3] === "議員" ? `${i[2]} 議員` : i[3]))]; }
function answerers(t) {
  return [...new Set(t.items.filter((i) => i[1] === "◎").map((i) => i[3]))];
}
function topicCard(tp, opts = {}) {
  const t = tp._t, m = IDX.meeting.get(t.meeting);
  const promises = (tp.promises || []).length
    ? `<div class="promise">${tp.promises.map(esc).join("<br>")}</div>` : "";
  // 2語以上で探したときは名前も探す対象なので（2678行あたり）、議員名・答えた人にも黄色を出す。1語のときは名前では当たらないので出さない
  const nm = opts.q && searchGroups(opts.q).length > 1 ? (s) => hl(s, opts.q) : esc;
  const aw = tp.answerer ? `<div class="aw"><b>答弁</b><span>${nm(tp.answerer)}</span></div>` : "";
  return `<a class="card topic" href="#/t/${t.id}/${tp._n}">
    <div class="tp-head"><span class="fuda">${date(m)}・${esc(m.label)}</span>${opts.noAsker ? "" : `<span class="who">${nm(askerLabel(t))}</span>`}</div>
    <div class="row"><span class="ttl">${hl(tp.title, opts.q)}</span>${stanceBadges(tp.stance)}</div>
    <div class="qa">${aw}${opts.full ? hl(tp.answer, opts.q) : snippet(tp.answer, opts.q || "", SNIP_N)}</div>
    ${opts.full ? promises : hitLines(tp, opts.q)}
  </a>`;
}
// 検索結果のカードで、見出しにも答弁の行にも黄色が出ない言葉があるとき、当たった所の前後を小さい灰色で1行足す
// （2026-12-18 本人が見本 site/mihon/kensaku-atari.html の案Bを選んだ）。言葉が2つ以上で別々の所に当たったときは2行まで
const SNIP_N = 50;   // カードの答弁の行に出す、当たった所の前後の字数（snippet と hitLines で同じものを使う）
const HIT_FIELDS = [["question", "質問"], ["question_full", "質問のくわしい要約"], ["answer", "答弁"], ["answer_full", "答弁のくわしい要約"], ["promises", "予定・約束"]];
function hitLines(tp, q) {
  const groups = q ? searchGroups(q) : [];
  if (!groups.length) return "";
  // カードの答弁の行に出ている範囲（snippet と同じ：最初に当たった所の前後 SNIP_N 字、なければ頭の SNIP_N*2 字）
  const a = tp.answer || "", r = findRanges(a, searchTerms(q))[0];
  const win = { answer: [r ? [Math.max(0, r[0] - SNIP_N), r[1] + SNIP_N] : [0, SNIP_N * 2]] };   // 欄ごとの見えている範囲
  const fieldText = (k) => k === "promises" ? (Array.isArray(tp.promises) ? tp.promises.join("　") : "") : String(tp[k] || "");
  // もう見えているか：見出しに当たるか、欄の見えている範囲の中に当たりがあるか（文全体で探すので、名前の中の当たりは数えない）
  const visible = (g) => {
    const terms = Object.assign([...g], { skip: groups.skip });
    return findRanges(tp.title || "", terms).length > 0 ||
      Object.entries(win).some(([k, ws]) => findRanges(fieldText(k), terms).some(([x, y]) => ws.some(([s, e]) => x >= s && y <= e)));
  };
  const out = [];
  for (const g of groups) {
    if (out.length >= 2 || visible(g)) continue;
    for (const [k, label] of HIT_FIELDS) {
      const text = fieldText(k);
      const f = fold(text), seen = win[k] || [];
      let at = -1;
      for (const t of g) for (let i = findT(f, t, 0, groups.skip); i >= 0; i = findT(f, t, i + 1, groups.skip)) {
        if (seen.some(([s, e]) => i >= s && i + t.length <= e)) continue;   // もう見えている所は飛ばす
        if (at < 0 || i < at) at = i;
        break;
      }
      if (at < 0) continue;
      const s = Math.max(0, at - 30), e = Math.min(text.length, at + 50);
      (win[k] = seen).push([s, e]);
      out.push(`<div class="hit-line">当たった所（${label}）：${s > 0 ? "…" : ""}${hl(text, q, s, e)}${e < text.length ? "…" : ""}</div>`);
      break;
    }
  }
  return out.join("");
}
// 討論（採決の前に議員が賛成・反対の理由を述べるもの。市の答弁なし）の札（2026-12-11）
const TOURON_TAG = `<span class="tag touron">討論</span>市の答弁なし`;
// 修正案の説明（議員が出した修正案の趣旨説明。市の答弁なし）の札と、議員の発言だけのやりとりの印（2026-12-11）
const SHUUSEI_TAG = `<span class="tag touron">修正案の説明</span>市の答弁なし`;
const noAnswer = (t) => !t.head && !answerers(t).length;
function threadCard(t, opts = {}) {
  const m = IDX.meeting.get(t.meeting);
  // わたしの所属が答えた札を薄い青で塗る（2026-12-15 本人が案Aを選んだ。site/mihon/kaiki-iro.html）。
  // 自分の局が答えたのに塗る札が1枚もない（要約のない局）ときは、1行で知らせる
  const myK = isMine(t, MY?.kyoku) ? MY.kyoku : "";
  const myTp = (tp) => myK && (tp._kyokuAll || []).includes(myK);
  const titles = t.topics.length
    ? `<div class="chips${myK && t.topics.some(myTp) ? " mytp" : ""}">${t.topics.map((tp, n) => `<span class="chip tp-go${myTp(tp) ? " my" : ""}" data-tp="${n}">${esc(tp.title)}</span>`).join("")}</div>${myK && !t.topics.some(myTp) ? `<div class="meta my-none">${esc(myK)}の答弁は要約がありません（全文で見られます）</div>` : ""}`
    : t.head?.sub ? `<div class="muted">${esc(t.head.sub)}</div>`
    : t.head ? "" : `<div class="muted">${esc(firstText(t).slice(0, 70))}…</div>`;
  const who = t.head ? `<div class="meta"><span class="tag setsu">説明・報告</span>${esc(speakers(t).slice(0, 3).join("、"))}</div>`
    : t.touron ? `<div class="meta">${TOURON_TAG}</div>`
    : t.shuusei ? `<div class="meta">${SHUUSEI_TAG}</div>`
    : noAnswer(t) ? `<div class="meta">市の答弁なし</div>`
    : `<div class="meta">答弁：${esc(answerers(t).slice(0, 5).join("、"))}${answerers(t).length > 5 ? " ほか" : ""}</div>`;
  // 「要約あり」「全文のみ」の札は 2026-12-23 にやめた（全部の局の要約が済んだため）。市の答弁があるのに要約がまだの速報だけ「要約まだ」
  const mada = t.sokuho && !t.topics.length && !t.setsumei && !t.head && !t.touron && !t.shuusei && !noAnswer(t);
  return `<a class="card" href="#/t/${t.id}" data-t="${t.id}">
    <div class="tc-top"><span class="meta">${!opts.noMine && isMine(t, MY?.kyoku) ? `<span class="tag mine">★ ${esc(MY.kyoku)}</span>` : ""}${date(m)}・${esc(m.label)}</span>${mada ? `<span class="tag none">要約まだ</span>` : ""}${t.sokuho ? `<span class="tag sokuho">速報</span>` : ""}</div>
    <div class="ttl">${esc(askerLabel(t))}</div>
    ${who}
    ${titles}
  </a>`;
}
// やりとりのカードの論点の札を押したら、カードの行き先ではなく、開いた画面のその論点へ直接飛ぶ（2026-12-11）
document.addEventListener("click", (e) => {
  const c = e.target.closest(".tp-go"), card = c && c.closest("a.card[data-t]");
  if (!card) return;
  e.preventDefault();
  location.hash = `#/t/${card.dataset.t}/${c.dataset.tp}`;
});
// 画面の言葉は「論点」をやめて「答弁の要約」「項目」に（2026-12-11 本人の希望）。保存の種類は前の保存と合うよう「論点」のまま持ち、見せるときだけ言い換える
const kindLabel = (k) => (k === "論点" ? "答弁の要約" : k);
function firstText(t) { const q = t.items.find((i) => i[1] === "◆") || t.items[0]; return q ? q[5] : ""; }
const LONG = 700;
function speechHTML(i, opts = {}) {
  const who = i[1] === "◆" || i[3] === "議員" ? `${i[2]} 議員` : (i[2] ? `${i[3]}（${i[2]}）` : i[3]);
  const text = i[5].trim().replace(/[ 　]*\n[ 　\n]*/g, "\n");
  const body = (s) => (opts.mk ? mkSents(s, opts.mk) : opts.q ? hl(s, opts.q) : opts.kw ? hlRe(s, opts.kw) : escT(s));
  // 長い発言（本会議の代表質問など）は、頭だけ出して「全部読む」で開く
  const inner = text.length > LONG && !opts.whole
    ? `<span class="pv">${opts.q && !opts.mk ? hl(text, opts.q, 0, 220) : body(text.slice(0, 220))}…</span><details><summary>全部読む（${text.length.toLocaleString()}字）</summary>${body(text)}</details>`
    : body(text);
  // 答弁1つの★は 2026-12-21 にやめた（本人「答弁には★いらん」）。前に保存した答弁は、メモだけ今までどおり出す
  const fk = opts.fav && i[1] === "◎" && FAV.items[`${opts.fav}~${i[0]}`] ? `${opts.fav}~${i[0]}` : "";
  const hit = opts.hit ? `<span class="hit">当たった発言</span>` : "";   // 全文の検索結果から来たとき（2026-12-17）
  return `<div class="speech ${i[1] === "◆" ? "q" : i[1] === "◎" ? "a" : "c"} ${opts.hl ? "hl" : ""}" id="s${i[0]}"><span class="who">${esc(who)}${hit}</span>${fk ? favMemoHTML(fk) : ""}${inner}</div>`;
}
// 全文の発言を並べる。n（当たった発言の位置）があれば、その前後1つずつだけ出して、それより前と後は畳む（2026-12-17 本人が案Bを選んだ）
function zenHTML(items, n, sp) {
  if (n < 0) return items.map(sp).join("");
  const a = Math.max(0, n - 1), b = Math.min(items.length, n + 2);
  const fold = (its, pre) => its.length ? `<button type="button" class="zf-btn"${pre ? " data-pre=\"1\"" : ""}>${pre ? "▲ 前" : "▼ 後"}の発言を見る（${its.length}件）</button><div class="zf" hidden>${its.map(sp).join("")}</div>` : "";
  return fold(items.slice(0, a), true) + items.slice(a, b).map(sp).join("") + fold(items.slice(b), false);
}
// 畳んだ発言を出す。前の発言を出すときは、今見ている発言が画面の同じ所に残るようにする（上に足した分だけずらす）
function openFold(b, keep = true) {
  const box = b.nextElementSibling, anchor = keep && b.dataset.pre ? box.nextElementSibling : null;
  const y0 = anchor ? anchor.getBoundingClientRect().top : 0;
  box.hidden = false;
  b.remove();
  if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - y0);
}
document.addEventListener("click", (e) => { const b = e.target.closest(".zf-btn"); if (b) openFold(b); });
function params() {
  const h = location.hash.slice(1); const qi = h.indexOf("?");
  return { path: (qi < 0 ? h : h.slice(0, qi)).split("/").filter(Boolean).map(decodeURIComponent),
           q: new URLSearchParams(qi < 0 ? "" : h.slice(qi + 1)) };
}
function setTab(name) {
  document.querySelectorAll(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === name));
}
// たくさんあるときは少しずつ出す。first は最初に出す数（なければ step と同じ）。keep を渡すと、出した数をその名前で覚えて、戻ったときも同じだけ出す
const MORE_SHOWN = new Map();
function more(list, render, step = 30, id = "more", first = step, keep = "") {
  let shown = 0;
  const box = document.createElement("div");
  const btn = document.createElement("button");
  btn.className = "more";
  const step1 = () => {
    const n = shown ? step : Math.max(first, MORE_SHOWN.get(keep) || 0);
    box.insertAdjacentHTML("beforeend", list.slice(shown, shown + n).map(render).join(""));
    shown += n;
    if (keep) MORE_SHOWN.set(keep, shown);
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
  const sk = $("#sk");   // 絞り込みの画面を開いたまま別の画面へ移ったら（スマホの戻るなど）、選びかけは当てずに閉じる
  if (sk && !sk.hidden) { SK.T = null; sk.classList.remove("open"); sk.hidden = true; }
  if (lastScrollKey) SCROLL.set(lastScrollKey, window.scrollY);
  lastScrollKey = "";
  const { path, q } = params();
  const [p0, p1, p2] = path;
  // リンクに年が入っている画面（会議・やりとり・議案）は、その年のデータを読んでから出す
  const y = ["m", "t", "gi"].includes(p0) ? +String(p1 || "").slice(0, 4)
    : p0 === "gian" && q.get("s") ? +q.get("s").slice(0, 4) : 0;
  // 会議・やりとりは、別の年のものでも見ている年（議会・議案の年のボタン）は変えず、その画面だけその年のデータで出す（2026-12-17 本人の希望。
  // 全部の年の検索や保存から開くと、気づかないうちに年が変わっていたため）。議案（#/gi・#/gian?s=）も同じ（点検の指摘。会議の「この会期で決まったこと」から）
  // ホームと所属の登録はいつもいちばん新しい年、わたしの所属・局・議員は LY（2026-12-23）
  const lists = p0 === "gk" ? GY : ["toben", "k", "g"].includes(p0) || p0 === "my" && p1 !== "set" ? LY : 0;
  const peek = lists ? lists : !p0 || p0 === "my" ? COMMON.years[0] : y && y !== CUR && COMMON.years.includes(y) ? y : 0;
  try {
    if (peek && peek !== "all") {
      if (!YEARS.has(peek)) view.innerHTML = `<p class="loading">${wareki(peek)}を読み込み中…</p>`;
      await loadYear(peek);
    }
    if (peek === "all" || p0 === "search" && q.get("all") === "1") {
      // 初めて全部の年を読むときは、待っていることと進み具合を出す（2026-12-17 ホームの検索を全部の年にしたため）
      await loadAllYears((k, n, yy) => {
        if (seq !== routeSeq) return;   // 読み込み中に別の画面へ移った
        view.innerHTML = `<div class="loading all-load"><p>全部の年を読み込み中…（${k + 1}/${n}・${wareki(yy)}）</p>
          <progress max="${n}" value="${k}"></progress><p class="muted">開いて最初の1回だけ時間がかかります</p></div>`;
      });
    }
  } catch (e) {
    // 前の画面の読み込みが失敗しても、今の画面は消さない（2026-12-17 点検の指摘）
    if (seq === routeSeq) view.innerHTML = `<p class="loading">データを読めませんでした。<br><a href="#" onclick="route();return false;">もう一度読む</a></p>`;
    return;
  }
  if (seq !== routeSeq) return;   // 読み込み中に別の画面へ移った
  viewYear(peek || CUR);
  closeQs();
  $("#qsBtn").hidden = !p0 || p0 === "search";   // 検索の窓がある画面には出さない
  navEnter();
  NAV_LABEL = "";
  show(p0, p1, p2, q);
  navAfter(p0, q);
  countPage(p0, p1, p2, q);
  // 全部の年の検索は、年を外して覚える（見ている年を変えて戻っても、見ていた位置に戻す。2026-12-17 点検の指摘）
  lastScrollKey = `${p0 === "search" && q.get("all") === "1" ? "*" : lists || CUR}|${location.hash}`;
  window.scrollTo(0, SCROLL.get(lastScrollKey) || 0);
}
// 「‹」の戻るボタン（2026-12-11 本人と決めた）：アプリの中から来たときは、来た画面へ戻す（スマホの戻る操作と同じ history.back）。
// 文字は「‹ 戻る（森野貴雅議員のやりとり）」のように戻り先を出す。共有リンクなどでいきなり開いたときだけ、各画面の決まった親の画面へ。
// 見てきた画面の並びは sessionStorage に、自分の番号は history.state に持つ（読み直しても、戻る・進むでも続きが分かる）
const NAV_KEY = "gikai-note-nav";
let NAV = [];
try { NAV = JSON.parse(sessionStorage.getItem(NAV_KEY)) || []; } catch (e) { NAV = []; }
let NAV_POS = -1;
let NAV_LABEL = "";   // 画面が自分の呼び名を決めるとき（会議・やりとり）。空なら見出し（h1）を使う
function navEnter() {
  const st = history.state;
  if (st && Number.isInteger(st.nav) && NAV[st.nav] && NAV[st.nav].h === location.hash) { NAV_POS = st.nav; return; }
  NAV_POS += 1;
  NAV.length = NAV_POS;
  NAV[NAV_POS] = { h: location.hash, t: "" };
  try { history.replaceState({ ...(st || {}), nav: NAV_POS }, ""); } catch (e) {}
}
function navLabel(p0, q) {
  if (NAV_LABEL) return NAV_LABEL;
  if (!p0) return "ホーム";
  if (p0 === "kaigi") return "議会の一覧";
  if (p0 === "giin" ) return "議員の一覧";
  if (p0 === "search") return q.get("q") ? `検索「${q.get("q")}」` : "検索";
  const h = view.querySelector("h1");
  return h ? h.textContent.replace(/\s+/g, " ").trim() : "前の画面";
}
function navAfter(p0, q) {
  if (NAV[NAV_POS]) NAV[NAV_POS].t = navLabel(p0, q);
  try { sessionStorage.setItem(NAV_KEY, JSON.stringify(NAV)); } catch (e) {}
  const prev = NAV[NAV_POS - 1];
  const b = view.querySelector("a.back");
  if (!b || !prev || !prev.t) return;
  b.textContent = `‹ 戻る（${prev.t}）`;
  b.href = prev.h || "#/";
  b.onclick = (e) => { e.preventDefault(); history.back(); };
}
function show(p0, p1, p2, q) {
  if (!(p0 === "my" && p1 === "set")) MY_DRAFT = null;   // 登録の画面を保存せずに離れたら、選びかけは捨てる
  if (!p0) return home();
  if (p0 === "kaigi") return kaigi(q);
  if (p0 === "m") return meeting(p1);
  if (p0 === "t") return thread(p1, p2, q);
  if (p0 === "giin") return giin(q);
  if (p0 === "g") return member(p1);
  if (p0 === "gk") return memberMy(p1);
  if (p0 === "toben") return toben();
  if (p0 === "k") return kyoku(p1, q);
  if (p0 === "rank") return p1 === "l" ? rankList(q) : rank(q);
  if (p0 === "search") return search(q);
  if (p0 === "gian") return gian(q);
  if (p0 === "gi") return gianItem(p1, p2);
  if (p0 === "kaiha") return kaiha(p1);
  if (p0 === "iin") return iinkai(p1);
  if (p0 === "fav") return favPage(p1, q);
  if (p0 === "my") return p1 === "set" ? mySet() : myPage();
  if (p0 === "guide") return guide(q);
  if (p0 === "cal") return calPage(q);
  if (p0 === "oshirase") return oshirasePage();
  home();
}

/* ---------- 議案と議決結果 ---------- */
const VOTE = { "○": "賛成", "×": "反対", "△": "一部反対", "－": "表決に加わらず" };
const KIND_ORDER = ["予算", "条例", "議案", "決算", "人事", "議員提出", "意見書案", "決議案", "請願", "陳情", "その他"];
function gianGroup(it) {
  if (it.kind === "議案") {
    if (/予算/.test(it.title)) return "予算";
    if (/条例/.test(it.title)) return "条例";
    if (/(選任|任命|推薦)の同意/.test(it.title)) return "人事";  // 「整備計画の変更に係る同意」などは人事ではない（2026-12-13）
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
  r = r || "";  // 結果の欄が空の行でも止まらないように（2026-12-12）
  if (!r) return "";
  const cls = /否決|不採択|不同意|不認定/.test(r) ? "st-困難" : /可決|同意|認定|採択|承認|許可/.test(r) ? "st-進める" : "st-説明";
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
  // 2026-12-15 目立たない1行に（本人が案Aを選んだ。site/mihon/kaiki-iro.html）
  return `<div class="sess-line"><a href="#/gian?s=${enc(s.id)}" title="${esc(name)}">この会期で決まったこと ›</a><span>${esc(gianCountShort(s))}</span></div>`;
}

// 議会の呼び名（2026-12-09 本人が案1を選んだ）：「令和7年第5回定例会（12月2日～12月12日）」→「12月の定例会」と「12/2〜12/12」
function sessionName(s) {
  const r = s.title.match(/(定例会|臨時会)（(\d+)月(\d+)日(?:～(\d+)月(\d+)日)?）/);
  if (!r) return { name: s.title.replace(/（.*/, ""), span: "" };
  return { name: `${r[2]}月の${r[1]}`, span: `${r[2]}/${r[3]}${r[4] ? `〜${r[4]}/${r[5]}` : ""}`,
           official: s.title.replace(/（.*/, "") };
}
// 題を短く（一覧で同じ頭が続かないように）
const shortGian = (t) => t.replace(/^令和\d+年度広島市/, "").replace(/^広島市/, "");
// 2026-12-13 議案タブを「議会が終わったら、全体で何が決まったかをざっと見る」形に（本人の用途B）。
// 「意見が分かれた」は前に出さず、議案の下に小さく出すだけ。議案ごとの説明と担当局は市の「提出案件」PDFから（scripts/teishutsu_parse.py）
const GIAN_SECS = [["予算", "予算"], ["条例", "条例"], ["議案", "その他の議案"], ["決算", "決算"], ["人事", "人事"],
  ["議会", "議会から（意見書・決議・請願など）"], ["その他", "その他"]];
const GIAN_SHUT = new Set(["議会", "その他"]);   // 最初はたたんでおく種類
const gianSec = (it) => (["議員提出", "意見書案", "決議案", "請願", "陳情"].includes(gianGroup(it)) ? "議会" : gianGroup(it));
// 市が出した議案のうち、この議会で決まったもの（mine）と、否決の数・まだ決まっていない決算があるか（2026-12-21 点検）。
// 議員の辞職の許可・請願の取下げ・継続審査などの手続きは数えない。9月の決算は付託だけ（議決は10〜11月の臨時会）なので「継続審査」と添える
function gianTally(s) {
  const all = s.items.filter((it) => hasVotes(it) && !["議会", "その他"].includes(gianSec(it)));
  const wait = (it) => /付託|継続審査/.test(it.result || "");
  const mine = all.filter((it) => !wait(it));
  return { mine, ng: mine.filter((it) => /否決|不同意|不認定/.test(it.result || "")).length,
           wait: all.some(wait) ? "（決算は継続審査）" : "" };
}
// 市が出した議案（予算・条例・その他・決算・人事）の数と結果を一言で
function gianCountText(s) {
  const { mine, ng, wait } = gianTally(s);
  const n = { 予算: 0, 条例: 0, 決算: 0, 他: 0 };
  for (const it of mine) n[["予算", "条例", "決算"].includes(gianSec(it)) ? gianSec(it) : "他"]++;
  const parts = [n.予算 && `予算${n.予算}`, n.条例 && `条例${n.条例}`, n.決算 && `決算${n.決算}`, n.他 && `その他${n.他}`].filter(Boolean);
  return `${parts.join("・") || "議案なし"}${mine.length ? (ng ? `　否決${ng}件` : "　すべて可決") : ""}${wait}`;
}
// 会議の画面の1行用（「26件・すべて可決」）
function gianCountShort(s) {
  const { mine, ng, wait } = gianTally(s);
  if (!mine.length) return "議案なし";
  return `${mine.length}件・${ng ? `否決${ng}件` : "すべて可決"}${wait}`;
}
// 一覧に出す短い説明：AIの短い説明があればそれ、なければ市の資料の最初の行
function gianShort(it) {
  if (it.desc) return it.desc;
  if (!it.ntext) return "";
  const l = it.ntext.split("\n").find((x) => !/^（主な/.test(x)) || "";
  return l.length > 80 ? l.slice(0, 80) + "…" : l;
}
const kyokuTag = (k) => (k ? `<span class="tag kyoku${MY?.kyoku && k.includes(MY.kyoku) ? " my" : ""}">${esc(k)}</span>` : "");
function matomeHTML(s) {
  const m = s.matome;
  if (!m) return "";
  // 案A（2026-12-16）：白いカード。見出しの下に、文を「。」で区切って1行ずつ。金額・台数に薄い緑の印
  return `<div class="gmatome"><h2>この議会で決まったこと<span class="ai">AI</span></h2>
    ${m.points.map(([h, t]) => `<div class="pt"><div class="hd">${esc(h)}</div><ul>${matomeLines(t).map((l) => `<li>${matomeNum(l)}</li>`).join("")}</ul></div>`).join("")}
    <div class="meta">AIのまとめ（${esc(m.made)}）。数字は資料で確かめてください。</div></div>`;
}
// 「。」で区切る（かっこの中の「。」では区切らない）
function matomeLines(t) {
  const out = []; let cur = "", depth = 0;
  for (const c of t) {
    if (c === "（" || c === "(") depth++;
    else if ((c === "）" || c === ")") && depth) depth--;
    if (c === "。" && !depth) { if (cur.trim()) out.push(cur.trim()); cur = ""; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
const matomeNum = (l) => esc(l).replace(/(約?[\d,.]+(?:万[\d,]*)?(?:億|万)?(?:円|台))/g, '<span class="num">$1</span>');
function gian(q) {
  setTab("gian");
  const sessions = [...(D.giketsu || [])].sort((a, b) => b.id.localeCompare(a.id));  // 新しい議会から
  if (!sessions.length) { view.innerHTML = `<h1>議案</h1>${yearChips()}<p class="muted">データがありません。</p>`; return; }
  const sid = q.get("s");
  const s = sid && sessions.find((x) => x.id === sid);
  if (!s) return gianSessions(sessions);
  const voted = s.items.map((it, i) => [it, i]).filter(([it]) => hasVotes(it));
  const groups = new Map(GIAN_SECS.map(([k]) => [k, []]));
  for (const [it, i] of voted) groups.get(gianSec(it)).push([it, i]);
  const others = s.items.map((it, i) => [it, i]).filter(([it]) => !hasVotes(it));
  const sn = sessionName(s);
  let html = `<a class="back" href="#/gian">‹ 議会の一覧</a>
    <h1>${esc(sn.name)}</h1><div class="muted">${esc(sn.span)}・${esc(sn.official || "")}</div>
    <div class="meta gcount">${esc(gianCountText(s))}</div>
    ${matomeHTML(s)}`;
  const filled = GIAN_SECS.filter(([k]) => groups.get(k).length);
  if (!GIAN_OPEN.has(s.id)) GIAN_OPEN.set(s.id, new Set(filled.map(([k]) => k).filter((k) => !GIAN_SHUT.has(k))));
  const open = GIAN_OPEN.get(s.id);
  const seen = new Set();
  const card = ([it, i]) => {
    const d = gianShort(it);
    return `
      <a class="card gcard" href="#/gi/${enc(s.id)}/${i}">
        <div class="row"><span class="meta">${esc(gianNo(it))}${it.date ? "・" + it.date.slice(5).replace("-", "/") + "議決" : ""}</span>${resultBadge(it.result)}</div>
        <div class="ttl">${esc(it.title)}</div>
        ${d ? `<div class="desc">${esc(d)}</div>` : ""}
        ${it.kyoku || split(it) ? `<div class="meta">${kyokuTag(it.kyoku)}${split(it) ? `<span class="gsplit">賛否が分かれた</span>` : ""}</div>` : ""}
      </a>`;
  };
  html += `<h2>議案の一覧</h2>`;
  for (const [g, label] of filled) {
    const list = groups.get(g);
    html += `<details class="month" data-k="${esc(g)}"${open.has(g) ? " open" : ""}>
      <summary><span class="mh"><span>${tl(label, seen)}</span></span><span class="count">${list.length}件</span></summary>`
      + list.map(card).join("") + `</details>`;
  }
  if (others.length) html += `<details class="month gte"><summary><span class="mh"><span>報告・手続き（専決処分の報告、検査報告、会期、休会など）</span></span><span class="count">${others.length}件</span></summary>${others.map(([it]) =>
    `<div class="card"><div class="meta">${esc(gianNo(it))}</div><div>${esc(it.title)}</div><div class="meta">${kyokuTag(it.kyoku)}${esc(it.result)}</div></div>`).join("")}</details>`;
  html += `<p class="note">出どころ：<a href="${esc(s.url)}" target="_blank" rel="noopener">会議結果</a>・賛否PDF${s.pdfs.map((u, k) => ` <a href="${esc(u)}" target="_blank" rel="noopener">[${k + 1}]</a>`).join("")}・提出案件（説明は機械で読み取り。追加の議案はなし）</p>`;
  view.innerHTML = html;
  view.querySelectorAll("details.month[data-k]").forEach((d) => d.addEventListener("toggle", () => {
    d.open ? open.add(d.dataset.k) : open.delete(d.dataset.k);
  }));
}
// 議案タブの入口：その年の議会を、新しい順に白い箱1つに並べる（2026-12-15 案C。見本 site/mihon/gian-top.html）。
// 1行＝月・定例会/臨時会の札・日付、主に何が決まったか、件数と結果。「会派から見る」はいちばん下の小さなリンクへ
function gianSessions(sessions) {
  const rows = sessions.map((s) => {
    const sn = sessionName(s);
    const voted = s.items.filter(hasVotes);
    const main = s.matome?.card
      || [voted.find((it) => gianSec(it) === "予算"), voted.find((it) => gianSec(it) === "条例"), voted.find((it) => gianSec(it) === "議案")]
        .filter(Boolean).map((it) => shortGian(it.title).replace(/について$/, "")).join("／");
    const r = sn.name.match(/^(\d+月)の(定例会|臨時会)$/);
    const head = r ? `<b>${r[1]}</b><span class="gk${r[2] === "定例会" ? " tei" : ""}">${r[2]}</span>` : `<b>${esc(sn.name)}</b>`;
    const { mine, ng, wait } = gianTally(s);
    const cnt = mine.length ? `${mine.length}件・${ng ? `<b class="sp">否決${ng}件</b>` : "すべて可決"}${wait}` : "議案なし";
    return `<a class="grow" href="#/gian?s=${enc(s.id)}">
      <div class="g1">${head}<span class="dt">${esc(sn.span)} ›</span></div>
      ${main ? `<div class="gmain">${esc(main)}</div>` : ""}
      <div class="gsub">${cnt}</div>
    </a>`;
  }).join("");
  view.innerHTML = `<div class="h1row"><h1>議案と議決結果</h1>
      <a href="#" onclick="const d=document.getElementById('gflow');d.open=!d.open;return false;">決まり方？</a></div>
    ${gianFlowHTML()}${yearChips()}
    <div class="gbox">${rows}</div>
    <p class="gfoot"><a href="#/kaiha">会派ごとの反対を見る ›</a></p>`;
}
const GIAN_OPEN = new Map(); // 開いている種類（議会ごと。議案を開いて戻っても同じ形にする）

// 議案タブの上の「議案はどう決まる？」（ふだんはたたんでおく）。根拠は会議規則35条・84条と会議録
function gianFlowHTML() {
  const seen = new Set();
  const steps = [
    ["出す", "市長（または議員）が議案を出す。定例会・臨時会の初日の本会議で、市長が中身を説明する。"],
    ["預ける", "本会議での質疑のあと、議長が担当の常任委員会に付託する。翌年度の予算は予算特別委員会に付託する。"],
    ["調べる", "委員会でくわしく質問し、委員会として「可決すべき」などの結論を出す。"],
    ["決める", "最終日の本会議で、委員長報告 → 討論 → 採決。可決・否決が決まるのはここ。"],
  ];
  return `<details class="nenpyo gflow" id="gflow"><summary>議案はどう決まる？</summary>
    <table>${steps.map(([h, t], i) => `<tr><th>${i + 1}. ${h}</th><td>${tl(t, seen)}</td></tr>`).join("")}</table>
    <p class="muted">議案が出されて決まるのは、定例会と臨時会（どちらも本会議）だけです。委員会は本会議から議案を預かって調べる場で、委員会だけで可決・否決が決まることはありません。
    閉会中の常任委員会やテーマごとの特別委員会は、主に市の報告を聞いて質問する場です。決算は、決算特別委員会で審査したあと、次の臨時会で認定します。</p>
    <p class="muted">根拠：<a href="${esc(COMMON.yougo?.links?.["会議規則"] || "#")}" target="_blank" rel="noopener">広島市議会会議規則</a>35条・84条、令和6・7年の会議録。</p></details>`;
}

// やりとりに要約がないときの一言（13番。2026-12-15 案B）：答えた局のうち、要約がまだの局を名前で出す。
// 局の要約が済めば SUMMARY_KYOKU に足すだけで、この文は出なくなる
function noSumNote(t) {
  const ks = [...new Set((t.kyokus || []).filter((k) => k && k !== "不明" && !SUMMARY_KYOKU.includes(k)))];
  return ks.length ? `${esc(ks.join("・"))}の答弁の要約は、まだありません（局ごとに順に作っています）。`
    : "このやりとりの要約は、まだありません。";
}

// 会議の画面の上の一言。委員会の役割の説明は 2026-12-15 にやめた（会議名の下線で用語の説明が出るため。memo/kezuru.md）。
// 残すのは、議員の質問がない本会議の日だけ
function meetingRole(m) {
  let t = "";
  if (m.kind === "本会議" && m.threads.length && m.threads.every((id) => IDX.thread.get(id).type === "説明")) {
    // 議員の質問がない本会議の日（定例会の初日など）。2026-12-10
    const ts = m.threads.map((id) => IDX.thread.get(id));
    t = ts.some((x) => x.items.some((i) => i[3] === "市長"))
      ? "議員の質問はない日です（市長の議案説明など）。質問はこのあとの日です。"
      : "議員の質問はない日です（採決・報告など）。";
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
    <span class="stance ${v === "○" ? "st-進める" : v === "×" ? "st-困難" : v === "－" ? "st-説明" : "st-検討する"}">${VOTE[v] || v}</span></div>`).join("")}
    ${(notes || []).length ? `<div class="meta">${esc(notes.join("、"))}</div>` : ""}</div>`;
}

// 市の説明資料（PDF）へのリンク（2026-12-10）。資料は議会ごとなので、その議会の分を出す。
// 議案ごとの説明と金額が載っている「〜提出案件」をそのまま出し、予算の資料などは「ほかの資料」にたたむ
function npdfHTML(s) {
  const ps = s.npdf || [];
  if (!ps.length) return "";
  const a = ([label, url]) => `<a class="card" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)}<span class="meta">（PDF）</span> ↗</a>`;
  const main = ps.filter((p) => p[0].includes("提出案件")), rest = ps.filter((p) => !p[0].includes("提出案件"));
  return `${(main.length ? main : rest).map(a).join("")}
    ${main.length ? `<p class="muted">説明と金額は提出案件のPDFにあります。</p>` : ""}
    ${main.length && rest.length ? `<details class="npdf"><summary>ほかの資料（予算の概要など${rest.length}件）</summary>${rest.map(a).join("")}</details>` : ""}`;
}
function gianItem(sid, idx) {
  setTab("gian");
  const s = (D.giketsu || []).find((x) => x.id === sid);
  const it = s && s.items[+idx];
  if (!it) return gian(new URLSearchParams());
  const z = (n) => String(n).replace(/[0-9]/g, (d) => "０１２３４５６７８９"[d]);
  const kw = it.kind === "議案" && it.no ? `第${z(it.no)}号議案` : it.title.replace(/について$/, "").slice(0, 20);
  let html = `<a class="back" href="#/gian?s=${enc(s.id)}">‹ ${esc(sessionName(s).name)}</a>
    <div class="meta">${tl(gianNo(it))}${it.date ? "・" + it.date + " 議決" : ""}</div>
    <h1>${esc(it.title)}</h1><div>${resultBadge(it.result)} <span class="muted">${esc(it.result)}</span></div>`;
  if (it.desc || it.ntext || it.kyoku) html += `<h2>どんな議案？</h2>`;
  if (it.desc) html += `<div class="card"><div>${esc(it.desc)}</div>
    <div class="meta">${DESC_SRC[it.desc_src] || ""}</div></div>`;
  if (it.ntext || it.kyoku) html += `<div class="card">${it.kyoku ? `<div class="meta">担当：${kyokuTag(it.kyoku)}</div>` : ""}
    ${it.ntext ? `<div class="ntext">${esc(it.ntext)}</div>` : ""}
    <div class="meta">機械で読み取ったものです（表は崩れることがあります）。</div></div>`;
  if (it.votes) html += `<h2>会派ごとの賛否</h2>${voteTable(it.votes, s.kaiha, it.notes)}`;
  for (const p of it.parts || []) html += `<h2>${esc(p.label)}</h2>${voteTable(p.votes, s.kaiha, p.notes)}`;
  for (const a of it.amendments || []) html += `<h2>この議案に対する修正案</h2><p class="muted">修正案が可決されたかどうかは、元のPDFか会議録で確かめてください。</p>${voteTable(a.votes, s.kaiha, a.notes)}`;
  html += `<h2>関連</h2>
    <a class="card" href="#/search?q=${enc(kw)}${s.year !== CUR ? "&all=1" : ""}">会議録で「${esc(kw)}」を探す${s.year !== CUR ? "（全部の年）" : ""}</a>
    ${it.kind === "議案" ? npdfHTML(s) : ""}
    ${s.naiyo && it.kind === "議案" ? `<a class="card" href="${esc(s.naiyo)}" target="_blank" rel="noopener">議案の内容（市のページ）↗</a>` : ""}
    <p class="note">「一部反対」は、会派の一部の議員が反対したものです（だれかは不明）。</p>`;
  view.innerHTML = html;
}

function kaiha(name) {
  setTab("gian");
  const sessions = D.giketsu || [];
  const names = [...new Set(sessions.flatMap((s) => s.kaiha))];
  if (!name) {
    view.innerHTML = `<a class="back" href="#/gian">‹ 議案</a><h1>会派から見る</h1>${yearChips()}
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
  view.innerHTML = `<a class="back" href="#/kaiha">‹ 会派の一覧</a><h1>${esc(name)}</h1>${yearChips()}
    ${members.length ? `<div class="chips">${members.map((g) => `<a class="chip" href="#/g/${enc(g.name)}">${esc(g.name)}</a>`).join("")}</div>` : ""}
    <h2>反対・一部反対した議案など（${rows.length}）</h2>
    ${rows.map(([s, it, i, marks]) => `<a class="card" href="#/gi/${enc(s.id)}/${i}">
      <div class="meta">${esc(s.title.replace(/（.*/, ""))}・${esc(gianNo(it))}</div>
      <div class="ttl">${esc(it.title)}</div><div class="meta">${esc(marks.join("、"))}・結果：${esc(it.result)}</div></a>`).join("") || `<p class="muted">ありません。</p>`}`;
}

// ホーム（2026-12-09 作り直し）：①検索（言葉も議員の名前も1つの欄で）②わたしの所属の答弁 ③このアプリについて（たたむ）
// 「続きから」（最近見た・保存した答弁）は外し、保存は下のタブへ（2026-12-09 本人が案B）。最近見た答弁は 2026-12-14 にやめた（本人「必要ない情報はいらない」）
function home() {
  setTab("home");
  const hasSum = IDX.sumYear;
  // 並び（2026-12-14 本人と決めた）：カレンダー → 検索 → 最近の検索（検索とセット）→ はじめての方へ → わたしの所属
  // ホームの検索欄と最近の検索は、最初から全部の年で探す（2026-12-17 本人の希望。見ている年だけにするのは検索の画面の「○年だけ」）
  view.innerHTML = `
    ${oshiraseHTML()}
    ${calHomeHTML()}
    <form class="search big" onsubmit="location.hash=this.q.value.trim()?'#/search?q='+encodeURIComponent(this.q.value)+'&all=1':'#/search';return false;">
      <div class="sbox"><input name="q" type="search" list="giinNames" placeholder="言葉・議員の名前で探す" autocomplete="off"><button type="button" class="sk-btn" aria-label="絞り込み" id="skHome">${SK_ICON}</button></div>
      <button>検索</button>
    </form>
    <datalist id="giinNames">${D.meibo.members.map((g) => `<option value="${esc(g.name)}">${esc(g.yomi || "")}</option>`).join("")}</datalist>
    ${qhistHTML()}
    ${guideBoxHTML()}
    ${myHomeHTML()}
    <a class="more-l" href="#/toben">局ごとの答弁を見る ›</a>
    ${COMMON.rank ? `<a class="more-l" href="#/rank">答弁数ランキング ›</a>` : ""}
    <div class="home-tiles">
      <a href="#/guide"><span class="ic">?</span>使い方</a>
      <a href="${IKEN_FORM}" target="_blank" rel="noopener"><span class="ic">✎</span>ご意見<br>ご要望</a>
      <a href="#" onclick="shareApp();return false;"><span class="ic">↗</span>アプリを<br>教える</a>
    </div>
    ${shurokuHTML()}
    ${hasSum ? "" : `<p class="note">${yName()}は、${IDX.topics.length ? "要約がまだ一部だけです" : "要約はまだありません"}。</p>`}`;
  const skh = $("#skHome");   // ホームの窓のしるし（2026-12-19）
  if (skh) skh.onclick = () => skFromHome(skh.form);
}

// 議会カレンダー（2026-12-14 本人と決めた。見本 site/mihon/calendar3.html の案1と calendar2.html の月の表）：
// ホームは日めくりの1行（今日の会議。なければ次の会議）、押すと月の表（#/cal?ym=2026-12）。
// 日程は市の会議録検索システムの「議会カレンダー」から（build_site_data.py の calendar_data。COMMON.cal）。
// 「‹」は最初の月（令和4年1月）まで。「›」は先の月に日程が載っているときだけ出す
const CAL_KIND = { h: "本会議", y: "予算・決算", j: "常任委員会", t: "特別委員会", o: "そのほか" };
function calShort(n) {   // 日めくりの1行に並べる短い名前
  return n.replace(/特別委員会(?= 第)/, "").replace(/(対策)?特別委員会$|委員会$/, "").replace(/・.*$/, "").replace(/^(予算|決算)$/, "$1特別");
}
const CAL_TINY = { "こども文教": "文教", "消防上下水道": "消防", "経済観光環境": "経済", "大都市税財政": "大都市", "都市活性化": "都市活性", "安心社会づくり": "安心", "予算特別": "予算", "決算特別": "決算" };
function calTiny(n) {    // 月の表のマスに入れる、もっと短い名前
  const s = calShort(n);
  const m = s.match(/^(予算|決算) 第(\d)分科会$/);
  return m ? `${m[1]}${m[2]}分` : CAL_TINY[s] || s;
}
function calOn(y, m, d) {
  return ((COMMON.cal && COMMON.cal.days[y]) || []).filter((e) => e[0] === m && e[1] === d);
}
function calNext(y, m, d) {   // (y,m,d) より後で、いちばん近い会議の日
  const key = (Y, e) => Y * 10000 + e[0] * 100 + e[1];
  const now = y * 10000 + m * 100 + d;
  let best = null;
  for (const [Y, rows] of Object.entries((COMMON.cal && COMMON.cal.days) || {}))
    for (const e of rows) { const k = key(+Y, e); if (k > now && (!best || k < best.k)) best = { k, y: +Y, m: e[0], d: e[1] }; }
  return best;
}
function calChip(e, short) {
  return `<span class="cal-chip ck-${e[2]}">${esc(short ? calShort(e[3]) : e[3])}</span>`;
}
function calHomeHTML() {
  if (!COMMON.cal) return "";
  const t = new Date(), y = t.getFullYear(), m = t.getMonth() + 1, d = t.getDate();
  const evs = calOn(y, m, d);
  let body;
  if (evs.length) body = evs.map((e) => calChip(e, true)).join(" ");
  else {
    const n = calNext(y, m, d);
    const nx = n && calOn(n.y, n.m, n.d);
    body = `<span class="cal-none">会議なし・${n
      ? `次は <b>${n.m === m && n.y === y ? "" : n.m + "月"}${n.d}日（${WDAY[new Date(n.y, n.m - 1, n.d).getDay()]}）</b>${esc(calShort(nx[0][3]))}${nx.length > 1 ? "ほか" : ""}`
      : "次の議会の日程は未定"}</span>`;
  }
  return `<a class="cal-line" href="#/cal" aria-label="議会カレンダーを開く">
    <span class="cal-mk"><i>${m}月</i><b>${d}</b></span><span class="cal-dw">${WDAY[t.getDay()]}</span>
    <span class="cal-ev">${body}</span><span class="cal-go">›</span></a>`;
}
function calPage(q) {
  setTab("home");
  const t = new Date(), ty = t.getFullYear(), tm = t.getMonth() + 1, td = t.getDate();
  const mm = String(q.get("ym") || "").match(/^(\d{4})-(\d{1,2})$/);
  let y = mm ? +mm[1] : ty, m = mm ? +mm[2] : tm;
  const days = (COMMON.cal && COMMON.cal.days) || {};
  const ys = Object.keys(days).map(Number).sort((a, b) => a - b);
  const first = ys.length ? ys[0] * 100 + 1 : ty * 100 + tm;
  // 先の月：今月より後は、日程が載っている月までにする
  let last = ty * 100 + tm;
  for (const Y of ys) for (const e of days[Y]) last = Math.max(last, Y * 100 + e[0]);
  const ym = Math.min(Math.max(y * 100 + m, first), last);
  y = Math.floor(ym / 100); m = ym % 100;
  const mv = (k) => { const z = new Date(y, m - 1 + k, 1); return `${z.getFullYear()}-${z.getMonth() + 1}`; };
  const isNow = y === ty && m === tm;
  const sel0 = isNow ? td : (+q.get("d") || 0);
  const kaiki = ((COMMON.cal && COMMON.cal.kaiki) || []).filter(([, a, b]) =>
    a[0] * 100 + a[1] <= ym && b[0] * 100 + b[1] >= ym);
  const inK = (d) => kaiki.some(([, a, b]) => { const k = ym * 100 + d; return a[0] * 10000 + a[1] * 100 + a[2] <= k && k <= b[0] * 10000 + b[1] * 100 + b[2]; });
  const firstW = new Date(y, m - 1, 1).getDay(), lastD = new Date(y, m, 0).getDate();
  const cells = [];
  for (let i = 0; i < firstW; i++) cells.push(0);
  for (let d = 1; d <= lastD; d++) cells.push(d);
  while (cells.length % 7) cells.push(0);
  const md = (a) => `${a[1]}月${a[2]}日`;
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>議会カレンダー</h1>
    <div class="cal-box">
      <div class="cal-hd">${ym > first ? `<a class="cal-nav" href="#/cal?ym=${mv(-1)}" data-r="1" aria-label="前の月">‹</a>` : `<span class="cal-nav off"></span>`}
        <b>${wareki(y)}（${y}年）${m}月</b>
        ${ym < last ? `<a class="cal-nav" href="#/cal?ym=${mv(1)}" data-r="1" aria-label="次の月">›</a>` : `<span class="cal-nav off"></span>`}</div>
      ${kaiki.map(([n, a, b]) => `<div class="cal-kaiki">■ ${esc(n)}　${md(a)}〜${a[0] === b[0] && a[1] === b[1] ? b[2] + "日" : md(b)}</div>`).join("")}
      <div class="cal-wk">${[...WDAY].map((w) => `<span>${w}</span>`).join("")}</div>
      <div class="cal-grid">${cells.map((d, i) => d ? `<div class="cal-d${i % 7 === 0 ? " sun" : ""}${i % 7 === 6 ? " sat" : ""}${isNow && d === td ? " today" : ""}${inK(d) ? " ink" : ""}" data-d="${d}">
          <div class="n"><span>${d}</span></div>${calOn(y, m, d).map((e) => `<span class="cal-bar ck-${e[2]}">${esc(calTiny(e[3]))}</span>`).join("")}</div>` : `<div class="cal-d out"></div>`).join("")}</div>
      <div class="cal-list" id="calList"></div>
    </div>
    <div class="cal-leg">${["h", "j", "t", "y"].map((k) => `<span><i class="ck-${k}"></i>${CAL_KIND[k]}</span>`).join("")}</div>
    <p class="note">出どころ：<a href="https://hiroshima.gijiroku.com/g07_Nittei_Month.asp?Y1=${y}&M1=${m}&ComCls=0" target="_blank" rel="noopener">議会カレンダー ↗</a>（議会運営委員会は載っていません）</p>`;
  view.querySelectorAll("a[data-r]").forEach((a) => a.onclick = (ev) => { ev.preventDefault(); location.replace(a.getAttribute("href")); });
  const pick = (d) => {
    view.querySelectorAll(".cal-d.sel").forEach((x) => x.classList.remove("sel"));
    const c = view.querySelector(`.cal-d[data-d="${d}"]`);
    const box = $("#calList");
    if (!c) { box.innerHTML = `<p class="cal-hint">日を押すと会議が出ます</p>`; return; }
    c.classList.add("sel");
    const evs = calOn(y, m, d);
    const past = y * 10000 + m * 100 + d <= ty * 10000 + tm * 100 + td;
    box.innerHTML = `<h3>${m}月${d}日（${WDAY[new Date(y, m - 1, d).getDay()]}）${isNow && d === td ? "　今日" : ""}</h3>` + (evs.length ? evs.map((e) => {
      const sub = `<span class="cal-k ck-${e[2]}">${CAL_KIND[e[2]]}</span>`;
      const note = e[4] ? `<small>${esc(e[4])}</small>` : "";
      if (e[5].length) return e[5].map(([id, lb]) => `<a class="cal-row ck-${e[2]}" href="#/m/${id}"><i></i><span class="t">${esc(e[3])}${e[5].length > 1 ? `<small>${esc(lb)}</small>` : note}</span>${sub}<span class="go">›</span></a>`).join("");
      const st = !past ? "予定" : e[6] ? `会議録はまだ・<a href="${esc(e[6])}" target="_blank" rel="noopener">録画・録音 ↗</a>` : "会議録はまだ";
      return `<div class="cal-row ck-${e[2]}"><i></i><span class="t">${esc(e[3])}${note}<small class="st">${st}</small></span>${sub}</div>`;
    }).join("") : `<p class="cal-hint">この日は会議がありません</p>`);
  };
  view.querySelectorAll(".cal-d[data-d]").forEach((c) => c.onclick = () => pick(+c.dataset.d));
  pick(sel0);
}

// はじめての方へ（2026-12-12 本人が見本の案Bを選んだ。site/mihon/tsukaikata.html）：
// ホームの検索の下に要点3つの枠。「× 今後は出さない」で隠す（この端末に覚える）。使い方ページ（#/guide）は、ホームのいちばん下からいつでも開ける
const GUIDE_HIDE = "gikai-note-guide-hide";
function guideBoxHTML() {
  if (localStorage.getItem(GUIDE_HIDE)) return "";
  return `<div class="guide-b"><b>はじめての方へ</b>
    <ul><li>要約はAIが作ったもの。必ず全文や手元の資料で確かめてください</li>
      <li>☆で答弁を保存できます</li>
      <li>ホームで「わたしの所属」を登録すると便利です</li></ul>
    <div class="gb-ft"><a href="#/guide">使い方を見る ›</a>
      <button type="button" onclick="try{localStorage.setItem(GUIDE_HIDE,'1')}catch(e){};home()">× 今後は出さない</button></div></div>`;
}

// お知らせ（2026-12-21 本人と決めた。見本 site/mihon/oshirase2.html の案A。紺は札だけ・帯の背景の色なし）：
// 載せるのは「会議録が入った」「速報を入れた」だけ。公開のたびに scripts/oshirase.py が前回から増えた会議を足す（日付＝公開した日）。
// ホームのいちばん上に、いちばん新しい日の分を1行にまとめて14日まで。押すと一覧（#/oshirase）。
// × で閉じると、次のお知らせまで出さない（この端末だけ）。中身は data/oshirase.json → COMMON.oshirase
const OSHIRASE_HIDE = "gikai-note-oshirase-hide";
const OSHIRASE_DAYS = 14;
function oshiraseLatest() {
  const list = COMMON.oshirase || [];
  return list.length ? list.filter((o) => o.d === list[0].d) : [];
}
function oshiraseKey(g) { return g[0].d + "#" + g.length; }
function oshiraseMD(d) { const m = String(d).match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${+m[1]}/${+m[2]}` : esc(d); }
function oshiraseDays(o) {   // 11/20 ／ 3/5〜3/13・7日分
  const ds = o.days || [];
  if (!ds.length) return "";
  return ds.length === 1 ? oshiraseMD(ds[0]) : `${oshiraseMD(ds[0])}〜${oshiraseMD(ds[ds.length - 1])}・${ds.length}日分`;
}
const OSHIRASE_K = { k: "会議録", s: "速報" };
function oshiraseBun(o) { return `${o.t}の${OSHIRASE_K[o.k] || ""}を追加しました`; }
function oshiraseHTML() {
  const g = oshiraseLatest();
  if (!g.length) return "";
  if ((Date.now() - new Date(g[0].d + "T00:00:00")) / 864e5 > OSHIRASE_DAYS) return "";
  try { if (localStorage.getItem(OSHIRASE_HIDE) === oshiraseKey(g)) return ""; } catch (e) {}
  // 2026-12-21 本人：「12/21 速報」だと速報ニュースに見える。「12月定例会の速報を追加しました」の1文だけ（日付は押した先で分かる）
  let t;
  if (g.length === 1) t = oshiraseBun(g[0]);
  else t = Object.keys(OSHIRASE_K).map((k) => [k, g.filter((o) => o.k === k).length]).filter(([, n]) => n)
    .map(([k, n]) => `${OSHIRASE_K[k]}${n}件`).join("・") + "を追加しました";
  return `<div class="osh"><a href="#/oshirase"><span class="osh-f">お知らせ</span><span class="osh-t">${esc(t)}</span><span class="osh-go">›</span></a><button type="button" class="osh-x" aria-label="お知らせを閉じる" onclick="oshiraseHide()">×</button></div>`;
}
function oshiraseHide() {
  const g = oshiraseLatest();
  try { if (g.length) localStorage.setItem(OSHIRASE_HIDE, oshiraseKey(g)); } catch (e) {}
  const b = $(".osh"); if (b) b.remove();
}
function oshirasePage() {
  setTab("home");
  const list = COMMON.oshirase || [];
  const days = [...new Set(list.map((o) => o.d))];
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>お知らせ</h1>
    ${days.length ? days.map((d) => {
      const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
      return `<h2 class="osh-h">${m ? `${wareki(+m[1])}${+m[2]}月${+m[3]}日` : esc(d)}</h2>` + list.filter((o) => o.d === d).map((o) =>
        `<a class="card osh-c" href="#/m/${esc(o.id)}"><span class="tag${o.k === "s" ? " sokuho" : ""}">${OSHIRASE_K[o.k] || ""}</span><span class="osh-l1">${esc(oshiraseBun(o))}</span><span class="osh-l2">${(o.days || []).map(oshiraseMD).join("・")}</span></a>`).join("");
    }).join("") : `<p class="muted">お知らせはありません。</p>`}
    ${list.some((o) => o.k === "s") ? `<p class="osh-note">速報＝会議録が出る前に、録画から作ったもの。会議録が出たら差し替えます。</p>` : ""}`;
}

// ご意見・ご要望（Google フォーム。2026-12-12 本人が作った。返事はしない方針）
const IKEN_FORM = "https://docs.google.com/forms/d/e/1FAIpQLSdfILBRKehHQioakGatQ4qfQ09PAjobkqs0xFif_43a5wHWfw/viewform";
// 「まちがいを知らせる」（2026-12-16 案A）：ご意見のフォームを「まちがいのお知らせ」と、どの画面か（番号・会議・議員・論点・住所）を入れて開く。
// 論点ごとに出し、要約のないやりとり（説明・報告など）は上のボタンの並びに出す。名前などは入れない。
// entry の番号はフォームの質問の番号（フォームの質問を作り直したら変わるので合わせる）
const IKEN_SHURUI = "entry.940868522", IKEN_GAMEN = "entry.1092278734";
function shiraseURL(t, m, n) {
  const tp = n !== undefined ? t.topics[n] : null;
  const who = t.asker ? `${t.asker} 議員` : t.head ? t.head.ttl : "市の説明・報告";
  const gamen = [t.id, `${m.label}（${m.month}/${m.day}）${who}`, tp ? `論点「${tp.title}」` : "", `${APP_URL}#/t/${t.id}${tp ? "/" + n : ""}`].filter(Boolean).join("／");
  return `${IKEN_FORM}?usp=pp_url&${IKEN_SHURUI}=${enc("まちがいのお知らせ")}&${IKEN_GAMEN}=${enc(gamen)}`;
}
function shiraseBtn(t, m, n) {
  return `<a class="shirase" href="${esc(shiraseURL(t, m, n))}" target="_blank" rel="noopener">まちがいを知らせる</a>`;
}
// 使い方ページ（2026-12-12 本人と中身を決めた。前の「このアプリについて」の中身もここへまとめた）
const GUIDE_SECS = ["このアプリについて", "はじめに必ず読んでください", "AIの要約について", "速報について", "使い方", "ホーム画面に追加すると便利です", "保存したものが消えるとき", "ご意見・ご要望"];
function guide(q) {
  setTab("home");
  const ys = [...COMMON.years].map(Number).sort((a, b) => a - b);
  const first = ys[0];
  const h = (i) => `<h2 id="gd${i}" class="gd-h">${i + 1}. ${GUIDE_SECS[i]}</h2>`;
  const ex = COMMON.yougo && COMMON.yougo.terms.some((t) => t.term === "本会議") ? termBtn("本会議", "本会議") : `<u>下線</u>`;
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>使い方</h1>
    <div class="guide">
    <div class="toc gd-toc"><b>目次</b><ol>${GUIDE_SECS.map((s, i) => `<li><a href="#/guide" data-gd="${i}">${s}</a></li>`).join("")}</ol></div>

    ${h(0)}
    <p>広島市の職員向けに、市議会で過去にどんな答弁があったかを、スマホで探しやすくした道具です。</p>
    <ul><li>中身は<b>すべて、広島市議会が公開している公式のデータ</b>（会議録・議決結果・名簿など）です。<b>職場の内部資料は入っていません</b></li>
      <li>入っているのは<b>${wareki(first)}（${first}年）1月から</b>の会議です。年度（4月始まり）ではなく、1月〜12月で区切っています。年は、議会・議案などの画面の上のボタンで切り替えます</li>
      <li>本会議・予算決算特別委員会・常任委員会・特別委員会など、すべての会議の全文が入っています</li></ul>

    ${h(1)}
    <div class="gd-warn">
      <p><b>要約や見出しはAIが作っています。まちがうことがあります。</b>答弁を使うときは、必ず全文や手元の資料で確かめてください。</p>
      <p><b>全文</b>は、会議録をそのまま載せています。</p>
    </div>
    <ul><li><b>会議録がまだ公開されていない会議</b>は、入っていないか、録画の音声から文字にした<b>「速報」</b>です（下の「速報について」）</li>
      <li>どこまで入っているかは、下の「いつまで入っている？」で確かめられます（ホームのいちばん下にもあります）</li>
      <li><b>局で絞り込んだ結果は、まれに漏れや入れ違いがあります</b>（局は役職の名前から自動で分けているため）</li></ul>
    ${shurokuHTML()}

    ${h(2)}
    <p>答弁の要点を短くまとめた「答弁の要約（AI）」は、すべての答弁にあるわけではありません。</p>
    <ul><li><b>作ったもの</b>：市長・副市長、道路交通局、都市整備局、財政局、危機管理室、企画総務局、経済観光局、市民局、環境局、下水道局、水道局、消防局、こども未来局、健康福祉局、教育委員会の答弁（令和4〜8年）</li>
      <li><b>ほかの局</b>：順に作っています</li>
      <li>道路交通局・都市整備局の説明・報告の一部にも要約があります</li>
      <li>要約がない答弁も、<b>全文と検索</b>では見られます。速報で要約がまだのものには「要約まだ」の札が付きます</li></ul>

    ${h(3)}
    <p>市の会議録は、会議から公開まで数か月から1年近くかかることがあります。その間の会議の一部を、<b>録画の音声から文字に起こして</b>、「速報」の札をつけて載せていきます。</p>
    <ul><li>今のところ、<b class="mk">道路交通局が関係する会議だけ</b>です（建設委員会、都市活性化対策特別委員会、決算特別委員会の建設関係と総括質疑、本会議の一般質問）</li>
      <li>要約は、市長・副市長・道路交通局の答弁と、都市整備局の答弁（順に足しています）です</li>
      <li>音声からの文字起こしなので、聞き取りのまちがいがあります。発言した課長・局長などは、名前を入れず役職だけにしています</li>
      <li>会議録が公開されたら、正式な会議録に置き換えます（速報のない会議も、そのときに入ります）</li></ul>

    ${h(4)}
    <h3>言葉で探す</h3>
    <p>ホームの検索の欄に、言葉や議員の名前を入れます。ほかの画面では、右上の虫めがねを押すと検索の欄が開きます。言葉をスペースで区切ると、全部を含むものを探します（議員や答えた人の名前も含めます）。全角・半角、大文字・小文字のちがいは気にしません。</p>
    <h3>わたしの所属を登録する</h3>
    <p>ホームの「わたしの所属」で自分の局や役職を選ぶと、関係する答弁がホームに並びます。議会タブでも、自分の所属が答えた会議を絞り込めます。議員の画面には、その議員が自分の局に聞いたことの入口が出ます。</p>
    <h3>☆で答弁を保存する</h3>
    <p>気に入った答弁は ☆ を押すと保存できます。保存した答弁は、下の「保存」タブからまとめて見られます。</p>
    <h3>フォルダに分ける</h3>
    <p>保存した答弁は、名前をつけたフォルダに分けられます。1つの答弁を、いくつものフォルダに入れることもできます。</p>
    <h3>議案タブ</h3>
    <p>議会ごとに、どんな議案が出て、どう決まったか（会派ごとの賛否）が見られます。</p>
    <h3>用語の説明</h3>
    <p>下線の引いてある言葉（例：${ex}）は、押すと説明が出ます。議会のしくみに詳しくない方は、ぜひ見てみてください。</p>

    ${h(5)}
    <p>スマホのホーム画面にアイコンを置くと、アプリのように開けます。</p>
    <ul><li><b>iPhone（Safari）</b>：下の共有ボタン（□に↑）→「ホーム画面に追加」</li>
      <li><b>Android（Chrome）</b>：右上の︙ →「ホーム画面に追加」</li></ul>
    <p>iPhoneは、ホーム画面から開くと、保存した答弁が消えにくくなります（次の項目）。</p>

    ${h(6)}
    <p>保存した答弁・わたしの所属・覚えた合言葉は、<b>このスマホのブラウザの中だけ</b>にあります。ほかの人や、ほかのスマホからは見えません。次のときは消えます。</p>
    <ul><li>ブラウザの「Cookie とサイトデータ」（iPhone は「履歴と Web サイトデータ」）を消したとき。キャッシュだけを消すなら残ります</li>
      <li>iPhone の Safari で、7日くらい開かない日が続いたとき。<b>ホーム画面に追加したアイコンから開けば消えません</b></li>
      <li>シークレット（プライベート）モードで開いて、閉じたとき</li></ul>
    <p>機種変更のときや、大事な保存は、「保存」タブの「書き出し」でファイルにしておくと安心です。</p>

    ${h(7)}
    <p>まちがいや、こうしてほしいところがあれば、<a href="${IKEN_FORM}" target="_blank" rel="noopener">ご意見・ご要望のフォーム ↗</a>から送ってください。お名前は要りません。</p>
    <p>個別のお返事はしていません。いただいたご意見は、直すときの参考にします。</p>
    <p class="muted">職場の内部の情報や、個人の名前は書かないでください。</p>

    ${localStorage.getItem(GUIDE_HIDE) ? `<button class="more" onclick="localStorage.removeItem(GUIDE_HIDE);location.hash='#/'">ホームの「はじめての方へ」をまた出す</button>` : ""}
    ${localStorage.getItem(KEY_STORE) ? `<button class="more" onclick="if(confirm('この端末に覚えた合言葉を消しますか？')){localStorage.removeItem('${KEY_STORE}');location.reload();}">この端末の合言葉を消す</button>` : ""}
    </div>`;
  view.querySelectorAll(".gd-toc a[data-gd]").forEach((a) => a.onclick = (e) => { e.preventDefault(); document.getElementById("gd" + a.dataset.gd)?.scrollIntoView({ block: "start" }); });
  // #/guide?s=6 のように来たら、その節へ（保存の画面の「くわしく」など）
  const sec = q && q.get("s");
  if (sec) setTimeout(() => document.getElementById("gd" + sec)?.scrollIntoView({ block: "start" }), 0);
}
// 収録状況（いつの会議録まで入っているか）。議会カレンダーの「開かれた会議」と、取り込んだ会議録を突き合わせたもの（build_site_data.py）
const SHUROKU_KINDS = ["本会議", "予算・決算", "常任委員会", "特別委員会"];
let SHUROKU_OPEN = false;
function shurokuHTML() {
  const s = COMMON.shuroku;
  if (!s || !Object.keys(s.years).length) return "";
  const ys = Object.keys(s.years).map(Number).sort((a, b) => a - b);
  const latest = (kind) => {   // 会議録がある、いちばん新しい年と月
    for (const y of [...ys].reverse()) { const st = s.years[y][kind]; if (st.last) return `${wareki(y)}${st.last[0]}月`; }
    return "まだ";
  };
  const cell = (st) => !st.total ? "－" : st.have === st.total ? "全部"
    : (st.last ? `${st.last[0]}月まで` : "まだ");
  const [bm, bd] = s.built.split("-").slice(1).map(Number);
  return `<details class="card shuroku" ${SHUROKU_OPEN ? "open" : ""} ontoggle="SHUROKU_OPEN=this.open">
    <summary><div class="row"><span class="ttl">いつまで入っている？</span><span class="count">${bm}月${bd}日 更新</span></div>
      <div class="meta">会議録：本会議は${latest("本会議")}まで／常任委員会は${latest("常任委員会")}まで</div></summary>
    <table class="shuroku-t"><tr><th></th>${ys.map((y) => `<th>${wareki(y).replace("令和", "R").replace("年", "")}</th>`).join("")}</tr>
      ${SHUROKU_KINDS.map((k) => `<tr><th>${k}</th>${ys.map((y) => `<td class="${s.years[y][k].have === s.years[y][k].total ? "" : "yet"}">${cell(s.years[y][k])}</td>`).join("")}</tr>`).join("")}
    </table>
    ${s.gian ? `<p class="meta">議案と賛否：${esc(s.gian.title)}（${+s.gian.date.slice(5, 7)}月${+s.gian.date.slice(8)}日）まで</p>` : ""}
    <p class="meta">まだ入っていない会議は、議会タブの各月に録画へのリンクを付けて出しています。委員会の会議録は、市の公開が本会議よりかなり遅れます。</p>
  </details>`;
}

// 最近の検索（2026-12-09 本人の希望・案B）：検索した言葉をこの端末だけに覚え、ホームの検索の下に新しい順で出す。
// 前にあった「よく出る言葉」（決まった言葉の並び）は、人によって見たいものが違うので外した。
const QHIST_STORE = "gikai-note-qhist";
const QHIST_MAX = 8;
function qhistLoad() {
  try { const a = JSON.parse(localStorage.getItem(QHIST_STORE) || "[]"); return Array.isArray(a) ? a.filter((w) => typeof w === "string") : []; }
  catch (e) { return []; }
}
function qhistSave(a) { try { localStorage.setItem(QHIST_STORE, JSON.stringify(a)); } catch (e) { /* 保存できなくても検索はできる */ } }
function qhistAdd(w) { qhistSave([w, ...qhistLoad().filter((x) => x !== w)].slice(0, QHIST_MAX)); }
function qhistDel(i) { const a = qhistLoad(); a.splice(i, 1); qhistSave(a); home(); }
function qhistClear() { if (confirm("最近の検索を全部消しますか？")) { qhistSave([]); home(); } }
function qhistHTML() {
  const a = qhistLoad();
  if (!a.length) return "";
  return `<div class="rhead"><span>最近の検索</span><button type="button" onclick="qhistClear()">全部消す</button></div>
    <div class="chips">${a.map((w, i) => `<span class="chip rx"><a href="#/search?q=${enc(w)}&all=1">${esc(w)}</a><button type="button" class="x" aria-label="「${esc(w)}」を消す" onclick="qhistDel(${i})">×</button></span>`).join("")}</div>`;
}
// 検索の言葉に当てはまる議員（名前・よみ）。検索の画面のいちばん上に出す
function memberHits(v) {
  const s = v.trim().replace(/\s/g, "");
  if (s.length < 2) return [];
  const past = [...IDX.ninki.entries()].filter(([n]) => !IDX.meibo.has(n)).map(([, a]) => a[0].g);
  const all = [...IDX.meibo.values(), ...past,
    ...[...IDX.byAsker.keys()].filter((n) => !IDX.meibo.has(n) && !IDX.ninki.has(n)).map((n) => ({ name: n }))];
  const ok = (g) => g.name.replace(/\s/g, "").includes(s) || (g.yomi || "").replace(/\s/g, "").includes(s);
  return all.filter((g) => g.name === s).concat(all.filter((g) => g.name !== s && ok(g))).slice(0, 5);
}
// いちばん新しい会議（議会タブはいちばん新しい月を開いて見せる）
function latestMeeting() {
  return [...D.meetings].sort((a, b) => b.year - a.year || b.month - a.month || b.day - a.day)[0];
}

// 議会タブの絞り込み（2026-12-10）：種類はいくつでも選べる。予算・決算／常任委員会／特別委員会は、その中の委員会も選べる
// アドレスは #/kaigi?kind=常任委員会,特別委員会&sub=建設委員会 の形。sub はその年に実際にあった委員会の名前（分科会は親の委員会にまとめる）
const KAIGI_KINDS = ["本会議", "予算・決算", "常任委員会", "特別委員会", "議会運営委員会"];
const SUB_KINDS = ["予算・決算", "常任委員会", "特別委員会"];
const SUBBOX_STORE = "gikai-note-subbox"; // 委員会の枠をたたんでいるか
const SUB_ORDER = ["予算特別", "決算特別", "総務", "経済観光環境", "こども文教", "厚生", "建設", "消防上下水道",
  "大都市税財政", "安心社会づくり", "都市活性化"];
const subName = (m) => m.label.replace(/\s*第\d+分科会/, "").replace(/（.*?）/g, "").trim();
const subShort = (n) => n.endsWith("対策特別委員会") ? n.slice(0, -7) : n.replace(/委員会$/, "");
function kaigiFilter(q) {
  const csv = (v) => (v || "").split(",").map((s) => s.trim()).filter(Boolean);
  const kinds = csv(q.get("kind")).filter((k) => KAIGI_KINDS.includes(k));
  const subs = csv(q.get("sub"));
  // 種類ごとの委員会の名前（その年の会議録と、まだ入っていない会議から）
  const names = {};
  for (const m of [...D.meetings, ...(D.mikokai || [])]) {
    if (!SUB_KINDS.includes(m.kind)) continue;
    (names[m.kind] ||= new Set()).add(subName(m));
  }
  // 並びは市議会の名簿の順。知らない名前（年が変わって増えた委員会など）は後ろに
  const ord = (n) => { const i = SUB_ORDER.findIndex((s) => n.startsWith(s)); return i < 0 ? 99 : i; };
  for (const k in names) names[k] = [...names[k]].sort((a, b) => ord(a) - ord(b) || a.localeCompare(b, "ja"));
  // 種類の中で選んだ委員会（その年にないものは除く。何も選ばなければその種類の全部）
  const picked = (k) => (names[k] || []).filter((n) => subs.includes(n));
  const okKind = (m) => !kinds.length || (kinds.includes(m.kind) && (!picked(m.kind).length || picked(m.kind).includes(subName(m))));
  // わたしの所属（2026-12-10 本人の希望）：その局のだれかが答えた会議だけ。会議録がまだの会議は、局の受け持ちの委員会なら出す
  const my = q.get("my") === "1" && MY?.kyoku ? MY.kyoku : "";
  const iin = my ? myIinkai(my) : null;
  const ok = (m) => okKind(m) && (!my || (!m.threads ? iin.has(subName(m)) : myCount(m, my) > 0));
  return { kinds, subs, names, picked, ok, my };
}
// 局の受け持ちの常任委員会（市議会の委員会の所管）＋その年に局が答えたことのある委員会（特別委員会など）
const KYOKU_IINKAI = {
  "企画総務局": "総務委員会", "財政局": "総務委員会", "市民局": "総務委員会", "危機管理室": "総務委員会",
  "経済観光局": "経済観光環境委員会", "環境局": "経済観光環境委員会",
  "こども未来局": "こども文教委員会", "教育委員会": "こども文教委員会", "健康福祉局": "厚生委員会",
  "都市整備局": "建設委員会", "道路交通局": "建設委員会",
  "消防局": "消防上下水道委員会", "下水道局": "消防上下水道委員会", "水道局": "消防上下水道委員会",
};
function myIinkai(kyoku) {
  const set = new Set(KYOKU_IINKAI[kyoku] ? [KYOKU_IINKAI[kyoku]] : []);
  for (const m of D.meetings) if (SUB_KINDS.includes(m.kind) && myCount(m, kyoku) > 0) set.add(subName(m));
  return set;
}
// その会議で、局のだれかが答えた（説明した）やりとりの数
function myCount(m, kyoku) { return (m.threads || []).filter((id) => isMine(IDX.thread.get(id), kyoku)).length; }
function isMine(t, kyoku) { return !!kyoku && (t.kyokus || []).includes(kyoku); }
let KAIGI_MY = "";   // 議会の一覧を「わたしの所属」で絞っているときの局（件数の出し方を変える）
function kaigiHash0(kinds, subs, extra = "") {
  const p = [];
  if (kinds.length) p.push(`kind=${kinds.map(enc).join(",")}`);
  if (kinds.length && subs.length) p.push(`sub=${subs.map(enc).join(",")}`);
  if (extra) p.push(extra);
  return `#/kaigi${p.length ? "?" + p.join("&") : ""}`;
}
function kaigiChips(f) {
  const { kinds, subs, names, picked } = f;
  const toggle = (arr, x) => arr.includes(x) ? arr.filter((y) => y !== x) : [...arr, x];
  const kaigiHash = (k, s) => kaigiHash0(k, s, f.my ? "my=1" : "");
  // 所属を登録している人だけ、先頭に「★わたしの所属」（ほかのボタンと組み合わせられる）
  const myChip = MY?.kyoku ? `<a class="chip mychip ${f.my ? "on" : ""}" href="${kaigiHash0(kinds, subs, f.my ? "" : "my=1")}">★ わたしの所属</a>` : "";
  let html = `<div class="chips kchips">${myChip}<a class="chip all ${kinds.length ? "" : "on"}" href="${kaigiHash([], [])}">すべて</a>${KAIGI_KINDS.map((k) => {
    const nk = toggle(kinds, k);
    // 種類を外したら、その中で選んでいた委員会も外す
    const ns = kinds.includes(k) ? subs.filter((s) => !(names[k] || []).includes(s)) : subs;
    return `<a class="chip ${kinds.includes(k) ? "on" : ""}" href="${kaigiHash(nk, ns)}">${k}</a>`;
  }).join("")}</div>`;
  const lines = SUB_KINDS.filter((k) => kinds.includes(k) && (names[k] || []).length > 1);
  if (!lines.length) return html;
  const sel = lines.flatMap((k) => picked(k).map(subShort));
  const closed = localStorage.getItem(SUBBOX_STORE) === "1";
  const head = sel.length ? sel.join("・") : "委員会でしぼる（押さなければ全部）";
  const short = { "予算・決算": "予算<br>決算", "常任委員会": "常任", "特別委員会": "特別" };
  html += `<div class="subbox${closed ? " closed" : ""}"><div class="sbh"><span class="${sel.length ? "" : "muted"}">${esc(head)}</span>
    <button type="button" class="tg" onclick="toggleSubbox()">${closed ? "ひらく ▾" : "たたむ ▴"}</button></div>
    ${closed ? "" : lines.map((k) => `<div class="sbl"><span class="k">${short[k]}</span><div class="chips">${names[k].map((n) =>
      `<a class="chip ${subs.includes(n) ? "on" : ""}" href="${kaigiHash(kinds, toggle(subs, n))}">${esc(subShort(n))}</a>`).join("")}</div></div>`).join("")}</div>`;
  return html;
}
function toggleSubbox() {
  localStorage.setItem(SUBBOX_STORE, localStorage.getItem(SUBBOX_STORE) === "1" ? "0" : "1");
  kaigi(params().q);
}

let KCHIPS_X = 0;
function kaigi(q) {
  setTab("kaigi");
  LAST_KAIGI = { y: CUR, h: location.hash || "#/kaigi" };
  const f = kaigiFilter(q);
  KAIGI_MY = f.my;
  const kind = (f.kinds.length ? f.kinds.join(",") + "|" + f.subs.join(",") : "すべて") + (f.my ? "|my" : "");
  const list = D.meetings.filter(f.ok)
    .sort((a, b) => b.year - a.year || b.month - a.month || b.day - a.day);
  // 開かれたのに会議録がまだ入っていない会議（議会カレンダーから）
  const miss = (D.mikokai || []).filter(f.ok).map((x) => ({ ...x, year: CUR, miss: true }))
    .sort((a, b) => b.month - a.month || b.day - a.day);
  // 「1年の流れ」は題名の右の小さな字へ（2026-12-23 本人「枠が3つも4つも続いてる」。案2）
  const flow = nenpyoHTML(q.get("nenpyo") === "1");
  let html = `<div class="h1row"><h1>議会</h1>${flow ? `<a href="#" onclick="const d=document.getElementById('nenpyo');d.open=!d.open;return false;">1年の流れ？</a>` : ""}</div>${flow}${yearChips()}${kaigiChips(f)}`;
  // 特別委員会だけを選んだときは、テーマ別の入口も出す（委員会を選んでいればその委員会だけ）
  if (f.kinds.length === 1 && f.kinds[0] === "特別委員会" && COMMON.themes) {
    const pk = f.picked("特別委員会");
    const th = Object.keys(COMMON.themes).filter((n) => !pk.length || pk.includes(n));
    if (th.length) html += `<h2>テーマ別に見る</h2>${th.map((n) =>
      `<a class="card row" href="#/iin/${enc(n)}"><span class="ttl">${esc(n)}</span><span class="count">${themeFrom(n)}</span></a>`).join("")}<h2>会議の一覧</h2>`;
  }
  // 月ごとに分け、見出しをたためるようにする。たたんだ月は横に会議名、開いた月は会議録の公開の具合を小さく出す
  const months = [];
  for (const m of [...list, ...miss].sort((a, b) => b.year - a.year || b.month - a.month || b.day - a.day)) {
    const ym = `${m.year}年${m.month}月`;
    if (!months.length || months[months.length - 1].ym !== ym) months.push({ ym, items: [], miss: [] });
    months[months.length - 1][m.miss ? "miss" : "items"].push(m);
  }
  const key = `${CUR}|${kind}`;
  if (!MONTH_OPEN.has(key)) MONTH_OPEN.set(key, new Set(months.length ? [months[0].ym] : []));
  const open = MONTH_OPEN.get(key);
  for (const { ym, items, miss: ms } of months) {
    // 月の並びは新しい順のまま、月の中は古い日から1本の予定表に（2026-12-23 本人が見本 site/mihon/gikai-miyasuku.html の案B）
    const nMada = ms.length + items.filter((m) => m.sokuho).length;
    const all = [...items, ...ms.map((x) => ({ ...x, threads: [] }))].sort((a, b) => a.day - b.day);
    html += `<details class="month mday" data-ym="${ym}"${open.has(ym) ? " open" : ""}>
      <summary><span class="mh"><b>${ym.replace(/^\d+年/, "")}</b><small class="msub">${esc(meetingGroups(all).map((g) => g.short).join("・"))}</small>${
        nMada ? `<small class="mst">${ms.length + items.length === nMada ? "会議録はまだ出ていません" : "会議録は一部まだ"}</small>` : ""}</span></summary>
      <div class="dlist">${dayRows(all)}</div>
    </details>`;
  }
  if (!months.length) html += `<p class="muted">${wareki(CUR)}は、選んだ会議がありません。</p>`;
  view.innerHTML = html;
  // 種類のボタンは横に動かす1行。押して作り直しても、動かした位置のまま
  const kc = view.querySelector(".kchips");
  kc.scrollLeft = KCHIPS_X;
  // 選んでいるボタンが1つも見えていなければ、見える所まで動かす
  const on = [...kc.querySelectorAll(".chip.on")], kr = kc.getBoundingClientRect();
  if (on.length && !on.some((c) => { const r = c.getBoundingClientRect(); return r.left >= kr.left && r.right <= kr.right; }))
    kc.scrollLeft += on[0].getBoundingClientRect().left - kr.left - 14;
  kc.addEventListener("scroll", () => { KCHIPS_X = kc.scrollLeft; }, { passive: true });
  view.querySelectorAll("details.month").forEach((d) => d.addEventListener("toggle", (e) => {
    e.stopPropagation();
    const k = d.dataset.ym;
    d.open ? open.add(k) : open.delete(k);
  }));
}
// 月の中の予定表。同じ日の会議は日付を1回だけ出し、会議録がまだの会議はその日の最後の1行にまとめる（名前を押すと録画）
function dayRows(all) {
  const ord = (m) => (MEETING_ORDER.indexOf(m.kind) + 1) || 99;
  const cont = new Set();   // 「2月定例会の続き」は、月のはじめの1回だけ
  return [...new Set(all.map((m) => m.day))].map((day) => {
    const ms = all.filter((m) => m.day === day).sort((a, b) => ord(a) - ord(b) || a.label.localeCompare(b.label, "ja"));
    const x = ms[0], miss = ms.filter((m) => m.miss);
    const wd = WDAY[new Date(x.year, x.month - 1, day).getDay()];
    const rows = ms.filter((m) => !m.miss).map((m) => dayRow(m, wd, cont));
    if (miss.length) rows.push(`<div class="drow off"><span class="dmid"><span class="dnames">${miss.map((m) => {
      const n = esc((m.kind === "本会議" ? "本会議" : subShort(subName(m))) + (m.note ? `（${m.note}）` : ""));
      return m.video ? `<a href="${esc(m.video)}" target="_blank" rel="noopener">${n}<i>録画›</i></a>` : `<span>${n}</span>`;
    }).join("")}</span><small>会議録はまだ</small></span></div>`);
    return `<div class="dday"><span class="dd"><b>${day}</b><small>${wd}</small></span><div class="drows">${rows.join("")}</div></div>`;
  }).join("");
}
// 会議1回分の行：名前（本会議は何をした日か）と、質問した議員
function dayRow(m, wd, cont) {
  const what = m.kind === "本会議" ? honkaiWhat(m) : "";
  const no = parseInt(m.no, 10) || 0;
  const nth = m.kind === "予算・決算" && D.meetings.some((x) => x.label === m.label && parseInt(x.no, 10) > 1) && no ? ` ${no}日目` : "";
  const ttl = m.kind === "本会議" ? (/臨時会/.test(m.label) ? "臨時会" : "本会議") : m.label.replace(/（.*?）$/, "") + nth;
  const c = contNote(m).match(/^(\d+月)から/);
  let sub = "";
  if (c && !cont.has(m.kind)) { cont.add(m.kind); if (m.kind === "本会議") sub = `<small>${esc(m.label)}の続き</small>`; }
  const ask = dayAskers(m);
  return `<a class="drow" href="#/m/${m.id}" aria-label="${m.month}月${m.day}日（${wd}）${esc(ttl + (what ? " " + what : "") + (m.sokuho ? " 速報" : ""))}">
    <span class="dmid"><span class="dttl">${esc(ttl)}${what ? `<span class="dwhat">${esc(what)}</span>` : ""}${m.sokuho ? `<span class="dsoku">速報</span>` : ""}</span>${sub}${
      KAIGI_MY ? `<small><span class="mycount">${esc(KAIGI_MY)} ${myCount(m, KAIGI_MY)}件</span>／全${m.threads.length}件</small>` : ""}${
      ask.length ? `<small>質問：${ask.slice(0, 5).map((n, i, a) => `<span class="nb">${esc(n)}${i < a.length - 1 ? "、" : ""}</span>`).join("")}${ask.length > 5 ? ` <span class="nb">ほか${ask.length - 5}人</span>` : ""}</small>` : ""}</span>
    <span class="go">›</span></a>`;
}
// 質問した議員（討論・修正案の説明・委員長の報告など、市の答弁がないものは入れない）
function dayAskers(m) {
  return [...new Set(m.threads.map((id) => IDX.thread.get(id))
    .filter((t) => t && t.type === "質疑" && t.asker && !t.touron && !t.shuusei && t.items.some((i) => i[1] === "◎")).map((t) => t.asker))];
}
// 本会議で何をした日か。会議録の言葉から決め、手がかりがなければ空（「本会議」とだけ出す）
function honkaiWhat(m) {
  const ts = m.threads.map((id) => IDX.thread.get(id)).filter(Boolean);
  const q = ts.filter((t) => t.type === "質疑");
  const head = (w) => q.some((t) => (t.items[0]?.[5] || "").slice(0, 400).includes(w));
  if (head("総括質問")) return "総括質問";
  if (head("一般質問")) return "一般質問";
  const touron = q.some((t) => t.touron || t.shuusei);
  const setsumei = ts.some((t) => t.type !== "質疑" && !/諸般の報告|感謝状|指名表|辞職願|あいさつ/.test(t.head?.ttl || "")
    && /(^|[^決])議案|予算案/.test((t.head?.ttl || "") + (t.items[0]?.[5] || "").slice(0, 200)));
  const first = m.no === "01号" || (m.sokuho && !q.length);
  if (first && setsumei) return "議案の説明" + (dayAskers(m).length ? "・質疑" : "") + (touron ? "・討論" : "");
  return touron ? "討論・採決" : "";
}
// 月の中の会議を、まとまり（本会議／予算・決算／常任委員会／特別委員会／議会運営委員会）ごとに分ける
const MEETING_ORDER = ["本会議", "予算・決算", "常任委員会", "特別委員会", "議会運営委員会"];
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
      short = [...new Set(names.map((n) => n.replace(/（.*?）/g, "").trim()))].join("・");
    } else if (k === "常任委員会" || k === "特別委員会") {
      title = names.length === 1 ? names[0] : k;
      short = names.length === 1 ? names[0] : `${k}${names.length}つ`;
    } else { title = short = k; }
    return { key: k, kind: k, title, short, names, items: ms };
  });
}
// 月をまたぐ会期（2月定例会は3月まで、決算特別委員会は9月から10月）：同じ会議がほかの月にもあれば「2月からの続き」「3月に続く」（2026-12-14）
function contNote(m) {
  if (m.kind !== "本会議" && m.kind !== "予算・決算") return "";
  const base = (x) => x.label.replace(/\s*第\d+分科会/, "");
  const ms = D.meetings.filter((x) => x.kind === m.kind && base(x) === base(m)).map((x) => x.month);
  const before = ms.filter((x) => x < m.month), after = ms.filter((x) => x > m.month);
  return before.length ? `${Math.min(...before)}月からの続き` : after.length ? `${Math.min(...after)}月に続く` : "";
}
const WDAY = "日月火水木金土";
const MONTH_OPEN = new Map(); // 開いている月（年と種類ごと。一覧に戻っても同じ形にする）
// 最後に見た議会の一覧（絞り込みごと）。会議の画面の「‹ 議会の一覧」でそこへ戻る（2026-12-10 本人の希望）。見ていた位置は SCROLL が戻す
let LAST_KAIGI = null;
const kaigiBack = () => LAST_KAIGI && LAST_KAIGI.y === CUR ? LAST_KAIGI.h : "#/kaigi";

function meeting(id) {
  setTab("kaigi");
  const m = IDX.meeting.get(id);
  if (!m && SOKU.o.has(id)) { location.replace(`#/m/${SOKU.o.get(id)}`); return; }   // 正式に差し替わった速報の古いリンク（お知らせなど）は、正式の会議へ（2026-12-21 点検）
  if (!m) { location.replace("#/"); return; }   // 見つからないときはホームへ（見ている年のデータで出し直す）
  const ts = m.threads.map((x) => IDX.thread.get(x));
  NAV_LABEL = `${m.label}（${m.month}/${m.day}）`;
  view.innerHTML = `<a class="back" href="${kaigiBack()}">‹ 議会の一覧</a>
    <h1>${tl(m.label)}</h1><div class="muted">${date(m)}${m.sokuho ? "" : `（${esc(m.no)}）`}</div>
    ${m.sokuho ? `<p class="note sokuho-note"><b>速報</b>　録画の自動文字起こしで、公式の会議録ではありません。聞き間違いがあります。<a href="${m.video}" target="_blank">録画を見る</a></p>` : ""}
    ${meetingRole(m)}
    ${sessionButton(m)}
    ${COMMON.themes?.[m.label] ? `<a class="card row" href="#/iin/${enc(m.label)}"><span class="ttl">この委員会をテーマ別に見る</span><span class="count">${themeFrom(m.label)}</span></a>` : ""}
    ${ts.length ? myFirst(ts) : noQA(m)}`;
}
// 所属を登録していれば、その局が答えたやりとりを上にまとめ、印を付ける（2026-12-10）。
// 特別委員会のテーマ別の段は順番に意味があるので、並べ替えずに印だけ付ける
function myFirst(ts) {
  const k = MY?.kyoku;
  const mine = ts.filter((t) => isMine(t, k));
  if (!mine.length || mine.length === ts.length || ts.some((t) => t.agenda)) return agendaCards(ts);
  const rest = ts.filter((t) => !isMine(t, k));
  return `<h2 class="myh">★ ${esc(k)}が答えたもの（${mine.length}件）</h2>${mine.map((t) => threadCard(t, { noMine: true })).join("")}
    <h2>ほかのやりとり（${rest.length}件）</h2>${rest.map((t) => threadCard(t)).join("")}`;
}
// 質疑のない会議：本文（委員長の進行など）を読めるようにする（2026-12-09）
function noQA(m) {
  const sp = m.speeches || [];
  if (!sp.length) return `<p class="muted">質問と答弁はありません（議事の進行だけの日です）。</p>`;
  return `<p class="note">質問と答弁のない日です（議事の進行だけ）。</p>
    <h2>全文（${sp.length}件の発言）</h2>${sp.map((i) => speechHTML(i, { whole: true })).join("")}`;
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
  return html;
}

// 特別委員会のテーマ別（年をまたいで、同じテーマの会議を古い順に）
// 2026-12-12 本人の希望で2つ直した：①テーマは任期ごとに決まるので、任期の見出しで分け、テーマごとに期間（何年何月〜何年何月）を出す。
// 任期は、そのテーマのいちばん新しい会議の日で決める（「公共交通を軸とした…」のように前の任期から続くテーマは今の任期の側に置き、期間は前の任期から）。
// ②会議のカードは日付の行だけにたたみ、押すとその場で開く（中身は前のまま＝市の説明・議員・質問の見出し。会議の画面へのリンクは開いた中に）
const wy = (y) => (y === 2019 ? "令和元年" : wareki(y));
const ymdNum = (e) => e.y * 10000 + e.mo * 100 + e.d;
function iinSpan(b) {
  const es = b.smalls.flatMap((s) => s.entries);
  const a = es.reduce((x, e) => (ymdNum(e) < ymdNum(x) ? e : x)), z = es.reduce((x, e) => (ymdNum(e) > ymdNum(x) ? e : x));
  const days = new Set(es.map((e) => e.m)).size;
  const f = `${wy(a.y)}${a.mo}月`, t = `${wy(z.y)}${z.mo}月`;
  return { last: ymdNum(z), text: f === t ? f : `${f}〜${t.replace(/^令和(\d+|元)年/, (m) => (a.y === z.y ? "" : m))}`, days };
}
function iinTerm(v) {
  const ns = COMMON.ninki || [];
  const i = ns.findIndex((n) => v >= +n.from.replaceAll("-", "") && v <= +n.to.replaceAll("-", ""));
  if (i < 0) return { key: "?", label: "任期の分からないテーマ" };
  const n = ns[i], [fy, fm] = n.from.split("-").map(Number), [ty, tm] = n.to.split("-").map(Number);
  return { key: n.id, label: n.genzai ? `今の任期のテーマ（${wy(fy)}${fm}月〜）` : `${i === 1 ? "前の任期" : ninkiLabel(n) + "の任期"}のテーマ（${wy(fy)}${fm}月〜${wy(ty)}${tm}月）` };
}
// 議会タブの「テーマ別に見る」の右に出す、いちばん古い年（2026-12-12。前は「令和6年から」と決め打ちだった）
const themeFrom = (name) => `${wareki(Math.min(...(COMMON.themes?.[name] || []).flatMap((b) => b.smalls.flatMap((s) => s.entries.map((e) => e.y)))))}から`;
function iinkai(name) {
  setTab("kaigi");
  const bigs = COMMON.themes?.[name];
  if (!bigs) return home();
  const eopen = IIN_EOPEN.get(name) || new Set();
  IIN_EOPEN.set(name, eopen);
  const thLink = ([id, asker, titles]) => `<a class="iin-t" href="#/t/${id}"><b>${asker ? esc(asker) + " 議員" : "市の説明"}</b>${titles.length ? `<span>${titles.map(esc).join("・")}</span>` : ""}</a>`;
  const entry = (b, sm) => (e) => {
    const k = `${b.big}|${sm.small}|${e.m}`;
    const setsu = e.t.some(([, a]) => !a), n = new Set(e.t.filter(([, a]) => a).map(([, a]) => a)).size;
    const cnt = [setsu ? "説明" : "", n ? `質問${n}人` : ""].filter(Boolean).join("・");
    return `<details class="card iin-e" data-k="${esc(k)}"${eopen.has(k) ? " open" : ""}><summary>
      <span class="iin-d">${e.y}年${e.mo}月${e.d}日<small>（${wareki(e.y)}）</small></span><span class="iin-n">${cnt}</span></summary>
      ${e.t.map(thLink).join("")}<a class="iin-m" href="#/m/${e.m}">この日の会議を開く ›</a></details>`;
  };
  const groups = [];
  for (const b of bigs) {
    const sp = iinSpan(b), tm = iinTerm(sp.last);
    let g = groups.find((x) => x.key === tm.key);
    if (!g) groups.push((g = { ...tm, last: sp.last, items: [] }));
    g.items.push({ b, sp });
  }
  groups.sort((x, y) => y.last - x.last);
  const bigHTML = ({ b, sp }) => `<details class="month" data-k="${esc(b.big)}"${(IIN_OPEN.get(name) || new Set([bigs[0].big])).has(b.big) ? " open" : ""}><summary><span class="mh"><span>${esc(b.big)}</span>
      <span class="msub">${sp.text}・${sp.days}回の会議</span></span></summary>
      ${b.smalls.map((sm) => `${sm.small ? `<h3 class="ags">${esc(sm.small)}</h3>` : ""}${sm.entries.map(entry(b, sm)).join("")}`).join("")}
    </details>`;
  view.innerHTML = `<a class="back" href="#/kaigi?kind=${enc("特別委員会")}">‹ 議会の一覧</a>
    <h1>${tl(name)}</h1><div class="muted">テーマ別（会議は古い順）</div>
    <p class="note">テーマは、局長の説明の言葉から読み取ったものです。同じテーマの説明と質疑を、会議をまたいで並べています。テーマは議員の任期（4年）ごとに決まります。期間は、このアプリに入っている会議録の範囲です。</p>
    ${groups.map((g) => `<h2 class="iin-g">${esc(g.label)}</h2>${g.items.map(bigHTML).join("")}`).join("")}`;
  if (!IIN_OPEN.has(name)) IIN_OPEN.set(name, new Set([bigs[0].big]));
  const open = IIN_OPEN.get(name);
  view.querySelectorAll("details.month").forEach((d) => d.addEventListener("toggle", () => {
    d.open ? open.add(d.dataset.k) : open.delete(d.dataset.k);
  }));
  view.querySelectorAll("details.iin-e").forEach((d) => d.addEventListener("toggle", () => {
    d.open ? eopen.add(d.dataset.k) : eopen.delete(d.dataset.k);
  }));
}
const IIN_OPEN = new Map(); // テーマ別の画面で開いているテーマ（戻っても同じ形にする）
const IIN_EOPEN = new Map(); // テーマ別の画面で開いている会議の行（同じく戻っても開いたまま）

// 答弁書のくわしさの要約（question_full・answer_full）があるときの形：要点 → 質問 → 答弁（段落ごと）
function fullQA(tp, seen, asker) {
  const paras = tp.answer_full.split(/\n\s*\n/).map((p) => `<p>${tl(p.trim(), seen)}</p>`).join("");
  return `<div class="qa yoten"><b>要点</b>${tl(tp.answer, seen)}</div>
      ${bubQ(asker, `<p>${tl(tp.question_full, seen)}</p>`)}
      ${bubA(tp.answerer, paras)}`;
}
// 会話の形の吹き出し：質問（議員）は左、答弁（市長・局長・課長など、答える人は全員）は右
function bubQ(asker, inner) {
  return `<div class="bub q"><span class="who">${asker ? esc(asker) + " 議員" : "質問"}</span>${inner}</div>`;
}
function bubA(answerer, inner) {
  return `<div class="bub a"><span class="who">${esc(answerer)}</span>${inner}</div>`;
}
// 論点の下の「原文で確かめる ›」（2026-12-10 本人がおすすめ案に決めた）。
// 前は論点ごとに「この論点の発言を読む」の箱で同じ発言をくり返し出していたが、答弁は要約にほぼそのまま出ていて、
// 質問は長い発言が論点ごとに何度も出て読みにくかった。押すと下の「全文」を開き、その論点の発言に色を付けて飛ぶ
function genBtn(t, tp, n) {
  const its = t.items.filter((i) => tp.refs.includes(i[0]));
  const q = its.filter((i) => i[1] === "◆").length, a = its.filter((i) => i[1] === "◎").length;
  const what = q && a ? "質問と答弁" : a ? "答弁" : q ? "質問" : "発言";
  return its.length ? `<button type="button" class="gen-btn" data-n="${n}">原文で確かめる（${what} ${its.length}件）›</button>` : "";
}
// 原文の中で、要約に使った文に黄色のマーカーを引く（2026-12-10 本人の案）。
// 要約は発言単位でしか元をたどれないので、文ごとに要約の文と2文字ずつの重なりを比べて「近い文」を選ぶ（推定）
const SENT_SPLIT = /(?<=[。？！])/;
function bigrams(s) { const x = s.replace(/\s/g, ""), b = new Set(); for (let k = 0; k < x.length - 1; k++) b.add(x.slice(k, k + 2)); return b; }
function pickSents(text, summary) {
  const S = bigrams(summary);
  const sc = text.split(SENT_SPLIT).map((x) => {
    const b = bigrams(x); if (b.size < 4) return [x, 0];
    let n = 0; for (const g of b) if (S.has(g)) n++;
    return [x, n / b.size];
  });
  const hit = sc.filter(([, v]) => v > 0.45).map(([x]) => x);
  if (hit.length) return new Set(hit);
  // 近い文がなければ、いちばん近い1文（言い換えの多い要約のため。それも遠ければ引かない）
  const best = sc.reduce((a, b) => (b[1] > a[1] ? b : a), ["", 0]);
  return new Set(best[1] > 0.3 ? [best[0]] : []);
}
function mkSents(text, mk) {
  return text.split(SENT_SPLIT).map((x) => mk.has(x) ? `<mark class="gen-mk">${escT(x)}</mark>` : escT(x)).join("");
}
function genJump(t, n) {
  const tp = t.topics[n], zen = $("#zenbun");
  if (!zen) return;
  zen.open = true;
  zen.querySelectorAll(".zf-btn").forEach((b) => openFold(b, false));   // 全文の検索結果から来て前後を畳んでいたら、全部出す
  // 前に押した論点の色とマーカーを消す
  // 全文の検索結果から来た「当たった発言」は、札と黄色を残して戻す（2026-12-17 点検の指摘）
  const hitOpts = (i) => zen.dataset.hit === String(i[0]) ? { q: zen.dataset.q, hit: true, whole: true } : {};
  zen.querySelectorAll(".speech[data-gen]").forEach((e) => {
    const i = t.items.find((x) => String(x[0]) === e.dataset.gen);
    if (i) e.outerHTML = speechHTML(i, { fav: t.id, ...hitOpts(i) });
  });
  zen.querySelectorAll(".speech.hl").forEach((e) => e.classList.remove("hl"));
  zen.querySelectorAll(".gen-back").forEach((e) => e.remove());
  const its = t.items.filter((i) => tp.refs.includes(i[0]));
  if (!its.length) return;
  for (const i of its) {
    const el = document.getElementById("s" + i[0]);
    if (!el) continue;
    const text = i[5].trim().replace(/[ 　]*\n[ 　\n]*/g, "\n");
    const mk = pickSents(text, i[1] === "◆" ? (tp.question_full || tp.question) : (tp.answer_full || tp.answer));
    el.outerHTML = speechHTML(i, { fav: t.id, hl: true, mk, ...hitOpts(i), whole: mk.size > 0 || !!hitOpts(i).whole });
    document.getElementById("s" + i[0]).dataset.gen = String(i[0]);
  }
  const first = document.getElementById("s" + its[0][0]), last = document.getElementById("s" + its.at(-1)[0]);
  const backHTML = `<button type="button" class="gen-back">↑「${esc(tp.title)}」へ戻る</button>`;
  first.insertAdjacentHTML("beforebegin", backHTML);
  last.insertAdjacentHTML("afterend", backHTML);
  zen.querySelectorAll(".gen-back").forEach((b) => b.onclick = () => document.getElementById("tp" + n)?.scrollIntoView({ block: "start" }));
  const mark = zen.querySelector(".gen-mk");
  // 長い発言は、マーカーの所が画面の真ん中に来るように。短ければ「戻る」の帯から見せる
  if (mark && mark.getBoundingClientRect().top - first.getBoundingClientRect().top > 300) mark.scrollIntoView({ block: "center" });
  else zen.querySelector(".gen-back").scrollIntoView({ block: "start" });
}
// 項目の中身（要点・くわしい質問と答弁・予定や約束・テーマ）。やりとりの画面と、項目1つだけの画面で同じものを使う
function topicBody(t, tp, seen, tagAll) {
  return `${tp.answer_full ? fullQA(tp, seen, t.asker) : `${bubQ(t.asker, tl(tp.question, seen))}
      ${bubA(tp.answerer, tl(tp.answer, seen))}`}
      ${(tp.promises || []).length ? `<div class="promise">${tp.promises.map(esc).join("<br>")}</div>` : ""}
      <div class="chips">${(tp.tags || []).map((g) => `<a class="tag" href="#/search?tag=${enc(g)}${tagAll}">${esc(g)}</a>`).join("")}</div>`;
}
// 速報の画面の上の注意書き
function sokuhoNote(t, m) {
  return t.sokuho ? `<p class="note sokuho-note"><b>速報</b>　録画の自動文字起こしで、公式の会議録ではありません。聞き間違いがあります。<a href="${m.video}" target="_blank">録画を見る</a></p>` : "";
}
// 項目1つだけの画面（2026-12-23）。前後の項目へは、来た画面へ「戻る」で帰れるように履歴を足さずに動く
function topicPage(t, m, n, tp, refs, tagAll) {
  const seen = new Set(), key = `${t.id}/${n}`;
  NAV_LABEL = `「${tp.title.length > 14 ? tp.title.slice(0, 14) + "…" : tp.title}」`;
  const near = (k, label, cls) => t.topics[k] ? `<a class="${cls}" href="#/t/${t.id}/${k}" data-near><b>${label}</b><span>${esc(t.topics[k].title)}</span></a>` : `<span class="none"></span>`;
  view.innerHTML = `<a class="back" href="#/m/${m.id}">‹ ${esc(m.label)}（${m.month}/${m.day}）</a>
    <h1>${reQBadge(t, tp, m)}${esc(tp.title)}</h1>
    ${sokuhoNote(t, m)}
    <div class="muted">${date(m)}・${tl(m.label, seen)}・AIによる要約</div>
    <div class="tp1-who">${t.asker ? `<a href="#/g/${enc(t.asker)}">${esc(t.asker)} 議員</a><span class="ya">→</span>` : ""}<b>${esc(tp.answerer)}</b>${stanceBadges(tp.stance)}</div>
    <div class="favbar">${favBtn(key, "one")}<button type="button" class="lnk" onclick="copyLink('#/t/${key}')">リンクをコピー</button></div>
    ${favMemoHTML(key)}
    <div class="card topic" id="tp${n}">
      ${topicBody(t, tp, seen, tagAll)}
      <div class="tp-foot">${genBtn(t, tp, n)}<span class="tp-r">${shiraseBtn(t, m, n)}</span></div>
    </div>
    ${t.topics.length > 1 ? `<nav class="tp1-nav">${near(n - 1, "‹ 前の項目", "")}${near(n + 1, "次の項目 ›", "nx")}</nav>
    <a class="tp1-all" href="#/t/${t.id}?at=${n}">このやりとりを全部見る（${t.topics.length}項目）›</a>` : ""}
    <h2>全文（${t.items.length}件の発言）</h2>
    <details id="zenbun"><summary>ひらく</summary>${zenHTML(t.items, -1, (i) => speechHTML(i, { hl: refs.has(i[0]), fav: t.id }))}</details>`;
  view.querySelectorAll(".gen-btn").forEach((b) => b.onclick = () => genJump(t, n));
  view.querySelectorAll("[data-near]").forEach((a) => a.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;   // 別のタブで開くときは、ふつうのリンクのまま
    e.preventDefault();
    const h = a.getAttribute("href");
    history.replaceState(history.state, "", h);
    if (NAV[NAV_POS]) NAV[NAV_POS].h = location.hash;
    lastScrollKey = "";
    SCROLL.delete(`${CUR}|${h}`);
    route();
  });
}
// 本会議の再質問・再々質問から作った項目に札（2026-12-14 本人が案Aに決めた。見本 site/mihon/saishitsumon.html）。
// その項目の答弁より前に、質問した議員が何回目に話したかで決める（2回目＝再質問、3回目から＝再々質問）
function reQLabel(t, tp, m) {
  if (!m || m.kind !== "本会議" || !t.asker) return "";
  // 番号ではなく並び順で数える（速報は番号を固定するので、あとから分けた発言は後ろの番号になる。2026-12-21）
  const pos = new Map(t.items.map((i, k) => [i[0], k]));
  const ans = (tp.refs || []).filter((r) => pos.has(r) && t.items[pos.get(r)][2] !== t.asker).map((r) => pos.get(r));
  if (!ans.length) return "";
  const first = Math.min(...ans);
  const n = t.items.filter((i, k) => k < first && i[2] === t.asker).length;
  return n === 2 ? "再質問" : n >= 3 ? "再々質問" : "";
}
function reQBadge(t, tp, m) {
  const l = reQLabel(t, tp, m);
  return l ? `<span class="req">${l}</span>` : "";
}
// 説明・報告の見出しの下の一言。公式は「〜を行う」＋「もの」。速報は大きい議題（「空き家対策の推進について」）なので「もの」を付けず、
// 「報告」「説明」だけのときは札と同じなので出さない（2026-12-16 本人「見本を作って」）
const headSub = (t) => {
  const s = t.head && t.head.sub;
  if (!s) return "";
  if (!t.sokuho) return `<p class="note">${esc(s)}もの</p>`;
  return /^(報告|説明|説明・報告)$/.test(s.trim()) ? "" : `<p class="note">${esc(s)}</p>`;
};
function thread(id, topicN, q) {
  // 正式に差し替わった速報の古いリンク（共有リンク・論点）は、正式のやりとりへ（論点は作り直すので、やりとりの頭を開く。2026-12-21）
  if (!IDX.thread.has(id) && SOKU.t.has(id)) {
    const s = q && q.get("s"), to = s && SOKU.s.get(`${id}~${s}`);
    location.replace(to ? `#/t/${to.replace("~", "?s=")}` : `#/t/${SOKU.t.get(id)}`);
    return;
  }
  const t = IDX.thread.get(id) || IDX.thread.get(ALIAS.get(id));
  if (!t) { location.replace("#/"); return; }   // 見つからないときはホームへ（見ている年のデータで出し直す）
  const m = IDX.meeting.get(t.meeting);
  const tagAll = m.year !== CUR ? "&all=1" : "";   // 見ている年と別の年のやりとりでは、テーマの札で全部の年を探す（2026-12-17 点検の指摘）
  NAV_LABEL = t.asker ? `${t.asker}議員のやりとり` : t.head ? t.head.ttl : "市の説明・報告";
  const focus =topicN !== undefined ? t.topics[+topicN] : null;
  const refs = new Set(focus ? focus.refs : []);
  // 項目1つだけの画面（#/t/やりとり/番号。2026-12-23 本人が見本 site/mihon/kaizen-134.html の1の案Aを選んだ）。
  // 検索・わたしの所属・保存・会議の札などから項目を指して来たときは、その項目だけを出す。全部の項目は #/t/やりとり（?at=番号 でその項目の所を開く）
  if (focus) return topicPage(t, m, +topicN, focus, refs, tagAll);
  const sq = q ? q.get("s") || "" : "";   // 保存した答弁（発言1つ）から来たときの発言番号
  // 速報で話し手の区切りを直し、答弁が同じ会議の別のやりとりへ移ったとき（2026-12-14）：保存や共有リンクの発言番号から、移った先を開く。
  // 発言番号は会議の中で変わらない（scripts/sokuho/yaritori.py の kotei_bangou）
  if (sq && t.sokuho && !t.items.some((i) => String(i[0]) === sq)) {
    const to = [...IDX.thread.values()].find((x) => x.meeting === t.meeting && x.items.some((i) => String(i[0]) === sq));
    if (to) { location.replace(`#/t/${to.id}?${q}`); return; }
  }
  const kwRe = q && q.get("kw") && MY ? myWordRe(MY.themes) : null;   // わたしの所属から言葉で拾って来たとき、その発言の言葉に色を付ける
  // 全文の検索結果から来たとき（2026-12-17 本人が案Bを選んだ。見本 site/mihon/zenbun-jump.html）：当たった発言は全部開いて探した言葉に黄色、
  // 前後の発言は1つずつだけ出し、それより前と後は「前の発言を見る」「後の発言を見る」で畳む
  const sw = sq && q ? (q.get("q") || "").trim() : "";
  const hitN = sw ? t.items.findIndex((i) => String(i[0]) === sq) : -1;
  const seen = new Set();   // 用語のリンクは、この画面で最初の1回だけ
  const metaHTML = `<div class="muted">${date(m)}・${tl(m.label, seen)}</div>`;
  const topicsHTML = t.topics.map((tp, n) => `
    <div class="card topic" id="tp${n}">
      <div class="row"><span class="ttl">${reQBadge(t, tp, m)}${esc(tp.title)}</span><span class="rt">${stanceBadges(tp.stance)}${favBtn(`${t.id}/${n}`)}</span></div>
      ${favMemoHTML(`${t.id}/${n}`)}
      ${topicBody(t, tp, seen, tagAll)}
      <div class="tp-foot">${genBtn(t, tp, n)}<span class="tp-r">${shiraseBtn(t, m, n)}${t.topics.length > 1 ? `<a class="to-toc" href="#toc">↑ 目次へ</a>` : ""}</span></div>
    </div>`).join("");
  // 論点の目次（2026-12-11）：押すとその論点へ飛ぶ。論点が1つだけのときは出さない
  const tocHTML = t.topics.length > 1 ? `<nav class="toc" id="toc"><div class="toc-h">目次（${t.topics.length}項目）</div><ol>${t.topics.map((tp, n) =>
    { const my = MY?.kyoku && (tp._kyokuAll || []).includes(MY.kyoku);
      return `<li${my ? ` class="my"` : ""}><a href="#tp${n}" data-tp="${n}">${reQBadge(t, tp, m)}${esc(tp.title)}${my ? `<span class="kk">${esc(MY.kyoku)}</span>` : ""}</a></li>`; }).join("")}</ol></nav>` : "";
  // 説明・報告の要約（2026-12-12。答弁の要約とは別の形：要点・項目ごとのまとめ・数字と日程・項目ごとの元の文）
  const ss = t.setsumei;
  const setsuHTML = ss ? `<h2>説明の要約（AI）</h2>
    <div class="ss-title">${esc(ss.title)}</div>
    <div class="ss-gaiyou"><b>要点</b>${tl(ss.gaiyou, seen)}</div>
    ${ss.koumoku.length > 1 ? `<nav class="toc" id="toc"><div class="toc-h">目次（${ss.koumoku.length}項目）</div><ol>${ss.koumoku.map((k, n) =>
      `<li><a href="#ss${n}" data-ss="${n}">${esc(k.title)}</a></li>`).join("")}</ol></nav>` : ""}
    ${ss.koumoku.map((k, n) => `<div class="card topic" id="ss${n}">
      <div class="row"><span class="ttl">${n + 1}. ${esc(k.title)}</span></div>
      <p class="ss-matome">${tl(k.matome, seen)}</p>
      ${k.kazu.length ? `<div class="ss-kazu">${k.kazu.map((x) => `<span>${esc(x)}</span>`).join("")}</div>` : ""}
      <details class="ss-full"><summary>説明の元の文を見る</summary>${bubA(k.who, k.full.split(/\n\s*\n/).map((x) => `<p>${tl(x.trim(), seen)}</p>`).join(""))}</details>
      ${ss.koumoku.length > 1 ? `<div class="tp-foot"><a class="to-toc" href="#toc">↑ 目次へ</a></div>` : ""}
    </div>`).join("")}
    <div class="chips">${(ss.tags || []).map((g) => `<a class="tag" href="#/search?tag=${enc(g)}${tagAll}">${esc(g)}</a>`).join("")}</div>` : "";
  view.innerHTML = `<a class="back" href="#/m/${m.id}">‹ ${esc(m.label)}（${m.month}/${m.day}）</a>
    <h1>${t.asker ? `<a href="#/g/${enc(t.asker)}">${esc(t.asker)}</a> 議員` : esc(t.head ? t.head.ttl : "市の説明・報告")}</h1>
    ${sokuhoNote(t, m)}
    ${t.touron ? `<div class="muted">${TOURON_TAG}</div>` : t.shuusei ? `<div class="muted">${SHUUSEI_TAG}</div>` : ""}
    ${t.head ? `<div class="muted"><span class="tag setsu">説明・報告</span>${esc(speakers(t).join("、"))}</div>${headSub(t)}` : ""}
    ${metaHTML}
    <div class="favbar">${favBtn(t.id, true)}<button type="button" class="lnk" onclick="copyLink('#/t/${t.id}')">リンクをコピー</button>${t.topics.length ? "" : shiraseBtn(t, m)}</div>
    ${favMemoHTML(t.id)}
    ${t.topics.length ? `<h2>答弁の要約（AI）</h2>${tocHTML}${topicsHTML}` : ss ? setsuHTML :
      (t.type === "説明"
        ? (t.items.some((i) => i[1] === "◎") ? `<p class="note">市の説明・報告です。要約はまだありません（説明・報告の要約は、建設委員会と都市活性化対策特別委員会の一部だけ）。</p>` : `<p class="note">委員長報告などです。市の答弁がないので、要約はありません。</p>`)
        : t.touron ? `<p class="note">${tl("討論（賛否と理由を述べるもの）です。市への質問ではないので、答弁と要約はありません。", seen)}</p>`
        : t.shuusei ? `<p class="note">議員が出した修正案の説明です。市への質問ではないので、答弁と要約はありません。</p>`
        : noAnswer(t) ? `<p class="note">議員の発言だけで市の答弁がないので、要約はありません。</p>`
        : `<p class="note">${noSumNote(t)}</p>`)}
    <h2>全文（${t.items.length}件の発言）</h2>
    <details id="zenbun" ${t.topics.length || ss ? "" : "open"}${hitN >= 0 ? ` data-hit="${esc(sq)}" data-q="${esc(sw)}"` : ""}><summary>ひらく</summary>
      ${zenHTML(t.items, hitN, (i) => { const me = String(i[0]) === sq;
        return speechHTML(i, { hl: refs.has(i[0]) || me, fav: t.id, kw: kwRe && me ? kwRe : null, whole: (!!kwRe || hitN >= 0) && me, ...(hitN >= 0 && me ? { q: sw, hit: true } : {}) }); })}
    </details>`;
  view.querySelectorAll(".gen-btn").forEach((b) => b.onclick = () => genJump(t, +b.dataset.n));
  // 目次と「↑ 目次へ」は、画面の中で動くだけ（アドレスの # を変えると画面を作り直してしまうため）
  view.querySelectorAll(".toc a[data-ss]").forEach((a) => a.onclick = (e) => { e.preventDefault(); document.getElementById("ss" + a.dataset.ss)?.scrollIntoView({ block: "start" }); });
  view.querySelectorAll(".toc a[data-tp]").forEach((a) => a.onclick = (e) => { e.preventDefault(); document.getElementById("tp" + a.dataset.tp)?.scrollIntoView({ block: "start" }); });
  view.querySelectorAll(".to-toc").forEach((a) => a.onclick = (e) => { e.preventDefault(); $("#toc")?.scrollIntoView({ block: "start" }); });
  // 項目1つだけの画面から「全部見る」で来たときは、その項目の所へ（route の位置戻しのあとで動かす）
  const at = q ? q.get("at") : "";
  if (at) setTimeout(() => document.getElementById("tp" + at)?.scrollIntoView({ block: "start" }), 0);
  if (sq) {   // その発言のところを開いて見せる（route の位置戻しのあとで動かす）
    const el = document.getElementById("s" + sq);
    if (el) {
      for (let d = el.closest("details"); d; d = d.parentElement.closest("details")) d.open = true;
      // 全文の検索結果から来たときは、長い発言なら最初の黄色の所が画面の真ん中に来るように
      setTimeout(() => {
        const mk = hitN >= 0 ? el.querySelector("mark") : null;
        if (mk && mk.getBoundingClientRect().top - el.getBoundingClientRect().top > 300) { mk.scrollIntoView({ block: "center" }); return; }
        // 短ければ、前の発言（と「前の発言を見る」）も見えるように、当たった発言の終わりまで画面に入る範囲で上から見せる（2026-12-17 点検の指摘）
        let top = el;
        for (let pv = hitN >= 0 ? el.previousElementSibling : null; pv && pv.matches(".speech, .zf-btn"); pv = pv.previousElementSibling) {
          if (el.getBoundingClientRect().bottom - pv.getBoundingClientRect().top > window.innerHeight - 140) break;
          top = pv;
          if (pv.matches(".zf-btn")) break;
        }
        top.scrollIntoView({ block: "start" });
      }, 0);
    }
  }
}

function giin(q) {
  setTab("giin");
  const by = q.get("by") || "ku";
  // 任期のボタン（任期が2つ以上あるときだけ）。nk が空なら今の名簿
  const terms = (COMMON.ninki || []).filter((n) => !n.genzai);
  const nk = terms.find((n) => n.id === q.get("nk"));
  const members = nk ? nk.members : D.meibo.members;
  const qs = (o) => "#/giin?" + new URLSearchParams(Object.entries({ by, ...(nk ? { nk: nk.id } : {}), ...o }).filter(([, v]) => v)).toString();
  const groups = new Map();
  for (const g of members) {
    const k = by === "kaiha" ? g.kaiha : g.ku;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(g);
  }
  // 1人1行（案A：名前＋ふりがな、下に会派。数字は出さない）。区・会派ごとに白い箱1つにまとめる
  const row = (name, sub, yomi, yaku) => `<a class="gl-it" href="#/g/${enc(name)}"><span class="gl-body">
      <span class="gl-nm">${esc(name)}${yomi ? `<span class="gl-yo">${esc(yomi)}</span>` : ""}${yaku ? `<span class="gl-yk">${esc(yaku)}</span>` : ""}</span>
      ${sub ? `<span class="gl-sub">${esc(sub)}</span>` : ""}</span><span class="gl-gt">›</span></a>`;
  const box = (rows) => `<div class="gl-box">${rows}</div>`;
  let html = `<h1>議員</h1>
    ${terms.length ? `<div class="chips"><a class="chip ${nk ? "" : "on"}" href="${qs({ nk: "" })}">今の議員</a>
      ${terms.map((n) => `<a class="chip ${nk === n ? "on" : ""}" href="${qs({ nk: n.id })}">${esc(ninkiLabel(n))}の任期</a>`).join("")}</div>` : ""}
    <div class="chips"><a class="chip ${by === "ku" ? "on" : ""}" href="${qs({ by: "ku" })}">区別</a>
    <a class="chip ${by === "kaiha" ? "on" : ""}" href="${qs({ by: "kaiha" })}">会派別</a></div>
    <p class="muted">${nk
      ? `${esc(ninkiLabel(nk))}の任期の議員です（市議会ホームページの写し、${esc(nk.updated)}時点。会派はそのときのもの。任期の途中で退任した人は、最後にいた会派）。`
      : `名簿：市議会ホームページ（${esc(D.meibo.updated)}更新）。`}</p>`;
  // 区別は、どの任期も市の区の順（中区から）にそろえる（2026-12-16 本人）
  const KU_ORDER = ["中区", "東区", "南区", "西区", "安佐南区", "安佐北区", "安芸区", "佐伯区"];
  const kuRank = (k) => (KU_ORDER.indexOf(k) + 1) || 99;
  const entries = by === "ku" ? [...groups].sort((a, b) => kuRank(a[0]) - kuRank(b[0])) : [...groups];
  for (const [k, gs] of entries) {
    html += `<h2 class="gl-h">${esc(k)}<small>${gs.length}人</small></h2>` + box(gs.map((g) =>
      row(g.name, (by === "kaiha" ? g.ku : g.kaiha) + ninkiMid(g), g.yomi, g.yaku)).join(""));
  }
  const others = nk ? [] : [...IDX.byAsker.keys()].filter((n) => !IDX.meibo.has(n));
  const otherSub = (n) => {
    const t = (IDX.ninki.get(n) || [])[0];
    return t ? ninkiSub(t) + ninkiMid(t.g) : "";
  };
  if (others.length) html += `<h2>名簿にない質問者</h2><p class="muted">前の任期の議員などです。</p>` +
    box(others.map((n) => row(n, otherSub(n), ((IDX.ninki.get(n) || [])[0] || {}).g?.yomi)).join(""));
  view.innerHTML = html;
}

// 今の名簿にいない議員：いちばん新しい任期での区・会派
function memberPast(name) {
  const t = (IDX.ninki.get(name) || [])[0];
  if (!t) return "今の名簿にはいません";
  return `${esc(ninkiLabel(t.n))}の任期の議員（${esc(ninkiSub(t, false))}${t.g.kara ? `。任期の途中から：${esc(t.g.kara)}` : ""}${t.g.made ? `。任期の途中で退任：${esc(t.g.made)}` : ""}）` + (t.g.yomi ? `（${esc(t.g.yomi)}）` : "");
}
// 2つ以上の任期にいる人は、任期ごとの区・会派を並べる
function memberTerms(name) {
  const ts = IDX.ninki.get(name) || [];
  if (ts.length < 2) return "";
  return `<div class="meta">任期：${ts.map((t) => esc(`${ninkiLabel(t.n)}（${ninkiSub(t, false)}${t.g.kara ? `・${t.g.kara}から` : ""}${t.g.made ? `・${t.g.made}まで` : ""}）`)).join("／")}</div>`;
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
    <div class="muted">${g ? `${esc(g.ku)}・${esc(g.kaiha)}${g.yaku ? "・" + esc(g.yaku) : ""}（${esc(g.yomi)}）` : memberPast(name)}</div>
    ${memberMyEntry(name)}
    ${memberTerms(name)}
    ${profileHtml(name)}
    ${yearChips(true)}
    ${tps.length ? `<h2>要約のある答弁（${tps.length}）</h2>` : ""}
    <div id="tps"></div>
    <h2>質問したやりとり（${ts.length}）</h2>
    <div id="ths"></div>`;
  $("#tps").append(more(tps, (tp) => topicCard(tp, { noAsker: true }), 20, "m1"));
  $("#ths").append(more(ts, threadCard, 20, "m2"));
}

// 議員 × わたしの局（2026-12-23 本人が見本 site/mihon/giin-kyoku.jpg の案B）：名前のすぐ下に入口、押すと #/gk/議員 の一覧。
// 所属の局の全員の答弁と、所属で選んだテーマの市長・副市長の答弁（役職の登録では絞らない）。数は build_site_data.py の add_kiita が全部の年を数えたもの
function memberMyEntry(name) {
  if (!MY?.kyoku || !COMMON.kiita || !SUMMARY_KYOKU.includes(MY.kyoku)) return "";
  const e = COMMON.kiita.q[name]?.[MY.kyoku], tags = { ...(e?.t || {}) };
  let n = e?.n || 0, d = e?.d || "";
  for (const [md, ks, ts] of COMMON.kiita.m[name] || []) {
    if (ks.includes(MY.kyoku) || !ts.some((g) => (MY.themes || []).includes(g))) continue;
    n++; if (md > d) d = md;
    for (const g of ts) tags[g] = (tags[g] || 0) + 1;
  }
  if (!n) return `<p class="muted gk-0">${esc(MY.kyoku)}に聞いたことは、まだありません。</p>`;
  const [y, m, dd] = d.split("-").map(Number);
  const top = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return `<a class="card row my-reg gk-in" href="#/gk/${enc(name)}" onclick="GY='all';GK_TAG=''"><span><span class="ttl"><span class="gk-s">★</span> ${esc(MY.kyoku)}に聞いたこと</span>
    <span class="meta">${n}件・最近は${y}年${m}月${dd}日</span>${top.length ? `<span class="meta">${top.map(([g, c]) => `${esc(g)} ${c}`).join("・")}</span>` : ""}</span><span class="count">›</span></a>`;
}
let GK_TAG = "";
function memberMy(name) {
  setTab("giin");
  const back = `<a class="back" href="#/g/${enc(name)}">‹ ${esc(name)} 議員</a>`;
  if (!MY) {
    view.innerHTML = `${back}<h1>${esc(name)} 議員</h1><p class="muted">わたしの所属を登録すると、その局に聞いたことがここに並びます。</p><a class="more-l" href="#/my/set">登録する ›</a>`;
    return;
  }
  NAV_LABEL = `${name}議員が${MY.kyoku}に聞いたこと`;
  const all = myItems("all").filter((x) => x._t.asker === name);
  const list = GK_TAG ? all.filter((x) => hasTag(x, GK_TAG)) : all;
  view.innerHTML = `${back}<h1>${esc(MY.kyoku)}に聞いたこと</h1>
    <div class="meta my-sub">${esc(name)} 議員・${yName()}・${list.length.toLocaleString()}件</div>${yearChips(true, "GY")}${tagChips(all, GK_TAG, "GK_TAG")}<div id="list"></div>`;
  if (list.length) $("#list").append(dayList(list, false, `gk|${name}|${VY}|${GK_TAG}`));
  else $("#list").innerHTML = `<p class="muted">${yName()}は、ありません。</p>`;
  if (SUMMARY_KYOKU.includes(MY.kyoku) && IDX.sumYear) noSumFold($("#list"), MY.kyoku, (i, t) => t.asker === name && noSumTag(i, GK_TAG));
}

// 議員のプロフィール（市議会の議員ページ＋会議録から数えたもの。全部の年をまとめる）
function profileHtml(name) {
  const P = COMMON.profile;
  const p = P && P.members[name];
  if (!p) return "";
  const role = (s) => s.replace(/（(委員長|副委員長|代表|副代表)）/, ' <span class="tag">$1</span>');
  const months = (ms) => ms.length === 1 ? `${ms[0]}月` : `${ms[0]}〜${ms[ms.length - 1]}月`;
  const top = `${p.birth || p.ki ? `<div class="row"><span>${p.birth ? `${esc(p.birth)}生まれ` : ""}</span><span>${p.ki ? `${esc(p.ki)}目` : ""}</span></div>` : ""}
    ${(p.now || []).length ? `<div class="meta">今の所属</div><ul class="plist">${p.now.map((s) => `<li>${role(esc(s))}</li>`).join("")}</ul>` : ""}
    ${p.url ? `<a class="meta" href="${esc(p.url)}" target="_blank" rel="noopener">市議会の議員紹介のページ ›</a>` : ""}`;
  let h = top.trim() ? `<div class="card prof">${top}</div>` : "";   // 前の議員など、中身がないときは空の枠を出さない
  if ((p.rireki || []).length) {
    const byY = new Map();
    for (const r of p.rireki) {
      if (!byY.has(r[0])) byY.set(r[0], []);
      byY.get(r[0]).push(r);
    }
    h += `<details class="card unei"><summary><span class="ttl">これまでの委員会（会議録から）</span></summary>
      ${[...byY].map(([y, rs]) => `<div class="meta">${wareki(y)}</div><ul class="plist">${rs.map(([, ik, rl, ms]) =>
        `<li>${esc(ik)}${rl !== "委員" ? ` <span class="tag">${esc(rl)}</span>` : ""} <span class="meta">${months(ms)}</span></li>`).join("")}</ul>`).join("")}
      <p class="muted">会議録から拾った月です（発言しなかった委員会は出ないことがあります）。委員は毎年6月ごろに入れ替わります。</p>
    </details>`;
  }
  // 「質問したやりとりの数」は外した（2026-12-11 本人。調べ物に使わず、討論・あいさつなども数に入ってずれるため）
  if ((p.kyoku || []).length || (p.words || []).length) {
    h += `<h2>質問の傾向（${P.years.map(wareki).join("・")}）</h2>
      ${(p.kyoku || []).length ? `<div class="meta">よく質問した局</div><div class="chips">${p.kyoku.map(([k, n]) =>
        `<a class="chip" href="#/k/${enc(k)}">${esc(k)} ${n}</a>`).join("")}</div>` : ""}
      ${(p.words || []).length ? `<div class="meta">よく使う言葉（ほかの議員より多いもの）</div><div class="chips">${p.words.map((w) =>
        `<a class="chip" href="#/search?q=${enc(w)}&all=1">${esc(w)}</a>`).join("")}</div>` : ""}
      <p class="muted">会議録から機械で数えたものです。</p>`;
  }
  return h;
}

function toben() {
  setTab("home");
  const ks = [...IDX.kyoku].sort((a, b) =>
    (IDX.sumYear ? SUMMARY_KYOKU.includes(b[0]) - SUMMARY_KYOKU.includes(a[0]) : 0) || b[1].answers - a[1].answers);
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>局ごとの答弁</h1>${yearChips(true)}
    <p class="muted">課長の局は、役職名から推定したものを含みます。</p>
    ${ks.map(([k, v]) => `<a class="card row" href="#/k/${enc(k)}"><span class="ttl">${esc(k)}</span>
      <span class="count">答弁${v.answers}回</span></a>`).join("")}`;
}

function kyoku(name, q) {
  setTab("home");
  const k = IDX.kyoku.get(name);
  if (!k) return toben();
  // 役職はいくつも選べる（「|」でつなぐ）。並びは役職の上の順（市長→局長→部長→課長、同じ位なら回数の多い順）。2026-12-10
  const sel = new Set((q.get("role") || "").split("|").filter(Boolean));
  const role = [...sel].join("|");
  const stance = q.get("stance") || "";
  const roles = [...k.roles].sort((a, b) => roleRank(a[0]) - roleRank(b[0]) || b[1] - a[1]);
  const link = (r, s) => `#/k/${enc(name)}?role=${enc(r)}&stance=${enc(s)}`;
  const toggle = (r) => { const n = new Set(sel); n.has(r) ? n.delete(r) : n.add(r); return [...n].join("|"); };
  const selN = new Set([...sel].map(nfkc));   // 要約の答えた人は全角・半角をそろえてあるので、札の役職もそろえて比べる（2026-12-19）
  const hasRole = (answerer) => String(answerer).split("、").some((a) => selN.has(nfkc(a)));
  let html = `<a class="back" href="#/">‹ ホーム</a><h1>${esc(name)}</h1>${yearChips(true)}
    ${rankEntryHTML(name)}
    <h2>役職</h2><div class="chips"><a class="chip ${role ? "" : "on"}" href="${link("", stance)}">すべて</a>
    ${roles.map(([r, n]) => `<a class="chip ${sel.has(r) ? "on" : ""}" href="${link(toggle(r), stance)}">${esc(r)} ${n}</a>`).join("")}</div>
    `;
  if (SUMMARY_KYOKU.includes(name) && IDX.sumYear) {
    let tps = IDX.topics.filter((tp) => tp._kyoku.includes(name));
    if (sel.size) tps = tps.filter((tp) => hasRole(tp.answerer));
    if (stance) tps = tps.filter((tp) => tp._stances.some((s) => s.startsWith(stance)));
    tps.sort(byDateDesc);
    html += `<h2>答弁の姿勢</h2><div class="chips"><a class="chip ${stance ? "" : "on"}" href="${link(role, "")}">すべて</a>
      ${STANCES.map((s) => `<a class="chip ${s === stance ? "on" : ""}" href="${link(role, s)}">${s}</a>`).join("")}</div>
      <h2>要約のある答弁（${tps.length}）</h2><div id="list"></div>`;
    view.innerHTML = html;
    $("#list").append(more(tps, (tp) => topicCard(tp), 25));
    if (!stance) noSumFold($("#list"), name, (i) => !sel.size || sel.has(i[3]));   // 姿勢は要約にしか付かないので、姿勢で絞ったときは出さない
  } else {
    const ans = [];
    for (const id of k.threads) {
      const t = IDX.thread.get(id);
      for (const i of t.items) if (i[1] === "◎" && i[4] === name && (!sel.size || sel.has(i[3]))) ans.push([t, i]);
    }
    ans.sort((a, b) => byDateDesc({ _t: a[0] }, { _t: b[0] }));
    html += `<p class="note">この局は要約がないので、全文から抜き出しています。</p><h2>答弁（${ans.length}）</h2><div id="list"></div>`;
    view.innerHTML = html;
    $("#list").append(more(ans, ([t, i]) => {
      const m = IDX.meeting.get(t.meeting);
      return `<a class="card" href="#/t/${t.id}"><div class="meta">${date(m)}・${esc(m.label)}・${esc(askerLabel(t))}</div>
        <div class="ttl">${esc(i[3])}</div><div class="muted">${esc(i[5].slice(0, 90))}…</div></a>`;
    }, 25));
  }
}
// 要約のまだない速報の答弁（2026-12-21 点検）：要約のある局の画面と「わたしの所属」は要約だけを並べるので、
// 要約を作っていない速報の答弁が黙って抜けていた。一覧の下に畳んで出す（1枚＝1つのやりとり。答弁の数で数える）
const NOSUM_OPEN = new Set();   // 開いている画面（やりとりを見て戻っても開いたままにする）
function noSumFold(after, name, ok) {
  const list = [];
  for (const id of IDX.kyoku.get(name)?.threads || []) {
    const t = IDX.thread.get(id);
    if (!t.sokuho || t.setsumei || t.topics.some((tp) => tp._kyoku.includes(name))) continue;
    const its = t.items.filter((i) => i[1] === "◎" && i[4] === name && ok(i, t));
    if (its.length) list.push([t, its]);
  }
  if (!list.length) return;
  list.sort((a, b) => byDateDesc({ _t: a[0] }, { _t: b[0] }));
  const key = `${VY}|${params().path.join("/")}`, d = document.createElement("details");
  d.className = "month nosum";
  d.open = NOSUM_OPEN.has(key);
  d.innerHTML = `<summary><span class="mh"><span>まだ要約していない答弁（速報）</span></span><span class="count">${list.reduce((n, x) => n + x[1].length, 0)}件</span></summary>`;
  d.append(more(list, ([t, its]) => {
    const m = IDX.meeting.get(t.meeting);
    return `<a class="card" href="#/t/${t.id}?s=${its[0][0]}"><div class="tc-top"><span class="meta">${date(m)}・${esc(m.label)}</span><span class="tag sokuho">速報</span></div>
      <div class="ttl">${esc(askerLabel(t))}</div><div class="meta">${esc([...new Set(its.map((i) => i[3]))].join("、"))}・答弁${its.length}件</div>
      <div class="muted">${esc(its[0][5].replace(/^［[^］]*］/, "").trim().slice(0, 60))}…</div></a>`;
  }, 25, "more-nosum"));
  d.addEventListener("toggle", () => { d.open ? NOSUM_OPEN.add(key) : NOSUM_OPEN.delete(key); });
  after.after(d);
}
/* ---------- 答弁数ランキング（2026-12-17 本人と決めた。2026-12-18 名前を「答弁数ランキング」に（本人の希望）。見本 site/mihon/ranking.html の案C・memo/tsugi.md）----------
 * 年度ごと・局ごとに、だれ（役職）の答弁が多いか。名前は出さず役職だけ。市長・副市長、説明・報告は数えない。
 * 速報も数えるので、速報がそろうまでは道路交通局だけ（RANK_KYOKU）。集計は build_site_data.py の add_rank（COMMON.rank）
 * 入口はホームの「答弁数ランキング ›」と、局の画面のいちばん上。役職を押すと、その場で質問した議員の上位5人が開く（1つずつ）
 */
const RANK_KYOKU = ["道路交通局"];   // 速報が全部の局にそろったら、全部の局を足す
// 棒を会議の種類で色分けする（2026-12-18 本人が見本 site/mihon/rank-iro.html の案A）。順と色は build_site_data.py の RANK_KINDS・議会カレンダー（.ck-*）と同じ
const RANK_KINDS = [["本会議", "h", "本会議（定例会・臨時会）"], ["予算・決算", "y", "予算・決算特別委員会"], ["常任委員会", "j", "常任委員会"], ["特別委員会", "t", "特別委員会"], ["議会運営委員会", "g", "議会運営委員会"]];
function rankBar(r, max) {
  if (!r[5]) return `<i class="${roleRank(r[0]) <= 1 ? "k" : ""}" style="width:${(r[1] / max) * 100}%"></i>`;   // 種類ごとの数がない古いデータ
  return RANK_KINDS.map(([, c], n) => (r[5][n] ? `<i class="rkc-${c}" style="width:${(r[5][n] / max) * 100}%"></i>` : "")).join("");
}
const fyLabel = (fy) => `令和${fy - 2018}年度`;
function rankFYs(k) { return Object.keys(COMMON.rank || {}).map(Number).filter((fy) => COMMON.rank[fy][k]).sort((a, b) => a - b); }
function rankEntryHTML(k) {
  if (!RANK_KYOKU.includes(k)) return "";
  const fys = rankFYs(k);
  if (!fys.length) return "";
  const fy = fys[fys.length - 1], top = COMMON.rank[fy][k].r[0];
  return `<div class="fgrp"><a class="fli fc3" href="#/rank?k=${enc(k)}"><span class="fi">▥</span><span class="tx"><span class="nm">この局の答弁数ランキング</span>
    <span class="last">${fyLabel(fy)} 1位：${esc(top ? top[0] : "")}</span></span><span class="chev">›</span></a></div>`;
}
function rank(q) {
  setTab("home");
  const k = RANK_KYOKU.includes(q.get("k")) ? q.get("k") : RANK_KYOKU[0];
  const fys = rankFYs(k);
  const fy = fys.includes(+q.get("fy")) ? +q.get("fy") : fys[fys.length - 1];
  const ka = q.get("ka") === "1";
  const link = (f, a) => `#/rank?k=${enc(k)}&fy=${f}${a ? "&ka=1" : ""}`;
  const v = COMMON.rank[fy][k];
  const rows = v.r.filter((r) => !ka || r[3]);
  const max = rows.length ? rows[0][1] : 1;
  const [ly, lm] = v.last.split("-").map(Number);
  const upto = fy === fys[fys.length - 1] && !(ly === fy + 1 && lm >= 3) ? `${lm}月まで` : "";
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><h1>答弁数ランキング</h1>
    <div class="chips">${fys.map((f) => `<a class="chip ${f === fy ? "on" : ""}" href="${link(f, ka)}">${fyLabel(f)}</a>`).join("")}</div>
    <div class="chips">${RANK_KYOKU.map((x) => `<a class="chip ${x === k ? "on" : ""}" href="#/rank?k=${enc(x)}&fy=${fy}${ka ? "&ka=1" : ""}">${esc(x)}</a>`).join("")}<span class="chip off">全部の局（準備中）</span></div>
    <p class="rk-note">速報（録画の文字起こし）も数えています。速報がそろったら全部の局に広げます。</p>
    <div class="rk-seg"><a class="${ka ? "" : "on"}" href="${link(fy, false)}">全員</a><a class="${ka ? "on" : ""}" href="${link(fy, true)}">課長だけ</a></div>
    ${upto ? `<p class="muted">${fyLabel(fy)}は${upto}の分です。</p>` : ""}
    ${rows.some((r) => r[5]) ? `<div class="rk-lg">${RANK_KINDS.filter((x, n) => n < 4 || rows.some((r) => r[5] && r[5][n])).map(([, c, nm]) => `<span><i class="rkc-${c}"></i>${nm}</span>`).join("")}</div>` : ""}
    <div class="fgrp rk-list">${rows.map((r, n) => `<div class="rk" data-n="${n}">
      <button type="button" class="rk-row"><span class="no">${n + 1}</span><span class="ro">${esc(r[0])}</span><span class="n">${r[1]}<small>回</small></span></button>
      <div class="gb${r[5] ? " kd" : ""}"${r[5] ? ` role="img" aria-label="${RANK_KINDS.map(([k], n) => (r[5][n] ? `${k}${r[5][n]}回` : "")).filter(Boolean).join("・")}"` : ""}>${rankBar(r, max)}</div>
      <div class="ex" hidden><div class="h">質問した議員</div>
        ${r[4].map(([g, c]) => `<div class="g"><span>${esc(g)}</span><span>${c}回</span></div>`).join("")}
        <a class="go" href="#/rank/l?k=${enc(k)}&fy=${fy}&r=${enc(r[0])}">答弁の一覧を見る ›</a></div></div>`).join("")}</div>
    <div class="rk-how"><button type="button" onclick="const b=$('#rkHow');b.hidden=!b.hidden">ⓘ 集計方法について</button></div>
    <div class="rk-howbox" id="rkHow" hidden><ul>
      <li>市の答弁1回を1回と数えます。再質問への答弁も1回です。何人かで答えたときは、それぞれ1回です。</li>
      <li>市長・副市長の答弁と、説明・報告は数えません。</li>
      <li>年度は4月〜翌3月です（4月の異動に合わせるため）。</li>
      <li>会議録がまだの会議は、速報で数えています（道路交通局が関係する会議だけ）。${v.skip ? `速報で役職が聞き取れなかった答弁（${v.skip}回）は数えていません。` : ""}</li>
      <li>「課長だけ」は、課長（担当課長を含む）・所長・室長です。</li>
    </ul></div>`;
  // 役職を押すと、その場で下に開く。開くのは1つずつ（前に開いていたものは閉じる）
  view.querySelectorAll(".rk-row").forEach((b) => b.onclick = () => {
    const ex = b.closest(".rk").querySelector(".ex"), open = ex.hidden;
    view.querySelectorAll(".rk .ex").forEach((e) => { e.hidden = true; });
    ex.hidden = !open;
  });
}
// 1つの役職の答弁の一覧（年度は2つの年にまたがるので、その2年を読んでから出す）
async function rankList(q) {
  setTab("home");
  const k = q.get("k") || "", r = q.get("r") || "", fy = +q.get("fy");
  const seq = routeSeq;
  const ys = [fy, fy + 1].filter((y) => COMMON.years.includes(y));
  if (ys.some((y) => !YEARS.has(y))) view.innerHTML = `<p class="loading">読み込み中…</p>`;
  try { for (const y of ys) await loadYear(y); } catch (e) { view.innerHTML = `<p class="loading">データを読めませんでした。</p>`; return; }
  if (seq !== routeSeq) return;
  const inFY = (m) => (m.month >= 4 ? m.year : m.year - 1) === fy;
  const ans = [];
  for (const y of ys) for (const t of YEARS.get(y).data.threads) {
    if (t.type !== "質疑" || t.touron || t.shuusei) continue;
    const m = IDX.meeting.get(t.meeting);
    if (!m || !inFY(m)) continue;
    const mine = t.items.filter((i) => i[1] === "◎" && i[4] === k && i[3] === r);
    if (mine.length) ans.push([t, mine]);
  }
  ans.sort((a, b) => byDateDesc({ _t: a[0] }, { _t: b[0] }));
  const n = ans.reduce((s, a) => s + a[1].length, 0);
  view.innerHTML = `<a class="back" href="#/rank?k=${enc(k)}&fy=${fy}">‹ 答弁数ランキング</a><h1>${esc(r)}</h1>
    <p class="muted">${esc(k)}・${fyLabel(fy)}・答弁${n}回</p><div id="list"></div>`;
  $("#list").append(more(ans, ([t, mine]) => {
    const m = IDX.meeting.get(t.meeting);
    return `<a class="card" href="#/t/${t.id}?s=${mine[0][0]}"><div class="tc-top"><span class="meta">${date(m)}・${esc(m.label)}</span>${t.sokuho ? `<span class="tag sokuho">速報</span>` : ""}</div>
      <div class="ttl">${esc(askerLabel(t))}</div><div class="meta">この役職の答弁 ${mine.length}回</div>
      <div class="muted">${esc(mine[0][5].replace(/^［[^］]*］/, "").slice(0, 90))}…</div></a>`;
  }, 25));
}

/* ---------- わたしの所属（2026-12-09 試作）----------
 * 局と役職を選んでおくと、その答弁をホームに並べる。市長・副市長の答弁は、選んだテーマの札が1つでも付いた論点だけ入れる。
 * 保存はこのスマホの localStorage（gikai-note-my）だけ。{kyoku, roles:[], themes:[]}
 */
const MY_STORE = "gikai-note-my";
const MY_THEMES = {   // 局を選んだとき、最初から印を付けるテーマ
  "道路交通局": ["公共交通", "バス", "アストラムライン", "JR・鉄道", "路面電車", "タクシー", "離島航路", "道路・橋", "高速道路", "渋滞・交通安全", "自転車", "駐車場"],
};
const MAYOR = "市長・副市長";
// AIの要約（札）がない年は、本文の言葉でテーマに当たるかを見る（2026-12-09）。
// 「ＪＲ矢野駅」「ＪＲ山陽本線」のような場所の名前は数えない（令和7年の札と答え合わせして、誤りはこれだけだった）
const THEME_WORDS = {
  "公共交通": "公共交通",
  "バス": "バス|乗合",
  "アストラムライン": "アストラム|新交通",
  "JR・鉄道": "鉄道|[ＪJ][ＲR](?![^。、\\n]{0,8}?(駅|線))",
  "路面電車": "路面電車|広電|電停",
  "タクシー": "タクシー",
  "離島航路": "航路|似島",
  "道路・橋": "道路(?!交通局)|橋梁|橋りょう",
  "高速道路": "高速道路|都市高速",
  "渋滞・交通安全": "渋滞|交通安全|交通事故",
  "自転車": "自転車",
  "駐車場": "駐車場|駐輪場",
};
// 選んだテーマの言葉の正規表現（言葉の一覧がないテーマしか選んでいなければ null）
function myWordRe(themes) {
  const ws = (themes || []).map((g) => THEME_WORDS[g]).filter(Boolean);
  return ws.length ? new RegExp(ws.join("|"), "g") : null;
}
// 本文が選んだテーマに当たるか。当たれば {word: いちばん多い言葉, others: ほかに当たったテーマの数, at: その言葉の最初の位置}
function myKw(text, themes) {
  let best = null, hitThemes = 0;
  for (const g of themes || []) {
    if (!THEME_WORDS[g]) continue;
    const cnt = new Map();
    for (const m of text.matchAll(new RegExp(THEME_WORDS[g], "g"))) cnt.set(m[0], (cnt.get(m[0]) || 0) + 1);
    if (!cnt.size) continue;
    hitThemes++;
    for (const [w, n] of cnt) if (!best || n > best.n) best = { w, n };
  }
  if (!best) return null;
  return { word: best.w, others: hitThemes - 1, at: text.indexOf(best.w) };
}
// 本文の中の当たった言葉に色を付ける
function hlRe(s, re) {
  let out = "", last = 0;
  for (const m of s.matchAll(re)) { out += escT(s.slice(last, m.index)) + `<mark>${escT(m[0])}</mark>`; last = m.index + m[0].length; }
  return out + escT(s.slice(last));
}
let MY = null;
try { MY = JSON.parse(localStorage.getItem(MY_STORE) || "null"); } catch (e) { MY = null; }
let MY_MODE = "roles";   // roles＝登録した役職だけ／all＝局の全員（ボタンの文字は 2026-12-10 本人が案B）
// 登録した役職・テーマに当たるか（myItems と、要約のない速報の答弁の欄で同じものを使う）
function myTests(mode = MY_MODE) {
  const roles = mode === "all" ? [] : MY.roles;
  const roleOk = (r) => !roles.length || roles.some((x) => nfkc(r).includes(nfkc(x)));   // 全角・半角をそろえて比べる（2026-12-19）
  const th = new Set(MY.themes || []);
  const tagOk = (tp) => (tp.tags || []).some((g) => th.has(g));
  // 局長は局の全部の部の答弁をするので、選んだテーマに当たるものだけにする（「局全体」のときは絞らない）
  const chief = MY.kyoku + "長";
  const chiefOnly = (r) => roles.length && MY.kTheme !== false && th.size && r.includes(chief) && !roles.some((x) => x !== chief && r.includes(x));
  return { roleOk, th, tagOk, chiefOnly };
}
function myItems(mode = MY_MODE) {
  if (!MY) return [];
  const { roleOk, th, tagOk, chiefOnly } = myTests(mode);
  const out = [];
  const sumKyoku = SUMMARY_KYOKU.includes(MY.kyoku) && IDX.sumYear;
  if (sumKyoku) {
    for (const tp of IDX.topics) if (tp._kyoku.includes(MY.kyoku) && roleOk(tp.answerer) && (!chiefOnly(tp.answerer) || tagOk(tp))) out.push({ tp, _t: tp._t });
  } else {
    const useWords = !!myWordRe(MY.themes);
    const k = IDX.kyoku.get(MY.kyoku);
    for (const id of k ? k.threads : []) {
      const t = IDX.thread.get(id);
      for (const i of t.items) {
        if (i[1] !== "◎" || i[4] !== MY.kyoku || !roleOk(i[3])) continue;
        if (chiefOnly(i[3]) && useWords) {
          const kw = myKw(i[5], MY.themes);
          if (kw) out.push({ i, _t: t, kw });
        } else out.push({ i, _t: t });
      }
    }
  }
  const got = new Set(out.map((x) => x.tp));   // 市長と局長が一緒に答えた論点は、1回だけ出す
  if (th.size && IDX.sumYear) for (const tp of IDX.topics) {
    if (!got.has(tp) && tp._kyoku.includes(MAYOR) && tagOk(tp)) out.push({ tp, _t: tp._t, mayor: true });
  }
  if (th.size && !IDX.sumYear) {   // 要約のない年の市長・副市長は、本文の言葉で拾う
    const k = IDX.kyoku.get(MAYOR);
    for (const id of k ? k.threads : []) {
      const t = IDX.thread.get(id);
      for (const i of t.items) {
        if (i[1] !== "◎" || i[4] !== MAYOR) continue;
        const kw = myKw(i[5], MY.themes);
        if (kw) out.push({ i, _t: t, kw, mayor: true });
      }
    }
  }
  return out.sort(byDateDesc);
}
// 答弁を日付の見出しでまとめて並べる（2026-12-23 本人が見本 site/mihon/shozoku-hizuke.jpg の案A）。
// 日付・会議名は見出しに1回だけ。その中は質問した議員ごとにまとめ、名前も1回だけ（asker が false のときは名前を出さず、1件ごとに線）。
// 1日の途中では切らずに、25件を超えるまで日付ごとに出す。出した数は MORE_SHOWN に覚え、戻ったとき同じ所まで出す
function dayList(list, asker, keep) {
  const days = new Map();
  for (const x of list) {
    const m = IDX.meeting.get(x._t.meeting), k = `${date(m)}|${m.label}`;
    if (!days.has(k)) days.set(k, { m, n: 0, ths: new Map() });
    const d = days.get(k), key = asker ? askerLabel(x._t) : "";
    d.n++;
    if (!d.ths.has(key)) d.ths.set(key, []);
    d.ths.get(key).push(x);
  }
  const ds = [...days.values()];
  const html = (d) => `<div class="dl-h"><b>${date(d.m)}</b><span class="meta">${esc(d.m.label)}</span><span class="count">${d.n}件</span></div>
    <div class="dl-b">${[...d.ths].map(([a, xs]) => `<div class="dl-g${asker ? "" : " ln"}">${asker ? `<div class="meta">${esc(a)}</div>` : ""}${xs.map(myRow).join("")}</div>`).join("")}</div>`;
  const wrap = document.createElement("div"), box = document.createElement("div"), btn = document.createElement("button");
  btn.className = "more";
  let at = 0, shown = 0;
  const step = (n) => {
    let h = "", c = 0;
    while (at < ds.length && c < n) { h += html(ds[at]); c += ds[at].n; at++; }
    shown += c;
    box.insertAdjacentHTML("beforeend", h);
    MORE_SHOWN.set(keep, shown);
    btn.hidden = at >= ds.length;
    btn.textContent = `もっと見る（あと${(list.length - shown).toLocaleString()}件）`;
  };
  btn.onclick = () => step(25);
  step(Math.max(25, MORE_SHOWN.get(keep) || 0));
  wrap.append(box, btn);
  return wrap;
}
// 日付の見出しの下の1件（日付のない myCard）
function myRow(x) {
  if (x.tp) {
    const hit = x.mayor ? x.tp.tags.filter((g) => MY.themes.includes(g)) : [];
    return `<a href="#/t/${x._t.id}/${x.tp._n}"><span class="who-b ${myRankCls(x)}">${esc(x.tp.answerer)}</span>${escT(x.tp.title)}${hit.length ? `<span class="my-tg">${hit.map((g) => "#" + esc(g)).join(" ")}</span>` : ""}</a>`;
  }
  return `<a href="#/t/${x._t.id}?s=${x.i[0]}${x.kw ? "&kw=1" : ""}"><span class="who-b ${myRankCls(x)}">${esc(x.i[3])}</span>${escT(x.i[5].trim().slice(0, 60))}…</a>`;
}
// テーマで絞るボタン（横に動かす1行。1つだけ選び、もう一度押すと戻る）。件数の多い順に20まで
const hasTag = (x, g) => (x.tp?.tags || []).includes(g);
function tagChips(items, on, v) {
  const c = countBy(items.flatMap((x) => x.tp?.tags || []));
  const top = c.slice(0, 20);
  if (on && !top.some(([g]) => g === on)) top.unshift(c.find(([g]) => g === on) || [on, 0]);
  if (on) top.sort((a, b) => (b[0] === on) - (a[0] === on));   // 選んだテーマは、いつも左端に見せる
  if (top.length < 2 && !on) return "";
  return `<div class="chips tgr"><span class="meta">テーマ</span>${top.map(([g, n]) => `<button type="button" class="chip ${g === on ? "on" : ""}" data-g="${esc(g)}" onclick="${v}=${v}===this.dataset.g?'':this.dataset.g;route()">${esc(g)}<span class="meta">（${n}）</span></button>`).join("")}</div>`;
}
// 要約のない速報の答弁にはテーマが付いていないので、テーマで絞っているときは本文の言葉で見る（言葉の一覧がないテーマは出さない）
const noSumTag = (i, g) => !g || !!myKw(i[5], [g]);
let MY_TAG = "";   // わたしの所属の一覧で選んだテーマ（このスマホを開いている間だけ）
function myCard(x) {
  const m = IDX.meeting.get(x._t.meeting);
  if (x.tp) {
    const hit = x.mayor ? x.tp.tags.filter((g) => MY.themes.includes(g)) : [];
    return `<a class="card my-i" href="#/t/${x._t.id}/${x.tp._n}"><div class="meta">${date(m)}・${esc(m.label)}</div>
      <div><span class="who-b ${myRankCls(x)}">${esc(x.tp.answerer)}</span>${escT(x.tp.title)}</div>
      ${hit.length ? `<div class="my-tg">${hit.map((g) => "#" + esc(g)).join(" ")}</div>` : ""}</a>`;
  }
  if (x.kw) {   // 言葉で拾った答弁：日付の行に小さく理由を出し、その言葉のあたりを見せる
    const k = x.kw, s = x.i[5];
    const dot = s.lastIndexOf("。", k.at), a = dot >= 0 && k.at - dot <= 40 ? dot + 1 : Math.max(0, k.at - 20);   // 文の頭から見せる
    const e = Math.min(s.length, Math.max(k.at, a) + 50);
    const why = `「${escT(k.word)}」${k.others ? `ほか${k.others}つ` : ""}で拾った`;
    return `<a class="card my-i" href="#/t/${x._t.id}?s=${x.i[0]}&kw=1"><div class="meta"><span class="my-nw">${date(m)}・${esc(m.label)}</span><span class="my-kw">・${why}</span></div>
      <div><span class="who-b ${myRankCls(x)}">${esc(x.i[3])}</span>${a > 0 && s[a - 1] !== "。" ? "…" : ""}${hlRe(s.slice(a, e).trim(), new RegExp(reEsc(k.word), "g"))}…</div></a>`;
  }
  return `<a class="card my-i" href="#/t/${x._t.id}?s=${x.i[0]}"><div class="meta">${date(m)}・${esc(m.label)}</div>
    <div><span class="who-b ${myRankCls(x)}">${esc(x.i[3])}</span>${escT(x.i[5].trim().slice(0, 60))}…</div></a>`;
}
// 役職の高さ（0 市長・副市長／1 局長・局次長など／2 部長／3 課長・所長など）。ラベルの色と「しぼる」ボタンに使う（2026-12-09 本人が案A）
const MY_RANKS = ["市長", "局長", "部長", "課長"];
const MY_RANK_CLS = ["mayor", "kyoku", "bu", ""];
function roleRank(p) { return /^副?市長$/.test(p) ? 0 : /(局長|局次長|参与)$/.test(p) ? 1 : /部長$/.test(p) ? 2 : 3; }
function myRanks(x) { return x.mayor ? [0] : [...new Set(String(x.tp ? x.tp.answerer : x.i[3]).split("、").map(roleRank))]; }
function myRankCls(x) { return MY_RANK_CLS[Math.min(...myRanks(x))]; }   // 何人かで答えたときは、いちばん上の役職の色
let MY_RANK = new Set();   // 「しぼる」で押した役職（このスマホを開いている間だけ）
function myFilter(list) { return MY_RANK.size ? list.filter((x) => myRanks(x).some((k) => MY_RANK.has(k))) : list; }
function myRankChips(all, after) {
  const n = [0, 0, 0, 0];
  for (const x of all) for (const k of myRanks(x)) n[k]++;
  const ks = [0, 1, 2, 3].filter((k) => n[k] || MY_RANK.has(k));
  if (ks.length < 2 && !MY_RANK.size) return "";
  return `<div class="chips my-rk"><span class="meta">しぼる</span>${ks.map((k) => `<button type="button" class="chip ${MY_RANK.has(k) ? "on" : ""}" onclick="MY_RANK.has(${k})?MY_RANK.delete(${k}):MY_RANK.add(${k});${after}">${MY_RANKS[k]}<span class="meta">（${n[k]}）</span></button>`).join("")}</div>`;
}
function reEsc(w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function myModeChips(after) {
  const b = (v, label) => `<button type="button" class="chip ${MY_MODE === v ? "on" : ""}" onclick="MY_MODE='${v}';${after}">${label}</button>`;
  return MY.roles.length ? `<div class="chips">${b("roles", `登録した${MY.roles.length}つの役職`)}${b("all", `${esc(MY.kyoku)}の全員`)}</div>` : "";
}
function myNote() {
  const notes = [];
  if (!IDX.sumYear && (MY.themes || []).length) notes.push(`${yName()}は要約がない年なので、${MY.kTheme !== false ? "局長と" : ""}市長・副市長の答弁は本文の言葉で拾っています。`);
  return notes.length ? `<p class="note">${notes.join("")}</p>` : "";
}
// ホームの欄
function myHomeHTML() {
  if (!MY) return `<h2>局の答弁を見る</h2>
    <a class="card row my-reg" href="#/my/set"><span><span class="ttl">わたしの所属を登録する</span><br><span class="meta">局と役職を選ぶと、関係する答弁がここに並びます</span></span><span class="count">›</span></a>`;
  const all = myItems(), list = myFilter(all);
  return `<div class="my-h"><h2>わたしの所属の答弁</h2><a href="#/my/set">変える ›</a></div>
    <div class="meta my-sub">${esc(MY.kyoku)}・${yName()}</div>
    ${myModeChips("home()")}${myRankChips(all, "home()")}
    ${list.length ? list.slice(0, 3).map(myCard).join("") : `<p class="muted">${yName()}は、まだありません。</p>`}
    ${list.length > 3 ? `<a class="more-l" href="#/my" onclick="LY=COMMON.years[0];MY_TAG=''">ぜんぶ見る（${list.length}件）›</a>` : ""}
    ${myNote()}`;
}
// 一覧（#/my）
function myPage() {
  setTab("home");
  if (!MY) return mySet();
  // 役職の数は選んだテーマの中で、テーマの数は選んだ役職の中で数える
  const all = myItems(), byRank = myFilter(all), byTag = MY_TAG ? all.filter((x) => hasTag(x, MY_TAG)) : all, list = myFilter(byTag);
  view.innerHTML = `<a class="back" href="#/">‹ ホーム</a><div class="my-h"><h1>わたしの所属の答弁</h1><a href="#/my/set">変える ›</a></div>
    <div class="meta my-sub">${esc(MY.kyoku)}・${yName()}・${list.length.toLocaleString()}件</div>${yearChips(true)}${myModeChips("route()")}${myRankChips(byTag, "route()")}${tagChips(byRank, MY_TAG, "MY_TAG")}${myNote()}<div id="list"></div>`;
  if (list.length) $("#list").append(dayList(list, true, `my|${VY}|${MY_MODE}|${[...MY_RANK].sort().join("")}|${MY_TAG}`));
  else $("#list").innerHTML = `<p class="muted">${yName()}は、ありません。</p>`;
  if (SUMMARY_KYOKU.includes(MY.kyoku) && IDX.sumYear) {
    const { roleOk, chiefOnly } = myTests(), words = !!myWordRe(MY.themes);
    noSumFold($("#list"), MY.kyoku, (i) => noSumTag(i, MY_TAG) && roleOk(i[3]) && (!MY_RANK.size || MY_RANK.has(roleRank(i[3])))
      && (!chiefOnly(i[3]) || !words || !!myKw(i[5], MY.themes)));
  }
}
// 登録（#/my/set）。局を変えると、役職とテーマの選び直しになる
let MY_DRAFT = null;
function mySet() {
  setTab("home");
  if (!MY_DRAFT) MY_DRAFT = MY ? JSON.parse(JSON.stringify(MY)) : { kyoku: "", roles: [], themes: [] };
  const d = MY_DRAFT;
  const idxs = [...YEARS.values()].map((e) => e.idx);   // 読み込んだ年すべてのテーマを出す
  // 局と役職は、開いた年に関係なく全部の年から出す（data.json の roles：局→役職→{年:回数}。2026-12-10）
  // 年ごとに部署の名前が変わるので、昔の名前の役職にもチェックできるように
  const RT = COMMON.roles || {};
  const kyokus = new Map();
  const NOT_MY = new Set([MAYOR, "その他", "不明"]);   // 請願者・講師など市の職員でないもの、局の分からないものは所属に選ばせない
  for (const [k, rs0] of Object.entries(RT)) if (!NOT_MY.has(k)) kyokus.set(k, Object.values(rs0).reduce((s, v) => s + Object.values(v).reduce((a, b) => a + b, 0), 0));
  for (const ix of idxs) for (const [k, v] of ix.kyoku) if (!NOT_MY.has(k) && !RT[k]) kyokus.set(k, (kyokus.get(k) || 0) + v.answers);
  const ks = [...kyokus].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const byYear = new Map(Object.entries(RT[d.kyoku] || {}));   // 役職 → {年:回数}
  if (!RT[d.kyoku]) for (const [y, e] of YEARS) for (const [r, n] of (e.idx.kyoku.get(d.kyoku)?.roles || [])) {
    if (!byYear.has(r)) byYear.set(r, {});
    byYear.get(r)[y] = n;
  }
  const rank = (r) => r.endsWith("局長") ? 0 : r.endsWith("部長") ? 1 : 2;
  const roleRows = [...byYear].map(([r, v]) => {
    const ys = Object.keys(v).map(Number).sort((a, b) => a - b), r0 = ys.map((y) => y - 2018);
    const span = r0.length > 1 && r0.at(-1) - r0[0] === r0.length - 1 ? `令和${r0[0]}〜${r0.at(-1)}年` : `令和${r0.join("・")}年`;
    return { r, cur: v[VY] || 0, total: ys.reduce((s, y) => s + v[y], 0), span };
  });
  const nowRs = roleRows.filter((x) => x.cur).sort((a, b) => rank(a.r) - rank(b.r) || b.cur - a.cur);
  const oldRs = roleRows.filter((x) => !x.cur).sort((a, b) => rank(a.r) - rank(b.r) || b.total - a.total);
  const ckRow = (x, old) => `<button type="button" class="ck ${old ? "old" : ""} ${d.roles.includes(x.r) ? "on" : ""}" data-r="${esc(x.r)}"><span class="box">${ck(d.roles.includes(x.r))}</span><span>${esc(x.r)}<br><span class="meta">${x.span}・${x.total}回${old ? "" : `（${yName()}は${x.cur}回）`}</span></span></button>`;
  const tags = new Map();
  for (const ix of idxs) for (const [g, n] of ix.tags) tags.set(g, (tags.get(g) || 0) + n);
  const ts = [...tags].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const ck = (on) => on ? "✓" : "";
  view.innerHTML = `<a class="back" href="${MY ? "#/my" : "#/"}">‹ ${MY ? "わたしの所属" : "ホーム"}</a><h1>わたしの所属</h1>
    <p class="muted">選んだものは、このスマホの中だけに保存します。</p>
    <h2>局</h2>
    <select class="my-sel" onchange="MY_DRAFT={kyoku:this.value,roles:[],themes:[...(MY_THEMES[this.value]||[])]};mySet()">
      <option value="">選んでください</option>${ks.map((k) => `<option ${k === d.kyoku ? "selected" : ""}>${esc(k)}</option>`).join("")}</select>
    ${d.kyoku ? `<h2>見たい役職</h2><p class="muted">選ばなければ局全体を出します。</p>
      <h3 class="my-h3">${yName()}に答弁した役職</h3>
      <div class="my-ck">${nowRs.map((x) => ckRow(x, false)).join("") || `<p class="muted">ありません。</p>`}</div>
      ${oldRs.length ? `<h3 class="my-h3">ほかの年だけの役職</h3><p class="muted">${yName()}には答弁していない役職です。部署の名前が変わる前の分も見たいときに選びます。</p>
      <div class="my-ck">${oldRs.map((x) => ckRow(x, true)).join("")}</div>` : ""}
      <h2>テーマで絞る</h2><p class="muted">市長・副市長の答弁は、選んだテーマのものだけ入れます。</p>
      <div class="chips">${ts.map((g) => `<button type="button" class="chip ${d.themes.includes(g) ? "on" : ""}" data-g="${esc(g)}">${esc(g)}</button>`).join("")}</div>
      <div class="my-ck"><button type="button" class="ck ${d.kTheme !== false ? "on" : ""}" id="myKT"><span class="box">${ck(d.kTheme !== false)}</span>${esc(d.kyoku)}長の答弁も、このテーマで絞る</button></div>
      <p class="muted">局長の答弁を、自分の部に関係する分だけにできます。</p>` : ""}
    <div class="my-btns">${MY ? `<button type="button" class="more" id="myDel">登録をやめる</button>` : ""}
      <button type="button" class="more my-save" id="mySave" ${d.kyoku ? "" : "disabled"}>保存</button></div>`;
  view.querySelectorAll(".ck").forEach((b) => b.onclick = () => {
    const r = b.dataset.r; d.roles = d.roles.includes(r) ? d.roles.filter((x) => x !== r) : [...d.roles, r]; mySet();
  });
  view.querySelectorAll("[data-g]").forEach((b) => b.onclick = () => {
    const g = b.dataset.g; d.themes = d.themes.includes(g) ? d.themes.filter((x) => x !== g) : [...d.themes, g]; mySet();
  });
  const kt = $("#myKT");
  if (kt) kt.onclick = () => { d.kTheme = d.kTheme === false; mySet(); };
  $("#mySave").onclick = () => {
    if (!d.kyoku) return;
    MY = d; MY_DRAFT = null; MY_MODE = "roles"; MY_TAG = GK_TAG = ""; MORE_SHOWN.clear();
    localStorage.setItem(MY_STORE, JSON.stringify(MY));
    location.hash = "#/";
  };
  const del = $("#myDel");
  if (del) del.onclick = () => {
    if (!confirm("わたしの所属の登録をやめますか？")) return;
    MY = null; MY_DRAFT = null; localStorage.removeItem(MY_STORE); location.hash = "#/";
  };
}

function byDateDesc(a, b) {
  const A = IDX.meeting.get(a._t.meeting), B = IDX.meeting.get(b._t.meeting);
  return B.year - A.year || B.month - A.month || B.day - A.day;
}

function search(q) {
  setTab("home");   // 検索タブは外した（2026-12-09）。探す画面はホームの続きとして扱う
  const word = (q.get("q") || "").trim();
  if (word) qhistAdd(word);
  const tag = q.get("tag") || "";
  const all = q.get("all") === "1" && COMMON.years.length > 1;
  const sets = all ? COMMON.years.map((y) => YEARS.get(y)) : [YEARS.get(CUR)];
  const topics = sets.flatMap((s) => s.idx.topics);
  const tags = all || q.get("my") === "1" && MY?.kyoku   // 所属で絞るときは、テーマもその局の項目から数える（2026-12-17 点検の指摘）
    ? countBy(topics.filter((tp) => !(q.get("my") === "1" && MY?.kyoku) || (tp._kyokuAll || []).includes(MY.kyoku)).flatMap((tp) => tp.tags || [])) : IDX.tags;
  const old = q.get("o") === "old";   // 並び：古い順（2026-12-12。ふだんは新しい順）
  const F = skRead(q, all);   // 絞り込み（答弁者・議員・会議・年）。2026-12-19 本人が見本の型2・案Aを選んだ（memo/gamen.md）
  // わたしの所属で絞る（2026-12-17 本人の希望・改善案3）：要約は所属の局が答えた項目、全文は所属の局の答弁だけ
  const myK = q.get("my") === "1" && MY?.kyoku ? MY.kyoku : "";
  const A = (all ? "&all=1" : "") + (old ? "&o=old" : "") + (myK ? "&my=1" : "");
  // 年・並び・所属の札を押しても、絞り込みの答弁者・議員・会議は残す（年は「全部の年」のときだけ）
  const url = (o) => "#/search?" + new URLSearchParams([...Object.entries(o), ...["r", "g", "k"].flatMap((k) => F[k].map((v) => [k, v])),
    ...(o.all ? F.y.map((v) => ["y", String(v)]) : [])]).toString();
  const keep = { ...(word && { q: word }), ...(tag && { tag }), ...(myK && { my: 1 }) };
  const base = { ...(word && { q: word }), ...(tag && { tag }), ...(all && { all: 1 }), ...(old && { o: "old" }) };
  const nF = skCount(F);
  // 窓で探し直しても（言葉を変えても）絞り込みは残す。外すのは札の×か「すべて外す」だけ（2026-12-19 本人が案1を選んだ）
  const FP = nF ? "&" + new URLSearchParams([...["r", "g", "k"].flatMap((k) => F[k].map((v) => [k, v])), ...(all ? F.y.map((v) => ["y", String(v)]) : [])]).toString() : "";
  let html = `<h1>検索</h1>
    <form class="search" onsubmit="location.hash='#/search?q='+encodeURIComponent(this.q.value)+'${A}${esc(FP)}';return false;">
      <div class="sbox"><input name="q" type="search" value="${esc(word)}" placeholder="言葉で探す（スペースで区切って複数も可）"><button type="button" class="sk-btn ${nF ? "on" : ""}" id="skBtn" aria-label="絞り込み${nF ? `（${nF}つ選択中）` : ""}">${SK_ICON}${nF ? `<span class="bd">${nF}</span>` : ""}</button></div><button>検索</button></form>
    ${COMMON.years.length > 1 ? `<div class="chips">
      <a class="chip ${all ? "" : "on"}" href="${url({ ...keep, ...(old && { o: "old" }) })}">${wareki(CUR)}だけ</a>
      <a class="chip ${all ? "on" : ""}" href="${url({ ...keep, all: 1, ...(old && { o: "old" }) })}">全部の年</a></div>` : ""}
    ${MY?.kyoku ? `<div class="chips"><a class="chip mychip ${myK ? "on" : ""}" href="${url(myK ? base : { ...base, my: 1 })}">★ ${esc(MY.kyoku)}</a></div>` : ""}
    ${word ? "" : `<div class="chips">${tags.slice(0, 30).map(([t]) => `<a class="chip ${t === tag ? "on" : ""}" href="${url({ tag: t, ...(all && { all: 1 }), ...(old && { o: "old" }), ...(myK && { my: 1 }) })}">${esc(t)}</a>`).join("")}</div>`}`;   // 言葉で探したときはテーマのボタンを出さない（2026-12-09 案A。結果の一部に見えるため）
  // 言葉もテーマもないときは、絞り込みの条件だけで探す（ホームの窓のしるしから来たとき。2026-12-19 本人「ホームにも付けて」）
  const fOnly = !word && !tag;

  let tps = topics;
  if (tag) tps = tps.filter((tp) => (tp.tags || []).includes(tag));
  if (myK) tps = tps.filter((tp) => (tp._kyokuAll || []).includes(myK));
  // 言葉はスペースで区切って「かつ」で探す。質問した議員の名前・答えた人も探す対象に入れる（「アストラ　山路」で山路議員のアストラムライン。2026-12-12）
  // 名前も探すのは2つ以上の言葉のときだけ（「山路」1つなら今までどおり文の中だけ。議員の画面へのボタンは上に出る）
  const groups = searchGroups(word), byName = groups.length > 1;
  if (word) tps = tps.filter((tp) => matchesAll([tp.title, tp.question, tp.answer, tp.question_full || "", tp.answer_full || "",
    ...(tp.promises || []), ...(byName ? [tp._t.asker || "", tp.answerer || ""] : [])], groups));
  const sgn = old ? -1 : 1;   // 古い順は並びを逆に（同じ日の中の順はそのまま）
  tps = tps.slice().sort((a, b) => sgn * byDateDesc(a, b));
  const tps0 = tps;   // 絞り込む前（絞り込みの画面で、選べるものと件数を数える元）
  tps = tps.filter((tp) => skTopic(tp, F));
  SK.base = tps0; SK.all = all; SK.F = F; SK.url = (f) => skUrl(q, f); SK.hits = []; SK.dup = null; SK.fOnly = fOnly;

  const hits = [];
  if (word) {
    for (const s of sets) for (const t of s.data.threads) {
      if (t.fold === undefined) t.fold = fold(t.asker || "");
      for (const i of t.items) {
        if (myK && !(i[1] === "◎" && i[4] === myK)) continue;   // 所属で絞るときは、その局の答弁だけ
        if (i.fold === undefined) i.fold = fold(i[5]);   // そろえた形を覚えておく（2回目から速く）
        if (i.who === undefined) i.who = fold(i[2] || "") + " " + fold(i[3] || "");
        if (groups.every((g) => g.some((x) => hasT(i.fold, x, groups.skip) || (byName && (hasT(i.who, x, groups.skip) || hasT(t.fold, x, groups.skip)))))) hits.push([t, i]);
      }
    }
    hits.sort((a, b) => sgn * byDateDesc({ _t: a[0] }, { _t: b[0] }));
  } else if (fOnly) {   // 条件だけのときの全文は、市の答弁（◎）だけ
    for (const s of sets) for (const t of s.data.threads) for (const i of t.items) if (i[1] === "◎" && (!myK || i[4] === myK)) hits.push([t, i]);
    hits.sort((a, b) => sgn * byDateDesc({ _t: a[0] }, { _t: b[0] }));
  }
  SK.hits = hits; SK.dup = null;
  const hitsF = hits.filter(([t, i]) => skHit(t, i, F));
  const mh = word ? [...new Map(searchWords(word).flatMap(memberHits).map((g) => [g.name, g])).values()].slice(0, 5) : [];
  if (mh.length) html += `<h2>議員</h2>${mh.map((g) => `<a class="card row" href="#/g/${enc(g.name)}"><span class="ttl">${esc(g.name)} 議員の画面へ</span>
    <span class="count">${esc([g.kaiha, g.ku].filter(Boolean).join("・"))} ›</span></a>`).join("")}`;
  const al = word ? aliasesOf(word) : [];
  const ws = searchWords(word);
  // 短く1行に（2026-12-23）。全角・半角などのことは使い方ページの「言葉で探す」へ
  const sNote = [ws.length > 1 ? "全部の言葉を含むもの" : "", al.length ? `「${esc(al.slice(0, 2).join("」「"))}」${al.length > 2 ? "なども" : "も"}検索` : ""].filter(Boolean).join("・");
  if (sNote) html += `<p class="muted">${sNote}</p>`;
  if (!fOnly || nF) html += `<div class="chips">
    <a class="chip ${old ? "" : "on"}" href="${url({ ...keep, ...(all && { all: 1 }) })}">新しい順</a>
    <a class="chip ${old ? "on" : ""}" href="${url({ ...keep, ...(all && { all: 1 }), o: "old" })}">古い順</a></div>`;
  // 言葉で探したときは、見出しに言葉が全部あるものを上にまとめる（2026-12-23 本人が見本 site/mihon/kaizen-134.html の4の案Bを選んだ）。
  // それぞれの中は、選んだ並び（新しい順・古い順）のまま。どちらか片方しかなければ分けない
  const inTtl = word ? tps.filter((tp) => matchesAll([tp.title], groups)) : [], two = inTtl.length > 0 && inTtl.length < tps.length;
  const tagsF = skTags(F);
  html += tagsF.length
    ? `<div class="sk-nh"><h2>要約 ${tps.length}件</h2><div class="sk-cds">${tagsF.map(([f, v], n) => `<button type="button" data-n="${n}" aria-label="${esc(skLabel(f, v))}を外す">${esc(skLabel(f, v))}</button>`).join("")}</div><button type="button" class="sk-cl" id="skClr">すべて外す</button></div><div id="r1"></div>`
    : fOnly ? `<p class="muted">窓の右のしるしから、答弁者などで探せます。</p>` : two ? `<div id="r1"></div>` : `<h2>要約のある答弁（${tps.length}）</h2><div id="r1"></div>`;
  if (word || fOnly && nF) html += `<h2>${word ? "全文の発言" : "全文の答弁"}（${hitsF.length}）</h2><div id="r2"></div>`;
  view.innerHTML = html;
  const sb = $("#skBtn");
  if (sb) sb.onclick = openSk;
  view.querySelectorAll(".sk-cds button").forEach((b) => b.onclick = () => {   // 札を押すと、その条件を外す
    const [f, v] = tagsF[+b.dataset.n]; location.hash = skUrl(q, { ...F, [f]: F[f].filter((x) => x !== v) });
  });
  const clr = $("#skClr");
  if (clr) clr.onclick = () => { location.hash = skUrl(q, skEmpty()); };
  if ($("#r1")) {
    const row = (tp) => topicCard(tp, { q: word }), h2 = (s, n) => { const e = document.createElement("h2"); e.textContent = `${s}（${n}）`; return e; };
    if (two) {
      const top = new Set(inTtl), rest = tps.filter((tp) => !top.has(tp));
      $("#r1").append(h2(`見出しに「${word.replace(/\s+/g, " ")}」`, inTtl.length), more(inTtl, row, 20, "m1", 4, `${location.hash}|ttl`),
        h2("ほかの所に言葉がある答弁", rest.length), more(rest, row, 20, "m1b", 20, `${location.hash}|rest`));
    } else $("#r1").append(more(tps, row, 20, "m1"));
  }
  if ($("#r2")) $("#r2").append(more(hitsF, ([t, i]) => {
    const m = IDX.meeting.get(t.meeting);
    const who = i[1] === "◆" ? `${i[2]} 議員` : i[3];
    // 押したら当たった発言へ飛んで、探した言葉に黄色（2026-12-17 本人が案Bを選んだ。見本 site/mihon/zenbun-jump.html）
    return `<a class="card" href="#/t/${t.id}?s=${i[0]}${word ? `&q=${enc(word)}` : ""}"><div class="meta">${date(m)}・${esc(m.label)}</div>
      <div class="ttl">${esc(who)}</div><div>${snippet(i[5], word)}</div></a>`;
  }, 20, "m2"));
  // ホームのしるしから来たときは、すぐ絞り込みの画面を開く（アドレスの sk は消して、戻ったときに開き直さないように）
  if (q.get("sk") === "1") {
    const u = new URLSearchParams(q); u.delete("sk");
    history.replaceState(history.state, "", "#/search?" + u.toString());   // 戻る先の記録（navEnter の nav）は残す
    if (NAV[NAV_POS]) NAV[NAV_POS].h = location.hash;
    openSk();
  }
}
// ホームの窓のしるし：打った言葉があればその言葉で（なければ言葉なしで）全部の年を探して、絞り込みの画面を開く
function skFromHome(form) {
  const w = form.querySelector('input[name="q"]').value.trim();
  location.hash = "#/search?" + new URLSearchParams({ ...(w && { q: w }), all: 1, sk: 1 }).toString();
}

/* ---------- どの画面からも検索（2026-12-23 本人が見本 site/mihon/doko-kensaku.jpg の案Aを選んだ） ----------
 * 上の帯の虫めがねを押すと、今の画面の上に検索の窓と最近の検索が開く。×・外側・Esc で閉じて、読んでいた所に戻る。
 */
const QS_ICON = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>`;
function initQs() {
  const btn = $("#qsBtn"), box = document.createElement("div");
  box.id = "qs"; box.hidden = true;
  document.body.append(box);
  btn.innerHTML = QS_ICON;
  btn.onclick = () => box.hidden ? openQs() : closeQs();
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeQs(); });
}
function openQs() {
  const box = $("#qs"), btn = $("#qsBtn"), a = qhistLoad();
  box.innerHTML = `<div class="qs-back"></div><div class="qs-in"><form class="search big">
      <div class="sbox"><input name="q" type="search" placeholder="言葉・議員の名前で探す" autocomplete="off"><button type="button" class="sk-btn" aria-label="絞り込み">${SK_ICON}</button></div><button>検索</button></form>
    ${a.length ? `<div class="qs-h">最近の検索</div><div class="chips">${a.map((w) => `<a class="chip" href="#/search?q=${enc(w)}&all=1">${esc(w)}</a>`).join("")}</div>` : ""}</div>`;
  const f = box.querySelector("form");
  f.onsubmit = (e) => { e.preventDefault(); const w = f.q.value.trim(); location.hash = w ? `#/search?q=${enc(w)}&all=1` : "#/search"; };
  f.querySelector(".sk-btn").onclick = () => skFromHome(f);
  box.querySelector(".qs-back").onclick = closeQs;
  box.hidden = false;
  btn.textContent = "×"; btn.setAttribute("aria-label", "検索を閉じる");
  f.q.focus({ preventScroll: true });
}
function closeQs() {
  const box = $("#qs"), btn = $("#qsBtn");
  if (!box || box.hidden) return;
  box.hidden = true;
  btn.innerHTML = QS_ICON; btn.setAttribute("aria-label", "検索");
}

/* ---------- 検索の絞り込み（2026-12-19 本人が見本の型2・案Aを選んだ。memo/gamen.md） ----------
 * 検索窓の中の右端のしるしを押すと、下から絞り込みの画面が出る。答弁者・議員（何人でも）・会議・年で絞る。
 * 同じ種類の中は「どれかに当たる」、種類どうしは「かつ」。条件は画面のアドレス（r・g・k・y）に残す（戻る・保存で消えないように）。
 * 件数は要約のある答弁の論点の数。全文の発言にも同じ条件を効かせる（答弁者＝その役職の答弁、議員＝その議員が質問したやりとり）。
 * 画面を閉じても（×・外側・下へ払う）選んだものは残す。一番下の「この条件で見る（要約○件・全文○件）」でも同じ。
 */
function nfkc(s) { return String(s ?? "").normalize("NFKC"); }
// 要約の答えた人の書き方をそろえる（読み込むとき）。roleSet＝その年の全文の答弁の役職
function awNorm(roleSet) {
  return (a) => {
    const m = a.match(/^([^（）、]{1,4})（(.+)）$/);
    if (m && !/[長監官者局部課室]$/.test(m[1])) a = m[2];   // 名字つき（4文字以内の名字＋括弧の役職）。頭が役職らしいもの（「教育長（職務代理者）」など）は外さない
    a = nfkc(a);
    if (!roleSet.has(a)) { const k = a.match(/^[^、]+?局(.+)$/); if (k && roleSet.has(k[1])) a = k[1]; }
    return a;
  };
}
const SK = { base: [], hits: [], all: false, F: null, url: null, T: null, view: "main", fOnly: false };
const SK_KEYS = ["r", "g", "k", "y"];
const SK_NAME = { r: "答弁者", g: "議員", k: "会議", y: "年" };
const SK_KINDS = ["本会議", "常任委員会", "特別委員会", "予算・決算", "議会運営委員会"];
const SK_ICON = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>`;
const skEmpty = () => ({ r: [], g: [], k: [], y: [] });
const skSame = (a, b) => JSON.stringify(SK_KEYS.map((k) => [...a[k]].sort())) === JSON.stringify(SK_KEYS.map((k) => [...b[k]].sort()));
const skCount = (F) => SK_KEYS.reduce((n, k) => n + F[k].length, 0);
function skRead(q, all) {
  const F = { r: q.getAll("r"), g: q.getAll("g"), k: q.getAll("k"), y: all ? q.getAll("y").map(Number).filter(Boolean) : [] };
  for (const k of SK_KEYS) F[k] = [...new Set(F[k])];
  return F;
}
// 今の検索の条件（言葉・テーマ・年・並び・所属）はそのままで、絞り込みだけ差し替えたアドレス
function skUrl(q, F) {
  const u = new URLSearchParams();
  for (const [k, v] of q) if (!SK_KEYS.includes(k) && k !== "sk") u.append(k, v);
  for (const k of SK_KEYS) for (const v of F[k]) u.append(k, String(v));
  return "#/search?" + u.toString();
}
// 札の文字。答弁者は役職の名前だけ。同じ名前の役職がほかの局にもあるときは「施設課長（教育委員会）」
const skLabel = (f, v) => f === "y" ? wareki(+v) : f === "g" ? `${v} 議員` : f === "r" ? skRoleLabel(v) : String(v);
function skRoleLabel(key) {
  const r = skRole(key), k = skRk(key);
  if (!k) return r;
  if (!SK.dup) {   // 役職 → 答えた局の集合（検索1回ごとに1度だけ作る）
    SK.dup = new Map();
    const add = (role, ky) => { if (!SK.dup.has(role)) SK.dup.set(role, new Set()); SK.dup.get(role).add(ky); };
    for (const tp of SK.base) for (const x of tp._rk || []) add(skRole(x), skRk(x));
    for (const [t, i] of SK.hits) if (i[1] === "◎") add(nfkc(i[3]), skKyoku(i[4]));
  }
  return (SK.dup.get(r)?.size || 0) > 1 ? `${r}（${k}）` : r;
}
// 職位の段（並べる順）：0 市長・副市長／1 局長級（局名＋長・次長、○○担当局長、参与、教育長など）／2 部長級／3 課長級
const SK_TOP = ["教育長", "教育次長", "危機管理室長", "代表監査委員", "会計管理者"];
const SK_JIMU = ["議会事務局", "行政委員会", "監査", "農業委員会"];   // 事務局長・事務局次長がいちばん上の局
function skRank(key) {
  const r = skRole(key).split(/\[兼\]/)[0], k = skRk(key);   // 「水道局次長[兼]技術部長」は前の役職で決める
  if (SK_JIMU.includes(k) && /事務局長$/.test(r)) return [1, 0];
  if (SK_JIMU.includes(k) && /^(.*事務局)?次長$/.test(r)) return [1, 2];
  if (/^副?市長$/.test(r)) return [0, 0];
  if (r === k + "長" || SK_TOP.includes(r)) return [1, /次長$/.test(r) ? 2 : 0];
  if (/担当局長$/.test(r)) return [1, 1];
  if (r === k + "次長") return [1, 2];
  if (/参与$/.test(r)) return [1, 3];
  if (/(部長|医務監)$/.test(r)) return [2, 0];
  return [3, 0];
}
const SK_OTHER = "そのほか";
const skGroupOf = (key) => !skRk(key) || /請願者|^議員$|講師|主査/.test(skRole(key)) ? SK_OTHER : skRk(key);
const skTags = (F) => [...F.k.map((v) => ["k", v]), ...F.y.map((v) => ["y", v]), ...F.g.map((v) => ["g", v]), ...F.r.map((v) => ["r", v])];
const skMeet = (t) => IDX.meeting.get(t.meeting) || {};
// 答弁者は「局|役職」で選ぶ（同じ名前の役職がほかの局にもあるため）。局の分からないものは「|役職」
function skKyoku(k) { return k && !["不明", "その他", "（前後から判断）"].includes(k) ? k : ""; }
function skKey(kyoku, role) { return skKyoku(kyoku) + "|" + nfkc(role); }
const skRole = (key) => key.slice(key.indexOf("|") + 1);
const skRk = (key) => key.slice(0, Math.max(0, key.indexOf("|")));
const skHas = (F, key) => F.r.includes(key) || F.r.includes(skRole(key));   // 「|」のない古い形（役職だけ）は、どの局の同じ役職にも当てる
function skTopic(tp, F, skip) {
  const t = tp._t, m = skMeet(t);
  if (skip !== "r" && F.r.length && !(tp._rk || []).some((k) => skHas(F, k))) return false;
  if (skip !== "g" && F.g.length && !F.g.includes(t.asker)) return false;
  if (skip !== "k" && F.k.length && !F.k.includes(m.kind)) return false;
  if (skip !== "y" && F.y.length && !F.y.includes(m.year)) return false;
  return true;
}
function skHit(t, i, F, skip) {
  const m = skMeet(t);
  if (skip !== "r" && F.r.length && !(i[1] === "◎" && skHas(F, skKey(i[4], i[3])))) return false;
  if (skip !== "g" && F.g.length && !F.g.includes(t.asker)) return false;
  if (skip !== "k" && F.k.length && !F.k.includes(m.kind)) return false;
  if (skip !== "y" && F.y.length && !F.y.includes(m.year)) return false;
  return true;
}
// その種類の選択肢と件数（ほかの条件を効かせたまま数える）。選んでいるものは0件でも出す（外せるように）
// 返すのは [値, 要約の件数, 全文の件数]。要約のない局の答弁者（全文だけ）も選べるように、全文の発言からも数える
function skOptions(F, f) {
  const c = new Map(), add = (k, j) => { if (!k) return; const x = c.get(k) || [0, 0]; x[j]++; c.set(k, x); };
  for (const tp of SK.base) {
    if (!skTopic(tp, F, f)) continue;
    const m = skMeet(tp._t);
    const ks = f === "r" ? (tp._rk || []) : f === "g" ? [tp._t.asker] : f === "k" ? [m.kind] : [m.year];
    for (const k of new Set(ks)) add(k, 0);
  }
  for (const [t, i] of SK.hits) {
    if (f === "r" && i[1] !== "◎") continue;
    if (!skHit(t, i, F, f)) continue;
    const m = skMeet(t);
    add(f === "r" ? skKey(i[4], i[3]) : f === "g" ? t.asker : f === "k" ? m.kind : m.year, 1);
  }
  for (const v of F[f]) if (!c.has(v)) c.set(v, [0, 0]);
  const out = [...c].map(([v, [n, z]]) => [v, n, z]);
  if (f === "k") return out.sort((a, b) => (SK_KINDS.indexOf(a[0]) + 99) % 99 - (SK_KINDS.indexOf(b[0]) + 99) % 99);
  if (f === "y") return out.sort((a, b) => b[0] - a[0]);
  return out.sort((a, b) => b[1] - a[1] || b[2] - a[2] || String(a[0]).localeCompare(String(b[0]), "ja"));
}
const skTotal = (F) => [SK.base.filter((tp) => skTopic(tp, F)).length, SK.hits.filter(([t, i]) => skHit(t, i, F)).length];
const skN = (n, z) => n ? `${n}件` : z ? `全文 ${z}件` : "0件";   // 要約がなく全文だけあるときは、全文の数を出す
// 答弁者を局ごとにまとめる。局の件数は、その局のだれかが答えた論点の数（全文は発言の数）
function skGroups(T, opts) {
  const g = new Map();
  for (const o of opts) {
    const name = skGroupOf(o[0]);
    if (!g.has(name)) g.set(name, { name, items: [], n: 0, z: 0 });
    g.get(name).items.push(o); g.get(name).z += o[2];
  }
  for (const tp of SK.base) {
    if (!skTopic(tp, T, "r")) continue;
    for (const name of new Set((tp._rk || []).map(skGroupOf))) if (g.has(name)) g.get(name).n++;
  }
  for (const x of g.values()) x.items.sort((a, b) => { const p = skRank(a[0]), q = skRank(b[0]); return p[0] - q[0] || p[1] - q[1] || b[1] - a[1] || b[2] - a[2]; });
  const pin = (k) => k === "市長・副市長" ? 0 : k === MY?.kyoku ? 1 : k === SK_OTHER ? 3 : 2;
  return [...g.values()].sort((a, b) => pin(a.name) - pin(b.name) || b.n - a.n || b.z - a.z || a.name.localeCompare(b.name, "ja"));
}
function ensureSk() {
  if ($("#sk")) return $("#sk");
  const box = document.createElement("div");
  box.id = "sk"; box.className = "sheet sk";
  box.hidden = true;
  box.innerHTML = `<div class="yg-back"></div><section class="yg-sheet" role="dialog" aria-modal="true" aria-labelledby="skTitle">
    <div class="sk-hd"><button type="button" class="sk-l" id="skL"></button><b id="skTitle">絞り込み</b><button type="button" class="sk-x" id="skX" aria-label="閉じる">×</button></div>
    <div class="yg-body"></div><div class="sk-ft"><button type="button" id="skAp"></button></div></section>`;
  document.body.append(box);
  box.querySelector(".yg-back").onclick = closeSk;
  $("#skX").onclick = closeSk;
  $("#skAp").onclick = closeSk;
  sheetSwipe(box, closeSk);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSk(); });
  return box;
}
function openSk() {
  const box = ensureSk();
  SK.T = JSON.parse(JSON.stringify(SK.F)); SK.view = "main";
  renderSk();
  box.hidden = false;
  box.querySelector(".yg-body").scrollTop = 0;
  requestAnimationFrame(() => box.classList.add("open"));
}
// 閉じるとき（×・外側・下へ払う・この条件で見る）、選んだものを当てる
function closeSk() {
  const box = $("#sk");
  if (!box || box.hidden) return;
  box.classList.remove("open");
  setTimeout(() => { box.hidden = true; }, 200);
  const T = SK.T; SK.T = null;
  if (T && SK.url && !skSame(T, SK.F)) location.hash = SK.url(T);
}
function skFoot() {
  const [n, z] = skTotal(SK.T), ap = $("#skAp");
  // どの画面でもここを押せば決まると分かる文字に。件数は結果の画面と同じく要約と全文の両方（2026-12-19 本人が見本の案1を選んだ）
  const pick = SK.fOnly && !skCount(SK.T);   // 言葉なしで開いて、まだ何も選んでいない（結果の画面には何も出ない）
  ap.disabled = pick || !n && !z;
  ap.textContent = pick ? "答弁者などを選んでください" : !n && !z ? "当てはまるものがありません" : `${skCount(SK.T) ? "この条件で見る" : "すべて見る"}（${[n && `要約${n}件`, z && `全文${z}件`].filter(Boolean).join("・")}）`;
  ap.classList.toggle("long", ap.textContent.length > 22);   // 件数が大きいときは字を少し小さく（幅360pxでも1行に）
  const l = $("#skL");
  l.style.visibility = SK.view === "main" && !skCount(SK.T) ? "hidden" : "";
}
function renderSk() {
  const T = SK.T, body = $("#sk .yg-body"), l = $("#skL");
  if (SK.view === "main") {
    $("#skTitle").textContent = "絞り込み";
    l.textContent = "すべて外す";
    l.onclick = () => { SK.T = skEmpty(); renderSk(); };
    const pick = (f) => `<button type="button" class="sk-row" data-f="${f}">${SK_NAME[f]}<span class="v">${T[f].length ? `${T[f].length}${f === "g" ? "人" : "つ"}選択中` : "指定なし"}</span><span class="gt">›</span></button>
      ${T[f].length ? `<div class="sk-pk">${T[f].map((v) => `<button type="button" data-f="${f}" data-v="${esc(v)}" aria-label="${esc(skLabel(f, v))}を外す">${esc(skLabel(f, v))}</button>`).join("")}</div>` : ""}`;
    const chips = (f) => `<div class="sk-grp">${SK_NAME[f]}</div><div class="sk-chs">${skOptions(T, f).map(([v, n, z]) => {
      const ok = n || z || T[f].includes(v);
      return `<button type="button" class="${T[f].includes(v) ? "on" : ""} ${ok ? "" : "z"}" data-f="${f}" data-v="${esc(v)}" ${ok ? "" : "disabled"}>${esc(skLabel(f, v))}</button>`;
    }).join("")}</div>`;
    body.innerHTML = pick("r") + pick("g") + chips("k") + (SK.all ? chips("y") : "");
    body.querySelectorAll(".sk-row").forEach((b) => b.onclick = () => { SK.view = b.dataset.f; renderSk(); body.scrollTop = 0; });
    body.querySelectorAll(".sk-pk button").forEach((b) => b.onclick = () => { const f = b.dataset.f; T[f] = T[f].filter((x) => x !== b.dataset.v); renderSk(); });
    body.querySelectorAll(".sk-chs button").forEach((b) => b.onclick = () => {
      const f = b.dataset.f, v = f === "y" ? +b.dataset.v : b.dataset.v;
      T[f] = T[f].includes(v) ? T[f].filter((x) => x !== v) : [...T[f], v];
      const y = body.scrollTop; renderSk(); body.scrollTop = y;   // 押しても読んでいた位置のまま
    });
  } else {   // 答弁者・議員の一覧（何人でも。名前を打って狭められる）
    const f = SK.view, opts = skOptions(T, f);
    $("#skTitle").textContent = SK_NAME[f];
    l.textContent = "‹ 戻る";
    l.onclick = () => { SK.view = "main"; renderSk(); };
    body.innerHTML = `<div class="sk-sr"><input type="search" placeholder="${f === "r" ? "役職・局の名前で探す" : "議員の名前で探す"}" autocomplete="off"></div><div class="sk-ls"></div>`;
    const inp = body.querySelector("input"), ls = body.querySelector(".sk-ls");
    const item = ([v, n, z]) => {
      const on = T[f].includes(v);
      return `<button type="button" class="sk-it" data-v="${esc(v)}" aria-pressed="${on}"><span class="bx ${on ? "on" : ""}">${on ? "✓" : ""}</span><span class="nm">${esc(f === "r" ? skRole(v) : skLabel(f, v))}</span><span class="c">${skN(n, z)}</span></button>`;
    };
    const put = () => {
      const w = fold(inp.value.trim());
      if (f === "r") {   // 答弁者は局ごと（2026-12-19 本人が見本で件数順を選んだ）：市長・副市長 → ★わたしの所属の局 → 件数の多い局 → そのほか。局の中は市長→局長級→部長級→課長級
        ls.innerHTML = skGroups(T, opts).map((g) => {
          const its = g.items.filter(([v]) => !w || fold(skRole(v)).includes(w) || fold(g.name).includes(w));
          return its.length ? `<div class="sk-kg">${g.name === MY?.kyoku ? "★ " : ""}${esc(g.name)}<span class="n">${skN(g.n, g.z)}</span></div>` + its.map(item).join("") : "";
        }).join("") || `<p class="muted sk-none">当てはまるものがありません。</p>`;
      } else ls.innerHTML = opts.filter(([v]) => !w || fold(skLabel(f, v)).includes(w)).map(item).join("") || `<p class="muted sk-none">当てはまるものがありません。</p>`;
      ls.querySelectorAll(".sk-it").forEach((b) => b.onclick = () => {
        const v = b.dataset.v; T[f] = T[f].includes(v) ? T[f].filter((x) => x !== v) : [...T[f], v];
        inp.blur(); put(); skFoot();   // 一覧の並びはそのまま。キーボードは閉じて、下の件数が見えるように
      });
    };
    inp.oninput = put; put();
  }
  skFoot();
}

/* ---------- お気に入り（★）：名前を付けたフォルダに分けて保存 ----------
 * 保存先はこの端末のブラウザ（localStorage）だけ。サーバーには送らない。
 * キー：やりとり全体＝"2025-00050"、論点＝"2025-00050/0"、答弁の発言＝"2025-00050~123"
 * 各項目に、一覧に出すための写し（日付・会議名・見出し・答弁の頭など）も持つ。フォルダの画面で全部の年を読み込まなくてよいように。
 */
const FAV_STORE = "gikai-note-fav";
let FAV = loadFav();
function loadFav() {
  try {
    const f = JSON.parse(localStorage.getItem(FAV_STORE) || "null");
    if (f && f.v === 1) { delete f.recent; return { folders: [], items: {}, ...f }; }   // 最近見た答弁は 2026-12-14 にやめた（前の記録は読み捨てる）
  } catch (e) { /* 壊れていたら空から */ }
  return { v: 1, folders: [], items: {} };
}
function saveFav() {
  try { localStorage.setItem(FAV_STORE, JSON.stringify(FAV)); }
  catch (e) { alert("保存できませんでした。ブラウザの保存の空きがないか、プライベートモードの可能性があります。"); }
}
function favParse(key) {
  const m = String(key).match(/^([^/~]+)(?:\/(\d+)|~(\d+))?$/);
  return m ? { tid: m[1], n: m[2], seq: m[3] } : { tid: key };
}
function favHash(key) {
  const { tid, n, seq } = favParse(key);
  return n !== undefined ? `#/t/${tid}/${n}` : seq !== undefined ? `#/t/${tid}?s=${seq}` : `#/t/${tid}`;
}
// 一覧に出すための写し
function favSnap(key) {
  const { tid, n, seq } = favParse(key);
  const t = IDX.thread.get(tid);
  if (!t) return null;
  const m = IDX.meeting.get(t.meeting);
  const s = { y: m.year, mo: m.month, d: m.day, label: m.label, asker: t.asker || "" };
  const cut = (x) => String(x || "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (n !== undefined) {
    const tp = t.topics[+n];
    Object.assign(s, { kind: "論点", title: tp.title, who: tp.answerer, stance: tp.stance || "", text: cut(tp.answer) });
  } else if (seq !== undefined) {
    const i = t.items.find((x) => String(x[0]) === seq);
    if (!i) return null;   // 速報で答弁が別のやりとりへ移ったときなど
    Object.assign(s, { kind: "答弁", title: `${i[3]}の答弁`, who: i[2] ? `${i[3]}（${i[2]}）` : i[3], text: cut(i[5]) });
  } else {
    Object.assign(s, { kind: "やりとり全体", title: t.topics.length ? t.topics.map((x) => x.title).join("・") : t.setsumei ? t.setsumei.title : cut(firstText(t)).slice(0, 40) + "…",
      who: answerers(t).slice(0, 3).join("、") + (answerers(t).length > 3 ? " ほか" : ""), text: cut(firstText(t)) });
  }
  return s;
}
// 正式に差し替わった速報の保存を付け替える（2026-12-21 本人と決めた。見本 site/mihon/sashikae.html）
//   やりとり全体・答弁1つ → 正式の同じ所へ（フォルダ・メモはそのまま。一覧の写しは正式のもので作り直す）
//   論点（要約を作り直すので同じ論点がない）と、行き先の分からない答弁 → 消さずに gone（正式のやりとり）を付け、保存の画面で「保存し直して」と出す
function favSokuho(idx) {
  if (!SOKU.t.size) return;
  const keep = IDX; IDX = idx;   // favSnap は IDX を見る
  let changed = false;
  try {
    for (const [k, it] of Object.entries(FAV.items)) {
      const { tid, n, seq } = favParse(k);
      if (!SOKU.t.has(tid) || it.gone) continue;
      const to = n !== undefined ? null : seq !== undefined ? SOKU.s.get(k) : SOKU.t.get(tid);
      const snap = to && IDX.thread.has(favParse(to).tid) ? favSnap(to) : null;
      if (!snap) { it.gone = SOKU.t.get(tid); changed = true; continue; }
      delete FAV.items[k];
      const old = FAV.items[to];
      FAV.items[to] = old
        ? { ...old, f: [...new Set([...old.f, ...it.f])], memo: [old.memo, it.memo].filter(Boolean).join("\n") }
        : { ...it, s: snap };
      changed = true;
    }
  } finally { IDX = keep; }
  if (changed) saveFav();
}
async function favCopyMemo(key) {
  const it = FAV.items[key];
  if (!it || !it.memo) return;
  try { await navigator.clipboard.writeText(it.memo); toast("メモを写しました"); }
  catch (e) { prompt("このメモをコピーしてください", it.memo); }
}
const snapDate = (s) => `${wareki(s.y)}${s.mo}月${s.d}日`;
const snapOrder = (a, b) => (a.s.y - b.s.y) || (a.s.mo - b.s.mo) || (a.s.d - b.s.d) || (a.at - b.at);
function favFolderName(id) { const f = FAV.folders.find((x) => x.id === id); return f ? f.name : ""; }

// ★のボタン（wide＝やりとり全体の、文字つきのボタン）
function favBtn(key, wide) {
  const on = !!FAV.items[key];
  return `<button type="button" class="favbtn${wide ? " wide" : ""}${on ? " on" : ""}" data-fk="${esc(key)}" ${wide ? `data-wide="${wide === "one" ? "one" : "1"}"` : ""}
    onclick="favTap('${esc(key)}')" aria-label="保存">${favBtnText(on, wide)}</button>`;
}
function favBtnText(on, wide) { return wide === "one" ? (on ? "★ 保存済み" : "☆ 保存") : wide ? (on ? "★ やりとり全体を保存済み" : "☆ やりとり全体を保存") : on ? "★" : "☆"; }
function favMemoHTML(key) {
  const it = FAV.items[key];
  return `<div class="favmemo" data-fm="${esc(key)}"${it && it.memo ? "" : " hidden"}>${esc(it ? it.memo : "")}</div>`;
}
// 画面を作り直さずに、★とメモの表示だけ今の状態にそろえる
function refreshFav() {
  view.querySelectorAll(".favbtn").forEach((b) => {
    const on = !!FAV.items[b.dataset.fk];
    b.classList.toggle("on", on);
    b.textContent = favBtnText(on, b.dataset.wide);
  });
  view.querySelectorAll(".favmemo[data-fm]").forEach((d) => {
    const it = FAV.items[d.dataset.fm];
    d.textContent = it ? it.memo : "";
    d.hidden = !(it && it.memo);
  });
}

/* 保存の欄（下からせり上がる） */
let FS_KEY = null, FS_NEW = false;
function favTap(key) {
  if (!FAV.items[key]) {
    const s = favSnap(key);
    if (!s) return;
    FAV.items[key] = { s, memo: "", f: [], at: Date.now() };
    saveFav(); refreshFav();
    openFav(key, true);
  } else openFav(key, false);
}
function ensureFs() {
  if ($("#fs")) return $("#fs");
  const box = document.createElement("div");
  box.id = "fs"; box.className = "sheet"; box.hidden = true;
  box.innerHTML = `<div class="yg-back"></div><section class="yg-sheet" role="dialog" aria-modal="true" aria-labelledby="fsTitle">
    <button class="yg-close" type="button" aria-label="閉じる">×</button><div class="yg-body"></div></section>`;
  document.body.append(box);
  box.querySelector(".yg-back").onclick = closeFav;
  box.querySelector(".yg-close").onclick = closeFav;
  sheetSwipe(box, closeFav);
  return box;
}
function openFav(key, isNew) {
  FS_KEY = key; FS_NEW = !!isNew;
  const box = ensureFs();
  renderFs();
  box.hidden = false;
  box.querySelector(".yg-body").scrollTop = 0;
  requestAnimationFrame(() => box.classList.add("open"));
}
function renderFs() {
  const it = FAV.items[FS_KEY];
  if (!it) return closeFav();
  const body = $("#fs .yg-body");
  body.innerHTML = `<h2 id="fsTitle">${FS_NEW ? "保存しました" : "保存した答弁"}</h2>
    <div class="fs-what"><div class="meta">${esc(snapDate(it.s))}・${esc(it.s.label)}${it.s.asker ? "・" + esc(it.s.asker) + " 議員" : ""}</div>
      <b>${esc(it.s.title)}</b><div class="meta">${esc(kindLabel(it.s.kind))}</div></div>
    <h3>フォルダ（いくつでも選べます）</h3>
    <div class="chips">${FAV.folders.map((f) => `<button type="button" class="chip ${it.f.includes(f.id) ? "on" : ""}" onclick="favToggleFolder('${f.id}')">${it.f.includes(f.id) ? "✓ " : ""}${esc(f.name)}</button>`).join("")}
      <button type="button" class="chip add" onclick="favNewFolder(FS_KEY)">＋ 新しいフォルダ</button></div>
    ${FAV.folders.length ? "" : `<p class="muted">「＋ 新しいフォルダ」で作れます。</p>`}
    <h3>一言メモ</h3>
    <textarea id="fsMemo" rows="2" placeholder="例：前回より一歩踏み込んだ言い方">${esc(it.memo)}</textarea>
    <div class="fs-btns"><button type="button" class="fs-ok" onclick="closeFav()">閉じる</button>
      <button type="button" onclick="copyLink(favHash(FS_KEY))">リンクをコピー</button>
      <button type="button" class="fs-del" onclick="favDelete()">保存をやめる</button></div>`;
  $("#fsMemo").oninput = (e) => { it.memo = e.target.value; saveFav(); refreshFav(); };
}
function closeFav() {
  const box = $("#fs");
  if (!box || box.hidden) return;
  box.classList.remove("open");
  setTimeout(() => { box.hidden = true; }, 200);
  refreshFav();
  if (params().path[0] === "fav") route();   // フォルダの画面にいたら、入れ替えを反映する
}
function favToggleFolder(fid) {
  const it = FAV.items[FS_KEY];
  it.f = it.f.includes(fid) ? it.f.filter((x) => x !== fid) : [...it.f, fid];
  saveFav(); renderFs();
}
// 新しいフォルダ。key があれば、その答弁を入れる
function favNewFolder(key) {
  const name = (prompt("新しいフォルダの名前（例：アストラム延伸）") || "").trim();
  if (!name) return;
  let f = FAV.folders.find((x) => x.name === name);
  if (!f) { f = { id: "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name }; FAV.folders.push(f); }
  if (key && FAV.items[key] && !FAV.items[key].f.includes(f.id)) FAV.items[key].f.push(f.id);
  saveFav();
  if (key) renderFs(); else route();
}
function favDelete() {
  if (!confirm("この答弁の保存をやめますか？（メモも消えます）")) return;
  delete FAV.items[FS_KEY];
  saveFav(); closeFav();
}
function favRenameFolder(fid) {
  const f = FAV.folders.find((x) => x.id === fid);
  const name = (prompt("フォルダの新しい名前", f.name) || "").trim();
  if (!name || name === f.name) return;
  if (FAV.folders.some((x) => x.name === name)) { alert("同じ名前のフォルダがあります。"); return; }
  f.name = name; saveFav(); route();
}
function favRemoveFolder(fid) {
  const f = FAV.folders.find((x) => x.id === fid);
  if (!confirm(`フォルダ「${f.name}」を消しますか？\n中の答弁は消えません（ほかのフォルダに入っていなければ「フォルダなし」に移ります）。`)) return;
  FAV.folders = FAV.folders.filter((x) => x.id !== fid);
  for (const it of Object.values(FAV.items)) it.f = it.f.filter((x) => x !== fid);
  saveFav(); location.hash = "#/fav";
}

// アプリを人に教える（2026-12-15 本人と決めた。見本 site/mihon/line-okuru2.html の案2）：
// スマホの共有の画面（LINE・LINE WORKS・メールなど）を出す。送るのはアプリの入口のアドレスと短い紹介文だけ（合言葉は送らない）。
// 共有の画面が出ない所（パソコンのブラウザの一部など）は、アドレスをコピーする
const APP_URL = "https://tsumiki-box.github.io/shigikai/";
async function shareApp() {
  const text = "広島市議会の会議録・答弁を調べるアプリです（見るには合言葉が要ります）";
  if (navigator.share) {
    try { await navigator.share({ title: "広島市議会 答弁ノート", text, url: APP_URL }); return; }
    catch (e) { if (e && e.name === "AbortError") return; /* 下へ */ }
  }
  copyLink("", APP_URL);
}

// リンクをコピー（受け取った人も、開くには合言葉が要る）
async function copyLink(hash, full) {
  const url = full || location.href.split("#")[0] + hash;
  try { await navigator.clipboard.writeText(url); toast("リンクをコピーしました"); return; } catch (e) { /* 下へ */ }
  const ta = document.createElement("textarea");
  ta.value = url; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { /* 下へ */ }
  ta.remove();
  if (ok) toast("リンクをコピーしました"); else prompt("このリンクをコピーしてください", url);
}
function toast(msg) {
  let t = $("#toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.append(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 1800);
}

// 保存の画面のアイコン（フォルダ・フォルダなし＝箱・すべて＝しおり）
function favIcon(k) {
  const d = { folder: "M2.5 6.5A2 2 0 0 1 4.5 4.5h4.4c.5 0 1 .2 1.4.6l1.6 1.6h7.6a2 2 0 0 1 2 2v9.8a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2z",
    tray: "M4 5h16l1.5 8.5V18a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-4.5zm1.7 2-1.1 6H9a3 3 0 0 0 6 0h4.4l-1.1-6z",
    stack: "M6 2h12a1.5 1.5 0 0 1 1.5 1.5V22l-7.5-4.5L4.5 22V3.5A1.5 1.5 0 0 1 6 2z" }[k];
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
}

// 保存した答弁の画面（#/fav）と、フォルダの画面（#/fav/フォルダ、all＝すべて、none＝フォルダなし）
function favPage(fid, q) {
  setTab("fav");
  const all = Object.entries(FAV.items).map(([k, it]) => ({ k, ...it }));
  if (!fid) {
    const none = all.filter((it) => !it.f.length).length;
    // 2026-12-14 本人が見本 site/mihon/hozon.html の案B（アイコンつきの一覧）を選んだ
    const last = (list) => list.length ? list.reduce((a, b) => (b.at > a.at ? b : a)) : null;
    const lastTxt = (it) => it ? `<span class="last">R${it.s.y - 2018}.${it.s.mo}.${it.s.d} ${esc(it.s.title)}</span>` : `<span class="last">まだありません</span>`;
    const li = (href, cls, icon, name, list) => `<a class="fli ${cls}" href="${href}"><span class="fi">${favIcon(icon)}</span>
      <span class="tx"><span class="nm">${esc(name)}</span>${lastTxt(last(list))}</span><span class="pill">${list.length}</span><span class="chev">›</span></a>`;
    view.innerHTML = `<h1>保存した答弁</h1>
      <a class="fav-info" href="#/guide?s=6">ⓘ 保存はこのスマホの中だけにあります<b>くわしく ›</b></a>
      <div class="fgrp"><a class="fli fc-all" href="#/fav/all"><span class="fi">${favIcon("stack")}</span><span class="tx"><span class="nm">すべて</span></span><span class="pill">${all.length}</span><span class="chev">›</span></a></div>
      <h2>フォルダ</h2>
      <div class="fgrp">
      ${FAV.folders.map((f, i) => li(`#/fav/${f.id}`, "fc" + (i % 4 + 1), "folder", f.name, all.filter((it) => it.f.includes(f.id)))).join("")}
      ${none ? li("#/fav/none", "fc0", "tray", "フォルダなし", all.filter((it) => !it.f.length)) : ""}
      <button type="button" class="fli fadd" onclick="favNewFolder()"><span class="fi">＋</span><span class="tx">新しいフォルダを作る</span></button>
      </div>
      ${FAV.folders.length ? "" : `<p class="muted">答弁の ☆ を押したときにもフォルダを作れます。</p>`}
      <h2>書き出し・読み込み</h2>
      <p class="muted">機種変更のときなどに使います。「書き出し」で保存した答弁・フォルダ・メモを1つのファイルにし、新しいスマホで「読み込み」をします。読み込むと、今ある保存に足されます（消えません）。</p>
      <div class="fs-btns"><button type="button" onclick="favExport()">書き出し</button><button type="button" onclick="favImport()">読み込み</button></div>`;
    return;
  }
  const folder = FAV.folders.find((f) => f.id === fid);
  if (fid !== "all" && fid !== "none" && !folder) { location.hash = "#/fav"; return; }
  const name = folder ? folder.name : fid === "all" ? "すべて" : "フォルダなし";
  const newFirst = q.get("ord") === "new";
  const list = all.filter((it) => fid === "all" || (fid === "none" ? !it.f.length : it.f.includes(fid))).sort(snapOrder);
  if (newFirst) list.reverse();
  // 正式に差し替わって、行き先のない速報の保存（論点など。2026-12-21 見本 site/mihon/sashikae.html）
  const gone = (it) => `<div class="card favcard topic gone">
    <div class="favlink">
      <div class="meta">${esc(snapDate(it.s))}・${esc(it.s.label)}${it.s.asker ? "・" + esc(it.s.asker) + " 議員" : ""}</div>
      <div class="row"><span class="ttl">${esc(it.s.title)}</span></div></div>
    <div class="gone-note"><b>正式な会議録が出ました。</b>速報の${it.s.kind === "論点" ? "要約" : "文"}はなくなりました。お手数ですが、正式なやりとりを開いて保存し直してください。</div>
    ${it.memo ? `<div class="favmemo">${esc(it.memo)}</div>` : ""}
    <div class="gone-btns"><a href="#/t/${esc(it.gone)}">正式なやりとりを開く ›</a>${it.memo ? `<button type="button" onclick="favCopyMemo('${esc(it.k)}')">メモを写す</button>` : ""}</div>
    <div class="fc-ft"><span class="meta">${it.f.map(favFolderName).filter(Boolean).map(esc).join("・") || "フォルダなし"}</span>
      <button type="button" class="favbtn on" onclick="openFav('${esc(it.k)}')">★ 編集</button></div></div>`;
  const card = (it) => it.gone ? gone(it) : `<div class="card favcard${it.s.kind === "論点" ? " topic" : ""}">
    <a class="favlink" href="${favHash(it.k)}">
      <div class="meta">${esc(snapDate(it.s))}・${esc(it.s.label)}${it.s.asker ? "・" + esc(it.s.asker) + " 議員" : ""}</div>
      <div class="row"><span class="ttl">${esc(it.s.title)}</span>${it.s.stance ? stanceBadges(it.s.stance) : ""}</div>
      <div class="meta">${it.s.kind === "答弁" ? "" : esc(kindLabel(it.s.kind)) + "・"}${it.s.who ? "答弁：" + esc(it.s.who) : "市の答弁なし"}</div>
      <div class="fc-text">${esc(it.s.text)}…</div></a>
    ${it.memo ? `<div class="favmemo">${esc(it.memo)}</div>` : ""}
    <div class="fc-ft"><span class="meta">${it.f.map(favFolderName).filter(Boolean).map(esc).join("・") || "フォルダなし"}</span>
      <button type="button" class="favbtn on" onclick="openFav('${esc(it.k)}')">★ 編集</button></div></div>`;
  const o = (v) => `#/fav/${fid}${v ? "?ord=new" : ""}`;
  view.innerHTML = `<a class="back" href="#/fav">‹ 保存した答弁</a>
    <h1>${esc(name)}</h1>
    ${folder ? `<div class="chips"><button type="button" class="chip" onclick="favRenameFolder('${fid}')">名前を変える</button>
      <button type="button" class="chip" onclick="favRemoveFolder('${fid}')">フォルダを消す</button></div>` : ""}
    <div class="chips"><a class="chip ${newFirst ? "" : "on"}" href="${o(false)}">古い順</a><a class="chip ${newFirst ? "on" : ""}" href="${o(true)}">新しい順</a></div>
    
    ${list.length ? list.map(card).join("") : `<p class="muted">まだありません。答弁の ☆ を押して、このフォルダを選ぶと入ります。</p>`}`;
}

// 書き出し（ファイルに保存）・読み込み（今ある保存に足す）
function favExport() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const out = { app: "gikai-note-fav", v: 1, exported: d.toISOString(), folders: FAV.folders, items: FAV.items };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.download = `toben-note-hozon-${ymd}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function favImport() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = ".json,application/json";
  inp.onchange = async () => {
    const file = inp.files[0];
    if (!file) return;
    let d;
    try { d = JSON.parse(await file.text()); } catch (e) { d = null; }
    if (!d || d.app !== "gikai-note-fav" || !d.items) { alert("このアプリで書き出したファイルではないようです。"); return; }
    const idMap = new Map();
    for (const f of d.folders || []) {
      let mine = FAV.folders.find((x) => x.name === f.name);
      if (!mine) { mine = { id: f.id, name: f.name }; if (FAV.folders.some((x) => x.id === f.id)) mine.id = "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); FAV.folders.push(mine); }
      idMap.set(f.id, mine.id);
    }
    let added = 0;
    for (const [k, it] of Object.entries(d.items)) {
      if (!it || !it.s) continue;
      const fs = (it.f || []).map((x) => idMap.get(x)).filter(Boolean);
      const cur = FAV.items[k];
      if (!cur) { FAV.items[k] = { s: it.s, memo: it.memo || "", f: fs, at: it.at || Date.now() }; added++; }
      else {
        cur.f = [...new Set([...cur.f, ...fs])];
        if (it.memo && !cur.memo.includes(it.memo)) cur.memo = cur.memo ? `${cur.memo} ／ ${it.memo}` : it.memo;
      }
    }
    saveFav(); route();
    alert(`読み込みました（新しく足した答弁 ${added}件）。`);
  };
  inp.click();
}

boot();
