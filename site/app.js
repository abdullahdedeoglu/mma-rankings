"use strict";

const TR_MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz",
  "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const METHOD = { KO_TKO: "KO/TKO", SUB: "SUB", DEC_UNAN: "UD", DEC_SPLIT: "SD", DEC_MAJ: "MD", DEC_TECH: "TD",
  DEC_UNSPEC: "DEC", DRAW: "Berabere", OTHER: "Diğer", NC: "NC", DQ: "DQ", MISSING: "?", NA: "?" };
const RESULT = { W: "G", L: "M", D: "B", NC: "NC" };
const TIE_BAND = 0.05; // "başa baş": neighbours whose win probability is within 50 % ± 5 points
const $ = (id) => document.getElementById(id);
const cache = new Map();
let meta = null;
let index = null; // [[id, name, nat, last listed month]]
const state = { month: null, scope: "global", div: "HW" };
let fighterView = null; // fighter id while a profile is open
let goatView = false;
let recordsView = false;
let primeView = false;
let primeRequest = 0;
let listRequest = 0; // changes with every navigation, so that late data cannot overwrite a newer page
let recordsScroll = 0; // the same for the records page
let goatScroll = 0; // where the reader was when they opened a fighter from the calculator
let methodNext = false; // scroll to the method section once the list is drawn
let lastFocus = null;

async function getJSON(url) {
  if (!cache.has(url)) cache.set(url, fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r.json();
  }).catch((err) => { cache.delete(url); throw err; })); // a failed download may be tried again
  return cache.get(url);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const monthName = (ym) => `${TR_MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const monthShort = (ym) => `${TR_MONTHS[+ym.slice(5, 7) - 1].slice(0, 3)} ${ym.slice(0, 4)}`;
const fmtDate = (iso) => `${+iso.slice(8, 10)} ${TR_MONTHS[+iso.slice(5, 7) - 1].slice(0, 3)} ${iso.slice(0, 4)}`;
const pad = (n) => String(n).padStart(2, "0");
const signed = (x) => (x > 0 ? `+${x}` : x < 0 ? `−${-x}` : "0");
const flag = (code, cls = "flag") => code
  ? `<img class="${cls}" src="flags/${esc(code)}.svg" alt="" width="28" height="20" loading="lazy" decoding="async">`
  : `<span class="${cls} none" aria-hidden="true"></span>`;
const listHash = () => `#${state.month}/${state.scope}/${state.div}`;

// Win probability of the rating model (TrueSkill): skill gap over both uncertainties and performance noise
function normalCdf(z) { // Abramowitz & Stegun 7.1.26, error < 1.5e-7
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const tail = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x) / 2;
  return z >= 0 ? 1 - tail : tail;
}
function winProb(muA, rdA, muB, rdB) {
  const beta = meta.points_per_beta;
  return normalCdf((muA - muB) / Math.sqrt(2 * beta * beta + rdA * rdA + rdB * rdB));
}

/* ---------- routing ---------- */

function readHash() {
  const h = location.hash.replace(/^#/, "");
  const m = h.match(/^f\/(\d+)$/);
  const g = h.match(/^goat(?:\/(\d+(?:-\d+){4})?.*)?$/); // a damaged link still opens the calculator
  goatView = !!g;
  recordsView = h === "rekorlar";
  const v = h.match(/^prime(?:\/(\d+)-(\d+).*|\/.*)?$/);
  primeView = !!v;
  if (v && v[1]) primePair = [+v[1], +v[2]];
  fighterView = m ? +m[1] : null;
  if (g && g[1]) goatWeights = g[1].split("-").map((x) => Math.min(GOAT_MAX, +x));
  if (m || g || recordsView || primeView) return;
  const [month, scope, div] = h.split("/");
  if (month && meta.months.includes(month)) state.month = month;
  if (scope && (scope === "global" || meta.orgs[scope])) state.scope = scope;
  if (div && meta.divisions[div]) state.div = div;
}

function route() {
  const top = (y) => window.scrollTo({ top: y, behavior: "instant" });
  listRequest++; // whatever is still loading belongs to the page being left
  readHash();
  $("load-error")?.remove();
  closeSheet();
  $("search-results").hidden = true;
  const fromElsewhere = $("list-view").hidden, fromGoat = !$("goat-view").hidden;
  const recordsY = $("records-view").hidden ? null : window.scrollY;
  if (fromGoat && !goatView) goatScroll = window.scrollY;
  if (recordsY !== null && !recordsView) recordsScroll = recordsY;
  const fromPrime = !$("prime-view").hidden;
  if (fromPrime && !primeView) primeScroll = window.scrollY;
  $("list-view").hidden = !!fighterView || goatView || recordsView || primeView;
  $("profile-view").hidden = !fighterView;
  $("goat-view").hidden = !goatView;
  $("records-view").hidden = !recordsView;
  $("prime-view").hidden = !primeView;
  $("yontem").hidden = goatView || recordsView || primeView; // these pages have their own explanation
  let view;
  if (goatView) {
    if (!fromGoat) top(0);
    view = renderGoat().then(() => { if (!fromGoat && goatView) top(goatScroll); });
  } else if (recordsView) {
    if (recordsY === null) top(0);
    view = renderRecords().then(() => { if (recordsY === null && recordsView) top(recordsScroll); });
  } else if (primeView) {
    if (!fromPrime) top(0);
    view = renderPrime().then(() => { if (!fromPrime && primeView) top(primeScroll); });
  } else if (fighterView) {
    view = renderProfile(fighterView);
  } else {
    if (fromElsewhere) top(0);
    view = renderList().then(() => {
      if (methodNext && !$("list-view").hidden) $("yontem").scrollIntoView({ behavior: "instant" });
      methodNext = false;
    });
  }
  const request = listRequest;
  view.catch((err) => { if (request === listRequest) showError(err); }); // not on a page opened meanwhile
}

function go(hash) {
  if (location.hash === hash) route(); else location.hash = hash;
}

/* ---------- list ---------- */

function listsOf(data, scope) {
  return scope === "global" ? data.global : (data.orgs[scope] || {});
}

function renderControls() {
  const sel = $("month");
  if (!sel.options.length) {
    sel.replaceChildren(...[...meta.months].reverse().map((m) => new Option(monthName(m), m)));
  }
  sel.value = state.month;
  const i = meta.months.indexOf(state.month);
  $("prev").disabled = i <= 0;
  $("next").disabled = i >= meta.months.length - 1;
  const scopes = [["global", "Global"]];
  for (const [k, o] of Object.entries(meta.orgs)) {
    if (o.first && o.first <= state.month && o.last >= state.month) scopes.push([k, o.name]);
  }
  if (!scopes.some(([k]) => k === state.scope)) state.scope = "global";
  $("scope").replaceChildren(...scopes.map(([v, l]) => new Option(l, v, false, v === state.scope)));
}

function renderTabs(lists) {
  $("divisions").replaceChildren(...Object.entries(meta.divisions).map(([code, name]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("aria-pressed", String(code === state.div));
    b.disabled = !(lists[code] && lists[code].length);
    b.addEventListener("click", () => { state.div = code; go(listHash()); });
    return b;
  }));
  const nav = $("divisions"), on = nav.querySelector('[aria-pressed="true"]');
  if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
}

function axisFor(rows) {
  let lo = Infinity, hi = -Infinity;
  for (const r of rows) {
    lo = Math.min(lo, r.mu - 2 * r.rd, r.score);
    hi = Math.max(hi, r.mu + 2 * r.rd);
  }
  const span = hi - lo;
  const step = span > 900 ? 300 : span > 450 ? 200 : 100;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let t = lo; t <= hi; t += step) ticks.push(t);
  return { lo, hi, ticks, x: (v) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100)) };
}

function barHTML(r, ax) {
  const a = ax.x(r.mu - 2 * r.rd), b = ax.x(r.mu + 2 * r.rd);
  return `<span class="track" title="μ ${r.mu} ± ${r.rd} · aralık ${r.mu - 2 * r.rd}–${r.mu + 2 * r.rd} · sıralama puanı ${r.score}">` +
    `<i class="iv" style="left:${a}%;width:${b - a}%"></i>` +
    `<i class="mu" style="left:${ax.x(r.mu)}%"></i></span>`;
}

function tieGroups(rows) {
  // index -> "s" | "m" | "e" for runs of neighbours that are a toss-up
  const pair = rows.slice(0, -1).map((r, i) => Math.abs(winProb(r.mu, r.rd, rows[i + 1].mu, rows[i + 1].rd) - 0.5) < TIE_BAND);
  const out = {};
  pair.forEach((p, i) => {
    if (!p) return;
    if (!out[i]) out[i] = "s";
    out[i + 1] = "e";
    if (out[i] === "e") out[i] = "m";
  });
  return out;
}

function deltaHTML(r, prevRanks) {
  if (!prevRanks) return `<em class="d">–</em>`;
  const p = prevRanks.get(r.id);
  if (p === undefined) return `<em class="d new">yeni</em>`;
  const d = p - r.rank;
  if (d > 0) return `<em class="d up" title="Önceki ay ${p}.">▲${d}</em>`;
  if (d < 0) return `<em class="d down" title="Önceki ay ${p}.">▼${-d}</em>`;
  return `<em class="d">–</em>`;
}

// "37-11-0 (1 NC/DQ)" -> "37-11"; draws only when there are any; the full record stays in the tooltip
function shortRecord(rec) {
  const m = rec.match(/^(\d+)-(\d+)-(\d+)/);
  return m ? `${m[1]}-${m[2]}${+m[3] ? `-${m[3]}` : ""}` : esc(rec);
}

let currentRows = [];

async function renderList() {
  renderControls();
  history.replaceState(null, "", listHash());
  const i = meta.months.indexOf(state.month);
  const prevMonth = i > 0 ? meta.months[i - 1] : null;
  const request = ++listRequest;
  const [data, prev] = await Promise.all([
    getJSON(`data/months/${state.month}.json`),
    prevMonth ? getJSON(`data/months/${prevMonth}.json`).catch(() => null) : null,
  ]);
  if (request !== listRequest) return; // a newer list was asked for meanwhile
  const lists = listsOf(data, state.scope);
  if (!(lists[state.div] && lists[state.div].length)) {
    const first = Object.keys(meta.divisions).find((d) => lists[d] && lists[d].length);
    if (first) state.div = first;
    history.replaceState(null, "", listHash());
  }
  renderTabs(lists);
  const rows = lists[state.div] || [];
  currentRows = rows;
  const prevList = prev && listsOf(prev, state.scope)[state.div];
  const prevRanks = prevList ? new Map(prevList.map((r) => [r.id, r.rank])) : null;

  const scopeName = state.scope === "global" ? "" : `${meta.orgs[state.scope].name} · `;
  $("list-title").innerHTML = `${esc(scopeName)}${esc(meta.divisions[state.div])} <span class="dim">· ${monthName(state.month)}</span>`;
  document.title = `${meta.divisions[state.div]} · ${monthName(state.month)} · MMA Rankings`;
  $("list-note").textContent = state.month === meta.months[meta.months.length - 1]
    ? `Son güncelleme: ${fmtDate(meta.data_through)}` : `${monthName(state.month)} sonu itibarıyla`;

  const isP4P = state.div === "P4P";
  $("h-score").textContent = isP4P ? "Endeks" : "Puan";
  $("h-murd").textContent = isP4P ? "Puan" : "μ ± RD";
  const ax = axisFor(rows);
  $("axis").innerHTML = ax.ticks.map((t) => `<span style="left:${ax.x(t)}%">${t}</span>`).join("");
  const ties = isP4P ? {} : tieGroups(rows);

  $("rows").replaceChildren(...rows.map((r, k) => {
    const li = document.createElement("li");
    li.className = "row" + (k === 0 ? " top" : "") + (ties[k] ? ` tie tie-${ties[k]}` : "");
    li.style.setProperty("--i", k);
    const future = r.div_src === "future" ? ' <span class="mark" title="Sıklet, dövüşçünün sonraki bir maçından çıkarıldı">≈</span>' : "";
    const idle = r.penalty > 0
      ? `<span class="tag idle" title="12 aydan uzun süredir maç yok: sıralama puanından ${r.penalty} düşüldü">inaktif −${r.penalty}</span>` : "";
    const div = isP4P ? `<span class="tag">${esc(meta.divisions[r.div])}</span>` : "";
    const orgs = state.scope === "global" && r.orgs.length && k > 0 ? `<span class="tag">${r.orgs.map((o) => esc(meta.orgs[o].name)).join(" · ")}</span>` : "";
    const main = isP4P ? `%${(r.p4p * 100).toFixed(1).replace(".", ",")}` : r.score;
    const second = isP4P ? r.score : `${r.mu} ± ${r.rd}`;
    const tieLabel = ties[k] === "s" ? `<span class="tie-label">başa baş</span>` : "";
    li.innerHTML = `<a class="row-in" href="#f/${r.id}" data-id="${r.id}">
      <span class="c-rank"><b>${pad(r.rank)}</b>${deltaHTML(r, prevRanks)}</span>
      <span class="c-name">${flag(r.nat)}<span class="nm" lang="en">${esc(r.name)}${future}</span>${div}${idle}${orgs}</span>
      <span class="c-bar">${barHTML(r, ax)}</span><span class="c-tie">${tieLabel}</span>
      <span class="c-score">${main}</span>
      <span class="c-meta"><span class="c-murd${isP4P ? "" : " wide"}">${second}</span><span class="c-rec" title="${esc(r.record)}">${shortRecord(r.record)}</span><span class="c-last">${monthShort(r.last)}</span>${ties[k] === "m" || ties[k] === "e" ? `<span class="c-near">üsttekiyle başa baş</span>` : ""}</span>
    </a>`;
    return li;
  }));
  $("empty").hidden = rows.length > 0;
  $("legend").hidden = rows.length === 0;
  renderStake();
}

/* ---------- "Masada kaç puan var?" card ---------- */

// Points the winner gains and the loser drops: the model's one-bout update (soft_win in research/models.py).
// s = probability that the official winner really was the better one (1 for a clear win).
function boutPoints(win, lose, s) {
  const beta = meta.points_per_beta, vw = win.rd ** 2, vl = lose.rd ** 2;
  const c = Math.sqrt(2 * beta * beta + vw + vl);
  const margin = beta * Math.SQRT2 * meta.params.model.p_draw / 2 * Math.sqrt(2 * Math.PI); // draw margin, p_draw is tiny
  const a = (win.mu - lose.mu - margin) / c, b = (lose.mu - win.mu - margin) / c;
  const pdf = (z) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  const g = (s * pdf(a) - (1 - s) * pdf(b)) / (s * normalCdf(a) + (1 - s) * normalCdf(b)) / c;
  return { gain: Math.round(vw * g), loss: Math.round(vl * g) };
}

let stakeRows = null; // the list the card's fighters come from

function renderStake() {
  const card = $("stake"), rows = currentRows;
  card.hidden = rows.length < 2;
  if (card.hidden || stakeRows === rows) return;
  stakeRows = rows;
  const pick = [0, Math.min(4, rows.length - 1)];
  ["stake-a", "stake-b"].forEach((id, k) => {
    $(id).replaceChildren(...rows.map((r, i) => new Option(`${r.rank}. ${r.name}`, i, false, i === pick[k])));
    $(id).dataset.last = pick[k];
  });
  $("stake-p4p").hidden = state.div !== "P4P";
  updateStake(false);
}

function updateStake(announce) {
  const a = currentRows[$("stake-a").value], b = currentRows[$("stake-b").value];
  const split = document.querySelector('input[name="stake-how"]:checked').value === "split";
  const s = split ? meta.params.model.s_split : meta.params.model.s_unanimous;
  const aWins = boutPoints(a, b, s), bWins = boutPoints(b, a, s);
  const chance = Math.min(99, Math.max(1, Math.round(winProb(a.mu, a.rd, b.mu, b.rd) * 100)));
  const sides = [
    { name: a.name, chance, gain: aWins.gain, loss: bWins.loss },
    { name: b.name, chance: 100 - chance, gain: bWins.gain, loss: aWins.loss },
  ];
  $("stake-out").innerHTML = sides.map((x) => `<div>
      <h4 lang="en">${esc(x.name)}</h4>
      <dl><div><dt>Kazanma şansı</dt><dd>%${x.chance}</dd></div>
      <div><dt>Kazanırsa</dt><dd class="gain">${signed(x.gain)}</dd></div>
      <div><dt>Kaybederse</dt><dd>${signed(-x.loss)}</dd></div></dl></div>`).join("");
  const [fav, dog] = chance >= 50 ? sides : [sides[1], sides[0]];
  // how hard a rating moves in this bout is proportional to rd², so the less certain one swings more
  const [sure, unsure] = a.rd <= b.rd ? [a, b] : [b, a];
  const uneven = unsure.rd ** 2 > 1.25 * sure.rd ** 2;
  const why = split ? "Hakemler bölünürse iki tarafın puanı da daha az oynar."
    : fav.chance <= 60 ? "Yakın maç, iki taraf da kazanabilir." +
      (uneven ? ` ${unsure.name} konusunda daha az eminiz; o yüzden onun puanı daha sert oynar.` : "")
    : dog.gain > fav.gain ? `${dog.name} kazanırsa sürpriz olur. O yüzden onun için masada daha çok puan var.`
    : `${fav.name} konusunda daha az eminiz. O yüzden onun puanı daha sert oynar.`;
  $("stake-why").textContent = why;
  if (announce) {
    $("stake-live").textContent = sides.map((x) =>
      `${x.name}: kazanma şansı yüzde ${x.chance}, kazanırsa artı ${x.gain}, kaybederse eksi ${x.loss}.`).join(" ") + ` ${why}`;
  }
}

function setupStake() {
  const sel = [$("stake-a"), $("stake-b")];
  sel.forEach((el, k) => el.addEventListener("change", () => {
    const other = sel[1 - k];
    if (other.value === el.value) { other.value = el.dataset.last; other.dataset.last = other.value; } // same fighter twice: swap
    el.dataset.last = el.value;
    updateStake(true);
  }));
  document.querySelectorAll('input[name="stake-how"]').forEach((el) => el.addEventListener("change", () => updateStake(true)));
}

/* ---------- GOAT calculator ---------- */

const GOAT = [ // same order as "criteria" in goat.json
  ["Zirve", "En iyi zamanında rakiplerinden ne kadar öndeydi?"],
  ["Taht", "Listemizde kaç ay 1 numaraydı?"],
  ["Büyük galibiyetler", "İlk 15'ten kimleri yendi?"],
  ["Uzun ömür", "Listemizde kaç ay ilk 10'daydı?"],
  ["Az yenilgi", "Güçlü isimleri yenerken ne kadar az yenildi?"],
];
const GOAT_MAX = 10;
const GOAT_PRESETS = [["Dengeli", [5, 5, 5, 5, 5]], ["Zirve", [10, 3, 3, 0, 2]], ["Hükümdar", [3, 10, 2, 5, 2]],
  ["Avcı", [2, 2, 10, 2, 3]], ["Az yenilen", [3, 2, 3, 0, 10]]];
let goatWeights = GOAT_PRESETS[0][1].slice();
const goatRows = new Map(); // fighter id -> list element, kept so that an open row stays open while the order changes
const goatHash = () => `#goat/${goatWeights.join("-")}`;

function goatRow(x) {
  const li = document.createElement("li");
  const facts = [
    `<b>${x.m1}</b> ay 1 numara`, `<b>${x.m10}</b> ay ilk 10'da`,
    `İlk 15'ten rakiplere karşı <b>${x.w15}</b> galibiyet, <b>${x.l15}</b> yenilgi`, `Toplam <b>${x.losses}</b> yenilgi (DQ hariç)`,
    x.peak_at ? `En baskın olduğu ay: <b>${monthName(x.peak_at)}</b>` : "",
  ].filter(Boolean);
  li.innerHTML = `<details><summary>
      <b class="g-rank"></b>${flag(x.nat)}
      <span class="g-name"><span class="nm" lang="en">${esc(x.name)}</span><small>${esc(meta.divisions[x.div])}${x.early ? " · eski dönem" : ""}</small></span>
      <b class="g-total"></b></summary>
    <div class="g-body"><ul class="g-facts">${facts.map((f) => `<li>${f}</li>`).join("")}</ul>
      <dl class="g-bars">${GOAT.map(([label], k) => `<div><dt>${label}</dt><dd><i><i style="width:${x.s[k]}%"></i></i><span>${Math.round(x.s[k])}</span></dd></div>`).join("")}</dl>
      <a href="#f/${x.id}">Dövüşçü sayfası</a></div></details>`;
  return li;
}

function updateGoat(data) {
  const sum = goatWeights.reduce((a, b) => a + b, 0), list = $("goat-rows");
  document.querySelectorAll("#goat-sliders input").forEach((el, k) => {
    el.value = goatWeights[k];
    el.nextElementSibling.textContent = goatWeights[k]; // the slider itself announces its value
  });
  document.querySelectorAll("#goat-presets button").forEach((b, k) =>
    b.setAttribute("aria-pressed", String(GOAT_PRESETS[k][1].join() === goatWeights.join())));
  $("goat-share").textContent = "Listemin bağlantısını kopyala";
  $("goat-empty").hidden = sum > 0;
  list.hidden = sum === 0;
  if (!sum) return [];
  const before = new Map([...list.children].map((li) => [li, li.getBoundingClientRect().top]));
  const top = data.fighters.map((x) => [x.s.reduce((a, v, k) => a + v * goatWeights[k], 0) / sum, x])
    .sort((a, b) => b[0] - a[0]).slice(0, data.show);
  const focused = document.activeElement;
  list.replaceChildren(...top.map(([total, x], i) => {
    if (!goatRows.has(x.id)) goatRows.set(x.id, goatRow(x));
    const li = goatRows.get(x.id);
    li.classList.toggle("top", i === 0);
    li.querySelector(".g-rank").textContent = pad(i + 1);
    li.querySelector(".g-total").textContent = total.toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return li;
  }));
  if (list.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    for (const li of list.children) { // slide from the old place to the new one
      const dy = before.has(li) ? before.get(li) - li.getBoundingClientRect().top : 0;
      if (dy) li.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 260, easing: "ease-out" });
    }
  }
  return top;
}

async function renderGoat() {
  document.title = "GOAT hesaplayıcı · MMA Rankings";
  const data = await getJSON("data/goat.json");
  if (!goatView) return;
  const change = (announce) => {
    const top = updateGoat(data);
    if (!announce) return; // while dragging: browsers limit how often the address may change
    history.replaceState(null, "", goatHash());
    $("goat-live").textContent = top.slice(0, 3).map(([, x], i) => `${i + 1}. ${x.name}`).join(", ");
  };
  if (!$("goat-sliders").children.length) {
    $("goat-sliders").innerHTML = GOAT.map(([label, hint], k) => `<label class="g-slider"><span><b>${label}</b><small>${hint}</small></span>
      <input type="range" min="0" max="${GOAT_MAX}" step="1" data-k="${k}"><span class="g-w" aria-hidden="true"></span></label>`).join("");
    $("goat-sliders").addEventListener("input", (e) => { goatWeights[+e.target.dataset.k] = +e.target.value; change(false); });
    $("goat-sliders").addEventListener("change", () => change(true));
    $("goat-presets").replaceChildren(...GOAT_PRESETS.map(([name, w]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name;
      b.addEventListener("click", () => { goatWeights = w.slice(); change(true); });
      return b;
    }));
    $("goat-share").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(location.href.split("#")[0] + goatHash());
        $("goat-share").textContent = "Kopyalandı";
        $("goat-live").textContent = "Bağlantı kopyalandı";
      } catch { $("goat-share").textContent = "Kopyalanamadı; adres çubuğundan kopyala"; }
    });
  }
  $("goat-body").hidden = false;
  updateGoat(data);
  history.replaceState(null, "", goatHash());
}

/* ---------- records ---------- */

const percent1 = (p) => `%${(p * 100).toFixed(1).replace(".", ",")}`;
const ageText = (n) => `${Math.floor(n / 12)} yaş${n % 12 ? ` ${n % 12} ay` : ""}`;
const span = (r) => (r.from === r.to ? monthShort(r.from) : `${monthShort(r.from)} – ${monthShort(r.to)}`);
const divName = (d) => `<span lang="en">${esc(meta.divisions[d])}</span>`;
const RECORDS = [ // key in records.json, title, explanation, big value, small print (HTML)
  ["reigns", "En uzun saltanat", "Aralıksız en çok ay 1 numarada kalanlar", (r) => `${r.n} ay`,
    (r) => `${divName(r.div)} · ${span(r)}${r.now ? " · sürüyor" : ""}`],
  ["upsets", "En büyük sürprizler", "Kazanma şansı çok düşükken ilk 15'ten birini yenenler", (r) => percent1(r.p),
    (r, who) => `Rakip: ${who(r.opp)} (${r.rank}. sırada) · ${monthShort(r.date)}`],
  ["streaks", "İlk 15'e karşı en uzun seri", "Araya yenilgi ya da beraberlik girmeden, ilk 15'ten rakiplere karşı en çok galibiyet", (r) => `${r.n} galibiyet`,
    (r) => `${span(r)}${r.open ? " · seri bozulmadı" : ""}`],
  ["climbs", "Zirveye en hızlı çıkanlar", "İlk maçından 1 numaraya en kısa sürede ulaşanlar", (r) => `${r.n} ay`,
    (r) => `${divName(r.div)} · ${r.bouts} maçta · ${monthShort(r.to)}`],
  ["uncrowned", "Ebedi ikinciler", "Listemizde hiç 1 numara olmadan, toplamda en çok ay 2 numara olanlar", (r) => `${r.n} ay`,
    (r) => `${r.divs.map(divName).join(" + ")} · ${span(r)}`],
  ["two", "İki sıkletin kralı", "Birden çok sıklette 1 numara olanlar", (r) => `${r.divs.map((d) => d[1]).join(" + ")} ay`,
    (r) => r.divs.map((d) => divName(d[0])).join(" + ")],
  ["young", "En genç 1 numaralar", "İlk kez 1 numara olduklarındaki yaşları", (r) => ageText(r.n), (r) => `${divName(r.div)} · ${monthShort(r.at)}`],
  ["old", "En yaşlı 1 numaralar", "Son kez 1 numara olduklarındaki yaşları", (r) => ageText(r.n), (r) => `${divName(r.div)} · ${monthShort(r.at)}`],
];
const RECORDS_OPEN = 5; // rows shown before "Devamını göster"

async function renderRecords() {
  const request = listRequest;
  document.title = "Rekorlar · MMA Rankings";
  const data = await getJSON("data/records.json");
  if (request !== listRequest || $("records-body").children.length) return;
  $("records-depth").textContent = data.min_depth;
  const who = (id) => {
    const [name, , page] = data.people[id];
    return page ? `<a href="#f/${id}" lang="en">${esc(name)}</a>` : `<span lang="en">${esc(name)}</span>`;
  };
  const row = (id, value, small, rank = "") => `<li>${rank && `<b class="r-rank">${rank}</b>`}${flag(data.people[id][1])}
    <div class="r-name">${who(id)}<small>${small}</small></div><b class="r-val">${value}</b></li>`;

  const m = data.movers;
  const RESULTS = { W: "Galibiyet", L: "Yenilgi", D: "Berabere", NC: "NC/DQ" };
  const why = (r) => (r.bouts.length ? r.bouts.map(([res, opp]) => `${RESULTS[res]}: ${who(opp)}`).join(", ") : "Bu ay maçı yok");
  const move = (r) => row(r.id, r.now === null ? `<span class="d down">${r.was} → çıktı</span>`
    : r.was === null ? `<span class="d new">${r.now}. sıra</span>`
      : `<span class="d ${r.now < r.was ? "up" : "down"}">${r.was} → ${r.now}</span>`,
  `${divName(r.div)} · ${r.was === null ? (r.came ? `Önceki sıkleti: ${divName(r.came)}` : "Geçen ay sıralamada yoktu")
    : r.went ? `Yeni sıkleti: ${divName(r.went[0])} (${r.went[1]}. sırada)` : r.now === null ? "Son 24 ayda maçı yok" : why(r)}`);
  const column = (title, rows, none) => `<section class="r-card"><h3>${title}</h3>${rows.length
    ? `<ol>${rows.map(move).join("")}</ol>` : `<p class="note">${none}</p>`}</section>`;
  const u = m.upset;

  $("records-body").innerHTML = `
    <h2 class="r-h">Bu ayın hareketleri <span class="dim">· ${monthName(m.month)}</span></h2>
    <p class="note">${monthName(m.before)} sonu ile ${fmtDate(data.through)} arasındaki fark.</p>
    ${u ? `<div class="r-upset"><span class="note">Ayın sürprizi</span><p>${who(u.id)}, ${u.rank}. sıradaki ${who(u.opp)} karşısında kazandı. Maçtan önceki şansı <b>${percent1(u.p)}</b> idi.</p></div>` : ""}
    <div class="r-grid">${column("En çok yükselenler", m.up, "Bu ay yükselen yok.")}${column("En çok düşenler", m.down, "Bu ay düşen yok.")}${m.new.length ? column("Yeni gelenler", m.new, "") : ""}</div>
    <h2 class="r-h">Tüm zamanlar</h2>
    <div class="r-grid">${RECORDS.filter(([key]) => data[key].length).map(([key, title, hint, value, small]) => {
    const rows = data[key].map((r, i) => row(r.id, value(r), small(r, who), pad(i + 1)));
    return `<section class="r-card r-top"><h3>${title}</h3><p class="note">${hint}</p><ol>${rows.slice(0, RECORDS_OPEN).join("")}</ol>${rows.length > RECORDS_OPEN
      ? `<details><summary><span class="r-more">Devamını göster</span><span class="r-less">Daha az göster</span></summary><ol>${rows.slice(RECORDS_OPEN).join("")}</ol></details>` : ""}</section>`;
  }).join("")}</div>`;
}

/* ---------- Prime vs Prime ---------- */

const PRIME_PRESETS = [["Jones – Fedor", 35469, 4669], ["Aldo – Volkanovski", 15493, 65638], ["Khabib – Makhachev", 38215, 51614],
  ["GSP – Usman", 7797, 70984], ["Silva – Adesanya", 1302, 64102]];
const PRIME_FAR = 36; // best months at least three years apart: only then can the sport's progress be the reason
let primeScroll = 0;
let primeChartArgs = null; // what is drawn, for a redraw when the width changes
let primePair = PRIME_PRESETS[0].slice(1);
let primeData = null; // { unit, byId, list }
const primeHash = () => `#prime/${primePair.join("-")}`;
const monthNo = (ym) => +ym.slice(0, 4) * 12 + +ym.slice(5, 7);
const primeDivs = (x) => [x.div, x.div2].filter(Boolean);
// nine names are shared by two fighters
const primeName = (x, other) => (x.name === other.name ? `${x.name} (${x.div}, ${x.best.slice(0, 4)})` : x.name);
const whole = (p) => Math.min(99, Math.max(1, Math.round(p * 100)));

async function loadPrime() {
  if (primeData) return primeData;
  const raw = await getJSON("data/prime.json");
  const list = raw.fighters.map((f) => Object.fromEntries(raw.columns.map((c, i) => [c, f[i]])));
  for (const x of list) x.key = norm(x.name);
  primeData = { unit: raw.unit, list, byId: new Map(list.map((x) => [x.id, x])) };
  return primeData;
}

// The two answers: the lead over rivals in today's units, and the published ratings as they are
function primeOdds(a, b) {
  const beta = meta.points_per_beta, sd = Math.sqrt(2 * beta * beta + a.rd * a.rd + b.rd * b.rd);
  return { era: normalCdf((a.era - b.era) * primeData.unit / sd), raw: normalCdf((a.mu - b.mu) / sd) };
}

function primeCard(side, x) {
  const box = $(`prime-${side}`), other = side === "a" ? "Birinci" : "İkinci";
  box.innerHTML = `
    <div class="p-pick"><input type="search" placeholder="Değiştir" aria-label="${other} dövüşçüyü değiştir" autocomplete="off" role="combobox"
      aria-expanded="false" aria-controls="prime-${side}-list"><ul class="search-results" id="prime-${side}-list" role="listbox" hidden></ul></div>
    <div class="p-who">${flag(x.nat)}<a href="#f/${x.id}" lang="en">${esc(x.name)}</a></div>
    <dl><div><dt>Sıklet</dt><dd lang="en">${primeDivs(x).map((d) => esc(meta.divisions[d])).join(", ")}</dd></div>
      <div><dt>En iyi ayı</dt><dd>${monthShort(x.best)}</dd></div>
      <div><dt>O ayki rekoru</dt><dd>${x.record}${x.nc ? ` <small>(${x.nc} NC/DQ)</small>` : ""}</dd></div>
      <div><dt>1 numarada</dt><dd>${x.first} ay</dd></div>
      <div><dt>İlk 15'e karşı</dt><dd>${x.w15} galibiyet, ${x.l15} yenilgi</dd></div></dl>
    ${x.thin ? `<p class="note">Az veri: bu sonuca daha az güven.</p>` : ""}`;
  const input = box.querySelector("input"), list = box.querySelector("ul");
  let hits = [], sel = -1, none = false;
  const clear = () => { hits = []; sel = -1; none = false; draw(); };
  const draw = () => {
    list.hidden = !hits.length && !none;
    input.setAttribute("aria-expanded", String(hits.length > 0));
    if (sel >= 0) input.setAttribute("aria-activedescendant", `prime-${side}-${sel}`); else input.removeAttribute("aria-activedescendant");
    list.innerHTML = hits.map((h, k) => `<li role="option" id="prime-${side}-${k}" aria-selected="${k === sel}" data-id="${h.id}">${flag(h.nat)}<span>${esc(h.name)}</span><small>${esc(meta.divisions[h.div])} · ${h.best.slice(0, 4)}</small></li>`).join("") ||
      (none ? `<li role="option" aria-disabled="true" class="none">Sonuç yok. Yalnızca listelere girmiş erkek dövüşçüler var.</li>` : "");
    if (none) $("prime-live").textContent = "Sonuç yok";
  };
  const pick = (id) => {
    const k = side === "a" ? 0 : 1;
    if (primePair[1 - k] === id) primePair.reverse(); else primePair[k] = id;
    showPrime();
    // not on a touch screen: the keyboard would cover the result
    if (!matchMedia("(pointer: coarse)").matches) $(`prime-${side}`).querySelector("input").focus({ preventScroll: true });
  };
  input.addEventListener("input", () => {
    const q = norm(input.value.trim());
    hits = q.length < 2 ? [] : primeData.list.filter((f) => f.key.includes(q) && f.id !== x.id).slice(0, 8); // best first
    sel = -1;
    none = q.length > 1 && !hits.length;
    draw();
  });
  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : sel < 0 ? 0 : -1) + hits.length) % hits.length;
      draw();
    } else if (e.key === "Enter" && hits.length) pick(hits[Math.max(sel, 0)].id);
    else if (e.key === "Escape") clear();
  });
  list.addEventListener("mousedown", (e) => e.preventDefault()); // keep the focus until the click lands
  list.addEventListener("click", (e) => { const li = e.target.closest("li[data-id]"); if (li) pick(+li.dataset.id); });
  input.addEventListener("blur", clear);
}

function primeVerdict(a, b, p) {
  const side = (q) => (Math.abs(whole(q) - 50) <= TIE_BAND * 100 ? 0 : q > 0.5 ? 1 : -1); // the number shown decides
  const e = side(p.era), r = side(p.raw), name = (s) => `<span lang="en">${esc(s > 0 ? primeName(a, b) : primeName(b, a))}</span>`;
  if (!e && !r) return "İki hesapta da başa baş.";
  if (e === r) return `İki hesapta da ${name(e)} önde.`;
  if (!e) return `Dönemler eşitse başa baş. Puanlar olduğu gibi alınırsa ${name(r)} önde.`;
  if (!r) return `Dönemler eşitse ${name(e)} önde. Puanlar olduğu gibi alınırsa başa baş.`;
  if (Math.abs(monthNo(a.best) - monthNo(b.best)) < PRIME_FAR) return `İki hesap ayrışıyor: kendi rakiplerine attığı farkta ${name(e)}, güç puanında ${name(r)} önde.`;
  return `Cevap, sporun ne kadar geliştiğine bağlı: dönemler eşitse ${name(e)}, puanlar olduğu gibi alınırsa ${name(r)} önde.`;
}

function showPrime() {
  const [a, b] = primePair.map((id) => primeData.byId.get(id));
  const na = esc(primeName(a, b)), nb = esc(primeName(b, a));
  const p = primeOdds(a, b), request = ++primeRequest;
  primeCard("a", a);
  primeCard("b", b);
  document.querySelectorAll("#prime-presets button[data-pair]").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.pair === primePair.join())));
  $("prime-share").textContent = "Bu eşleşmenin bağlantısını kopyala";
  const bar = (title, hint, q) => {
    const n = whole(q);
    return `<section class="p-odds"><h2>${title}</h2><p class="note">${hint}</p>
      <div class="p-nums"><b>%${n}</b><b>%${100 - n}</b></div>
      <div class="p-bar" aria-hidden="true"><i style="width:${n}%"></i></div>
      <div class="p-names" lang="en"><span>${na}</span><span>${nb}</span></div></section>`;
  };
  $("prime-result").innerHTML = `<p class="p-verdict">${primeVerdict(a, b, p)}</p>
    <div class="r-grid">${bar("Dönemler eşit güçteyse", "Kazanma olasılığı, kendi rakiplerine attıkları farka göre", p.era)}${bar("Puanlar olduğu gibi alınırsa", "Kazanma olasılığı, güç puanlarına göre. Yeni dövüşçüleri kayırır", p.raw)}</div>
    ${primeDivs(a).some((d) => primeDivs(b).includes(d)) ? "" : `<p class="note">Farklı sıkletler: boy ve kilo farkı hesapta yok.</p>`}
    <div id="prime-more"></div>`;
  $("prime-live").textContent = $("prime-result").querySelector(".p-verdict").textContent;
  primeChartArgs = null;
  history.replaceState(null, "", primeHash());
  const how = (f) => (METHOD[f[4]] && METHOD[f[4]] !== "?" ? ` (${METHOD[f[4]]})` : "");
  const ended = (f) => (f[3] === "W" ? `<b lang="en">${na}</b> kazandı${how(f)}` : f[3] === "L" ? `<b lang="en">${nb}</b> kazandı${how(f)}`
    : f[3] === "D" ? "berabere bitti" : f[4] === "DQ" ? "diskalifiyeyle bitti (DQ)" : "sonuçsuz sayıldı (NC)");
  return Promise.all(primePair.map((id) => getJSON(`data/fighters/${id}.json`))).then(([pa, pb]) => {
    if (request !== primeRequest || !primeView) return;
    const met = pa.fights.filter((f) => f[1] === b.id);
    $("prime-more").innerHTML = `${met.length ? `<p class="p-met">Gerçekte ${met.length === 1 ? "bir kez" : `${met.length} kez`} karşılaştılar: ${met.map((f) => `${monthShort(f[0])}, ${ended(f)}`).join("; ")}.</p>` : ""}
      <div id="prime-chart"></div>`;
    primeChartArgs = [a, b, pa.hist, pb.hist];
    drawPrimeChart();
  }).catch(() => { if (request === primeRequest) $("prime-more").innerHTML = `<p class="note">Grafik yüklenemedi.</p>`; });
}

function drawPrimeChart() {
  if (primeView && primeChartArgs && $("prime-chart")) $("prime-chart").innerHTML = primeChart(...primeChartArgs);
}

// Both careers on one scale, lined up at each man's best month
function primeChart(a, b, ha, hb) {
  // years far below the top 10 would flatten the rest, so they are left out (and the note says so)
  const LOW = Math.min(-2, Math.floor(Math.min(a.era, b.era)) - 1), known = (v) => v !== null && v !== undefined;
  const line = (x, h) => h.map((r) => [monthNo(r[0]) - monthNo(x.best), known(r[4]) && r[4] >= LOW ? r[4] : null]);
  const cut = [...ha, ...hb].some((r) => known(r[4]) && r[4] < LOW);
  const A = line(a, ha), B = line(b, hb), pts = [...A, ...B].filter((q) => q[1] !== null);
  if (pts.length < 2) return "";
  const w = Math.max(300, $("prime-result").clientWidth), H = Math.min(340, Math.max(230, w * 0.36)), L = 34, R = 10, T = 14, B0 = 30;
  const x0 = Math.min(...pts.map((q) => q[0])), x1 = Math.max(...pts.map((q) => q[0])), y1 = Math.max(1.2, ...pts.map((q) => q[1])) * 1.05;
  const X = (v) => L + (v - x0) / Math.max(1, x1 - x0) * (w - L - R), Y = (v) => T + (y1 - v) / (y1 - LOW) * (H - T - B0);
  const path = (P) => {
    let d = "", last = null;
    for (const [m, v] of P) {
      if (v === null) { last = null; continue; }
      d += `${last !== null && m === last + 1 ? "L" : "M"}${X(m).toFixed(1)} ${Y(v).toFixed(1)}`;
      last = m;
    }
    return d;
  };
  const years = [];
  for (let k = Math.ceil(x0 / 12); k <= Math.floor(x1 / 12); k++) if (k % (w < 600 || x1 - x0 > 200 ? 4 : 2) === 0) years.push(k);
  return `<section class="p-chartbox"><h2>Kendi rakiplerine karşı üstünlük</h2>
    <p class="note">0: ilk 10 ortalaması. 1: sıradan bir 1 numara. İkisinin en iyi ayı üst üste.${cut ? ` Çok düşük aylar (${String(LOW).replace("-", "−")} altı) çizilmedi.` : ""}</p>
    <p class="p-key" lang="en"><span><i class="ka"></i>${esc(primeName(a, b))}</span><span><i class="kb"></i>${esc(primeName(b, a))}</span></p>
    <svg viewBox="0 0 ${w} ${H}" width="100%" role="img" aria-label="${esc(a.name)} ve ${esc(b.name)}: rakiplerine karşı üstünlük, en iyi aylarına göre hizalı">
      ${[0, 1, 2].filter((v) => v < y1).map((v) => `<line x1="${L}" x2="${w - R}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join("")}
      <line x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${H - B0}" class="g z"/>
      ${years.map((k) => `<text x="${X(k * 12)}" y="${H - 10}" text-anchor="middle">${k === 0 ? "En iyi ay" : `${k > 0 ? "+" : "−"}${Math.abs(k)} yıl`}</text>`).join("")}
      <path d="${path(B)}" class="lb"/><path d="${path(A)}" class="la"/></svg></section>`;
}

async function renderPrime() {
  document.title = "Prime vs Prime · MMA Rankings";
  const request = listRequest;
  await loadPrime();
  if (request !== listRequest) return;
  if (primePair[0] === primePair[1] || !primePair.every((id) => primeData.byId.has(id))) primePair = PRIME_PRESETS[0].slice(1);
  if (!$("prime-presets").children.length) {
    const chip = (label, pair, onClick) => {
      const x = document.createElement("button");
      x.type = "button";
      x.textContent = label;
      if (pair) x.dataset.pair = pair.join();
      x.addEventListener("click", onClick);
      return x;
    };
    $("prime-presets").replaceChildren(
      ...PRIME_PRESETS.filter(([, a, b]) => primeData.byId.has(a) && primeData.byId.has(b))
        .map(([label, ...pair]) => chip(label, pair, () => { primePair = pair.slice(); showPrime(); })),
      chip("Rastgele", null, () => { // two of the hundred most dominant, same division
        const best = primeData.list.filter((x) => !x.thin).slice(0, 100);
        const a = best[Math.floor(Math.random() * best.length)];
        const rivals = best.filter((x) => x.div === a.div && x !== a), pool = rivals.length ? rivals : best.filter((x) => x !== a);
        primePair = [a.id, pool[Math.floor(Math.random() * pool.length)].id];
        showPrime();
      }));
    $("prime-share").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(location.href.split("#")[0] + primeHash());
        $("prime-share").textContent = "Kopyalandı";
        $("prime-live").textContent = "Bağlantı kopyalandı";
      } catch { $("prime-share").textContent = "Kopyalanamadı; adres çubuğundan kopyala"; }
    });
  }
  $("prime-body").hidden = false;
  return showPrime();
}

/* ---------- charts ---------- */

function segments(hist) {
  // split the monthly history where months are missing (fighter off the lists)
  const segs = [];
  let cur = [];
  let prev = null;
  for (const h of hist) {
    const m = +h[0].slice(0, 4) * 12 + +h[0].slice(5, 7);
    if (prev !== null && m !== prev + 1) { segs.push(cur); cur = []; }
    cur.push(h);
    prev = m;
  }
  if (cur.length) segs.push(cur);
  return segs;
}

function chartSVG(hist, fights, width, height, opts = {}) {
  const pad = { l: opts.compact ? 36 : 46, r: 12, t: 12, b: 26 };
  const mi = (ym) => +ym.slice(0, 4) * 12 + +ym.slice(5, 7) - 1;
  const t0 = mi(hist[0][0]), t1 = Math.max(mi(hist[hist.length - 1][0]), t0 + 1);
  let lo = Infinity, hi = -Infinity;
  for (const [, mu, rd] of hist) { lo = Math.min(lo, mu - 2 * rd); hi = Math.max(hi, mu + 2 * rd); }
  const step = hi - lo > 800 ? 200 : hi - lo > 300 ? 100 : 50;
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const X = (ym) => pad.l + ((mi(ym) - t0) / (t1 - t0)) * (width - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (height - pad.t - pad.b);
  let grid = "";
  const ySteps = (hi - lo) / step > 6 ? step * 2 : step;
  for (let v = lo; v <= hi; v += ySteps) grid += `<line x1="${pad.l}" x2="${width - pad.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${pad.l - 8}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  const y0 = Math.floor(t0 / 12), y1 = Math.floor(t1 / 12);
  const yStep = Math.max(1, Math.ceil((y1 - y0 + 1) / (opts.compact ? 4 : 8)));
  let xax = "";
  for (let y = y0; y <= y1; y += yStep) {
    const x = X(`${y}-01`);
    if (x >= pad.l - 1) xax += `<text x="${x}" y="${height - 6}" text-anchor="middle">${y}</text>`;
  }
  let band = "", line = "";
  for (const s of segments(hist)) {
    const up = s.map((h) => `${X(h[0]).toFixed(1)},${Y(h[1] + 2 * h[2]).toFixed(1)}`);
    const dn = s.map((h) => `${X(h[0]).toFixed(1)},${Y(h[1] - 2 * h[2]).toFixed(1)}`).reverse();
    band += `<polygon class="band" points="${up.concat(dn).join(" ")}"/>`;
    line += `<polyline class="line" points="${s.map((h) => `${X(h[0]).toFixed(1)},${Y(h[1]).toFixed(1)}`).join(" ")}"/>`;
  }
  const byMonth = new Map(hist.map((h) => [h[0], h]));
  let dots = "";
  for (const f of fights) {
    const h = byMonth.get(f[0].slice(0, 7));
    if (h && f[5] !== null) dots += `<circle class="fight" cx="${X(h[0]).toFixed(1)}" cy="${Y(h[1]).toFixed(1)}" r="${opts.compact ? 2.4 : 3.2}"/>`;
  }
  return {
    svg: `<svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Puan geçmişi">
      <g class="grid">${grid}</g><g class="xax">${xax}</g>${band}${line}${dots}<line class="hover-line" x1="0" x2="0" y1="${pad.t}" y2="${height - pad.b}" visibility="hidden"/></svg>`,
    X, Y, pad,
  };
}

function attachTooltip(wrap, hist, fights, ch) {
  const svg = wrap.querySelector("svg");
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  wrap.appendChild(tip);
  const hl = svg.querySelector(".hover-line");
  const fightsByMonth = new Map();
  for (const f of fights) if (f[5] !== null) fightsByMonth.set(f[0].slice(0, 7), f);
  const xs = hist.map((h) => ch.X(h[0]));
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    const x = (e.clientX - r.left) * (svg.viewBox.baseVal.width / r.width);
    let k = 0;
    for (let j = 1; j < xs.length; j++) if (Math.abs(xs[j] - x) < Math.abs(xs[k] - x)) k = j;
    const h = hist[k];
    const f = fightsByMonth.get(h[0]);
    hl.setAttribute("x1", xs[k]); hl.setAttribute("x2", xs[k]); hl.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.style.left = `${(xs[k] / svg.viewBox.baseVal.width) * 100}%`;
    tip.style.top = `${(ch.Y(h[1]) / svg.viewBox.baseVal.height) * 100}%`;
    tip.textContent = `${monthShort(h[0])} · μ ${h[1]} ± ${h[2]}` +
      (f ? ` · ${RESULT[f[3]]} · ${METHOD[f[4]] || f[4]} · ${signed(Math.round(f[5]))} · ${f[2]}` : "");
  });
  svg.addEventListener("pointerleave", () => { tip.hidden = true; hl.setAttribute("visibility", "hidden"); });
}

/* ---------- bottom sheet ---------- */

async function openSheet(id, trigger) {
  const r = currentRows.find((x) => x.id === id);
  if (!r) { go(`#f/${id}`); return; }
  lastFocus = trigger;
  const sheet = $("sheet");
  sheet.hidden = false;
  document.body.style.overflow = "hidden";
  $("sheet-body").innerHTML = `<p class="note">Yükleniyor…</p>`;
  const p = await getJSON(`data/fighters/${id}.json`);
  const hist = p.hist.slice(-96);
  const last3 = p.fights.filter((f) => f[3] !== "NC").slice(-3).reverse();
  const isP4P = state.div === "P4P";
  $("sheet-body").innerHTML = `
    <div class="sh-name" id="sheet-name">${p.nat ? flag(p.nat) : ""}<span lang="en">${esc(p.name)}</span></div>
    <div class="sh-stats">
      <div><div class="lbl">${isP4P ? "Endeks" : "Puan"}</div><div class="big">${isP4P ? `%${(r.p4p * 100).toFixed(1).replace(".", ",")}` : r.score}</div></div>
      <div class="side">μ ${r.mu} ± ${r.rd}<br>Rekor ${shortRecord(r.record)}</div>
    </div>
    <div class="sh-h">Puan geçmişi</div>
    <div class="chart-wrap" id="sheet-chart"></div>
    <div class="sh-h">Son 3 maç</div>
    <ul class="fights-mini">${last3.map((f) => `<li><span>${RESULT[f[3]]}</span>·<span>${METHOD[f[4]] || f[4]}</span>·<span>${monthShort(f[0])}</span>` +
      `<span class="${f[5] > 0 ? "pos" : f[5] < 0 ? "neg" : ""}">${f[5] === null ? "" : signed(Math.round(f[5]))}</span></li>`).join("")}</ul>
    <a class="btn" href="#f/${id}">Profili aç →</a>`;
  if (hist.length > 1) {
    const box = $("sheet-chart");
    const ch = chartSVG(hist, p.fights, Math.max(260, box.clientWidth), 170, { compact: true });
    box.innerHTML = ch.svg;
    attachTooltip(box, hist, p.fights, ch);
  }
  sheet.querySelector(".sheet-close").focus();
}

function closeSheet() {
  const sheet = $("sheet");
  if (sheet.hidden) return;
  sheet.hidden = true;
  document.body.style.overflow = "";
  if (lastFocus) lastFocus.focus();
}

/* ---------- profile ---------- */

async function findInLists(id) {
  // the fighter's row in the selected month's lists (global first, then organisations)
  const data = await getJSON(`data/months/${state.month}.json`);
  for (const [scope, lists] of [["global", data.global], ...Object.entries(data.orgs)]) {
    for (const [div, rows] of Object.entries(lists)) {
      if (div === "P4P") continue;
      const r = rows.find((x) => x.id === id);
      if (r) return { scope, div, row: r, rows };
    }
  }
  return null;
}

async function renderProfile(id) {
  const view = $("profile-view"), request = listRequest;
  view.innerHTML = `<p class="note crumb">Yükleniyor…</p>`;
  const [p, at] = await Promise.all([getJSON(`data/fighters/${id}.json`), findInLists(id)]);
  await loadIndex();
  if (request !== listRequest) return; // the reader has moved on
  const known = new Map(index.map((x) => [x[0], x]));
  document.title = `${p.name} · MMA Rankings`;
  const last = p.hist[p.hist.length - 1];
  const r = at && at.row;
  let delta = "";
  if (at) {
    const i = meta.months.indexOf(state.month);
    if (i > 0) {
      const prev = await getJSON(`data/months/${meta.months[i - 1]}.json`).catch(() => null);
      const pl = prev && listsOf(prev, at.scope)[at.div];
      const pr = pl && pl.find((x) => x.id === id);
      delta = pr ? (pr.rank > r.rank ? `<span class="d up">▲${pr.rank - r.rank} bu ay</span>` : pr.rank < r.rank ? `<span class="d down">▼${r.rank - pr.rank} bu ay</span>` : "")
        : `<span class="d new">listeye yeni girdi</span>`;
    }
  }
  if (request !== listRequest) return;
  const scopeName = at ? (at.scope === "global" ? "Global" : meta.orgs[at.scope].name) : "";
  const lastFight = p.fights.length ? p.fights[p.fights.length - 1] : null;
  const recent = p.fights.filter((f) => f[0] >= `${+state.month.slice(0, 4) - 2}${state.month.slice(4)}`);
  const promos = [...new Set(recent.map((f) => f[6]))].slice(0, 3);
  const listLink = at ? `#${state.month}/${at.scope}/${at.div}` : listHash();
  view.innerHTML = `
    <div class="crumb"><a href="${listLink}">Sıralamalar</a> / ${at ? `<a href="${listLink}">${esc(meta.divisions[at.div])}</a> / ` : ""}<b>${esc(p.name)}</b></div>
    <div class="p-head">
      <div class="p-rank${r ? "" : " unranked"}">${r ? pad(r.rank) : "—"}</div>
      <div>
        <div class="p-label">${r ? `<span lang="en">${esc(meta.divisions[at.div])} · ${esc(scopeName)}</span> · ${monthName(state.month)}` : `${monthName(state.month)} listelerinde yok`}</div>
        <div class="p-name"><span lang="en">${esc(p.name)}</span> ${p.nat ? flag(p.nat) : ""} ${delta}</div>
        <div class="p-stats">
          <div><span class="lbl">Puan</span><span class="val big">${r ? r.score : last ? last[3] : "—"}</span></div>
          <div><span class="lbl nt">μ ± RD</span><span class="val dim">${r ? `${r.mu} ± ${r.rd}` : last ? `${last[1]} ± ${last[2]}` : "—"}</span></div>
          <div><span class="lbl">Rekor</span><span class="val" title="${r ? esc(r.record) : ""}">${r ? shortRecord(r.record) : recordOf(p.fights)}</span></div>
          <div><span class="lbl">Son maç</span><span class="val">${lastFight ? monthShort(lastFight[0]) : "—"}</span></div>
          ${promos.length ? `<div><span class="lbl">Organizasyonlar</span><span class="val">${promos.map(esc).join(", ")}</span></div>` : ""}
        </div>
        ${r ? "" : `<p class="note">Puan ve μ ± RD, dövüşçünün listelere girebildiği son aya (${last ? monthName(last[0]) : "—"}) aittir.</p>`}
      </div>
    </div>
    <div class="p-main">
      <section>
        <h2 class="sec-h"><span class="br">[</span> puan geçmişi <span class="br">]</span></h2>
        <div class="chart-wrap" id="p-chart"></div>
        <p class="legend note"><span><i class="lg-bar p-chart-bar"></i> μ</span><span><i class="lg-bar p-chart-bar" style="height:8px;opacity:.35"></i> μ ± 2·RD</span><span><i class="lg-dot"></i> maç</span></p>
      </section>
      <section>
        <h2 class="sec-h"><span class="br">[</span> maç geçmişi <span class="br">]</span></h2>
        <div class="fights-wrap"><table class="fights">
          <thead><tr><th>Tarih</th><th>Rakip</th><th>Sonuç</th><th>Yöntem</th><th>Puan</th></tr></thead>
          <tbody>${[...p.fights].reverse().map((f) => {
            const o = known.get(f[1]);
            const name = o ? `<a href="#f/${f[1]}">${esc(f[2])}</a>` : esc(f[2]);
            return `<tr><td title="${esc(f[0])} · ${esc(f[6])}">${monthShort(f[0])}</td><td class="opp" lang="en">${flag(o && o[2])}${name}</td><td><span class="res ${f[3]}">${RESULT[f[3]]}</span></td>` +
              `<td>${METHOD[f[4]] || esc(f[4])}</td>` +
              `<td class="${f[5] > 0 ? "pos" : f[5] < 0 ? "neg" : ""}">${f[5] === null ? "" : signed(Math.round(f[5]))}</td></tr>`;
          }).join("")}</tbody>
        </table></div>
      </section>
    </div>
    ${r ? `<section><h2 class="sec-h"><span class="br">[</span> benzer seviyede <span class="br">]</span></h2><div class="similar" id="similar"></div></section>` : ""}`;
  drawProfileChart(p);
  if (r) {
    const near = at.rows.filter((x) => x.id !== id).sort((a, b) => Math.abs(a.score - r.score) - Math.abs(b.score - r.score)).slice(0, 3)
      .sort((a, b) => a.rank - b.rank);
    const ax = axisFor([r, ...near]);
    $("similar").innerHTML = near.map((x) => `<a class="sim" href="#f/${x.id}">
      <div class="sim-top">${flag(x.nat)}<span lang="en">${pad(x.rank)} · ${esc(x.name)}</span><span>${x.score}</span></div>
      <div class="note">μ ${x.mu} ± ${x.rd} · kazanma olasılığı %${Math.round(winProb(r.mu, r.rd, x.mu, x.rd) * 100)}</div>
      ${barHTML(x, ax)}</a>`).join("");
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function recordOf(fights) {
  const n = { W: 0, L: 0, D: 0 };
  for (const f of fights) if (f[3] in n && f[5] !== undefined) n[f[3]] += 1;
  return `${n.W}-${n.L}-${n.D}`;
}

function drawProfileChart(p) {
  const box = $("p-chart");
  if (!box) return;
  if (p.hist.length < 2) { box.innerHTML = `<p class="note">Grafik için yeterli ay yok.</p>`; return; }
  const w = Math.max(300, box.clientWidth);
  const ch = chartSVG(p.hist, p.fights, w, Math.min(380, Math.max(220, w * 0.48)));
  box.innerHTML = ch.svg;
  attachTooltip(box, p.hist, p.fights, ch);
}

/* ---------- search ---------- */

const norm = (s) => s.toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i")
  .replace(/ł/g, "l").replace(/ø/g, "o").replace(/đ/g, "d").replace(/-/g, " ");

async function loadIndex() {
  if (!index) index = (await getJSON("data/fighters/index.json")).map((x) => [...x, norm(x[1])]);
  return index;
}

function setupSearch() {
  const input = $("search"), list = $("search-results");
  let hits = [], sel = -1;
  const draw = () => {
    list.hidden = hits.length === 0;
    list.innerHTML = hits.map((x, k) => `<li><a href="#f/${x[0]}" role="option" aria-selected="${k === sel}">${flag(x[2])}<span>${esc(x[1])}</span>` +
      `<small>${x[3] ? monthShort(x[3]) : ""}</small></a></li>`).join("");
  };
  input.addEventListener("focus", loadIndex);
  input.addEventListener("input", async () => {
    const q = norm(input.value.trim());
    if (q.length < 2) { hits = []; draw(); return; }
    await loadIndex();
    hits = index.filter((x) => x[4].includes(q))
      .sort((a, b) => (b[4].startsWith(q) - a[4].startsWith(q)) || String(b[3]).localeCompare(String(a[3])))
      .slice(0, 8);
    sel = -1;
    draw();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      draw();
    } else if (e.key === "Enter" && hits.length) {
      go(`#f/${hits[Math.max(sel, 0)][0]}`);
      input.value = ""; hits = []; draw(); input.blur();
    } else if (e.key === "Escape") {
      hits = []; draw();
    }
  });
  list.addEventListener("click", () => { input.value = ""; hits = []; draw(); });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search")) { hits = []; draw(); } });
}

/* ---------- meta + init ---------- */

function renderMeta() {
  const t = meta.backtest.periods.test, all = t.both_3plus_prior;
  const fmt = (x, d = 1) => x.toLocaleString("tr-TR", { maximumFractionDigits: d });
  const pct = (x, d = 1) => `%${fmt(x * 100, d)}`;
  let results = `Test dönemi: 2021 ve sonrası.<br>İki tarafın da en az 3 önceki maçı olan ${fmt(all.n)} maçta isabet: ${pct(all.accuracy)}. ` +
    `Log loss: ${fmt(all.log_loss, 2)} (yazı-tura 0,693; düşük olan iyi).`;
  if (t.odds_subset_market) {
    const own = t.odds_subset_model, market = t.odds_subset_market;
    results += `<br>Bahis oranı bulunan ${fmt(own.n)} maçta isabet: biz ${pct(own.accuracy)}, bahis piyasası ${pct(market.accuracy)}.`;
    $("hit-rate").textContent = "Kusursuz değiliz. 2021'den bu yana bahis oranı bulunan maçlarda kazananı " +
      `bilme oranımız ${pct(own.accuracy, 0)}, bahis piyasasınınki ${pct(market.accuracy, 0)}.`;
  }
  $("results").innerHTML = results;
  $("meta").innerHTML = `Veri sürümü <code>${meta.data_release}</code> · algoritma <code>${meta.algorithm}</code> ` +
    `· parametre özeti <code>${meta.params_hash}</code> · üretildi ${meta.generated_at.slice(0, 10)}`;
}

function showError(err) {
  $("load-error")?.remove();
  document.querySelector("main").insertAdjacentHTML("afterbegin",
    `<p class="note wrap" id="load-error" role="alert">Veri yüklenemedi: ${esc(String(err))}</p>`);
}

async function init() {
  meta = await getJSON("data/meta.json");
  state.month = meta.months[meta.months.length - 1];
  readHash();
  renderMeta();
  setupSearch();
  setupStake();
  const step = (k) => {
    const i = meta.months.indexOf(state.month) + k;
    if (i >= 0 && i < meta.months.length) { state.month = meta.months[i]; go(listHash()); }
  };
  $("prev").addEventListener("click", () => step(-1));
  $("next").addEventListener("click", () => step(1));
  $("month").addEventListener("change", (e) => { state.month = e.target.value; go(listHash()); });
  $("scope").addEventListener("change", (e) => { state.scope = e.target.value; go(listHash()); });
  $("home").addEventListener("click", (e) => { e.preventDefault(); go(listHash()); });
  // a fresh visit starts at the top; the same link again retries after a failed load
  const fresh = (id, open) => $(id).addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    open();
  });
  fresh("nav-goat", () => { go(goatHash()); goatScroll = 0; });
  fresh("nav-prime", () => { go(primeHash()); primeScroll = 0; });
  fresh("nav-records", () => { go("#rekorlar"); recordsScroll = 0; });
  $("nav-list").addEventListener("click", (e) => { e.preventDefault(); go(listHash()); });
  document.querySelector('a[href="#yontem"]').addEventListener("click", (e) => {
    e.preventDefault();
    if (goatView || recordsView || primeView) { methodNext = true; go(listHash()); return; }
    $("yontem").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  });
  // a row opens the summary sheet; ctrl/cmd-click still opens the profile link
  $("rows").addEventListener("click", (e) => {
    const a = e.target.closest(".row-in");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    openSheet(+a.dataset.id, a).catch(showError);
  });
  $("sheet").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeSheet(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSheet(); });
  let rt;
  window.addEventListener("resize", () => {
    clearTimeout(rt);
    rt = setTimeout(() => { if (fighterView) getJSON(`data/fighters/${fighterView}.json`).then(drawProfileChart); else drawPrimeChart(); }, 150);
  });
  window.addEventListener("hashchange", route);
  route();
}

init().catch(showError);
