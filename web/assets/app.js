// TideBot 潮汐機器人 — 市場總覽
// 純前端：讀取資料管線產生的靜態 JSON，不需要後端。

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = {
  market: null,
  kline: [],
  range: "6M",
  klineView: "chart",
  heatView: "map",
  moversKey: "value",
  moversSort: null, // { key, dir }
};

// ---------- 格式化 ----------
const nf = (d) => new Intl.NumberFormat("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || Number.isNaN(v) ? "—" : nf(d).format(v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dirOf = (v) => (v > 0 ? "up" : v < 0 ? "down" : "flat");
const arrow = (v) => (v > 0 ? "▲" : v < 0 ? "▼" : "－");
const signed = (v, d = 2) => (v > 0 ? "+" : v < 0 ? "−" : "") + fmt(Math.abs(v), d);
const pctTxt = (v, d = 2) => `${arrow(v)} ${signed(v, d)}%`;
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const dateLabel = (iso) => {
  const d = new Date(iso + "T00:00:00+08:00");
  return `${iso.replaceAll("-", "/")}（${WEEK[d.getDay()]}）`;
};

// ---------- 主題 ----------
const ICON_SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
const ICON_MOON = '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>';
function currentTheme() { return document.documentElement.getAttribute("data-theme") || "dark"; }
function setThemeIcon() { $("#themeIcon").innerHTML = currentTheme() === "dark" ? ICON_SUN : ICON_MOON; }
$("#themeBtn").addEventListener("click", () => {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("ts-theme", next);
  setThemeIcon();
  if (state.market) renderHeat(); // 熱力圖文字顏色依主題調整
});
setThemeIcon();

// ---------- Tooltip ----------
const tip = $("#tooltip");
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.classList.add("show");
  const r = tip.getBoundingClientRect();
  let left = x + 16, top = y + 16;
  if (left + r.width > innerWidth - 8) left = x - r.width - 16;
  if (top + r.height > innerHeight - 8) top = y - r.height - 16;
  tip.style.left = `${left + scrollX}px`;
  tip.style.top = `${top + scrollY}px`;
}
function hideTip() { tip.classList.remove("show"); }
tip.style.position = "absolute";

// ---------- 資料載入 ----------
async function load() {
  try {
    const [m, k] = await Promise.all([
      fetch("data/market.json", { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
      fetch("data/taiex.json", { cache: "no-cache" }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    ]);
    // 精簡陣列轉成物件
    m.stocks = m.stocks.map((row) => Object.fromEntries(m.stocks_fields.map((f, i) => [f, row[i]])));
    state.market = m;
    state.kline = k;
    renderAll();
  } catch (e) {
    $("#content").innerHTML = `<div class="card error-box">資料讀取失敗（${esc(e.message)}）。<br>請先執行 <code>python pipeline/fetch_market.py</code> 產生資料。</div>`;
  }
}

// ---------- 時鐘與市場狀態（台北時間；未計入國定假日） ----------
function tickClock() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  $("#clock").textContent = `${parts.hour}:${parts.minute}:${parts.second}`;
  const mins = +parts.hour * 60 + +parts.minute;
  const weekend = parts.weekday === "Sat" || parts.weekday === "Sun";
  const [label, cls] = weekend ? ["休市", "closed"] : mins < 9 * 60 ? ["盤前", "pre"] : mins <= 13 * 60 + 30 ? ["盤中", "open"] : ["盤後", "post"];
  const el = $("#mktState");
  el.className = `mkt-state ${cls}`;
  el.lastElementChild.textContent = label;
}
tickClock();
setInterval(tickClock, 1000);

function renderAll() {
  const m = state.market;
  $("#sbDate").textContent = `${m.date} 盤後`;
  $("#sbCount").textContent = `${fmt(m.stocks.length, 0)} 檔`;
  $("#sbBars").textContent = `${state.kline.length} 根`;
  $("#sbGen").textContent = m.generated_at;
  const miss = m.missing || [];
  $("#sbWarn").hidden = !miss.length;
  $("#sbWarn").textContent = miss.length ? `⚠ 尚未更新：${miss.join("、")}` : "";
  $("#crumb").textContent = `${dateLabel(m.date)} 盤後`;
  $("#sideDate").textContent = m.date.replaceAll("-", "/");
  $("#sideGen").textContent = `更新於 ${m.generated_at}`;
  $("#footGen").textContent = ` 最後更新：${m.generated_at}（台北時間）。`;
  renderTicker();
  renderPulse();
  renderRadar();
  renderStats();
  renderKline();
  renderDist();
  renderInst();
  renderHeat();
  renderMovers();
  renderWatch();
  renderPortfolio();
  refreshStars();
  animateCounts();
  if (chipsWaiting) { chipsWaiting = false; ensureChips(true); }
}

// ---------- 數字滾動動畫 ----------
function animateCounts(root = document) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $$("[data-count]", root).forEach((el) => {
    const to = +el.dataset.count, d = +(el.dataset.dec || 0);
    if (reduce) { el.textContent = fmt(to, d); return; }
    const from = to * (+(el.dataset.from || 0.94));
    const t0 = performance.now(), dur = 1100;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
      el.textContent = fmt(from + (to - from) * e, d);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
const countSpan = (v, d = 0, from) => `<span data-count="${v}" data-dec="${d}"${from != null ? ` data-from="${from}"` : ""}>${fmt(v, d)}</span>`;

// ---------- 跑馬燈 ----------
function renderTicker() {
  const list = state.market.stocks.slice(0, 30);
  const item = (s) => `<span class="tk" data-code="${esc(s.code)}"><span class="tk-name">${esc(s.name)}</span>
    <span class="tk-px">${fmt(s.close)}</span><span class="tk-pct ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></span>`;
  const html = list.map(item).join("");
  $("#ticker").innerHTML = `<div class="ticker-track">${html}${html}</div>`;
  $$("#ticker .tk").forEach((t) => t.addEventListener("click", () => openStock(t.dataset.code)));
}

// ---------- 市場脈搏（英雄區） ----------
function areaChart(values, labels, { w = 800, h = 170, color = "var(--brand)" } = {}) {
  const lo = Math.min(...values), hi = Math.max(...values), pad = (hi - lo) * 0.12;
  const x = (i) => (i / (values.length - 1)) * (w * 0.975); // 右側留白給終點光點
  const y = (v) => 10 + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (h - 20);
  const pts = values.map((v, i) => [x(i), y(v)]);
  // 平滑曲線（Catmull-Rom → Bézier）
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  const hiI = values.indexOf(hi), loI = values.indexOf(lo);
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="加權指數近三個月走勢，高點 ${fmt(hi)}，低點 ${fmt(lo)}">
    <defs>
      <linearGradient id="pulseFill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#8b8dff" stop-opacity=".38"/><stop offset=".6" stop-color="#9b7dff" stop-opacity=".08"/><stop offset="1" stop-color="#9b7dff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="pulseLine" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#6f7cff"/><stop offset=".6" stop-color="#9b7dff"/><stop offset="1" stop-color="#d08bff"/>
      </linearGradient>
    </defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line x1="0" x2="${w}" y1="${h * f}" y2="${h * f}" style="stroke:var(--grid)" vector-effect="non-scaling-stroke"/>`).join("")}
    <path d="${d}L${last[0]},${h}L0,${h}Z" fill="url(#pulseFill)"/>
    <path d="${d}" fill="none" stroke="url(#pulseLine)" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
  </svg>
  <div style="position:absolute; left:${(last[0] / w) * 100}%; top:${last[1]}px; width:10px; height:10px; margin:-5px 0 0 -5px; border-radius:50%; background:#d08bff; box-shadow:0 0 0 4px rgba(208,139,255,.22), 0 0 18px #d08bff"></div>
  <div class="faint" style="position:absolute; left:${(hiI / (values.length - 1)) * 100}%; top:${y(hi) - 22}px; transform:translateX(-50%); font-size:12.5px; white-space:nowrap">高 ${fmt(hi, 0)} · ${labels[hiI].slice(5).replace("-", "/")}</div>
  <div class="faint" style="position:absolute; left:${(loI / (values.length - 1)) * 100}%; top:${y(lo) + 8}px; transform:translateX(-50%); font-size:12.5px; white-space:nowrap">低 ${fmt(lo, 0)} · ${labels[loI].slice(5).replace("-", "/")}</div>`;
}

function renderPulse() {
  const m = state.market, k = state.kline, tx = m.indices.taiex, last = k[k.length - 1];
  const view = k.slice(-63);
  const first = view[0];
  const pChg = ((last.c - first.c) / first.c) * 100;
  const y1 = k.slice(-248); // 約一年（248 個交易日）
  const yr = y1[0], yChg = ((last.c - yr.c) / yr.c) * 100;
  const hi52 = Math.max(...y1.map((d) => d.h)), lo52 = Math.min(...y1.map((d) => d.l));
  $("#pulse").innerHTML = `
    <div class="pulse-top">
      <div>
        <div class="eyebrow">市場脈搏 · 加權指數</div>
        <div class="pulse-index">
          <span class="big-num">${countSpan(tx.close, 2, 0.985)}</span>
          <span class="big-delta ${dirOf(tx.chg)}">${arrow(tx.chg)} ${signed(tx.chg)}<span class="pill ${dirOf(tx.chg)}">${signed(tx.pct)}%</span></span>
        </div>
      </div>
      <span class="range-chip">近 3 個月 <b class="${dirOf(pChg)}" style="margin-left:4px">${signed(pChg)}%</b></span>
    </div>
    <div class="pulse-meta">
      <span>開盤<b>${fmt(last.o)}</b></span><span>最高<b>${fmt(last.h)}</b></span><span>最低<b>${fmt(last.l)}</b></span>
      <span>近一年<b class="${dirOf(yChg)}">${signed(yChg)}%</b></span>
      <span>一年區間<b>${fmt(lo52, 0)} – ${fmt(hi52, 0)}</b></span>
    </div>
    <div class="pulse-chart">${areaChart(view.map((d) => d.c), view.map((d) => d.t))}</div>`;
}

// ---------- 法人潮汐雷達（本站招牌視覺） ----------
// 每個扇區＝一個產業（成交值前 16 大）。
//   內柱：三大法人買賣超（向外＝買超、向內＝賣超，長度依金額）
//   外環：產業成交值加權漲跌幅（顏色深淺）
//   掃描線：持續旋轉的雷達掃描效果
function radarSector(cx, cy, r1, r2, a1, a2) {
  const p = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const [x1, y1] = p(r1, a1), [x2, y2] = p(r2, a1), [x3, y3] = p(r2, a2), [x4, y4] = p(r1, a2);
  const large = a2 - a1 > Math.PI ? 1 : 0;
  const sw = r2 >= r1 ? 1 : 0;
  return `M${x1.toFixed(2)},${y1.toFixed(2)} L${x2.toFixed(2)},${y2.toFixed(2)} A${r2},${r2} 0 ${large} ${sw ? 1 : 1} ${x3.toFixed(2)},${y3.toFixed(2)} L${x4.toFixed(2)},${y4.toFixed(2)} A${r1},${r1} 0 ${large} 0 ${x1.toFixed(2)},${y1.toFixed(2)} Z`;
}

function renderRadar() {
  const m = state.market;
  const inds = m.industries.slice(0, 16);
  const n = inds.length;
  const S = 440, cx = S / 2, cy = S / 2;
  const R0 = 104, RMAX = 64, RIN = 52, RING1 = 178, RING2 = 190;
  const maxAbs = Math.max(...inds.map((d) => Math.abs(d.inst)), 1);
  const slice = (Math.PI * 2) / n, gap = slice * 0.2;
  const len = (v) => (Math.sqrt(Math.abs(v) / maxAbs)) * (v >= 0 ? RMAX : RIN); // 開根號讓小金額也看得見

  const P = [];
  // 背景環與輻射線
  [R0 - RIN, R0, R0 + RMAX / 2, R0 + RMAX, RING1 - 6].forEach((r, i) =>
    P.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" style="stroke:${i === 1 ? "var(--axis)" : "var(--grid)"}" stroke-width="${i === 1 ? 1.2 : 1}"/>`));
  inds.forEach((_, i) => {
    const a = i * slice;
    P.push(`<line x1="${cx + (R0 - RIN) * Math.sin(a)}" y1="${cy - (R0 - RIN) * Math.cos(a)}" x2="${cx + RING2 * Math.sin(a)}" y2="${cy - RING2 * Math.cos(a)}" style="stroke:var(--grid)"/>`);
  });
  inds.forEach((d, i) => {
    const a1 = i * slice + gap / 2, a2 = (i + 1) * slice - gap / 2, mid = (a1 + a2) / 2;
    // 外環：漲跌幅
    P.push(`<path d="${radarSector(cx, cy, RING1, RING2, a1, a2)}" style="fill:${heatColor(d.pct)}" class="rd-ring"/>`);
    // 內柱：法人買賣超
    const L = len(d.inst), dir = d.inst >= 0 ? "up" : "down";
    const r2 = d.inst >= 0 ? R0 + L : R0 - L;
    P.push(`<path d="${radarSector(cx, cy, R0, r2, a1 + slice * 0.08, a2 - slice * 0.08)}" style="fill:var(--${dir}); filter:drop-shadow(0 0 6px var(--${dir}-glow))" class="rd-bar" opacity=".92"/>`);
    // 標籤
    const lr = RING2 + 16, lx = cx + lr * Math.sin(mid), ly = cy - lr * Math.cos(mid);
    const anchor = Math.abs(Math.sin(mid)) < 0.2 ? "middle" : Math.sin(mid) > 0 ? "start" : "end";
    P.push(`<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" class="rd-label">${esc(d.name.length > 5 ? d.name.slice(0, 5) : d.name)}</text>`);
    // 熱區
    P.push(`<path d="${radarSector(cx, cy, R0 - RIN, RING2 + 4, i * slice, (i + 1) * slice)}" fill="transparent" class="rd-hit" data-i="${i}" tabindex="0" role="button" aria-label="${esc(d.name)}：法人${d.inst >= 0 ? "買超" : "賣超"} ${fmt(Math.abs(d.inst), 1)} 億，漲跌 ${signed(d.pct)}%"/>`);
  });

  const totInst = m.institutional.total + (m.institutional_tpex?.inst ?? 0);
  const buyN = inds.filter((d) => d.inst > 0).length;
  const top = [...inds].sort((a, b) => b.inst - a.inst);
  $("#tide").innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px">
      <div>
        <div class="eyebrow">法人潮汐雷達 · INSTITUTIONAL TIDE</div>
        <div class="card-sub" style="margin-top:4px">法人資金今天流向哪些產業</div>
      </div>
      <button class="info-btn" id="tideInfo" aria-label="雷達圖說明">?</button>
    </div>
    <div class="radar">
      <div class="radar-sweep" aria-hidden="true"></div>
      <svg viewBox="0 0 ${S} ${S}" role="img" aria-label="法人潮汐雷達：${n} 個產業的法人買賣超與漲跌幅">${P.join("")}</svg>
      <div class="radar-center">
        <div class="eyebrow" style="font-size:11.5px">法人合計</div>
        <div class="radar-num ${dirOf(totInst)}">${signed(totInst, 0)}</div>
        <div class="faint" style="font-size:12.5px">億元 · 上市＋上櫃</div>
      </div>
    </div>
    <div class="radar-legend">
      <span><i style="background:var(--up)"></i>向外：法人買超</span>
      <span><i style="background:var(--down)"></i>向內：法人賣超</span>
      <span><i style="background:linear-gradient(90deg,var(--heat-dn-3),var(--heat-flat),var(--heat-up-3))"></i>外環：漲跌幅</span>
    </div>
    <div class="radar-insight">
      <div><span class="faint">買超產業</span><b>${buyN}<small>/${n}</small></b></div>
      <div><span class="faint">最大流入</span><b class="up">${esc(top[0].name)}</b><small class="up">${signed(top[0].inst, 1)} 億</small></div>
      <div><span class="faint">最大流出</span><b class="down">${esc(top[n - 1].name)}</b><small class="down">${signed(top[n - 1].inst, 1)} 億</small></div>
    </div>`;

  $$("#tide .rd-hit").forEach((el) => {
    const d = inds[+el.dataset.i];
    const tipHtml = () => `<div class="tt-title">${esc(d.name)}</div>
      <div class="tt-row">法人合計 <b class="${dirOf(d.inst)}">${arrow(d.inst)} ${signed(d.inst, 1)} 億</b></div>
      <div class="tt-row">外資 <b class="${dirOf(d.fi)}">${signed(d.fi, 1)} 億</b></div>
      <div class="tt-row">投信 <b class="${dirOf(d.it)}">${signed(d.it, 1)} 億</b></div>
      <div class="tt-row">漲跌幅 <b class="${dirOf(d.pct)}">${pctTxt(d.pct)}</b></div>
      <div class="tt-row">成交值 <b>${fmt(d.value, 0)} 億</b></div>`;
    el.addEventListener("mousemove", (e) => { showTip(tipHtml(), e.clientX, e.clientY); el.classList.add("on"); });
    el.addEventListener("mouseleave", () => { hideTip(); el.classList.remove("on"); });
    el.addEventListener("click", () => { hideTip(); openIndustry(d.name); });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openIndustry(d.name); } });
  });
  $("#tideInfo").addEventListener("mousemove", (e) => showTip(`<div class="tt-title">怎麼看這張雷達？</div>
    <div class="tt-row">每個扇區是一個產業（成交值前 16 大）</div>
    <div class="tt-row">中間柱子：三大法人買賣超，向外買、向內賣</div>
    <div class="tt-row">外環顏色：產業成交值加權漲跌幅</div>
    <div class="tt-row">法人金額＝個股買賣超股數 × 收盤價（估算）</div>`, e.clientX, e.clientY));
  $("#tideInfo").addEventListener("mouseleave", hideTip);
}

// ---------- 統計磚 ----------
const ICONS = {
  otc: '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>',
  value: '<rect x="3" y="12" width="4" height="9" rx="1"/><rect x="10" y="7" width="4" height="14" rx="1"/><rect x="17" y="3" width="4" height="18" rx="1"/>',
  breadth: '<path d="M12 3v18"/><path d="M5 8l-3 4 3 4"/><path d="M19 8l3 4-3 4"/>',
  inst: '<path d="M3 21h18"/><path d="M5 21V10l7-5 7 5v11"/><path d="M9 21v-6h6v6"/>',
  margin: '<rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10h20"/><path d="M6 15h4"/>',
};
const icon = (k) => `<span class="stat-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg></span>`;

function renderStats() {
  const m = state.market, tp = m.indices.tpex, t = m.turnover, b = m.breadth.stocks, inst = m.institutional, mg = m.margin;
  const volChg = t.prev_twse ? ((t.twse - t.prev_twse) / t.prev_twse) * 100 : null;
  const lu = (m.breadth.twse?.limit_up ?? 0) + (m.breadth.tpex?.limit_up ?? 0);
  const ld = (m.breadth.twse?.limit_down ?? 0) + (m.breadth.tpex?.limit_down ?? 0);
  const pu = (b.up / b.total) * 100, pd = (b.down / b.total) * 100, pf = 100 - pu - pd;
  const top10 = m.stocks.slice(0, 10).reduce((s, x) => s + x.value, 0);
  const allV = m.stocks.reduce((s, x) => s + x.value, 0);
  const card = (i, html) => `<div class="card stat hud reveal" style="--d:${120 + i * 60}ms">${html}</div>`;
  $("#stats").innerHTML = [
    card(0, `<div class="stat-label">${icon("otc")}櫃買指數</div>
      <div class="stat-value">${countSpan(tp.close, 2)}</div>
      <div class="stat-delta ${dirOf(tp.chg)}">${arrow(tp.chg)} ${signed(tp.chg)}<span class="pill ${dirOf(tp.chg)}">${signed(tp.pct)}%</span></div>
      <div class="stat-foot"><span>上櫃成交值 <b>${fmt(t.tpex, 0)} 億</b></span></div>`),
    card(1, `<div class="stat-label">${icon("value")}全市場成交值</div>
      <div class="stat-value">${countSpan(t.total, 0)}<small>億</small></div>
      <div class="stat-delta muted">${volChg == null ? "" : `上市較前日 <span class="pill flat">${arrow(volChg)} ${signed(volChg, 1)}%</span>`}</div>
      <div class="stat-foot"><span>前十大集中度 <b>${fmt((top10 / allV) * 100, 1)}%</b></span></div>`),
    card(2, `<div class="stat-label">${icon("breadth")}市場寬度 <span class="faint">· ${fmt(b.total, 0)} 檔</span></div>
      <div class="stat-value"><span class="up">${countSpan(b.up)}</span><small>漲</small> <span class="faint" style="font-weight:300">/</span> <span class="down">${countSpan(b.down)}</span><small>跌</small></div>
      <div class="ad-bar" role="img" aria-label="上漲 ${pu.toFixed(1)}%、平盤 ${pf.toFixed(1)}%、下跌 ${pd.toFixed(1)}%">
        <span style="width:${pu}%; background:var(--up)"></span><span style="width:${pf}%; background:var(--flat)"></span><span style="width:${pd}%; background:var(--down)"></span></div>
      <div class="ad-legend"><span class="up">▲ ${pu.toFixed(1)}%</span><span class="faint">平 ${fmt(b.flat, 0)}</span><span class="down">▼ ${pd.toFixed(1)}%</span></div>
      <div class="stat-foot"><span>漲停 <b class="up">${lu}</b></span><span>跌停 <b class="down">${ld}</b></span></div>`),
    card(3, `<div class="stat-label">${icon("inst")}三大法人 <span class="faint">· 上市</span></div>
      <div class="stat-value ${dirOf(inst.total)}">${inst.total < 0 ? "−" : "+"}${countSpan(Math.abs(inst.total), 1)}<small>億</small></div>
      <div class="stat-delta ${dirOf(inst.total)}">${arrow(inst.total)} ${inst.total >= 0 ? "買超" : "賣超"}</div>
      <div class="stat-foot"><span>外資 <b class="${dirOf(inst.foreign)}">${signed(inst.foreign, 0)}</b></span><span>投信 <b class="${dirOf(inst.trust)}">${signed(inst.trust, 0)}</b></span><span>自營 <b class="${dirOf(inst.dealer)}">${signed(inst.dealer, 0)}</b></span></div>`),
    mg ? card(4, `<div class="stat-label">${icon("margin")}融資餘額 <span class="faint">· 上市</span></div>
      <div class="stat-value">${countSpan(mg.margin_amt, 0)}<small>億</small></div>
      <div class="stat-delta ${dirOf(mg.margin_chg)}">${arrow(mg.margin_chg)} ${signed(mg.margin_chg, 1)} 億</div>
      <div class="stat-foot"><span>融券 <b>${fmt(mg.short_lots, 0)} 張</b></span><span class="${dirOf(mg.short_chg)}">${signed(mg.short_chg, 0)}</span></div>`) : "",
  ].join("");
}

// ---------- K 線（專業版：滾輪縮放、拖曳平移、技術指標、導覽列） ----------
function movingAvg(data, n) {
  const out = new Array(data.length).fill(null);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i].c;
    if (i >= n) sum -= data[i - n].c;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}
function ema(arr, n) {
  const k = 2 / (n + 1), out = [];
  arr.forEach((v, i) => out.push(i ? v * k + out[i - 1] * (1 - k) : v));
  return out;
}
function calcIndicators(d) {
  // KD(9,3,3)
  const K = [], D = [];
  d.forEach((x, i) => {
    const w = d.slice(Math.max(0, i - 8), i + 1);
    const lo = Math.min(...w.map((y) => y.l)), hi = Math.max(...w.map((y) => y.h));
    const rsv = hi === lo ? 50 : ((x.c - lo) / (hi - lo)) * 100;
    K.push((i ? K[i - 1] : 50) * (2 / 3) + rsv / 3);
    D.push((i ? D[i - 1] : 50) * (2 / 3) + K[i] / 3);
  });
  // RSI（Wilder）
  const rsi = (n) => {
    const out = [null]; let ag = 0, al = 0;
    for (let i = 1; i < d.length; i++) {
      const ch = d[i].c - d[i - 1].c, g = Math.max(ch, 0), l = Math.max(-ch, 0);
      if (i <= n) { ag += g / n; al += l / n; out.push(i < n ? null : al === 0 ? 100 : 100 - 100 / (1 + ag / al)); }
      else { ag = (ag * (n - 1) + g) / n; al = (al * (n - 1) + l) / n; out.push(al === 0 ? 100 : 100 - 100 / (1 + ag / al)); }
    }
    return out;
  };
  // MACD(12,26,9)
  const closes = d.map((x) => x.c);
  const e12 = ema(closes, 12), e26 = ema(closes, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const sig = ema(dif, 9);
  return { K, D, rsi6: rsi(6), rsi12: rsi(12), dif, sig, osc: dif.map((v, i) => v - sig[i]),
           ma: [movingAvg(d, 5), movingAvg(d, 10), movingAvg(d, 20), movingAvg(d, 60)] };
}

function niceTicks(lo, hi, count = 5) {
  const raw = (hi - lo) / count || 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 2.25 ? 2 : norm < 3.5 ? 2.5 : norm < 7.5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(v);
  return ticks;
}
const RANGE_BARS = { "3M": 63, "6M": 126, "1Y": 248, "2Y": 99999 };

const KL = { ind: null, win: null, sub: "KD", hover: null };
function setRangeWindow() {
  const n = state.kline.length;
  const len = Math.min(n, RANGE_BARS[state.range] || 126);
  KL.win = { s: n - len, e: n }; // [s, e)
}

function klineLegendHtml(i) {
  const all = state.kline, I = KL.ind, d = all[i], prev = all[i - 1];
  const chg = prev ? d.c - prev.c : 0, pct = prev ? (chg / prev.c) * 100 : 0;
  const cls = dirOf(chg);
  const ma = (k, name, v) => `<span><i class="lg-swatch" style="background:var(--${k})"></i>${name} <b>${fmt(v)}</b></span>`;
  return `<span class="mono">${d.t.replaceAll("-", "/")}</span>
    <span>開 <b>${fmt(d.o)}</b></span><span>高 <b>${fmt(d.h)}</b></span><span>低 <b>${fmt(d.l)}</b></span><span>收 <b class="${cls}">${fmt(d.c)}</b></span>
    <span class="${cls}">${arrow(chg)} ${signed(chg)}（${signed(pct)}%）</span><span>量 <b>${fmt(d.v, 0)} 億</b></span>
    ${ma("ma5", "MA5", I.ma[0][i])}${ma("ma10", "MA10", I.ma[1][i])}${ma("ma20", "MA20", I.ma[2][i])}${ma("ma60", "MA60", I.ma[3][i])}`;
}

function subLegend(i) {
  const I = KL.ind;
  if (KL.sub === "KD") return `KD(9,3,3)　<span style="color:var(--ma5)">K ${fmt(I.K[i])}</span>　<span style="color:var(--ma10)">D ${fmt(I.D[i])}</span>`;
  if (KL.sub === "RSI") return `RSI　<span style="color:var(--ma5)">RSI6 ${fmt(I.rsi6[i])}</span>　<span style="color:var(--ma10)">RSI12 ${fmt(I.rsi12[i])}</span>`;
  return `MACD(12,26,9)　<span style="color:var(--ma5)">DIF ${fmt(I.dif[i])}</span>　<span style="color:var(--ma10)">MACD ${fmt(I.sig[i])}</span>　<span class="${dirOf(I.osc[i])}">OSC ${fmt(I.osc[i])}</span>`;
}

function renderKline() {
  const wrap = $("#klineWrap");
  const all = state.kline;
  if (!KL.ind) KL.ind = calcIndicators(all);
  if (!KL.win) setRangeWindow();
  const I = KL.ind, { s: start, e: end } = KL.win;
  const view = all.slice(start, end);

  if (state.klineView === "table") {
    $("#klineLegend").innerHTML = "";
    const rows = view.slice().reverse().map((d, j) => {
      const i = end - 1 - j, prev = all[i - 1];
      const chg = prev ? d.c - prev.c : 0, pct = prev ? (chg / prev.c) * 100 : 0;
      return `<tr><td class="left mono">${d.t.replaceAll("-", "/")}</td><td>${fmt(d.o)}</td><td>${fmt(d.h)}</td><td>${fmt(d.l)}</td>
        <td class="${dirOf(chg)}">${fmt(d.c)}</td><td class="${dirOf(chg)}">${arrow(chg)} ${signed(chg)}</td><td class="${dirOf(chg)}">${signed(pct)}%</td>
        <td>${fmt(d.v, 0)}</td><td>${fmt(I.K[i], 1)}／${fmt(I.D[i], 1)}</td><td>${fmt(I.rsi6[i], 1)}</td><td class="${dirOf(I.osc[i])}">${fmt(I.osc[i], 1)}</td>
        <td class="left pin-note-cell">${pins.filter((p) => p.anchor?.t === d.t).map((p) => `<span class="pin-note" style="--pc:${pinColor(p.color)}" title="${esc(p.text)}">${esc(p.text.split("\n")[0].slice(0, 18))}</span>`).join("")}</td></tr>`;
    }).join("");
    wrap.innerHTML = `<div class="table-wrap" style="max-height:520px; padding-right:12px"><table class="data">
      <thead><tr><th class="left">日期</th><th>開盤</th><th>最高</th><th>最低</th><th>收盤</th><th>漲跌</th><th>漲跌幅</th><th>成交金額（億）</th><th>K／D</th><th>RSI6</th><th>OSC</th><th class="left">標註</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
    KL.geo = null;
    renderPins();
    return;
  }

  const W = Math.max(320, wrap.clientWidth - 30);
  const padR = 70, pTop = 6, pH = 290, g1 = 14, vH = 60, g2 = 22, sH = 86, axH = 22, navH = 34;
  const vTop = pTop + pH + g1, sTop = vTop + vH + g2, axY = sTop + sH, navTop = axY + axH + 6;
  const H = navTop + navH;
  const plotW = W - padR;
  const n = view.length, step = plotW / n;
  const bw = Math.max(1, Math.min(14, step * 0.64));
  const xc = (j) => j * step + step / 2;

  let lo = Infinity, hi = -Infinity, vmax = 0;
  for (let i = start; i < end; i++) {
    const d = all[i];
    lo = Math.min(lo, d.l); hi = Math.max(hi, d.h); vmax = Math.max(vmax, d.v);
    I.ma.forEach((m) => { if (m[i] != null) { lo = Math.min(lo, m[i]); hi = Math.max(hi, m[i]); } });
  }
  const pad = (hi - lo) * 0.06, yMin = lo - pad, yMax = hi + pad;
  const y = (v) => pTop + ((yMax - v) / (yMax - yMin)) * pH;
  const yv = (v) => vTop + vH - (v / vmax) * vH;

  // 副圖刻度
  let sMin, sMax, sSeries;
  if (KL.sub === "MACD") {
    let m = 0; for (let i = start; i < end; i++) m = Math.max(m, Math.abs(I.dif[i]), Math.abs(I.sig[i]), Math.abs(I.osc[i]));
    sMin = -m * 1.1; sMax = m * 1.1;
  } else { sMin = 0; sMax = 100; }
  const ys = (v) => sTop + ((sMax - v) / (sMax - sMin)) * sH;

  const P = [];
  // 區塊背景
  [[pTop, pH], [vTop, vH], [sTop, sH]].forEach(([t, h]) => P.push(`<rect x="0" y="${t}" width="${plotW}" height="${h}" style="fill:var(--inset)" rx="6"/>`));
  for (const t of niceTicks(yMin, yMax, 6)) {
    const yy = y(t).toFixed(1);
    P.push(`<line x1="0" x2="${plotW}" y1="${yy}" y2="${yy}" style="stroke:var(--grid)"/>`);
    P.push(`<text x="${plotW + 8}" y="${+yy + 4}" class="axis-t">${fmt(t, 0)}</text>`);
  }
  P.push(`<text x="${plotW + 8}" y="${vTop + 10}" class="axis-t">${fmt(vmax, 0)}</text>`);
  // 副圖參考線
  (KL.sub === "MACD" ? [0] : [20, 50, 80]).forEach((v) => {
    P.push(`<line x1="0" x2="${plotW}" y1="${ys(v)}" y2="${ys(v)}" style="stroke:var(--grid)"/>`);
    P.push(`<text x="${plotW + 8}" y="${ys(v) + 4}" class="axis-t">${v}</text>`);
  });
  // 時間刻度
  let lastX = -999, lastKey = null;
  const spanDays = n;
  view.forEach((d, j) => {
    const key = spanDays > 300 ? d.t.slice(0, 7) : d.t.slice(0, 7);
    if (key !== lastKey) {
      const x = xc(j);
      if (lastKey !== null && x - lastX > 52) {
        const [yy, mm] = d.t.split("-");
        if (spanDays > 300 && +mm % 3 !== 1) { lastKey = key; return; }
        P.push(`<line x1="${x}" x2="${x}" y1="${pTop}" y2="${sTop + sH}" style="stroke:var(--grid)"/>`);
        P.push(`<text x="${x}" y="${axY + 15}" text-anchor="middle" class="axis-t">${mm === "01" ? yy : `${+mm}月`}</text>`);
        lastX = x;
      }
      lastKey = key;
    }
  });
  // 成交量
  view.forEach((d, j) => {
    const i = start + j, prev = all[i - 1];
    const dir = !prev ? "flat" : d.c >= prev.c ? "up" : "down", top = yv(d.v);
    P.push(`<rect x="${(xc(j) - bw / 2).toFixed(2)}" y="${top.toFixed(1)}" width="${bw.toFixed(2)}" height="${(vTop + vH - top).toFixed(1)}" style="fill:var(--${dir})" opacity=".42" rx="${bw > 4 ? 1.2 : 0}"/>`);
  });
  // K 棒
  view.forEach((d, j) => {
    const dir = d.c >= d.o ? "up" : "down", x = xc(j);
    const top = y(Math.max(d.o, d.c)), bot = y(Math.min(d.o, d.c));
    P.push(`<line x1="${x.toFixed(2)}" x2="${x.toFixed(2)}" y1="${y(d.h).toFixed(1)}" y2="${y(d.l).toFixed(1)}" style="stroke:var(--${dir})" stroke-width="1"/>`);
    P.push(`<rect x="${(x - bw / 2).toFixed(2)}" y="${top.toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(1, bot - top).toFixed(1)}" style="fill:var(--${dir})" rx="${bw > 5 ? 1.2 : 0}"/>`);
  });
  // 均線
  const line = (arr, yf, color, w = 1.5) => {
    let p = "";
    for (let j = 0; j < n; j++) { const v = arr[start + j]; if (v == null) continue; p += `${p ? "L" : "M"}${xc(j).toFixed(1)},${yf(v).toFixed(1)}`; }
    return `<path d="${p}" fill="none" style="stroke:var(--${color})" stroke-width="${w}" stroke-linejoin="round"/>`;
  };
  P.push(line(I.ma[0], y, "ma5"), line(I.ma[1], y, "ma10"), line(I.ma[2], y, "ma20"), line(I.ma[3], y, "ma60", 1.2));
  // 副圖
  if (KL.sub === "KD") P.push(line(I.K, ys, "ma5"), line(I.D, ys, "ma10"));
  else if (KL.sub === "RSI") P.push(line(I.rsi6, ys, "ma5"), line(I.rsi12, ys, "ma10"));
  else {
    view.forEach((d, j) => {
      const v = I.osc[start + j], y0 = ys(0), y1 = ys(v);
      P.push(`<rect x="${(xc(j) - bw / 2).toFixed(2)}" y="${Math.min(y0, y1).toFixed(1)}" width="${bw.toFixed(2)}" height="${Math.max(0.5, Math.abs(y1 - y0)).toFixed(1)}" style="fill:var(--${v >= 0 ? "up" : "down"})" opacity=".6"/>`);
    });
    P.push(line(I.dif, ys, "ma5"), line(I.sig, ys, "ma10"));
  }
  // 區間最高、最低標註
  let hiJ = 0, loJ = 0;
  view.forEach((d, j) => { if (d.h > view[hiJ].h) hiJ = j; if (d.l < view[loJ].l) loJ = j; });
  const note = (j, v, above) => {
    const x = xc(j), yy = y(v) + (above ? -8 : 16), anchor = x > plotW * 0.8 ? "end" : x < plotW * 0.2 ? "start" : "middle";
    return `<text x="${x}" y="${yy}" text-anchor="${anchor}" class="axis-t" style="fill:var(--text-2)">${above ? "▾ " : "▴ "}${fmt(v)}</text>`;
  };
  P.push(note(hiJ, view[hiJ].h, true), note(loJ, view[loJ].l, false));
  // 最新價
  if (end === all.length) {
    const lastC = all[end - 1].c, lastDir = dirOf(lastC - all[end - 2].c);
    P.push(`<line x1="0" x2="${plotW}" y1="${y(lastC)}" y2="${y(lastC)}" style="stroke:var(--${lastDir})" opacity=".55"/>`);
    P.push(`<rect x="${plotW + 2}" y="${y(lastC) - 10}" width="${padR - 4}" height="20" rx="5" style="fill:var(--${lastDir}); filter:drop-shadow(0 0 8px var(--${lastDir}-glow))"/>`);
    P.push(`<text x="${plotW + padR / 2}" y="${y(lastC) + 4}" text-anchor="middle" fill="#fff" font-size="12.5" font-weight="700" class="mono">${fmt(lastC, 0)}</text>`);
  }
  // 副圖標籤
  P.push(`<foreignObject x="6" y="${sTop + 2}" width="${plotW - 12}" height="18"><div class="sub-legend" id="subLegend">${subLegend(end - 1)}</div></foreignObject>`);

  // 導覽列（完整歷史＋目前視窗）
  const N = all.length, nx = (i) => (i / (N - 1)) * plotW;
  const nLo = Math.min(...all.map((d) => d.c)), nHi = Math.max(...all.map((d) => d.c));
  const ny = (v) => navTop + 4 + (1 - (v - nLo) / (nHi - nLo)) * (navH - 8);
  const navPath = all.map((d, i) => `${i ? "L" : "M"}${nx(i).toFixed(1)},${ny(d.c).toFixed(1)}`).join("");
  const wx0 = nx(start), wx1 = nx(end - 1);
  P.push(`<g id="nav" style="cursor:grab">
    <rect x="0" y="${navTop}" width="${plotW}" height="${navH}" rx="6" style="fill:var(--inset)"/>
    <path d="${navPath}L${plotW},${navTop + navH}L0,${navTop + navH}Z" style="fill:var(--brand-soft)"/>
    <path d="${navPath}" fill="none" style="stroke:var(--brand)" stroke-width="1" opacity=".8"/>
    <rect x="${wx0}" y="${navTop}" width="${Math.max(6, wx1 - wx0)}" height="${navH}" rx="5" style="fill:var(--brand-soft); stroke:var(--brand)" stroke-width="1.2"/>
    <rect x="${wx0 - 2}" y="${navTop + navH / 2 - 7}" width="4" height="14" rx="2" style="fill:var(--brand)"/>
    <rect x="${Math.max(wx0 + 6, wx1) - 2}" y="${navTop + navH / 2 - 7}" width="4" height="14" rx="2" style="fill:var(--brand)"/>
  </g>`);
  P.push(`<text x="${plotW + 8}" y="${navTop + navH / 2 + 4}" class="axis-t">${n} 日</text>`);
  if (!KL.idx) KL.idx = new Map(all.map((d, i) => [d.t, i]));
  pins.filter((p) => p.anchor).forEach((p) => {
    const i = KL.idx.get(p.anchor.t);
    if (i != null) P.push(`<circle cx="${nx(i).toFixed(1)}" cy="${navTop + 6}" r="3.2" style="fill:${pinColor(p.color)}; filter:drop-shadow(0 0 3px ${pinColor(p.color)})" pointer-events="none"/>`);
  });

  // 十字線
  P.push(`<g id="xh" style="display:none; pointer-events:none">
    <line id="xhV" y1="${pTop}" y2="${sTop + sH}" style="stroke:var(--text-3)" stroke-width="1"/>
    <line id="xhH" x1="0" x2="${plotW}" style="stroke:var(--text-3)" stroke-width="1"/>
    <rect id="xhTagBg" x="${plotW + 2}" width="${padR - 4}" height="20" rx="5" style="fill:var(--card-solid); stroke:var(--brand)"/>
    <text id="xhTag" x="${plotW + padR / 2}" text-anchor="middle" font-size="12.5" font-weight="600" class="mono" style="fill:var(--text-1)"></text>
    <rect id="xhDateBg" y="${axY + 1}" width="84" height="19" rx="5" style="fill:var(--brand)"/>
    <text id="xhDate" y="${axY + 14.5}" text-anchor="middle" font-size="12.5" font-weight="600" fill="#fff" class="mono"></text>
  </g>`);
  P.push(`<rect id="xhHit" x="0" y="0" width="${plotW}" height="${sTop + sH}" fill="transparent" style="cursor:crosshair"/>`);

  const first = view[0], last = view[n - 1];
  const periodChg = ((last.c - first.c) / first.c) * 100;
  wrap.innerHTML = `<svg id="klineSvg" viewBox="0 0 ${W} ${H}" height="${H}" tabindex="0" role="img"
    aria-label="加權指數日K線，${first.t} 至 ${last.t}，期間${periodChg >= 0 ? "上漲" : "下跌"} ${Math.abs(periodChg).toFixed(2)}%。滾輪縮放、拖曳平移、雙擊重設，方向鍵逐日檢視。">${P.join("")}</svg>
    <div class="kline-hint"><span>⌖ 滾輪縮放</span><span>⇆ 拖曳平移</span><span>⟲ 雙擊重設</span><span>← → 逐日檢視</span><span>▭ 下方導覽列可拖曳</span></div>`;

  KL.geo = { start, end, W, H, plotW, step, yMin, yMax, pTop, pH, subBottom: sTop + sH };
  const legend = $("#klineLegend");
  legend.innerHTML = klineLegendHtml(end - 1);
  const svg = $("#klineSvg"), xh = $("#xh", svg);

  // ---- 互動 ----
  const toX = (clientX) => { const r = svg.getBoundingClientRect(); return ((clientX - r.left) / r.width) * W; };
  const show = (j, cx, cy) => {
    j = Math.max(0, Math.min(n - 1, j));
    KL.hover = j;
    const i = start + j, d = all[i], x = xc(j), yy = y(d.c);
    xh.style.display = "";
    const set = (id, a, v) => $(id, svg).setAttribute(a, v);
    set("#xhV", "x1", x); set("#xhV", "x2", x); set("#xhH", "y1", yy); set("#xhH", "y2", yy);
    set("#xhTagBg", "y", yy - 10); set("#xhTag", "y", yy + 4); $("#xhTag", svg).textContent = fmt(d.c, 0);
    const dx = Math.max(42, Math.min(plotW - 42, x));
    set("#xhDateBg", "x", dx - 42); set("#xhDate", "x", dx); $("#xhDate", svg).textContent = d.t.replaceAll("-", "/");
    legend.innerHTML = klineLegendHtml(i);
    $("#subLegend").innerHTML = subLegend(i);
    if (cx != null) {
      const prev = all[i - 1], chg = prev ? d.c - prev.c : 0, pct = prev ? (chg / prev.c) * 100 : 0;
      showTip(`<div class="tt-title">${dateLabel(d.t)}</div>
        <div class="tt-row">收盤 <b class="${dirOf(chg)}">${fmt(d.c)}</b></div>
        <div class="tt-row">漲跌 <b class="${dirOf(chg)}">${arrow(chg)} ${signed(chg)}（${signed(pct)}%）</b></div>
        <div class="tt-row">開／高／低 <b>${fmt(d.o, 0)}／${fmt(d.h, 0)}／${fmt(d.l, 0)}</b></div>
        <div class="tt-row">成交金額 <b>${fmt(d.v, 0)} 億</b></div>
        <div class="tt-row">K／D <b>${fmt(I.K[i], 1)}／${fmt(I.D[i], 1)}</b></div>`, cx, cy);
    }
  };
  const hide = () => { xh.style.display = "none"; hideTip(); KL.hover = null; legend.innerHTML = klineLegendHtml(end - 1); const sl = $("#subLegend"); if (sl) sl.innerHTML = subLegend(end - 1); };
  const hit = $("#xhHit", svg);

  // 縮放：以游標位置為中心
  const zoom = (factor, anchorFrac) => {
    const N = all.length, len = end - start;
    const newLen = Math.round(Math.max(20, Math.min(N, len * factor)));
    if (newLen === len) return;
    const anchor = start + anchorFrac * len;
    let s = Math.round(anchor - anchorFrac * newLen);
    s = Math.max(0, Math.min(N - newLen, s));
    KL.win = { s, e: s + newLen };
    syncRangeButtons();
    renderKline();
  };
  svg.addEventListener("wheel", (e) => {
    if (e.target.closest("#nav")) return;
    e.preventDefault();
    const fx = Math.max(0, Math.min(1, toX(e.clientX) / plotW));
    zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, fx);
  }, { passive: false });

  // 拖曳平移（監聽掛在 window，重繪 SVG 也不會中斷）
  hit.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    hideTip();
    const pxPerBar = svg.getBoundingClientRect().width / n;
    const d0 = { x: e.clientX, s: start, len: end - start };
    document.body.classList.add("grabbing");
    const mv = (ev) => {
      const bars = Math.round((d0.x - ev.clientX) / pxPerBar);
      const s = Math.max(0, Math.min(all.length - d0.len, d0.s + bars));
      if (s !== KL.win.s) { KL.win = { s, e: s + d0.len }; syncRangeButtons(); renderKline(); }
    };
    const up = () => { document.body.classList.remove("grabbing"); removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  });
  hit.addEventListener("pointermove", (e) => {
    if (document.body.classList.contains("grabbing")) return;
    show(Math.floor(toX(e.clientX) / step), e.clientX, e.clientY);
  });
  hit.addEventListener("mouseleave", () => { if (!document.body.classList.contains("grabbing")) hide(); });
  hit.addEventListener("dblclick", () => { setRangeWindow(); syncRangeButtons(); renderKline(); });

  // 導覽列：點擊或拖曳移動視窗
  const nav = $("#nav", svg);
  const moveTo = (clientX) => {
    const N = all.length, len = end - start;
    const c = Math.round((toX(clientX) / plotW) * (N - 1));
    const s = Math.max(0, Math.min(N - len, c - Math.floor(len / 2)));
    if (s !== KL.win.s) { KL.win = { s, e: s + len }; syncRangeButtons(); renderKline(); }
  };
  nav.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    moveTo(e.clientX);
    const mv = (ev) => {
      const r = $("#klineSvg").getBoundingClientRect(), len = KL.win.e - KL.win.s, N = all.length;
      const c = Math.round((((ev.clientX - r.left) / r.width) * W / plotW) * (N - 1));
      const s = Math.max(0, Math.min(N - len, c - Math.floor(len / 2)));
      if (s !== KL.win.s) { KL.win = { s, e: s + len }; syncRangeButtons(); renderKline(); }
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  });

  // 鍵盤
  svg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      show((KL.hover ?? n - 1) + (e.key === "ArrowLeft" ? -1 : 1));
    } else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoom(1 / 1.25, 0.5); svg.focus(); }
    else if (e.key === "-") { e.preventDefault(); zoom(1.25, 0.5); svg.focus(); }
    else if (e.key === "Escape") hide();
  });
  svg.addEventListener("blur", hide);
  renderPins();
}

function syncRangeButtons() {
  const len = KL.win.e - KL.win.s, N = state.kline.length;
  $$("#rangeSeg button").forEach((b) => {
    const want = Math.min(N, RANGE_BARS[b.dataset.range]);
    b.setAttribute("aria-pressed", len === want && KL.win.e === N);
  });
}

$("#rangeSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.range = b.dataset.range;
  setRangeWindow(); syncRangeButtons();
  renderKline();
});
$("#subSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  KL.sub = b.dataset.sub;
  $$("#subSeg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  renderKline();
});
$("#klineView").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.klineView = b.dataset.view;
  $$("#klineView button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  renderKline();
});

// ---------- 漲跌分布 ----------
// 同一色相、依幅度加深（越接近平盤越淡），漲跌停加上光暈
const mixc = (v, p) => `color-mix(in srgb, var(--${v}) ${p}%, transparent)`;
const DIST_COLORS = [
  "var(--down); box-shadow:0 0 16px var(--down-glow)", mixc("down", 85), mixc("down", 62), mixc("down", 42), "var(--flat)",
  mixc("up", 42), mixc("up", 62), mixc("up", 85), "var(--up); box-shadow:0 0 16px var(--up-glow)",
];
function renderDist() {
  const b = state.market.breadth;
  const max = Math.max(...b.dist.map((d) => d.count));
  const cols = b.dist.map((d, i) => {
    const h = Math.max(1.5, (d.count / max) * 100);
    const pct = ((d.count / b.stocks.total) * 100).toFixed(1);
    return `<div class="dist-col" tabindex="0" data-tip="${esc(d.label)}｜${d.count} 檔（${pct}%）" aria-label="${esc(d.label)} ${d.count} 檔">
      <span class="dist-n">${d.count}</span>
      <div class="dist-bar" style="height:${h}%; background:${DIST_COLORS[i]}; --d:${400 + i * 50}ms"></div></div>`;
  }).join("");
  const labels = ["跌停", "≤−5%", "−5~−2", "−2~0", "平盤", "0~2", "2~5", "≥5%", "漲停"];
  $("#dist").innerHTML = `
    <div class="dist">${cols}</div>
    <div class="dist-axis">${labels.map((l) => `<span>${l}</span>`).join("")}</div>
    <div class="dist-sum">
      <span class="up">▲ 上漲 ${fmt(b.stocks.up, 0)} 檔</span>
      <span class="faint">平盤 ${fmt(b.stocks.flat, 0)}</span>
      <span class="down">▼ 下跌 ${fmt(b.stocks.down, 0)} 檔</span>
    </div>`;
  $$("#dist .dist-col").forEach((el) => {
    el.addEventListener("mousemove", (e) => showTip(`<div class="tt-title">${el.dataset.tip}</div>`, e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
  });
}

// ---------- 三大法人 ----------
function renderInst() {
  const v = state.market.institutional;
  const rows = [["外資", v.foreign], ["投信", v.trust], ["自營商", v.dealer]];
  const max = Math.max(...rows.map((r) => Math.abs(r[1])), 1);
  const bar = (val) => {
    const w = (Math.abs(val) / max) * 50;
    const dir = dirOf(val);
    return val >= 0
      ? `<div class="inst-bar" style="left:50%; width:${w}%; background:var(--${dir}); border-radius:0 3px 3px 0"></div>`
      : `<div class="inst-bar" style="right:50%; width:${w}%; background:var(--${dir}); border-radius:3px 0 0 3px"></div>`;
  };
  $("#inst").innerHTML = rows.map(([name, val]) => `
      <div class="inst-row">
        <span class="muted">${name}</span>
        <div class="inst-track" role="img" aria-label="${name}${val >= 0 ? "買超" : "賣超"} ${fmt(Math.abs(val))} 億">${bar(val)}</div>
        <span class="inst-val num ${dirOf(val)}">${arrow(val)} ${signed(val)}</span>
      </div>`).join("") + `
      <div class="inst-total">
        <span class="muted">合計${v.total >= 0 ? "買超" : "賣超"}</span>
        <b class="${dirOf(v.total)}">${arrow(v.total)} ${signed(v.total)} <small class="faint" style="font-size:13.5px; font-weight:500">億</small></b>
      </div>`;
}

// ---------- 熱力圖（squarified treemap） ----------
function squarify(items, W, H) {
  const total = items.reduce((s, d) => s + d.v, 0);
  const nodes = items.map((d) => ({ d, a: (d.v / total) * W * H }));
  const out = [];
  const rect = { x: 0, y: 0, w: W, h: H };
  const worst = (row, len) => {
    const s = row.reduce((a, n) => a + n.a, 0);
    const mx = Math.max(...row.map((n) => n.a)), mn = Math.min(...row.map((n) => n.a));
    return Math.max((len * len * mx) / (s * s), (s * s) / (len * len * mn));
  };
  const layout = (row) => {
    const s = row.reduce((a, n) => a + n.a, 0);
    if (rect.w >= rect.h) {
      const sw = s / rect.h; let yy = rect.y;
      row.forEach((n) => { const h = n.a / sw; out.push({ x: rect.x, y: yy, w: sw, h, d: n.d }); yy += h; });
      rect.x += sw; rect.w -= sw;
    } else {
      const sh = s / rect.w; let xx = rect.x;
      row.forEach((n) => { const w = n.a / sh; out.push({ x: xx, y: rect.y, w, h: sh, d: n.d }); xx += w; });
      rect.y += sh; rect.h -= sh;
    }
  };
  let row = [], i = 0;
  while (i < nodes.length) {
    const len = Math.min(rect.w, rect.h);
    if (!row.length || worst([...row, nodes[i]], len) <= worst(row, len)) { row.push(nodes[i]); i++; }
    else { layout(row); row = []; }
  }
  if (row.length) layout(row);
  return out;
}

function heatLevel(p) {
  const a = Math.abs(p);
  return a < 0.3 ? 0 : a < 1 ? 1 : a < 2 ? 2 : a < 3 ? 3 : 4;
}
function heatColor(p) {
  const lv = heatLevel(p);
  if (lv === 0) return "var(--heat-flat)";
  return `var(--heat-${p > 0 ? "up" : "dn"}-${lv})`;
}

function renderHeat() {
  const el = $("#heat");
  const inds = state.market.industries;
  if (state.heatView === "table") {
    const rows = inds.map((d) => `<tr data-ind="${esc(d.name)}" style="cursor:pointer">
      <td class="left"><span class="stock-name">${esc(d.name)}</span></td>
      <td class="${dirOf(d.pct)}">${pctTxt(d.pct)}</td>
      <td>${fmt(d.value, 1)}</td><td>${fmt(d.share, 2)}%</td>
      <td>${d.share_chg == null ? '<span class="faint">—</span>' : `<span class="${dirOf(d.share_chg)}">${signed(d.share_chg)} pp</span>`}</td>
      <td><span class="up">${d.up}</span> / <span class="faint">${d.flat}</span> / <span class="down">${d.down}</span></td>
      <td class="left"><span class="code">${esc(d.lead.code)}</span> ${esc(d.lead.name)} <span class="${dirOf(d.lead.pct)}">${signed(d.lead.pct)}%</span></td></tr>`).join("");
    el.innerHTML = `<div class="table-wrap" style="max-height:480px"><table class="data">
      <thead><tr><th class="left">產業</th><th>漲跌幅</th><th>成交值（億）</th><th>成交占比</th><th>占比變化</th><th>漲 / 平 / 跌</th><th class="left">領漲股</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
    $$("tr[data-ind]", el).forEach((tr) => tr.addEventListener("click", () => openIndustry(tr.dataset.ind)));
    return;
  }

  const W = el.clientWidth || 800;
  const H = W < 700 ? 520 : 440;
  const cells = squarify(inds.map((d) => ({ ...d, v: d.value })), W, H);
  const light = currentTheme() === "light";
  el.innerHTML = `<div class="treemap" style="height:${H}px" role="list" aria-label="產業熱力圖"></div>`;
  const tm = $(".treemap", el);
  tm.innerHTML = cells.map((c, i) => {
    const d = c.d;
    const size = c.w < 72 || c.h < 44 ? "tm-tiny" : c.w < 120 || c.h < 76 ? "tm-small" : "";
    const hideAll = c.w < 44 || c.h < 22;
    const darkText = light && heatLevel(d.pct) <= 2;
    return `<div class="tm-cell ${size} ${darkText ? "dark-text" : ""}" role="listitem" tabindex="0" data-ind="${esc(d.name)}"
        style="left:${c.x}px; top:${c.y}px; width:${c.w}px; height:${c.h}px; background:${heatColor(d.pct)}; --d:${Math.min(600, i * 18)}ms"
        aria-label="${esc(d.name)}，漲跌幅 ${signed(d.pct)}%，成交值 ${fmt(d.value, 0)} 億">
        ${hideAll ? "" : `<div><div class="tm-name">${esc(d.name)}</div><div class="tm-pct">${pctTxt(d.pct)}</div></div>
        <div class="tm-val">${fmt(d.value, 0)} 億 · ${fmt(d.share, 1)}%</div>`}
      </div>`;
  }).join("");
  $$(".tm-cell", tm).forEach((cell) => {
    const d = inds.find((x) => x.name === cell.dataset.ind);
    cell.addEventListener("mousemove", (e) => showTip(`
      <div class="tt-title">${esc(d.name)}</div>
      <div class="tt-row">漲跌幅 <b class="${dirOf(d.pct)}">${pctTxt(d.pct)}</b></div>
      <div class="tt-row">成交值 <b>${fmt(d.value, 1)} 億</b></div>
      <div class="tt-row">成交占比 <b>${fmt(d.share, 2)}%</b></div>
      <div class="tt-row">漲／平／跌 <b>${d.up}／${d.flat}／${d.down}</b></div>
      <div class="tt-row">領漲 <b>${esc(d.lead.name)} ${signed(d.lead.pct)}%</b></div>`, e.clientX, e.clientY));
    cell.addEventListener("mouseleave", hideTip);
    cell.addEventListener("click", () => { hideTip(); openIndustry(d.name); });
    cell.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openIndustry(d.name); } });
  });
}

$("#heatView").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.heatView = b.dataset.view;
  $$("#heatView button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  renderHeat();
});

// ---------- 下鑽面板 ----------
let lastFocus = null;
function openDrawer(focusEl) {
  lastFocus = document.activeElement;
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawerBackdrop").classList.add("open");
  (focusEl || $("#drawerClose")).focus({ preventScroll: true });
}
function closeDrawer() {
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#drawerBackdrop").classList.remove("open");
  lastFocus?.focus?.();
}
$("#drawerClose").addEventListener("click", closeDrawer);
$("#drawerBackdrop").addEventListener("click", closeDrawer);
addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#drawer").classList.contains("open")) closeDrawer(); });

function stockRows(list, { showInd = false, rank = false, inst = false, star = true } = {}) {
  const maxV = Math.max(...list.map((s) => s.value), 0.0001);
  return list.map((s, i) => `<tr>
    ${star ? `<td class="left star-cell">${starBtn(s.code, s.name)}</td>` : ""}
    ${rank ? `<td class="left"><span class="rank ${i < 3 ? "top" : ""}">${i + 1}</span></td>` : ""}
    <td class="left"><span class="code">${esc(s.code)}</span></td>
    <td class="left"><span class="stock-name">${esc(s.name)}</span>${s.limit === 1 ? '<span class="limit-tag up">漲停</span>' : s.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}</td>
    ${showInd ? `<td class="left"><span class="tag">${esc(s.mkt)}</span> <span class="faint">${esc(s.ind)}</span></td>` : ""}
    <td>${fmt(s.close)}</td>
    ${s.chg !== undefined ? `<td class="${dirOf(s.pct)}">${signed(s.chg)}</td>` : ""}
    <td><span class="chg-pill ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></td>
    <td><div class="val-cell">${fmt(s.value, 2)}<div class="val-bar"><i style="width:${(s.value / maxV) * 100}%"></i></div></div></td>
    ${inst ? `<td class="${dirOf(s.fi)}">${signed(s.fi, 2)}</td><td class="${dirOf(s.it)}">${signed(s.it, 2)}</td>` : ""}
  </tr>`).join("");
}

function openIndustry(name) {
  const d = state.market.industries.find((x) => x.name === name);
  const list = state.market.stocks.filter((s) => s.ind === name);
  $("#drawerKicker").textContent = "產業";
  $("#drawerActions").innerHTML = "";
  $("#drawerTitle").textContent = name;
  $("#drawerStats").innerHTML = `
    <div><span>加權漲跌幅</span><b class="${dirOf(d.pct)}">${pctTxt(d.pct)}</b></div>
    <div><span>成交值</span><b>${fmt(d.value, 1)} 億</b></div>
    <div><span>法人買賣超（估）</span><b class="${dirOf(d.inst)}">${signed(d.inst, 1)} 億</b></div>`;
  $("#drawerBody").innerHTML = `<table class="data"><thead><tr>
      <th class="left"></th><th class="left">代號</th><th class="left">名稱</th><th>收盤</th><th>漲跌幅</th><th>成交值（億）</th><th>外資</th><th>投信</th></tr></thead>
      <tbody>${stockRows(list, { inst: true })}</tbody></table>`;
  openDrawer();
}

function openStock(code) {
  const s = state.market.stocks.find((x) => x.code === code);
  if (!s) return;
  const ind = state.market.industries.find((x) => x.name === s.ind);
  const rank = state.market.stocks.indexOf(s) + 1;
  $("#drawerKicker").textContent = `${s.code} · ${s.mkt} · ${s.ind}`;
  $("#drawerTitle").textContent = s.name;
  $("#drawerActions").innerHTML = starBtn(s.code, s.name).replace('class="star', 'class="star big');
  $("#drawerStats").innerHTML = `
    <div><span>收盤</span><b>${fmt(s.close)}</b></div>
    <div><span>漲跌幅</span><b class="${dirOf(s.pct)}">${pctTxt(s.pct)}</b></div>
    <div><span>成交值</span><b>${fmt(s.value, 2)} 億</b></div>`;
  $("#drawerBody").innerHTML = `<div style="padding:18px 22px; display:flex; flex-direction:column; gap:14px; font-size:14px">
      ${pfStockBlock(s.code)}
      <div class="chips-block" id="drawerChips" data-code="${esc(s.code)}"><div class="skeleton" style="height:120px"></div></div>
      <div class="drawer-stats" style="margin-top:0">
        <div><span>外資買賣超（估）</span><b class="${dirOf(s.fi)}">${signed(s.fi, 2)} 億</b></div>
        <div><span>投信買賣超（估）</span><b class="${dirOf(s.it)}">${signed(s.it, 2)} 億</b></div>
        <div><span>市場</span><b>${esc(s.mkt)}</b></div>
      </div>
      <div class="muted">全市場成交值排名 <b style="color:var(--text-1)">第 ${rank} 名</b>（共 ${state.market.stocks.length} 檔）</div>
      ${ind ? `<div class="muted">所屬產業「${esc(ind.name)}」今日 <b class="${dirOf(ind.pct)}">${pctTxt(ind.pct)}</b>，
        個股${s.pct > ind.pct ? "強於" : s.pct < ind.pct ? "弱於" : "持平於"}產業表現。</div>
        <button class="seg" style="padding:8px 12px; cursor:pointer; width:max-content; color:var(--text-1)" id="toInd">查看${esc(ind.name)}成分股 →</button>` : ""}
      <div class="card" style="padding:14px; background:var(--inset); box-shadow:none">
        <b>個股完整頁面將於第二階段推出</b>
        <div class="faint" style="margin-top:4px">屆時會加入個股 K 線、大戶持股、財報與符合的選股規則。</div>
      </div></div>`;
  $("#toInd")?.addEventListener("click", () => openIndustry(ind.name));
  fillDrawerChips(s.code);
  openDrawer();
}

// ---------- 排行 ----------
const MOVER_COLS = [
  { key: "star", label: "", left: true, nosort: true },
  { key: "rank", label: "#", left: true, nosort: true },
  { key: "code", label: "代號", left: true },
  { key: "name", label: "名稱", left: true },
  { key: "ind", label: "市場 · 產業", left: true },
  { key: "close", label: "收盤" },
  { key: "chg", label: "漲跌" },
  { key: "pct", label: "漲跌幅" },
  { key: "value", label: "成交值（億）" },
  { key: "fi", label: "外資（億）" },
  { key: "it", label: "投信（億）" },
];
function renderMovers() {
  let list = state.market.movers[state.moversKey].slice();
  const srt = state.moversSort;
  if (srt) {
    list.sort((a, b) => {
      const x = a[srt.key], y = b[srt.key];
      return (typeof x === "string" ? x.localeCompare(y, "zh-Hant") : x - y) * srt.dir;
    });
  }
  const head = MOVER_COLS.map((c) => {
    const active = srt?.key === c.key;
    return `<th class="${c.left ? "left" : ""}" data-key="${c.key}" aria-sort="${active ? (srt.dir > 0 ? "ascending" : "descending") : "none"}" tabindex="0">
      ${c.label}<span class="arrow">${active ? (srt.dir > 0 ? "↑" : "↓") : ""}</span></th>`;
  }).join("");
  $("#movers").innerHTML = `<table class="data"><thead><tr>${head}</tr></thead><tbody>${stockRows(list, { showInd: true, rank: true, inst: true })}</tbody></table>`;
  $$("#movers th").filter((th) => !["rank", "star"].includes(th.dataset.key)).forEach((th) => {
    const go = () => {
      const k = th.dataset.key;
      state.moversSort = state.moversSort?.key === k ? { key: k, dir: -state.moversSort.dir } : { key: k, dir: -1 };
      renderMovers();
    };
    th.addEventListener("click", go);
    th.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  });
  $$("#movers tbody tr").forEach((tr, i) => {
    tr.style.cursor = "pointer";
    tr.addEventListener("click", () => openStock(list[i].code));
  });
}
$("#moversSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.moversKey = b.dataset.key;
  state.moversSort = null;
  $$("#moversSeg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  renderMovers();
});

// ---------- 搜尋 ----------
const input = $("#searchInput"), results = $("#searchResults");
let hits = [], sel = 0;
function renderSearch() {
  const q = input.value.trim().toLowerCase();
  if (!q || !state.market) { results.classList.remove("open"); input.setAttribute("aria-expanded", "false"); return; }
  hits = state.market.stocks.filter((s) => s.code.startsWith(q) || s.name.toLowerCase().includes(q)).slice(0, 8);
  sel = 0;
  results.innerHTML = hits.length
    ? hits.map((s, i) => `<div class="sr-row ${i === sel ? "sel" : ""}" role="option" aria-selected="${i === sel}" data-code="${esc(s.code)}">
        <span class="code">${esc(s.code)}</span><span class="stock-name">${esc(s.name)} <span class="faint" style="font-weight:400">${esc(s.ind)}</span></span>
        <span class="num">${fmt(s.close)}</span><span class="num ${dirOf(s.pct)}" style="min-width:64px; text-align:right">${signed(s.pct)}%</span>${starBtn(s.code, s.name)}</div>`).join("")
    : `<div class="sr-empty">找不到符合「${esc(input.value)}」的股票</div>`;
  results.classList.add("open");
  input.setAttribute("aria-expanded", "true");
  $$(".sr-row", results).forEach((r) => r.addEventListener("mousedown", (e) => { e.preventDefault(); if (e.target.closest("[data-star]")) return; pick(r.dataset.code); }));
}
function pick(code) { input.value = ""; renderSearch(); input.blur(); openStock(code); }
input.addEventListener("input", renderSearch);
input.addEventListener("blur", () => setTimeout(() => results.classList.remove("open"), 100));
input.addEventListener("keydown", (e) => {
  if (!hits.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    $$(".sr-row", results).forEach((r, i) => { r.classList.toggle("sel", i === sel); r.setAttribute("aria-selected", i === sel); });
  } else if (e.key === "Enter") { e.preventDefault(); pick(hits[sel].code); }
  else if (e.key === "Escape") { input.value = ""; renderSearch(); }
});
addEventListener("keydown", (e) => {
  if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && document.activeElement === document.body)) {
    e.preventDefault(); input.focus(); input.select();
  }
});

// ==========================================================================
// 自選股書籤（存在這台裝置的瀏覽器 localStorage）
// ==========================================================================
const WL_KEY = "ts-watchlist";
let watchlist = (() => { try { return JSON.parse(localStorage.getItem(WL_KEY)) || []; } catch { return []; } })();
const isWatched = (code) => watchlist.includes(code);
const STAR_PATH = "M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95z";
const starBtn = (code, name = "") => `<button class="star ${isWatched(code) ? "on" : ""}" data-star="${esc(code)}" data-name="${esc(name)}"
  aria-pressed="${isWatched(code)}" aria-label="${isWatched(code) ? "移出" : "加入"}自選股 ${esc(name)}" title="${isWatched(code) ? "移出自選股" : "加入自選股"}">
  <svg viewBox="0 0 24 24"><path d="${STAR_PATH}"/></svg></button>`;

let toastTimer;
function toast(html, action) {
  const t = $("#toast");
  t.innerHTML = html + (action ? `<button class="toast-action" type="button">${esc(action.label)}</button>` : "");
  t.classList.toggle("has-action", !!action);
  t.classList.add("show");
  if (action) $(".toast-action", t).addEventListener("click", () => { t.classList.remove("show"); action.run(); }, { once: true });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), action ? 5000 : 2200);
}

function toggleWatch(code, name) {
  const on = !isWatched(code);
  watchlist = on ? [...watchlist, code] : watchlist.filter((c) => c !== code);
  localStorage.setItem(WL_KEY, JSON.stringify(watchlist));
  refreshStars();
  renderWatch();
  toast(on ? `<span class="star on" style="pointer-events:none"><svg viewBox="0 0 24 24"><path d="${STAR_PATH}"/></svg></span>已加入自選股：<b>${esc(name || code)}</b>`
           : `已從自選股移除：<b>${esc(name || code)}</b>`);
}
function refreshStars() {
  $$("[data-star]").forEach((b) => {
    const on = isWatched(b.dataset.star);
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on);
    b.title = on ? "移出自選股" : "加入自選股";
  });
  $("#navWatchCount").textContent = watchlist.length;
}
// 捕獲階段攔截，避免同時觸發整列的點擊
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-star]");
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  toggleWatch(b.dataset.star, b.dataset.name);
}, true);

function renderWatch() {
  if (!state.market) return;
  const byCode = new Map(state.market.stocks.map((s) => [s.code, s]));
  const list = watchlist.map((c) => byCode.get(c) || { code: c, missing: true });
  const live = list.filter((s) => !s.missing);
  $("#watchSub").textContent = watchlist.length ? `${watchlist.length} 檔 · 書籤存在這台裝置的瀏覽器` : "點個股旁的 ☆ 加入書籤";
  $("#navWatchCount").textContent = watchlist.length;
  if (!watchlist.length) {
    const picks = state.market.stocks.slice(0, 4);
    $("#watch").innerHTML = `<div class="watch-empty">
      <div class="watch-empty-icon"><svg viewBox="0 0 24 24"><path d="${STAR_PATH}"/></svg></div>
      <b>還沒有自選股</b>
      <p class="faint">在排行、搜尋結果、產業成分股或個股面板中點 ☆，就會出現在這裡。</p>
      <div class="watch-quick">${picks.map((s) => `<button class="chip-btn" data-star="${esc(s.code)}" data-name="${esc(s.name)}">＋ ${esc(s.name)}</button>`).join("")}</div>
    </div>`;
    return;
  }
  const up = live.filter((s) => s.pct > 0).length, dn = live.filter((s) => s.pct < 0).length;
  const avg = live.length ? live.reduce((a, s) => a + s.pct, 0) / live.length : 0;
  const fiSum = live.reduce((a, s) => a + s.fi, 0);
  const best = [...live].sort((a, b) => b.pct - a.pct)[0];
  $("#watch").innerHTML = `
    <div class="watch-sum">
      <div><span class="faint">平均漲跌</span><b class="${dirOf(avg)}">${pctTxt(avg)}</b></div>
      <div><span class="faint">漲／跌</span><b><span class="up">${up}</span> / <span class="down">${dn}</span></b></div>
      <div class="ws-hide"><span class="faint">外資合計（估）</span><b class="${dirOf(fiSum)}">${signed(fiSum, 1)} 億</b></div>
      <div class="ws-hide"><span class="faint">今日最強</span><b class="${dirOf(best?.pct ?? 0)}">${best ? esc(best.name) : "—"}</b></div>
    </div>
    <div class="table-wrap watch-table"><table class="data">
      <thead><tr><th class="left" style="width:34px"></th><th class="left">股票</th><th>收盤</th><th>漲跌幅</th>
        <th class="wc-val">成交值</th><th class="wc-fi">外資</th><th class="wc-it">投信</th></tr></thead>
      <tbody>${list.map((s) => s.missing
        ? `<tr><td class="left">${starBtn(s.code)}</td><td class="left"><span class="code">${esc(s.code)}</span> <span class="faint">今日無交易</span></td><td></td><td></td><td class="wc-val"></td><td class="wc-fi"></td><td class="wc-it"></td></tr>`
        : `<tr data-code="${esc(s.code)}">
          <td class="left">${starBtn(s.code, s.name)}</td>
          <td class="left"><span class="stock-name">${esc(s.name)}</span>${s.limit === 1 ? '<span class="limit-tag up">漲停</span>' : s.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}<div class="code">${esc(s.code)} · ${esc(s.ind)}</div></td>
          <td>${fmt(s.close)}</td>
          <td><span class="chg-pill ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></td>
          <td class="wc-val">${fmt(s.value, 1)}</td>
          <td class="wc-fi ${dirOf(s.fi)}">${signed(s.fi, 2)}</td>
          <td class="wc-it ${dirOf(s.it)}">${signed(s.it, 2)}</td></tr>`).join("")}</tbody>
    </table></div>`;
  $$("#watch tr[data-code]").forEach((tr) => { tr.style.cursor = "pointer"; tr.addEventListener("click", () => openStock(tr.dataset.code)); });
}

$("#navWatch").addEventListener("click", (e) => {
  e.preventDefault();
  goOverview();
  if (layout.hidden.includes("watch")) { layout.hidden = layout.hidden.filter((x) => x !== "watch"); saveLayout(); applyLayout(); }
  const m = $('.module[data-id="watch"]');
  m.scrollIntoView({ behavior: "smooth", block: "center" });
  m.classList.remove("flash"); void m.offsetWidth; m.classList.add("flash");
});

// ==========================================================================
// 模組化版面（多頁共用）：市場總覽、我的持股、我的空間各有自己的排列、寬度、隱藏
// 每個模組在畫面上只有一份；切換頁面時，模組會移到該頁的版面上。
// 「我的空間」由使用者自己挑選各頁的模組組成。
// ==========================================================================
const MODULES = {
  pulse:   { name: "市場脈搏",       span: 8, page: "overview", desc: "加權指數與近三個月走勢" },
  radar:   { name: "法人潮汐雷達",   span: 4, page: "overview", desc: "法人資金今天流向哪些產業" },
  stats:   { name: "重點數據",       span: 12, page: "overview", desc: "櫃買、成交值、市場寬度、法人、融資" },
  kline:   { name: "加權指數 K 線",  span: 8, rows: 2, page: "overview", desc: "可縮放的日 K 線與 KD／RSI／MACD" },
  dist:    { name: "漲跌分布",       span: 4, page: "overview", desc: "全市場漲跌幅分布與漲跌停家數" },
  inst:    { name: "三大法人",       span: 4, page: "overview", desc: "外資、投信、自營商買賣超" },
  watch:   { name: "我的自選股",     span: 4, page: "overview", desc: "你加星號關注的個股" },
  heat:    { name: "產業熱力圖",     span: 8, page: "overview", desc: "各產業成交值與漲跌一覽" },
  movers:  { name: "個股排行",       span: 12, page: "overview", desc: "成交值、漲跌幅、法人買賣超排行" },
  pfKpis:  { name: "持股總覽",       span: 12, page: "portfolio", desc: "市值、未實現與今日損益、最大持股" },
  pfAlloc: { name: "資產配置",       span: 4, page: "portfolio", desc: "持股的產業與個股占比" },
  pfNotes: { name: "持股動態",       span: 8, page: "portfolio", desc: "持股今天的法人進出與價格事件" },
  pfTable: { name: "持股明細",       span: 12, page: "portfolio", desc: "每檔持股的均價、損益、報酬率" },
  instStreak: { name: "籌碼條碼",     span: 8, page: "inst", desc: "外資、投信連續買賣超，20 天紅綠色條一眼看懂" },
  instTrend:  { name: "三大法人 20 日走勢", span: 4, page: "inst", desc: "上市三大法人每日買賣超金額" },
  instFlow:   { name: "雙潮匯流",     span: 12, page: "inst", desc: "外資 × 投信散佈圖，找出兩邊同時買超的股票" },
  instRank:   { name: "法人累計排行", span: 12, page: "inst", desc: "近 5／20 日外資、投信累計買賣超" },
  mgOverview: { name: "資券總覽",     span: 12, page: "margin", desc: "融資、融券餘額與 20 日走勢" },
  thermo:     { name: "散戶溫度計",   span: 12, page: "margin", desc: "融資使用率最高、融資暴增的股票" },
  mgRank:     { name: "融資增減排行", span: 4, page: "margin", desc: "今日融資增加、減少最多" },
  shortRank:  { name: "融券增減排行", span: 4, page: "margin", desc: "今日融券增加、減少最多" },
  ssrRank:    { name: "券資比排行",   span: 4, page: "margin", desc: "融券相對融資比例最高的股票" },
};
const SPANS = [[4, "⅓"], [6, "½"], [8, "⅔"], [12, "全"]];
const BOARDS = {
  overview:  { key: "ts-layout-v1", el: "#board" },
  portfolio: { key: "ts-layout-pf", el: "#pfBoard" },
  space:     { key: "ts-space", el: "#spaceBoard" },
  inst:      { key: "ts-layout-inst", el: "#instBoard" },
  margin:    { key: "ts-layout-margin", el: "#marginBoard" },
};
const homeIds = (page) => Object.keys(MODULES).filter((k) => MODULES[k].page === page);
function defaultBoard(name) { return { order: name === "space" ? [] : homeIds(name), span: {}, hidden: [] }; }
function loadBoard(name) {
  try {
    const l = JSON.parse(localStorage.getItem(BOARDS[name].key));
    if (!l || !Array.isArray(l.order)) return defaultBoard(name);
    const known = name === "space" ? Object.keys(MODULES) : homeIds(name);
    l.order = l.order.filter((k) => known.includes(k));
    if (name !== "space") l.order.push(...known.filter((k) => !l.order.includes(k)));
    l.span ||= {}; l.hidden = (l.hidden || []).filter((k) => known.includes(k));
    return l;
  } catch { return defaultBoard(name); }
}
const boards = Object.fromEntries(Object.keys(BOARDS).map((k) => [k, loadBoard(k)]));
let curBoard = "overview";
let layout = boards.overview; // 目前頁面的版面（其他功能直接讀寫它）
const saveBoard = (name) => localStorage.setItem(BOARDS[name].key, JSON.stringify(boards[name]));
const saveLayout = () => saveBoard(curBoard);
const spanOf = (id) => layout.span[id] || MODULES[id].span;
const modEl = (id) => document.querySelector(`.module[data-id="${id}"]`);

function applyLayout() {
  const board = $(BOARDS[curBoard].el);
  layout.order.forEach((id) => {
    const m = modEl(id);
    board.appendChild(m);
    const span = spanOf(id);
    m.style.setProperty("--span", span);
    m.dataset.span = span;
    m.style.gridRow = MODULES[id].rows && span < 12 ? `span ${MODULES[id].rows}` : "";
    m.hidden = layout.hidden.includes(id);
    $$(".mod-size button", m).forEach((b) => b.setAttribute("aria-pressed", +b.dataset.span === span));
    const hb = $(".mod-hide", m);
    const label = curBoard === "space" ? `移出我的空間：${MODULES[id].name}` : `隱藏 ${MODULES[id].name}`;
    hb.title = curBoard === "space" ? "移出我的空間" : "隱藏模組"; hb.setAttribute("aria-label", label);
  });
  $("#hiddenChips").innerHTML = layout.hidden.length
    ? `<span class="faint">已隱藏：</span>${layout.hidden.map((id) => `<button class="chip-btn" data-show="${id}">＋ ${MODULES[id].name}</button>`).join("")}` : "";
  $$("#hiddenChips [data-show]").forEach((b) => b.addEventListener("click", () => {
    layout.hidden = layout.hidden.filter((x) => x !== b.dataset.show); saveLayout(); applyLayout();
  }));
  refreshSpaceUI();
}
function useBoard(name) { curBoard = name; layout = boards[name]; applyLayout(); }

// ---------- 我的空間 ----------
const inSpace = (id) => boards.space.order.includes(id);
function toggleSpace(id, { silent = false } = {}) {
  const sp = boards.space;
  const adding = !inSpace(id);
  if (adding) sp.order.push(id);
  else {
    sp.order = sp.order.filter((x) => x !== id);
    if (curBoard === "space") $(BOARDS[MODULES[id].page].el).appendChild(modEl(id)); // 移回原本的頁面
  }
  saveBoard("space");
  if (curBoard === "space") flip(() => applyLayout()); else refreshSpaceUI();
  if (adding && CHIP_MODULES.includes(id)) ensureChips(true);
  if (!silent) toast(adding ? `已加入我的空間：<b>${esc(MODULES[id].name)}</b>` : `已移出我的空間：<b>${esc(MODULES[id].name)}</b>`,
    adding && curBoard !== "space" ? { label: "前往", run: () => { location.hash = "#/space"; } } : undefined);
}
function refreshSpaceUI() {
  const n = boards.space.order.length;
  $("#navSpaceCount").textContent = n;
  $("#mnSpaceCount").textContent = n || "";
  $$(".module").forEach((m) => {
    const b = $(".mod-space", m); if (!b) return;
    const on = inSpace(m.dataset.id);
    b.classList.toggle("on", on);
    b.title = on ? "已在我的空間（點一下移出）" : "加入我的空間";
    b.setAttribute("aria-pressed", on);
  });
  $("#spaceEmpty").hidden = n > 0;
  if ($("#drawer").classList.contains("open") && $("#drawerKicker").textContent === "我的空間") openGallery();
}
const SPACE_PRESETS = [
  { name: "投資人儀表板", desc: "持股總覽＋持股動態＋自選股＋法人雷達", ids: ["pfKpis", "pfNotes", "watch", "radar"] },
  { name: "盤後快速掃描", desc: "市場脈搏＋重點數據＋產業熱力圖＋個股排行", ids: ["pulse", "stats", "heat", "movers"] },
  { name: "技術分析桌", desc: "K 線＋漲跌分布＋三大法人＋持股明細", ids: ["kline", "dist", "inst", "pfTable"] },
];
function openGallery() {
  $("#drawerKicker").textContent = "我的空間";
  $("#drawerTitle").textContent = "模組庫";
  $("#drawerActions").innerHTML = "";
  $("#drawerStats").innerHTML = `<div style="grid-column: span 3"><span>已加入</span><b>${boards.space.order.length} 個模組</b></div>`;
  const group = (page, title) => `<div class="gal-group"><div class="eyebrow">${title}</div>
    ${homeIds(page).map((id) => `<div class="gal-item ${inSpace(id) ? "on" : ""}">
      <div><b>${esc(MODULES[id].name)}</b><span class="faint">${esc(MODULES[id].desc)}</span></div>
      <button class="btn ${inSpace(id) ? "ghost" : "primary"} sm" data-gal="${id}">${inSpace(id) ? "✓ 已加入" : "＋ 加入"}</button>
    </div>`).join("")}</div>`;
  $("#drawerBody").innerHTML = `
    <div class="gal-group"><div class="eyebrow">快速組合</div>
      ${SPACE_PRESETS.map((p, i) => `<button class="gal-preset" data-preset="${i}"><b>${esc(p.name)}</b><span class="faint">${esc(p.desc)}</span></button>`).join("")}
    </div>
    ${group("overview", "市場總覽")}${group("inst", "籌碼 · 法人動向")}${group("margin", "籌碼 · 融資融券")}${group("portfolio", "我的持股")}
    <p class="faint" style="padding:4px 22px 22px; font-size:12.5px; line-height:1.7">模組在畫面上只有一份：在「我的空間」看到的，跟原本頁面上的是同一個，資料與大頭釘標籤都會跟著它。各頁面的排列、寬度互不影響。</p>`;
  $$("#drawerBody [data-gal]").forEach((b) => b.addEventListener("click", () => toggleSpace(b.dataset.gal, { silent: true })));
  $$("#drawerBody [data-preset]").forEach((b) => b.addEventListener("click", () => {
    const ids = SPACE_PRESETS[+b.dataset.preset].ids.filter((id) => !inSpace(id));
    ids.forEach((id) => toggleSpace(id, { silent: true }));
    toast(ids.length ? `已加入 ${ids.length} 個模組` : "這組模組都已經在空間裡了");
  }));
  if (!$("#drawer").classList.contains("open")) openDrawer();
}
document.addEventListener("click", (e) => { if (e.target.closest("[data-gallery]")) openGallery(); });

// 每個模組加上編輯工具列
function initModuleBars() {
  $$(".module").forEach((m) => {
    const id = m.dataset.id;
    const bar = document.createElement("div");
    bar.className = "mod-bar";
    bar.innerHTML = `
      <span class="mod-handle" title="按住整張卡片都可以拖曳；選到這裡可用方向鍵移動" aria-label="拖曳移動 ${MODULES[id].name}" tabindex="0">
        <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>
        ${MODULES[id].name}
      </span>
      <span class="mod-size" role="group" aria-label="模組寬度">${SPANS.map(([v, l]) => `<button data-span="${v}" title="寬度 ${l}">${l}</button>`).join("")}</span>
      <button class="mod-space" aria-pressed="false" title="加入我的空間">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/></svg>
      </button>
      <button class="mod-hide" title="隱藏模組" aria-label="隱藏 ${MODULES[id].name}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-10-8-10-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.2M1 1l22 22"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/></svg>
      </button>`;
    m.prepend(bar);
    $$(".mod-size button", bar).forEach((b) => b.addEventListener("click", () => {
      layout.span[id] = +b.dataset.span; saveLayout(); flip(() => applyLayout());
    }));
    $(".mod-space", bar).addEventListener("click", () => toggleSpace(id));
    $(".mod-hide", bar).addEventListener("click", () => {
      if (curBoard === "space") { toggleSpace(id); return; }
      layout.hidden = [...new Set([...layout.hidden, id])]; saveLayout(); flip(() => applyLayout());
    });
    // 鍵盤：方向鍵移動模組
    $(".mod-handle", bar).addEventListener("keydown", (e) => {
      const i = layout.order.indexOf(id);
      const j = e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : null;
      if (j == null || j < 0 || j >= layout.order.length) return;
      e.preventDefault();
      layout.order.splice(i, 1); layout.order.splice(j, 0, id);
      saveLayout(); flip(() => applyLayout());
      $(".mod-handle", m).focus();
    });
  });
}

// FLIP 動畫：版面變動時平滑移動
function flip(mutate) {
  const mods = $$(".module");
  const before = new Map(mods.map((m) => [m, m.getBoundingClientRect()]));
  mutate();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  mods.forEach((m) => {
    const a = before.get(m), b = m.getBoundingClientRect();
    if (!a || m.hidden || (!a.width && !a.height)) return;
    const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) return;
    m.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
  });
}

// ==========================================================================
// 拖曳排序（指標事件）：編輯模式下整張卡片都能拖，三個頁面的版面共用
// 滑鼠：按住移動一點點就開始拖；觸控：長按約 0.25 秒開始拖（短按滑動仍是捲動頁面）
// 拖曳時原位置留下虛線框，卡片的複本跟著游標／手指移動。
// ==========================================================================
const DRAG = { m: null, ghost: null, active: false, pid: null, type: "", sx: 0, sy: 0, x: 0, y: 0, ox: 0, oy: 0, timer: 0, raf: 0, lastMove: 0 };
const NO_DRAG = ".mod-size, .mod-space, .mod-hide, .pin, input, textarea, select";
const isEditing = () => document.body.classList.contains("editing");

document.addEventListener("pointerdown", (e) => {
  if (!isEditing() || e.button !== 0 || DRAG.m) return;
  const t = e.target instanceof Element ? e.target : null;
  const m = t?.closest(".board > .module");
  if (!m || t.closest(NO_DRAG)) return;
  Object.assign(DRAG, { m, pid: e.pointerId, type: e.pointerType, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, active: false });
  if (e.pointerType === "mouse") e.preventDefault(); // 避免選取文字
  else { m.classList.add("press"); DRAG.timer = setTimeout(startDrag, 260); }
});
document.addEventListener("pointermove", (e) => {
  if (!DRAG.m || e.pointerId !== DRAG.pid) return;
  DRAG.x = e.clientX; DRAG.y = e.clientY;
  const dist = Math.hypot(DRAG.x - DRAG.sx, DRAG.y - DRAG.sy);
  if (!DRAG.active) {
    if (DRAG.type === "mouse") { if (dist > 5) startDrag(); }
    else if (dist > 10) resetDrag(); // 手指在滑動：交給瀏覽器捲動
    return;
  }
  moveGhost();
  reorderAt(DRAG.x, DRAG.y);
});
document.addEventListener("pointerup", (e) => { if (DRAG.m && e.pointerId === DRAG.pid) endDrag(); });
document.addEventListener("pointercancel", (e) => { if (DRAG.m && e.pointerId === DRAG.pid) endDrag(); });
// 拖曳中的觸控不要捲動頁面；長按也不要跳出右鍵選單
document.addEventListener("touchmove", (e) => { if (DRAG.active) e.preventDefault(); }, { passive: false });
document.addEventListener("contextmenu", (e) => { if (DRAG.m && DRAG.type !== "mouse") { e.preventDefault(); e.stopImmediatePropagation(); } }, true);

function startDrag() {
  const m = DRAG.m;
  if (!m || DRAG.active) return;
  clearTimeout(DRAG.timer); m.classList.remove("press");
  const r = m.getBoundingClientRect();
  DRAG.ox = DRAG.x - r.left; DRAG.oy = DRAG.y - r.top; DRAG.active = true;
  // 複本：拿掉 id、編輯工具列與 module 類別，避免被其他程式當成真的模組
  const g = m.cloneNode(true);
  g.querySelectorAll("[id]").forEach((x) => x.removeAttribute("id"));
  g.querySelector(".mod-bar")?.remove();
  g.className = "drag-ghost"; g.removeAttribute("data-id"); g.setAttribute("aria-hidden", "true");
  Object.assign(g.style, { width: `${r.width}px`, height: `${r.height}px` });
  document.body.appendChild(g);
  DRAG.ghost = g;
  m.classList.add("drag-placeholder");
  document.body.classList.add("is-dragging");
  if (DRAG.type !== "mouse") navigator.vibrate?.(12);
  moveGhost();
  requestAnimationFrame(() => g.classList.add("lifted"));
  autoScroll();
}
function moveGhost() {
  if (DRAG.ghost) DRAG.ghost.style.transform = `translate(${DRAG.x - DRAG.ox}px, ${DRAG.y - DRAG.oy}px)`;
}
function reorderAt(x, y) {
  const now = performance.now();
  if (now - DRAG.lastMove < 110) return; // 節流，避免來回跳動
  const id = DRAG.m.dataset.id, board = DRAG.m.parentElement;
  const el = document.elementFromPoint(x, y);
  let order = null;
  const target = el?.closest(".module");
  if (target && target !== DRAG.m && target.parentElement === board) {
    const r = target.getBoundingClientRect();
    // 對角線切分：左上半部放前面、右下半部放後面
    const before = (x - r.left) / r.width + (y - r.top) / r.height < 1;
    order = layout.order.filter((k) => k !== id);
    order.splice(order.indexOf(target.dataset.id) + (before ? 0 : 1), 0, id);
  } else if (el === board || board.contains(el)) {
    // 拖到版面最後面的空白處：移到最後
    const vis = [...board.children].filter((c) => c.classList.contains("module") && !c.hidden && c !== DRAG.m);
    const last = vis[vis.length - 1]?.getBoundingClientRect();
    if (last && y > last.bottom) order = [...layout.order.filter((k) => k !== id), id];
  }
  if (!order || order.join() === layout.order.join()) return;
  DRAG.lastMove = now;
  layout.order = order;
  flip(() => applyLayout());
}
// 靠近視窗上下緣時自動捲動
function autoScroll() {
  if (!DRAG.active) return;
  const edge = 80, y = DRAG.y;
  const v = y < edge ? -(edge - y) / 4 : y > innerHeight - edge ? (y - (innerHeight - edge)) / 4 : 0;
  if (v) { scrollBy(0, Math.max(-22, Math.min(22, v))); reorderAt(DRAG.x, DRAG.y); }
  DRAG.raf = requestAnimationFrame(autoScroll);
}
function resetDrag() {
  clearTimeout(DRAG.timer); cancelAnimationFrame(DRAG.raf);
  DRAG.m?.classList.remove("press");
  Object.assign(DRAG, { m: null, ghost: null, active: false, pid: null });
}
function endDrag() {
  const { m, ghost, active } = DRAG;
  resetDrag();
  if (!active) return;
  document.body.classList.remove("is-dragging");
  // 複本飛回新位置再移除
  const r = m.getBoundingClientRect();
  const done = () => { ghost.remove(); m.classList.remove("drag-placeholder"); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) done();
  else {
    ghost.classList.remove("lifted");
    ghost.style.transition = "transform .24s cubic-bezier(.2,.8,.2,1)";
    ghost.style.transform = `translate(${r.left}px, ${r.top}px)`;
    setTimeout(done, 240);
  }
  saveLayout(); toast("版面已儲存");
}

function setEditing(on) {
  document.body.classList.toggle("editing", on);
  $("#editBar").hidden = !on;
  $("#layoutBtn").setAttribute("aria-pressed", on);
  if (on) {
    const how = matchMedia("(pointer: coarse)").matches ? "長按卡片拖曳移動" : "按住卡片拖曳移動";
    toast(curBoard === "space" ? `${how}，上方可調整寬度或移出空間` : `${how}，上方可調整寬度、加入我的空間或隱藏`);
  } else if (DRAG.m) endDrag();
}
$("#layoutBtn").addEventListener("click", () => setEditing(!document.body.classList.contains("editing")));
$("#spaceEdit").addEventListener("click", () => setEditing(!document.body.classList.contains("editing")));
$("#navLayout").addEventListener("click", (e) => { e.preventDefault(); setEditing(true); window.scrollTo({ top: 0, behavior: "smooth" }); });
$("#layoutDone").addEventListener("click", () => { setEditing(false); toast("版面已儲存"); });
$("#layoutReset").addEventListener("click", () => {
  if (curBoard === "space") { layout.span = {}; } // 我的空間：只重設寬度，不清空模組
  else { boards[curBoard] = defaultBoard(curBoard); layout = boards[curBoard]; }
  saveLayout(); flip(() => applyLayout()); toast("已恢復預設版面");
});
addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("editing") && !$("#drawer").classList.contains("open")) setEditing(false); });

// 模組寬度改變時，重繪依寬度計算的圖表
const lastW = {}, rzTimers = {};
["klineWrap", "heat"].forEach((id) => {
  new ResizeObserver(([en]) => {
    const w = Math.round(en.contentRect.width);
    if (!state.market || lastW[id] === w) return;
    lastW[id] = w;
    clearTimeout(rzTimers[id]);
    rzTimers[id] = setTimeout(() => (id === "klineWrap" ? renderKline() : renderHeat()), 80);
  }).observe(document.getElementById(id));
});

// ---------- 側欄收合 ----------
function setSidebar(collapsed) {
  document.body.classList.toggle("side-collapsed", collapsed);
  document.documentElement.classList.remove("pre-collapsed");
  const b = $("#sideToggle");
  b.setAttribute("aria-expanded", !collapsed);
  b.setAttribute("aria-label", collapsed ? "展開側欄" : "收合側欄");
  b.title = collapsed ? "展開側欄" : "收合側欄";
  localStorage.setItem("ts-sidebar", collapsed ? "collapsed" : "open");
  setTimeout(placeBot, 340); // 等側欄收合動畫結束再判斷小助手放不放得下
}
$$(".sidebar .nav-item").forEach((n) => { if (!n.title) n.title = n.textContent.replace(/即將推出|\d+/g, "").trim(); });
$("#sideToggle").addEventListener("click", () => setSidebar(!document.body.classList.contains("side-collapsed")));
setSidebar(localStorage.getItem("ts-sidebar") === "collapsed");

initModuleBars();
applyLayout();
// ==========================================================================
// 大頭釘標註：在任何模組的任意位置釘上可打字的標籤
// 位置以模組內的百分比儲存，模組移動或改變寬度時標籤會跟著走。
// ==========================================================================
const PIN_KEY = "ts-pins";
const PIN_COLORS = [
  ["amber", "#ffc14d"], ["violet", "#a98bff"], ["cyan", "#4fd1e8"], ["pink", "#ff7eb6"], ["white", "#e8ebf5"],
];
let pins = (() => { try { return JSON.parse(localStorage.getItem(PIN_KEY)) || []; } catch { return []; } })();
let pinOpen = null;      // 目前展開的標籤 id
let pinEditing = null;   // 目前編輯中的標籤 id
const savePins = () => localStorage.setItem(PIN_KEY, JSON.stringify(pins));
const pinColor = (c) => (PIN_COLORS.find((x) => x[0] === c) || PIN_COLORS[0])[1];
const PIN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
const fmtStamp = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

// K 棒標籤：把（日期, 價位）換算成模組內的百分比位置；不在目前視窗內就回傳 null
function klineScale() {
  const svg = $("#klineSvg"), m = $('.module[data-id="kline"]'), g = KL.geo;
  if (!svg || !m || !g) return null;
  const sr = svg.getBoundingClientRect(), mr = m.getBoundingClientRect();
  if (!mr.width || !sr.width) return null;
  const sc = Math.min(sr.width / g.W, sr.height / g.H);
  return { g, sr, mr, sc, ox: (sr.width - g.W * sc) / 2, oy: (sr.height - g.H * sc) / 2 };
}
function klinePinPos(a) {
  const k = klineScale(); if (!k) return null;
  const { g, sr, mr, sc, ox, oy } = k;
  const i = KL.idx?.get(a.t);
  if (i == null || i < g.start || i >= g.end) return null;
  const xv = (i - g.start) * g.step + g.step / 2;
  const yv = g.pTop + ((g.yMax - a.price) / (g.yMax - g.yMin)) * g.pH;
  if (yv < g.pTop - 2 || yv > g.pTop + g.pH + 2) return null;
  return { x: ((sr.left - mr.left + ox + xv * sc) / mr.width) * 100, y: ((sr.top - mr.top + oy + yv * sc) / mr.height) * 100 };
}
// 點擊位置 → 釘在哪根 K 棒、哪個價位（靠近高低開收 12px 內會自動吸附）
function klineAnchorAt(clientX, clientY) {
  if (state.klineView !== "chart") return null;
  const k = klineScale(); if (!k) return null;
  const { g, sr, sc, ox, oy } = k;
  const lx = (clientX - sr.left - ox) / sc, ly = (clientY - sr.top - oy) / sc;
  if (lx < 0 || lx > g.plotW || ly < g.pTop || ly > g.subBottom) return null;
  const j = Math.max(0, Math.min(g.end - g.start - 1, Math.floor(lx / g.step)));
  const d = state.kline[g.start + j];
  const yOf = (v) => g.pTop + ((g.yMax - v) / (g.yMax - g.yMin)) * g.pH;
  let price = d.c, snap = "收";
  if (ly <= g.pTop + g.pH) {
    price = g.yMax - ((ly - g.pTop) / g.pH) * (g.yMax - g.yMin); snap = null;
    const near = [["高", d.h], ["低", d.l], ["收", d.c], ["開", d.o]].map(([k2, v]) => [k2, v, Math.abs(yOf(v) - ly)]).sort((a, b) => a[2] - b[2])[0];
    if (near[2] < 12) { price = near[1]; snap = near[0]; }
  }
  return { t: d.t, price: +price.toFixed(2), snap };
}
const anchorText = (a) => `K 棒 ${a.t.replaceAll("-", "/")} · ${fmt(a.price)}${a.snap ? `（${a.snap}）` : ""}`;
let pinDraft = null; // 編輯中尚未儲存的文字（圖表重畫時保留）

function pinLayer(m) {
  let layer = $(".pin-layer", m);
  if (!layer) { layer = document.createElement("div"); layer.className = "pin-layer"; m.appendChild(layer); }
  return layer;
}

function renderPins() {
  if (pinEditing) { const ta = $(`.pin[data-pin="${pinEditing}"] .pin-input`); if (ta) pinDraft = ta.value; }
  $$(".module").forEach((m) => {
    const layer = pinLayer(m), id = m.dataset.id;
    const mine = pins.filter((p) => p.module === id);
    m.classList.toggle("pin-open", mine.some((p) => p.id === pinOpen));
    layer.innerHTML = mine.map((p) => {
      const pos = p.anchor ? klinePinPos(p.anchor) : { x: p.x, y: p.y };
      if (!pos) return ""; // K 棒不在目前縮放範圍內
      const open = p.id === pinOpen, editing = p.id === pinEditing;
      const flipX = pos.x > 62, flipY = pos.y > 70;
      const preview = p.text.trim().split("\n")[0].slice(0, 16) || "（空白標籤）";
      return `<div class="pin ${open ? "open" : ""} ${p.anchor ? "anchored" : ""}" style="left:${pos.x}%; top:${pos.y}%; --pc:${pinColor(p.color)}" data-pin="${p.id}">
        <button class="pin-head" aria-label="標籤：${esc(preview)}" aria-expanded="${open}" title="${esc(preview)}"></button>
        ${!open && !document.body.classList.contains("pins-compact") ? `<button class="pin-label">${esc(preview)}${p.text.length > 16 ? "…" : ""}</button>` : ""}
        ${open ? `<div class="pin-card ${flipX ? "fx" : ""} ${flipY ? "fy" : ""}" role="dialog" aria-label="標籤內容">
          <div class="pin-card-head"><i style="background:var(--pc)"></i>${p.anchor
            ? `<span>📍 ${esc(anchorText(p.anchor))}</span>`
            : `<span>${esc(MODULES[p.module]?.name || "")}</span><span class="faint">· 資料 ${esc(p.dataDate || "")}</span>`}</div>
          ${editing ? `
            <textarea class="pin-input" rows="4" placeholder="寫下你的想法…（Ctrl＋Enter 儲存）">${esc(editing && pinDraft != null ? pinDraft : p.text)}</textarea>
            <div class="pin-colors" role="radiogroup" aria-label="標籤顏色">${PIN_COLORS.map(([k, v]) =>
              `<button role="radio" aria-checked="${p.color === k}" aria-label="${k}" data-color="${k}" style="--sw:${v}"></button>`).join("")}</div>
            <div class="pin-actions">
              <button class="btn ghost sm" data-act="delete">刪除</button>
              <span style="flex:1"></span>
              <button class="btn ghost sm" data-act="cancel">取消</button>
              <button class="btn primary sm" data-act="save">儲存</button>
            </div>` : `
            <div class="pin-text">${esc(p.text) || '<span class="faint">（空白標籤）</span>'}</div>
            <div class="pin-actions">
              <span class="faint" style="font-size:12.5px">${fmtStamp(p.updated || p.created)}</span>
              <span style="flex:1"></span>
              <button class="btn ghost sm" data-act="delete">刪除</button>
              <button class="btn ghost sm" data-act="edit">編輯</button>
            </div>`}
        </div>` : ""}
      </div>`;
    }).join("");
  });
  const n = pins.length;
  $("#navPinCount").textContent = n;
  $("#pinBtnCount").textContent = n || "";
  $("#pinBtnCount").hidden = !n;
  if (pinEditing) {
    const ta = $(`.pin[data-pin="${pinEditing}"] .pin-input`);
    if (ta && document.activeElement !== ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
}

// 刪除標籤；5 秒內可按「復原」還原到原本的位置
function deletePin(id) {
  const i = pins.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [removed] = pins.splice(i, 1);
  savePins();
  if (pinOpen === id) pinOpen = pinEditing = null;
  renderPins();
  if (isPinListOpen()) openPinList();
  const preview = removed.text.split("\n")[0].slice(0, 14) || "空白標籤";
  toast(`已刪除標籤：<b>${esc(preview)}</b>`, { label: "復原", run: () => {
    pins.splice(Math.min(i, pins.length), 0, removed);
    savePins(); renderPins();
    if (isPinListOpen()) openPinList();
    toast("已復原標籤");
  } });
}
const isPinListOpen = () => $("#drawer").classList.contains("open") && $("#drawerKicker").textContent === "我的標註";

function openPin(id, edit = false) {
  const prev = pins.find((x) => x.id === pinOpen);
  if (prev && prev.id !== id && !prev.text.trim()) { pins = pins.filter((x) => x.id !== prev.id); savePins(); }
  pinOpen = id; pinEditing = edit ? id : null; pinDraft = null; renderPins();
}
function closePin() {
  // 新建但沒打字的標籤直接丟掉
  const p = pins.find((x) => x.id === pinOpen);
  if (p && !p.text.trim() && pinEditing === p.id) { pins = pins.filter((x) => x.id !== p.id); savePins(); }
  pinOpen = pinEditing = null; pinDraft = null; renderPins();
}

// 釘選模式
function setPinning(on) {
  document.body.classList.toggle("pinning", on);
  $("#pinBtn").setAttribute("aria-pressed", on);
  if (on) { if (document.body.classList.contains("editing")) setEditing(false); toast("點模組任何位置釘上標籤 · 在 K 線上會釘在那根 K 棒 · Esc 取消"); }
}
$("#pinBtn").addEventListener("click", () => setPinning(!document.body.classList.contains("pinning")));

$("#board").addEventListener("click", (e) => {
  // 標籤本身的操作
  const pinEl = e.target.closest(".pin");
  if (pinEl) {
    e.stopPropagation();
    const id = pinEl.dataset.pin, p = pins.find((x) => x.id === id);
    if (e.target.closest(".pin-head, .pin-label")) { pinOpen === id ? closePin() : openPin(id); return; }
    const color = e.target.closest("[data-color]");
    if (color) {
      p.color = color.dataset.color;
      const ta = $(".pin-input", pinEl); if (ta) p.text = ta.value;
      savePins(); renderPins(); return;
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "edit") openPin(id, true);
    else if (act === "cancel") { if (!p.text.trim()) closePin(); else openPin(id); }
    else if (act === "save") { p.text = $(".pin-input", pinEl).value.trim(); p.updated = new Date().toISOString(); savePins(); if (!p.text) closePin(); else { openPin(id); toast("標籤已儲存"); } }
    else if (act === "delete") deletePin(id);
    return;
  }
  // 釘選模式：在模組上新增標籤
  if (!document.body.classList.contains("pinning")) return;
  const m = e.target.closest(".module");
  if (!m) return;
  e.preventDefault(); e.stopPropagation();
  setPinning(false);
  createPinAt(m, e.clientX, e.clientY);
}, true);

// 在模組 m 的螢幕座標 (cx, cy) 建立標籤；K 線圖內會綁定到那根 K 棒
function createPinAt(m, cx, cy) {
  const r = m.getBoundingClientRect();
  const p = {
    id: Math.random().toString(36).slice(2, 10), module: m.dataset.id,
    x: +(((cx - r.left) / r.width) * 100).toFixed(2), y: +(((cy - r.top) / r.height) * 100).toFixed(2),
    text: "", color: "amber", created: new Date().toISOString(), dataDate: state.market?.date || "",
  };
  if (p.module === "kline") { const a = klineAnchorAt(cx, cy); if (a) p.anchor = a; }
  pins.push(p); savePins();
  openPin(p.id, true);
  return p;
}

$("#board").addEventListener("keydown", (e) => {
  const ta = e.target.closest(".pin-input");
  if (ta && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('[data-act="save"]', ta.closest(".pin")).click(); }
});
// 點空白處或 Esc 關閉
document.addEventListener("pointerdown", (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (pinOpen && !t?.closest(".pin") && !t?.closest("#drawer")) closePin();
});
addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.body.classList.contains("pinning")) setPinning(false);
  else if (pinOpen) closePin();
});

// 側欄「我的標註」清單
function openPinList() {
  $("#drawerKicker").textContent = "我的標註";
  $("#drawerTitle").textContent = `${pins.length} 則標籤`;
  const compact = document.body.classList.contains("pins-compact");
  $("#drawerActions").innerHTML = `<button class="btn ghost sm" id="pinCompact" aria-pressed="${compact}">${compact ? "顯示標籤文字" : "只顯示大頭釘"}</button>`;
  $("#drawerStats").innerHTML = "";
  const groups = Object.keys(MODULES).map((id) => [id, pins.filter((p) => p.module === id)]).filter(([, l]) => l.length);
  $("#drawerBody").innerHTML = pins.length ? groups.map(([id, list]) => `
    <div class="pin-group"><div class="eyebrow">${esc(MODULES[id].name)}${layout.hidden.includes(id) ? "（模組已隱藏）" : ""}</div>
      ${list.map((p) => `<div class="pin-row" style="--pc:${pinColor(p.color)}">
        <button class="pin-row-main" data-go="${p.id}" title="跳到這個標籤">
          <i></i><span class="pin-row-text">${p.anchor ? `<span class="pin-row-anchor">📍 ${esc(anchorText(p.anchor))}</span>` : ""}${esc(p.text) || "（空白標籤）"}</span>
          <span class="faint mono" style="font-size:12.5px">資料 ${esc(p.dataDate)}<br>${fmtStamp(p.updated || p.created)}</span>
        </button>
        <button class="pin-row-del" data-del="${p.id}" title="刪除這個標籤" aria-label="刪除標籤：${esc(p.text.split("\n")[0].slice(0, 20) || "空白標籤")}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
        </button>
      </div>`).join("")}
    </div>`).join("")
    : `<div class="watch-empty" style="padding:40px 20px"><div class="watch-empty-icon" style="color:var(--brand)">${PIN_ICON}</div>
        <b>還沒有標籤</b><p class="faint">點右上角的 📌 按鈕，再點模組上任何位置，就能釘上自己的筆記。</p></div>`;
  $$("#drawerBody [data-del]").forEach((b) => b.addEventListener("click", () => {
    const row = b.closest(".pin-row");
    row.classList.add("removing");
    setTimeout(() => deletePin(b.dataset.del), 180);
  }));
  $$("#drawerBody [data-go]").forEach((b) => b.addEventListener("click", () => {
    const p = pins.find((x) => x.id === b.dataset.go);
    if (layout.hidden.includes(p.module)) { layout.hidden = layout.hidden.filter((x) => x !== p.module); saveLayout(); applyLayout(); }
    closeDrawer();
    goToModule(p.module);
    if (p.anchor) {
      if (state.klineView !== "chart") { state.klineView = "chart"; $$("#klineView button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.view === "chart")); }
      const i = KL.idx?.get(p.anchor.t), N = state.kline.length;
      if (i != null && (i < KL.win.s || i >= KL.win.e)) {
        const len = KL.win.e - KL.win.s, st = Math.max(0, Math.min(N - len, i - Math.floor(len / 2)));
        KL.win = { s: st, e: st + len }; syncRangeButtons();
      }
      renderKline();
    }
    const m = $(`.module[data-id="${p.module}"]`);
    m.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => openPin(p.id), 350);
  }));
  $("#pinCompact")?.addEventListener("click", () => {
    document.body.classList.toggle("pins-compact");
    localStorage.setItem("ts-pins-compact", document.body.classList.contains("pins-compact") ? "1" : "");
    renderPins(); openPinList();
  });
  if (!$("#drawer").classList.contains("open")) openDrawer();
}
$("#navPins").addEventListener("click", (e) => { e.preventDefault(); openPinList(); });
if (localStorage.getItem("ts-pins-compact")) document.body.classList.add("pins-compact");
renderPins();

// ==========================================================================
// 自訂右鍵選單：依點擊位置提供對應操作
//   · 輸入框、文字框保留瀏覽器原生選單（才能貼上）
//   · 按住 Shift 再按右鍵 → 原生選單
//   · 鍵盤：選單鍵或 Shift＋F10 開啟，方向鍵移動，Enter 執行，Esc 關閉
// ==========================================================================
const CTX_ICONS = {
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  star: '<path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95z"/>',
  open: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  up: '<path d="m18 15-6-6-6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', top: '<path d="M5 4h14"/><path d="m18 14-6-6-6 6"/><path d="M12 8v13"/>',
  move: '<path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/>',
  hide: '<path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-10-8-10-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.2M1 1l22 22"/>',
  show: '<path d="M2 12s3-8 10-8 10 8 10 8-3 8-10 8S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  theme: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  side: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  space: '<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  brief: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/>',
};
const ctxIcon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${CTX_ICONS[k] || ""}</svg>`;
let ctxActions = [];
let ctxReturnFocus = null;

function moveModule(id, to) {
  const visible = layout.order.filter((x) => !layout.hidden.includes(x));
  const i = visible.indexOf(id);
  let target;
  if (to === "top") target = visible[0];
  else if (to === "up") target = visible[i - 1];
  else if (to === "down") target = visible[i + 1];
  if (!target || target === id) return;
  const order = layout.order.filter((x) => x !== id);
  let j = order.indexOf(target) + (to === "down" ? 1 : 0);
  order.splice(j, 0, id);
  layout.order = order; saveLayout(); flip(() => applyLayout());
  setTimeout(() => $(`.module[data-id="${id}"]`).scrollIntoView({ behavior: "smooth", block: "nearest" }), 340);
}

function ctxGroups(target, cx, cy) {
  const groups = [];
  const t = target instanceof Element ? target : document.body;

  // 1. 標籤
  const pinEl = t.closest(".pin");
  if (pinEl) {
    const p = pins.find((x) => x.id === pinEl.dataset.pin);
    if (p) groups.push({ title: p.anchor ? `標籤 · ${anchorText(p.anchor)}` : "標籤", items: [
      { icon: "edit", label: "編輯標籤", run: () => openPin(p.id, true) },
      { colors: true, pin: p },
      { icon: "trash", label: "刪除標籤", danger: true, run: () => deletePin(p.id) },
    ] });
  }

  // 2. 個股
  const code = t.closest("[data-code]")?.dataset.code || t.closest("tr")?.querySelector("[data-star]")?.dataset.star || t.closest("[data-star]")?.dataset.star;
  const s = code && state.market?.stocks.find((x) => x.code === code);
  if (s) groups.push({ title: `${s.name} ${s.code}`, items: [
    { icon: "open", label: "開啟個股面板", run: () => openStock(s.code) },
    { icon: "star", label: isWatched(s.code) ? "移出自選股" : "加入自選股", kbd: isWatched(s.code) ? "★" : "☆", run: () => toggleWatch(s.code, s.name) },
    portfolio.some((h) => h.code === s.code)
      ? { icon: "brief", label: "管理我的持股", run: () => openHolding(s.code) }
      : { icon: "brief", label: "加入持股…", run: () => openLotForm({ code: s.code }) },
  ] });

  // 3. 模組
  const m = t.closest(".module");
  if (m) {
    const id = m.dataset.id, name = MODULES[id].name;
    const items = [];
    const a = id === "kline" ? klineAnchorAt(cx, cy) : null;
    items.push({ icon: "pin", label: a ? `釘在 K 棒 ${a.t.slice(5).replace("-", "/")}${a.snap ? `（${a.snap}）` : ""}` : "在這裡釘上標籤", accent: true,
      run: () => createPinAt(m, cx, cy) });
    if (id === "kline" && state.klineView === "chart") items.push({ icon: "reset", label: "重設 K 線縮放", kbd: "雙擊", run: () => { setRangeWindow(); syncRangeButtons(); renderKline(); } });
    groups.push({ title: name, items });
    const visible = layout.order.filter((x) => !layout.hidden.includes(x));
    const idx = visible.indexOf(id);
    groups.push({ title: "版面", items: [
      { sizes: true, id },
      { icon: "up", label: "往前移一格", disabled: idx <= 0, run: () => moveModule(id, "up") },
      { icon: "down", label: "往後移一格", disabled: idx >= visible.length - 1, run: () => moveModule(id, "down") },
      { icon: "top", label: "移到最前面", disabled: idx <= 0, run: () => moveModule(id, "top") },
      { icon: "space", label: inSpace(id) ? "移出我的空間" : "加入我的空間", run: () => toggleSpace(id) },
      { icon: "move", label: "拖曳排版模式", run: () => setEditing(true) },
      curBoard === "space" ? null : { icon: "hide", label: `隱藏「${name}」`, danger: true, run: () => { layout.hidden = [...new Set([...layout.hidden, id])]; saveLayout(); flip(() => applyLayout()); toast(`已隱藏「${name}」，可在版面編輯列加回`); } },
    ].filter(Boolean) });
  }

  // 4. 全域
  const global = [];
  if (layout.hidden.length) global.push({ icon: "show", label: `顯示已隱藏模組（${layout.hidden.length}）`, run: () => { layout.hidden = []; saveLayout(); flip(() => applyLayout()); } });
  global.push(
    { icon: "list", label: "我的標註", kbd: String(pins.length), run: () => openPinList() },
    { icon: "theme", label: currentTheme() === "dark" ? "切換淺色主題" : "切換深色主題", run: () => $("#themeBtn").click() },
    { icon: "side", label: document.body.classList.contains("side-collapsed") ? "展開側欄" : "收合側欄", run: () => setSidebar(!document.body.classList.contains("side-collapsed")) },
  );
  groups.push({ title: null, items: global });
  return groups;
}

function openCtx(target, cx, cy) {
  hideTip();
  const menu = $("#ctxMenu");
  ctxActions = [];
  const groups = ctxGroups(target, cx, cy);
  menu.innerHTML = groups.map((g, gi) => `
    ${gi ? '<div class="ctx-sep" role="separator"></div>' : ""}
    ${g.title ? `<div class="ctx-title">${esc(g.title)}</div>` : ""}
    ${g.items.map((it) => {
      if (it.sizes) {
        const cur = spanOf(it.id);
        return `<div class="ctx-row" role="group" aria-label="模組寬度"><span class="ctx-row-label">寬度</span>${SPANS.map(([v, l]) => {
          const k = ctxActions.push(() => { layout.span[it.id] = v; saveLayout(); flip(() => applyLayout()); }) - 1;
          return `<button class="ctx-chip" role="menuitemradio" aria-checked="${cur === v}" data-k="${k}">${l}</button>`;
        }).join("")}</div>`;
      }
      if (it.colors) {
        return `<div class="ctx-row" role="group" aria-label="標籤顏色"><span class="ctx-row-label">顏色</span>${PIN_COLORS.map(([k2, v]) => {
          const k = ctxActions.push(() => { it.pin.color = k2; savePins(); renderPins(); }) - 1;
          return `<button class="ctx-swatch" role="menuitemradio" aria-checked="${it.pin.color === k2}" aria-label="${k2}" data-k="${k}" style="--sw:${v}"></button>`;
        }).join("")}</div>`;
      }
      const k = ctxActions.push(it.run) - 1;
      return `<button class="ctx-item ${it.danger ? "danger" : ""} ${it.accent ? "accent" : ""}" role="menuitem" data-k="${k}" ${it.disabled ? "disabled" : ""}>
        ${ctxIcon(it.icon)}<span>${esc(it.label)}</span>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ""}</button>`;
    }).join("")}`).join("") +
    `<div class="ctx-foot">Shift＋右鍵：瀏覽器原生選單</div>`;
  menu.hidden = false;
  // 位置：避免超出視窗
  const r = menu.getBoundingClientRect();
  const x = Math.min(cx, innerWidth - r.width - 8), y = cy + r.height > innerHeight - 8 ? Math.max(8, cy - r.height) : cy;
  menu.style.left = `${Math.max(8, x)}px`;
  menu.style.top = `${y}px`;
  menu.classList.remove("show"); void menu.offsetWidth; menu.classList.add("show");
  ctxReturnFocus = document.activeElement;
  (menu.querySelector(".ctx-item:not([disabled])") || menu.querySelector("button"))?.focus({ preventScroll: true });
}
function closeCtx(restoreFocus = false) {
  const menu = $("#ctxMenu");
  if (menu.hidden) return;
  menu.hidden = true;
  if (restoreFocus) ctxReturnFocus?.focus?.({ preventScroll: true });
}

document.addEventListener("contextmenu", (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (e.shiftKey) return;                                                   // Shift＋右鍵：原生選單
  if (t?.closest("input, textarea, select, [contenteditable='true']")) return; // 文字框：保留貼上等功能
  if (t?.closest("#ctxMenu")) { e.preventDefault(); return; }
  e.preventDefault();
  openCtx(t, e.clientX, e.clientY);
});
$("#ctxMenu").addEventListener("click", (e) => {
  const b = e.target.closest("[data-k]");
  if (!b || b.disabled) return;
  const fn = ctxActions[+b.dataset.k];
  closeCtx();
  fn?.();
});
document.addEventListener("pointerdown", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest("#ctxMenu")) closeCtx();
}, true);
addEventListener("scroll", () => closeCtx(), { passive: true });
addEventListener("resize", () => closeCtx());
addEventListener("blur", () => closeCtx());
addEventListener("keydown", (e) => {
  const menu = $("#ctxMenu");
  // 鍵盤開啟：選單鍵或 Shift＋F10
  if ((e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) && menu.hidden) {
    const el = document.activeElement && document.activeElement !== document.body ? document.activeElement : $("#board");
    const r = el.getBoundingClientRect();
    e.preventDefault();
    openCtx(el, r.left + Math.min(40, r.width / 2), r.top + Math.min(30, r.height / 2));
    return;
  }
  if (menu.hidden) return;
  const items = $$("button:not([disabled])", menu);
  const i = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeCtx(true); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
  else if (e.key === "Home") { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === "End") { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === "Tab") { e.preventDefault(); closeCtx(true); }
}, true);

// ==========================================================================
// 我的持股：記錄每一筆買進（價格、股數、日期、備註），自動算均價、市值、損益
// 結構：[{ code, lots: [{ id, price, shares, date, note }] }]，存在 localStorage
// 價格採用最新收盤價（盤後資料），未計手續費與證交稅
// ==========================================================================
const PF_KEY = "ts-portfolio";
let portfolio = (() => { try { return JSON.parse(localStorage.getItem(PF_KEY)) || []; } catch { return []; } })();
const savePf = () => localStorage.setItem(PF_KEY, JSON.stringify(portfolio));
const pfId = () => Math.random().toString(36).slice(2, 10);
const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const stockOf = (code) => state.market?.stocks.find((x) => x.code === code);
const fmtShares = (n) => (n % 1000 === 0 ? `${fmt(n / 1000, 0)} 張` : n >= 1000 ? `${fmt(Math.floor(n / 1000), 0)} 張 ${fmt(n % 1000, 0)} 股` : `${fmt(n, 0)} 股`);
const money = (v, d = 0) => `${v < 0 ? "−" : ""}${fmt(Math.abs(v), d)}`;
const PF_PALETTE = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b"]; // 產業配置用的分類色（固定順序）

function position(h) {
  const s = stockOf(h.code);
  const shares = h.lots.reduce((a, l) => a + l.shares, 0);
  const cost = h.lots.reduce((a, l) => a + l.price * l.shares, 0);
  const close = s?.close ?? null;
  const mv = close != null ? close * shares : null;
  // 今日漲跌：優先用官方漲跌價差（精確），舊資料才用漲跌幅回推
  const chg = s ? (s.chg ?? s.close - s.close / (1 + s.pct / 100)) : null;
  return {
    code: h.code, name: s?.name ?? h.name ?? h.code, ind: s?.ind ?? "—", s, shares, cost,
    avg: shares ? cost / shares : 0, close, mv,
    pnl: mv != null ? mv - cost : null, pnlPct: mv != null && cost ? ((mv - cost) / cost) * 100 : null,
    day: chg != null ? chg * shares : null, pct: s?.pct ?? null, lots: h.lots,
  };
}

function renderPortfolio() {
  if (!state.market) return;
  const pos = portfolio.map(position).filter((p) => p.shares > 0);
  const n = pos.length;
  $("#navPfCount").textContent = n;
  $("#mnPfCount").textContent = n || "";
  $("#pfSub").textContent = n
    ? `${n} 檔 · 依 ${state.market.date.replaceAll("-", "/")} 收盤價計算 · 未含手續費與證交稅`
    : "記錄你買進的股票、價格與股數，TideBot 會幫你算出均價、市值與損益";
  if (!n) {
    const none = `<p class="faint pf-none">尚無持股紀錄，<button class="linkish" data-pf-add>新增一筆</button>後這裡就會出現資料。</p>`;
    $("#pfAllocBody").innerHTML = none; $("#pfNotesBody").innerHTML = none; $("#pfTableBody").innerHTML = none;
    $("#pfKpis").innerHTML = `<div class="card pf-empty">
      <div class="watch-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="stroke:var(--brand)"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/></svg></div>
      <h2>還沒有持股紀錄</h2>
      <p class="faint">新增你買進的股票、價格與股數。之後 TideBot 會每天用最新收盤價，幫你算出均價、市值、損益與產業配置。</p>
      <button class="btn primary" data-pf-add>＋ 新增第一筆持股</button>
    </div>`;
    return;
  }
  const live = pos.filter((p) => p.mv != null);
  const cost = pos.reduce((a, p) => a + p.cost, 0);
  const mv = live.reduce((a, p) => a + p.mv, 0);
  const liveCost = live.reduce((a, p) => a + p.cost, 0);
  const pnl = mv - liveCost, pnlPct = liveCost ? (pnl / liveCost) * 100 : 0;
  const day = live.reduce((a, p) => a + (p.day ?? 0), 0);
  const dayPct = mv - day ? (day / (mv - day)) * 100 : 0;
  const winN = live.filter((p) => p.pnl > 0).length, loseN = live.filter((p) => p.pnl < 0).length;
  const upN = live.filter((p) => p.pct > 0).length, dnN = live.filter((p) => p.pct < 0).length;
  const sorted = [...pos].sort((a, b) => (b.mv ?? 0) - (a.mv ?? 0));
  const top = sorted[0];
  // 產業配置
  const byInd = {};
  live.forEach((p) => { byInd[p.ind] = (byInd[p.ind] || 0) + p.mv; });
  let inds = Object.entries(byInd).sort((a, b) => b[1] - a[1]);
  if (inds.length > 5) inds = [...inds.slice(0, 4), ["其他", inds.slice(4).reduce((a, x) => a + x[1], 0)]];
  const colorOf = (name, i) => (name === "其他" ? "var(--flat)" : PF_PALETTE[i]);
  const w = (p) => (mv && p.mv ? (p.mv / mv) * 100 : 0);

  // 持股動態（依現有資料整理的事實，不是建議）
  const notes = [];
  const fiS = live.map((p) => ({ p, fi: p.s?.fi ?? 0, it: p.s?.it ?? 0 }));
  fiS.filter((x) => Math.abs(x.fi) >= 0.5).sort((a, b) => Math.abs(b.fi) - Math.abs(a.fi)).slice(0, 3).forEach(({ p, fi }) =>
    notes.push({ tone: dirOf(fi), tag: "外資", text: `外資今日${fi > 0 ? "買超" : "賣超"} <b>${esc(p.name)}</b> 約 ${fmt(Math.abs(fi), 1)} 億` }));
  fiS.filter((x) => Math.abs(x.it) >= 0.3).sort((a, b) => Math.abs(b.it) - Math.abs(a.it)).slice(0, 2).forEach(({ p, it }) =>
    notes.push({ tone: dirOf(it), tag: "投信", text: `投信今日${it > 0 ? "買超" : "賣超"} <b>${esc(p.name)}</b> 約 ${fmt(Math.abs(it), 1)} 億` }));
  live.filter((p) => p.s?.limit).forEach((p) => notes.push({ tone: p.s.limit > 0 ? "up" : "down", tag: p.s.limit > 0 ? "漲停" : "跌停", text: `<b>${esc(p.name)}</b> 今日${p.s.limit > 0 ? "漲停" : "跌停"}` }));
  live.filter((p) => p.close < p.avg).sort((a, b) => a.pnlPct - b.pnlPct).slice(0, 3).forEach((p) =>
    notes.push({ tone: "down", tag: "成本", text: `<b>${esc(p.name)}</b> 現價低於均價 ${fmt(Math.abs(p.pnlPct), 1)}%` }));
  if (inds[0] && mv && inds[0][1] / mv >= 0.6) notes.push({ tone: "warn", tag: "集中度", text: `持股有 <b>${fmt((inds[0][1] / mv) * 100, 1)}%</b> 集中在「${esc(inds[0][0])}」` });
  if (live.length >= 2) {
    const best = [...live].sort((a, b) => b.pct - a.pct)[0], worst = [...live].sort((a, b) => a.pct - b.pct)[0];
    notes.push({ tone: dirOf(best.pct), tag: "今日", text: `今日表現最好：<b>${esc(best.name)}</b> ${signed(best.pct)}%；最弱：<b>${esc(worst.name)}</b> ${signed(worst.pct)}%` });
  }

  const card = (i, html) => `<div class="card stat hud">${html}</div>`;
  $("#pfKpis").innerHTML = `
      ${card(0, `<div class="stat-label">${icon("value")}持股市值</div>
        <div class="stat-value">${countSpan(mv, 0, 0.97)}<small>元</small></div>
        <div class="stat-foot"><span>投入成本 <b>${money(cost)}</b></span><span>${n} 檔</span></div>`)}
      ${card(1, `<div class="stat-label">${icon("otc")}未實現損益</div>
        <div class="stat-value ${dirOf(pnl)}">${arrow(pnl)} ${money(pnl)}<small>元</small></div>
        <div class="stat-delta ${dirOf(pnl)}"><span class="pill ${dirOf(pnl)}">${signed(pnlPct)}%</span></div>
        <div class="stat-foot"><span>獲利 <b class="up">${winN}</b> 檔</span><span>虧損 <b class="down">${loseN}</b> 檔</span></div>`)}
      ${card(2, `<div class="stat-label">${icon("breadth")}今日損益</div>
        <div class="stat-value ${dirOf(day)}">${arrow(day)} ${money(day)}<small>元</small></div>
        <div class="stat-delta ${dirOf(day)}"><span class="pill ${dirOf(day)}">${signed(dayPct)}%</span></div>
        <div class="stat-foot"><span>上漲 <b class="up">${upN}</b></span><span>下跌 <b class="down">${dnN}</b></span></div>`)}
      ${card(3, `<div class="stat-label">${icon("inst")}最大持股</div>
        <div class="stat-value" style="font-size:24px">${esc(top.name)}<small>${fmt(w(top), 1)}%</small></div>
        <div class="stat-foot"><span>市值 <b>${top.mv != null ? money(top.mv) : "—"}</b></span></div>
        <div class="stat-foot"><span>最大產業 <b>${inds[0] ? `${esc(inds[0][0])} ${fmt((inds[0][1] / mv) * 100, 1)}%` : "—"}</b></span></div>`)}
`;
  $("#pfAllocBody").innerHTML = `
          <div class="eyebrow" style="margin-bottom:8px">產業</div>
          <div class="pf-alloc" role="img" aria-label="產業配置：${inds.map(([k, v]) => `${k} ${((v / mv) * 100).toFixed(1)}%`).join("、")}">
            <div class="pf-alloc-bar">${inds.map(([k, v], i) => `<span style="width:${(v / mv) * 100}%; background:${colorOf(k, i)}" title="${esc(k)} ${((v / mv) * 100).toFixed(1)}%"></span>`).join("")}</div>
            <div class="pf-alloc-legend">${inds.map(([k, v], i) => `<span><i style="background:${colorOf(k, i)}"></i>${esc(k)} <b>${((v / mv) * 100).toFixed(1)}%</b></span>`).join("")}</div>
          </div>
          <div class="eyebrow" style="margin:18px 0 8px">個股</div>
          <div class="pf-weights">${sorted.slice(0, 8).map((p) => `
            <button class="pf-weight" data-pf-row="${esc(p.code)}" title="查看 ${esc(p.name)} 個股資訊">
              <span class="pf-weight-name">${esc(p.name)}</span>
              <span class="pf-weight-bar"><i style="width:${w(p)}%"></i></span>
              <b>${fmt(w(p), 1)}%</b>
            </button>`).join("")}</div>
`;
  $("#pfNotesBody").innerHTML = `          ${notes.length ? `<ul class="pf-notes">${notes.map((x) => `<li class="tone-${x.tone}"><span class="pf-note-tag">${x.tag}</span><span>${x.text}</span></li>`).join("")}</ul>`
            : `<p class="faint">今天你的持股沒有特別的法人進出或價格事件。</p>`}
`;
  $("#pfTableBody").innerHTML = `        <div class="table-wrap pf-table"><table class="data">
          <thead><tr><th class="left">股票</th><th>股數</th><th>均價</th><th>現價</th><th>今日</th><th>市值</th><th class="pc-cost">成本</th><th>未實現損益</th><th>報酬率</th><th class="pc-w">占比</th><th class="pc-inst">外資（億）</th><th class="pc-inst">投信（億）</th><th></th></tr></thead>
          <tbody>${sorted.map((p) => `<tr data-pf-row="${esc(p.code)}" tabindex="0" title="點一下查看 ${esc(p.name)} 個股資訊">
            <td class="left"><span class="stock-name">${esc(p.name)}</span>${p.s?.limit === 1 ? '<span class="limit-tag up">漲停</span>' : p.s?.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}<div class="code">${esc(p.code)} · ${esc(p.ind)}${p.lots.length > 1 ? ` · ${p.lots.length} 筆` : ""}</div></td>
            <td>${fmtShares(p.shares)}</td>
            <td>${fmt(p.avg, 2)}</td>
            <td>${p.close != null ? fmt(p.close) : '<span class="faint">今日無交易</span>'}</td>
            <td>${p.pct != null ? `<span class="chg-pill ${dirOf(p.pct)}">${arrow(p.pct)} ${signed(p.pct)}%</span><div class="code ${dirOf(p.day ?? 0)}">${p.day != null ? money(p.day) : ""}</div>` : "—"}</td>
            <td>${p.mv != null ? money(p.mv) : "—"}</td>
            <td class="pc-cost">${money(p.cost)}</td>
            <td class="${dirOf(p.pnl ?? 0)}">${p.pnl != null ? `${arrow(p.pnl)} ${money(p.pnl)}` : "—"}</td>
            <td>${p.pnlPct != null ? `<span class="chg-pill ${dirOf(p.pnlPct)}">${signed(p.pnlPct)}%</span>` : "—"}</td>
            <td class="pc-w"><div class="val-cell">${fmt(w(p), 1)}%<div class="val-bar"><i style="width:${w(p)}%"></i></div></div></td>
            <td class="pc-inst ${dirOf(p.s?.fi ?? 0)}">${p.s ? signed(p.s.fi, 2) : "—"}</td>
            <td class="pc-inst ${dirOf(p.s?.it ?? 0)}">${p.s ? signed(p.s.it, 2) : "—"}</td>
            <td class="pf-act"><button class="icon-btn sm" data-pf-edit="${esc(p.code)}" title="管理這檔持股" aria-label="管理 ${esc(p.name)} 持股">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button></td>
          </tr>`).join("")}</tbody>
          <tfoot><tr><td class="left"><b>合計</b></td><td></td><td></td><td></td>
            <td class="${dirOf(day)}">${money(day)}</td><td><b>${money(mv)}</b></td><td class="pc-cost">${money(cost)}</td>
            <td class="${dirOf(pnl)}"><b>${arrow(pnl)} ${money(pnl)}</b></td><td><span class="chg-pill ${dirOf(pnlPct)}">${signed(pnlPct)}%</span></td>
            <td class="pc-w">100%</td><td class="pc-inst"></td><td class="pc-inst"></td><td></td></tr></tfoot>
        </table></div>
`;
  animateCounts($("#pfKpis"));
}

// ---------- 事件：持股頁 ----------
$("#content").addEventListener("click", (e) => {
  if (e.target.closest("[data-pf-add]")) { openLotForm(); return; }
  const ed = e.target.closest("[data-pf-edit]");
  if (ed) { e.stopPropagation(); openHolding(ed.dataset.pfEdit); return; }
  const row = e.target.closest("[data-pf-row]");
  if (row) openStock(row.dataset.pfRow);
});
$("#content").addEventListener("keydown", (e) => {
  const row = e.target.closest("tr[data-pf-row]");
  if (row && e.key === "Enter") openStock(row.dataset.pfRow);
});

// ==========================================================================
// 頁面切換（#/ ＝ 市場總覽、#/portfolio ＝ 我的持股）
// ==========================================================================
const PAGES = { overview: "市場總覽", inst: "法人動向", margin: "融資融券", portfolio: "我的持股", space: "我的空間" };
const currentPage = () => { const h = location.hash.replace(/^#\//, ""); return PAGES[h] ? h : "overview"; };
function route() {
  const pg = currentPage();
  $$(".page").forEach((p) => { p.hidden = p.dataset.page !== pg; });
  document.body.dataset.page = pg;
  $$("[data-nav]").forEach((a) => {
    const on = a.dataset.nav === pg || (a.dataset.navAlso || "").split(" ").includes(pg);
    a.classList.toggle("active", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  $(".page-title").textContent = PAGES[pg];
  document.title = `${PAGES[pg]} · TideBot 潮汐機器人`;
  setEditing(false); setPinning(false);
  closeCtx();
  useBoard(pg);
  ensureChips();
  placeBot();
  window.scrollTo({ top: 0 });
}
// 從其他頁面跳回市場總覽（例如點側欄的自選股）
function goPage(pg) {
  if (currentPage() === pg) return;
  history.pushState(null, "", pg === "overview" ? "#/" : `#/${pg}`);
  route();
}
const goOverview = () => goPage("overview");
// 跳到某個模組所在的頁面：目前頁面有它就留著，否則回它的原生頁面
function goToModule(id) { if (!layout.order.includes(id)) goPage(MODULES[id].page); }
addEventListener("hashchange", route);

// ---------- 新增／編輯一筆買進 ----------
function openLotForm({ code = null, lotId = null } = {}) {
  const h = code && portfolio.find((x) => x.code === code);
  const lot = h && lotId ? h.lots.find((l) => l.id === lotId) : null;
  const s0 = code ? stockOf(code) : null;
  $("#drawerKicker").textContent = "我的持股";
  $("#drawerTitle").textContent = lot ? "編輯買進紀錄" : "新增持股";
  $("#drawerActions").innerHTML = "";
  $("#drawerStats").innerHTML = "";
  const unit = lot && lot.shares % 1000 !== 0 ? "share" : "lot";
  $("#drawerBody").innerHTML = `
    <form class="pf-form" id="pfForm" novalidate autocomplete="off">
      <div class="field">
        <label for="pfStock">股票</label>
        <div class="pf-stock">
          <input id="pfStock" type="text" placeholder="輸入代號或名稱，例：2330" value="${s0 ? esc(`${s0.code} ${s0.name}`) : ""}" ${lot ? "disabled" : ""} aria-autocomplete="list" aria-controls="pfSuggest">
          <div class="search-results" id="pfSuggest" role="listbox"></div>
        </div>
        <div class="field-hint" id="pfStockHint">${s0 ? `今日收盤 <b>${fmt(s0.close)}</b>　<span class="${dirOf(s0.pct)}">${signed(s0.pct)}%</span>　${esc(s0.ind)}` : "從清單選一檔股票"}</div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="pfPrice">買進價格（元）</label>
          <input id="pfPrice" type="number" inputmode="decimal" min="0" step="0.01" value="${lot ? lot.price : ""}" placeholder="${s0 ? s0.close : "例：580"}">
        </div>
        <div class="field">
          <label for="pfQty">數量</label>
          <div class="qty">
            <input id="pfQty" type="number" inputmode="numeric" min="1" step="1" value="${lot ? (unit === "lot" ? lot.shares / 1000 : lot.shares) : ""}" placeholder="例：1">
            <div class="seg" role="group" aria-label="數量單位" id="pfUnit">
              <button type="button" data-unit="lot" aria-pressed="${unit === "lot"}">張</button>
              <button type="button" data-unit="share" aria-pressed="${unit === "share"}">股</button>
            </div>
          </div>
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="pfDate">買進日期</label>
          <input id="pfDate" type="date" value="${lot?.date || todayISO()}" max="${todayISO()}">
        </div>
        <div class="field">
          <label for="pfNote">備註（選填）</label>
          <input id="pfNote" type="text" maxlength="60" value="${esc(lot?.note || "")}" placeholder="例：長期存股">
        </div>
      </div>
      <div class="pf-preview" id="pfPreview" aria-live="polite"></div>
      <div class="field-error" id="pfError" role="alert"></div>
      <div class="pf-form-actions">
        ${h ? `<button type="button" class="btn ghost" id="pfBack">返回</button>` : ""}
        <span style="flex:1"></span>
        <button type="submit" class="btn primary">${lot ? "儲存修改" : "加入持股"}</button>
      </div>
    </form>`;
  let picked = s0;
  const input = $("#pfStock"), sug = $("#pfSuggest");
  const price = $("#pfPrice"), qty = $("#pfQty");
  const unitOf = () => $("#pfUnit [aria-pressed='true']").dataset.unit;
  const sharesOf = () => Math.round((+qty.value || 0) * (unitOf() === "lot" ? 1000 : 1));
  const preview = () => {
    const p = +price.value, sh = sharesOf();
    if (!(p > 0 && sh > 0)) { $("#pfPreview").innerHTML = ""; return; }
    const cost = p * sh;
    let html = `成本 <b>${fmt(p, 2)} × ${fmt(sh, 0)} 股 ＝ ${money(cost)} 元</b>`;
    if (picked) {
      const pnl = (picked.close - p) * sh;
      html += `<br>以今日收盤 ${fmt(picked.close)} 計算：<b class="${dirOf(pnl)}">${arrow(pnl)} ${money(pnl)} 元（${signed(((picked.close - p) / p) * 100)}%）</b>`;
    }
    $("#pfPreview").innerHTML = html;
  };
  const pick = (s) => {
    picked = s; input.value = `${s.code} ${s.name}`; sug.classList.remove("open");
    $("#pfStockHint").innerHTML = `今日收盤 <b>${fmt(s.close)}</b>　<span class="${dirOf(s.pct)}">${signed(s.pct)}%</span>　${esc(s.ind)}`;
    price.placeholder = s.close;
    if (!price.value) price.value = s.close;
    preview(); qty.focus();
  };
  input.addEventListener("input", () => {
    picked = null;
    const q = input.value.trim().toLowerCase();
    if (!q) { sug.classList.remove("open"); return; }
    const hits = state.market.stocks.filter((s) => s.code.startsWith(q) || s.name.toLowerCase().includes(q)).slice(0, 6);
    sug.innerHTML = hits.length ? hits.map((s, i) => `<div class="sr-row ${i ? "" : "sel"}" role="option" data-code="${esc(s.code)}"><span class="code">${esc(s.code)}</span><span class="stock-name">${esc(s.name)}</span><span class="num">${fmt(s.close)}</span><span class="num ${dirOf(s.pct)}">${signed(s.pct)}%</span></div>`).join("")
      : `<div class="sr-empty">找不到符合的股票</div>`;
    sug.classList.add("open");
    $$(".sr-row", sug).forEach((r) => r.addEventListener("mousedown", (ev) => { ev.preventDefault(); pick(stockOf(r.dataset.code)); }));
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && sug.classList.contains("open")) { e.preventDefault(); const r = $(".sr-row.sel", sug); if (r) pick(stockOf(r.dataset.code)); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = $$(".sr-row", sug); if (!rows.length) return; e.preventDefault();
      let i = rows.findIndex((r) => r.classList.contains("sel")); rows[i]?.classList.remove("sel");
      i = (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length; rows[i].classList.add("sel");
    }
  });
  input.addEventListener("blur", () => setTimeout(() => sug.classList.remove("open"), 120));
  $$("#pfUnit button").forEach((b) => b.addEventListener("click", () => { $$("#pfUnit button").forEach((x) => x.setAttribute("aria-pressed", x === b)); preview(); }));
  price.addEventListener("input", preview); qty.addEventListener("input", preview);
  $("#pfBack")?.addEventListener("click", () => openHolding(code));
  $("#pfForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const err = (m, el) => { $("#pfError").textContent = m; el?.focus(); };
    if (!picked) return err("請從清單選擇一檔股票", input);
    const p = +price.value, sh = sharesOf();
    if (!(p > 0)) return err("請輸入大於 0 的買進價格", price);
    if (!(sh > 0)) return err("請輸入數量（至少 1 股）", qty);
    if (unitOf() === "share" && !Number.isInteger(+qty.value)) return err("股數請輸入整數", qty);
    const data = { price: +p.toFixed(2), shares: sh, date: $("#pfDate").value || todayISO(), note: $("#pfNote").value.trim() };
    let hh = portfolio.find((x) => x.code === picked.code);
    if (lot) Object.assign(lot, data);
    else {
      if (!hh) { hh = { code: picked.code, name: picked.name, lots: [] }; portfolio.push(hh); }
      hh.lots.push({ id: pfId(), ...data });
    }
    savePf(); renderPortfolio(); refreshPfBadges();
    toast(lot ? `已更新 <b>${esc(picked.name)}</b> 的買進紀錄` : `已加入持股：<b>${esc(picked.name)}</b> ${fmtShares(sh)} @ ${fmt(p, 2)}`);
    openHolding(picked.code);
  });
  const first = lot || input.disabled ? price : input;
  if (!$("#drawer").classList.contains("open")) openDrawer(first);
  else first.focus({ preventScroll: true });
  preview();
}

// ---------- 單一持股管理（買進紀錄列表） ----------
function openHolding(code) {
  const h = portfolio.find((x) => x.code === code);
  if (!h || !h.lots.length) { closeDrawer(); return; }
  const p = position(h);
  $("#drawerKicker").textContent = `我的持股 · ${p.code} · ${p.ind}`;
  $("#drawerTitle").textContent = p.name;
  $("#drawerActions").innerHTML = `<button class="btn ghost sm" id="pfToStock">個股資訊</button>`;
  $("#drawerStats").innerHTML = `
    <div><span>持有</span><b>${fmtShares(p.shares)}</b></div>
    <div><span>均價／現價</span><b>${fmt(p.avg, 2)} / ${p.close != null ? fmt(p.close) : "—"}</b></div>
    <div><span>未實現損益</span><b class="${dirOf(p.pnl ?? 0)}">${p.pnl != null ? `${money(p.pnl)}（${signed(p.pnlPct)}%）` : "—"}</b></div>`;
  const lots = [...h.lots].sort((a, b) => (a.date < b.date ? 1 : -1));
  $("#drawerBody").innerHTML = `
    <div class="pf-lots">
      <div class="eyebrow" style="margin-bottom:10px">買進紀錄 · ${lots.length} 筆</div>
      ${lots.map((l) => {
        const pnl = p.close != null ? (p.close - l.price) * l.shares : null;
        return `<div class="pf-lot">
          <div class="pf-lot-main">
            <b>${fmt(l.price, 2)} 元 × ${fmtShares(l.shares)}</b>
            <span class="faint mono">${esc(l.date)}${l.note ? ` · ${esc(l.note)}` : ""}</span>
          </div>
          <div class="pf-lot-pnl ${dirOf(pnl ?? 0)}">${pnl != null ? `${arrow(pnl)} ${money(pnl)}<small>${signed(((p.close - l.price) / l.price) * 100)}%</small>` : "—"}</div>
          <button class="icon-btn sm" data-lot-edit="${l.id}" title="編輯這筆" aria-label="編輯這筆買進紀錄"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
          <button class="icon-btn sm danger" data-lot-del="${l.id}" title="刪除這筆" aria-label="刪除這筆買進紀錄"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></button>
        </div>`;
      }).join("")}
      <div class="pf-form-actions" style="margin-top:14px">
        <button class="btn ghost danger-text" id="pfDelAll">刪除整檔持股</button>
        <span style="flex:1"></span>
        <button class="btn primary" id="pfAddLot">＋ 再買進一筆</button>
      </div>
      <p class="faint" style="font-size:12.5px; margin-top:14px; line-height:1.7">均價＝各筆買進金額加總 ÷ 總股數。損益依最新收盤價計算，尚未扣除手續費與證交稅。</p>
    </div>`;
  $("#pfToStock").addEventListener("click", () => openStock(code));
  $("#pfAddLot").addEventListener("click", () => openLotForm({ code }));
  $$("[data-lot-edit]").forEach((b) => b.addEventListener("click", () => openLotForm({ code, lotId: b.dataset.lotEdit })));
  $$("[data-lot-del]").forEach((b) => b.addEventListener("click", () => deleteLot(code, b.dataset.lotDel)));
  $("#pfDelAll").addEventListener("click", () => deleteHolding(code));
  if (!$("#drawer").classList.contains("open")) openDrawer();
}

function deleteLot(code, lotId) {
  const h = portfolio.find((x) => x.code === code);
  const i = h.lots.findIndex((l) => l.id === lotId);
  const [removed] = h.lots.splice(i, 1);
  const hi = portfolio.indexOf(h);
  if (!h.lots.length) portfolio.splice(hi, 1);
  savePf(); renderPortfolio(); refreshPfBadges();
  h.lots.length ? openHolding(code) : closeDrawer();
  toast(`已刪除一筆買進紀錄`, { label: "復原", run: () => {
    if (!portfolio.includes(h)) portfolio.splice(Math.min(hi, portfolio.length), 0, h);
    h.lots.splice(Math.min(i, h.lots.length), 0, removed);
    savePf(); renderPortfolio(); refreshPfBadges(); toast("已復原");
  } });
}
function deleteHolding(code) {
  const hi = portfolio.findIndex((x) => x.code === code);
  const [removed] = portfolio.splice(hi, 1);
  savePf(); renderPortfolio(); refreshPfBadges(); closeDrawer();
  toast(`已刪除持股：<b>${esc(stockOf(code)?.name || code)}</b>`, { label: "復原", run: () => {
    portfolio.splice(Math.min(hi, portfolio.length), 0, removed);
    savePf(); renderPortfolio(); refreshPfBadges(); toast("已復原");
  } });
}

// 個股面板裡的「我的持股」區塊
function pfStockBlock(code) {
  const h = portfolio.find((x) => x.code === code);
  if (!h) return `<div class="pf-inline"><div><b>我的持股</b><div class="faint" style="font-size:13px">尚未持有這檔股票</div></div>
    <button class="btn primary sm" data-pf-new="${esc(code)}">＋ 加入持股</button></div>`;
  const p = position(h);
  return `<div class="pf-inline held"><div><b>我的持股 · ${fmtShares(p.shares)}</b>
      <div style="font-size:13px">均價 ${fmt(p.avg, 2)}　<span class="${dirOf(p.pnl ?? 0)}">${p.pnl != null ? `${arrow(p.pnl)} ${money(p.pnl)} 元（${signed(p.pnlPct)}%）` : ""}</span></div></div>
    <button class="btn ghost sm" data-pf-manage="${esc(code)}">管理持股</button></div>`;
}
function refreshPfBadges() {
  const n = portfolio.filter((h) => h.lots.length).length;
  $("#navPfCount").textContent = n;
  $("#mnPfCount").textContent = n || "";
}
$("#drawerBody").addEventListener("click", (e) => {
  const nw = e.target.closest("[data-pf-new]"); if (nw) openLotForm({ code: nw.dataset.pfNew });
  const mg = e.target.closest("[data-pf-manage]"); if (mg) openHolding(mg.dataset.pfManage);
});

// ==========================================================================
// 籌碼分區：法人動向、融資融券
// 資料：data/chips.json（打開籌碼頁、我的空間有籌碼模組、或打開個股面板時才載入）
// 三個招牌視覺：籌碼條碼、雙潮匯流、散戶溫度計
// ==========================================================================
const CHIP_MODULES = ["instStreak", "instTrend", "instFlow", "instRank", "mgOverview", "thermo", "mgRank", "shortRank", "ssrRank"];
const chipsUI = { streakWho: "f", streakDir: "buy", flowPeriod: "5", rankWho: "f", rankPeriod: "5", rankDir: "buy", thermoMode: "usage", mgDir: "up", shortDir: "up" };
let chipsPromise = null, chipsRendered = false, chipsWaiting = false;

function loadChips() {
  if (!chipsPromise) {
    chipsPromise = fetch("data/chips.json", { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((c) => {
        c.stocks = c.stocks.map((row) => Object.fromEntries(c.stocks_fields.map((f, i) => [f, row[i]])));
        c.byCode = new Map(c.stocks.map((x) => [x.code, x]));
        state.chips = c;
        return c;
      })
      .catch((e) => { chipsPromise = null; throw e; });
  }
  return chipsPromise;
}
const chipsVisible = () => layout.order.some((id) => CHIP_MODULES.includes(id) && !layout.hidden.includes(id));
function ensureChips(force = false) {
  if (!force && !chipsVisible()) return;
  if (chipsRendered) return;
  if (!state.market) { chipsWaiting = true; return; } // 籌碼畫面要用到市場資料（成交值），等 load() 完成後再畫
  loadChips().then(() => {
    if (chipsRendered) return;
    chipsRendered = true;
    try { renderChips(); } catch (e) { chipsRendered = false; throw e; }
  }).catch((e) => {
    console.error(e);
    CHIP_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = `<div class="chips-err">籌碼資料讀取失敗（${esc(e.message)}），請稍後重新整理。</div>`; });
  });
}

// ---------- 共用小工具 ----------
const lots = (v) => (v == null ? "—" : fmt(Math.abs(v), 0));
const signedLots = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), 0)}`);
const md = (iso) => iso.slice(5).replace("-", "/");
function streakText(n) {
  if (!n) return "—";
  const days = state.chips.days.length, a = Math.abs(n);
  return `${n > 0 ? "連買" : "連賣"} ${a >= days ? `${a}+` : a} 天`;
}
const streakBadge = (n) => `<span class="streak ${n > 0 ? "up" : n < 0 ? "down" : ""}">${streakText(n)}</span>`;
const stockCell = (s) => `<td class="left"><span class="stock-name">${esc(s.name)}</span><div class="code">${esc(s.code)} · ${esc(s.ind)}</div></td>`;
const pctCell = (s) => `<td><span class="chg-pill ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></td>`;
const lotAmt = (lotsN, close) => (lotsN * close * 1000) / 1e8; // 張 → 億元（估算）

// 籌碼條碼：一格一天，紅＝買超、綠＝賣超，深淺依這檔股票自己 20 天內的最大張數
function barcode(vals, who, small = false, row = 0) {
  const max = Math.max(...vals.map(Math.abs), 1);
  const days = state.chips.days;
  const buys = vals.filter((v) => v > 0).length, sells = vals.filter((v) => v < 0).length;
  return `<div class="barcode${small ? " sm" : ""}" style="--row:${Math.min(row, 14)}" role="img" aria-label="${who}近 ${vals.length} 日：買超 ${buys} 天、賣超 ${sells} 天" data-who="${who}">${vals.map((v, i) => {
    const a = v ? 0.25 + 0.75 * Math.sqrt(Math.abs(v) / max) : 0;
    return `<i class="${v > 0 ? "b" : v < 0 ? "s" : "z"}" style="--a:${a.toFixed(2)}; --k:${i}" data-t="${days[i] || ""}" data-v="${v}"></i>`;
  }).join("")}</div>`;
}
document.addEventListener("mouseover", (e) => {
  const cell = e.target instanceof Element ? e.target.closest(".barcode i") : null;
  if (!cell) return;
  const v = +cell.dataset.v, who = cell.parentElement.dataset.who;
  showTip(`<div class="tt-title">${esc(cell.dataset.t)}</div>${who}${v > 0 ? `買超 <b class="up">${fmt(v, 0)}</b> 張` : v < 0 ? `賣超 <b class="down">${fmt(-v, 0)}</b> 張` : "沒有買賣超"}`, e.clientX, e.clientY);
});
document.addEventListener("mouseout", (e) => { if (e.target instanceof Element && e.target.closest(".barcode i")) hideTip(); });
// 籌碼表格：點一列開個股面板（星號另外處理）
document.addEventListener("click", (e) => {
  const tr = e.target instanceof Element ? e.target.closest(".chips-table tr[data-code], .flow-list [data-code], .thermo[data-code]") : null;
  if (tr && !document.body.classList.contains("editing")) openStock(tr.dataset.code);
});

// ---------- 模組控制列 ----------
const CHIP_RENDER = {
  streakWho: () => renderStreak(), streakDir: () => renderStreak(), flowPeriod: () => renderFlow(),
  rankWho: () => renderInstRank(), rankPeriod: () => renderInstRank(), rankDir: () => renderInstRank(),
  thermoMode: () => renderThermo(), mgDir: () => renderMgRank(), shortDir: () => renderShortRank(),
};
Object.keys(CHIP_RENDER).forEach((key) => {
  $(`#${key}`)?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    chipsUI[key] = b.dataset.v;
    $$(`#${key} button`).forEach((x) => x.setAttribute("aria-pressed", x === b));
    if (state.chips) CHIP_RENDER[key]();
  });
});

function renderChips() {
  const c = state.chips;
  $$(".chips-sub").forEach((el) => {
    el.textContent = `${md(c.days[0])} ～ ${md(c.date)}，共 ${c.days.length} 個交易日` +
      (c.margin_date && c.margin_date !== c.date ? ` · 融資融券資料到 ${md(c.margin_date)}` : "") + ` · 更新於 ${c.generated_at}`;
  });
  renderStreak(); renderInstTrend(); renderFlow(); renderInstRank();
  renderMgOverview(); renderThermo(); renderMgRank(); renderShortRank(); renderSsrRank();
}

// ---------- ① 籌碼條碼（法人連續買賣超） ----------
function renderStreak() {
  const c = state.chips, who = chipsUI.streakWho, dir = chipsUI.streakDir === "buy" ? 1 : -1;
  const sk = who === "f" ? "fs" : "ts", bar = who === "f" ? "fbar" : "tbar", amt = who === "f" ? "fa20" : "ta20";
  const name = who === "f" ? "外資" : "投信";
  const all = c.stocks.filter((s) => s[sk] * dir >= 2);
  const list = all.sort((a, b) => Math.abs(b[sk]) - Math.abs(a[sk]) || Math.abs(b[amt]) - Math.abs(a[amt])).slice(0, 25);
  const atLeast5 = all.filter((s) => Math.abs(s[sk]) >= 5).length;
  $("#instStreakBody").innerHTML = `
    <div class="chips-note">${name}${dir > 0 ? "連買" : "連賣"} 2 天以上 <b>${fmt(all.length, 0)}</b> 檔，其中 5 天以上 <b>${fmt(atLeast5, 0)}</b> 檔</div>
    <div class="table-wrap"><table class="data chips-table streak-table">
      <thead><tr><th class="left" style="width:34px"></th><th class="left">股票</th><th class="left">連續</th>
        <th class="left bc-head"><span>${md(c.days[0])}</span><span>籌碼條碼</span><span>${md(c.date)}</span></th>
        <th class="sc-amt">20 日累計（億）</th><th>漲跌幅</th></tr></thead>
      <tbody>${list.length ? list.map((s, i) => `<tr data-code="${esc(s.code)}">
        <td class="left">${starBtn(s.code, s.name)}</td>${stockCell(s)}
        <td class="left">${streakBadge(s[sk])}</td>
        <td class="left bc-cell">${barcode(s[bar], name, false, i)}</td>
        <td class="sc-amt ${dirOf(s[amt])}">${signed(s[amt], 2)}</td>${pctCell(s)}</tr>`).join("")
        : `<tr><td colspan="6" class="left faint">目前沒有符合的股票</td></tr>`}</tbody>
    </table></div>`;
}

// ---------- 三大法人 20 日走勢（上市，證交所公布金額） ----------
const INST_COLORS = { f: "var(--c-foreign)", it: "var(--c-trust)", d: "var(--c-dealer)" };
const INST_NAMES = { f: "外資", it: "投信", d: "自營商" };
function renderInstTrend() {
  const rows = state.chips.market.inst;
  const W = 420, H = 230, L = 40, R = 8, T = 10, B = 24;
  const pos = rows.map((r) => ["f", "it", "d"].reduce((a, k) => a + Math.max(r[k], 0), 0));
  const neg = rows.map((r) => ["f", "it", "d"].reduce((a, k) => a + Math.min(r[k], 0), 0));
  const hi = Math.max(...pos, ...rows.map((r) => r.tot), 1), lo = Math.min(...neg, ...rows.map((r) => r.tot), -1);
  const ticks = niceTicks(lo, hi, 4);
  const y0 = Math.min(ticks[0], lo), y1 = Math.max(ticks[ticks.length - 1], hi);
  const y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const step = (W - L - R) / rows.length, bw = Math.max(step * 0.62, 3);
  let bars = "";
  rows.forEach((r, i) => {
    const x = L + step * i + (step - bw) / 2;
    let up = 0, dn = 0;
    ["f", "it", "d"].forEach((k) => {
      const v = r[k];
      if (!v) return;
      const a = v > 0 ? up : dn, b = a + v;
      bars += `<rect x="${x.toFixed(1)}" y="${y(Math.max(a, b)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(Math.abs(y(a) - y(b)), 0.6).toFixed(1)}" rx="1.5" fill="${INST_COLORS[k]}"/>`;
      if (v > 0) up = b; else dn = b;
    });
    bars += `<circle cx="${(x + bw / 2).toFixed(1)}" cy="${y(r.tot).toFixed(1)}" r="2.6" class="tr-dot"/>`;
    bars += `<rect class="hit" data-i="${i}" x="${(L + step * i).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}"/>`;
  });
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="${t === 0 ? "zero" : "gl"}"/><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" class="ax">${fmt(t, 0)}</text>`).join("");
  const xl = rows.map((r, i) => (i % 5 === 0 || i === rows.length - 1) ? `<text x="${(L + step * i + step / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ax">${md(r.t)}</text>` : "").join("");
  const sums = ["f", "it", "d"].map((k) => [k, rows.reduce((a, r) => a + r[k], 0)]);
  $("#instTrendBody").innerHTML = `
    <svg class="chips-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="上市三大法人近 ${rows.length} 日買賣超">${grid}<g class="reveal-x">${bars}</g>${xl}</svg>
    <div class="inst-legend">${sums.map(([k, v]) => `<div><i style="background:${INST_COLORS[k]}"></i>${INST_NAMES[k]}<b class="${dirOf(v)}">${signed(v, 1)} 億</b></div>`).join("")}
      <div><i class="dot-i"></i>合計<b class="${dirOf(sums.reduce((a, x) => a + x[1], 0))}">${signed(sums.reduce((a, x) => a + x[1], 0), 1)} 億</b></div></div>
    <div class="faint chips-foot">長條為各法人當日買賣超，圓點為三大法人合計；下方數字為 ${rows.length} 日累計</div>`;
  $$("#instTrendBody .hit").forEach((h) => {
    h.addEventListener("mousemove", (e) => {
      const r = rows[+h.dataset.i];
      showTip(`<div class="tt-title">${r.t}</div>${["f", "it", "d"].map((k) => `${INST_NAMES[k]} <b class="${dirOf(r[k])}">${signed(r[k], 2)}</b> 億`).join("<br>")}<br>合計 <b class="${dirOf(r.tot)}">${signed(r.tot, 2)}</b> 億`, e.clientX, e.clientY);
    });
    h.addEventListener("mouseleave", hideTip);
  });
}

// ---------- ② 雙潮匯流（外資 × 投信散佈圖） ----------
function flowValues(s, p) {
  if (p === "1") return [lotAmt(s.f1, s.close), lotAmt(s.t1, s.close)];
  return p === "5" ? [s.fa5, s.ta5] : [s.fa20, s.ta20];
}
function renderFlow() {
  const c = state.chips, p = chipsUI.flowPeriod;
  const val = new Map(state.market.stocks.map((s) => [s.code, s.value]));
  const prev = new Map($$("#instFlowBody circle.fp").map((el) => [el.dataset.code, [el.dataset.x, el.dataset.y]]));
  const pts = c.stocks.map((s) => { const [f, t] = flowValues(s, p); return { s, f, t }; }).filter((d) => d.f || d.t);
  const quad = { both: 0, out: 0, fOnly: 0, tOnly: 0 };
  pts.forEach((d) => { if (d.f > 0 && d.t > 0) quad.both++; else if (d.f < 0 && d.t < 0) quad.out++; else if (d.f > 0 && d.t < 0) quad.fOnly++; else if (d.f < 0 && d.t > 0) quad.tOnly++; });
  const shown = [...pts].sort((a, b) => Math.abs(b.f) + Math.abs(b.t) - Math.abs(a.f) - Math.abs(a.t)).slice(0, 280);
  // 對稱對數刻度：小金額也看得到，大金額不會把其他點擠成一團
  const K = 0.2, sl = (v) => Math.sign(v) * Math.log10(1 + Math.abs(v) / K);
  const D = Math.max(...shown.flatMap((d) => [Math.abs(sl(d.f)), Math.abs(sl(d.t))]), 1) * 1.06;
  const W = 640, H = 420, P = 34, cx = W / 2, cy = H / 2;
  const X = (v) => cx + (sl(v) / D) * (W / 2 - P), Y = (v) => cy - (sl(v) / D) * (H / 2 - P);
  const maxVal = Math.max(...shown.map((d) => val.get(d.s.code) || 0), 1);
  const ticks = [1, 10, 100, 1000].filter((t) => sl(t) < D);
  const grid = ticks.flatMap((t) => [t, -t]).map((t) => `<line x1="${X(t)}" x2="${X(t)}" y1="${P / 2}" y2="${H - P / 2}" class="gl"/><line x1="${P / 2}" x2="${W - P / 2}" y1="${Y(t)}" y2="${Y(t)}" class="gl"/>
      <text x="${X(t)}" y="${H - 4}" text-anchor="middle" class="ax">${t > 0 ? "+" : "−"}${fmt(Math.abs(t), 0)}</text><text x="${4}" y="${Y(t) + 4}" class="ax">${t > 0 ? "+" : "−"}${fmt(Math.abs(t), 0)}</text>`).join("");
  const qOf = (d) => (d.f > 0 && d.t > 0 ? "both" : d.f < 0 && d.t < 0 ? "out" : "mix");
  // 點先畫在舊位置（新出現的從自己的位置以半徑 0 長出來），下一幀再移到新位置，由 CSS 過渡產生動畫
  const dots = shown.slice().reverse().map((d, k) => {
    const r = 2.4 + 7 * Math.sqrt((val.get(d.s.code) || 0) / maxVal), x = X(d.f).toFixed(1), y = Y(d.t).toFixed(1);
    const old = prev.get(d.s.code), sx = old ? old[0] : x, sy = old ? old[1] : y;
    return `<circle class="fp ${qOf(d)}" cx="${x}" cy="${y}" r="${r.toFixed(1)}" data-x="${x}" data-y="${y}" data-r="${r.toFixed(1)}"
      style="cx:${sx}px; cy:${sy}px; r:${old ? r.toFixed(1) : 0}px; transition-delay:${old ? 0 : Math.min(k * 4, 900)}ms" data-code="${esc(d.s.code)}"/>`;
  }).join("");
  const confl = pts.filter((d) => d.f > 0 && d.t > 0).sort((a, b) => (b.f + b.t) - (a.f + a.t));
  const labels = confl.slice(0, 6).map((d) => `<text class="fp-label" x="${(X(d.f) + 7).toFixed(1)}" y="${(Y(d.t) - 6).toFixed(1)}">${esc(d.s.name)}</text>`).join("");
  // 前 6 名匯流點：一圈一圈往外擴散的漣漪
  const rings = confl.slice(0, 6).map((d, k) => `<circle class="fp-ring" cx="${X(d.f).toFixed(1)}" cy="${Y(d.t).toFixed(1)}" r="9" style="animation-delay:${(1.1 + k * 0.35).toFixed(2)}s"/>`).join("");
  const pname = p === "1" ? "今日" : `近 ${p} 日`;
  $("#instFlowBody").innerHTML = `
    <div class="flow-wrap">
      <div class="flow-chart">
        <svg class="chips-svg flow-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="外資與投信${pname}買賣超散佈圖">
          <defs><radialGradient id="flowGlow" cx="100%" cy="0%" r="75%"><stop offset="0" stop-color="var(--c-trust)" stop-opacity=".22"/><stop offset="1" stop-color="var(--c-trust)" stop-opacity="0"/></radialGradient></defs>
          <rect class="flow-glow" x="${cx}" y="${P / 2}" width="${W / 2 - P / 2}" height="${cy - P / 2}" fill="url(#flowGlow)"/>
          ${grid}
          <line x1="${P / 2}" x2="${W - P / 2}" y1="${cy}" y2="${cy}" class="zero"/><line x1="${cx}" x2="${cx}" y1="${P / 2}" y2="${H - P / 2}" class="zero"/>
          <text x="${W - P / 2 - 4}" y="${P / 2 + 14}" text-anchor="end" class="q-label both">雙潮匯流 ${fmt(quad.both, 0)} 檔</text>
          <text x="${P / 2 + 44}" y="${H - P / 2 - 26}" class="q-label">雙潮退潮 ${fmt(quad.out, 0)} 檔</text>
          <text x="${W - P / 2 - 4}" y="${H - P / 2 - 26}" text-anchor="end" class="q-label">外資買、投信賣 ${fmt(quad.fOnly, 0)}</text>
          <text x="${P / 2 + 44}" y="${P / 2 + 30}" class="q-label">投信買、外資賣 ${fmt(quad.tOnly, 0)}</text>
          <g class="fp-rings">${rings}</g>${dots}<g class="fp-labels">${labels}</g>
          <text x="${W - P / 2}" y="${cy - 6}" text-anchor="end" class="ax-title">外資 →</text>
          <text x="${cx + 6}" y="${P / 2 + 2}" class="ax-title">↑ 投信</text>
        </svg>
        <div class="faint chips-foot">${pname}累計買賣超（億元，對數刻度）· 點的大小＝今日成交值 · 只畫金額最大的 ${shown.length} 檔</div>
      </div>
      <div class="flow-list">
        <div class="eyebrow">匯流榜 · ${pname}</div>
        ${confl.slice(0, 10).map((d, i) => `<button class="fl-row" data-code="${esc(d.s.code)}">
          <span class="rank ${i < 3 ? "top" : ""}">${i + 1}</span>
          <span class="fl-name"><b>${esc(d.s.name)}</b><small>${esc(d.s.code)} · ${esc(d.s.ind)}</small></span>
          <span class="fl-num"><small>外資</small><b class="up">+${fmt(d.f, 2)}</b></span>
          <span class="fl-num"><small>投信</small><b class="up">+${fmt(d.t, 2)}</b></span>
        </button>`).join("") || `<div class="faint">這段期間沒有外資、投信同時買超的股票</div>`}
      </div>
    </div>`;
  const svg = $("#instFlowBody svg");
  const byCode = new Map(pts.map((d) => [d.s.code, d]));
  requestAnimationFrame(() => requestAnimationFrame(() => $$("circle.fp", svg).forEach((el) => {
    el.style.cx = `${el.dataset.x}px`; el.style.cy = `${el.dataset.y}px`; el.style.r = `${el.dataset.r}px`;
  })));
  svg.addEventListener("mousemove", (e) => {
    const dot = e.target.closest?.("circle.fp");
    if (!dot) { hideTip(); return; }
    const d = byCode.get(dot.dataset.code);
    showTip(`<div class="tt-title">${esc(d.s.name)} <span class="faint">${esc(d.s.code)}</span></div>外資 <b class="${dirOf(d.f)}">${signed(d.f, 2)}</b> 億<br>投信 <b class="${dirOf(d.t)}">${signed(d.t, 2)}</b> 億<br><span class="faint">${pname} · 點一下看個股</span>`, e.clientX, e.clientY);
  });
  svg.addEventListener("mouseleave", hideTip);
  svg.addEventListener("click", (e) => { const dot = e.target.closest?.("circle.fp"); if (dot && !document.body.classList.contains("editing")) openStock(dot.dataset.code); });
}

// ---------- 法人累計排行 ----------
function renderInstRank() {
  const c = state.chips, { rankWho: who, rankPeriod: p, rankDir } = chipsUI, dir = rankDir === "buy" ? 1 : -1;
  const lk = `${who}${p}`, ak = `${who}a${p}`, sk = `${who}s`, bar = `${who}bar`, name = who === "f" ? "外資" : "投信";
  const list = c.stocks.filter((s) => s[ak] * dir > 0).sort((a, b) => (b[ak] - a[ak]) * dir).slice(0, 20);
  $("#instRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table">
    <thead><tr><th class="left">#</th><th class="left" style="width:34px"></th><th class="left">股票</th>
      <th>${name}累計（張）</th><th>金額（億）</th><th class="left">連續</th><th class="left rk-bar">近 20 日</th><th>收盤</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s, i) => `<tr data-code="${esc(s.code)}">
      <td class="left"><span class="rank ${i < 3 ? "top" : ""}">${i + 1}</span></td><td class="left">${starBtn(s.code, s.name)}</td>${stockCell(s)}
      <td class="${dirOf(s[lk])}">${signedLots(s[lk])}</td><td class="${dirOf(s[ak])}">${signed(s[ak], 2)}</td>
      <td class="left">${streakBadge(s[sk])}</td><td class="left rk-bar">${barcode(s[bar], name, true, i)}</td>
      <td>${fmt(s.close)}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>`;
}

// ---------- 資券總覽 ----------
function renderMgOverview() {
  const c = state.chips, rows = c.market.margin;
  if (!rows.length) { $("#mgOverviewBody").innerHTML = `<div class="faint">融資融券資料尚未公布</div>`; return; }
  const last = rows[rows.length - 1], prev = rows[rows.length - 2] || last, first = rows[0];
  const withM = c.stocks.filter((s) => s.mc != null);
  const upN = withM.filter((s) => s.mc > 0).length, dnN = withM.filter((s) => s.mc < 0).length;
  const W = 640, H = 200, L = 50, R = 10, T = 10, B = 22, split = 128;
  const amts = rows.map((r) => r.amt), shorts = rows.map((r) => r.short);
  const a0 = Math.min(...amts), a1 = Math.max(...amts), pad = (a1 - a0) * 0.15 || 1;
  const ya = (v) => T + (split - T) * (1 - (v - (a0 - pad)) / (a1 - a0 + 2 * pad));
  const s1 = Math.max(...shorts, 1), ys = (v) => H - B - (H - B - split - 8) * (v / s1);
  const step = (W - L - R) / Math.max(rows.length - 1, 1), xs = (i) => L + step * i;
  const line = amts.map((v, i) => `${i ? "L" : "M"}${xs(i).toFixed(1)},${ya(v).toFixed(1)}`).join("");
  const area = `${line}L${xs(rows.length - 1).toFixed(1)},${split}L${L},${split}Z`;
  const bw = Math.max(step * 0.55, 3);
  const sbars = shorts.map((v, i) => `<rect x="${(xs(i) - bw / 2).toFixed(1)}" y="${ys(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(H - B - ys(v)).toFixed(1)}" rx="1.5" class="sbar"/>`).join("");
  const at = niceTicks(a0 - pad, a1 + pad, 3).map((t) => `<line x1="${L}" x2="${W - R}" y1="${ya(t)}" y2="${ya(t)}" class="gl"/><text x="${L - 6}" y="${ya(t) + 4}" text-anchor="end" class="ax">${fmt(t, 0)}</text>`).join("");
  const xl = rows.map((r, i) => (i % 5 === 0 || i === rows.length - 1) ? `<text x="${xs(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="ax">${md(r.t)}</text>` : "").join("");
  const hits = rows.map((r, i) => `<rect class="hit" data-i="${i}" x="${(xs(i) - step / 2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - T - B}"/>`).join("");
  const chg = (a, b, d = 1) => `<b class="${dirOf(a - b)}">${signed(a - b, d)}</b>`;
  $("#mgOverviewBody").innerHTML = `<div class="mg-wrap">
    <div class="mg-kpis">
      <div><span>融資餘額</span><b class="mono">${fmt(last.amt, 1)} 億</b><small>較前日 ${chg(last.amt, prev.amt)} 億</small></div>
      <div><span>融券餘額</span><b class="mono">${fmt(last.short, 0)} 張</b><small>較前日 ${chg(last.short, prev.short, 0)} 張</small></div>
      <div><span>${rows.length} 日融資變化</span><b class="mono ${dirOf(last.amt - first.amt)}">${signed(last.amt - first.amt, 1)} 億</b><small>${md(first.t)} 起算</small></div>
      <div><span>今日融資增／減家數</span><b class="mono"><span class="up">${fmt(upN, 0)}</span> / <span class="down">${fmt(dnN, 0)}</span></b><small>共 ${fmt(withM.length, 0)} 檔可信用交易</small></div>
    </div>
    <div class="mg-chart">
      <svg class="chips-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="融資餘額與融券餘額近 ${rows.length} 日走勢">
        <defs><linearGradient id="mgArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--brand)" stop-opacity=".35"/><stop offset="1" stop-color="var(--brand)" stop-opacity="0"/></linearGradient></defs>
        ${at}<path d="${area}" fill="url(#mgArea)" class="mg-area"/><path d="${line}" class="mg-line" pathLength="1"/>
        <text x="${W - R}" y="${split + 6}" text-anchor="end" class="ax">融券（張）</text><g class="reveal-x">${sbars}</g>${xl}${hits}
      </svg>
      <div class="faint chips-foot">上：融資餘額（億元）· 下：融券餘額（張）· 上市＋上櫃</div>
    </div></div>`;
  $$("#mgOverviewBody .hit").forEach((h) => {
    h.addEventListener("mousemove", (e) => { const r = rows[+h.dataset.i]; showTip(`<div class="tt-title">${r.t}</div>融資 <b>${fmt(r.amt, 1)}</b> 億（上市 ${fmt(r.twse_amt, 1)}）<br>融券 <b>${fmt(r.short, 0)}</b> 張`, e.clientX, e.clientY); });
    h.addEventListener("mouseleave", hideTip);
  });
}

// ---------- ③ 散戶溫度計 ----------
const heatHue = (u) => 195 - 195 * Math.min(u, 70) / 70; // 0% 冰藍 → 70% 以上紅
function renderThermo() {
  const c = state.chips, mode = chipsUI.thermoMode;
  let list;
  if (mode === "usage") list = c.stocks.filter((s) => s.mu != null && s.mb >= 300).sort((a, b) => b.mu - a.mu);
  else list = c.stocks.filter((s) => s.mc > 0 && s.mb - s.mc >= 300).map((s) => ({ ...s, surge: (s.mc / (s.mb - s.mc)) * 100 })).sort((a, b) => b.surge - a.surge);
  list = list.slice(0, 10);
  $("#thermoBody").innerHTML = `<div class="thermo-grid">${list.map((s, i) => {
    const u = s.mu ?? 0, hue = heatHue(u);
    return `<button class="thermo${u >= 60 ? " hot" : ""}" data-code="${esc(s.code)}" style="--h:${Math.min(u, 100).toFixed(1)}%; --hp:${Math.min(u, 100).toFixed(1)}; --hue:${hue.toFixed(0)}; --i:${i}" title="${esc(s.name)}：融資使用率 ${fmt(u, 1)}%">
      <span class="th-tube"><span class="th-fill"><i></i><i></i><i></i></span><span class="th-ticks"></span></span>
      <span class="th-bulb"><span class="th-num" data-to="${u}" data-dec="${u >= 10 ? 0 : 1}">0</span>%</span>
      <b class="th-name">${esc(s.name)}</b>
      <span class="th-sub ${dirOf(s.mc)}">${mode === "surge" ? `融資 +${fmt(s.surge, 1)}%` : `融資 ${signedLots(s.mc)} 張`}</span>
      <span class="th-pct ${dirOf(s.pct)}">股價 ${signed(s.pct)}%</span>
    </button>`;
  }).join("") || `<div class="faint">目前沒有符合的股票</div>`}</div>
  <div class="faint chips-foot">${mode === "usage" ? "融資使用率最高（只列融資 300 張以上）" : "今日融資餘額增加比例最高（前日融資 300 張以上）"} · 溫度越高代表散戶槓桿越重，股價轉弱時容易出現斷頭賣壓</div>`;
  // 液柱依序升起，球裡的數字跟著往上跳
  void $("#thermoBody").offsetHeight; // 先讓瀏覽器算出高度 0 的起點，加上 .on 才會有升起的過渡
  requestAnimationFrame(() => $$("#thermoBody .thermo").forEach((t, i) => {
    t.classList.add("on");
    const n = $(".th-num", t);
    countUp(n, +n.dataset.to, +n.dataset.dec, 1000, i * 70);
  }));
}
// 數字從 0 跑到目標值（減少動態效果時直接顯示）
function countUp(el, to, dec = 0, dur = 900, delay = 0) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = fmt(to, dec); return; }
  const t0 = performance.now() + delay;
  const step = (now) => {
    const k = Math.min(Math.max((now - t0) / dur, 0), 1), e = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(to * e, dec);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- 融資、融券、券資比排行 ----------
function renderMgRank() {
  const dir = chipsUI.mgDir === "up" ? 1 : -1;
  const list = state.chips.stocks.filter((s) => s.mc != null && s.mc * dir > 0).sort((a, b) => (b.mc - a.mc) * dir).slice(0, 15);
  $("#mgRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>增減（張）</th><th class="c-hide">增減比</th><th class="c-hide2">融資餘額</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="${dirOf(s.mc)}">${signedLots(s.mc)}</td>
      <td class="c-hide ${dirOf(s.mc)}">${s.mb - s.mc > 0 ? `${signed((s.mc / (s.mb - s.mc)) * 100, 1)}%` : "新增"}</td>
      <td class="c-hide2">${lots(s.mb)}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>`;
}
function renderShortRank() {
  const dir = chipsUI.shortDir === "up" ? 1 : -1;
  const list = state.chips.stocks.filter((s) => s.sc != null && s.sc * dir > 0).sort((a, b) => (b.sc - a.sc) * dir).slice(0, 15);
  $("#shortRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>增減（張）</th><th class="c-hide2">融券餘額</th><th class="c-hide">券資比</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="${dirOf(s.sc)}">${signedLots(s.sc)}</td><td class="c-hide2">${lots(s.sb)}</td>
      <td class="c-hide">${s.ssr != null ? `${fmt(s.ssr, 1)}%` : "—"}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>`;
}
function renderSsrRank() {
  const list = state.chips.stocks.filter((s) => s.mb >= 500 && s.sb > 0).sort((a, b) => b.ssr - a.ssr).slice(0, 15);
  const max = Math.max(...list.map((s) => s.ssr), 1);
  $("#ssrRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th class="left">券資比</th><th class="c-hide">融券</th><th class="c-hide">融資</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="left"><div class="val-cell">${fmt(s.ssr, 1)}%<div class="val-bar"><i style="width:${(s.ssr / max) * 100}%"></i></div></div></td>
      <td class="c-hide">${lots(s.sb)}</td><td class="c-hide">${lots(s.mb)}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>
    <div class="faint chips-foot">券資比高、股價又上漲時，空方回補可能推升股價（俗稱軋空）</div>`;
}

// ---------- 個股面板的籌碼區塊 ----------
function fillDrawerChips(code) {
  loadChips().then((c) => {
    const box = $("#drawerChips");
    if (!box || box.dataset.code !== code) return; // 面板已經換成別檔
    const s = c.byCode.get(code);
    if (!s) { box.innerHTML = `<div class="faint">沒有這檔股票的籌碼資料</div>`; return; }
    const row = (name, sk, bar, a5, a20) => `<div class="dc-row">
      <span class="dc-who">${name}</span>${streakBadge(s[sk])}
      ${barcode(s[bar], name, true)}
      <span class="dc-sum"><small>5 日</small><b class="${dirOf(s[a5])}">${signed(s[a5], 2)}</b></span>
      <span class="dc-sum"><small>20 日</small><b class="${dirOf(s[a20])}">${signed(s[a20], 2)}</b></span></div>`;
    box.innerHTML = `<div class="dc-head"><b>籌碼</b><span class="faint">近 ${c.days.length} 日 · 金額為估算（億元）</span></div>
      ${row("外資", "fs", "fbar", "fa5", "fa20")}${row("投信", "ts", "tbar", "ta5", "ta20")}
      ${s.mb != null ? `<div class="dc-margin">
        <div><span>融資餘額</span><b>${lots(s.mb)} 張</b><small class="${dirOf(s.mc)}">${signedLots(s.mc)}</small></div>
        <div><span>融券餘額</span><b>${lots(s.sb)} 張</b><small class="${dirOf(s.sc)}">${signedLots(s.sc)}</small></div>
        <div><span>券資比</span><b>${s.ssr != null ? `${fmt(s.ssr, 1)}%` : "—"}</b></div>
        <div><span>融資使用率</span><b>${s.mu != null ? `${fmt(s.mu, 1)}%` : "—"}</b></div>
      </div>` : `<div class="faint">這檔股票不能信用交易，沒有融資融券資料</div>`}
      <a class="linkish dc-more" href="#/inst">看完整法人動向 →</a>`;
  }).catch(() => { const box = $("#drawerChips"); if (box) box.innerHTML = `<div class="faint">籌碼資料讀取失敗</div>`; });
}

// ---------- 小助手位置：側欄放得下就坐在「資料狀態」上方，否則浮在內容左下角 ----------
function placeBot() {
  const bot = $("#tidebot"), foot = $(".sidebar-foot"), nav = $(".sidebar nav");
  if (!bot || !foot || !nav) return;
  const size = document.body.classList.contains("side-collapsed") ? 52 : 88;
  const navBottom = Math.max(...$$(".sidebar nav .nav-item").map((n) => n.getBoundingClientRect().bottom));
  const room = foot.getBoundingClientRect().top - navBottom;
  document.body.classList.toggle("bot-float", room < size + 24);
}
addEventListener("resize", () => placeBot());

route();
// 進場動畫只播一次，之後移動模組不再重播
setTimeout(() => $$(".reveal").forEach((el) => el.classList.remove("reveal")), 1600);

load();

// ==========================================================================
// TideBot 小助手：目前只有外觀（滑過換表情、點一下打招呼），問答功能之後加入
// ==========================================================================
{
  const BOT = { happy: "assets/bot/happy.webp", excited: "assets/bot/excited.webp", focused: "assets/bot/focused.webp", confused: "assets/bot/confused.webp" };
  Object.values(BOT).forEach((src) => { const i = new Image(); i.src = src; }); // 預先載入，換表情不閃爍
  const btn = $("#tidebotBtn"), face = $("#tidebotFace"), bubble = $("#tidebotBubble");
  let hideTimer = null;
  const setFace = (k) => { if (!face.src.endsWith(BOT[k])) face.src = BOT[k]; };
  const open = (on) => {
    bubble.hidden = !on;
    btn.setAttribute("aria-expanded", on);
    setFace(on ? "excited" : "happy");
    clearTimeout(hideTimer);
    if (on) hideTimer = setTimeout(() => open(false), 6000);
  };
  btn.addEventListener("click", () => open(bubble.hidden));
  btn.addEventListener("pointerenter", () => { if (bubble.hidden) setFace("excited"); });
  btn.addEventListener("pointerleave", () => { if (bubble.hidden) setFace("happy"); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !bubble.hidden) open(false); });
  document.addEventListener("pointerdown", (e) => { if (!bubble.hidden && !(e.target instanceof Element && e.target.closest("#tidebot"))) open(false); });
}
