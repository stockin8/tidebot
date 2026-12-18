// TideBot 潮汐機器人 — 市場總覽
// 純前端：讀取資料管線產生的靜態 JSON，不需要後端。

// 會員模式（member.js）：先登入、把雲端個人資料寫回 localStorage，再開始讀取
if (window.tbMemberReady) await window.tbMemberReady;

const $ =(s, el = document) => el.querySelector(s);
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
  left = Math.max(8, left); top = Math.max(8, top);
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
    m.common = m.stocks.filter((s) => !s.etf); // 普通股：市場排行、跑馬燈、籌碼與大戶排行只用這份
    state.etfSet = new Set(m.stocks.filter((s) => s.etf).map((s) => s.code));
    state.market = m;
    state.kline = k;
    renderAll();
  } catch (e) {
    $("#content").innerHTML = `<div class="card error-box">資料讀取失敗（${esc(e.message)}）。<br>請先執行 <code>python pipeline/fetch_market.py</code> 產生資料。</div>`;
  }
}

// ---------- 時鐘與市場狀態（台北時間；休市日來自證交所 data/calendar.json） ----------
const closedDays = new Map();
fetch("data/calendar.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((c) => {
  (c?.closed || []).forEach((x) => closedDays.set(x.d, x.name));
  tickClock();
}).catch(() => {});
function tickClock() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Taipei", hour12: false, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  $("#clock").textContent = `${parts.hour}:${parts.minute}:${parts.second}`;
  const mins = +parts.hour * 60 + +parts.minute;
  const weekend = parts.weekday === "Sat" || parts.weekday === "Sun";
  const holiday = closedDays.get(`${parts.year}-${parts.month}-${parts.day}`); // 證交所公布的休市日（國定假日等）
  const [label, cls] = weekend || holiday ? ["休市", "closed"] : mins < 9 * 60 ? ["盤前", "pre"] : mins <= 13 * 60 + 30 ? ["盤中", "open"] : ["盤後", "post"];
  const el = $("#mktState");
  el.className = `mkt-state ${cls}`;
  el.lastElementChild.textContent = label;
  el.title = holiday ? `今日休市：${holiday}` : weekend ? "週末休市" : "";
}
tickClock();
setInterval(tickClock, 1000);

function renderAll() {
  const m = state.market;
  $("#sbDate").textContent = `${m.date} 盤後`;
  $("#sbCount").textContent = `${fmt(m.common.length, 0)} 檔${state.etfSet.size ? ` · ETF ${fmt(state.etfSet.size, 0)}` : ""}`;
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
  loadAlerts().then(() => {
    if (currentPage() === "stock" && STK.code) { const m = state.market.stocks.find((x) => x.code === STK.code); if (m) renderStkHead(m); }
    renderTrack();
    if (currentPage() === "portfolio") renderPortfolio();
  });
  loadExdiv().then(() => {
    renderExdiv();
    if (currentPage() === "stock" && STK.code) { const m = state.market.stocks.find((x) => x.code === STK.code); if (m) renderStkHead(m); if (STK.data) renderStkKline(); }
    renderTrack();
  });
  if (chipsWaiting) { chipsWaiting = false; ensureChips(true); }
  if (holdersWaiting) { holdersWaiting = false; ensureHolders(true); }
  if (flowWaiting) { flowWaiting = false; ensureFlow(true); }
  loadFutures().then(() => { renderNightTx(); renderFutOI(); });
  loadEvents().then(() => renderHeadlines());
  if (currentPage() === "journal") { renderJournal(); loadDividends().then(() => renderJournal()); }
  if (scrWaiting) { scrWaiting = false; ensureScreener(true); }
  if (stkWaiting) { stkWaiting = false; ensureStockPage(); }
  if (trackWaiting) { trackWaiting = false; ensureTrack(true); }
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
  const list = state.market.common.slice(0, 30);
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
        <div class="eyebrow">市場脈搏 · 加權指數 ${helpBtn("pulse")}</div>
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

// 標籤要裝進卡片：雷達維持原本大小，長名字用短名；標籤可以伸進卡片內距，真的放不下才把畫布稍微撐大
const RADAR_SHORT = { "電子零組件": "零組件", "電腦及週邊": "電腦週邊" };
const radarLabel = (name) => RADAR_SHORT[name] || (name.length > 4 ? name.slice(0, 4) : name);
const RADAR = { S: 440, RING2: 190, FS: 13, pad: null };
const radarBox = () => { const el = $("#tide"), cs = getComputedStyle(el), side = parseFloat(cs.paddingLeft) || 0; return { w: el.clientWidth - side - (parseFloat(cs.paddingRight) || 0), side }; };
function radarLabelPos(i, n) {
  const { S, RING2 } = RADAR, slice = (Math.PI * 2) / n, mid = (i + 0.5) * slice;
  const lr = RING2 + 16, lx = S / 2 + lr * Math.sin(mid), ly = S / 2 - lr * Math.cos(mid);
  const anchor = Math.abs(Math.sin(mid)) < 0.2 ? "middle" : Math.sin(mid) > 0 ? "start" : "end";
  return { lx, ly: ly + 4, anchor };
}
function radarFit(names, box) {
  const { S, FS } = RADAR, n = names.length;
  let ext = 0; // 標籤超出 440 畫布左右多少（畫布單位）
  names.forEach((name, i) => {
    const { lx, anchor } = radarLabelPos(i, n), tw = radarLabel(name).length * FS * 1.02;
    const x0 = anchor === "start" ? lx : anchor === "end" ? lx - tw : lx - tw / 2;
    ext = Math.max(ext, -x0, x0 + tw - S);
  });
  if (!box.w) return 0;
  const svgW = Math.min(420, box.w), scale = svgW / S;
  const room = ((box.w - svgW) / 2 + box.side - 6) / scale; // 雷達兩側到卡片邊框還有多少空間
  return Math.max(0, Math.ceil(ext - room));
}
function renderRadar() {
  const m = state.market;
  const inds = m.industries.slice(0, 16);
  const n = inds.length;
  const S = RADAR.S, cx = S / 2, cy = S / 2;
  const R0 = 104, RMAX = 64, RIN = 52, RING1 = 178, RING2 = RADAR.RING2;
  const pad = radarFit(inds.map((d) => d.name), radarBox());
  RADAR.pad = pad;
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
    const { lx, ly, anchor } = radarLabelPos(i, n);
    P.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" class="rd-label">${esc(radarLabel(d.name))}</text>`);
    // 熱區
    P.push(`<path d="${radarSector(cx, cy, R0 - RIN, RING2 + 4, i * slice, (i + 1) * slice)}" fill="transparent" class="rd-hit" data-i="${i}" tabindex="0" role="button" aria-label="${esc(d.name)}：法人${d.inst >= 0 ? "買超" : "賣超"} ${fmt(Math.abs(d.inst), 1)} 億，漲跌 ${signed(d.pct)}%"/>`);
  });

  // 畫布四邊各加同樣的寬度，中心不動；掃描光圈跟著換算位置
  const V = S + pad * 2;
  const sweepInset = (((V / 2 - (RING1 + 2)) / V) * 100).toFixed(2);
  const totInst = m.institutional.total + (m.institutional_tpex?.inst ?? 0);
  const buyN = inds.filter((d) => d.inst > 0).length;
  const top = [...inds].sort((a, b) => b.inst - a.inst);
  $("#tide").innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px">
      <div>
        <div class="eyebrow">法人潮汐雷達 · INSTITUTIONAL TIDE</div>
        <div class="card-sub" style="margin-top:4px">法人資金今天流向哪些產業</div>
      </div>
      <button class="info-btn" id="tideInfo" type="button" data-help="radar" aria-label="怎麼看法人潮汐雷達？">?</button>
    </div>
    <div class="radar">
      <div class="radar-sweep" aria-hidden="true" style="inset:${sweepInset}%"></div>
      <svg viewBox="${-pad} ${-pad} ${V} ${V}" style="--rc:${cx + pad}px" role="img" aria-label="法人潮汐雷達：${n} 個產業的法人買賣超與漲跌幅">${P.join("")}</svg>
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
}

new ResizeObserver(() => {
  if (!state.market || RADAR.pad == null) return;
  const box = radarBox();
  if (box.w && Math.abs(radarFit(state.market.industries.slice(0, 16).map((d) => d.name), box) - RADAR.pad) > 2) renderRadar();
}).observe($("#tide"));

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
    card(1, `<div class="stat-label">${icon("value")}全市場成交值 ${helpBtn("stValue")}</div>
      <div class="stat-value">${countSpan(t.total, 0)}<small>億</small></div>
      <div class="stat-delta muted">${volChg == null ? "" : `上市較前日 <span class="pill flat">${arrow(volChg)} ${signed(volChg, 1)}%</span>`}</div>
      <div class="stat-foot"><span>前十大集中度 <b>${fmt((top10 / allV) * 100, 1)}%</b></span></div>`),
    card(2, `<div class="stat-label">${icon("breadth")}市場寬度 <span class="faint">· ${fmt(b.total, 0)} 檔</span> ${helpBtn("stBreadth")}</div>
      <div class="stat-value"><span class="up">${countSpan(b.up)}</span><small>漲</small> <span class="faint" style="font-weight:300">/</span> <span class="down">${countSpan(b.down)}</span><small>跌</small></div>
      <div class="ad-bar" role="img" aria-label="上漲 ${pu.toFixed(1)}%、平盤 ${pf.toFixed(1)}%、下跌 ${pd.toFixed(1)}%">
        <span style="width:${pu}%; background:var(--up)"></span><span style="width:${pf}%; background:var(--flat)"></span><span style="width:${pd}%; background:var(--down)"></span></div>
      <div class="ad-legend"><span class="up">▲ ${pu.toFixed(1)}%</span><span class="faint">平 ${fmt(b.flat, 0)}</span><span class="down">▼ ${pd.toFixed(1)}%</span></div>
      <div class="stat-foot"><span>漲停 <b class="up">${lu}</b></span><span>跌停 <b class="down">${ld}</b></span></div>`),
    card(3, `<div class="stat-label">${icon("inst")}三大法人 <span class="faint">· 上市</span> ${helpBtn("stInst")}</div>
      <div class="stat-value ${dirOf(inst.total)}">${inst.total < 0 ? "−" : "+"}${countSpan(Math.abs(inst.total), 1)}<small>億</small></div>
      <div class="stat-delta ${dirOf(inst.total)}">${arrow(inst.total)} ${inst.total >= 0 ? "買超" : "賣超"}</div>
      <div class="stat-foot"><span>外資 <b class="${dirOf(inst.foreign)}">${signed(inst.foreign, 0)}</b></span><span>投信 <b class="${dirOf(inst.trust)}">${signed(inst.trust, 0)}</b></span><span>自營 <b class="${dirOf(inst.dealer)}">${signed(inst.dealer, 0)}</b></span></div>`),
    mg ? card(4, `<div class="stat-label">${icon("margin")}融資餘額 <span class="faint">· 上市</span> ${helpBtn("stMargin")}</div>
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
// 上層視窗（畫面中間的視窗框）。size：wide＝個股、產業；normal＝表單、清單
const setDrawerSize = (size) => { $("#drawer").dataset.size = size; };
function openDrawer(focusEl) {
  lastFocus = document.activeElement;
  // 鎖住背景捲動；補上捲軸寬度，避免版面左右跳一下
  const sbw = innerWidth - document.documentElement.clientWidth;
  document.documentElement.style.setProperty("--sbw", `${sbw}px`);
  document.documentElement.classList.add("modal-open");
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#drawerBackdrop").classList.add("open");
  (focusEl || $("#drawerClose")).focus({ preventScroll: true });
}
function closeDrawer() {
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#drawerBackdrop").classList.remove("open");
  document.documentElement.classList.remove("modal-open");
  lastFocus?.focus?.({ preventScroll: true });
}
$("#drawerClose").addEventListener("click", closeDrawer);
$("#drawerBody").addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const th = e.target.closest("[data-isort]"), tr = e.target.closest(".ind-table tr[data-code]");
  if (th || tr) { e.preventDefault(); (th || tr).click(); }
});
$("#drawerActions").addEventListener("click", (e) => {
  if (e.target.closest("[data-drawer-back]") && drawerBack) { const b = drawerBack; drawerBack = null; b.run(); }
});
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

// 產業面板：成分股精簡成 5 欄（不用左右滑），點標題排序、點一列看個股（可再回到產業）
const IND_SORT = { k: "value", dir: -1 };
function openIndustry(name, keepScroll = false) {
  setDrawerSize("wide");
  const d = state.market.industries.find((x) => x.name === name);
  const k = IND_SORT.k;
  const list = state.market.stocks.filter((s) => s.ind === name).sort((a, b) => (a[k] - b[k]) * IND_SORT.dir);
  const up = list.filter((s) => s.pct > 0).length, dn = list.filter((s) => s.pct < 0).length;
  const maxV = Math.max(...list.map((s) => s.value), 0.0001);
  const th = (key, label) => `<th data-isort="${key}" aria-sort="${k === key ? (IND_SORT.dir > 0 ? "ascending" : "descending") : "none"}" tabindex="0">${label}<span class="arrow">${k === key ? (IND_SORT.dir > 0 ? "↑" : "↓") : ""}</span></th>`;
  const scroll = keepScroll ? $("#drawerBody").scrollTop : 0;
  $("#drawerKicker").textContent = `產業 · ${list.length} 檔`;
  $("#drawerActions").innerHTML = "";
  $("#drawerTitle").textContent = name;
  $("#drawerStats").innerHTML = `
    <div><span>加權漲跌幅</span><b class="${dirOf(d.pct)}">${pctTxt(d.pct)}</b></div>
    <div><span>成交值</span><b>${fmt(d.value, 1)} 億</b></div>
    <div><span>法人買賣超（估）</span><b class="${dirOf(d.inst)}">${signed(d.inst, 1)} 億</b></div>`;
  $("#drawerBody").innerHTML = `
    <div class="ind-sum"><span><b class="up">${up}</b> 漲</span><span><b class="down">${dn}</b> 跌</span><span><b>${list.length - up - dn}</b> 平</span>
      <span class="faint">點一列看個股 · 點標題排序</span></div>
    <table class="data ind-table"><thead><tr>
      <th class="left" style="width:30px"></th><th class="left">股票</th>${th("pct", "收盤／漲跌")}${th("value", "成交值（億）")}${th("fi", "外資／投信")}
    </tr></thead><tbody>${list.map((s) => `<tr data-code="${esc(s.code)}" tabindex="0">
      <td class="left">${starBtn(s.code, s.name)}</td>
      <td class="left"><span class="stock-name">${esc(s.name)}</span>${s.limit === 1 ? '<span class="limit-tag up">漲停</span>' : s.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}<div class="code">${esc(s.code)}<span class="m-only"> · 成交 ${fmt(s.value, 2)} 億</span></div></td>
      <td><b>${fmt(s.close)}</b><div class="sub ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</div></td>
      <td><div class="val-cell">${fmt(s.value, 2)}<div class="val-bar"><i style="width:${(s.value / maxV) * 100}%"></i></div></div></td>
      <td><div class="${dirOf(s.fi)}"><small>外</small> ${signed(s.fi, 2)}</div><div class="sub ${dirOf(s.it)}"><small>投</small> ${signed(s.it, 2)}</div></td>
    </tr>`).join("")}</tbody></table>`;
  $("#drawerBody").dataset.ind = name;
  if (!$("#drawer").classList.contains("open")) openDrawer();
  $("#drawerBody").scrollTop = scroll;
}

let drawerBack = null; // 個股面板的「回到上一層」（例如從產業成分股點進來）
function openStock(code, back = null) {
  setDrawerSize("wide");
  const s = state.market.stocks.find((x) => x.code === code);
  if (!s) return;
  drawerBack = back;
  $("#drawerBody").dataset.ind = "";
  const ind = state.market.industries.find((x) => x.name === s.ind);
  const rankPool = s.etf ? state.market.stocks.filter((x) => x.etf) : state.market.common;
  const rank = rankPool.indexOf(s) + 1;
  $("#drawerKicker").textContent = `${s.code} · ${s.mkt} · ${s.ind}`;
  $("#drawerTitle").textContent = s.name;
  $("#drawerActions").innerHTML = (back ? `<button class="btn ghost sm drawer-back" data-drawer-back title="回到${esc(back.label)}">← ${esc(back.label)}</button>` : "") + starBtn(s.code, s.name).replace('class="star', 'class="star big');
  $("#drawerStats").innerHTML = `
    <div><span>收盤</span><b>${fmt(s.close)}</b></div>
    <div><span>漲跌幅</span><b class="${dirOf(s.pct)}">${pctTxt(s.pct)}</b></div>
    <div><span>成交值</span><b>${fmt(s.value, 2)} 億</b></div>`;
  $("#drawerBody").innerHTML = `<div class="dm-grid"><div class="dm-col">
      ${exdivBadge(s.code) || alertBadges(s.code) ? `<div class="exdiv-row">${exdivBadge(s.code)}${alertBadges(s.code)}</div>` : ""}
      <a class="stk-cta" href="#/stock/${esc(s.code)}">
        <span class="stk-cta-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 15V9M11 17V7M15 13V9M19 15V5"/></svg></span>
        <span class="stk-cta-txt"><b>打開${esc(s.name)}完整頁</b><small>個股 K 線・法人籌碼・資券・大戶持股・選股檢查</small></span>
        <span class="stk-cta-go" aria-hidden="true">→</span>
      </a>
      ${pfStockBlock(s.code)}
      <div class="chips-block" id="drawerChips" data-code="${esc(s.code)}"><div class="skeleton" style="height:120px"></div></div>

      <div class="drawer-stats" style="margin-top:0">
        <div><span>外資買賣超（估）</span><b class="${dirOf(s.fi)}">${signed(s.fi, 2)} 億</b></div>
        <div><span>投信買賣超（估）</span><b class="${dirOf(s.it)}">${signed(s.it, 2)} 億</b></div>
        <div><span>市場</span><b>${esc(s.mkt)}</b></div>
      </div>
      <div class="muted">${s.etf ? "ETF " : "全市場"}成交值排名 <b style="color:var(--text-1)">第 ${rank} 名</b>（共 ${rankPool.length} 檔${s.etf ? " ETF" : ""}）</div>
      ${ind ? `<div class="muted">所屬產業「${esc(ind.name)}」今日 <b class="${dirOf(ind.pct)}">${pctTxt(ind.pct)}</b>，
        個股${s.pct > ind.pct ? "強於" : s.pct < ind.pct ? "弱於" : "持平於"}產業表現。</div>
        <button class="seg" style="padding:8px 12px; cursor:pointer; width:max-content; color:var(--text-1)" id="toInd">查看${esc(ind.name)}成分股 →</button>` : ""}
      </div><div class="dm-col">
      <div class="chips-block" id="drawerHolders" data-code="${esc(s.code)}"><div class="skeleton" style="height:160px"></div></div>
      </div></div>`;
  $("#toInd")?.addEventListener("click", () => openIndustry(ind.name));
  fillDrawerChips(s.code);
  fillDrawerHolders(s.code);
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
// 長清單預設只列前 10 筆，按「展開更多」才全部顯示
const LIST_LIMIT = 10;
const listMore = {};
const firstN = (key, list) => (listMore[key] ? list : list.slice(0, LIST_LIMIT));
const moreBtn = (key, total) => (total > LIST_LIMIT
  ? `<button class="linkish list-more" data-list-more="${key}" aria-expanded="${!!listMore[key]}">${listMore[key] ? "收起" : `展開更多（共 ${total} 筆）`}</button>` : "");
const LIST_RENDER = { movers: () => renderMovers(), exdiv: () => renderExdiv(), watch: () => renderWatch() };
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-list-more]");
  if (!b || isEditing()) return;
  const key = b.dataset.listMore, mod = b.closest(".module");
  listMore[key] = !listMore[key];
  if (LIST_RENDER[key]) LIST_RENDER[key]();
  // 收起時，如果模組頂端已經捲出畫面，捲回模組開頭，免得畫面停在一片空白
  if (!listMore[key] && mod && mod.getBoundingClientRect().top < 0) mod.scrollIntoView({ block: "start" });
});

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
  const total = list.length;
  list = firstN("movers", list);
  $("#movers").innerHTML = `<table class="data"><thead><tr>${head}</tr></thead><tbody>${stockRows(list, { showInd: true, rank: true, inst: true })}</tbody></table>${moreBtn("movers", total)}`;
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
  listMore.movers = false;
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
      <tbody>${firstN("watch", list).map((s) => s.missing
        ? `<tr><td class="left">${starBtn(s.code)}</td><td class="left"><span class="code">${esc(s.code)}</span> <span class="faint">今日無交易</span></td><td></td><td></td><td class="wc-val"></td><td class="wc-fi"></td><td class="wc-it"></td></tr>`
        : `<tr data-code="${esc(s.code)}">
          <td class="left">${starBtn(s.code, s.name)}</td>
          <td class="left"><span class="stock-name">${esc(s.name)}</span>${s.limit === 1 ? '<span class="limit-tag up">漲停</span>' : s.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}<div class="code">${esc(s.code)} · ${esc(s.ind)}</div></td>
          <td>${fmt(s.close)}</td>
          <td><span class="chg-pill ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></td>
          <td class="wc-val">${fmt(s.value, 1)}</td>
          <td class="wc-fi ${dirOf(s.fi)}">${signed(s.fi, 2)}</td>
          <td class="wc-it ${dirOf(s.it)}">${signed(s.it, 2)}</td></tr>`).join("")}</tbody>
    </table></div>${moreBtn("watch", list.length)}`;
  $$("#watch tr[data-code]").forEach((tr) => { tr.style.cursor = "pointer"; tr.addEventListener("click", () => openStock(tr.dataset.code)); });
}

$("#navWatch").addEventListener("click", (e) => {
  e.preventDefault();
  goToModule("watch");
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
  pulse:   { name: "市場脈搏",       span: 8, page: "overview", tab: "market", desc: "加權指數與近三個月走勢" },
  nightTx: { name: "夜盤台指期",     span: 4, page: "overview", tab: "market", desc: "昨晚期交所盤後交易的台指期，與隔天日盤的對照" },
  stats:   { name: "重點數據",       span: 12, page: "overview", tab: "market", desc: "櫃買、成交值、市場寬度、法人、融資" },
  kline:   { name: "加權指數 K 線",  span: 8, rows: 2, page: "overview", tab: "market", desc: "可縮放的日 K 線與 KD／RSI／MACD" },
  dist:    { name: "漲跌分布",       span: 4, page: "overview", tab: "market", desc: "全市場漲跌幅分布與漲跌停家數" },
  inst:    { name: "三大法人",       span: 4, page: "overview", tab: "market", desc: "外資、投信、自營商買賣超" },
  radar:   { name: "法人潮汐雷達",   span: 4, page: "overview", tab: "money", desc: "法人資金今天流向哪些產業" },
  heat:    { name: "產業熱力圖",     span: 8, page: "overview", tab: "money", desc: "各產業成交值與漲跌一覽" },
  movers:  { name: "個股排行",       span: 12, page: "overview", tab: "money", desc: "成交值、漲跌幅、法人買賣超排行" },
  headlines: { name: "重訊頭條",     span: 8, page: "overview", tab: "news", desc: "從公開資訊觀測站重大訊息挑出的重點" },
  watch:   { name: "我的自選股",     span: 4, page: "overview", tab: "news", desc: "你加星號關注的個股" },
  exdiv:   { name: "近期除權息",     span: 12, page: "overview", tab: "news", desc: "除權息日、現金股利與殖利率（含 ETF）" },
  flowStream: { name: "資金潮位",   span: 12, page: "flow", desc: "每個產業的資金水位，跟它自己的平常比" },
  flowShift:  { name: "湧入・流出",  span: 6, page: "flow", desc: "成交比重變大、變小最多的產業" },
  flowInst:   { name: "法人潮汐表",  span: 6, page: "flow", desc: "產業 × 20 天的法人買賣超金額" },
  jnKpis:   { name: "交易成績單",   span: 12, page: "journal", desc: "已實現損益、勝率、盈虧比、平均持有天數" },
  jnList:   { name: "買賣紀錄",     span: 7, page: "journal", desc: "每一筆買進、賣出，加上理由與心得" },
  jnReview: { name: "潮汐復盤",     span: 5, page: "journal", desc: "照計畫 vs 計畫外、各策略標籤、各賣出原因的成績" },
  pfKpis:  { name: "持股總覽",       span: 12, page: "portfolio", desc: "市值、未實現與今日損益、最大持股" },
  pfCalendar: { name: "潮汐日曆",   span: 6, page: "portfolio", desc: "每天、每週、每月的持股損益" },
  pfCurve:    { name: "資產與報酬", span: 6, page: "portfolio", desc: "資產走勢、累計損益、報酬率對照加權指數" },
  pfAlloc: { name: "資產配置",       span: 4, page: "portfolio", desc: "持股的產業與個股占比" },
  pfNotes: { name: "持股動態",       span: 8, page: "portfolio", desc: "持股今天的法人進出與價格事件" },
  pfEvents: { name: "持股近期事件",  span: 12, page: "portfolio", desc: "持股的除權息、股利、法說會、股東會、處置與重大訊息" },
  pfTable: { name: "持股明細",       span: 12, page: "portfolio", desc: "每檔持股的均價、損益、報酬率" },
  instStreak: { name: "籌碼條碼",     span: 8, page: "inst", desc: "外資、投信連續買賣超，20 天紅綠色條一眼看懂" },
  futOI:      { name: "期貨籌碼",     span: 12, page: "inst", desc: "三大法人台指期未平倉、小台散戶多空比、選擇權 P/C 比" },
  instTrend:  { name: "三大法人 20 日走勢", span: 4, page: "inst", desc: "上市三大法人每日買賣超金額" },
  instFlow:   { name: "雙潮匯流",     span: 12, page: "inst", desc: "外資 × 投信散佈圖，找出兩邊同時買超的股票" },
  instRank:   { name: "法人累計排行", span: 12, page: "inst", desc: "近 5／20 日外資、投信累計買賣超" },
  mgOverview: { name: "資券總覽",     span: 12, page: "margin", desc: "融資、融券餘額與 20 日走勢" },
  thermo:     { name: "散戶溫度計",   span: 12, page: "margin", desc: "融資使用率最高、融資暴增的股票" },
  mgRank:     { name: "融資增減排行", span: 4, page: "margin", desc: "今日融資增加、減少最多" },
  shortRank:  { name: "融券增減排行", span: 4, page: "margin", desc: "今日融券增加、減少最多" },
  ssrRank:    { name: "券資比排行",   span: 4, page: "margin", desc: "融券相對融資比例最高的股票" },
  hdPulse:    { name: "本週大戶動態", span: 12, page: "holders", desc: "大戶比例增減家數、籌碼集中股、股東人數" },
  tide:       { name: "大戶潮位",     span: 12, page: "holders", desc: "千張大戶持股比例的漲潮、退潮" },
  concRank:   { name: "籌碼集中排行", span: 6, page: "holders", desc: "大戶增加、股東人數減少的股票" },
  holdersRank:{ name: "股東人數變化", span: 6, page: "holders", desc: "股東人數減少、增加最多的股票" },
  scrBuilder: { name: "選股條件",     span: 8, page: "screener", desc: "組合行情、法人、資券、大戶條件" },
  scrFunnel:  { name: "潮汐篩網",     span: 4, page: "screener", desc: "每道條件之後還剩幾檔" },
  scrResults: { name: "選股結果",     span: 12, page: "screener", desc: "符合全部條件的股票" },
  stkKline:   { name: "個股 K 線",    span: 8, rows: 2, page: "stock", noSpace: true, desc: "個股日 K 與均線" },
  stkInfo:    { name: "行情重點",     span: 4, page: "stock", noSpace: true, desc: "量價、區間漲跌、產業比較" },
  stkFund:    { name: "營收與獲利",   span: 6, page: "stock", noSpace: true, desc: "近 13 個月營收、近 5 季 EPS 與三率" },
  stkChips:   { name: "法人籌碼",     span: 6, page: "stock", noSpace: true, desc: "外資、投信 20 日籌碼條碼" },
  stkMargin:  { name: "融資融券",     span: 6, page: "stock", noSpace: true, desc: "資券餘額與散戶溫度" },
  stkHolders: { name: "大戶持股",     span: 6, page: "stock", noSpace: true, desc: "股權分布與千張大戶" },
  stkScreens: { name: "符合的選股條件", span: 6, page: "stock", noSpace: true, desc: "範本與我的策略檢查結果" },
  stkAnn:     { name: "重大訊息",     span: 6, page: "stock", noSpace: true, desc: "公開資訊觀測站重大訊息與接下來的事件" },
  stkPosts:   { name: "888 文章",     span: 6, page: "stock", noSpace: true, desc: "方格子 888機器人沙龍提到這檔的文章" },
  track:      { name: "個股追蹤卡",   span: 12, page: "space", desc: "自選幾檔股票，每檔一張小卡：走勢、籌碼、大戶" },
};
// 模組的「家」：一般是所屬頁面的版面；我的空間專用的模組平常停在隱藏的停車區
const homeEl = (id) => (MODULES[id].page === "space" ? $("#modulePark") : $(BOARDS[MODULES[id].page].el));
const SPANS = [[4, "⅓"], [6, "½"], [8, "⅔"], [12, "全"]];
const BOARDS = {
  overview:  { key: "ts-layout-v1", el: "#board" },
  portfolio: { key: "ts-layout-pf", el: "#pfBoard" },
  space:     { key: "ts-space", el: "#spaceBoard" },
  inst:      { key: "ts-layout-inst", el: "#instBoard" },
  margin:    { key: "ts-layout-margin", el: "#marginBoard" },
  holders:   { key: "ts-layout-holders", el: "#holdersBoard" },
  flow:      { key: "ts-layout-flow", el: "#flowBoard" },
  journal:   { key: "ts-layout-journal", el: "#jnBoard" },
  screener:  { key: "ts-layout-screener", el: "#screenerBoard" },
  stock:     { key: "ts-layout-stock", el: "#stockBoard" },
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

// 市場總覽分成三個分頁，網址 #/、#/money、#/news，避免整頁越來越長
const OV_TABS = [["market", "今日盤勢"], ["money", "資金籌碼"], ["news", "消息行事曆"]];
let ovTab = "market";
const ovTabHash = (t) => (t === "market" ? "#/" : `#/${t}`);
const tabOff = (id) => curBoard === "overview" && MODULES[id].tab && MODULES[id].tab !== ovTab;

function applyLayout() {
  const board = $(BOARDS[curBoard].el);
  $$(":scope > .module", board).forEach((m) => { if (!layout.order.includes(m.dataset.id)) homeEl(m.dataset.id).appendChild(m); });
  layout.order.forEach((id) => {
    const m = modEl(id);
    board.appendChild(m);
    const span = spanOf(id);
    m.style.setProperty("--span", span);
    m.dataset.span = span;
    m.style.gridRow = MODULES[id].rows && span < 12 ? `span ${MODULES[id].rows}` : "";
    m.hidden = layout.hidden.includes(id);
    m.classList.toggle("tab-off", tabOff(id));
    $$(".mod-size button", m).forEach((b) => b.setAttribute("aria-pressed", +b.dataset.span === span));
    const hb = $(".mod-hide", m);
    const label = curBoard === "space" ? `移出我的空間：${MODULES[id].name}` : `隱藏 ${MODULES[id].name}`;
    hb.title = curBoard === "space" ? "移出我的空間" : "隱藏模組"; hb.setAttribute("aria-label", label);
  });
  const hiddenHere = layout.hidden.filter((id) => !tabOff(id));
  $("#hiddenChips").innerHTML = hiddenHere.length
    ? `<span class="faint">已隱藏：</span>${hiddenHere.map((id) => `<button class="chip-btn" data-show="${id}">＋ ${MODULES[id].name}</button>`).join("")}` : "";
  $$("#hiddenChips [data-show]").forEach((b) => b.addEventListener("click", () => {
    layout.hidden = layout.hidden.filter((x) => x !== b.dataset.show); saveLayout(); applyLayout();
  }));
  refreshSpaceUI();
}
function useBoard(name) {
  if (curBoard !== name) $$(".module.tab-off").forEach((m) => m.classList.remove("tab-off")); // 離開總覽時，模組可能被借到我的空間
  curBoard = name; layout = boards[name]; applyLayout();
  if (name === "overview") $$("#ovTabs [data-ovtab]").forEach((a) => {
    const on = a.dataset.ovtab === ovTab;
    a.setAttribute("aria-selected", on); a.tabIndex = on ? 0 : -1;
  });
}

// ---------- 我的空間 ----------
const inSpace = (id) => boards.space.order.includes(id);
function toggleSpace(id, { silent = false } = {}) {
  const sp = boards.space;
  const adding = !inSpace(id);
  if (adding) sp.order.push(id);
  else {
    sp.order = sp.order.filter((x) => x !== id);
    if (curBoard === "space") homeEl(id).appendChild(modEl(id)); // 移回原本的頁面
  }
  saveBoard("space");
  if (curBoard === "space") flip(() => applyLayout()); else refreshSpaceUI();
  if (adding && CHIP_MODULES.includes(id)) ensureChips(true);
  if (adding && HOLDER_MODULES.includes(id)) ensureHolders(true);
  if (adding && FLOW_MODULES.includes(id)) ensureFlow(true);
  if (adding && SCR_MODULES.includes(id)) ensureScreener(true);
  if (adding && id === "track") ensureTrack(true);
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
  setDrawerSize("normal");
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
    ${group("overview", "市場總覽")}${group("inst", "籌碼 · 法人動向")}${group("margin", "籌碼 · 融資融券")}${group("holders", "籌碼 · 大戶持股")}${group("screener", "規則選股")}${group("space", "我的空間專用")}${group("portfolio", "我的持股")}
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
      ${MODULES[id].noSpace ? "" : `<button class="mod-space" aria-pressed="false" title="加入我的空間">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/></svg>
      </button>`}
      <button class="mod-hide" title="隱藏模組" aria-label="隱藏 ${MODULES[id].name}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-10-8-10-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.2M1 1l22 22"/><path d="M14.1 14.1a3 3 0 0 1-4.2-4.2"/></svg>
      </button>`;
    m.prepend(bar);
    $$(".mod-size button", bar).forEach((b) => b.addEventListener("click", () => {
      layout.span[id] = +b.dataset.span; saveLayout(); flip(() => applyLayout());
    }));
    $(".mod-space", bar)?.addEventListener("click", () => toggleSpace(id));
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
  setDrawerSize("normal");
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
      MODULES[id].noSpace ? null : { icon: "space", label: inSpace(id) ? "移出我的空間" : "加入我的空間", run: () => toggleSpace(id) },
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

// ---------- 手續費與證交稅 ----------
// 手續費＝成交金額 × 0.1425% × 折數，無條件捨去，最低 fees.min 元（每筆委託）；配股不收
// 證交稅（賣出時收，無條件捨去）：股票 0.3%；現股當沖 0.15%（優惠到 2027/12/31）；ETF 0.1%；
// 債券 ETF（代號結尾 B）停徵到 2026/12/31（延長 10 年的修法還在立法院，通過後要改 BOND_ETF_FREE_UNTIL）
const FEE_KEY = "ts-fees";
const DAYTRADE_HALF_UNTIL = "2027-12-31", BOND_ETF_FREE_UNTIL = "2026-12-31";
let fees = (() => { try { return { on: true, disc: 6, min: 20, ...JSON.parse(localStorage.getItem(FEE_KEY)) }; } catch { return { on: true, disc: 6, min: 20 }; } })();
const saveFees = () => localStorage.setItem(FEE_KEY, JSON.stringify(fees));
const feeOf = (amt) => (fees.on && amt > 0 ? Math.max(Math.floor(amt * 0.001425 * (fees.disc / 10)), fees.min) : 0);
function taxRate(code, date, dayTrade = false) {
  if (!fees.on) return 0;
  const etf = /^00\d{2,4}[A-Z]?$/.test(code);
  if (etf) return /B$/.test(code) && date <= BOND_ETF_FREE_UNTIL ? 0 : 0.001;
  return dayTrade && date <= DAYTRADE_HALF_UNTIL ? 0.0015 : 0.003;
}
const buyFeeOf = (l) => (l.bonus ? 0 : feeOf(l.price * l.shares));
const feeNote = () => (fees.on ? `已扣手續費（${fmt(fees.disc, fees.disc % 1 ? 1 : 0)} 折、最低 ${fmt(fees.min, 0)} 元）與證交稅` : "未扣手續費與證交稅");

// ---------- 買賣帳本：先進先出（FIFO）把賣出扣掉最早的買進 ----------
// 同一天先算買進、再算賣出（當天的賣出先對當天的買進，視為當沖）；賣出超過持有時，多出來的部分記在 short（表單會擋，正常不會發生）
// 成本含買進手續費；已實現損益＝賣出金額－賣出手續費－證交稅－對到的買進成本（含手續費，依股數分攤）
function pfLedger(h) {
  const buys = (h.lots || []).map((l) => ({ ...l, left: l.shares, fee: buyFeeOf(l) }));
  const ev = [...buys.map((b) => ({ t: b.date || "0000-00-00", k: 0, b })), ...(h.sells || []).map((s) => ({ t: s.date, k: 1, s }))]
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.k - b.k));
  const queue = [], closed = [], sellSum = new Map();
  let short = 0;
  for (const e of ev) {
    if (e.k === 0) { queue.push(e.b); continue; }
    const s = e.s, segs = [];
    let need = s.shares;
    // 同一天先買後賣＝現股當沖：先對當天買進的部分，剩下的才依先進先出對最早的庫存
    for (const b of queue.filter((x) => x.date === s.date)) {
      if (need <= 0) break;
      const q = Math.min(need, b.left);
      segs.push({ b, q }); b.left -= q; need -= q;
    }
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].left === 0) queue.splice(i, 1);
    while (need > 0 && queue.length) {
      const b = queue[0], q = Math.min(need, b.left);
      segs.push({ b, q });
      b.left -= q; need -= q;
      if (b.left === 0) queue.shift();
    }
    short += need;
    const matched = s.shares - need;
    const sellFee = feeOf(s.price * s.shares);
    const tax = Math.floor(segs.reduce((a, g) => a + s.price * g.q * taxRate(h.code, s.date, g.b.date === s.date), 0));
    let pnl = 0, cost = 0, dayShares = 0;
    for (const { b, q } of segs) {
      const days = b.date && s.date ? Math.max(0, Math.round((new Date(s.date) - new Date(b.date)) / 864e5)) : null;
      const bc = b.price * q + (b.fee * q) / b.shares;                 // 這段的買進成本（含分攤的買進手續費）
      const net = s.price * q - ((sellFee + tax) * q) / s.shares - bc; // 這段的淨損益
      closed.push({ code: h.code, sellId: s.id, buyId: b.id, buyDate: b.date, sellDate: s.date, buyPrice: b.price, sellPrice: s.price, shares: q,
        pnl: net, gross: (s.price - b.price) * q, cost: bc, days, dayTrade: b.date === s.date });
      pnl += net; cost += bc; if (days != null) dayShares += days * q;
    }
    sellSum.set(s.id, { pnl, cost, pct: cost ? (pnl / cost) * 100 : null, days: matched ? dayShares / matched : null, fee: sellFee, tax, gross: s.price * s.shares });
  }
  const open = buys.filter((b) => b.left > 0).map((b) => ({ ...b, origShares: b.shares, shares: b.left, fee: (b.fee * b.left) / b.shares }));
  return { open, closed, sellSum, short, realized: closed.reduce((a, c) => a + c.pnl, 0) };
}
const heldShares = (h) => pfLedger(h).open.reduce((a, l) => a + l.shares, 0);
// 某一天開盤前持有的股數（除權息日用：前一天收盤還持有才領得到）
const heldBefore = (h, d) => (h.lots || []).reduce((a, l) => a + (l.date && l.date < d ? l.shares : 0), 0) - (h.sells || []).reduce((a, s) => a + (s.date < d ? s.shares : 0), 0);

function position(h) {
  const s = stockOf(h.code);
  const ledger = pfLedger(h);
  const shares = ledger.open.reduce((a, l) => a + l.shares, 0);
  const cost = ledger.open.reduce((a, l) => a + l.price * l.shares + l.fee, 0);
  const close = s?.close ?? null;
  const mv = close != null ? close * shares : null;
  // 如果今天全部賣掉要付的手續費與證交稅（預估）
  const exitCost = mv ? feeOf(mv) + Math.floor(mv * taxRate(h.code, state.market?.date || todayISO())) : 0;
  // 今日漲跌：優先用官方漲跌價差（精確），舊資料才用漲跌幅回推
  const chg = s ? (s.chg ?? s.close - s.close / (1 + s.pct / 100)) : null;
  return {
    code: h.code, name: s?.name ?? h.name ?? h.code, ind: s?.ind ?? "—", s, shares, cost,
    avg: shares ? cost / shares : 0, close, mv,
    pnl: mv != null ? mv - exitCost - cost : null, pnlPct: mv != null && cost ? ((mv - exitCost - cost) / cost) * 100 : null, exitCost,
    day: chg != null ? chg * shares : null, pct: s?.pct ?? null, lots: ledger.open, ledger, h,
    div: state.dividends && state.market ? dividendsOf(h) : null,
  };
}

// 持股明細排序：點欄位標題，第一次由大到小（股票名稱由 A 到 Z），再點一次反過來；選擇會記住
const PF_SORT_KEY = "ts-pf-sort";
let pfSort = (() => { try { return JSON.parse(localStorage.getItem(PF_SORT_KEY)) || { k: "mv", dir: -1 }; } catch { return { k: "mv", dir: -1 }; } })();
const PF_SORT_VAL = {
  name: (p) => p.name, shares: (p) => p.shares, avg: (p) => p.avg, close: (p) => p.close, day: (p) => p.day,
  mv: (p) => p.mv, cost: (p) => p.cost, pnl: (p) => p.pnl, pnlPct: (p) => p.pnlPct, fi: (p) => p.s?.fi, it: (p) => p.s?.it,
  div: (p) => p.div?.got,
};
function pfSorted(pos) {
  const get = PF_SORT_VAL[pfSort.k] || PF_SORT_VAL.mv, dir = pfSort.dir;
  return [...pos].sort((a, b) => {
    const x = get(a), y = get(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; if (y == null) return -1; // 沒有資料的排最後
    return (typeof x === "string" ? x.localeCompare(y, "zh-Hant") : x - y) * dir;
  });
}
const pfTh = (k, label, cls = "", alias = false) => {
  const on = pfSort.k === k && !alias;
  return `<th class="${cls} pf-sortable${on ? " on" : ""}" data-pfsort="${k}" tabindex="0" aria-sort="${on ? (pfSort.dir > 0 ? "ascending" : "descending") : "none"}" title="點一下排序">${label}<span class="arrow">${on ? (pfSort.dir > 0 ? "↑" : "↓") : ""}</span></th>`;
};
document.addEventListener("click", (e) => {
  const th = e.target instanceof Element ? e.target.closest("[data-pfsort]") : null;
  if (!th || isEditing()) return;
  const k = th.dataset.pfsort;
  pfSort = pfSort.k === k ? { k, dir: -pfSort.dir } : { k, dir: k === "name" ? 1 : -1 };
  localStorage.setItem(PF_SORT_KEY, JSON.stringify(pfSort));
  renderPortfolio();
});
document.addEventListener("keydown", (e) => {
  const th = e.target instanceof Element ? e.target.closest("[data-pfsort]") : null;
  if (th && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); th.click(); }
});

function renderPortfolio() {
  if (!state.market) return;
  if (!state.dividends) { loadDividends().then(() => renderPortfolio()); }
  const pos = portfolio.map(position).filter((p) => p.shares > 0);
  const n = pos.length;
  $("#navPfCount").textContent = n;
  $("#mnPfCount").textContent = n || "";
  $("#pfSub").textContent = n
    ? `${n} 檔 · 依 ${state.market.date.replaceAll("-", "/")} 收盤價計算 · ${feeNote()}（未實現損益已扣預估的賣出費用） · 現金股利為除息日前已持有的股數 × 每股股利（稅前）`
    : "記錄你買進的股票、價格與股數，TideBot 會幫你算出均價、市值與損益";
  if (!n) {
    const none = `<p class="faint pf-none">尚無持股紀錄，<button class="linkish" data-pf-add>新增一筆</button>後這裡就會出現資料。</p>`;
    $("#pfAllocBody").innerHTML = none; $("#pfNotesBody").innerHTML = none; $("#pfTableBody").innerHTML = none; $("#pfEventsBody").innerHTML = none;
    $("#pfKpis").innerHTML = `<div class="card pf-empty">
      <div class="watch-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" style="stroke:var(--brand)"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/></svg></div>
      <h2>${portfolio.length ? "目前沒有持股" : "還沒有持股紀錄"}</h2>
      <p class="faint">${portfolio.length ? `之前的持股都已經賣出了，買賣紀錄和已實現損益在 <a class="linkish" href="#/journal">交易日誌</a>。` : "新增你買進的股票、價格與股數。之後 TideBot 會每天用最新收盤價，幫你算出均價、市值、損益與產業配置。"}</p>
      <button class="btn primary" data-pf-add>＋ 新增第一筆持股</button>
    </div>`;
    renderPfHistory();
    return;
  }
  const realizedAll = portfolio.reduce((a, h) => a + ((h.sells || []).length ? pfLedger(h).realized : 0), 0);
  const anySell = portfolio.some((h) => (h.sells || []).length);
  const live = pos.filter((p) => p.mv != null);
  const divTotal = pos.reduce((a, p) => a + (p.div?.got || 0), 0);
  const cost = pos.reduce((a, p) => a + p.cost, 0);
  const mv = live.reduce((a, p) => a + p.mv, 0);
  const liveCost = live.reduce((a, p) => a + p.cost, 0);
  const pnl = live.reduce((a, p) => a + p.pnl, 0), pnlPct = liveCost ? (pnl / liveCost) * 100 : 0; // 跟各檔一樣，已扣預估的賣出手續費與證交稅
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
  pos.forEach((p) => {
    const d = disposalOf(p.code);
    if (d) notes.push({ tone: "warn", tag: "處置", text: `<b>${esc(p.name)}</b> ${d.active ? `處置中，到 ${md(d.e)}` : `${md(d.s)} 起處置`}：約每 2 分鐘撮合一次，買賣要先收足款券` });
    else if (noticeOf(p.code)) notes.push({ tone: "warn", tag: "注意", text: `<b>${esc(p.name)}</b> 今天被列為注意股，連續被列注意可能進入處置` });
    for (const b of bonusReminders(p.h)) notes.push({ tone: "warn", tag: "配股", text: `<b>${esc(p.name)}</b> ${md(b.d)} 除權，應配 <b>${fmt(b.shares, 0)} 股</b> <button class="linkish" data-bonus-add="${esc(p.code)}|${b.d}|${b.shares}">補登</button>・<button class="linkish" data-bonus-skip="${esc(p.code)}|${b.d}">已處理</button>` });
    if (p.div?.next) notes.push({ tone: "up", tag: "股利", text: `<b>${esc(p.name)}</b> ${md(p.div.next.d)} 除息，預計可領 <b>${money(p.div.next.amt)}</b> 元（每股 ${fmt(p.div.next.cash, p.div.next.cash < 1 ? 3 : 2)} 元）` });
  });
  if (inds[0] && mv && inds[0][1] / mv >= 0.6) notes.push({ tone: "warn", tag: "集中度", text: `持股有 <b>${fmt((inds[0][1] / mv) * 100, 1)}%</b> 集中在「${esc(inds[0][0])}」` });
  if (live.length >= 2) {
    const best = [...live].sort((a, b) => b.pct - a.pct)[0], worst = [...live].sort((a, b) => a.pct - b.pct)[0];
    notes.push({ tone: dirOf(best.pct), tag: "今日", text: `今日表現最好：<b>${esc(best.name)}</b> ${signed(best.pct)}%；最弱：<b>${esc(worst.name)}</b> ${signed(worst.pct)}%` });
  }

  const card = (i, html) => `<div class="card stat hud">${html}</div>`;
  $("#pfKpis").innerHTML = `
      ${card(0, `<div class="stat-label">${icon("value")}持股市值 ${helpBtn("pfMv")}</div>
        <div class="stat-value">${countSpan(mv, 0, 0.97)}<small>元</small></div>
        <div class="stat-foot"><span>投入成本 <b>${money(cost)}</b></span><span>${n} 檔</span></div>`)}
      ${card(1, `<div class="stat-label">${icon("otc")}未實現損益 ${helpBtn("pfPnl")}</div>
        <div class="stat-value ${dirOf(pnl)}">${arrow(pnl)} ${money(pnl)}<small>元</small></div>
        <div class="stat-delta ${dirOf(pnl)}"><span class="pill ${dirOf(pnl)}">${signed(pnlPct)}%</span></div>
        <div class="stat-foot"><span>獲利 <b class="up">${winN}</b> 檔</span><span>虧損 <b class="down">${loseN}</b> 檔</span></div>
        ${anySell ? `<div class="stat-foot"><span>已實現 <b class="${dirOf(realizedAll)}">${money(realizedAll)}</b></span><a class="linkish" href="#/journal">交易日誌 →</a></div>` : ""}`)}
      ${card(2, `<div class="stat-label">${icon("breadth")}今日損益 ${helpBtn("pfDay")}</div>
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
  renderPfEvents(pos);
  $("#pfTableBody").innerHTML = `        <div class="table-wrap pf-table"><table class="data">
          <thead><tr>${pfTh("name", "股票", "left")}${pfTh("shares", "股數")}${pfTh("avg", "均價")}${pfTh("close", "現價")}${pfTh("day", "今日")}${pfTh("mv", "市值")}${pfTh("cost", "成本", "pc-cost")}${pfTh("pnl", "未實現損益")}${pfTh("pnlPct", "報酬率")}${pfTh("div", "現金股利", "pc-div")}${pfTh("mv", "占比", "pc-w", true)}${pfTh("fi", "外資（億）", "pc-inst")}${pfTh("it", "投信（億）", "pc-inst")}<th></th></tr></thead>
          <tbody>${pfSorted(pos).map((p) => `<tr data-pf-row="${esc(p.code)}" tabindex="0" title="點一下查看 ${esc(p.name)} 個股資訊">
            <td class="left"><span class="stock-name">${esc(p.name)}</span>${p.s?.limit === 1 ? '<span class="limit-tag up">漲停</span>' : p.s?.limit === -1 ? '<span class="limit-tag down">跌停</span>' : ""}${alertBadges(p.code, true)}<div class="code">${esc(p.code)} · ${esc(p.ind)}${p.lots.length > 1 ? ` · ${p.lots.length} 筆` : ""}</div></td>
            <td data-label="股數">${fmtShares(p.shares)}</td>
            <td data-label="均價">${fmt(p.avg, 2)}</td>
            <td data-label="現價">${p.close != null ? fmt(p.close) : '<span class="faint">今日無交易</span>'}</td>
            <td data-label="今日">${p.pct != null ? `<span class="chg-pill ${dirOf(p.pct)}">${arrow(p.pct)} ${signed(p.pct)}%</span><div class="code ${dirOf(p.day ?? 0)}">${p.day != null ? money(p.day) : ""}</div>` : "—"}</td>
            <td data-label="市值">${p.mv != null ? money(p.mv) : "—"}</td>
            <td class="pc-cost" data-label="成本">${money(p.cost)}</td>
            <td class="${dirOf(p.pnl ?? 0)}" data-label="未實現損益">${p.pnl != null ? `${arrow(p.pnl)} ${money(p.pnl)}` : "—"}</td>
            <td data-label="報酬率">${p.pnlPct != null ? `<span class="chg-pill ${dirOf(p.pnlPct)}">${signed(p.pnlPct)}%</span>` : "—"}</td>
            <td class="pc-div" data-label="現金股利">${divCell(p)}</td>
            <td class="pc-w"><div class="val-cell">${fmt(w(p), 1)}%<div class="val-bar"><i style="width:${w(p)}%"></i></div></div></td>
            <td class="pc-inst ${dirOf(p.s?.fi ?? 0)}">${p.s ? signed(p.s.fi, 2) : "—"}</td>
            <td class="pc-inst ${dirOf(p.s?.it ?? 0)}">${p.s ? signed(p.s.it, 2) : "—"}</td>
            <td class="pf-act"><button class="icon-btn sm" data-pf-edit="${esc(p.code)}" title="管理這檔持股" aria-label="管理 ${esc(p.name)} 持股">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button></td>
          </tr>`).join("")}</tbody>
          <tfoot><tr><td class="left"><b>合計</b></td><td class="pf-m-hide"></td><td class="pf-m-hide"></td><td class="pf-m-hide"></td>
            <td class="${dirOf(day)}" data-label="今日">${money(day)}</td><td data-label="市值"><b>${money(mv)}</b></td><td class="pc-cost" data-label="成本">${money(cost)}</td>
            <td class="${dirOf(pnl)}" data-label="未實現損益"><b>${arrow(pnl)} ${money(pnl)}</b></td><td data-label="報酬率"><span class="chg-pill ${dirOf(pnlPct)}">${signed(pnlPct)}%</span></td>
            <td class="pc-div" data-label="現金股利">${divTotal ? `<b class="div-amt">${money(divTotal)}</b>` : ""}</td>
            <td class="pc-w">100%</td><td class="pc-inst"></td><td class="pc-inst"></td><td></td></tr></tfoot>
        </table></div>
`;
  animateCounts($("#pfKpis"));
  renderPfHistory();
}

function divCell(p) {
  if (!p.div) return '<span class="faint">—</span>';
  const { got, times, next } = p.div;
  const main = got ? `<b class="div-amt">${money(got)}</b><div class="code">${times} 次</div>${p.cost && p.pnl != null ? `<div class="code" title="未實現損益加上已領現金股利，除以投入成本">含息 ${signed(((p.pnl + got) / p.cost) * 100)}%</div>` : ""}` : '<span class="faint">0</span>';
  return main + (next ? `<div class="code div-next">預計 +${money(next.amt)}（${md(next.d)}）</div>` : "");
}

// ---------- 費用設定 ----------
function openFeeSettings() {
  setDrawerSize("normal");
  $("#drawerKicker").textContent = "我的持股";
  $("#drawerTitle").textContent = "手續費與證交稅";
  $("#drawerActions").innerHTML = ""; $("#drawerStats").innerHTML = "";
  $("#drawerBody").innerHTML = `
    <form class="pf-form" id="feeForm" novalidate>
      <label class="fee-toggle"><input type="checkbox" id="feeOn" ${fees.on ? "checked" : ""}> 損益要扣掉手續費與證交稅</label>
      <div class="field-row">
        <div class="field"><label for="feeDisc">手續費折數</label><input id="feeDisc" type="number" inputmode="decimal" min="0.1" max="10" step="0.1" value="${fees.disc}">
          <div class="field-hint">例：6 ＝ 6 折、2.8 ＝ 2.8 折、10 ＝ 不打折。看你的券商電子下單優惠</div></div>
        <div class="field"><label for="feeMin">最低手續費（元）</label><input id="feeMin" type="number" inputmode="numeric" min="0" step="1" value="${fees.min}">
          <div class="field-hint">大多數券商整股 20 元；零股有些是 1 元</div></div>
      </div>
      <div class="pf-preview" id="feePreview"></div>
      <div class="fee-rules"><b>計算方式</b>
        <ul><li>手續費＝成交金額 × 0.1425% × 折數，買、賣都收，無條件捨去</li>
          <li>證交稅（賣出才收）：股票 0.3%；現股當沖 0.15%（優惠到 2027/12/31）；ETF 0.1%；債券 ETF 停徵到 2026/12/31</li>
          <li>同一天買進又賣出的部分視為當沖</li>
          <li>成本含買進手續費；未實現損益也先扣掉「現在賣出」要付的手續費與證交稅</li>
          <li>券商實際收費可能有小差異（例如月退手續費），以對帳單為準</li></ul></div>
      <div class="pf-form-actions"><span style="flex:1"></span><button type="submit" class="btn primary">儲存</button></div>
    </form>`;
  const prev = () => {
    const d = +$("#feeDisc").value || 10, m = +$("#feeMin").value || 0, on = $("#feeOn").checked;
    const ex = 100000, f = on ? Math.max(Math.floor(ex * 0.001425 * (d / 10)), m) : 0;
    $("#feePreview").innerHTML = on ? `例：買賣 10 萬元的股票，手續費各 <b>${money(f)}</b> 元，賣出證交稅 <b>300</b> 元，一買一賣合計 <b>${money(f * 2 + 300)}</b> 元` : "不扣任何費用，損益會比實際好一點";
  };
  ["feeDisc", "feeMin", "feeOn"].forEach((id) => $(`#${id}`).addEventListener("input", prev));
  $("#feeForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const d = +$("#feeDisc").value, m = +$("#feeMin").value;
    if (!(d > 0 && d <= 10)) { $("#feeDisc").focus(); return; }
    fees = { on: $("#feeOn").checked, disc: +d.toFixed(2), min: Math.max(0, Math.round(m || 0)) };
    saveFees(); renderPortfolio(); renderJournal(); closeDrawer();
    toast(fees.on ? `已更新：手續費 ${fmt(fees.disc, fees.disc % 1 ? 1 : 0)} 折、最低 ${fees.min} 元` : "已改成不扣手續費與證交稅");
  });
  if (!$("#drawer").classList.contains("open")) openDrawer($("#feeDisc")); else $("#feeDisc").focus();
  prev();
}
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("[data-fee-set]")) openFeeSettings(); });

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
const PAGES = { overview: "市場總覽", flow: "產業資金流", journal: "交易日誌", inst: "法人動向", margin: "融資融券", holders: "大戶持股", screener: "規則選股", stock: "個股", portfolio: "我的持股", space: "我的空間" };
const currentPage = () => { const h = location.hash.replace(/^#\//, ""); return /^stock\/[0-9A-Za-z]+/.test(h) ? "stock" : PAGES[h] ? h : "overview"; };
function route() {
  const pg = currentPage();
  if (pg === "overview") { const h = location.hash.replace(/^#\//, ""); ovTab = OV_TABS.some(([t]) => t === h) ? h : "market"; }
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
  ensureHolders();
  ensureFlow();
  if (pg === "journal") { renderJournal(); loadDividends().then(() => renderJournal()); }
  ensureScreener();
  ensureStockPage();
  ensureTrack();
  if ($("#drawer").classList.contains("open")) closeDrawer();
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
function goToModule(id) {
  const t = MODULES[id].tab;
  if (t && (curBoard === "overview" || !layout.order.includes(id))) {
    if (curBoard !== "overview" || t !== ovTab) { history.pushState(null, "", ovTabHash(t)); route(); }
    return;
  }
  if (!layout.order.includes(id)) goPage(MODULES[id].page);
}
// 總覽分頁：點擊與左右方向鍵
$("#ovTabs").addEventListener("click", (e) => {
  const a = e.target.closest("[data-ovtab]"); if (!a) return;
  e.preventDefault();
  if (a.dataset.ovtab !== ovTab) { history.pushState(null, "", ovTabHash(a.dataset.ovtab)); route(); }
});
$("#ovTabs").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const i = OV_TABS.findIndex(([t]) => t === ovTab), j = (i + (e.key === "ArrowRight" ? 1 : -1) + OV_TABS.length) % OV_TABS.length;
  history.pushState(null, "", ovTabHash(OV_TABS[j][0])); route();
  $(`#ovTabs [data-ovtab="${OV_TABS[j][0]}"]`).focus();
});
addEventListener("hashchange", route);

// ---------- 新增／編輯一筆買進 ----------
function openLotForm({ code = null, lotId = null } = {}) {
  setDrawerSize("normal");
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
      <details class="jn-fields" ${lot?.reason || lot?.tags?.length || lot?.stop || lot?.target ? "open" : ""}>
        <summary>交易日誌（選填）· 為什麼買、打算怎麼出場</summary>
        <div class="field"><label>策略標籤（可複選）</label>${chipPick("tags", JN_TAGS, lot?.tags || [], true)}</div>
        <div class="field"><label for="pfReason">買進理由</label><textarea id="pfReason" maxlength="200" rows="2" placeholder="例：外資連買三天、站上月線">${esc(lot?.reason || "")}</textarea></div>
        <div class="field-row">
          <div class="field"><label for="pfStop">停損價</label><input id="pfStop" type="number" inputmode="decimal" min="0" step="0.01" value="${lot?.stop ?? ""}" placeholder="選填"></div>
          <div class="field"><label for="pfTarget">目標價</label><input id="pfTarget" type="number" inputmode="decimal" min="0" step="0.01" value="${lot?.target ?? ""}" placeholder="選填"></div>
        </div>
      </details>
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
    const fee = lot?.bonus ? 0 : feeOf(p * sh), cost = p * sh + fee;
    let html = `成本 <b>${fmt(p, 2)} × ${fmt(sh, 0)} 股${fee ? ` ＋ 手續費 ${money(fee)}` : ""} ＝ ${money(cost)} 元</b>`;
    if (picked) {
      const mv = picked.close * sh, pnl = mv - feeOf(mv) - Math.floor(mv * taxRate(picked.code, state.market.date)) - cost;
      html += `<br>以今日收盤 ${fmt(picked.close)} 計算：<b class="${dirOf(pnl)}">${arrow(pnl)} ${money(pnl)} 元（${signed((pnl / cost) * 100)}%）</b>${fees.on ? '<span class="faint">（已扣買賣手續費與證交稅）</span>' : ""}`;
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
    if (!(p > 0) && !lot?.bonus) return err("請輸入大於 0 的買進價格", price);
    if (!(sh > 0)) return err("請輸入數量（至少 1 股）", qty);
    if (unitOf() === "share" && !Number.isInteger(+qty.value)) return err("股數請輸入整數", qty);
    const num2 = (el) => (+el.value > 0 ? +(+el.value).toFixed(2) : null);
    const data = { price: +p.toFixed(2), shares: sh, date: $("#pfDate").value || todayISO(), note: $("#pfNote").value.trim(),
      tags: chipValue($("#pfForm"), "tags"), reason: $("#pfReason").value.trim(), stop: num2($("#pfStop")), target: num2($("#pfTarget")) };
    let hh = portfolio.find((x) => x.code === picked.code);
    if (lot) { // 改了日期或股數後，原本的賣出要還對得起來
      const test = { ...hh, lots: hh.lots.map((l) => (l.id === lot.id ? { ...l, ...data } : l)) };
      if (pfLedger(test).short) return err("改完之後，之前的賣出股數會超過持有，請先調整賣出紀錄", qty);
    }
    if (lot) Object.assign(lot, data);
    else {
      if (!hh) { hh = { code: picked.code, name: picked.name, lots: [] }; portfolio.push(hh); }
      hh.lots.push({ id: pfId(), ...data });
    }
    savePf(); renderPortfolio(); refreshPfBadges(); renderJournal();
    toast(lot ? `已更新 <b>${esc(picked.name)}</b> 的買進紀錄` : `已加入持股：<b>${esc(picked.name)}</b> ${fmtShares(sh)} @ ${fmt(p, 2)}`);
    openHolding(picked.code);
  });
  const first = lot || input.disabled ? price : input;
  if (!$("#drawer").classList.contains("open")) openDrawer(first);
  else first.focus({ preventScroll: true });
  preview();
}

// ---------- 交易日誌的選項 ----------
const JN_TAGS = ["籌碼", "技術", "基本面", "題材消息", "存股", "跟單", "其他"];
const JN_EXITS = ["達到目標", "觸發停損", "看法改變", "換股操作", "需要資金", "其他"];
const chipPick = (name, list, chosen, multi) => `<div class="jn-chips" data-chips="${name}" data-multi="${multi ? 1 : 0}">${list.map((x) => `<button type="button" class="jn-chip" aria-pressed="${(Array.isArray(chosen) ? chosen.includes(x) : chosen === x) ? "true" : "false"}">${esc(x)}</button>`).join("")}</div>`;
const chipValue = (root, name) => { const on = $$(`[data-chips="${name}"] .jn-chip[aria-pressed="true"]`, root).map((b) => b.textContent); return $(`[data-chips="${name}"]`, root)?.dataset.multi === "1" ? on : on[0] || ""; };
document.addEventListener("click", (e) => {
  const c = e.target instanceof Element && e.target.closest(".jn-chip");
  if (!c) return;
  const box = c.parentElement, on = c.getAttribute("aria-pressed") !== "true";
  if (box.dataset.multi !== "1") $$(".jn-chip", box).forEach((x) => x.setAttribute("aria-pressed", "false"));
  c.setAttribute("aria-pressed", on ? "true" : "false");
});

// ---------- 單一持股管理（買進、賣出紀錄） ----------
function openHolding(code) {
  setDrawerSize("normal");
  const h = portfolio.find((x) => x.code === code);
  if (!h || !h.lots.length) { closeDrawer(); return; }
  const p = position(h), lg = p.ledger;
  $("#drawerKicker").textContent = `我的持股 · ${p.code} · ${p.ind}`;
  $("#drawerTitle").textContent = p.name;
  $("#drawerActions").innerHTML = `<button class="btn ghost sm" id="pfToStock">個股資訊</button>`;
  $("#drawerStats").innerHTML = `
    <div><span>持有</span><b>${p.shares ? fmtShares(p.shares) : "已全部賣出"}</b></div>
    <div><span>均價／現價</span><b>${p.shares ? fmt(p.avg, 2) : "—"} / ${p.close != null ? fmt(p.close) : "—"}</b></div>
    <div><span>未實現／已實現</span><b><span class="${dirOf(p.pnl ?? 0)}">${p.shares && p.pnl != null ? money(p.pnl) : "—"}</span> / <span class="${dirOf(lg.realized)}">${(h.sells || []).length ? money(lg.realized) : "—"}</span></b></div>`;
  const lots = [...h.lots].sort((a, b) => (a.date < b.date ? 1 : -1));
  const leftOf = new Map(lg.open.map((l) => [l.id, l.shares]));
  const sells = [...(h.sells || [])].sort((a, b) => (a.date < b.date ? 1 : -1));
  const icons = (kind, id) => `<button class="icon-btn sm" data-${kind}-edit="${id}" title="編輯這筆" aria-label="編輯這筆"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
    <button class="icon-btn sm danger" data-${kind}-del="${id}" title="刪除這筆" aria-label="刪除這筆"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg></button>`;
  const bonus = bonusReminders(h);
  $("#drawerBody").innerHTML = `
    <div class="pf-lots">
      ${bonus.map((b) => `<div class="jn-bonus"><span>📦 ${md(b.d)} 除權，每千股配 ${fmt(b.per, 2)} 股。你當時持有 ${fmt(b.held, 0)} 股，應配 <b>${fmt(b.shares, 0)} 股</b>。</span>
        <span><button class="btn primary sm" data-bonus-add="${esc(h.code)}|${b.d}|${b.shares}">補登配股</button> <button class="btn ghost sm" data-bonus-skip="${esc(h.code)}|${b.d}">已處理</button></span></div>`).join("")}
      <div class="eyebrow" style="margin-bottom:10px">買進紀錄 · ${lots.length} 筆</div>
      ${lots.map((l) => {
        const left = leftOf.get(l.id) ?? 0, pnl = p.close != null ? (p.close - l.price) * left : null;
        return `<div class="pf-lot">
          <div class="pf-lot-main">
            <b>${l.bonus ? "配股" : `${fmt(l.price, 2)} 元`} × ${fmtShares(l.shares)}${left < l.shares ? `<span class="jn-left">${left ? `剩 ${fmtShares(left)}` : "已賣完"}</span>` : ""}</b>
            <span class="faint mono">${esc(l.date)}${l.note ? ` · ${esc(l.note)}` : ""}</span>
            ${jnBuyLine(l)}
          </div>
          <div class="pf-lot-pnl ${dirOf(pnl ?? 0)}">${left && pnl != null ? `${arrow(pnl)} ${money(pnl)}${l.price ? `<small>${signed(((p.close - l.price) / l.price) * 100)}%</small>` : ""}` : ""}</div>
          ${icons("lot", l.id)}
        </div>`;
      }).join("")}
      ${sells.length ? `<div class="eyebrow" style="margin:18px 0 10px">賣出紀錄 · ${sells.length} 筆 · 先進先出計算</div>
      ${sells.map((s) => {
        const r = lg.sellSum.get(s.id) || {};
        return `<div class="pf-lot sell">
          <div class="pf-lot-main">
            <b>${fmt(s.price, 2)} 元 × ${fmtShares(s.shares)}</b>
            <span class="faint mono">${esc(s.date)}${r.days != null ? ` · 平均持有 ${fmt(r.days, 0)} 天` : ""}${s.note ? ` · ${esc(s.note)}` : ""}</span>
            ${jnSellLine(s)}
          </div>
          <div class="pf-lot-pnl ${dirOf(r.pnl ?? 0)}">${r.pnl != null ? `${arrow(r.pnl)} ${money(r.pnl)}${r.pct != null ? `<small>${signed(r.pct)}%</small>` : ""}` : ""}</div>
          ${icons("sell", s.id)}
        </div>`;
      }).join("")}` : ""}
      <div class="pf-form-actions" style="margin-top:14px">
        <button class="btn ghost danger-text" id="pfDelAll">刪除整檔持股</button>
        <span style="flex:1"></span>
        ${p.shares ? `<button class="btn ghost" id="pfSell">賣出</button>` : ""}
        <button class="btn primary" id="pfAddLot">＋ 再買進一筆</button>
      </div>
      <p class="faint" style="font-size:12.5px; margin-top:14px; line-height:1.7">均價＝還持有的各筆買進金額（含手續費）÷ 股數。賣出依「先進先出」扣掉最早買進的那幾筆，算出已實現損益。損益依最新收盤價，${feeNote()}。</p>
    </div>`;
  $("#pfToStock").addEventListener("click", () => openStock(code));
  $("#pfAddLot").addEventListener("click", () => openLotForm({ code }));
  $("#pfSell")?.addEventListener("click", () => openSellForm({ code }));
  $$("[data-lot-edit]").forEach((b) => b.addEventListener("click", () => openLotForm({ code, lotId: b.dataset.lotEdit })));
  $$("[data-lot-del]").forEach((b) => b.addEventListener("click", () => deleteLot(code, b.dataset.lotDel)));
  $$("[data-sell-edit]").forEach((b) => b.addEventListener("click", () => openSellForm({ code, sellId: b.dataset.sellEdit })));
  $$("[data-sell-del]").forEach((b) => b.addEventListener("click", () => deleteSell(code, b.dataset.sellDel)));
  $("#pfDelAll").addEventListener("click", () => deleteHolding(code));
  if (!$("#drawer").classList.contains("open")) openDrawer();
}
const jnBuyLine = (l) => {
  const bits = [];
  if (l.tags?.length) bits.push(l.tags.map((t) => `<span class="jn-tag">${esc(t)}</span>`).join(""));
  if (l.stop || l.target) bits.push(`<span class="faint">${l.stop ? `停損 ${fmt(l.stop, 2)}` : ""}${l.stop && l.target ? "・" : ""}${l.target ? `目標 ${fmt(l.target, 2)}` : ""}</span>`);
  if (l.reason) bits.push(`<span class="jn-reason">「${esc(l.reason)}」</span>`);
  return bits.length ? `<span class="jn-line">${bits.join(" ")}</span>` : "";
};
const jnSellLine = (s) => {
  const bits = [];
  if (s.exit) bits.push(`<span class="jn-tag exit">${esc(s.exit)}</span>`);
  if (s.plan) bits.push(`<span class="jn-plan ${s.plan === "是" ? "yes" : "no"}">${s.plan === "是" ? "✓ 照計畫" : "✗ 計畫外"}</span>`);
  if (s.lesson) bits.push(`<span class="jn-reason">「${esc(s.lesson)}」</span>`);
  return bits.length ? `<span class="jn-line">${bits.join(" ")}</span>` : "";
};

// ---------- 賣出表單 ----------
function openSellForm({ code, sellId = null }) {
  setDrawerSize("normal");
  const h = portfolio.find((x) => x.code === code);
  if (!h) return;
  const sell = sellId ? (h.sells || []).find((s) => s.id === sellId) : null;
  const s0 = stockOf(code);
  const avail = heldShares(h) + (sell ? sell.shares : 0);
  $("#drawerKicker").textContent = `我的持股 · ${code}`;
  $("#drawerTitle").textContent = sell ? "編輯賣出紀錄" : `賣出 ${s0?.name || code}`;
  $("#drawerActions").innerHTML = ""; $("#drawerStats").innerHTML = "";
  const unit = sell && sell.shares % 1000 !== 0 ? "share" : avail % 1000 === 0 ? "lot" : "share";
  $("#drawerBody").innerHTML = `
    <form class="pf-form" id="sellForm" novalidate autocomplete="off">
      <div class="field-hint">目前可賣 <b>${fmtShares(avail)}</b>${s0 ? `　今日收盤 <b>${fmt(s0.close)}</b>` : ""}</div>
      <div class="field-row">
        <div class="field"><label for="sfPrice">賣出價格（元）</label>
          <input id="sfPrice" type="number" inputmode="decimal" min="0" step="0.01" value="${sell ? sell.price : s0?.close ?? ""}"></div>
        <div class="field"><label for="sfQty">數量</label>
          <div class="qty"><input id="sfQty" type="number" inputmode="numeric" min="1" step="1" value="${sell ? (unit === "lot" ? sell.shares / 1000 : sell.shares) : ""}" placeholder="例：1">
            <div class="seg" role="group" aria-label="數量單位" id="sfUnit"><button type="button" data-unit="lot" aria-pressed="${unit === "lot"}">張</button><button type="button" data-unit="share" aria-pressed="${unit === "share"}">股</button></div>
          </div>
          <button type="button" class="linkish" id="sfAll" style="margin-top:6px">全部賣出</button></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="sfDate">賣出日期</label><input id="sfDate" type="date" value="${sell?.date || todayISO()}" max="${todayISO()}"></div>
        <div class="field"><label for="sfNote">備註（選填）</label><input id="sfNote" type="text" maxlength="60" value="${esc(sell?.note || "")}"></div>
      </div>
      <details class="jn-fields" ${sell?.exit || sell?.plan || sell?.lesson ? "open" : ""}>
        <summary>交易日誌（選填）· 為什麼賣、有沒有照計畫</summary>
        <div class="field"><label>賣出原因</label>${chipPick("exit", JN_EXITS, sell?.exit || "", false)}</div>
        <div class="field"><label>這次有照計畫嗎？</label>${chipPick("plan", ["是", "否"], sell?.plan || "", false)}</div>
        <div class="field"><label for="sfLesson">心得</label><textarea id="sfLesson" maxlength="200" rows="2" placeholder="例：太早賣、下次等跌破月線再走">${esc(sell?.lesson || "")}</textarea></div>
      </details>
      <div class="pf-preview" id="sfPreview" aria-live="polite"></div>
      <div class="field-error" id="sfError" role="alert"></div>
      <div class="pf-form-actions"><button type="button" class="btn ghost" id="sfBack">返回</button><span style="flex:1"></span>
        <button type="submit" class="btn primary">${sell ? "儲存修改" : "確認賣出"}</button></div>
    </form>`;
  const price = $("#sfPrice"), qty = $("#sfQty");
  const unitOf = () => $("#sfUnit [aria-pressed='true']").dataset.unit;
  const sharesOf = () => Math.round((+qty.value || 0) * (unitOf() === "lot" ? 1000 : 1));
  const draft = () => {
    const data = { id: sell?.id || "draft", price: +price.value, shares: sharesOf(), date: $("#sfDate").value || todayISO() };
    return { ...h, sells: [...(h.sells || []).filter((x) => x.id !== sell?.id), data] };
  };
  const preview = () => {
    const sh = sharesOf();
    if (!(+price.value > 0 && sh > 0)) { $("#sfPreview").innerHTML = ""; return; }
    const lg = pfLedger(draft()), r = lg.sellSum.get(sell?.id || "draft");
    $("#sfPreview").innerHTML = lg.short ? `<span class="down">超過可賣的股數</span>`
      : `賣出金額 <b>${money(+price.value * sh)} 元</b>${fees.on ? `　手續費 ${money(r.fee)}・證交稅 ${money(r.tax)}<br>實拿 <b>${money(+price.value * sh - r.fee - r.tax)} 元</b>` : ""}<br>依先進先出，這筆已實現損益 <b class="${dirOf(r.pnl)}">${arrow(r.pnl)} ${money(r.pnl)} 元${r.pct != null ? `（${signed(r.pct)}%）` : ""}</b>`;
  };
  $$("#sfUnit button").forEach((b) => b.addEventListener("click", () => { $$("#sfUnit button").forEach((x) => x.setAttribute("aria-pressed", x === b)); preview(); }));
  $("#sfAll").addEventListener("click", () => { $$("#sfUnit button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.unit === (avail % 1000 ? "share" : "lot"))); qty.value = avail % 1000 ? avail : avail / 1000; preview(); });
  [price, qty, $("#sfDate")].forEach((el) => el.addEventListener("input", preview));
  $("#sfBack").addEventListener("click", () => openHolding(code));
  $("#sellForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const err = (m, el) => { $("#sfError").textContent = m; el?.focus(); };
    const p = +price.value, sh = sharesOf();
    if (!(p > 0)) return err("請輸入大於 0 的賣出價格", price);
    if (!(sh > 0)) return err("請輸入數量（至少 1 股）", qty);
    if (unitOf() === "share" && !Number.isInteger(+qty.value)) return err("股數請輸入整數", qty);
    if (pfLedger(draft()).short) return err("賣出的股數超過那天以前買進的股數，請檢查日期或數量", qty);
    const form = $("#sellForm");
    const data = { price: +p.toFixed(2), shares: sh, date: $("#sfDate").value || todayISO(), note: $("#sfNote").value.trim(),
      exit: chipValue(form, "exit"), plan: chipValue(form, "plan"), lesson: $("#sfLesson").value.trim() };
    if (sell) Object.assign(sell, data);
    else (h.sells ||= []).push({ id: pfId(), ...data });
    savePf(); renderPortfolio(); refreshPfBadges(); renderJournal();
    const r = pfLedger(h).sellSum.get(sell?.id || h.sells.at(-1).id);
    toast(sell ? "已更新賣出紀錄" : `已賣出 <b>${esc(s0?.name || code)}</b> ${fmtShares(sh)}，已實現 ${money(r.pnl)} 元`);
    openHolding(code);
  });
  if (!$("#drawer").classList.contains("open")) openDrawer(price); else price.focus({ preventScroll: true });
  preview();
}
function deleteSell(code, sellId) {
  const h = portfolio.find((x) => x.code === code);
  const i = h.sells.findIndex((s) => s.id === sellId);
  const [removed] = h.sells.splice(i, 1);
  savePf(); renderPortfolio(); refreshPfBadges(); renderJournal(); openHolding(code);
  toast("已刪除一筆賣出紀錄", { label: "復原", run: () => {
    h.sells.splice(Math.min(i, h.sells.length), 0, removed);
    savePf(); renderPortfolio(); refreshPfBadges(); renderJournal(); toast("已復原");
  } });
}

// ---------- 配股提醒：除權時持有、但還沒補登的配股 ----------
function bonusReminders(h) {
  const list = state.dividends?.bonus?.get(h.code) || [];
  const done = new Set([...(h.lots || []).filter((l) => l.bonus).map((l) => l.bonus), ...(h.bonusSkip || [])]);
  return list.filter(([d]) => d <= state.market.date && !done.has(d)).map(([d, per]) => {
    const held = heldBefore(h, d);
    return { d, per, held, shares: Math.floor((held * per) / 1000) };
  }).filter((b) => b.shares > 0);
}
document.addEventListener("click", (e) => {
  const add = e.target instanceof Element && e.target.closest("[data-bonus-add]");
  const skip = e.target instanceof Element && e.target.closest("[data-bonus-skip]");
  if (!add && !skip) return;
  const [code, d, shares] = (add || skip).dataset[add ? "bonusAdd" : "bonusSkip"].split("|");
  const h = portfolio.find((x) => x.code === code);
  if (!h) return;
  if (add) h.lots.push({ id: pfId(), price: 0, shares: +shares, date: d, note: "配股", bonus: d });
  else (h.bonusSkip ||= []).push(d);
  savePf(); renderPortfolio(); refreshPfBadges(); renderJournal();
  if ($("#drawer").classList.contains("open") && $("#drawerKicker").textContent.includes(code)) openHolding(code);
  toast(add ? `已補登 <b>${esc(stockOf(code)?.name || code)}</b> 配股 ${fmt(+shares, 0)} 股（成本 0 元，均價會跟著下降）` : "已標記為處理過");
});

function deleteLot(code, lotId) {
  const h = portfolio.find((x) => x.code === code);
  const i = h.lots.findIndex((l) => l.id === lotId);
  const [removed] = h.lots.splice(i, 1);
  if (pfLedger(h).short) { // 這筆買進有部分已經賣出，刪掉帳會對不起來
    h.lots.splice(i, 0, removed);
    toast("這筆買進有部分已經賣出，請先刪除或修改對應的賣出紀錄");
    return;
  }
  const hi = portfolio.indexOf(h);
  if (!h.lots.length) portfolio.splice(hi, 1);
  savePf(); renderPortfolio(); refreshPfBadges(); renderJournal();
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
  if (!p.shares) return `<div class="pf-inline"><div><b>我的持股 · 已全部賣出</b><div style="font-size:13px">已實現 <span class="${dirOf(p.ledger.realized)}">${money(p.ledger.realized)} 元</span></div></div>
    <button class="btn ghost sm" data-pf-manage="${esc(code)}">查看紀錄</button></div>`;
  return `<div class="pf-inline held"><div><b>我的持股 · ${fmtShares(p.shares)}</b>
      <div style="font-size:13px">均價 ${fmt(p.avg, 2)}　<span class="${dirOf(p.pnl ?? 0)}">${p.pnl != null ? `${arrow(p.pnl)} ${money(p.pnl)} 元（${signed(p.pnlPct)}%）` : ""}</span></div></div>
    <button class="btn ghost sm" data-pf-manage="${esc(code)}">管理持股</button></div>`;
}
function refreshPfBadges() {
  const n = portfolio.filter((h) => heldShares(h) > 0).length;
  $("#navPfCount").textContent = n;
  $("#mnPfCount").textContent = n || "";
}
$("#drawerBody").addEventListener("click", (e) => {
  // 產業面板：點標題排序、點一列看個股
  const sortTh = e.target.closest("[data-isort]");
  if (sortTh) {
    const key = sortTh.dataset.isort;
    IND_SORT.dir = IND_SORT.k === key ? -IND_SORT.dir : -1; IND_SORT.k = key;
    openIndustry($("#drawerBody").dataset.ind, true); return;
  }
  const row = e.target.closest(".ind-table tr[data-code]");
  if (row && !e.target.closest("[data-star]")) {
    const ind = $("#drawerBody").dataset.ind;
    openStock(row.dataset.code, { label: ind, run: () => openIndustry(ind) });
    $("#drawerBody").scrollTop = 0;
    return;
  }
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
        c.common = c.stocks.filter((x) => !state.etfSet?.has(x.code));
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
  const tr = e.target instanceof Element ? e.target.closest(".chips-table tr[data-code], .flow-list [data-code], .thermo[data-code], .tank[data-code]") : null;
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
  const all = c.common.filter((s) => s[sk] * dir >= 2);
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
  const pts = c.common.map((s) => { const [f, t] = flowValues(s, p); return { s, f, t }; }).filter((d) => d.f || d.t);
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
  const list = c.common.filter((s) => s[ak] * dir > 0).sort((a, b) => (b[ak] - a[ak]) * dir).slice(0, 20);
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
  const withM = c.common.filter((s) => s.mc != null);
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
  if (mode === "usage") list = c.common.filter((s) => s.mu != null && s.mb >= 300).sort((a, b) => b.mu - a.mu);
  else list = c.common.filter((s) => s.mc > 0 && s.mb - s.mc >= 300).map((s) => ({ ...s, surge: (s.mc / (s.mb - s.mc)) * 100 })).sort((a, b) => b.surge - a.surge);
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
  const list = state.chips.common.filter((s) => s.mc != null && s.mc * dir > 0).sort((a, b) => (b.mc - a.mc) * dir).slice(0, 15);
  $("#mgRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>增減（張）</th><th class="c-hide">增減比</th><th class="c-hide2">融資餘額</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="${dirOf(s.mc)}">${signedLots(s.mc)}</td>
      <td class="c-hide ${dirOf(s.mc)}">${s.mb - s.mc > 0 ? `${signed((s.mc / (s.mb - s.mc)) * 100, 1)}%` : "新增"}</td>
      <td class="c-hide2">${lots(s.mb)}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>`;
}
function renderShortRank() {
  const dir = chipsUI.shortDir === "up" ? 1 : -1;
  const list = state.chips.common.filter((s) => s.sc != null && s.sc * dir > 0).sort((a, b) => (b.sc - a.sc) * dir).slice(0, 15);
  $("#shortRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>增減（張）</th><th class="c-hide2">融券餘額</th><th class="c-hide">券資比</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="${dirOf(s.sc)}">${signedLots(s.sc)}</td><td class="c-hide2">${lots(s.sb)}</td>
      <td class="c-hide">${s.ssr != null ? `${fmt(s.ssr, 1)}%` : "—"}</td>${pctCell(s)}</tr>`).join("")}</tbody></table></div>`;
}
function renderSsrRank() {
  const list = state.chips.common.filter((s) => s.mb >= 500 && s.sb > 0).sort((a, b) => b.ssr - a.ssr).slice(0, 15);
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

// ==========================================================================
// 大戶持股（集保戶股權分散表，每週更新）
// 資料：data/holders.json（打開大戶持股頁、我的空間有相關模組、或打開個股面板時才載入）
// 招牌視覺：大戶潮位（水位＝千張大戶持股比例，虛線＝上週水位）
// ==========================================================================
const HOLDER_MODULES = ["hdPulse", "tide", "concRank", "holdersRank"];
const holdersUI = { tideMode: null, hrDir: "down" };
let holdersPromise = null, holdersRendered = false, holdersWaiting = false;

function loadHolders() {
  if (!holdersPromise) {
    holdersPromise = fetch("data/holders.json", { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((h) => {
        h.stocks = h.stocks.map((row) => Object.fromEntries(h.stocks_fields.map((f, i) => [f, row[i]])));
        h.byCode = new Map(h.stocks.map((x) => [x.code, x]));
        h.common = h.stocks.filter((x) => !state.etfSet?.has(x.code));
        h.hasPrev = !!h.prev_date;
        state.holders = h;
        return h;
      })
      .catch((e) => { holdersPromise = null; throw e; });
  }
  return holdersPromise;
}
const holdersVisible = () => layout.order.some((id) => HOLDER_MODULES.includes(id) && !layout.hidden.includes(id));
function ensureHolders(force = false) {
  if (!force && !holdersVisible()) return;
  if (holdersRendered) return;
  if (!state.market) { holdersWaiting = true; return; }
  loadHolders().then(() => {
    if (holdersRendered) return;
    holdersRendered = true;
    try { renderHolders(); } catch (e) { holdersRendered = false; throw e; }
  }).catch((e) => {
    console.error(e);
    HOLDER_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = `<div class="chips-err">大戶持股資料讀取失敗（${esc(e.message)}），請稍後重新整理。</div>`; });
  });
}
// 只有一週資料時，週變化相關的模組顯示說明
const needPrevNote = () => `<div class="hd-wait"><b>週變化將在下一次集保公布後出現</b>
  <span class="faint">集保每週公布一次股權分散表，本站從 ${md(state.holders.date)} 開始累積；有兩週資料就能比較大戶增減。</span></div>`;
const pp = (v, d = 2) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), d)}`);

["tideMode", "hrDir"].forEach((key) => {
  $(`#${key}`)?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-v]");
    if (!b) return;
    holdersUI[key] = b.dataset.v;
    $$(`#${key} button`).forEach((x) => x.setAttribute("aria-pressed", x === b));
    if (state.holders) (key === "tideMode" ? renderTide : renderHoldersRank)();
  });
});

function renderHolders() {
  const h = state.holders;
  $("#holdersSub").textContent = `集保戶股權分散表 · 資料日 ${h.date.replaceAll("-", "/")}` +
    (h.hasPrev ? `（比較 ${md(h.prev_date)}）` : "（第一週，週變化下週起顯示）") + ` · 已累積 ${h.weeks.length} 週`;
  // 只有一週時，潮位預設看「最集中」
  if (!holdersUI.tideMode) {
    holdersUI.tideMode = h.hasPrev ? "rise" : "top";
    $$("#tideMode button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.v === holdersUI.tideMode));
  }
  renderHdPulse(); renderTide(); renderConcRank(); renderHoldersRank();
}

// ---------- 本週大戶動態 ----------
function renderHdPulse() {
  const h = state.holders, st = h.common;
  const tot = st.reduce((a, s) => a + s.holders, 0);
  const avgBig = st.reduce((a, s) => a + s.big, 0) / st.length;
  const cards = [
    ["資料週", h.date.replaceAll("-", "/"), h.hasPrev ? `上一週 ${h.prev_date.replaceAll("-", "/")}` : "第一週"],
    ["千張大戶平均持股", `${fmt(avgBig, 1)}%`, `${fmt(st.length, 0)} 檔普通股的平均`],
  ];
  if (h.hasPrev) {
    const up = st.filter((s) => s.dbig > 0).length, dn = st.filter((s) => s.dbig < 0).length;
    const dTot = st.reduce((a, s) => a + (s.dholders || 0), 0);
    const conc = st.filter((s) => s.dbig > 0 && s.dholders < 0).length;
    cards.push(
      ["大戶比例 增／減", `<span class="up">${fmt(up, 0)}</span> / <span class="down">${fmt(dn, 0)}</span>`, "檔數（千張大戶持股比例）"],
      ["籌碼集中股", `${fmt(conc, 0)} 檔`, "大戶增加、股東人數減少"],
      ["全市場股東人次", fmt(tot, 0), `較上週 <b class="${dirOf(dTot)}">${pp(dTot, 0)}</b>`],
    );
  } else {
    cards.push(["全市場股東人次", fmt(tot, 0), "各檔股東人數加總"], ["週變化", "下週起", "需要兩週資料"]);
  }
  $("#hdPulseBody").innerHTML = `<div class="hd-pulse">${cards.map(([k, v, sub]) => `<div><span>${k}</span><b>${v}</b><small>${sub}</small></div>`).join("")}</div>`;
}

// ---------- 大戶潮位（招牌） ----------
function tank(s, i, prevLevel) {
  const lvl = Math.max(0, Math.min(100, s.big)), prev = prevLevel == null ? null : Math.max(0, Math.min(100, prevLevel));
  const H = 120;
  return `<button class="tank" data-code="${esc(s.code)}" style="--lvl:${lvl}; --i:${i}" title="${esc(s.name)}：千張大戶持股 ${fmt(s.big, 2)}%">
    <span class="tk-glass">
      <span class="tk-water">
        <svg class="tk-wave w1" viewBox="0 0 200 20" preserveAspectRatio="none"><path d="M0 10 Q 25 0 50 10 T 100 10 T 150 10 T 200 10 V20 H0Z"/></svg>
        <svg class="tk-wave w2" viewBox="0 0 200 20" preserveAspectRatio="none"><path d="M0 10 Q 25 20 50 10 T 100 10 T 150 10 T 200 10 V20 H0Z"/></svg>
      </span>
      ${prev != null ? `<span class="tk-prev" style="bottom:${prev}%" title="上週 ${fmt(prevLevel, 2)}%"></span>` : ""}
      <span class="tk-scale"><i>75</i><i>50</i><i>25</i></span>
      <b class="tk-val"><span class="tk-num" data-to="${s.big}">0</span>%</b>
    </span>
    <b class="tk-name">${esc(s.name)}</b>
    ${s.dbig != null ? `<span class="tk-chg ${dirOf(s.dbig)}">${arrow(s.dbig)} ${pp(s.dbig)}</span>` : `<span class="tk-chg faint">${esc(s.code)}</span>`}
    <span class="tk-sub">${fmt(s.bigppl, 0)} 位大戶</span>
  </button>`;
}
function renderTide() {
  const h = state.holders, mode = holdersUI.tideMode;
  let list;
  if (mode !== "top" && !h.hasPrev) { $("#tideBody").innerHTML = needPrevNote(); return; }
  const pool = h.common.filter((s) => s.holders >= 1000); // 太冷門的股票人數少，比例跳動大
  if (mode === "rise") list = pool.filter((s) => s.dbig > 0).sort((a, b) => b.dbig - a.dbig);
  else if (mode === "ebb") list = pool.filter((s) => s.dbig < 0).sort((a, b) => a.dbig - b.dbig);
  else list = [...pool].sort((a, b) => b.big - a.big);
  list = list.slice(0, 12);
  $("#tideBody").innerHTML = `<div class="tank-grid">${list.map((s, i) => tank(s, i, s.dbig != null ? s.big - s.dbig : null)).join("")}</div>
    <div class="faint chips-foot">${mode === "rise" ? "千張大戶持股比例本週增加最多（百分點）" : mode === "ebb" ? "千張大戶持股比例本週減少最多（百分點）" : "千張大戶持股比例最高"} · 只列股東 1,000 人以上的股票 · 點水箱看個股</div>`;
  void $("#tideBody").offsetHeight;
  requestAnimationFrame(() => $$("#tideBody .tank").forEach((t, i) => {
    t.classList.add("on");
    const n = $(".tk-num", t);
    countUp(n, +n.dataset.to, 1, 1100, i * 60);
  }));
}

// ---------- 籌碼集中排行 ----------
function renderConcRank() {
  const h = state.holders;
  if (!h.hasPrev) { $("#concRankBody").innerHTML = needPrevNote(); return; }
  const list = h.common.filter((s) => s.dbig > 0 && s.dholders < 0 && s.holders >= 500).sort((a, b) => b.dbig - a.dbig).slice(0, 15);
  $("#concRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>千張大戶</th><th>週變化</th><th class="c-hide">股東人數</th><th class="c-hide2">散戶比例</th><th>漲跌幅</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td>${fmt(s.big, 1)}%</td><td class="up">${pp(s.dbig)}</td>
      <td class="c-hide down">${pp(s.dholders, 0)}</td><td class="c-hide2 ${dirOf(-s.dretail)}">${pp(s.dretail)}</td>${pctCell(s)}</tr>`).join("")
      || `<tr><td colspan="6" class="left faint">本週沒有符合的股票</td></tr>`}</tbody></table></div>
    <div class="faint chips-foot">週變化單位：百分點 · 只列股東 500 人以上</div>`;
}

// ---------- 股東人數變化 ----------
function renderHoldersRank() {
  const h = state.holders;
  if (!h.hasPrev) { $("#holdersRankBody").innerHTML = needPrevNote(); return; }
  const dir = holdersUI.hrDir === "down" ? -1 : 1;
  const rate = (s) => (s.holders - s.dholders > 0 ? (s.dholders / (s.holders - s.dholders)) * 100 : 0);
  const list = h.common.filter((s) => s.dholders * dir > 0 && s.holders >= 500).sort((a, b) => (rate(b) - rate(a)) * dir).slice(0, 15);
  $("#holdersRankBody").innerHTML = `<div class="table-wrap"><table class="data chips-table compact">
    <thead><tr><th class="left">股票</th><th>變化率</th><th>人數變化</th><th class="c-hide2">股東人數</th><th class="c-hide">千張大戶</th></tr></thead>
    <tbody>${list.map((s) => `<tr data-code="${esc(s.code)}">${stockCell(s)}
      <td class="${dir < 0 ? "down" : "up"}">${pp(rate(s), 1)}%</td><td>${pp(s.dholders, 0)}</td>
      <td class="c-hide2">${fmt(s.holders, 0)}</td><td class="c-hide">${fmt(s.big, 1)}% <small class="${dirOf(s.dbig)}">${pp(s.dbig)}</small></td></tr>`).join("")}</tbody></table></div>
    <div class="faint chips-foot">變化率＝本週股東人數較上週增減 · 只列股東 500 人以上</div>`;
}

// ---------- 個股面板：股權分布 ----------
// 大戶持股區塊（個股面板與個股完整頁共用）
function holdersHtml(s, h) {
  const max = Math.max(...s.dist, 1);
  const ser = (s.series || []).filter((v) => v != null);
  return `<div class="dh-kpis">
      <div><span>千張大戶</span><b>${fmt(s.big, 2)}%</b>${s.dbig != null ? `<small class="${dirOf(s.dbig)}">${arrow(s.dbig)} ${pp(s.dbig)}</small>` : ""}</div>
      <div><span>400 張以上</span><b>${fmt(s.b400, 1)}%</b>${s.db400 != null ? `<small class="${dirOf(s.db400)}">${pp(s.db400)}</small>` : ""}</div>
      <div><span>散戶（50 張以下）</span><b>${fmt(s.retail, 1)}%</b>${s.dretail != null ? `<small class="${dirOf(s.dretail)}">${pp(s.dretail)}</small>` : ""}</div>
      <div><span>股東人數</span><b>${fmt(s.holders, 0)}</b>${s.dholders != null ? `<small class="${dirOf(s.dholders)}">${pp(s.dholders, 0)}</small>` : ""}</div>
    </div>
    <div class="dh-dist" role="img" aria-label="股權分布：各持股級距占集保庫存比例">
      ${h.levels.map((lab, i) => `<div class="dh-row${i === 14 ? " big" : i >= 11 ? " mid" : ""}" title="${lab}：${fmt(s.ppl[i], 0)} 人，${fmt(s.dist[i], 2)}%">
        <span class="dh-lab">${lab}</span>
        <span class="dh-bar"><i style="--w:${((s.dist[i] / max) * 100).toFixed(1)}%; --k:${i}"></i></span>
        <span class="dh-pct">${fmt(s.dist[i], s.dist[i] >= 10 ? 1 : 2)}%</span>
        <span class="dh-ppl">${fmt(s.ppl[i], 0)} 人</span></div>`).join("")}
    </div>
    ${ser.length >= 2 ? `<div class="faint" style="font-size:12.5px">千張大戶比例近 ${ser.length} 週：${ser.map((v) => fmt(v, 1)).join(" → ")}%</div>` : ""}`;
}
function fillDrawerHolders(code) {
  loadHolders().then((h) => {
    const box = $("#drawerHolders");
    if (!box || box.dataset.code !== code) return;
    const s = h.byCode.get(code);
    if (!s) { box.innerHTML = `<div class="faint">沒有這檔股票的集保資料</div>`; return; }
    box.innerHTML = `<div class="dc-head"><b>大戶持股</b><span class="faint">集保 ${md(h.date)} · 每週更新</span></div>
      ${holdersHtml(s, h)}<a class="linkish dc-more" href="#/holders">看大戶潮位 →</a>`;
  }).catch(() => { const box = $("#drawerHolders"); if (box) box.innerHTML = `<div class="faint">大戶持股資料讀取失敗</div>`; });
}

// ==========================================================================
// 規則選股：組合行情、法人、資券、大戶條件（全部在瀏覽器裡計算）
// 需要 market.json＋chips.json＋holders.json，打開選股頁時才載入後兩者
// ==========================================================================
const SCR_MODULES = ["scrBuilder", "scrFunnel", "scrResults"];
const SCR_KEY = "ts-screener", SCR_SAVED = "ts-screener-saved";
const SCR_FIELDS = [
  { g: "行情", k: "close", l: "收盤價", u: "元", d: 2, get: (r) => r.m.close },
  { g: "行情", k: "pct", l: "漲跌幅", u: "%", d: 2, get: (r) => r.m.pct },
  { g: "行情", k: "value", l: "成交值", u: "億", d: 2, get: (r) => r.m.value },
  { g: "行情", k: "mkt", l: "市場", cat: () => ["上市", "上櫃"], get: (r) => r.m.mkt },
  { g: "行情", k: "kind", l: "類型", cat: () => ["股票", "ETF"], get: (r) => (r.m.etf ? "ETF" : "股票") },
  { g: "行情", k: "ind", l: "產業", cat: () => [...new Set(state.market.stocks.map((s) => s.ind))].sort((a, b) => a.localeCompare(b, "zh-Hant")), get: (r) => r.m.ind },
  { g: "行情", k: "cap", l: "股本（估）", u: "億", d: 1, get: (r) => (r.t?.sh ? r.t.sh / 1e4 : null), hint: "集保總股數 × 面額 10 元估算；面額不是 10 元的股票會有落差" },
  { g: "行情", k: "mcap", l: "市值（估）", u: "億", d: 0, get: (r) => (r.t?.sh ? (r.t.sh * 1000 * r.m.close) / 1e8 : null), hint: "集保總股數 × 收盤價估算" },
  { g: "基本", k: "pe", l: "本益比", u: "倍", d: 2, get: (r) => state.valuation?.map.get(r.m.code)?.pe ?? null, hint: "交易所公布；虧損的公司沒有本益比" },
  { g: "基本", k: "dy", l: "殖利率", u: "%", d: 2, get: (r) => state.valuation?.map.get(r.m.code)?.dy ?? null, hint: "交易所公布，以最近一年度的股利計算" },
  { g: "基本", k: "pb", l: "股價淨值比", u: "倍", d: 2, get: (r) => state.valuation?.map.get(r.m.code)?.pb ?? null, hint: "股價 ÷ 每股淨值；小於 1 代表股價低於帳面價值" },
  { g: "營收", k: "revyoy", l: "月營收年增率", u: "%", d: 1, get: (r) => state.revenue?.map.get(r.m.code)?.yoy ?? null, hint: "最新一個月營收和去年同月比" },
  { g: "營收", k: "revmom", l: "月營收月增率", u: "%", d: 1, get: (r) => state.revenue?.map.get(r.m.code)?.mom ?? null, hint: "最新一個月營收和上個月比" },
  { g: "營收", k: "revcum", l: "累計營收年增率", u: "%", d: 1, get: (r) => state.revenue?.map.get(r.m.code)?.cumyoy ?? null, hint: "今年到最新月份的累計營收和去年同期比" },
  { g: "營收", k: "revtrend", l: "營收動能（近 3 月 vs 近 12 月）", u: "%", d: 1, get: (r) => state.revenue?.map.get(r.m.code)?.trend ?? null, hint: "近 3 個月平均營收 ÷ 近 12 個月平均 − 1；正數＝最近賣得比過去一年平均好" },
  { g: "營收", k: "revhigh", l: "月營收創 12 個月新高", cat: () => ["是", "否"], get: (r) => { const x = state.revenue?.map.get(r.m.code); return x ? (x.high12 ? "是" : "否") : null; } },
  { g: "財報", k: "eps", l: "單季 EPS", u: "元", d: 2, get: (r) => finStats(r.m.code)?.eps ?? null, hint: "最新一季的每股盈餘（單季）" },
  { g: "財報", k: "epsyoy", l: "單季 EPS 年增率", u: "%", d: 1, get: (r) => finStats(r.m.code)?.epsYoy ?? null, hint: "最新一季 EPS 和去年同一季比；去年同季虧損時不計算" },
  { g: "財報", k: "ttm", l: "近四季 EPS", u: "元", d: 2, get: (r) => finStats(r.m.code)?.ttm ?? null },
  { g: "財報", k: "gm", l: "毛利率", u: "%", d: 1, get: (r) => finStats(r.m.code)?.gm ?? null, hint: "最新一季；金融業沒有毛利率" },
  { g: "財報", k: "om", l: "營業利益率", u: "%", d: 1, get: (r) => finStats(r.m.code)?.om ?? null },
  { g: "財報", k: "nm", l: "淨利率", u: "%", d: 1, get: (r) => finStats(r.m.code)?.nm ?? null, hint: "歸屬母公司淨利 ÷ 營收" },
  { g: "財報", k: "gmqoq", l: "毛利率季增", u: "百分點", d: 2, get: (r) => finStats(r.m.code)?.gmQoQ ?? null, hint: "最新一季毛利率減上一季" },
  { g: "財報", k: "three", l: "三率三升", cat: () => ["是", "否"], get: (r) => finStats(r.m.code)?.three ?? null, hint: "毛利率、營益率、淨利率都比上一季高" },
  { g: "行情", k: "dt", l: "可現股當沖", cat: () => ["是", "否"], get: (r) => (r.c?.dt == null ? null : r.c.dt ? "是" : "否") },
  { g: "行情", k: "dispose", l: "處置股", cat: () => ["處置中", "即將處置", "沒有"], get: (r) => { if (!state.alerts) return null; const d = disposalOf(r.m.code); return d ? (d.active ? "處置中" : "即將處置") : "沒有"; }, hint: "被交易所處置的股票改成約每 2 分鐘撮合一次，買賣要先收足款券" },
  { g: "行情", k: "notice", l: "今日注意股", cat: () => ["是", "否"], get: (r) => (state.alerts ? (noticeOf(r.m.code) ? "是" : "否") : null), hint: "交易所公布注意交易資訊的股票，連續被列注意就可能被處置" },
  { g: "技術", k: "rsi", l: "RSI（14 日）", u: "", d: 1, get: (r) => r.t?.rsi ?? null, hint: "70 以上常視為過熱、30 以下為超跌" },
  { g: "技術", k: "ma20gap", l: "股價距 20 日均線", u: "%", d: 2, get: (r) => (r.t?.ma20 ? (r.m.close / r.t.ma20 - 1) * 100 : null), hint: "正數＝站在 20 日均線之上" },
  { g: "技術", k: "cross20", l: "今日突破 20 日均線", cat: () => ["是", "否"], get: (r) => (r.t ? (r.t.cross ? "是" : "否") : null), hint: "昨天收在均線下、今天收在均線上" },
  { g: "技術", k: "turnover", l: "周轉率", u: "%", d: 2, get: (r) => (r.t?.sh ? (r.t.v / r.t.sh) * 100 : null), hint: "今日成交量 ÷ 集保總股數" },
  { g: "技術", k: "volratio", l: "量比", u: "倍", d: 2, get: (r) => (r.t?.v20 ? r.t.v / r.t.v20 : null), hint: "今日成交量 ÷ 前 20 日平均量" },
  { g: "技術", k: "align", l: "均線排列", cat: () => ["多頭排列", "空頭排列", "糾結"], get: (r) => (r.t?.ma60 ? (r.t.align > 0 ? "多頭排列" : r.t.align < 0 ? "空頭排列" : "糾結") : null), hint: "5 日 > 20 日 > 60 日均線＝多頭排列，反過來＝空頭排列" },
  { g: "技術", k: "pos5", l: "股價對週線（5 日）", cat: () => ["站上", "跌破"], get: (r) => (r.t?.ma5 ? (r.m.close >= r.t.ma5 ? "站上" : "跌破") : null), hint: "收盤價在均線之上＝站上" },
  { g: "技術", k: "pos20", l: "股價對月線（20 日）", cat: () => ["站上", "跌破"], get: (r) => (r.t?.ma20 ? (r.m.close >= r.t.ma20 ? "站上" : "跌破") : null), hint: "收盤價在均線之上＝站上" },
  { g: "技術", k: "pos60", l: "股價對季線（60 日）", cat: () => ["站上", "跌破"], get: (r) => (r.t?.ma60 ? (r.m.close >= r.t.ma60 ? "站上" : "跌破") : null), hint: "收盤價在均線之上＝站上" },
  { g: "技術", k: "hl20", l: "20 日新高／新低", cat: () => ["創新高", "創新低"], get: (r) => (r.t ? (r.t.hl20 > 0 ? "創新高" : r.t.hl20 < 0 ? "創新低" : "都不是") : null), hint: "收盤價是近 20 個交易日最高（或最低）" },
  { g: "技術", k: "kdk", l: "KD 的 K 值", u: "", d: 1, get: (r) => r.t?.k ?? null, hint: "KD(9,3,3)；80 以上偏熱、20 以下偏冷" },
  { g: "技術", k: "kdx", l: "KD 今日交叉", cat: () => ["黃金交叉", "死亡交叉"], get: (r) => (r.t ? (r.t.kdx > 0 ? "黃金交叉" : r.t.kdx < 0 ? "死亡交叉" : "沒有交叉") : null), hint: "K 由下往上穿過 D＝黃金交叉" },
  { g: "技術", k: "macdx", l: "MACD 今日交叉", cat: () => ["黃金交叉", "死亡交叉"], get: (r) => (r.t ? (r.t.macdx > 0 ? "黃金交叉" : r.t.macdx < 0 ? "死亡交叉" : "沒有交叉") : null), hint: "MACD(12,26,9)，DIF 由下往上穿過訊號線＝黃金交叉" },
  { g: "法人", k: "conc1", l: "法人集中度（今日）", u: "%", d: 1, get: (r) => (r.c && r.t?.v ? ((r.c.f1 + r.c.t1 + r.c.d1) / r.t.v) * 100 : null), hint: "三大法人買賣超 ÷ 成交量（本站定義，不同於券商分點的籌碼集中度）" },
  { g: "法人", k: "conc5", l: "法人集中度（5 日）", u: "%", d: 1, get: (r) => (r.c && r.t?.v5 ? ((r.c.f5 + r.c.t5) / r.t.v5) * 100 : null), hint: "外資＋投信 5 日買賣超 ÷ 5 日成交量" },
  { g: "法人", k: "fs", l: "外資連續買賣超", u: "天", d: 0, hint: "正數＝連買天數、負數＝連賣天數" },
  { g: "法人", k: "ts", l: "投信連續買賣超", u: "天", d: 0, hint: "正數＝連買天數、負數＝連賣天數" },
  { g: "法人", k: "ds", l: "自營商連續買賣超", u: "天", d: 0, hint: "正數＝連買天數、負數＝連賣天數" },
  { g: "法人", k: "f1", l: "外資今日買賣超", u: "張", d: 0 },
  { g: "法人", k: "t1", l: "投信今日買賣超", u: "張", d: 0 },
  { g: "法人", k: "fa5", l: "外資 5 日累計", u: "億", d: 2 },
  { g: "法人", k: "ta5", l: "投信 5 日累計", u: "億", d: 2 },
  { g: "法人", k: "fa20", l: "外資 20 日累計", u: "億", d: 2 },
  { g: "法人", k: "ta20", l: "投信 20 日累計", u: "億", d: 2 },
  { g: "資券", k: "mc", l: "融資增減", u: "張", d: 0 },
  { g: "資券", k: "mcp", l: "融資增減比", u: "%", d: 2, get: (r) => (r.c && r.c.mb != null && r.c.mb - r.c.mc > 0 ? (r.c.mc / (r.c.mb - r.c.mc)) * 100 : null) },
  { g: "資券", k: "mu", l: "融資使用率", u: "%", d: 1 },
  { g: "資券", k: "sc", l: "融券增減", u: "張", d: 0 },
  { g: "資券", k: "ssr", l: "券資比", u: "%", d: 1 },
  { g: "資券", k: "ms", l: "融資連續增減", u: "天", d: 0, hint: "正數＝融資餘額連續增加天數、負數＝連續減少" },
  { g: "資券", k: "ss", l: "融券連續增減", u: "天", d: 0, hint: "正數＝融券餘額連續增加天數、負數＝連續減少" },
  { g: "資券", k: "sbl", l: "借券賣出餘額", u: "張", d: 0, hint: "還沒回補的借券賣出張數，常被視為法人的空方部位" },
  { g: "資券", k: "sblc", l: "借券賣出增減", u: "張", d: 0, hint: "正數＝今天借券賣出餘額增加" },
  { g: "資券", k: "sbls", l: "借券賣出連續增減", u: "天", d: 0, hint: "負數＝借券賣出連續回補（減少）的天數" },
  { g: "股利", k: "exdays", l: "距離下次除權息", u: "天", d: 0, get: (r) => exdivDays(r.m.code), hint: "今天之後最近一次除權息還有幾天（日曆天）" },
  { g: "股利", k: "cashyield", l: "本次現金殖利率", u: "%", d: 2, get: (r) => { const x = nextExdiv(r.m.code); return x && x.cash != null && r.m.close ? (x.cash / r.m.close) * 100 : null; }, hint: "下次除息的現金股利 ÷ 收盤價（單次，不是一整年）" },
  { g: "大戶", k: "big", l: "千張大戶持股比例", u: "%", d: 2 },
  { g: "大戶", k: "dbig", l: "千張大戶週變化", u: "百分點", d: 2, weekly: true },
  { g: "大戶", k: "retail", l: "散戶持股比例", u: "%", d: 1 },
  { g: "大戶", k: "dholders", l: "股東人數週變化", u: "人", d: 0, weekly: true },
  { g: "大戶", k: "bigs", l: "千張大戶連續增減", u: "週", d: 0, weekly: true, hint: "正數＝千張大戶比例連續增加的週數（集保每週累積，週數會越來越完整）" },
  { g: "大戶", k: "rets", l: "散戶比例連續增減", u: "週", d: 0, weekly: true, hint: "負數＝散戶（50 張以下）比例連續減少的週數" },
  { g: "指數", k: "caprank", l: "上市市值排名", u: "名", d: 0, get: (r) => r.capRank ?? null, hint: "本站以集保股數 × 收盤價估算，只排上市普通股；1＝市值最大" },
  { g: "指數", k: "top50", l: "上市市值前 50 大", cat: () => ["是", "否"], get: (r) => (r.m.mkt !== "上市" || r.m.etf ? "否" : r.capRank ? (r.capRank <= 50 ? "是" : "否") : null), hint: "本站估算，和臺灣50指數（0050 追蹤的指數）高度重疊但不完全相同，那邊還有流動性等規則" },
  { g: "指數", k: "ix_tpex50", l: "富櫃 50 成分股", cat: () => ["是", "否"], get: inIndex("tpex50"), hint: "櫃買中心公布的當日成分股" },
  { g: "指數", k: "ix_tpex200", l: "富櫃 200 成分股", cat: () => ["是", "否"], get: inIndex("tpex200"), hint: "櫃買中心公布的當日成分股" },
  { g: "指數", k: "ix_tphd", l: "櫃買高殖利率成分股", cat: () => ["是", "否"], get: inIndex("tphd"), hint: "櫃買中心公布的當日成分股" },
  { g: "指數", k: "ix_tpcgi", l: "櫃買公司治理成分股", cat: () => ["是", "否"], get: inIndex("tpcgi"), hint: "櫃買中心公布的當日成分股" },
];
SCR_FIELDS.forEach((f) => {
  if (!f.get) f.get = f.g === "法人" || f.g === "資券" ? (r) => r.c?.[f.k] ?? null : (r) => r.h?.[f.k] ?? null;
});
const SCR_F = Object.fromEntries(SCR_FIELDS.map((f) => [f.k, f]));
const SCR_OPS = { ">=": "≥", "<=": "≤", ">": "＞", "<": "＜", is: "是", not: "不是" };
const SCR_PRESETS = [
  { name: "法人連買、散戶退場", desc: "外資連買 3 天以上，融資同時減少", conds: [{ k: "fs", op: ">=", v: 3 }, { k: "mc", op: "<", v: 0 }] },
  { name: "土洋同步買", desc: "外資、投信近 5 日都買超，成交值 1 億以上", conds: [{ k: "fa5", op: ">", v: 0 }, { k: "ta5", op: ">", v: 0 }, { k: "value", op: ">=", v: 1 }] },
  { name: "投信認養", desc: "投信連買 3 天以上，近 20 日累計買超", conds: [{ k: "ts", op: ">=", v: 3 }, { k: "ta20", op: ">", v: 0 }] },
  { name: "軋空候選", desc: "券資比 20% 以上，今天上漲", conds: [{ k: "ssr", op: ">=", v: 20 }, { k: "pct", op: ">", v: 0 }] },
  { name: "大戶吸籌", desc: "千張大戶比例上升、股東人數減少（需兩週集保資料）", conds: [{ k: "dbig", op: ">", v: 0 }, { k: "dholders", op: "<", v: 0 }] },
  { name: "轉折突破", desc: "今日突破 20 日均線、RSI 60 以上、法人 5 日集中度為正", conds: [{ k: "cross20", op: "is", v: "是" }, { k: "rsi", op: ">=", v: 60 }, { k: "conc5", op: ">", v: 0 }] },
  { name: "熱門籌碼", desc: "周轉率 10% 以上、RSI 70 以上", conds: [{ k: "turnover", op: ">=", v: 10 }, { k: "rsi", op: ">=", v: 70 }] },
  { name: "三線漲潮", desc: "均線多頭排列、站上季線、外資連買 3 天以上", conds: [{ k: "align", op: "is", v: "多頭排列" }, { k: "pos60", op: "is", v: "站上" }, { k: "fs", op: ">=", v: 3 }] },
  { name: "浪頭新高", desc: "收盤創 20 日新高、量比 1.5 倍以上", conds: [{ k: "hl20", op: "is", v: "創新高" }, { k: "volratio", op: ">=", v: 1.5 }] },
  { name: "暗流回補", desc: "借券賣出連續回補 3 天以上、投信近 5 日買超", conds: [{ k: "sbls", op: "<=", v: -3 }, { k: "ta5", op: ">", v: 0 }] },
  { name: "退潮警報", desc: "散戶融資連增 3 天以上，股價卻跌破月線、K 值低於 50", conds: [{ k: "ms", op: ">=", v: 3 }, { k: "pos20", op: "is", v: "跌破" }, { k: "kdk", op: "<", v: 50 }] },
  { name: "大船入港", desc: "上市市值前 50 大、外資連買 3 天以上", conds: [{ k: "top50", op: "is", v: "是" }, { k: "fs", op: ">=", v: 3 }] },
  { name: "營收漲潮", desc: "月營收年增 20% 以上、近 3 月營收高於近 12 月平均、創 12 個月新高", conds: [{ k: "revyoy", op: ">=", v: 20 }, { k: "revtrend", op: ">", v: 0 }, { k: "revhigh", op: "is", v: "是" }] },
  { name: "三率三升", desc: "三率都比上一季高、單季 EPS 年增", conds: [{ k: "three", op: "is", v: "是" }, { k: "epsyoy", op: ">", v: 0 }] },
  { name: "營收成長＋法人佈局", desc: "營收動能向上、投信近 20 日買超、外資近 5 日買超", conds: [{ k: "revtrend", op: ">", v: 0 }, { k: "ta20", op: ">", v: 0 }, { k: "fa5", op: ">", v: 0 }] },
  { name: "強勢放量", desc: "漲 3% 以上、成交值 5 億以上、外資今日買超", conds: [{ k: "pct", op: ">=", v: 3 }, { k: "value", op: ">=", v: 5 }, { k: "f1", op: ">", v: 0 }] },
];
const scr = (() => {
  try { const x = JSON.parse(localStorage.getItem(SCR_KEY)); if (x && Array.isArray(x.conds)) return x; } catch { /* 用預設 */ }
  return { conds: SCR_PRESETS[0].conds.map((c) => ({ ...c })), sort: null };
})();
let scrRows = null, scrWaiting = false, scrRendered = false, techPromise = null, indexesPromise = null, valuationPromise = null;
// 本益比、殖利率、淨值比（pipeline/fetch_valuation.py）；讀不到時相關欄位顯示「—」
function loadValuation() {
  if (!valuationPromise) valuationPromise = fetch("data/valuation.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.valuation = j ? { date: j.date, map: new Map(Object.entries(j.stocks).map(([k, v]) => [k, { pe: v[0], dy: v[1], pb: v[2] }])) } : null;
    return state.valuation;
  });
  return valuationPromise;
}
// 櫃買指數成分股（pipeline/fetch_indexes.py）；讀不到時這些條件一律不成立
function loadIndexes() {
  if (!indexesPromise) indexesPromise = fetch("data/indexes.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.indexes = j ? { date: j.date, sets: Object.fromEntries(Object.entries(j.sets).map(([k, v]) => [k, new Set(v.codes)])) } : null;
    return state.indexes;
  });
  return indexesPromise;
}
function inIndex(key) { // 用 function 宣告（會提升），因為選股欄位表在這之前就會用到
  return (r) => (state.indexes?.sets[key] ? (state.indexes.sets[key].has(r.m.code) ? "是" : "否") : null);
}
// 技術面摘要（RSI、均線、量、集保股數），發佈時由 pipeline/build_stocks.py 產生；讀不到時技術條件一律不成立
function loadTech() {
  if (!techPromise) techPromise = fetch("data/tech.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    const map = new Map();
    if (j) for (const [code, row] of Object.entries(j.stocks)) map.set(code, Object.fromEntries(j.fields.map((f, i) => [f, row[i]])));
    state.tech = { date: j?.date || null, map };
    return state.tech;
  });
  return techPromise;
}
const saveScr = () => localStorage.setItem(SCR_KEY, JSON.stringify(scr));
const loadSaved = () => { try { return JSON.parse(localStorage.getItem(SCR_SAVED)) || []; } catch { return []; } };

const scrVisible = () => layout.order.some((id) => SCR_MODULES.includes(id) && !layout.hidden.includes(id));
function ensureScreener(force = false) {
  if (!force && !scrVisible()) return;
  if (scrRendered) return;
  if (!state.market) { scrWaiting = true; return; }
  Promise.all([loadChips(), loadHolders(), loadTech(), loadExdiv(), loadIndexes(), loadValuation(), loadAlerts(), loadRevenue(), loadFin()]).then(([c, h, t]) => {
    if (scrRendered) return;
    scrRows = state.market.stocks.map((m) => ({ m, c: c.byCode.get(m.code), h: h.byCode.get(m.code), t: t.map.get(m.code) }));
    // 上市普通股的市值排名（集保股數 × 收盤價，本站估算）
    scrRows.filter((r) => r.m.mkt === "上市" && !r.m.etf && r.t?.sh).sort((a, b) => b.t.sh * b.m.close - a.t.sh * a.m.close).forEach((r, i) => { r.capRank = i + 1; });
    scrRendered = true;
    renderScrBuilder(); runScreener();
  }).catch((e) => {
    console.error(e);
    SCR_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = `<div class="chips-err">選股資料讀取失敗（${esc(e.message)}），請稍後重新整理。</div>`; });
  });
}

// 條件是否成立（資料缺漏一律不成立）
function scrTest(r, c) {
  const f = SCR_F[c.k], x = f.get(r);
  if (x == null) return false;
  if (f.cat) return c.op === "not" ? x !== c.v : x === c.v;
  const v = +c.v;
  if (c.v === "" || Number.isNaN(v)) return true; // 還沒填數值的條件先不篩
  return c.op === ">=" ? x >= v : c.op === "<=" ? x <= v : c.op === ">" ? x > v : x < v;
}
const condText = (c) => {
  const f = SCR_F[c.k];
  return f.cat ? `${f.l}${SCR_OPS[c.op]}「${c.v}」` : `${f.l} ${SCR_OPS[c.op]} ${c.v === "" ? "?" : fmt(+c.v, Number.isInteger(+c.v) ? 0 : 2)}${f.u === "%" ? "%" : ` ${f.u}`}`;
};

// ---------- 條件建立 ----------
function fieldOptions(sel) {
  const groups = [...new Set(SCR_FIELDS.map((f) => f.g))];
  return groups.map((g) => `<optgroup label="${g}">${SCR_FIELDS.filter((f) => f.g === g).map((f) => `<option value="${f.k}" ${f.k === sel ? "selected" : ""}>${f.l}</option>`).join("")}</optgroup>`).join("");
}
function condRow(c, i) {
  const f = SCR_F[c.k];
  const ops = f.cat ? ["is", "not"] : [">=", "<=", ">", "<"];
  const val = f.cat
    ? `<select data-f="v" aria-label="值">${f.cat().map((o) => `<option ${o === c.v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`
    : `<input data-f="v" type="number" step="any" inputmode="decimal" value="${esc(String(c.v))}" aria-label="數值">`;
  return `<div class="scr-row" data-i="${i}">
    <span class="scr-n">${i + 1}</span>
    <select data-f="k" aria-label="欄位">${fieldOptions(c.k)}</select>
    <select data-f="op" aria-label="比較">${ops.map((o) => `<option value="${o}" ${o === c.op ? "selected" : ""}>${SCR_OPS[o]}</option>`).join("")}</select>
    ${val}<span class="scr-unit">${f.cat ? "" : esc(f.u)}</span>
    <span class="scr-pass" data-pass="${i}"></span>
    <button class="icon-btn sm" data-del="${i}" title="刪除這個條件" aria-label="刪除條件 ${i + 1}">✕</button>
    ${f.hint ? `<span class="scr-hint">${esc(f.hint)}</span>` : ""}
    ${f.weekly && !state.holders?.hasPrev ? `<span class="scr-hint warn">集保目前只有一週資料，週變化下週起才有數字</span>` : ""}
  </div>`;
}
function renderScrBuilder() {
  const saved = loadSaved();
  $("#scrBuilderBody").innerHTML = `
    <div class="scr-presets"><span class="eyebrow">快速範本</span>
      ${SCR_PRESETS.map((p, i) => `<button class="chip-btn" data-preset="${i}" title="${esc(p.desc)}">${esc(p.name)}</button>`).join("")}</div>
    <div class="scr-conds">${scr.conds.map(condRow).join("") || `<div class="faint scr-empty">還沒有條件，選一個範本或按「新增條件」開始</div>`}</div>
    <div class="scr-actions">
      <button class="btn ghost sm" data-add>＋ 新增條件</button>
      <button class="btn ghost sm" data-clear ${scr.conds.length ? "" : "disabled"}>清除全部</button>
      <label class="scr-etf"><input type="checkbox" data-etf ${scr.etf ? "checked" : ""}> 包含 ETF</label>
      <span class="scr-spacer"></span>
      <input class="scr-name" id="scrName" maxlength="20" placeholder="為這組條件命名" aria-label="策略名稱">
      <button class="btn primary sm" data-save ${scr.conds.length ? "" : "disabled"}>儲存策略</button>
    </div>
    ${saved.length ? `<div class="scr-saved"><span class="eyebrow">我的策略</span>${saved.map((x, i) => `<span class="scr-chip"><button data-load="${i}" title="${esc(x.conds.map(condText).join("、"))}">${esc(x.name)}</button><button data-unsave="${i}" aria-label="刪除策略 ${esc(x.name)}" title="刪除">✕</button></span>`).join("")}</div>` : ""}`;
}
let scrTimer = 0;
$("#scrBuilderBody").addEventListener("input", (e) => {
  const row = e.target.closest(".scr-row");
  if (!row || e.target.dataset.f !== "v" || e.target.tagName !== "INPUT") return;
  scr.conds[+row.dataset.i].v = e.target.value;
  clearTimeout(scrTimer);
  scrTimer = setTimeout(() => { saveScr(); runScreener(); }, 220); // 打字時不重畫條件列，避免游標跳走
});
$("#scrBuilderBody").addEventListener("change", (e) => {
  if (e.target.matches("[data-etf]")) { scr.etf = e.target.checked; saveScr(); runScreener(); return; }
  const row = e.target.closest(".scr-row");
  if (!row) return;
  const c = scr.conds[+row.dataset.i], f = e.target.dataset.f;
  if (f === "k") {
    const nf = SCR_F[e.target.value];
    c.k = nf.k; c.op = nf.cat ? "is" : ">="; c.v = nf.cat ? nf.cat()[0] : 0;
    renderScrBuilder();
  } else if (f === "op") c.op = e.target.value;
  else if (f === "v") c.v = e.target.value;
  saveScr(); runScreener();
});
$("#scrBuilderBody").addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.preset != null) {
    const p = SCR_PRESETS[+t.dataset.preset];
    scr.conds = p.conds.map((c) => ({ ...c })); scr.sort = null;
    toast(`已套用範本：<b>${esc(p.name)}</b>`);
  } else if (t.dataset.add != null) scr.conds.push({ k: "fs", op: ">=", v: 3 });
  else if (t.dataset.del != null) scr.conds.splice(+t.dataset.del, 1);
  else if (t.dataset.clear != null) { scr.conds = []; scr.sort = null; }
  else if (t.dataset.save != null) {
    const name = $("#scrName").value.trim() || `我的策略 ${loadSaved().length + 1}`;
    const saved = loadSaved().filter((x) => x.name !== name);
    saved.push({ name, conds: scr.conds.map((c) => ({ ...c })) });
    localStorage.setItem(SCR_SAVED, JSON.stringify(saved));
    toast(`已儲存策略：<b>${esc(name)}</b>`);
  } else if (t.dataset.load != null) {
    const x = loadSaved()[+t.dataset.load];
    scr.conds = x.conds.map((c) => ({ ...c })); scr.sort = null;
    toast(`已載入策略：<b>${esc(x.name)}</b>`);
  } else if (t.dataset.unsave != null) {
    const saved = loadSaved(), [gone] = saved.splice(+t.dataset.unsave, 1);
    localStorage.setItem(SCR_SAVED, JSON.stringify(saved));
    toast(`已刪除策略：<b>${esc(gone.name)}</b>`, { label: "復原", run: () => { localStorage.setItem(SCR_SAVED, JSON.stringify([...loadSaved(), gone])); renderScrBuilder(); } });
  } else return;
  saveScr(); renderScrBuilder(); runScreener();
});

// ---------- 執行：逐步篩選 ----------
function runScreener() {
  if (!scrRows) return;
  // 預設只看普通股；勾「包含 ETF」或條件裡有「類型」時才把 ETF 算進來
  const withEtf = scr.etf || scr.conds.some((c) => c.k === "kind");
  let list = withEtf ? scrRows : scrRows.filter((r) => !r.m.etf);
  const steps = [{ label: withEtf ? "全部普通股＋ETF" : "全部普通股", n: list.length }];
  scr.conds.forEach((c, i) => {
    list = list.filter((r) => scrTest(r, c));
    steps.push({ label: condText(c), n: list.length });
    const el = $(`[data-pass="${i}"]`);
    if (el) el.textContent = `剩 ${fmt(list.length, 0)} 檔`;
  });
  renderScrFunnel(steps);
  renderScrResults(list);
  $("#scrSub").textContent = `資料：行情 ${md(state.market.date)} · 籌碼 ${md(state.chips.date)} · 集保 ${md(state.holders.date)}${state.tech?.date ? ` · 技術 ${md(state.tech.date)}` : " · 技術面資料尚未產生"} · 條件都在你的瀏覽器裡計算`;
}

// 潮汐篩網：每一道條件後還剩多少檔，水位一層一層往下降
function renderScrFunnel(steps) {
  const max = steps[0].n || 1;
  const box = $("#scrFunnelBody");
  const old = $$(".fn-bar i", box).map((i) => i.style.getPropertyValue("--w"));
  box.innerHTML = `<div class="funnel">${steps.map((s, i) => {
    const w = s.n ? Math.max((Math.sqrt(s.n / max)) * 100, 3) : 0; // 開根號：檔數少時也看得出差異
    return `<div class="fn-step${i === steps.length - 1 ? " last" : ""}" style="--k:${i}">
      <div class="fn-label"><span>${i ? `${i}. ` : ""}${esc(s.label)}</span><b>${fmt(s.n, 0)}</b></div>
      <div class="fn-bar"><i style="--w:${old[i] || "0%"}" data-w="${w.toFixed(1)}%"></i></div>
    </div>`;
  }).join("")}</div>
  <div class="fn-result"><span>符合全部條件</span><b>${fmt(steps[steps.length - 1].n, 0)}</b><span>檔</span></div>`;
  void box.offsetHeight;
  requestAnimationFrame(() => $$(".fn-bar i", box).forEach((i) => i.style.setProperty("--w", i.dataset.w)));
}

// 結果表：基本欄位＋條件用到的欄位
let scrLast = null;
// 匯出 CSV：全部符合的股票（不只畫面上的前 300 檔），加 BOM 讓 Excel 正確顯示中文
function exportScreener() {
  if (!scrLast) return;
  const { sorted, cols } = scrLast;
  const head = ["代號", "名稱", "類型", "市場", "產業", ...cols.map((c) => c.l)];
  const cell = (v) => { const t = v == null ? "" : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const num = (v) => (typeof v === "number" ? Math.round(v * 100) / 100 : v);
  const rows = sorted.map((r) => [r.m.code, r.m.name, r.m.etf ? "ETF" : "股票", r.m.mkt, r.m.ind, ...cols.map((c) => num(c.v(r)))]);
  const csv = "\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `TideBot_選股_${state.market.date}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`已匯出 ${fmt(sorted.length, 0)} 檔`);
}
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest("#scrResultsBody [data-export]")) exportScreener(); });

function renderScrResults(list) {
  const extra = [...new Set(scr.conds.map((c) => c.k))].filter((k) => !["close", "pct", "mkt", "ind", "kind"].includes(k));
  const cols = [
    { k: "close", l: "收盤", v: (r) => r.m.close, f: (r) => fmt(r.m.close) },
    { k: "pct", l: "漲跌幅", v: (r) => r.m.pct, f: (r) => `<span class="chg-pill ${dirOf(r.m.pct)}">${arrow(r.m.pct)} ${signed(r.m.pct)}%</span>` },
    ...extra.map((k) => {
      const fd = SCR_F[k];
      return { k, l: `${fd.l}${fd.u ? `（${fd.u}）` : ""}`, v: (r) => fd.get(r), f: (r) => { const x = fd.get(r); if (fd.cat) return x == null ? "—" : esc(x); return x == null ? "—" : `<span class="${fd.d === 0 && /買賣超|增減|連續|變化/.test(fd.l) ? dirOf(x) : ""}">${/買賣超|增減|累計|變化|連續/.test(fd.l) ? signed(x, fd.d) : fmt(x, fd.d)}</span>`; } };
    }),
  ];
  const srt = scr.sort && cols.some((c) => c.k === scr.sort.k) ? scr.sort : { k: extra[0] || "pct", dir: -1 };
  const sorted = [...list].sort((a, b) => {
    const x = cols.find((c) => c.k === srt.k).v(a), y = cols.find((c) => c.k === srt.k).v(b);
    return ((x ?? -Infinity) - (y ?? -Infinity)) * srt.dir;
  });
  const shown = sorted.slice(0, 300);
  scrLast = { sorted, cols };
  $("#scrResTitle").innerHTML = `<span class="dot" aria-hidden="true"></span>選股結果 <span class="scr-count">${fmt(list.length, 0)} 檔</span>`;
  if (!scr.conds.length) { $("#scrResultsBody").innerHTML = `<div class="faint scr-empty">加上條件後，符合的股票會列在這裡</div>`; return; }
  if (!list.length) { $("#scrResultsBody").innerHTML = `<div class="faint scr-empty">沒有股票符合全部條件，試著放寬其中一個條件</div>`; return; }
  $("#scrResultsBody").innerHTML = `<div class="scr-res-bar"><span class="faint">${fmt(list.length, 0)} 檔符合</span><button class="btn ghost sm" data-export title="下載成 CSV，可以用 Excel 開啟">⤓ 匯出 CSV</button></div>
  <div class="table-wrap"><table class="data chips-table scr-table">
    <thead><tr><th class="left" style="width:34px"></th><th class="left">股票</th>${cols.map((c) => `<th data-sort="${c.k}" aria-sort="${srt.k === c.k ? (srt.dir > 0 ? "ascending" : "descending") : "none"}" tabindex="0">${esc(c.l)}<span class="arrow">${srt.k === c.k ? (srt.dir > 0 ? "↑" : "↓") : ""}</span></th>`).join("")}</tr></thead>
    <tbody>${shown.map((r) => `<tr data-code="${esc(r.m.code)}"><td class="left">${starBtn(r.m.code, r.m.name)}</td>${stockCell(r.m)}${cols.map((c) => `<td>${c.f(r)}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>${list.length > shown.length ? `<div class="faint chips-foot">只顯示排序前 ${shown.length} 檔，共 ${fmt(list.length, 0)} 檔符合</div>` : ""}`;
  $$("#scrResultsBody th[data-sort]").forEach((th) => {
    const go = () => { const k = th.dataset.sort; scr.sort = { k, dir: srt.k === k ? -srt.dir : -1 }; saveScr(); renderScrResults(list); };
    th.addEventListener("click", go);
    th.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  });
}

// ==========================================================================
// 個股完整頁（#/stock/代號）
// 行情與 K 線：data/stocks/代號.json（發佈時由每日行情產生）；籌碼、大戶、選股沿用各自的資料
// 這頁的模組跟著「目前看的股票」，所以不能加入我的空間
// ==========================================================================
const STOCK_MODULES = ["stkKline", "stkInfo", "stkFund", "stkChips", "stkMargin", "stkHolders", "stkScreens", "stkAnn", "stkPosts"];
const STK = { code: null, data: null, win: null, hover: null, drag: null, token: 0, sub: "vol", vp: false };
const stockCode = () => (location.hash.match(/^#\/stock\/([0-9A-Za-z]+)/) || [])[1] || null;
let stkWaiting = false;

function ensureStockPage() {
  const code = stockCode();
  if (!code) return;
  if (!state.market) { stkWaiting = true; return; }
  const m = state.market.stocks.find((s) => s.code === code);
  if (!m) {
    $("#stkHead").innerHTML = `<div class="card hd-wait"><b>找不到股票「${esc(code)}」</b><span class="faint">本站目前收錄上市、上櫃普通股，請用上方搜尋重新查詢。</span></div>`;
    STOCK_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = ""; });
    return;
  }
  document.title = `${m.name} ${m.code} · TideBot 潮汐機器人`;
  $(".page-title").textContent = `${m.name}`;
  renderStkHead(m);
  if (STK.code !== code) {
    STK.code = code; STK.data = null; STK.win = null; STK.drawn = false;
    STOCK_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = `<div class="skeleton" style="height:220px"></div>`; });
  }
  const token = ++STK.token;
  fetch(`data/stocks/${code}.json`, { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d) => {
      if (token !== STK.token) return; // 已經換成別檔
      STK.data = d;
      renderStkKline(); renderStkInfo(m);
      Promise.all([loadEvents(), loadExdiv(), loadAlerts()]).then(() => { if (token === STK.token) renderStkAnn(m); });
    });
  loadPosts().then(() => { if (token === STK.token) renderStkPosts(m); });
  loadValuation().then(() => { if (token === STK.token && STK.data !== null) renderStkInfo(m); });
  Promise.all([loadRevenue(), loadFin()]).then(() => { if (token === STK.token) renderStkFund(m); });
  loadChips().then(() => { if (token === STK.token) { renderStkChips(m); renderStkMargin(m); } }).catch(() => { $("#stkChipsBody").innerHTML = `<div class="faint">籌碼資料讀取失敗</div>`; });
  loadHolders().then((h) => {
    if (token !== STK.token) return;
    const s = h.byCode.get(code);
    $("#stkHoldersBodySub").textContent = `集保戶股權分散表 · 資料日 ${md(h.date)} · 每週更新`;
    $("#stkHoldersBody").innerHTML = s ? holdersHtml(s, h) : `<div class="faint">沒有這檔股票的集保資料</div>`;
  }).catch(() => { $("#stkHoldersBody").innerHTML = `<div class="faint">大戶持股資料讀取失敗</div>`; });
  Promise.all([loadChips(), loadHolders()]).then(([c, h]) => { if (token === STK.token) renderStkScreens({ m, c: c.byCode.get(code), h: h.byCode.get(code) }); }).catch(() => {});
}

function renderStkHead(m) {
  const held = portfolio.some((h) => h.code === m.code && h.lots.length);
  $("#stkHead").innerHTML = `
    <div class="stk-id">
      <div class="eyebrow">${esc(m.code)} · ${esc(m.mkt)} · ${esc(m.ind)}</div>
      <h1 class="page-h1" id="stkTitle">${esc(m.name)}</h1>
      <button class="linkish stk-back" data-stk-back>← 返回上一頁</button>
    </div>
    <div class="stk-price">
      <b class="${dirOf(m.pct)}">${fmt(m.close)}</b>
      <span class="chg-pill ${dirOf(m.pct)}">${arrow(m.pct)} ${signed(m.chg)}（${signed(m.pct)}%）</span>
      ${exdivBadge(m.code)}${alertBadges(m.code)}
      <small class="faint">${m.limit === 1 ? '<span class="limit-tag up">漲停</span> ' : m.limit === -1 ? '<span class="limit-tag down">跌停</span> ' : ""}${state.market.date.replaceAll("-", "/")} 收盤 · 成交值 ${fmt(m.value, 2)} 億</small>
    </div>
    <div class="stk-actions">
      ${starBtn(m.code, m.name).replace('class="star', 'class="star big')}
      <button class="btn ghost stk-track ${isTracked(m.code) ? "on" : ""}" data-stk-track aria-pressed="${isTracked(m.code)}" title="${isTracked(m.code) ? "已在追蹤卡（點一下移出）" : "加入我的空間的追蹤卡"}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>${isTracked(m.code) ? '<path d="m14 17.5 2.2 2.2 4.3-4.6"/>' : '<path d="M17.5 14v7M14 17.5h7"/>'}</svg>
        ${isTracked(m.code) ? "已追蹤" : "追蹤"}</button>
      <button class="btn ${held ? "ghost" : "primary"}" data-stk-pf>${held ? "管理我的持股" : "＋ 加入持股"}</button>
    </div>`;
}
$("#stkHead").addEventListener("click", (e) => {
  if (e.target.closest("[data-stk-back]")) { history.length > 1 ? history.back() : goPage("overview"); return; }
  if (e.target.closest("[data-stk-track]")) { toggleTrack(STK.code); return; }
  if (e.target.closest("[data-stk-pf]")) {
    const code = STK.code;
    portfolio.some((h) => h.code === code && h.lots.length) ? openHolding(code) : openLotForm({ code });
  }
});

// ---------- 個股 K 線（自繪 SVG：K 棒＋均線＋成交量，滾輪縮放、拖曳平移） ----------
function stkSetRange(v) {
  const n = STK.data?.t.length || 0;
  STK.win = [Math.max(0, v === "all" ? 0 : n - +v), n];
}
// 個股 K 線的指標：以整段資料計算（KD、MACD 需要前面的資料暖身），畫圖時只取視窗內那段
function stkIndicators(d) {
  if (d._ind) return d._ind;
  const n = d.c.length;
  const K = [], D = [];
  let k = 50, dd = 50;
  for (let i = 0; i < n; i++) { // KD(9,3,3)
    let hi = -Infinity, lo = Infinity;
    for (let j = Math.max(0, i - 8); j <= i; j++) { hi = Math.max(hi, d.h[j]); lo = Math.min(lo, d.l[j]); }
    const rsv = hi === lo ? 50 : ((d.c[i] - lo) / (hi - lo)) * 100;
    k = (k * 2) / 3 + rsv / 3; dd = (dd * 2) / 3 + k / 3;
    K.push(k); D.push(dd);
  }
  const DIF = [], DEA = [], OSC = []; // MACD(12,26,9)
  let ef = d.c[0], es = d.c[0], dea = null;
  for (const x of d.c) {
    ef += ((x - ef) * 2) / 13; es += ((x - es) * 2) / 27;
    const dif = ef - es;
    dea = dea == null ? dif : dea + ((dif - dea) * 2) / 10;
    DIF.push(dif); DEA.push(dea); OSC.push(dif - dea);
  }
  const RSI = Array(n).fill(null); // RSI(14)，威爾德平滑
  let ag = 0, al = 0;
  for (let i = 1; i < n; i++) {
    const g = Math.max(d.c[i] - d.c[i - 1], 0), l = Math.max(d.c[i - 1] - d.c[i], 0);
    if (i <= 14) { ag += g / 14; al += l / 14; } else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; }
    if (i >= 14) RSI[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
  }
  const pos = new Map((d.ct || []).map((t, j) => [t, j]));
  const pick = (arr) => d.t.map((t) => (arr && pos.has(t) ? arr[pos.get(t)] ?? null : null));
  d._ind = { K, D, DIF, DEA, OSC, RSI, FI: pick(d.fi), IT: pick(d.it), MB: pick(d.mb) };
  return d._ind;
}
const STK_SUBS = { vol: "成交量", kd: "KD", macd: "MACD", rsi: "RSI", inst: "法人", margin: "融資" };

function renderStkKline() {
  const box = $("#stkKlineBody"), d = STK.data;
  if (!d || d.t.length < 2) {
    box.innerHTML = `<div class="hd-wait"><b>這檔股票的 K 線資料還在累積中</b><span class="faint">個股日 K 從本站開始收集的日子起算，資料會每天增加。</span></div>`;
    return;
  }
  const n = d.t.length, sub = STK.sub || "vol";
  if (!STK.win) stkSetRange($("#stkRange button[aria-pressed='true']")?.dataset.v || "126");
  const [a, b] = STK.win;
  const ind = stkIndicators(d);
  const ma = (k) => d.c.map((_, i) => (i + 1 >= k ? d.c.slice(i + 1 - k, i + 1).reduce((x, y) => x + y, 0) / k : null));
  const MA = { 5: ma(5), 20: ma(20), 60: ma(60) };
  const W = Math.max(box.clientWidth, 320), PH = 250, SH = sub === "vol" ? 64 : 92, GAP = 14, L = 6, R = 58, T = 26, B = 20;
  const H = T + PH + GAP + SH + B, S0 = T + PH + GAP;
  const idx = [...Array(b - a).keys()].map((i) => a + i);
  let hi = Math.max(...idx.map((i) => d.h[i])), lo = Math.min(...idx.map((i) => d.l[i]));
  idx.forEach((i) => [5, 20, 60].forEach((k) => { const v = MA[k][i]; if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }));
  const pad = (hi - lo) * 0.06 || hi * 0.01;
  hi += pad; lo -= pad;
  const step = (W - L - R) / (b - a), bw = Math.max(Math.min(step * 0.68, 14), 1);
  const X = (i) => L + step * (i - a) + step / 2, Y = (v) => T + PH * (1 - (v - lo) / (hi - lo));
  const ticks = niceTicks(lo, hi, 5);
  const grid = ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="gl"/><text x="${W - R + 6}" y="${Y(t) + 4}" class="ax">${fmt(t, t >= 100 ? 0 : 2)}</text>`).join("");
  const clsOf = (i) => {
    const up = d.c[i] > d.o[i] || (d.c[i] === d.o[i] && i > 0 && d.c[i] >= d.c[i - 1]);
    return d.c[i] === d.o[i] && i > 0 && d.c[i] === d.c[i - 1] ? "flat" : up ? "up" : "down";
  };
  const candles = idx.map((i) => {
    const cls = clsOf(i), x = X(i), y1 = Y(Math.max(d.o[i], d.c[i])), y2 = Y(Math.min(d.o[i], d.c[i]));
    return `<line class="wick ${cls}" x1="${x}" x2="${x}" y1="${Y(d.h[i])}" y2="${Y(d.l[i])}"/>
      <rect class="body ${cls}" x="${(x - bw / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(y2 - y1, 1).toFixed(1)}"/>`;
  }).join("");
  const line = (k) => { const pts = idx.filter((i) => MA[k][i] != null).map((i) => `${X(i).toFixed(1)},${Y(MA[k][i]).toFixed(1)}`); return pts.length > 1 ? `<polyline class="ma ma${k}" points="${pts.join(" ")}"/>` : ""; };

  // ---- 除權息標記（原始價未還原，除權息那天會有缺口） ----
  const tIdx = new Map(d.t.map((t, i) => [t, i]));
  const exs = (state.exdiv?.pastByCode?.get(STK.code) || []).map((x) => ({ ...x, i: tIdx.get(x.d) })).filter((x) => x.i != null && x.i >= a && x.i < b);
  const exAt = new Map(exs.map((x) => [x.i, x]));
  const exMarks = exs.map((x) => `<line class="ex-line" x1="${X(x.i)}" x2="${X(x.i)}" y1="${T}" y2="${T + PH}"/>
    <g class="ex-tag" transform="translate(${X(x.i).toFixed(1)},${T + PH - 12})"><rect x="${x.kind.length > 1 ? -14 : -9}" y="-9" width="${x.kind.length > 1 ? 28 : 18}" height="17" rx="5"/><text y="4" text-anchor="middle">${esc(x.kind)}</text></g>`).join("");

  // ---- 分價量：這段期間每個價位帶累積的成交量（每天的量平均分到當天最高～最低之間） ----
  let vp = "";
  if (STK.vp) {
    const NB = 24, bins = Array(NB).fill(0), bh = (hi - lo) / NB;
    idx.forEach((i) => {
      const s = Math.max(0, Math.floor((d.l[i] - lo) / bh)), e = Math.min(NB - 1, Math.floor((d.h[i] - lo) / bh));
      for (let k = s; k <= e; k++) bins[k] += d.v[i] / (e - s + 1);
    });
    const bmax = Math.max(...bins) || 1, poc = bins.indexOf(bmax), maxW = (W - L - R) * 0.3, last = d.c[b - 1];
    vp = bins.map((v, k) => {
      const y1 = Y(lo + (k + 1) * bh), y2 = Y(lo + k * bh), w = (v / bmax) * maxW, mid = lo + (k + 0.5) * bh;
      return `<rect class="vp ${k === poc ? "poc" : mid <= last ? "sup" : "res"}" x="${(W - R - w).toFixed(1)}" y="${(y1 + 0.5).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(y2 - y1 - 1, 1).toFixed(1)}"/>`;
    }).join("") + `<text class="vp-t" x="${W - R - 6}" y="${(Y(lo + (poc + 0.5) * bh) - 6).toFixed(1)}" text-anchor="end">最大量 ${fmt(lo + (poc + 0.5) * bh)}</text>`;
  }

  // ---- 副圖 ----
  const subLine = (arr, sy, cls) => { const pts = idx.filter((i) => arr[i] != null).map((i) => `${X(i).toFixed(1)},${sy(arr[i]).toFixed(1)}`); return pts.length > 1 ? `<polyline class="sub-l ${cls}" points="${pts.join(" ")}"/>` : ""; };
  const guide = (y, label) => `<line class="sub-g" x1="${L}" x2="${W - R}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text x="${W - R + 6}" y="${(y + 4).toFixed(1)}" class="ax">${label}</text>`;
  let subSvg = "", subNote = "";
  if (sub === "vol") {
    const vmax = Math.max(...idx.map((i) => d.v[i]), 1), VY = (v) => S0 + SH * (1 - v / vmax);
    subSvg = idx.map((i) => `<rect class="vol ${clsOf(i)}" x="${(X(i) - bw / 2).toFixed(1)}" y="${VY(d.v[i]).toFixed(1)}" width="${bw.toFixed(1)}" height="${(S0 + SH - VY(d.v[i])).toFixed(1)}"/>`).join("")
      + `<text x="${W - R + 6}" y="${S0 + 10}" class="ax">量</text>`;
  } else if (sub === "kd" || sub === "rsi") {
    const sy = (v) => S0 + SH * (1 - v / 100);
    const [g1, g2] = sub === "kd" ? [20, 80] : [30, 70];
    subSvg = guide(sy(g2), g2) + guide(sy(g1), g1) + (sub === "kd" ? subLine(ind.K, sy, "k") + subLine(ind.D, sy, "d") : subLine(ind.RSI, sy, "k"));
  } else if (sub === "macd") {
    const m = Math.max(...idx.flatMap((i) => [Math.abs(ind.DIF[i]), Math.abs(ind.DEA[i]), Math.abs(ind.OSC[i])]), 1e-9);
    const sy = (v) => S0 + SH / 2 - (v / m) * (SH / 2 - 2);
    subSvg = guide(sy(0), 0) + idx.map((i) => { const y = sy(ind.OSC[i]), z = sy(0); return `<rect class="osc ${ind.OSC[i] >= 0 ? "up" : "down"}" x="${(X(i) - bw / 2).toFixed(1)}" y="${Math.min(y, z).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(Math.abs(z - y), 0.5).toFixed(1)}"/>`; }).join("")
      + subLine(ind.DIF, sy, "k") + subLine(ind.DEA, sy, "d");
  } else if (sub === "inst") {
    const have = idx.filter((i) => ind.FI[i] != null);
    if (!have.length) subNote = "法人資料不在這段期間（本站保留近 20 多個交易日，往左拖曳到最近）";
    const m = Math.max(...have.flatMap((i) => [Math.abs(ind.FI[i]), Math.abs(ind.IT[i] || 0)]), 1);
    const sy = (v) => S0 + SH / 2 - (v / m) * (SH / 2 - 2), hw = Math.max(bw / 2, 0.8);
    subSvg = guide(sy(0), 0) + have.map((i) => {
      const z = sy(0), f = sy(ind.FI[i]), t = sy(ind.IT[i] || 0);
      return `<rect class="ib f" x="${(X(i) - hw).toFixed(1)}" y="${Math.min(f, z).toFixed(1)}" width="${hw.toFixed(1)}" height="${Math.max(Math.abs(z - f), 0.5).toFixed(1)}"/>
        <rect class="ib t" x="${X(i).toFixed(1)}" y="${Math.min(t, z).toFixed(1)}" width="${hw.toFixed(1)}" height="${Math.max(Math.abs(z - t), 0.5).toFixed(1)}"/>`;
    }).join("");
  } else if (sub === "margin") {
    const have = idx.filter((i) => ind.MB[i] != null);
    if (!have.length) subNote = "融資資料不在這段期間（本站保留近 20 多個交易日，往左拖曳到最近）";
    const vals = have.map((i) => ind.MB[i]), mx = Math.max(...vals, 1), mn = Math.min(...vals, mx);
    const span = mx - mn || mx * 0.05 || 1, sy = (v) => S0 + 4 + (SH - 8) * (1 - (v - mn) / span);
    const pts = have.map((i) => `${X(i).toFixed(1)},${sy(ind.MB[i]).toFixed(1)}`);
    subSvg = have.length ? `<polygon class="mg-area" points="${X(have[0]).toFixed(1)},${S0 + SH} ${pts.join(" ")} ${X(have.at(-1)).toFixed(1)},${S0 + SH}"/><polyline class="sub-l k" points="${pts.join(" ")}"/>`
      + `<text x="${W - R + 6}" y="${S0 + 10}" class="ax">${fmt(mx, 0)}</text><text x="${W - R + 6}" y="${S0 + SH}" class="ax">${fmt(mn, 0)}</text>` : "";
  }
  if (subNote) subSvg += `<text x="${(L + W - R) / 2}" y="${S0 + SH / 2 + 4}" text-anchor="middle" class="ax">${subNote}</text>`;

  const every = Math.ceil((b - a) / Math.max(Math.floor((W - L - R) / 80), 2));
  const xl = idx.filter((i, k) => k % every === 0).map((i) => `<text x="${X(i)}" y="${H - 4}" text-anchor="middle" class="ax">${d.t[i].slice(2).replaceAll("-", "/")}</text>`).join("");
  const hv = STK.hover != null && STK.hover >= a && STK.hover < b ? STK.hover : b - 1;
  const ex = exAt.get(hv);
  const legend = (i) => `<tspan class="lg-d">${d.t[i]}</tspan>${W < 560 ? "" : `　開 ${fmt(d.o[i])}　高 ${fmt(d.h[i])}　低 ${fmt(d.l[i])}`}　收 <tspan class="${i > 0 ? dirOf(d.c[i] - d.c[i - 1]) : ""}">${fmt(d.c[i])}${i > 0 ? `（${signed(((d.c[i] - d.c[i - 1]) / d.c[i - 1]) * 100)}%）` : ""}</tspan>　量 ${fmt(d.v[i], 0)} 張${ex ? `　<tspan class="ex-t">除${esc(ex.kind)} ${fmt(ex.val, ex.val < 1 ? 3 : 2)} 元</tspan>` : ""}`;
  const malegend = (i) => [5, 20, 60].map((k) => `<tspan class="ma-t ma${k}">MA${k} ${MA[k][i] != null ? fmt(MA[k][i]) : "—"}</tspan>`).join("　");
  const n1 = (v, dg = 1) => (v == null ? "—" : fmt(v, dg));
  const lots = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmt(Math.abs(v), 0)}`);
  const subLegend = {
    vol: "",
    kd: `<tspan class="sl-k">K ${n1(ind.K[hv])}</tspan>　<tspan class="sl-d">D ${n1(ind.D[hv])}</tspan>`,
    rsi: `<tspan class="sl-k">RSI(14) ${n1(ind.RSI[hv])}</tspan>`,
    macd: `<tspan class="sl-k">DIF ${n1(ind.DIF[hv], 2)}</tspan>　<tspan class="sl-d">MACD ${n1(ind.DEA[hv], 2)}</tspan>　柱 ${n1(ind.OSC[hv], 2)}`,
    inst: `<tspan class="sl-f">外資 ${lots(ind.FI[hv])}</tspan>　<tspan class="sl-t">投信 ${lots(ind.IT[hv])}</tspan> 張`,
    margin: `<tspan class="sl-k">融資餘額 ${ind.MB[hv] == null ? "—" : fmt(ind.MB[hv], 0)}</tspan> 張`,
  }[sub];
  box.innerHTML = `<svg class="chips-svg stk-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="個股日 K 線圖">
    ${grid}<line x1="${L}" x2="${W - R}" y1="${S0}" y2="${S0}" class="gl"/>
    ${vp}${exMarks}
    <g class="${STK.drawn ? "" : "reveal-x"}">${candles}${line(5)}${line(20)}${line(60)}${subSvg}</g>
    <line class="xhair" x1="${X(hv)}" x2="${X(hv)}" y1="${T}" y2="${S0 + SH}"/>
    <text x="${L}" y="12" class="stk-legend">${legend(hv)}</text>
    <text x="${L}" y="${T + 10}" class="stk-legend">${malegend(hv)}</text>
    ${subLegend ? `<text x="${L}" y="${S0 + 11}" class="stk-legend">${subLegend}</text>` : ""}
    ${xl}
    <rect class="stk-hit" x="${L}" y="${T}" width="${W - L - R}" height="${PH + GAP + SH}"/>
  </svg>
  <div class="faint chips-foot">${d.t[0]} 起共 ${n} 個交易日 · 原始成交價（未還原除權息，「息／權」標記為除權息日）${d.ct?.length ? ` · 法人、融資副圖從 ${md(d.ct[0])} 起` : ""} · 滾輪縮放、拖曳平移、雙擊還原</div>`;
  STK.drawn = true;
  const svg = $("svg", box), hit = $(".stk-hit", svg);
  const toIdx = (cx) => { const r = svg.getBoundingClientRect(); const x = ((cx - r.left) / r.width) * W; return Math.min(b - 1, Math.max(a, Math.floor(a + (x - L) / step))); };
  hit.addEventListener("pointermove", (e) => {
    if (STK.drag) return;
    const i = toIdx(e.clientX);
    if (i !== STK.hover) { STK.hover = i; renderStkKline(); }
  });
  hit.addEventListener("pointerleave", () => { if (!STK.drag && STK.hover != null) { STK.hover = null; renderStkKline(); } });
  hit.addEventListener("wheel", (e) => {
    e.preventDefault();
    const span = b - a, c = toIdx(e.clientX), f = (c - a) / span;
    const ns = Math.max(20, Math.min(n, Math.round(span * (e.deltaY > 0 ? 1.15 : 0.87))));
    let na = Math.round(c - f * ns); na = Math.max(0, Math.min(n - ns, na));
    STK.win = [na, na + ns]; renderStkKline();
  }, { passive: false });
  hit.addEventListener("pointerdown", (e) => {
    if (isEditing()) return;
    STK.drag = { x: e.clientX, win: [...STK.win], per: svg.getBoundingClientRect().width / (b - a) };
    try { hit.setPointerCapture(e.pointerId); } catch { /* 拖曳改由 window 的 pointermove 處理，抓不到指標也沒關係 */ }
  });
  hit.addEventListener("pointerup", () => { STK.drag = null; });
  hit.addEventListener("pointercancel", () => { STK.drag = null; });
  hit.addEventListener("dblclick", () => { stkSetRange($("#stkRange button[aria-pressed='true']")?.dataset.v || "126"); renderStkKline(); });
}
$("#stkSub").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-v]");
  if (!btn) return;
  $$("#stkSub button").forEach((x) => x.setAttribute("aria-pressed", x === btn));
  STK.sub = btn.dataset.v; renderStkKline();
});
$("#stkVP").addEventListener("click", () => {
  STK.vp = !STK.vp;
  $("#stkVP").setAttribute("aria-pressed", STK.vp);
  renderStkKline();
});
// 拖曳平移：在 window 上監聽，K 線重畫時不會中斷
addEventListener("pointermove", (e) => {
  if (!STK.drag) return;
  const n = STK.data.t.length, span = STK.drag.win[1] - STK.drag.win[0];
  const shift = Math.round((STK.drag.x - e.clientX) / STK.drag.per);
  const na = Math.max(0, Math.min(n - span, STK.drag.win[0] + shift));
  if (na !== STK.win[0]) { STK.win = [na, na + span]; renderStkKline(); }
});
addEventListener("pointerup", () => { STK.drag = null; });
$("#stkRange").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-v]");
  if (!btn) return;
  $$("#stkRange button").forEach((x) => x.setAttribute("aria-pressed", x === btn));
  stkSetRange(btn.dataset.v); renderStkKline();
});
new ResizeObserver(() => { if (STK.data && currentPage() === "stock") renderStkKline(); }).observe($("#stkKlineBody"));

// ---------- 行情重點 ----------
function valCells(m) {
  const v = state.valuation?.map.get(m.code);
  if (!v || m.etf) return "";
  const x = (val, unit, dg = 2) => (val == null ? '<span class="faint">—</span>' : `${fmt(val, dg)}${unit}`);
  return `<div class="stk-ret stk-val"><span>估值 · 交易所 ${md(state.valuation.date)} 公布</span><div>
    <i>本益比 <b>${x(v.pe, " 倍")}</b></i><i>殖利率 <b>${x(v.dy, "%")}</b></i><i>淨值比 <b>${x(v.pb, " 倍")}</b></i></div></div>`;
}
function renderStkInfo(m) {
  const d = STK.data, n = d ? d.t.length : 0;
  const ret = (k) => (n > k ? ((d.c[n - 1] - d.c[n - 1 - k]) / d.c[n - 1 - k]) * 100 : null);
  const rankPool = m.etf ? state.market.stocks.filter((x) => x.etf) : state.market.common;
  const rank = rankPool.indexOf(m) + 1;
  const ind = state.market.industries.find((x) => x.name === m.ind);
  let hiI = 0, loI = 0;
  if (n) d.h.forEach((v, i) => { if (v >= d.h[hiI]) hiI = i; if (d.l[i] <= d.l[loI]) loI = i; });
  const v20 = n >= 21 ? d.v.slice(n - 21, n - 1).reduce((x, y) => x + y, 0) / 20 : null;
  const cell = (label, val, sub = "") => `<div><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ""}</div>`;
  const rv = (k) => { const r = ret(k); return r == null ? "—" : `<span class="${dirOf(r)}">${signed(r)}%</span>`; };
  $("#stkInfoBody").innerHTML = `<div class="stk-info">
    ${n ? cell("今日開／高／低", `${fmt(d.o[n - 1])} / ${fmt(d.h[n - 1])} / ${fmt(d.l[n - 1])}`) : ""}
    ${cell("成交量", n ? `${fmt(d.v[n - 1], 0)} 張` : "—", v20 ? `20 日均量的 ${fmt(d.v[n - 1] / v20, 1)} 倍` : "")}
    ${cell(m.etf ? "ETF 成交值排名" : "成交值排名", `第 ${fmt(rank, 0)} 名`, `共 ${fmt(rankPool.length, 0)} 檔${m.etf ? " ETF" : ""}`)}
    ${valCells(m)}
    ${ind ? cell(`所屬產業 · ${esc(ind.name)}`, `<span class="${dirOf(ind.pct)}">${pctTxt(ind.pct)}</span>`, `個股${m.pct > ind.pct ? "強於" : m.pct < ind.pct ? "弱於" : "持平於"}產業`) : ""}
    <div class="stk-ret"><span>區間漲跌</span><div>
      <i>5 日 <b>${rv(5)}</b></i><i>20 日 <b>${rv(20)}</b></i><i>60 日 <b>${rv(60)}</b></i><i>${n > 1 ? `${n} 日` : "全部"} <b>${n > 1 ? rv(n - 1) : "—"}</b></i>
    </div></div>
    ${n ? cell(`近 ${n} 日最高`, fmt(d.h[hiI]), d.t[hiI]) + cell(`近 ${n} 日最低`, fmt(d.l[loI]), d.t[loI]) : ""}
  </div>`;
}

// ---------- 法人籌碼 ----------
function renderStkChips(m) {
  const c = state.chips, s = c.byCode.get(m.code);
  if (!s) { $("#stkChipsBody").innerHTML = `<div class="faint">沒有這檔股票的法人資料</div>`; return; }
  const days = c.days, last = days.length - 1;
  const rows = [...Array(Math.min(10, days.length)).keys()].map((k) => last - k);
  $("#stkChipsBody").innerHTML = `
    ${[["外資", "fs", "fbar", "fa5", "fa20"], ["投信", "ts", "tbar", "ta5", "ta20"]].map(([name, sk, bar, a5, a20]) => `<div class="dc-row stk-chip-row">
      <span class="dc-who">${name}</span>${streakBadge(s[sk])}${barcode(s[bar], name)}
      <span class="dc-sum"><small>5 日</small><b class="${dirOf(s[a5])}">${signed(s[a5], 2)}</b></span>
      <span class="dc-sum"><small>20 日</small><b class="${dirOf(s[a20])}">${signed(s[a20], 2)}</b></span></div>`).join("")}
    <div class="faint" style="font-size:12.5px; margin:4px 0 8px">自營商：今日 <b class="${dirOf(s.d1)}">${signedLots(s.d1)}</b> 張，${streakText(s.ds)} · 金額單位：億元（估算）</div>
    <div class="table-wrap"><table class="data chips-table compact">
      <thead><tr><th class="left">日期</th><th>外資（張）</th><th>投信（張）</th></tr></thead>
      <tbody>${rows.map((i) => `<tr><td class="left mono">${days[i]}</td><td class="${dirOf(s.fbar[i])}">${signedLots(s.fbar[i])}</td><td class="${dirOf(s.tbar[i])}">${signedLots(s.tbar[i])}</td></tr>`).join("")}</tbody>
    </table></div>`;
}

// ---------- 融資融券 ----------
function renderStkMargin(m) {
  const c = state.chips, s = c.byCode.get(m.code);
  $("#stkMarginBodySub").textContent = `資料日 ${md(c.margin_date || c.date)} · 單位：張`;
  if (!s || s.mb == null) { $("#stkMarginBody").innerHTML = `<div class="faint">這檔股票不能信用交易，沒有融資融券資料</div>`; return; }
  const u = s.mu ?? 0, hue = heatHue(u);
  $("#stkMarginBody").innerHTML = `<div class="stk-margin">
    <div class="dc-margin">
      <div><span>融資餘額</span><b>${lots(s.mb)} 張</b><small class="${dirOf(s.mc)}">${signedLots(s.mc)}</small></div>
      <div><span>融券餘額</span><b>${lots(s.sb)} 張</b><small class="${dirOf(s.sc)}">${signedLots(s.sc)}</small></div>
      <div><span>券資比</span><b>${s.ssr != null ? `${fmt(s.ssr, 1)}%` : "—"}</b><small class="faint">融券 ÷ 融資</small></div>
      <div><span>融資使用率</span><b>${fmt(u, 1)}%</b><small class="faint">融資 ÷ 限額</small></div>
    </div>
    <div class="thermo on stk-thermo" style="--h:${Math.min(u, 100).toFixed(1)}%; --hp:${Math.min(u, 100).toFixed(1)}; --hue:${hue.toFixed(0)}; --i:0">
      <span class="th-tube"><span class="th-fill"><i></i><i></i><i></i></span><span class="th-ticks"></span></span>
      <span class="th-bulb">${fmt(u, u >= 10 ? 0 : 1)}%</span>
      <span class="th-sub faint">散戶溫度</span>
    </div>
  </div>`;
}

// ---------- 符合的選股條件 ----------
function renderStkScreens(row) {
  const list = [...SCR_PRESETS.map((p) => ({ ...p, kind: "範本" })), ...loadSaved().map((x) => ({ name: x.name, conds: x.conds, kind: "我的策略" }))];
  const res = list.map((p) => ({ p, checks: p.conds.map((c) => ({ c, ok: scrTest(row, c), v: SCR_F[c.k].get(row) })) }))
    .map((x) => ({ ...x, pass: x.checks.every((k) => k.ok) }))
    .sort((a, b) => b.pass - a.pass || b.checks.filter((k) => k.ok).length / b.checks.length - a.checks.filter((k) => k.ok).length / a.checks.length);
  const hits = res.filter((x) => x.pass).length;
  $("#stkScreensBodySub").textContent = `今天符合 ${hits} 組 · 共檢查 ${res.length} 組（範本＋你存的策略）`;
  $("#stkScreensBody").innerHTML = `<div class="stk-screens">${res.map(({ p, checks, pass }) => `<div class="ss-item ${pass ? "pass" : ""}">
    <div class="ss-head"><b>${esc(p.name)}</b><span class="ss-kind">${p.kind}</span><span class="ss-badge">${pass ? "✓ 符合" : `${checks.filter((k) => k.ok).length} / ${checks.length}`}</span></div>
    <div class="ss-conds">${checks.map(({ c, ok, v }) => `<span class="${ok ? "ok" : "no"}">${ok ? "✓" : "✗"} ${esc(condText(c))}<small>${v == null ? "無資料" : `目前 ${fmt(v, SCR_F[c.k].d ?? 2)}`}</small></span>`).join("")}</div>
  </div>`).join("")}</div>
  <a class="linkish dc-more" href="#/screener">到規則選股調整條件 →</a>`;
}

// ==========================================================================
// 個股追蹤卡（我的空間專用）：自選幾檔股票，每檔一張小卡：近 60 日走勢、法人籌碼條碼、大戶與資券
// 清單存在 localStorage（ts-track）；之後有會員帳號時會改成跟著帳號走
// ==========================================================================
const TRACK_KEY = "ts-track", TRACK_MAX = 12;
let track = (() => { try { const x = JSON.parse(localStorage.getItem(TRACK_KEY)); return Array.isArray(x) ? x : []; } catch { return []; } })();
const saveTrack = () => localStorage.setItem(TRACK_KEY, JSON.stringify(track));
const isTracked = (code) => track.includes(code);
const histCache = new Map(); // 代號 → Promise<歷史資料 | null>
const loadHist = (code) => {
  if (!histCache.has(code)) histCache.set(code, fetch(`data/stocks/${code}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return histCache.get(code);
};
let trackWaiting = false;

function toggleTrack(code, { silent = false } = {}) {
  const s = state.market?.stocks.find((x) => x.code === code);
  if (!s) return;
  if (isTracked(code)) track = track.filter((c) => c !== code);
  else {
    if (track.length >= TRACK_MAX) { toast(`追蹤卡最多 ${TRACK_MAX} 檔，請先移除幾檔`); return; }
    track.push(code);
    if (!inSpace("track")) toggleSpace("track", { silent: true }); // 第一次追蹤時，自動把追蹤卡放進我的空間
  }
  saveTrack();
  renderTrack();
  if (currentPage() === "stock" && STK.code === code) renderStkHead(s);
  if (!silent) {
    const on = isTracked(code);
    toast(on ? `已加入追蹤卡：<b>${esc(s.name)}</b>` : `已移出追蹤卡：<b>${esc(s.name)}</b>`,
      on ? (curBoard === "space" ? undefined : { label: "前往我的空間", run: () => { location.hash = "#/space"; } })
        : { label: "復原", run: () => toggleTrack(code, { silent: true }) });
  }
}

function ensureTrack(force = false) {
  if (!force && !layout.order.includes("track")) return;
  if (!state.market) { trackWaiting = true; return; }
  renderTrack();
  Promise.all([loadChips(), loadHolders()]).then(() => renderTrack()).catch(() => {});
}

// 近 60 日收盤的迷你走勢
function sparkSvg(d) {
  const c = d.c.slice(-61); // 61 個收盤＝60 日漲跌，跟個股頁「區間漲跌」算法一致
  if (c.length < 2) return "";
  const W = 220, H = 52, lo = Math.min(...c), hi = Math.max(...c), r = hi - lo || 1;
  const pts = c.map((v, i) => [(i / (c.length - 1)) * W, 4 + (H - 8) * (1 - (v - lo) / r)]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const chg = (c[c.length - 1] - c[0]) / c[0] * 100, cls = dirOf(chg);
  return `<svg class="tc-spark ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-label="近 ${c.length - 1} 日走勢 ${signed(chg)}%">
    <path class="tc-area" d="${line}L${W},${H}L0,${H}Z"/><path class="tc-line" d="${line}"/>
    <circle cx="${pts[pts.length - 1][0].toFixed(1)}" cy="${pts[pts.length - 1][1].toFixed(1)}" r="3"/></svg>
    <span class="tc-spark-chg ${cls}">${c.length - 1} 日 ${signed(chg)}%</span>`;
}

function trackCard(s) {
  const c = state.chips?.byCode.get(s.code), h = state.holders?.byCode.get(s.code);
  return `<div class="tcard" data-track-card="${esc(s.code)}" role="link" tabindex="0" aria-label="${esc(s.name)}，打開完整頁">
    <div class="tc-top">
      <div class="tc-name"><b>${esc(s.name)}</b><span>${esc(s.code)} · ${esc(s.ind)}</span>${exdivBadge(s.code, true)}${alertBadges(s.code, true)}</div>
      <button class="tc-del" data-untrack="${esc(s.code)}" title="移出追蹤卡" aria-label="把${esc(s.name)}移出追蹤卡">✕</button>
    </div>
    <div class="tc-price"><b class="${dirOf(s.pct)}">${fmt(s.close)}</b><span class="chg-pill ${dirOf(s.pct)}">${arrow(s.pct)} ${signed(s.pct)}%</span></div>
    <div class="tc-chart" data-spark="${esc(s.code)}"><div class="skeleton" style="height:52px"></div></div>
    ${c ? `<div class="tc-row"><span>外資</span>${streakBadge(c.fs)}${barcode(c.fbar, "外資", true)}</div>
      <div class="tc-row"><span>投信</span>${streakBadge(c.ts)}${barcode(c.tbar, "投信", true)}</div>` : `<div class="tc-row faint">籌碼資料讀取中…</div>`}
    <div class="tc-foot">
      ${h ? `<span>千張大戶 <b>${fmt(h.big, 1)}%</b>${h.dbig != null ? ` <small class="${dirOf(h.dbig)}">${pp(h.dbig)}</small>` : ""}</span>` : "<span></span>"}
      ${c && c.mc != null ? `<span>融資 <b class="${dirOf(c.mc)}">${signedLots(c.mc)}</b> 張</span>` : ""}
    </div>
  </div>`;
}

function renderTrack() {
  const body = $("#trackBody");
  if (!body || !state.market) return;
  const list = track.map((code) => state.market.stocks.find((s) => s.code === code)).filter(Boolean);
  $("#trackSub").textContent = list.length ? `${list.length} / ${TRACK_MAX} 檔 · 點卡片看完整頁 · 清單存在這台裝置` : "挑幾檔想盯的股票，每檔一張小卡 · 點卡片看完整頁";
  if (!list.length) {
    const picks = state.market.stocks.slice(0, 4);
    const fromWatch = watchlist.filter((c) => state.market.stocks.some((s) => s.code === c));
    body.innerHTML = `<div class="watch-empty">
      <div class="watch-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="7" height="7" rx="1.5"/><rect x="14" y="4" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/></svg></div>
      <b>還沒有追蹤的股票</b>
      <p class="faint">在右上角輸入代號或名稱，或在個股完整頁按「追蹤」。</p>
      <div class="watch-quick">${picks.map((s) => `<button class="chip-btn" data-track-add="${esc(s.code)}">＋ ${esc(s.name)}</button>`).join("")}
        ${fromWatch.length ? `<button class="chip-btn" data-track-watch>從自選股匯入（${fromWatch.length} 檔）</button>` : ""}</div>
    </div>`;
    return;
  }
  body.innerHTML = `<div class="track-grid">${list.map(trackCard).join("")}</div>`;
  list.forEach((s) => loadHist(s.code).then((d) => {
    const el = $(`[data-spark="${s.code}"]`);
    if (el) el.innerHTML = d ? sparkSvg(d) : `<span class="faint" style="font-size:12px">走勢資料累積中</span>`;
  }));
}

// 點擊：卡片→完整頁、✕→移除、空白狀態的快速加入
$("#trackBody").addEventListener("click", (e) => {
  if (isEditing()) return;
  const del = e.target.closest("[data-untrack]");
  if (del) { e.stopPropagation(); toggleTrack(del.dataset.untrack); return; }
  const add = e.target.closest("[data-track-add]");
  if (add) { toggleTrack(add.dataset.trackAdd); return; }
  if (e.target.closest("[data-track-watch]")) {
    const codes = watchlist.filter((c) => state.market.stocks.some((s) => s.code === c) && !isTracked(c)).slice(0, TRACK_MAX - track.length);
    track.push(...codes); saveTrack(); renderTrack(); toast(`已從自選股匯入 ${codes.length} 檔`); return;
  }
  if (e.target.closest("[data-star]")) return;
  const card = e.target.closest("[data-track-card]");
  if (card) location.hash = `#/stock/${card.dataset.trackCard}`;
});
$("#trackBody").addEventListener("keydown", (e) => {
  const card = e.target.closest("[data-track-card]");
  if (card && e.key === "Enter") location.hash = `#/stock/${card.dataset.trackCard}`;
});

// 加入個股：輸入代號或名稱，從清單挑
{
  const input = $("#trackInput"), sug = $("#trackSuggest");
  let hits = [], sel = 0;
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    hits = q && state.market ? state.market.stocks.filter((s) => s.code.startsWith(q) || s.name.toLowerCase().includes(q)).slice(0, 6) : [];
    sel = 0;
    sug.innerHTML = hits.length ? hits.map((s, i) => `<div class="sr-row ${i ? "" : "sel"}" role="option" data-code="${esc(s.code)}"><span class="code">${esc(s.code)}</span><span class="stock-name">${esc(s.name)}</span><span class="num">${fmt(s.close)}</span><span class="num">${isTracked(s.code) ? "已追蹤" : "＋"}</span></div>`).join("")
      : q ? `<div class="sr-empty">找不到符合的股票</div>` : "";
    sug.classList.toggle("open", !!q);
  };
  const pick = (code) => { input.value = ""; draw(); if (!isTracked(code)) toggleTrack(code); else toast("這檔已經在追蹤卡裡了"); };
  input.addEventListener("input", draw);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && hits[sel]) { e.preventDefault(); pick(hits[sel].code); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!hits.length) return; e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      $$(".sr-row", sug).forEach((r, i) => r.classList.toggle("sel", i === sel));
    }
    if (e.key === "Escape") { input.value = ""; draw(); input.blur(); }
  });
  input.addEventListener("blur", () => setTimeout(() => sug.classList.remove("open"), 150));
  sug.addEventListener("mousedown", (e) => { const r = e.target.closest(".sr-row"); if (r) { e.preventDefault(); pick(r.dataset.code); } });
}

// ==========================================================================
// 我的持股：潮汐日曆＋資產與報酬
// 用每檔股票的日 K 歷史（data/stocks/代號.json）回推每天的持股市值與損益。
// 報酬率用「時間加權」：每天報酬＝當天損益 ÷（前一天市值＋當天新買進成本），再連乘，
// 所以中途加碼不會被當成獲利，可以直接跟加權指數比。
// 限制：歷史從本站開始收集日 K 的那天起算；原始價格未還原除權息，除息日會少算股利。
// ==========================================================================
const PFH = { data: null, month: null, view: "ret", token: 0 };
const wan = (v) => { const a = Math.abs(v); return `${v > 0 ? "+" : v < 0 ? "−" : ""}${a >= 1e4 ? `${fmt(a / 1e4, a >= 1e6 ? 0 : 1)}萬` : fmt(a, 0)}`; };

function computePfHistory(hists) {
  // 現金流法：買進是流入、賣出是領回；每天的損益＝收盤市值＋當天賣出所得－當天買進金額－前一天市值
  const ev = portfolio.flatMap((h) => {
    const lg = pfLedger(h);
    return [
      ...(h.lots || []).map((l) => ({ code: h.code, t: l.date, sh: l.shares, amt: l.price * l.shares + buyFeeOf(l), buy: true })),
      ...(h.sells || []).map((s) => { const r = lg.sellSum.get(s.id); return { code: h.code, t: s.date, sh: s.shares, amt: s.price * s.shares - (r?.fee || 0) - (r?.tax || 0), buy: false }; }),
    ];
  }).filter((e) => hists[e.code] && e.t).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : (a.buy ? 0 : 1) - (b.buy ? 0 : 1)));
  if (!ev.length) return null;
  const start = Object.values(hists).reduce((a, d) => (d.t[0] < a ? d.t[0] : a), "9999");
  const days = state.kline.map((k) => k.t).filter((t) => t >= start && t <= state.market.date);
  if (!days.length) return null;
  // 每檔股票：日期 → 收盤（沒成交的日子沿用前一天）
  const close = {};
  for (const [code, d] of Object.entries(hists)) {
    const m = new Map(d.t.map((t, i) => [t, d.c[i]]));
    let last = null;
    close[code] = days.map((t) => (m.has(t) ? (last = m.get(t)) : last));
  }
  const held = {}, queues = {};
  const apply = (e) => {
    held[e.code] = (held[e.code] || 0) + (e.buy ? e.sh : -e.sh);
    const q = (queues[e.code] ||= []);
    if (e.buy) { q.push({ price: e.amt / e.sh, left: e.sh, t: e.t }); return; }
    let need = e.sh;
    for (const b of q.filter((x) => x.t === e.t)) { const x = Math.min(need, b.left); b.left -= x; need -= x; } // 當沖先對當天買進
    for (let i = q.length - 1; i >= 0; i--) if (!q[i].left) q.splice(i, 1);
    while (need > 0 && q.length) { const b = q[0], x = Math.min(need, b.left); b.left -= x; need -= x; if (!b.left) q.shift(); }
  };
  let ei = 0;
  while (ei < ev.length && ev[ei].t < days[0]) apply(ev[ei++]); // 第一天以前的交易：當成期初部位
  const idxClose = new Map(state.kline.map((k) => [k.t, k.c]));
  const out = { days, mv: [], cost: [], pnl: [], r: [], cum: [], bench: [] };
  let cum = 1;
  days.forEach((t, i) => {
    let prevMv = 0, inflow = 0, outflow = 0;
    for (const [code, sh] of Object.entries(held)) {
      const c = i ? close[code][i - 1] ?? close[code][i] : close[code][i];
      if (sh && c != null) prevMv += c * sh;
    }
    let flows = false;
    while (ei < ev.length && ev[ei].t <= t) { // 前一個交易日之後（含假日）到今天的交易
      const e = ev[ei++];
      if (close[e.code][i] == null) { apply(e); continue; }
      if (e.buy) inflow += e.amt; else outflow += e.amt;
      flows = true;
      apply(e);
    }
    let mv = 0, cost = 0;
    for (const [code, sh] of Object.entries(held)) { const c = close[code][i]; if (sh && c != null) mv += c * sh; }
    for (const q of Object.values(queues)) for (const b of q) cost += b.price * b.left;
    const pnl = i === 0 && !flows ? null : mv + outflow - prevMv - inflow;
    const base = prevMv + inflow;
    const r = pnl != null && base > 0 ? pnl / base : null;
    if (r != null) cum *= 1 + r;
    out.mv.push(mv); out.cost.push(cost); out.pnl.push(pnl); out.r.push(r); out.cum.push((cum - 1) * 100);
    out.bench.push(((idxClose.get(t) / idxClose.get(days[0])) - 1) * 100);
  });
  // 從第一天有持股開始畫
  const first = out.mv.findIndex((v) => v > 0);
  if (first < 0) return null;
  // 我的報酬從買進成本起算（含第一天的漲跌）；大盤對應從前一個交易日收盤起算，兩者才公平
  const baseDay = first > 0 ? days[first - 1] : days[0];
  for (const k of ["days", "mv", "cost", "pnl", "r", "cum", "bench"]) out[k] = out[k].slice(first);
  const b0 = idxClose.get(baseDay);
  out.bench = out.days.map((t) => (idxClose.get(t) / b0 - 1) * 100);
  return out;
}

function renderPfHistory() {
  if (!state.market || !state.kline.length) return;
  const codes = [...new Set(portfolio.filter((h) => h.lots.length).map((h) => h.code))];
  if (!codes.length) {
    const none = `<p class="faint pf-none">尚無持股紀錄，<button class="linkish" data-pf-add>新增一筆</button>後就會開始畫。</p>`;
    $("#pfCalBody").innerHTML = none; $("#pfCurveBody").innerHTML = none; $("#pfCalMonth").textContent = "—";
    return;
  }
  const token = ++PFH.token;
  Promise.all(codes.map((c) => loadHist(c).then((d) => [c, d]))).then((pairs) => {
    if (token !== PFH.token) return;
    const hists = Object.fromEntries(pairs.filter(([, d]) => d && d.t.length));
    PFH.data = computePfHistory(hists);
    if (!PFH.data) {
      const wait = `<p class="faint pf-none">持股的歷史行情還在累積中，明天起就會有資料。</p>`;
      $("#pfCalBody").innerHTML = wait; $("#pfCurveBody").innerHTML = wait; return;
    }
    if (!PFH.month || !PFH.data.days.some((t) => t.startsWith(PFH.month))) PFH.month = PFH.data.days.at(-1).slice(0, 7);
    renderPfCalendar(); renderPfCurve();
  });
}

// ---------- 潮汐日曆 ----------
function renderPfCalendar() {
  const d = PFH.data, ym = PFH.month;
  const [y, m] = ym.split("-").map(Number);
  const byDay = new Map(d.days.map((t, i) => [t, i]));
  const months = [...new Set(d.days.map((t) => t.slice(0, 7)))];
  $("#pfCalMonth").textContent = `${y}/${String(m).padStart(2, "0")}`;
  $$("[data-cal]").forEach((b) => { b.disabled = (+b.dataset.cal < 0 ? months[0] : months.at(-1)) === ym; });
  const inMonth = d.days.map((t, i) => [t, i]).filter(([t]) => t.startsWith(ym));
  const maxAbs = Math.max(...inMonth.map(([, i]) => Math.abs(d.pnl[i] ?? 0)), 1);
  const comp = (idx) => { const rs = idx.map((i) => d.r[i]).filter((v) => v != null); return rs.length ? (rs.reduce((a, v) => a * (1 + v), 1) - 1) * 100 : null; };
  const sum = (idx) => idx.reduce((a, i) => a + (d.pnl[i] ?? 0), 0);
  const monthIdx = inMonth.map(([, i]) => i), mSum = sum(monthIdx), mPct = comp(monthIdx);
  $("#pfCalSub").innerHTML = `月損益 <b class="${dirOf(mSum)}">${wan(mSum)} 元</b>${mPct != null ? `（<span class="${dirOf(mPct)}">${signed(mPct)}%</span>）` : ""} · 右欄是整週合計`;
  // 以週一為開頭排出整個月
  const first = new Date(y, m - 1, 1), last = new Date(y, m, 0);
  const cur = new Date(first); cur.setDate(cur.getDate() - ((cur.getDay() + 6) % 7));
  const best = inMonth.reduce((a, [, i]) => ((d.pnl[i] ?? -Infinity) > (d.pnl[a] ?? -Infinity) ? i : a), inMonth[0]?.[1]);
  const worst = inMonth.reduce((a, [, i]) => ((d.pnl[i] ?? Infinity) < (d.pnl[a] ?? Infinity) ? i : a), inMonth[0]?.[1]);
  let html = `<div class="cal-grid"><div class="cal-h">一</div><div class="cal-h">二</div><div class="cal-h">三</div><div class="cal-h">四</div><div class="cal-h">五</div><div class="cal-h">週</div>`;
  while (cur <= last || (cur.getDay() + 6) % 7 !== 0) {
    const week = [];
    for (let k = 0; k < 7; k++) {
      const iso = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, "0")}-${String(cur.getDate()).padStart(2, "0")}`;
      if (k < 5) {
        const i = byDay.get(iso), inM = cur.getMonth() === m - 1;
        if (i != null && inM) week.push(i);
        const v = i != null ? d.pnl[i] : null, r = i != null ? d.r[i] : null;
        const a = v ? (0.18 + 0.82 * Math.sqrt(Math.abs(v) / maxAbs)).toFixed(2) : 0;
        html += `<div class="cal-d ${!inM ? "out" : ""} ${v > 0 ? "up" : v < 0 ? "down" : ""} ${i === best && v > 0 ? "peak" : ""} ${i === worst && v < 0 ? "trough" : ""}" style="--a:${a}" ${v != null ? `title="${iso}：${wan(v)} 元${r != null ? `（${signed(r * 100)}%）` : ""}"` : ""}>
          <span class="cal-n">${cur.getDate()}</span>
          ${v != null && inM ? `<b>${wan(v)}</b><small>${r != null ? `${signed(r * 100)}%` : ""}</small>` : i == null && inM && iso <= d.days.at(-1) && iso >= d.days[0] ? `<small class="faint">休市</small>` : ""}
        </div>`;
      }
      cur.setDate(cur.getDate() + 1);
    }
    const ws = sum(week), wp = comp(week);
    html += `<div class="cal-w ${week.length ? dirOf(ws) : ""}">${week.length ? `<b>${wan(ws)}</b><small>${wp != null ? `${signed(wp)}%` : ""}</small>` : ""}</div>`;
  }
  $("#pfCalBody").innerHTML = html + `</div><div class="faint chips-foot">金額單位：元（萬＝一萬元）· 依每日收盤計算 · 原始價格未還原除權息，除息日的損益不含股利</div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element ? e.target.closest("[data-cal]") : null;
  if (!b || !PFH.data || b.disabled) return;
  const months = [...new Set(PFH.data.days.map((t) => t.slice(0, 7)))];
  const i = months.indexOf(PFH.month) + +b.dataset.cal;
  if (months[i]) { PFH.month = months[i]; renderPfCalendar(); }
});

// ---------- 資產與報酬 ----------
function renderPfCurve() {
  const d = PFH.data, view = PFH.view, n = d.days.length;
  const box = $("#pfCurveBody");
  const W = Math.max(box.clientWidth, 320), H = 230, L = 8, R = 62, T = 14, B = 22;
  const lines = view === "ret" ? [{ v: d.cum, cls: "pc-mine", label: "我的報酬率" }, { v: d.bench, cls: "pc-bench", label: "加權指數" }]
    : view === "mv" ? [{ v: d.mv, cls: "pc-mine", label: "市值" }, { v: d.cost, cls: "pc-cost", label: "投入成本" }]
      : [{ v: d.mv.map((x, i) => x - d.cost[i]), cls: "pc-mine", label: "未實現損益" }];
  const all = lines.flatMap((x) => x.v);
  let lo = Math.min(...all), hi = Math.max(...all);
  if (view !== "mv") { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo) * 0.08 || 1; lo -= pad; hi += pad;
  const X = (i) => L + ((W - L - R) * i) / Math.max(n - 1, 1), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const unit = view === "ret" ? (v) => `${signed(v, 1)}%` : (v) => wan(v).replace(/^\+/, "");
  const ticks = niceTicks(lo, hi, 4).map((t) => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="${t === 0 && view !== "mv" ? "zero" : "gl"}"/><text x="${W - R + 6}" y="${Y(t) + 4}" class="ax">${unit(t)}</text>`).join("");
  const path = (v) => v.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(x).toFixed(1)}`).join("");
  const mine = lines[0];
  const area = view === "mv" ? "" : `<path class="pc-area ${dirOf(mine.v.at(-1))}" d="${path(mine.v)}L${X(n - 1)},${Y(0)}L${X(0)},${Y(0)}Z"/>`;
  const every = Math.ceil(n / 6);
  const xl = d.days.map((t, i) => (i % every === 0 ? `<text x="${X(i)}" y="${H - 5}" text-anchor="middle" class="ax">${md(t)}</text>` : "")).join("");
  const lastTxt = view === "ret"
    ? `我的報酬 <b class="${dirOf(d.cum.at(-1))}">${signed(d.cum.at(-1))}%</b>　加權指數 <b class="${dirOf(d.bench.at(-1))}">${signed(d.bench.at(-1))}%</b>　${d.cum.at(-1) >= d.bench.at(-1) ? `<span class="pc-beat">勝過大盤 ${fmt(d.cum.at(-1) - d.bench.at(-1), 2)} 個百分點</span>` : `<span class="pc-lag">落後大盤 ${fmt(d.bench.at(-1) - d.cum.at(-1), 2)} 個百分點</span>`}`
    : view === "mv" ? `市值 <b>${fmt(d.mv.at(-1), 0)}</b> 元　投入成本 <b>${fmt(d.cost.at(-1), 0)}</b> 元`
      : `未實現損益 <b class="${dirOf(d.mv.at(-1) - d.cost.at(-1))}">${wan(d.mv.at(-1) - d.cost.at(-1))} 元</b>`;
  box.innerHTML = `<div class="pc-sum">${lastTxt}</div>
    <svg class="chips-svg pc-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${lines.map((x) => x.label).join("與")}走勢">
      ${ticks}${area}${lines.map((x) => `<path class="pc-line ${x.cls}" d="${path(x.v)}"/>`).join("")}${xl}
      <line class="pc-x" x1="0" x2="0" y1="${T}" y2="${H - B}" style="opacity:0"/>
      <rect class="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>
    </svg>
    <div class="pc-legend">${lines.map((x) => `<span><i class="${x.cls}"></i>${x.label}</span>`).join("")}<span class="faint">${md(d.days[0])} 起 · ${n} 個交易日</span></div>`;
  const svg = $("svg", box), hit = $(".hit", svg), xl2 = $(".pc-x", svg);
  hit.addEventListener("mousemove", (e) => {
    const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((x - L) / (W - L - R)) * (n - 1))));
    xl2.setAttribute("x1", X(i)); xl2.setAttribute("x2", X(i)); xl2.style.opacity = 1;
    showTip(`<div class="tt-title">${d.days[i]}</div>${lines.map((l) => `${l.label} <b>${view === "ret" ? `${signed(l.v[i])}%` : `${fmt(l.v[i], 0)} 元`}</b>`).join("<br>")}${d.pnl[i] != null ? `<br>當日損益 <b class="${dirOf(d.pnl[i])}">${wan(d.pnl[i])} 元</b>` : ""}`, e.clientX, e.clientY);
  });
  hit.addEventListener("mouseleave", () => { hideTip(); xl2.style.opacity = 0; });
}
$("#pfCurveSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  PFH.view = b.dataset.v;
  $$("#pfCurveSeg button").forEach((x) => x.setAttribute("aria-pressed", x === b));
  if (PFH.data) renderPfCurve();
});
new ResizeObserver(() => { if (PFH.data && !$("#pfCurveBody").closest(".page")?.hidden) renderPfCurve(); }).observe($("#pfCurveBody"));

// ==========================================================================
// 除權除息預告（data/exdiv.json）：市場總覽模組、個股頁／視窗／追蹤卡提醒、選股條件
// ==========================================================================
let exdivPromise = null;
const exToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date()); // 台北今天 YYYY-MM-DD
const exdivUI = { kind: "all" };
function loadExdiv() {
  if (!exdivPromise) exdivPromise = fetch("data/exdiv.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    const items = j?.items || [];
    const next = new Map(); // 代號 → 資料日當天或之後最近一次
    const today = exToday();
    for (const x of items) if (x.d >= today && !next.has(x.code)) next.set(x.code, x);
    const pastByCode = new Map();
    for (const [d, code, kind, val] of j?.past || []) {
      if (!pastByCode.has(code)) pastByCode.set(code, []);
      pastByCode.get(code).push({ d, kind, val });
    }
    state.exdiv = { items, next, pastByCode, generated_at: j?.generated_at };
    return state.exdiv;
  });
  return exdivPromise;
}
const nextExdiv = (code) => state.exdiv?.next.get(code) || null;
const dayDiff = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5);
const exdivDays = (code) => { const x = nextExdiv(code); return x ? dayDiff(exToday(), x.d) : null; };
const exdivAmount = (x) => [x.cash != null && x.cash > 0 ? `現金 ${fmt(x.cash, x.cash < 1 ? 3 : 2)} 元` : x.pending ? "金額待公告" : "", x.stock > 0 ? `配股 ${fmt(x.stock * 1000, 0)} 股／張` : ""].filter(Boolean).join("・");
// 個股頁、視窗、追蹤卡共用的提醒徽章
function exdivBadge(code, compact = false) {
  const x = nextExdiv(code);
  if (!x) return "";
  const days = dayDiff(exToday(), x.d);
  const when = days === 0 ? "今天" : days === 1 ? "明天" : `${md(x.d)} `;
  const amt = exdivAmount(x);
  return `<span class="exdiv-badge${days <= 3 ? " soon" : ""}" title="${x.d} 除${x.kind}${amt ? `：${amt}` : ""}">${when}除${x.kind}${compact || !amt ? "" : `・${amt}`}</span>`;
}

function renderExdiv() {
  const body = $("#exdivBody");
  if (!body || !state.exdiv) return;
  const byCode = new Map(state.market.stocks.map((s) => [s.code, s]));
  const today = exToday();
  const list = state.exdiv.items.filter((x) => x.d >= today)
    .filter((x) => exdivUI.kind === "all" || (exdivUI.kind === "etf") === !!byCode.get(x.code)?.etf);
  $("#exdivSub").textContent = `今天起共 ${list.length} 筆 · 點一列看個股 · 殖利率＝本次現金股利 ÷ 收盤價`;
  if (!list.length) { body.innerHTML = `<div class="faint scr-empty">近期沒有符合的除權息</div>`; return; }
  body.innerHTML = `<div class="table-wrap exdiv-wrap"><table class="data compact exdiv-table">
    <thead><tr><th class="left">日期</th><th class="left">股票</th><th class="left">權息</th><th title="每股現金股利（元）">股利</th><th class="c-hide">配股（股／張）</th><th>殖利率</th><th class="c-hide2">收盤</th></tr></thead>
    <tbody>${firstN("exdiv", list.slice(0, 40)).map((x) => {
      const s = byCode.get(x.code), y = s && x.cash ? (x.cash / s.close) * 100 : null, days = dayDiff(today, x.d);
      return `<tr data-exdiv="${esc(x.code)}" tabindex="0">
        <td class="left"><b class="mono">${md(x.d)}</b><div class="code">${days === 0 ? "今天" : days === 1 ? "明天" : `${days} 天後`}</div></td>
        <td class="left"><span class="stock-name">${esc(x.name)}</span>${s?.etf ? ' <span class="tag">ETF</span>' : ""}<div class="code">${esc(x.code)} · ${esc(x.mkt)}</div></td>
        <td class="left"><span class="exdiv-kind k-${x.kind}">${x.kind}</span></td>
        <td>${x.cash != null && x.cash > 0 ? fmt(x.cash, x.cash < 1 ? 3 : 2) : x.pending ? '<span class="faint">待公告</span>' : "—"}</td>
        <td class="c-hide">${x.stock > 0 ? fmt(x.stock * 1000, 0) : "—"}</td>
        <td>${y != null ? `<b class="exdiv-y">${fmt(y, 2)}%</b>` : "—"}</td>
        <td class="c-hide2">${s ? fmt(s.close) : "—"}</td></tr>`;
    }).join("")}</tbody></table></div>
    ${moreBtn("exdiv", Math.min(list.length, 40))}
    ${listMore.exdiv && list.length > 40 ? `<div class="faint chips-foot">只列最近 40 筆，共 ${list.length} 筆</div>` : ""}`;
}
$("#exdivSeg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  exdivUI.kind = b.dataset.v; listMore.exdiv = false; $$("#exdivSeg button").forEach((x) => x.setAttribute("aria-pressed", x === b)); renderExdiv();
});
$("#exdivBody").addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-exdiv]");
  if (tr && !isEditing() && state.market.stocks.some((s) => s.code === tr.dataset.exdiv)) openStock(tr.dataset.exdiv);
});
$("#exdivBody").addEventListener("keydown", (e) => {
  const tr = e.target.closest("tr[data-exdiv]");
  if (tr && e.key === "Enter") tr.click();
});

// ==========================================================================
// 產業資金流（data/flow.json，發佈時由 pipeline/build_stocks.py 產生）
// 資金潮位：各產業資金比重對照自己的平常水位；湧入・流出：成交比重的轉移；法人潮汐表：產業 × 20 天法人買賣超
// ==========================================================================
const FLOW_MODULES = ["flowStream", "flowShift", "flowInst"];
const flowUI = { who: "all" };
let flowPromise = null, flowRendered = false, flowWaiting = false, flowDrawn = false;

function loadFlow() {
  if (!flowPromise) {
    flowPromise = fetch("data/flow.json", { cache: "no-cache" })
      .then((r) => { if (!r.ok) throw new Error(r.status === 404 ? "資金流資料尚未產生" : r.status); return r.json(); })
      .then((f) => { state.flow = f; return f; })
      .catch((e) => { flowPromise = null; throw e; });
  }
  return flowPromise;
}
const flowVisible = () => layout.order.some((id) => FLOW_MODULES.includes(id) && !layout.hidden.includes(id));
function ensureFlow(force = false) {
  if (!force && !flowVisible()) return;
  if (flowRendered) return;
  if (!state.market) { flowWaiting = true; return; }
  loadFlow().then(() => {
    if (flowRendered) return;
    flowRendered = true;
    try { renderFlowAll(); } catch (e) { flowRendered = false; throw e; }
  }).catch((e) => {
    console.error(e);
    FLOW_MODULES.forEach((id) => { const b = $(`#${id}Body`); if (b) b.innerHTML = `<div class="chips-err">產業資金流資料讀取失敗（${esc(e.message)}），請稍後重新整理。</div>`; });
  });
}
function renderFlowAll() {
  const f = state.flow;
  $("#flowSub").textContent = `${md(f.dates[0])} ～ ${md(f.dates.at(-1))} · ${f.inds.length} 個產業（不含 ETF） · ${f.note}`;
  renderFlowStream(); renderFlowShift(); renderFlowInst();
}
const fsum = (a) => a.reduce((t, x) => t + x, 0);

// ---------- 潮位小圖牆：每個產業的資金比重，對照它自己的平常水位 ----------
// 比重＝產業成交值 ÷ 全市場；曲線用 5 日平均比重（去掉單日雜訊），虛線＝整段期間的平均（平常水位）
// 潮位＝近 5 日平均比重 ÷ 平常 − 1；方向＝今天的潮位比 5 個交易日前高（漲）或低（退）
const smoothPath = (pts, move = "M") => pts.map((p, i) => {
  if (i === 0) return `${move}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  const q = pts[i - 1], mx = ((q[0] + p[0]) / 2).toFixed(1);
  return `C${mx},${q[1].toFixed(1)} ${mx},${p[1].toFixed(1)} ${p[0].toFixed(1)},${p[1].toFixed(1)}`;
}).join("");
const TIDE_MIN_SHARE = 0.4, TIDE_FLAT = 0.03;
const TIDE_STATES = { heat: "↑ 升溫中", cool: "↘ 開始降溫", warm: "↗ 開始回暖", chill: "↓ 持續降溫", flat: "→ 持平" };

function tideWall() {
  const f = state.flow, N = f.dates.length;
  if (N < 10) return null;
  const rows = f.inds.map((r) => {
    const s = r.val.map((v, i) => (f.total[i] ? (v / f.total[i]) * 100 : 0));
    const base = fsum(s) / N;
    const m5 = s.map((_, t) => (t < 4 ? null : (s[t] + s[t - 1] + s[t - 2] + s[t - 3] + s[t - 4]) / 5));
    const lvl = (t) => m5[t] / base - 1;
    const L = lvl(N - 1), M = L - lvl(N - 6);
    return { name: r.name, base, now: m5[N - 1], L, M, was: lvl(N - 6), m5, val: r.val[N - 1],
      // 四種狀態：水位高或低 × 最近 5 天在升或降
      dir: Math.abs(M) < TIDE_FLAT ? "flat" : L >= 0 ? (M > 0 ? "heat" : "cool") : (M > 0 ? "warm" : "chill") };
  }).filter((r) => r.base >= TIDE_MIN_SHARE).sort((a, b) => b.L - a.L);
  return { rows, dates: f.dates, N };
}

function tideCard(r, dates, k) {
  const W = 240, H = 64, P = 3;
  const idx = r.m5.map((v, i) => (v == null ? null : i)).filter((i) => i != null);
  const vals = idx.map((i) => r.m5[i]);
  const lo = Math.min(r.base, ...vals), hi = Math.max(r.base, ...vals), pad = (hi - lo) * 0.12 || r.base * 0.1 || 1;
  const X = (j) => P + (j / Math.max(idx.length - 1, 1)) * (W - P * 2), Y = (v) => P + (1 - (v - (lo - pad)) / (hi - lo + pad * 2)) * (H - P * 2);
  const pts = vals.map((v, j) => [X(j), Y(v)]), yb = Y(r.base);
  const line = smoothPath(pts);
  const area = `${line}L${X(idx.length - 1).toFixed(1)},${yb.toFixed(1)}L${X(0).toFixed(1)},${yb.toFixed(1)}Z`;
  const id = `tw${k}`;
  const lastX = X(idx.length - 1), x5 = X(Math.max(idx.length - 6, 0));
  const dirTxt = TIDE_STATES[r.dir];
  const pctTxt = (v) => `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v) * 100, 0)}%`;
  return `<button class="tw-card ${r.L >= 0 ? "hi" : "lo"}" data-ind="${esc(r.name)}" data-k="${k}" style="--i:${k}">
    <span class="tw-head"><b class="tw-name">${esc(r.name)}</b><span class="tw-lv ${dirOf(r.L)}">${pctTxt(r.L)}</span></span>
    <span class="tw-sub"><span class="tw-dir ${r.dir}">${dirTxt}</span><span class="faint">比重 ${fmt(r.now, 1)}%・平常 ${fmt(r.base, 1)}%</span></span>
    <svg class="tw-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><clipPath id="${id}a"><rect x="0" y="0" width="${W}" height="${yb.toFixed(1)}"/></clipPath>
        <clipPath id="${id}b"><rect x="0" y="${yb.toFixed(1)}" width="${W}" height="${(H - yb).toFixed(1)}"/></clipPath></defs>
      <rect class="tw-recent" x="${x5.toFixed(1)}" y="0" width="${(lastX - x5 + P).toFixed(1)}" height="${H}"/>
      <path class="tw-up" d="${area}" clip-path="url(#${id}a)"/><path class="tw-dn" d="${area}" clip-path="url(#${id}b)"/>
      <line class="tw-base" x1="0" x2="${W}" y1="${yb.toFixed(1)}" y2="${yb.toFixed(1)}"/>
      <path class="tw-line" d="${line}"/>
      <circle class="tw-now ${dirOf(r.L)}" cx="${lastX.toFixed(1)}" cy="${pts.at(-1)[1].toFixed(1)}" r="2.6"/>
      <line class="tw-cur" x1="0" x2="0" y1="0" y2="${H}" style="opacity:0"/>
    </svg>
    <span class="tw-axis"><span>${md(dates[idx[0]])}</span><span>${md(dates.at(-1))}</span></span>
  </button>`;
}

function renderFlowStream() {
  const box = $("#flowStreamBody");
  if (!box || !state.flow) return;
  const tw = tideWall();
  if (!tw) { box.innerHTML = `<div class="faint scr-empty">需要 10 個交易日的資料</div>`; return; }
  const { rows, dates, N } = tw;
  const hot = rows.filter((r) => r.L > 0).length;
  const anim = !flowDrawn; flowDrawn = true;
  box.innerHTML = `<div class="tw-legend"><span><i class="up"></i>線在虛線上方＝比平常熱</span><span><i class="down"></i>下方＝比平常冷</span><span><i class="recent"></i>最近 5 天</span>
      <span class="faint">${rows.length} 個產業中，${hot} 個高於平常水位</span></div>
    <div class="tw-grid${anim ? " tw-anim" : ""}">${rows.map((r, k) => tideCard(r, dates, k)).join("")}</div>
    <div class="faint chips-foot">曲線＝5 日平均成交比重 · 虛線＝${N} 日平均（平常水位）· 右上角＝現在比平常多或少幾 % · 只列平常比重 ${TIDE_MIN_SHARE}% 以上的產業</div>`;
  $("#flowStreamSub").textContent = `每個產業的資金水位，跟它自己的平常比 · 依潮位由高到低 · ${md(dates.at(-1))}`;
  // 滑過小圖：顯示那一天的 5 日平均比重
  $$(".tw-card", box).forEach((card) => {
    const r = rows[+card.dataset.k], svg = $(".tw-svg", card), cur = $(".tw-cur", svg);
    const idx = r.m5.map((v, i) => (v == null ? null : i)).filter((i) => i != null);
    svg.addEventListener("mousemove", (e) => {
      const b = svg.getBoundingClientRect(), j = Math.max(0, Math.min(idx.length - 1, Math.round(((e.clientX - b.left) / b.width) * (idx.length - 1))));
      const x = (j / Math.max(idx.length - 1, 1)) * 240;
      cur.setAttribute("x1", x); cur.setAttribute("x2", x); cur.style.opacity = 1;
      const v = r.m5[idx[j]], l = v / r.base - 1;
      showTip(`<div class="tt-title">${esc(r.name)} · ${md(dates[idx[j]])}</div>
        <div class="tt-row"><span>5 日平均比重</span><b>${fmt(v, 2)}%</b></div>
        <div class="tt-row"><span>平常</span><b>${fmt(r.base, 2)}%</b></div>
        <div class="tt-row"><span>潮位</span><b class="${dirOf(l)}">${l >= 0 ? "+" : "−"}${fmt(Math.abs(l) * 100, 0)}%</b></div>`, e.clientX, e.clientY);
    });
    svg.addEventListener("mouseleave", () => { cur.style.opacity = 0; hideTip(); });
  });
}

// ---------- 湧入・流出 ----------
function flowSpark(vals, cls) {
  const w = 84, h = 26, lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const pts = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 3 - ((v - lo) / span) * (h - 6)]);
  const line = smoothPath(pts);
  return `<svg class="fl-spark ${cls}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path class="a" d="${line}L${w},${h}L0,${h}Z"/><path class="l" d="${line}"/></svg>`;
}
function renderFlowShift() {
  const box = $("#flowShiftBody");
  if (!box || !state.flow) return;
  const f = state.flow, N = f.dates.length;
  if (N < 25) { box.innerHTML = `<div class="faint scr-empty">需要 25 個交易日的資料</div>`; return; }
  const sh = (r, i) => (r.val[i] / f.total[i]) * 100;
  const avg = (r, a, b) => { let t = 0; for (let i = a; i < b; i++) t += sh(r, i); return t / (b - a); };
  const rows = f.inds.map((r) => {
    const recent = avg(r, N - 5, N), before = avg(r, N - 25, N - 5);
    return { name: r.name, recent, before, d: recent - before, spark: Array.from({ length: 25 }, (_, k) => sh(r, N - 25 + k)) };
  }).filter((r) => r.recent >= 0.3 || r.before >= 0.3);
  const up = rows.filter((r) => r.d > 0).sort((a, b) => b.d - a.d).slice(0, 6);
  const down = rows.filter((r) => r.d < 0).sort((a, b) => a.d - b.d).slice(0, 6);
  const max = Math.max(...rows.map((r) => Math.abs(r.d)), 0.01);
  const item = (r, dir) => `<button class="fs-row ${dir}" data-ind="${esc(r.name)}">
      <span class="fs-name">${esc(r.name)}</span>
      ${flowSpark(r.spark, dir)}
      <span class="fs-bar"><i style="width:${Math.max(4, (Math.abs(r.d) / max) * 100).toFixed(1)}%"></i></span>
      <span class="fs-val"><b>${r.d > 0 ? "+" : "−"}${fmt(Math.abs(r.d), 2)}</b> pp<small>${fmt(r.before, 1)}% → ${fmt(r.recent, 1)}%</small></span>
    </button>`;
  box.innerHTML = `<div class="fs-cols">
    <div class="fs-col"><div class="fs-head up">▲ 資金湧入<span>比重變大</span></div>${up.map((r) => item(r, "up")).join("") || '<div class="faint">沒有</div>'}</div>
    <div class="fs-col"><div class="fs-head down">▼ 資金流出<span>比重變小</span></div>${down.map((r) => item(r, "down")).join("") || '<div class="faint">沒有</div>'}</div>
  </div><div class="faint chips-foot">pp＝百分點。例：比重從 5.0% 變成 6.2%＝+1.2 pp。曲線是近 25 天的比重。</div>`;
}

// ---------- 法人潮汐表 ----------
function renderFlowInst() {
  const box = $("#flowInstBody");
  if (!box || !state.flow) return;
  const f = state.flow, who = flowUI.who, days = f.cdates;
  if (!days.length) { box.innerHTML = `<div class="faint scr-empty">法人資料尚未產生</div>`; return; }
  const rows = f.inds.map((r) => {
    const v = r.fi.map((x, i) => (who === "fi" ? x : who === "it" ? r.it[i] : x + r.it[i]));
    return { name: r.name, v, sum: fsum(v) };
  }).sort((a, b) => Math.abs(b.sum) - Math.abs(a.sum)).slice(0, 14);
  const cells = rows.flatMap((r) => r.v.map(Math.abs)).sort((a, b) => a - b);
  const cap = cells[Math.floor(cells.length * 0.95)] || 1; // 用第 95 百分位當滿色，避免一格特大值讓其他格都變淡
  const whoLabel = { all: "外資＋投信", fi: "外資", it: "投信" }[who];
  const cell = (v, i, name) => {
    const a = Math.min(1, Math.abs(v) / cap), pct = Math.round(12 + Math.sqrt(a) * 78);
    const col = v > 0 ? "var(--up)" : v < 0 ? "var(--down)" : "transparent";
    return `<i class="fi-cell" style="background:${v ? `color-mix(in srgb, ${col} ${pct}%, transparent)` : "var(--inset)"}" data-tip="${esc(name)}｜${md(days[i])}｜${whoLabel} ${v >= 0 ? "+" : "−"}${fmt(Math.abs(v), 2)} 億"></i>`;
  };
  box.innerHTML = `<div class="fi-grid" style="--days:${days.length}">
    <div class="fi-head"><span></span><span class="fi-dates"><span>${md(days[0])}</span><span>${md(days[Math.floor(days.length / 2)])}</span><span>${md(days.at(-1))}</span></span><span class="fi-sum">20 日合計</span></div>
    ${rows.map((r) => `<button class="fi-row" data-ind="${esc(r.name)}"><span class="fi-name">${esc(r.name)}</span><span class="fi-cells">${r.v.map((v, i) => cell(v, i, r.name)).join("")}</span>
      <span class="fi-sum ${dirOf(r.sum)}">${r.sum >= 0 ? "+" : "−"}${fmt(Math.abs(r.sum), 1)} 億</span></button>`).join("")}
  </div><div class="faint chips-foot">列出 20 日買賣超金額（絕對值）最大的 14 個產業 · 金額以買賣超股數 × 當天收盤價估算</div>`;
  $("#flowInstSub").textContent = `每格是一天的${whoLabel}買賣超金額，紅＝買進、綠＝賣出 · 點產業看成分股`;
}

$("#flowWho").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  flowUI.who = b.dataset.v; $$("#flowWho button").forEach((x) => x.setAttribute("aria-pressed", x === b)); renderFlowInst();
});
["flowStreamBody", "flowShiftBody", "flowInstBody"].forEach((id) => $(`#${id}`).addEventListener("click", (e) => {
  const t = e.target.closest("[data-ind]");
  if (t && !isEditing()) { hideTip(); openIndustry(t.dataset.ind); }
}));
$("#flowInstBody").addEventListener("mousemove", (e) => {
  const c = e.target.closest(".fi-cell");
  if (c) showTip(`<div class="tt-title">${esc(c.dataset.tip)}</div>`, e.clientX, e.clientY); else hideTip();
});
$("#flowInstBody").addEventListener("mouseleave", hideTip);
new ResizeObserver(() => { if (flowRendered && !$("#flowStreamBody").closest(".page")?.hidden) renderFlowStream(); }).observe($("#flowStreamBody"));

// ==========================================================================
// 模組說明：自家設計的圖表在標題旁加一顆「?」，桌機滑過、手機點一下就看得到怎麼看
// ==========================================================================
// rows＝怎麼看；calc＝怎麼算（有計算數字的模組都寫清楚公式與資料範圍）
const HELP = {
  // ---------- 市場總覽 ----------
  pulse: { t: "怎麼看市場脈搏？", rows: [
    "大數字是加權指數今天的收盤，旁邊是漲跌點數與漲跌幅",
    "下方曲線是近 3 個月（約 63 個交易日）每天的收盤"],
    calc: [
    "漲跌幅＝今天收盤 ÷ 前一個交易日收盤 − 1",
    "近 3 個月＝今天收盤 ÷ 63 個交易日前的收盤 − 1",
    "近一年＝今天收盤 ÷ 248 個交易日前的收盤 − 1",
    "一年區間＝近 248 個交易日的最低價～最高價"] },
  stValue: { t: "全市場成交值怎麼算？", rows: [
    "今天上市＋上櫃一共成交了多少錢，越大代表市場越熱絡"],
    calc: [
    "全市場＝上市成交金額＋上櫃成交金額（交易所公布，上市含 ETF、權證）",
    "上市較前日＝今天上市成交值 ÷ 前一個交易日 − 1",
    "前十大集中度＝成交值前 10 名（普通股與 ETF）÷ 全部普通股與 ETF 的成交值；越高代表錢越集中在少數股票"] },
  stBreadth: { t: "市場寬度怎麼算？", rows: [
    "看今天是「多數股票一起漲」還是「只有少數權值股在撐」"],
    calc: [
    "只算今天有成交的上市＋上櫃普通股，不含 ETF",
    "漲跌幅＝（收盤 − 前一天收盤）÷ 前一天收盤；除權息當天改用除權息參考價",
    "上漲、下跌、平盤＝漲跌幅大於、小於、等於 0 的檔數；長條比例＝各自 ÷ 總檔數",
    "漲停、跌停＝證交所與櫃買中心公布的家數"] },
  stInst: { t: "上市三大法人怎麼算？", rows: [
    "證交所公布的上市市場買賣超金額，是官方數字，不是估算"],
    calc: [
    "外資＝外資及陸資＋外資自營商",
    "自營商＝自行買賣＋避險",
    "合計＝三者加總；單位：億元"] },
  stMargin: { t: "融資餘額怎麼算？", rows: [
    "散戶借錢買股票的總金額，增加代表散戶槓桿變重"],
    calc: [
    "融資餘額＝證交所公布的上市融資金額（億元）",
    "變化＝今天餘額 − 前一個交易日餘額",
    "融券＝上市融券餘額（張），右邊是比前一天增減的張數"] },
  radar: { t: "怎麼看法人潮汐雷達？", rows: [
    "每個扇區是一個產業（成交值前 16 大）",
    "中間的柱子是三大法人買賣超：往外長＝買超、往內縮＝賣超",
    "外環顏色是產業漲跌幅，紅漲綠跌",
    "點扇區可以看這個產業的成分股"],
    calc: [
    "產業漲跌幅＝成分股漲跌幅依成交值加權平均",
    "法人金額＝個股買賣超股數 × 收盤價，再加總成產業（估算）"] },
  kline: { t: "怎麼看加權指數 K 線？", rows: [
    "紅 K＝收盤比開盤高、綠 K＝比開盤低；四條線是 5／10／20／60 日均線",
    "下方副圖可以切換 KD、RSI、MACD",
    "滾輪縮放、拖曳平移；滑過看每天的數字"],
    calc: [
    "均線 MA n＝最近 n 個交易日收盤的平均",
    "KD(9,3,3)：RSV＝（收盤 − 9 日最低）÷（9 日最高 − 9 日最低）× 100；K＝前一天 K × 2/3 ＋ RSV × 1/3；D＝前一天 D × 2/3 ＋ K × 1/3",
    "RSI 6／12：最近 n 天的平均漲幅 ÷（平均漲幅＋平均跌幅）× 100，用威爾德平滑",
    "MACD(12,26,9)：DIF＝12 日 EMA − 26 日 EMA；MACD＝DIF 的 9 日 EMA；OSC＝DIF − MACD",
    "量＝當天成交金額（億元）"] },
  dist: { t: "怎麼看漲跌分布？", rows: [
    "每根柱子是一個漲跌幅區間有幾檔股票",
    "柱子集中在右邊＝普漲，集中在左邊＝普跌；兩邊都高＝多空分歧"],
    calc: [
    "只算今天有成交的上市＋上櫃普通股，不含 ETF",
    "區間：跌停、−5% 以下、−5%～−2%、−2%～0、平盤、0～2%、2%～5%、5% 以上（未漲停）、漲停",
    "漲跌停：用前一天收盤（或除權息參考價）算出漲跌停價，收盤碰到就算",
    "滑過看百分比＝該區間檔數 ÷ 總檔數"] },
  inst: { t: "怎麼看三大法人？", rows: [
    "長條往右＝買超、往左＝賣超，長度依金額比例"],
    calc: [
    "證交所公布的上市買賣超金額（官方數字）",
    "外資＝外資及陸資＋外資自營商；自營商＝自行買賣＋避險",
    "合計＝三者加總；單位：億元"] },
  watch: { t: "怎麼看我的自選股？", rows: [
    "在排行、搜尋或個股頁點 ☆，就會加進來；存在這台裝置的瀏覽器"],
    calc: [
    "平均漲跌＝自選股漲跌幅的簡單平均（每檔權重一樣）",
    "外資、投信金額＝今天買賣超股數 × 收盤價（估算，億元）；外資合計＝全部自選股相加",
    "今日最強＝漲跌幅最高的那一檔"] },
  heat: { t: "怎麼看產業熱力圖？", rows: [
    "每個方塊是一個產業：方塊越大＝成交值越大，紅漲綠跌、顏色越深漲跌越大",
    "切到表格可以看更多數字；點產業看成分股"],
    calc: [
    "只算上市＋上櫃普通股，不含 ETF、管理股票、存託憑證",
    "產業漲跌幅＝成分股漲跌幅依成交值加權平均",
    "成交占比＝產業成交值 ÷ 全部普通股成交值",
    "占比變化＝今天占比 − 前一個交易日占比（百分點）",
    "顏色深淺：漲跌幅 0.3%、1%、2%、3% 為分級點"] },
  exdiv: { t: "怎麼看近期除權息？", rows: [
    "今天起即將除權息的股票與 ETF，依日期排序",
    "息＝配現金、權＝配股票、權息＝兩者都有"],
    calc: [
    "股利＝每股現金股利（元）",
    "配股＝每 1 張（1,000 股）可以配到幾股",
    "殖利率＝本次每股現金股利 ÷ 最新收盤價（只算這一次，不是全年）",
    "資料來源：證交所、櫃買中心的除權除息預告"] },
  movers: { t: "怎麼看個股排行？", rows: [
    "切換分頁看不同排行，各列前 20 名；點欄位標題可以重新排序，點一列看個股"],
    calc: [
    "只算今天有成交的普通股，不含 ETF",
    "漲幅、跌幅相同時，成交值大的排前面",
    "外資、投信金額＝買賣超股數 × 收盤價（估算，億元）"] },
  headlines: { t: "怎麼看重訊頭條？", rows: [
    "從最新一個發言日（通常是前一天）的重大訊息裡，挑出比較值得注意的公告，例如暫停交易、資安事件、併購、澄清報導、自結損益",
    "同一家公司同一類的公告合併成一列；點一列到個股頁看完整說明與原文",
    "這是公司自己發布的公告，不是新聞報導，也不代表利多或利空"],
    calc: [
    "依主旨關鍵字分類；法說會、子公司取得資產、背書保證、捐贈等例行公告不列為頭條（按「全部」可以看到）",
    "排序：類別權重（交易異動、突發事件、併購合作最高）＋公司成交值排名",
    "重大訊息開放資料只給前一個發言日，上市、上櫃各自取最新一天",
    "資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）"] },
  nightTx: { t: "怎麼看夜盤台指期？", rows: [
    "期交所 15:00～隔天 05:00 的盤後交易，算在下一個交易日",
    "下方小圖：藍紫柱＝夜盤潮差，橘柱＝隔天日盤實際漲跌",
    "兩根同方向＝夜盤有先反映，可以拿來參考隔天開盤，但不保證"],
    calc: [
    "大數字＝近月台指期夜盤收盤；漲跌＝對前一天的結算價",
    "潮差＝夜盤收盤 − 前一個交易日日盤收盤",
    "隔天日盤漲跌＝隔天日盤收盤 − 同一個前一天日盤收盤（兩根用同一個基準，才比得起來）",
    "方向一致次數＝潮差與隔天日盤漲跌同號的次數"] },

  // ---------- 產業資金流 ----------
  flowStream: { t: "怎麼看潮位？", rows: [
    "每張小卡是一個產業，曲線是它近 60 天的資金比重，虛線是它自己的「平常水位」",
    "曲線在虛線上方（紅）＝錢比平常多，下方（綠）＝比平常少",
    "右上角＝現在比平常多或少幾 %；左邊是最近 5 天的狀態：",
    "↑ 升溫中＝比平常熱、還在升；↘ 開始降溫＝比平常熱、但開始下降",
    "↗ 開始回暖＝比平常冷、但開始回升；↓ 持續降溫＝比平常冷、還在下降",
    "每個產業只跟自己比，小產業的錢突然湧進來一樣看得到",
    "依潮位由高到低排；滑過看每天的數字，點卡片看成分股"],
    calc: [
    "比重＝產業成交值 ÷ 全部普通股成交值（成交值＝收盤價 × 成交量，估算）",
    "曲線＝5 日平均比重，去掉單日的雜訊",
    "平常水位＝近 60 個交易日比重的平均",
    "潮位＝近 5 日平均比重 ÷ 平常水位 − 1",
    "熱或冷＝潮位是正還是負；升或降＝今天的潮位比 5 個交易日前高還是低；差距不到 3 個百分點算持平",
    "只列平常比重 0.4% 以上的產業，太小的產業比重跳動太大"] },
  flowShift: { t: "怎麼看湧入・流出？", rows: [
    "資金湧入＝比重變大的產業，代表錢正在移過去；流出則相反",
    "小曲線是近 25 天的比重，一路往上爬＝不是一天的偶然"],
    calc: [
    "比重＝產業成交值 ÷ 全部普通股成交值",
    "變化＝近 5 日平均比重 − 之前 20 日平均比重（百分點 pp）",
    "例：5.0% → 6.2% 是 +1.2 pp",
    "只列比重 0.3% 以上的產業"] },
  flowInst: { t: "怎麼看法人潮汐表？", rows: [
    "每一列是一個產業，每一格是一天的法人買賣超金額",
    "紅＝買進、綠＝賣出，顏色越深金額越大；一整排同色＝持續布局或撤出",
    "切換外資、投信，看兩邊是不是同一個方向"],
    calc: [
    "每格＝產業內每檔股票當天買賣超股數 × 當天收盤價，再加總（估算，億元）",
    "顏色以全部格子金額的第 95 百分位當最深色，避免一格特大值讓其他格都變淡",
    "列出 20 日合計（絕對值）最大的 14 個產業"] },

  // ---------- 法人動向 ----------
  futOI: { t: "怎麼看期貨籌碼？", rows: [
    "外資的台指期淨部位常被當成大方向的參考",
    "看「變化」比看絕對值重要：空單突然大增、或空單回補，比較有訊號意義",
    "小台散戶多空比：散戶偏多過頭時常是反指標",
    "P/C 比高常解讀成下檔支撐較強"],
    calc: [
    "淨未平倉＝多方未平倉口數 − 空方未平倉口數（期交所公布的三大法人台指期）",
    "比前一天＝今天淨未平倉 − 前一個交易日",
    "散戶多空比＝−（三大法人小台淨未平倉）÷ 小台全市場未平倉 × 100%；把法人以外的都當成散戶，是推估值",
    "P/C 比＝賣權 ÷ 買權 × 100%，分成未平倉與成交量兩種"] },
  instStreak: { t: "怎麼看籌碼條碼？", rows: [
    "每一列是一檔股票，右邊 20 根細條是近 20 個交易日",
    "紅條＝那天法人買超、綠條＝賣超，顏色越深張數越多",
    "一整排紅色＝法人持續布局"],
    calc: [
    "連續＝從最新一天往回數，連續買超（或賣超）的天數；某天剛好 0 張就中斷",
    "只列連續 2 天以上，依連續天數、再依 20 日金額排序",
    "20 日累計＝近 20 日買賣超張數合計 × 1,000 股 × 最新收盤（估算，億元）"] },
  instTrend: { t: "怎麼看三大法人 20 日走勢？", rows: [
    "每根柱子是一天：往上＝買超、往下＝賣超，三種顏色是外資、投信、自營商",
    "圓點是三大法人合計"],
    calc: [
    "證交所公布的上市買賣超金額（官方數字，億元）",
    "下方數字＝各法人近 20 個交易日買賣超相加"] },
  instFlow: { t: "怎麼看雙潮匯流？", rows: [
    "每個圓點是一檔股票：往右＝外資買越多、往上＝投信買越多",
    "右上角「雙潮匯流」＝外資、投信同時買超，籌碼最一致",
    "左下角「雙潮退潮」＝兩邊同時賣；另外兩角＝看法分歧",
    "可切換今日、近 5 日、近 20 日；點圓點看個股"],
    calc: [
    "今日金額＝今天買賣超張數 × 1,000 股 × 收盤價（估算，億元）",
    "近 5／20 日＝累計張數 × 1,000 股 × 最新收盤",
    "兩軸是對數刻度：小金額也看得到，大金額不會把其他點擠成一團",
    "圓點大小＝今日成交值；只畫金額最大的 280 檔，四個角落的檔數則是全部股票"] },
  instRank: { t: "怎麼看法人累計排行？", rows: [
    "近 5 或 20 個交易日，外資或投信累計買最多（或賣最多）的股票"],
    calc: [
    "累計張數＝期間內每天買賣超張數相加",
    "金額＝累計張數 × 1,000 股 × 最新收盤（估算，億元），依金額排序",
    "連續＝從最新一天往回數連續同方向的天數"] },

  // ---------- 融資融券 ----------
  mgOverview: { t: "怎麼看資券總覽？", rows: [
    "上半部是融資餘額走勢，下半部是融券餘額",
    "融資一路增加＝散戶越借越多；融券增加＝放空的人變多"],
    calc: [
    "融資餘額（億元）、融券餘額（張）都是上市＋上櫃合計",
    "較前日＝今天 − 前一個交易日；20 日融資變化＝今天 − 第一天",
    "增／減家數＝今天融資餘額比前一天多（少）的股票檔數"] },
  thermo: { t: "怎麼看散戶溫度計？", rows: [
    "每支溫度計是一檔股票，溫度越高＝散戶借錢買得越多，籌碼越不穩",
    "下跌時容易出現斷頭賣壓；60% 以上會變紅發熱"],
    calc: [
    "溫度＝融資使用率＝融資餘額 ÷ 融資限額",
    "融資暴增＝今天融資增加張數 ÷ 前一天融資餘額",
    "使用率排行只列融資 300 張以上；暴增排行只列前一天融資 300 張以上，避免冷門股亂跳"] },
  mgRank: { t: "怎麼看融資增減排行？", rows: [
    "今天融資增加（或減少）最多的股票"],
    calc: [
    "增減＝今天融資餘額 − 前一個交易日（張）",
    "增減比＝增減 ÷ 前一天融資餘額；前一天是 0 就顯示「新增」"] },
  shortRank: { t: "怎麼看融券增減排行？", rows: [
    "今天融券增加（或減少）最多的股票；融券增加＝放空的人變多"],
    calc: [
    "增減＝今天融券餘額 − 前一個交易日（張）",
    "券資比＝融券餘額 ÷ 融資餘額"] },
  ssrRank: { t: "什麼是券資比？", rows: [
    "越高＝放空的人相對越多",
    "空單之後要買回來回補，股價上漲時可能出現「軋空」，漲得更急",
    "但也可能代表很多人看壞，要搭配股價走勢看"],
    calc: [
    "券資比＝融券餘額 ÷ 融資餘額 × 100%",
    "只列融資 500 張以上、而且有融券的股票"] },

  // ---------- 大戶持股 ----------
  hdPulse: { t: "怎麼看本週大戶動態？", rows: [
    "整個市場這一週的籌碼體檢（集保每週公布一次）",
    "大戶變多、股東人數變少＝籌碼從散戶流向大戶，通常比較穩"],
    calc: [
    "千張大戶平均持股＝每檔普通股千張大戶比例的簡單平均",
    "大戶比例增／減＝千張大戶比例比上週高（低）的檔數",
    "籌碼集中股＝千張大戶比例增加、而且股東人數減少的檔數",
    "全市場股東人次＝每檔股東人數相加；同一個人持有多檔會重複算"] },
  tide: { t: "怎麼看大戶潮位？", rows: [
    "每個水箱是一檔股票，水位＝千張大戶合計的持股比例；虛線是上週的水位",
    "「漲潮」＝本週大戶比例增加最多，「退潮」＝減少最多，「最集中」＝比例最高"],
    calc: [
    "千張大戶比例＝持股 1,000 張以上的股東合計股數 ÷ 集保總股數",
    "週變化＝本週比例 − 上週比例（百分點）",
    "只列股東 1,000 人以上的股票，避免冷門股的比例亂跳"] },
  concRank: { t: "怎麼看籌碼集中排行？", rows: [
    "股票從很多散戶手上，集中到少數大戶手上"],
    calc: [
    "條件：千張大戶比例比上週增加，而且股東人數比上週減少",
    "依大戶比例增加的百分點排序；只列股東 500 人以上",
    "散戶比例＝持股 50 張以下的股東合計股數 ÷ 集保總股數"] },
  holdersRank: { t: "怎麼看股東人數變化？", rows: [
    "股東人數減少＝股票集中到比較少人手上；增加＝散戶進場、籌碼變分散"],
    calc: [
    "變化率＝（本週股東人數 − 上週）÷ 上週",
    "依變化率排序；只列股東 500 人以上"] },

  // ---------- 規則選股 ----------
  scrBuilder: { t: "怎麼用規則選股？", rows: [
    "每一條條件＝欄位＋比較方式＋數值，所有條件都要符合",
    "上方範本可以一鍵套用，再自己增減條件",
    "可以把組好的條件存成自己的策略，下次直接用",
    "預設只篩普通股，勾「包含 ETF」會把 ETF 一起算進來"],
    calc: [
    "本站自己算的欄位（例如法人集中度、周轉率、潮位），選了之後條件下方會出現算法",
    "法人金額都是買賣超股數 × 收盤價的估算值"] },
  scrFunnel: { t: "怎麼看潮汐篩網？", rows: [
    "從全部股票開始，每加一道條件，水位就往下降一層",
    "某一層一下子掉很多＝那個條件最嚴格，想多看幾檔可以先放寬它"],
    calc: [
    "每一層的數字＝依序套用到這一條為止，還剩幾檔"] },
  scrResults: { t: "怎麼看選股結果？", rows: [
    "列出符合全部條件的股票，條件用到的欄位會自動加到表格裡",
    "點欄位標題排序、點一列看個股；可以匯出 CSV"],
    calc: [
    "所有數字都是最新一個交易日盤後的資料；大戶持股是最近一週的集保資料"] },

  // ---------- 個股頁 ----------
  stkKline: { t: "怎麼看個股 K 線？", rows: [
    "紅 K＝收盤比開盤高、綠 K＝比開盤低；黃、紫、藍線是 5／20／60 日均線",
    "「息／權」小標＝除權息日；這裡是原始價格，所以那天會有往下的缺口，不是真的大跌",
    "分價量：右側橫條是各價位累積的成交量，最長那條常被當成支撐或壓力（現價下方偏青、上方偏橘）",
    "滾輪縮放、拖曳平移、雙擊還原；滑過看每天的數字"],
    calc: [
    "均線 MA n＝最近 n 個交易日收盤的平均",
    "KD(9,3,3)：RSV＝（收盤 − 9 日最低）÷（9 日最高 − 9 日最低）× 100；K＝前一天 K × 2/3 ＋ RSV × 1/3；D＝前一天 D × 2/3 ＋ K × 1/3",
    "MACD(12,26,9)：DIF＝12 日 EMA − 26 日 EMA；DEA＝DIF 的 9 日 EMA；柱子＝DIF − DEA",
    "RSI(14)：最近 14 天的平均漲幅 ÷（平均漲幅＋平均跌幅）× 100，用威爾德平滑",
    "法人副圖：藍紫＝外資、青＝投信的每日買賣超；融資副圖＝每日融資餘額",
    "分價量：把畫面上這段期間每天的成交量，平均分到當天最高～最低之間的價位格子，再全部相加"] },
  stkInfo: { t: "怎麼看行情重點？", rows: [
    "這檔股票今天的量價，以及跟市場、產業比起來的位置"],
    calc: [
    "均量倍數＝今天成交量 ÷ 前 20 個交易日的平均量（不含今天）",
    "成交值排名＝在全部普通股裡的名次（ETF 則是在 ETF 裡排）",
    "本益比、殖利率、淨值比＝交易所公布的數字",
    "產業漲跌＝同產業成分股漲跌幅依成交值加權平均",
    "區間漲跌＝今天收盤 ÷ n 個交易日前的收盤 − 1；原始價格，未還原除權息",
    "最高、最低＝本站收集到的這段期間"] },
  stkFund: { t: "怎麼看營收與獲利？", rows: [
    "柱子是近 13 個月的月營收，第一根是去年同月，方便比較",
    "表格是近 5 季的單季 EPS 與三率；金融業沒有毛利率、營益率"],
    calc: [
    "年增＝本月營收 ÷ 去年同月 − 1；月增＝本月 ÷ 上月 − 1",
    "累計年增＝今年 1 月到本月合計 ÷ 去年同期合計 − 1",
    "創 12 個月新高＝本月營收是近 12 個月裡最高",
    "單季＝本季累計數 − 上一季累計數（財報是累計公布的）",
    "毛利率＝毛利 ÷ 營收；營益率＝營業利益 ÷ 營收；淨利率＝歸屬母公司淨利 ÷ 營收",
    "近四季 EPS＝最近 4 季單季 EPS 相加；EPS 年增＝本季 ÷ 去年同季 − 1（去年同季要大於 0）",
    "三率三升＝毛利率、營益率、淨利率都比上一季高"] },
  stkChips: { t: "怎麼看法人籌碼？", rows: [
    "上方是外資、投信近 20 天的籌碼條碼：紅＝買超、綠＝賣超",
    "下方表格是最近 10 天每天的買賣超張數"],
    calc: [
    "連續＝從最新一天往回數，連續買超（或賣超）的天數",
    "5 日、20 日金額＝累計買賣超張數 × 1,000 股 × 最新收盤（估算，億元）",
    "張數＝交易所公布的買賣超股數 ÷ 1,000"] },
  stkMargin: { t: "怎麼看融資融券？", rows: [
    "溫度計就是散戶溫度：越高代表散戶借錢買得越多"],
    calc: [
    "增減＝今天餘額 − 前一個交易日（張）",
    "券資比＝融券餘額 ÷ 融資餘額",
    "融資使用率＝融資餘額 ÷ 融資限額"] },
  stkHolders: { t: "怎麼看大戶持股？", rows: [
    "集保每週公布的股權分散表：每一列是一個持股級距",
    "長條＝這個級距的人合計持有多少比例，右邊是人數"],
    calc: [
    "各級距比例＝該級距合計股數 ÷ 集保總股數",
    "千張大戶＝持股 1,000 張以上；400 張以上＝持股 400 張以上的級距合計；散戶＝50 張以下",
    "變化＝本週 − 上週（比例是百分點，人數是人）"] },
  stkScreens: { t: "怎麼看符合的選股條件？", rows: [
    "用選股頁的範本和你存的策略，逐條檢查這檔股票",
    "✓＝符合、✗＝不符合，下面小字是目前的數值"],
    calc: [
    "右上角 3 / 5＝這組條件裡符合了幾條；全部符合才算「符合」"] },

  // ---------- 我的持股 ----------
  pfMv: { t: "持股市值怎麼算？", rows: [
    "依最新收盤價計算你還持有的部位"],
    calc: [
    "持股市值＝每檔收盤價 × 持有股數，再相加",
    "投入成本＝還持有的那幾筆買進：價格 × 股數＋分攤的買進手續費"] },
  pfPnl: { t: "未實現損益怎麼算？", rows: [
    "如果今天用收盤價全部賣掉，大約會賺賠多少"],
    calc: [
    "未實現損益＝市值 − 預估賣出手續費 − 預估證交稅 − 投入成本",
    "報酬率＝未實現損益 ÷ 投入成本",
    "手續費與稅率依「費用設定」；已實現損益是已經賣出的部分，依先進先出計算"] },
  pfDay: { t: "今日損益怎麼算？", rows: [
    "持股今天一天的漲跌，換算成金額"],
    calc: [
    "今日損益＝每檔今天的漲跌價 × 持有股數，再相加",
    "百分比＝今日損益 ÷ 昨天收盤時的市值（今天市值 − 今日損益）"] },
  pfCalendar: { t: "怎麼看潮汐日曆？", rows: [
    "每一格是一天的持股損益：紅＝賺、綠＝賠，顏色越深金額越大",
    "最右邊一欄是那一週的合計；本月賺最多的那天標「大潮」，賠最多的標「退潮」"],
    calc: [
    "當天損益＝今天收盤市值＋當天賣出所得 − 當天買進金額 − 前一天收盤市值",
    "買進金額含手續費，賣出所得已扣手續費與證交稅",
    "當天報酬率＝當天損益 ÷（前一天市值＋當天買進金額）",
    "週、月的報酬率＝每天報酬率連乘，所以中途加碼不會被當成獲利",
    "原始價格未還原除權息，除息日的損益不含股利"] },
  pfCurve: { t: "怎麼看資產與報酬？", rows: [
    "報酬率：對照同一段時間的加權指數，看自己有沒有贏大盤",
    "資產走勢：持股市值和投入成本的變化；累計損益：未實現損益每天的變化"],
    calc: [
    "我的報酬率＝時間加權：每天報酬率（算法同潮汐日曆）連乘起來，像基金淨值",
    "加權指數＝從你第一天有持股的前一個交易日收盤起算",
    "投入成本＝還持有部位的買進金額（含手續費）",
    "這裡的未實現損益＝市值 − 投入成本，沒有扣預估的賣出費用"] },
  pfAlloc: { t: "怎麼看資產配置？", rows: [
    "看錢是不是太集中在某個產業或某一檔"],
    calc: [
    "產業占比＝該產業持股市值 ÷ 總市值；超過 5 個產業時，第 5 名以後合併成「其他」",
    "個股占比＝該檔市值 ÷ 總市值，列出前 8 檔"] },
  pfNotes: { t: "怎麼看持股動態？", rows: [
    "把今天跟你持股有關的事整理出來，是事實不是建議"],
    calc: [
    "外資：買賣超金額 0.5 億以上的前 3 檔；投信：0.3 億以上的前 2 檔（股數 × 收盤估算）",
    "成本：現價低於均價最多的前 3 檔",
    "股利：下一次除息預計可領＝除息日前一天持有的股數 × 每股現金股利",
    "集中度：最大產業占總市值 60% 以上時提醒",
    "另外也會列出漲跌停、處置股、注意股與該補登的配股"] },
  pfEvents: { t: "怎麼看持股近期事件？", rows: [
    "把你持股接下來會發生、和最近發生的事排成時間軸，不用一檔一檔去查",
    "「接下來」由近到遠，「最近」是過去 14 天，由新到舊；點股票名稱看個股",
    "上方的按鈕可以只看某一類事件"],
    calc: [
    "除權息：證交所、櫃買中心除權除息預告表；金額還沒公告時標示「待公告」",
    "股利公告：上市公司近 120 天的董事會股利決議（現金＝盈餘＋公積發放的現金，元／股）",
    "法說會：重大訊息裡的法人說明會公告（符合條款第 12 款），解析日期、時間、地點",
    "股東會：證交所、櫃買中心股東會公告",
    "處置、注意股：證交所、櫃買中心公布的處置期間與注意交易資訊",
    "重大訊息：最近一個發言日的重大訊息主旨；完整內容在個股頁的「重大訊息」",
    "資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）"] },
  stkAnn: { t: "怎麼看重大訊息？", rows: [
    "上方是這檔接下來的事件（除權息、法說會、股東會、處置）",
    "下方是公司在公開資訊觀測站發布的重大訊息，點一則展開說明，再點連結看原文"],
    calc: [
    "重大訊息的開放資料每天只給前一個發言日，本站從 2026/12/15 開始每天累積，最多列出最近 40 則",
    "說明欄過長時只保留前 800 字，完整內容以公開資訊觀測站為準",
    "資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）"] },
  stkPosts: { t: "怎麼看 888 文章？", rows: [
    "方格子「888機器人」沙龍裡提到這檔股票的文章，點標題到方格子閱讀",
    "付費文章需要訂閱沙龍才能看全文"],
    calc: [
    "文章裡寫「名稱（代號）」、標題出現股票名稱，或文章標籤是股票名稱，就算提到這檔",
    "每天盤後更新，最多列出最近 12 篇"] },
  pfTable: { t: "怎麼看持股明細？", rows: [
    "每檔持股一列；點欄位標題排序，點一列管理買賣紀錄"],
    calc: [
    "均價＝投入成本 ÷ 持有股數（成本含買進手續費）",
    "未實現損益＝市值 − 預估賣出手續費 − 預估證交稅 − 投入成本；報酬率＝÷ 投入成本",
    "現金股利＝每次除息日前一天持有的股數 × 每股現金股利（稅前，近 3 年）",
    "占比＝該檔市值 ÷ 總市值",
    "外資、投信＝今天買賣超股數 × 收盤價（估算，億元）"] },

  // ---------- 交易日誌 ----------
  jnKpis: { t: "怎麼看交易成績單？", rows: [
    "只算已經賣出的部分；手續費與證交稅依「費用設定」扣除"],
    calc: [
    "賣出時依「先進先出」扣掉最早買進的那幾筆；同一天先買後賣算當沖，先對當天的買進",
    "已實現損益＝賣出金額 − 賣出手續費 − 證交稅 − 對應買進成本（含買進手續費）",
    "勝率＝賺錢的賣出筆數 ÷ 全部賣出筆數",
    "盈虧比＝平均每筆賺的 ÷ 平均每筆賠的；大於 1 代表賺的時候賺得比賠的時候多",
    "平均持有＝每段買賣持有的天數，依股數加權平均",
    "照計畫比例＝有填「有沒有照計畫」的賣出裡，照計畫的占多少",
    "已領現金股利＝每次除息日前一天持有的股數 × 每股現金股利（稅前，含已賣出的部位）"] },
  jnList: { t: "怎麼看買賣紀錄？", rows: [
    "每一筆買進、賣出，加上當時記下的理由、停損停利與心得",
    "可以只看買進、只看賣出，或只看有寫心得的紀錄；點鉛筆編輯"],
    calc: [
    "賣出的損益依先進先出計算，已扣手續費與證交稅（依費用設定）",
    "持有天數＝賣出日 − 對應買進日"] },
  jnReview: { t: "怎麼用潮汐復盤？", rows: [
    "把賣出的成績依「有沒有照計畫」「買進時的策略標籤」「賣出原因」分組比較",
    "例：照計畫的勝率明顯比較高，就代表守紀律對你有用",
    "例：「題材消息」標籤一直賠，可能代表這種做法不適合你"],
    calc: [
    "每組的勝率＝組內賺錢筆數 ÷ 組內筆數；報酬率＝組內損益合計 ÷ 組內買進成本合計"] },

  // ---------- 我的空間 ----------
  track: { t: "怎麼用個股追蹤卡？", rows: [
    "每張卡追蹤一檔股票：近 60 日走勢、法人籌碼、大戶持股",
    "在上方輸入代號或名稱新增；個股頁的「追蹤」按鈕也能加",
    "點卡片打開個股完整頁"] },
};
const HELP_SKIP_MOUNT = new Set(["radar"]); // 雷達的 ? 在它自己的版面裡
let helpPinned = null;
const helpHtml = (id) => { const h = HELP[id]; return `<div class="tt-help"><div class="tt-title">${esc(h.t)}</div><ul>${h.rows.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>${h.calc ? `<div class="tt-help-h">怎麼算</div><ul class="calc">${h.calc.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}</div>`; };
// 沒有標題列的卡片（重點數據、持股總覽各格、市場脈搏）直接在畫面裡放這顆按鈕
const helpBtn = (id) => `<button class="info-btn help-btn" type="button" data-help="${id}" aria-label="${esc(HELP[id].t)}">?</button>`;
function mountHelp() {
  Object.keys(HELP).forEach((id) => {
    if (HELP_SKIP_MOUNT.has(id) || !MODULES[id]) return;
    const title = $(`.module[data-id="${id}"] .card-title`);
    if (!title || title.querySelector(".help-btn")) return;
    title.insertAdjacentHTML("beforeend", `<button class="info-btn help-btn" type="button" data-help="${id}" aria-label="${esc(HELP[id].t)}">?</button>`);
  });
}
function showHelpAt(btn) {
  const r = btn.getBoundingClientRect();
  showTip(helpHtml(btn.dataset.help), r.left, r.bottom - 8);
}
document.addEventListener("mouseover", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-help]");
  if (b && !helpPinned) showHelpAt(b);
});
document.addEventListener("mouseout", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-help]");
  if (b && !helpPinned && !b.contains(e.relatedTarget)) hideTip();
});
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-help]");
  if (b) {
    e.preventDefault(); e.stopPropagation();
    if (helpPinned === b) { helpPinned = null; hideTip(); return; }
    helpPinned = b; b.classList.add("on"); showHelpAt(b);
    return;
  }
  if (helpPinned) { helpPinned.classList.remove("on"); helpPinned = null; hideTip(); }
}, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && helpPinned) { helpPinned.classList.remove("on"); helpPinned = null; hideTip(); } });
window.addEventListener("scroll", () => { if (helpPinned) { helpPinned.classList.remove("on"); helpPinned = null; hideTip(); } }, { passive: true });
mountHelp();

// ==========================================================================
// 處置股、注意股（data/alerts.json）與已領現金股利（data/dividends.json）
// ==========================================================================
let alertsPromise = null, dividendsPromise = null;
function loadAlerts() {
  if (!alertsPromise) alertsPromise = fetch("data/alerts.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.alerts = j ? { date: j.date, disposal: new Map(Object.entries(j.disposal || {})), notice: new Map(Object.entries(j.notice || {})) } : null;
    return state.alerts;
  });
  return alertsPromise;
}
function loadDividends() {
  if (!dividendsPromise) dividendsPromise = fetch("data/dividends.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.dividends = j ? { since: j.since, map: new Map(Object.entries(j.stocks || {})), bonus: new Map(Object.entries(j.bonus || {})) } : { since: null, map: new Map(), bonus: new Map() };
    return state.dividends;
  });
  return dividendsPromise;
}
// 處置狀態：處置中（今天在期間內）或即將處置（還沒開始）
function disposalOf(code) {
  const x = state.alerts?.disposal.get(code);
  if (!x) return null;
  const today = exToday();
  if (x.e < today) return null;
  return { ...x, active: x.s <= today };
}
const noticeOf = (code) => (state.alerts?.date === state.market?.date ? state.alerts.notice.get(code) || null : null);
function alertBadges(code, compact = false) {
  const d = disposalOf(code), n = noticeOf(code);
  let html = "";
  if (d) {
    const txt = d.active ? `處置中${compact ? "" : `・至 ${md(d.e)}`}` : `${md(d.s)} 起處置`;
    html += `<span class="alert-badge dispose" title="${esc(`${d.m}（${d.why}）${md(d.s)}～${md(d.e)}：約每 2 分鐘撮合一次，買賣要先收足款券`)}">${txt}</span>`;
  }
  if (n) html += `<span class="alert-badge notice" title="${esc(`${md(state.alerts.date)} 公布注意：${n}`)}">注意股</span>`;
  return html;
}

// 一檔持股已領（已除息）與預計領取的現金股利：只算除息日在買進日之後的那幾次
function dividendsOf(h) {
  const list = state.dividends?.map.get(h.code) || [];
  let got = 0, times = 0;
  for (const [d, cash] of list) {
    if (d > state.market.date) continue;
    const sh = heldBefore(h, d);
    if (sh > 0) { got += sh * cash; times++; }
  }
  const nx = nextExdiv(h.code);
  const nextAmt = nx && nx.cash > 0 ? heldBefore(h, nx.d) * nx.cash : 0;
  return { got, times, next: nextAmt > 0 ? { d: nx.d, amt: nextAmt, cash: nx.cash } : null };
}

// ==========================================================================
// 交易日誌（#/journal）：所有買賣紀錄＋理由與心得，加上已實現損益的復盤統計
// 資料就是「我的持股」的買進／賣出紀錄，存在同一個 localStorage（ts-portfolio）
// ==========================================================================
const jnUI = { side: "all" };
function jnData() {
  const entries = [], closed = [];
  let realized = 0, divs = 0;
  for (const h of portfolio) {
    const lg = pfLedger(h), s = stockOf(h.code), name = s?.name || h.name || h.code;
    closed.push(...lg.closed.map((c) => ({ ...c, tags: h.lots.find((l) => l.id === c.buyId)?.tags || [] })));
    realized += lg.realized;
    if (state.dividends) divs += dividendsOf(h).got;
    for (const l of h.lots) entries.push({ side: "buy", h, name, rec: l });
    for (const x of h.sells || []) entries.push({ side: "sell", h, name, rec: x, r: lg.sellSum.get(x.id) });
  }
  entries.sort((a, b) => (a.rec.date < b.rec.date ? 1 : a.rec.date > b.rec.date ? -1 : a.side === "sell" ? -1 : 1));
  const sells = entries.filter((e) => e.side === "sell" && e.r);
  return { entries, closed, sells, realized, divs };
}
function renderJournal() {
  if (!state.market || !$("#jnKpisBody")) return;
  const { entries, closed, sells, realized, divs } = jnData();
  if (!entries.length) {
    const none = `<p class="faint pf-none">還沒有任何交易紀錄。到「我的持股」<button class="linkish" data-pf-add>新增一筆買進</button>，賣出時記下原因，這裡就會幫你復盤。</p>`;
    ["jnKpisBody", "jnListBody", "jnReviewBody"].forEach((id) => { $(`#${id}`).innerHTML = none; });
    return;
  }
  // ---- 總覽 ----
  const wins = sells.filter((e) => e.r.pnl > 0), losses = sells.filter((e) => e.r.pnl < 0);
  const avgWin = wins.length ? wins.reduce((a, e) => a + e.r.pnl, 0) / wins.length : null;
  const avgLoss = losses.length ? losses.reduce((a, e) => a + e.r.pnl, 0) / losses.length : null;
  const sh = closed.reduce((a, c) => a + (c.days != null ? c.shares : 0), 0);
  const avgDays = sh ? closed.reduce((a, c) => a + (c.days ?? 0) * c.shares, 0) / sh : null;
  const planned = sells.filter((e) => e.rec.plan), onPlan = planned.filter((e) => e.rec.plan === "是");
  const kpi = (label, val, sub = "") => `<div class="jn-kpi"><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ""}</div>`;
  $("#jnKpisBody").innerHTML = `<div class="jn-kpis">
    ${kpi("已實現損益", `<span class="${dirOf(realized)}">${arrow(realized)} ${money(realized)}</span>`, `${sells.length} 筆賣出 · ${fees.on ? "已扣手續費與稅" : "未扣手續費與稅"}`)}
    ${kpi("勝率", sells.length ? `${fmt((wins.length / sells.length) * 100, 0)}%` : "—", `賺 ${wins.length} 筆・賠 ${losses.length} 筆`)}
    ${kpi("盈虧比", avgWin != null && avgLoss ? `${fmt(avgWin / Math.abs(avgLoss), 2)}` : "—", `平均賺 ${avgWin != null ? money(avgWin) : "—"}・平均賠 ${avgLoss != null ? money(avgLoss) : "—"}`)}
    ${kpi("平均持有", avgDays != null ? `${fmt(avgDays, 0)} 天` : "—", "依股數加權")}
    ${kpi("照計畫比例", planned.length ? `${fmt((onPlan.length / planned.length) * 100, 0)}%` : "—", planned.length ? `${onPlan.length} / ${planned.length} 筆有填` : "賣出時填「有沒有照計畫」")}
    ${kpi("已領現金股利", state.dividends ? `<span class="div-amt">${money(divs)}</span>` : "—", "稅前，含已賣出的部位")}
  </div>`;
  // ---- 紀錄列表 ----
  const shown = entries.filter((e) => jnUI.side === "all" || (jnUI.side === "note" ? e.rec.reason || e.rec.lesson : e.side === jnUI.side)).slice(0, 150);
  $("#jnListBody").innerHTML = shown.length ? `<ol class="jn-list">${shown.map((e) => {
    const x = e.rec, buy = e.side === "buy";
    const pnl = !buy && e.r ? e.r.pnl : null;
    return `<li class="jn-item ${e.side}">
      <div class="jn-date"><b>${md(x.date)}</b><small>${x.date.slice(0, 4)}</small></div>
      <div class="jn-body">
        <div class="jn-head"><span class="jn-side ${e.side}">${buy ? (x.bonus ? "配股" : "買進") : "賣出"}</span>
          <button class="linkish jn-stock" data-jn-open="${esc(e.h.code)}">${esc(e.name)} <span class="faint">${esc(e.h.code)}</span></button>
          <span class="mono">${x.bonus ? "" : `${fmt(x.price, 2)} × `}${fmtShares(x.shares)}</span>
          ${pnl != null ? `<span class="jn-pnl ${dirOf(pnl)}">${arrow(pnl)} ${money(pnl)}${e.r.pct != null ? `（${signed(e.r.pct)}%）` : ""}${e.r.days != null ? ` · 持有 ${fmt(e.r.days, 0)} 天` : ""}</span>` : ""}
        </div>
        ${buy ? jnBuyLine(x) : jnSellLine(x)}
        ${x.note ? `<span class="faint jn-note">${esc(x.note)}</span>` : ""}
      </div>
      <button class="icon-btn sm" data-jn-edit="${e.side}|${esc(e.h.code)}|${x.id}" title="編輯紀錄與日誌" aria-label="編輯這筆紀錄"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
    </li>`;
  }).join("")}</ol>` : `<p class="faint">沒有符合的紀錄</p>`;
  // ---- 潮汐復盤 ----
  if (!sells.length) {
    $("#jnReviewBody").innerHTML = `<div class="hd-wait"><b>賣出幾筆之後，這裡會開始復盤</b><span class="faint">買進時標上策略、賣出時記下原因和有沒有照計畫，就能看出哪種做法最適合你。</span></div>`;
    return;
  }
  const group = (rows, keyOf) => {
    const m = new Map();
    for (const r of rows) for (const k of [].concat(keyOf(r))) {
      if (!k) continue;
      const g = m.get(k) || { k, n: 0, win: 0, pnl: 0, cost: 0 };
      g.n++; g.pnl += r.pnl; g.cost += r.cost; if (r.pnl > 0) g.win++;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.pnl - a.pnl);
  };
  // 策略標籤：用每一段（買進批次對到賣出）的損益
  const byTag = group(closed.map((c) => ({ pnl: c.pnl, cost: c.buyPrice * c.shares, tags: c.tags.length ? c.tags : ["沒標"] })), (r) => r.tags);
  const bySell = (keyOf) => group(sells.map((e) => ({ pnl: e.r.pnl, cost: e.r.cost, e })), (r) => keyOf(r.e));
  const byExit = bySell((e) => e.rec.exit || "沒填");
  const byPlan = bySell((e) => (e.rec.plan === "是" ? "照計畫" : e.rec.plan === "否" ? "計畫外" : "沒填"));
  const maxAbs = Math.max(...[...byTag, ...byExit, ...byPlan].map((g) => Math.abs(g.pnl)), 1);
  const block = (title, rows) => `<div class="jn-rv"><div class="eyebrow">${title}</div>${rows.map((g) => `<div class="jn-rv-row">
      <span class="jn-rv-k">${esc(g.k)}</span>
      <span class="jn-rv-bar"><i class="${g.pnl >= 0 ? "up" : "down"}" style="width:${Math.max(3, (Math.abs(g.pnl) / maxAbs) * 100).toFixed(1)}%"></i></span>
      <span class="jn-rv-v ${dirOf(g.pnl)}">${money(g.pnl)}</span>
      <span class="jn-rv-s faint">${g.n} 筆・勝率 ${fmt((g.win / g.n) * 100, 0)}%${g.cost ? `・${signed((g.pnl / g.cost) * 100)}%` : ""}</span>
    </div>`).join("")}</div>`;
  $("#jnReviewBody").innerHTML = block("照計畫 vs 計畫外", byPlan) + block("依策略標籤（買進時標的）", byTag) + block("依賣出原因", byExit)
    + `<p class="faint chips-foot">損益${fees.on ? "已扣" : "未扣"}手續費與證交稅；策略標籤以每一段「買進批次 → 賣出」計算。</p>`;
}
$("#jnSide").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]"); if (!b) return;
  jnUI.side = b.dataset.v; $$("#jnSide button").forEach((x) => x.setAttribute("aria-pressed", x === b)); renderJournal();
});
$("#jnListBody").addEventListener("click", (e) => {
  const o = e.target.closest("[data-jn-open]");
  if (o) { openHolding(o.dataset.jnOpen); return; }
  const ed = e.target.closest("[data-jn-edit]");
  if (!ed) return;
  const [side, code, id] = ed.dataset.jnEdit.split("|");
  side === "buy" ? openLotForm({ code, lotId: id }) : openSellForm({ code, sellId: id });
});

// ==========================================================================
// 月營收（data/revenue.json）、季報（data/fin.json）、期貨與夜盤（data/futures.json）
// ==========================================================================
let revenuePromise = null, finPromise = null, futuresPromise = null;
const loadJSON = (url, map) => fetch(url, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => (j ? map(j) : null));
function loadRevenue() {
  if (!revenuePromise) revenuePromise = loadJSON("data/revenue.json", (j) => ({ month: j.month, months: j.months,
    map: new Map(Object.entries(j.stocks).map(([k, v]) => [k, Object.fromEntries(j.fields.map((f, i) => [f, v[i]]))])) })).then((x) => (state.revenue = x));
  return revenuePromise;
}
function loadFin() {
  if (!finPromise) finPromise = loadJSON("data/fin.json", (j) => ({ quarters: j.quarters,
    map: new Map(Object.entries(j.stocks).map(([k, rows]) => [k, rows.map((r) => (r ? { rev: r[0], gp: r[1], op: r[2], ni: r[3], eps: r[4] } : null))])) })).then((x) => (state.fin = x));
  return finPromise;
}
function loadFutures() {
  if (!futuresPromise) futuresPromise = loadJSON("data/futures.json", (j) => ({
    rows: j.rows.map(([d, day, night, tx, mx, pcr, ref]) => ({ d,
      day: day && Object.fromEntries(j.day_fields.map((f, i) => [f, day[i]])),
      night: night && Object.fromEntries(j.night_fields.map((f, i) => [f, night[i]])), tx, mx, pcr, ref })) })).then((x) => (state.futures = x));
  return futuresPromise;
}
// 季報衍生數字：q＝0 最新一季、4＝去年同季
const pctOf = (a, b) => (a != null && b ? (a / b) * 100 : null);
function finStats(code) {
  const rows = state.fin?.map.get(code);
  if (!rows?.[0]) return null;
  const m = (r, k) => (r ? pctOf(r[k], r.rev) : null);
  const q0 = rows[0], q1 = rows[1], q4 = rows[4];
  const gm = m(q0, "gp"), om = m(q0, "op"), nm = m(q0, "ni"), gm1 = m(q1, "gp"), om1 = m(q1, "op"), nm1 = m(q1, "ni");
  const ttm = rows.slice(0, 4).every((r) => r?.eps != null) ? rows.slice(0, 4).reduce((a, r) => a + r.eps, 0) : null;
  return { eps: q0.eps, epsYoy: q4?.eps != null && q4.eps > 0 && q0.eps != null ? ((q0.eps - q4.eps) / q4.eps) * 100 : null,
    ttm, gm, om, nm, gmQoQ: gm != null && gm1 != null ? gm - gm1 : null,
    three: gm != null && om != null && nm != null && gm1 != null && om1 != null && nm1 != null ? (gm > gm1 && om > om1 && nm > nm1 ? "是" : "否") : null };
}

// ---------- 夜盤台指期（市場總覽） ----------
function renderNightTx() {
  const box = $("#nightTxBody");
  if (!box) return;
  const f = state.futures;
  if (!f?.rows.length) { box.innerHTML = `<div class="faint">期貨資料尚未產生</div>`; return; }
  const rows = f.rows, last = rows.at(-1);
  // 最新的夜盤：如果最後一列只有夜盤（今天日盤還沒開），就是「昨晚」；否則是最近一個交易日的夜盤
  const nr = [...rows].reverse().find((r) => r.night);
  const dayRef = [...rows].reverse().find((r) => r.day && r.d < nr.d) || null;
  const n = nr.night;
  // 換月（結算日當晚起夜盤是下個月合約）時，要跟「同一個合約」前一天的日盤收盤比，不然會把新舊合約價差算進去
  const sameRef = (r, k, prevC) => (r.ref?.[k] != null ? r.ref[k] : prevC);
  const vsDay = dayRef ? n.c - sameRef(nr, 0, dayRef.day.c) : null;
  const recent = rows.filter((r) => r.night && r.day).slice(-20);
  // 「潮差」：夜盤收盤相對前一個交易日日盤收盤的漲跌；隔天日盤的漲跌則看夜盤說對了沒
  const gaps = rows.map((r, i) => {
    const prev = rows.slice(0, i).reverse().find((x) => x.day);
    return r.night && prev ? { d: r.d, gap: r.night.c - sameRef(r, 0, prev.day.c), next: r.day ? r.day.c - sameRef(r, 1, prev.day.c) : null } : null;
  }).filter(Boolean).slice(-20);
  const max = Math.max(...gaps.flatMap((g) => [Math.abs(g.gap), Math.abs(g.next ?? 0)]), 1);
  const hit = gaps.filter((g) => g.next != null && g.gap && Math.sign(g.gap) === Math.sign(g.next)).length;
  const tot = gaps.filter((g) => g.next != null && g.gap).length;
  box.innerHTML = `<div class="nt-top">
      <div><div class="nt-k">台指期近月 · ${md(nr.d)} 凌晨收盤</div>
        <div class="nt-big ${dirOf(n.chg)}">${fmt(n.c, 0)}</div>
        <div class="nt-chg"><span class="chg-pill ${dirOf(n.chg)}">${arrow(n.chg)} ${signed(n.chg, 0)}（${signed(n.pct)}%）</span><span class="faint">對前一日結算價</span></div></div>
      <div class="nt-side">
        ${vsDay != null ? `<div><span>對 ${md(dayRef.d)} 日盤收盤</span><b class="${dirOf(vsDay)}">${signed(vsDay, 0)} 點</b></div>` : ""}
        <div><span>夜盤高／低</span><b>${fmt(n.h, 0)} / ${fmt(n.l, 0)}</b></div>
        <div><span>夜盤成交量</span><b>${fmt(n.v, 0)} 口</b></div>
      </div></div>
    <div class="nt-chart" role="img" aria-label="近 20 個夜盤的潮差與隔天日盤漲跌">
      ${gaps.map((g) => `<div class="nt-col" data-tip="${md(g.d)}｜夜盤 ${signed(g.gap, 0)} 點${g.next != null ? `・當天日盤 ${signed(g.next, 0)} 點` : "・日盤還沒開"}">
        <i class="nt-n ${g.gap >= 0 ? "up" : "down"}" style="height:${((Math.abs(g.gap) / max) * 50).toFixed(1)}%;${g.gap >= 0 ? "bottom:50%" : "top:50%"}"></i>
        ${g.next != null ? `<i class="nt-d ${g.next >= 0 ? "up" : "down"}" style="height:${((Math.abs(g.next) / max) * 50).toFixed(1)}%;${g.next >= 0 ? "bottom:50%" : "top:50%"}"></i>` : ""}
      </div>`).join("")}
    </div>
    <div class="nt-foot faint"><span><i class="nt-key n"></i>夜盤潮差</span><span><i class="nt-key d"></i>隔天日盤漲跌</span>${tot ? `<span>近 ${tot} 次方向一致 <b>${hit}</b> 次</span>` : ""}</div>`;
  $$(".nt-col", box).forEach((el) => {
    el.addEventListener("mousemove", (e) => showTip(`<div class="tt-title">${el.dataset.tip}</div>`, e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
  });
  $("#nightTxSub").textContent = `期交所盤後交易 15:00～05:00 · 歸屬下一個交易日 · 資料 ${md(last.d)}`;
}

// ---------- 期貨籌碼（法人動向頁） ----------
const futUI = { who: 0 };
function renderFutOI() {
  const box = $("#futOIBody");
  if (!box) return;
  const f = state.futures;
  if (!f?.rows.length) { box.innerHTML = `<div class="faint">期貨資料尚未產生</div>`; return; }
  const rows = f.rows.filter((r) => r.tx).slice(-20);
  if (!rows.length) { box.innerHTML = `<div class="faint">還沒有法人未平倉資料</div>`; return; }
  const last = rows.at(-1), prev = rows.at(-2);
  const names = ["外資", "投信", "自營商"];
  const cur = (r) => r.tx[futUI.who];
  const max = Math.max(...rows.map((r) => Math.abs(cur(r))), 1);
  const retail = (r) => (r.mx && r.mx[1] ? (-r.mx[0] / r.mx[1]) * 100 : null);
  const rt = retail(last), rtPrev = prev ? retail(prev) : null;
  const card = (label, val, sub, cls = "") => `<div class="fo-card"><span>${label}</span><b class="${cls}">${val}</b><small>${sub}</small></div>`;
  const pcr = last.pcr;
  box.innerHTML = `<div class="fo-cards">
      ${names.map((nm, i) => { const v = last.tx[i], d = prev ? v - prev.tx[i] : null;
        return card(`${nm}台指期淨未平倉`, `${signed(v, 0)} 口`, d != null ? `比前一天 ${signed(d, 0)} 口` : "", dirOf(v)); }).join("")}
      ${card("小台散戶多空比", rt != null ? `${signed(rt, 1)}%` : "—", rtPrev != null ? `前一天 ${signed(rtPrev, 1)}%` : "＝ −法人小台淨部位 ÷ 小台未平倉", rt != null ? dirOf(rt) : "")}
      ${pcr ? card("選擇權 P/C 比（未平倉）", `${fmt(pcr[1], 1)}%`, `成交量 P/C ${fmt(pcr[0], 1)}%`) : ""}
    </div>
    <div class="fo-chart-head"><b>${names[futUI.who]}台指期淨未平倉 · 近 ${rows.length} 日</b>
      <div class="seg" role="group" aria-label="法人" id="futWho">${names.map((nm, i) => `<button data-v="${i}" aria-pressed="${i === futUI.who}">${nm}</button>`).join("")}</div></div>
    <div class="fo-bars">${rows.map((r) => { const v = cur(r);
      return `<div class="fo-col" data-tip="${md(r.d)}｜${names[futUI.who]} ${signed(v, 0)} 口${retail(r) != null ? `・散戶多空比 ${signed(retail(r), 1)}%` : ""}">
        <i class="${v >= 0 ? "up" : "down"}" style="height:${((Math.abs(v) / max) * 50).toFixed(1)}%;${v >= 0 ? "bottom:50%" : "top:50%"}"></i></div>`; }).join("")}</div>
    <div class="fo-axis faint"><span>${md(rows[0].d)}</span><span>${md(last.d)}</span></div>
    <p class="faint chips-foot">淨未平倉＝多方未平倉口數 − 空方未平倉口數；正數＝偏多、負數＝偏空。散戶多空比是常見的推估方式：把小台全市場未平倉扣掉三大法人，剩下的當作散戶。</p>`;
  $$(".fo-col", box).forEach((el) => {
    el.addEventListener("mousemove", (e) => showTip(`<div class="tt-title">${el.dataset.tip}</div>`, e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
  });
  $("#futWho").addEventListener("click", (e) => { const b = e.target.closest("button[data-v]"); if (b) { futUI.who = +b.dataset.v; renderFutOI(); } });
  $("#futOISub").textContent = `臺股期貨三大法人、小台與選擇權 · 資料 ${md(last.d)}`;
}

// ---------- 個股頁：營收與獲利 ----------
function renderStkFund(m) {
  const box = $("#stkFundBody");
  if (!box) return;
  if (m.etf) { box.innerHTML = `<div class="faint">ETF 沒有營收與財報</div>`; return; }
  const rv = state.revenue?.map.get(m.code), rows = state.fin?.map.get(m.code), fs = finStats(m.code);
  if (!rv && !rows) { box.innerHTML = `<div class="faint">沒有這檔股票的營收與財報資料</div>`; return; }
  let html = "";
  if (rv) {
    const s = rv.series, max = Math.max(...s.filter((v) => v != null), 1), months = state.revenue.months;
    html += `<div class="fd-head"><div><span class="faint">${months.at(-1).replace("-", "/")} 營收</span><b>${fmt(rv.rev / 1e5, 2)} 億</b></div>
        <div><span class="faint">年增</span><b class="${dirOf(rv.yoy ?? 0)}">${rv.yoy != null ? `${signed(rv.yoy)}%` : "—"}</b></div>
        <div><span class="faint">月增</span><b class="${dirOf(rv.mom ?? 0)}">${rv.mom != null ? `${signed(rv.mom)}%` : "—"}</b></div>
        <div><span class="faint">累計年增</span><b class="${dirOf(rv.cumyoy ?? 0)}">${rv.cumyoy != null ? `${signed(rv.cumyoy)}%` : "—"}</b></div>
        ${rv.high12 ? '<span class="fd-badge">創 12 個月新高</span>' : ""}</div>
      <div class="fd-bars" role="img" aria-label="近 13 個月營收">${s.map((v, i) => `<div class="fd-col${i === s.length - 1 ? " last" : ""}" data-tip="${months[i].replace("-", "/")}｜${v != null ? `${fmt(v / 1e5, 2)} 億` : "沒有資料"}${i === 0 ? "（去年同月）" : ""}">
        <i style="height:${v != null ? ((v / max) * 100).toFixed(1) : 0}%"></i><small>${+months[i].slice(5)}</small></div>`).join("")}</div>`;
  }
  if (rows) {
    const qs = state.fin.quarters;
    const cell = (v, d = 2, unit = "") => (v == null ? '<span class="faint">—</span>' : `${fmt(v, d)}${unit}`);
    html += `<div class="table-wrap"><table class="data compact fd-table"><thead><tr><th class="left">單季</th>${qs.map((q) => `<th>${q.replace("Q", " Q")}</th>`).join("")}</tr></thead><tbody>
      <tr><td class="left">EPS（元）</td>${rows.map((r) => `<td class="${r?.eps != null ? dirOf(r.eps) : ""}">${cell(r?.eps)}</td>`).join("")}</tr>
      <tr><td class="left">毛利率</td>${rows.map((r) => `<td>${cell(r ? pctOf(r.gp, r.rev) : null, 1, "%")}</td>`).join("")}</tr>
      <tr><td class="left">營益率</td>${rows.map((r) => `<td>${cell(r ? pctOf(r.op, r.rev) : null, 1, "%")}</td>`).join("")}</tr>
      <tr><td class="left">淨利率</td>${rows.map((r) => `<td>${cell(r ? pctOf(r.ni, r.rev) : null, 1, "%")}</td>`).join("")}</tr>
    </tbody></table></div>
    <div class="fd-foot">${fs?.ttm != null ? `<span>近四季 EPS <b>${fmt(fs.ttm, 2)}</b> 元</span>` : ""}${fs?.epsYoy != null ? `<span>EPS 年增 <b class="${dirOf(fs.epsYoy)}">${signed(fs.epsYoy, 1)}%</b></span>` : ""}${fs?.three === "是" ? '<span class="fd-badge">三率三升</span>' : ""}</div>`;
  }
  box.innerHTML = html + `<p class="faint chips-foot">月營收、季報來自公開資訊觀測站；單季數字是相鄰兩季累計數相減。金融業沒有毛利、營益率。</p>`;
  $$(".fd-col", box).forEach((el) => {
    el.addEventListener("mousemove", (e) => showTip(`<div class="tt-title">${el.dataset.tip}</div>`, e.clientX, e.clientY));
    el.addEventListener("mouseleave", hideTip);
  });
}

route();
// 進場動畫只播一次，之後移動模組不再重播
setTimeout(() => $$(".reveal").forEach((el) => el.classList.remove("reveal")), 1600);

load();

// ==========================================================================
// 小汐（TideBot 小助手）第一版：不呼叫 AI、不花 token，全部在瀏覽器裡用規則判斷
// 找股票（代號、名稱、簡稱）→ 找意圖（關鍵字）→ 回答站內資料或帶到對應模組
// 「怎麼看」類問題直接用模組的「?」說明（HELP）回答
// ==========================================================================
const XI = { last: null, open: false, busy: false };
const XI_FACE = { happy: "assets/bot/happy.webp", excited: "assets/bot/excited.webp", focused: "assets/bot/focused.webp", confused: "assets/bot/confused.webp" };
const XI_ALIAS = { "積電": "2330", "gg": "2330", "台gg": "2330", "發哥": "2454", "鴻爸": "2317", "大立光": "3008" };
// 個股頁的模組（有提到股票時）
const XI_STOCK_ROUTES = [
  [/k線|走勢|均線|技術|kd|macd|rsi|布林/, "stkKline"],
  [/營收|eps|獲利|財報|毛利|三率/, "stkFund"],
  [/外資|投信|自營|法人|籌碼|買超|賣超/, "stkChips"],
  [/融資|融券|資券|券資/, "stkMargin"],
  [/大戶|集保|股東人數|千張|股權/, "stkHolders"],
  [/重訊|重大訊息|法說|公告|股東會|除息|除權|股利|配息/, "stkAnn"],
  [/文章|888|方格子|沙龍|分析/, "stkPosts"],
  [/本益比|殖利率|淨值比|估值|股價|現價|行情/, "stkInfo"],
  [/選股|條件|符合/, "stkScreens"],
];
// 沒提到股票時，帶到各頁模組（由上往下比對，越具體的放越前面）
const XI_ROUTES = [
  [/頭條|重訊|重大訊息|公告/, "headlines"],
  [/持股.*事件|近期事件|法說會|股東會/, "pfEvents"],
  [/除權|除息|股利|配息/, "exdiv"],
  [/持股|庫存|損益|賺多少|賠多少|未實現/, "pfKpis"],
  [/自選/, "watch"],
  [/日誌|交易紀錄|復盤|成績單|勝率/, "jnKpis"],
  [/夜盤/, "nightTx"],
  [/期貨|未平倉|選擇權|pc比|p\/c/, "futOI"],
  [/雷達/, "radar"],
  [/熱力圖/, "heat"],
  [/資金潮位|潮位|資金流|產業資金/, "flowStream"],
  [/湧入|流出/, "flowShift"],
  [/券資比/, "ssrRank"],
  [/融資|融券|資券|散戶/, "mgOverview"],
  [/大戶|集保|股東人數|千張/, "tide"],
  [/外資|投信|自營|法人|買超|賣超/, "instRank"],
  [/漲最多|跌最多|漲幅|跌幅|排行|成交值|熱門|漲停|跌停/, "movers"],
  [/選股|篩選|策略/, "scrBuilder"],
];
// 常被問到的美股（TideBot 只收台股，認得名字才能好好說明）：[別名…, 名稱, 代號, 交易所, 是否半導體]
const XI_US = [
  [["輝達", "英偉達", "nvidia", "nvda"], "輝達", "NVDA", "那斯達克", true],
  [["蘋果", "apple", "aapl"], "蘋果", "AAPL", "那斯達克", false],
  [["特斯拉", "tesla", "tsla"], "特斯拉", "TSLA", "那斯達克", false],
  [["微軟", "microsoft", "msft"], "微軟", "MSFT", "那斯達克", false],
  [["谷歌", "google", "alphabet", "googl"], "Alphabet（Google）", "GOOGL", "那斯達克", false],
  [["亞馬遜", "amazon", "amzn"], "亞馬遜", "AMZN", "那斯達克", false],
  [["臉書", "meta"], "Meta", "META", "那斯達克", false],
  [["超微", "amd"], "超微", "AMD", "那斯達克", true],
  [["博通", "broadcom", "avgo"], "博通", "AVGO", "那斯達克", true],
  [["英特爾", "intel", "intc"], "英特爾", "INTC", "那斯達克", true],
  [["高通", "qualcomm", "qcom"], "高通", "QCOM", "那斯達克", true],
  [["美光", "micron"], "美光", "MU", "那斯達克", true],
  [["艾司摩爾", "asml"], "艾司摩爾", "ASML", "那斯達克", true],
  [["邁威爾", "marvell", "mrvl"], "邁威爾", "MRVL", "那斯達克", true],
  [["安謀", "arm"], "安謀", "ARM", "那斯達克", true],
  [["應用材料", "應材", "amat"], "應用材料", "AMAT", "那斯達克", true],
  [["美超微", "超級微", "smci"], "美超微", "SMCI", "那斯達克", false],
  [["甲骨文", "oracle", "orcl"], "甲骨文", "ORCL", "紐約證交所", false],
  [["網飛", "netflix", "nflx"], "網飛", "NFLX", "那斯達克", false],
  [["帕蘭泰爾", "palantir", "pltr"], "Palantir", "PLTR", "那斯達克", false],
  [["台積電adr", "tsm"], "台積電 ADR", "TSM", "紐約證交所", true],
];
const XI_US_INDEX = /費半|費城半導體|sox|那斯達克|nasdaq|道瓊|標普|s&p|sp500|美股/;
function xiUs(text) {
  for (const [alias, name, tk, ex, semi] of XI_US) if (alias.some((a) => text.includes(a))) return { name, tk, ex, semi };
  return null;
}
const XI_HELP_RE = /怎麼看|怎麼算|怎麼用|是什麼|什麼意思|看不懂|說明|解釋|教我/;
const XI_MARKET_RE = /大盤|加權|指數|台股|盤勢|今天(的)?(盤|行情|市場)|櫃買|上漲家數|下跌家數/;
const XI_CHIPS = ["今天大盤", "重訊頭條", "我的持股", "外資買最多", "台積電", "怎麼看資金潮位"];

const xiNorm = (t) => String(t || "").normalize("NFKC").toLowerCase().replace(/[\s，。！？、,.!?~～「」『』（）()]+/g, "");
const xiPlain = (n) => String(n).replace(/[*＊]$/, "").replace(/-(ky|創|dr)$/i, "");

// 找股票：代號 → 別名 → 名稱（由長到短，比對到就挖掉）
function xiStocks(text) {
  const m = state.market;
  if (!m) return [];
  const by = new Map(m.stocks.map((s) => [s.code, s]));
  const out = [];
  const add = (c) => { const s = by.get(c); if (s && !out.includes(s)) out.push(s); };
  let t = text;
  for (const c of t.toUpperCase().match(/(?<![0-9])(00\d{2,4}[A-Z]?|\d{4})(?![0-9])/g) || []) add(c);
  for (const [a, c] of Object.entries(XI_ALIAS)) if (t.includes(a)) { add(c); t = t.replaceAll(a, "　"); }
  if (!XI.names) XI.names = m.stocks.map((s) => [xiNorm(xiPlain(s.name)), s.code]).filter(([n]) => n.length >= 2).sort((a, b) => b[0].length - a[0].length);
  for (const [n, c] of XI.names) if (t.includes(n)) { add(c); t = t.replaceAll(n, "　"); }
  return out.slice(0, 3);
}
function xiIndustry(text) {
  for (const ind of state.market?.industries || []) {
    const base = ind.name.replace(/(工業|業)$/, "");
    if (text.includes(xiNorm(ind.name)) || (base.length >= 2 && text.includes(xiNorm(base)))) return ind.name;
  }
  return null;
}
function xiModuleByName(text) {
  let best = null;
  for (const [id, m] of Object.entries(MODULES)) {
    const n = xiNorm(m.name);
    if (n.length >= 2 && text.includes(n) && (!best || n.length > best[1])) best = [id, n.length];
  }
  return best?.[0] || null;
}
// 把意圖關鍵字挖掉再找股票，避免「大成交」之類的詞被當成股票名稱
const XI_INTENT_WORDS = /k線|走勢|均線|技術|營收|獲利|財報|外資|投信|自營|法人|籌碼|買超|賣超|融資|融券|資券|券資比|大戶|集保|股東|重訊|重大訊息|法說|公告|除息|除權|股利|配息|文章|方格子|沙龍|本益比|殖利率|淨值比|估值|股價|現價|行情|選股|條件|大盤|加權|指數|台股|盤勢|持股|自選|日誌|夜盤|期貨|雷達|熱力圖|資金|潮位|排行|成交值|漲停|跌停|怎麼看|怎麼算|是什麼|什麼意思|說明|今天|最多/g; // 不要放單字（例如「那」），會把「群益那斯達克生技」拆壞

// ---------- 錯字猜測：只差一個字（換、少、多一個字）就列為候選，一律先問、不直接帶過去 ----------
function xiLev(a, b) { // 編輯距離（短字串用，超過 1 就提早結束）
  if (Math.abs(a.length - b.length) > 1) return 2;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > 1) return 2;
    prev = cur;
  }
  return prev[b.length];
}
// 常用關鍵字（只拿來猜錯字；兩個字的只接受「換一個字」）
const XI_FUZZY_WORDS = ["外資", "投信", "自營商", "法人", "籌碼", "融資", "融券", "大戶", "營收", "獲利", "財報", "重訊", "重大訊息", "除息", "除權", "股利", "殖利率", "本益比", "大盤", "頭條", "持股", "自選股", "選股", "夜盤", "期貨", "熱力圖", "雷達", "資金潮位", "k線", "均線"];
// 找不到完全吻合的股票時：文字片段跟 3 個字以上的股票名稱只差一個字 → 候選（成交值大的優先，最多 3 個）
function xiGuessStocks(text) {
  const m = state.market;
  if (!m) return [];
  if (!XI.names) xiStocks("");
  const segs = text.replace(XI_INTENT_WORDS, "　").replace(/[0-9a-z]+/g, "　").split("　").filter((x) => x.length >= 2);
  const by = new Map(m.stocks.map((s) => [s.code, s]));
  const hits = new Map();
  for (const seg of segs) {
    for (const [n, c] of XI.names) {
      if (n.length < 3 || hits.has(c)) continue;
      for (const k of [n.length, n.length + 1, n.length - 1]) { // 先比同樣長度（換一個字），再比多一個、少一個字
        if (k < 2) continue;
        let found = null;
        for (let i = 0; i + k <= seg.length; i++) {
          const frag = seg.slice(i, i + k);
          if (frag !== n && xiLev(frag, n) === 1) { found = frag; break; }
        }
        if (found) { hits.set(c, { s: by.get(c), frag: found }); break; }
      }
    }
  }
  return [...hits.values()].filter((h) => h.s).sort((a, b) => (b.s.value || 0) - (a.s.value || 0)).slice(0, 3);
}
// 常見的正常用語，跟關鍵字只差一個字也不要當成錯字（例如「大跌」不是「大盤」打錯）
const XI_KNOWN = new Set(["大跌", "大漲", "大量", "大單", "上漲", "下跌", "漲停", "跌停", "股價", "價格", "走勢", "最近", "今天", "明天", "昨天", "怎樣", "如何", "新聞", "消息", "外面", "外國", "持有", "選擇", "期間", "財經", "利多", "利空", "獲得", "法說", "除了"]);
function xiGuessWords(text) {
  const out = [];
  for (const w of XI_FUZZY_WORDS) {
    if (text.includes(w)) continue;
    for (let i = 0; i + w.length <= text.length; i++) {
      const frag = text.slice(i, i + w.length);
      if (frag !== w && !XI_KNOWN.has(frag) && xiLev(frag, w) === 1 && !out.some((o) => o.frag === frag)) { out.push({ w, frag }); break; }
    }
    if (w.length >= 3) { // 長一點的關鍵字也接受少打一個字
      for (let i = 0; i + w.length - 1 <= text.length; i++) {
        const frag = text.slice(i, i + w.length - 1);
        if (!XI_KNOWN.has(frag) && xiLev(frag, w) === 1 && !out.some((o) => o.frag === frag)) { out.push({ w, frag }); break; }
      }
    }
  }
  return out.slice(0, 2);
}
function xiGuess(text) {
  const st = xiGuessStocks(text);
  if (st.length) {
    return { face: "focused", html: `找不到「${esc(st[0].frag)}」耶，你是不是要找：`,
      acts: [...st.map((h) => [`${h.s.name} ${h.s.code}`, `ask:${text.replace(h.frag, xiNorm(xiPlain(h.s.name)))}`]), ["都不是", "nope:"]] };
  }
  const ws = xiGuessWords(text);
  if (ws.length) {
    return { face: "focused", html: `「${esc(ws[0].frag)}」是不是打錯字了？你是不是要問：`,
      acts: [...ws.map((g) => [text.replace(g.frag, g.w), `ask:${text.replace(g.frag, g.w)}`]), ["都不是", "nope:"]] };
  }
  return null;
}

function xiAnswer(raw) {
  const text = xiNorm(raw);
  if (!text) return null;
  if (/^(嗨|hi|hello|你好|哈囉|早安|午安|晚安|安安)/.test(text)) return { face: "happy", html: `嗨～我是<b>小汐</b>！可以問我股票（例如「台積電外資」），或叫我帶你去看「重訊頭條」「資金潮位」。` };
  if (/謝謝|感謝|thx|thanks/.test(text)) return { face: "happy", html: "不客氣～有需要再叫我 💙" };
  if (/你是誰|你叫什麼|小汐是/.test(text)) return { face: "happy", html: "我是<b>小汐</b>，TideBot 的小助手。我只看網站裡的資料回答，所以很快，也不會亂講；不懂的我會老實說。" };

  const help = XI_HELP_RE.test(text);
  // 台積電 ADR 要先認，不然會被當成台積電
  const usFirst = /台積電adr|(?<![a-z])tsm(?![a-z])/.test(text) ? xiUs(text) : null;
  const stocks = usFirst ? [] : xiStocks(text.replace(XI_INTENT_WORDS, "　"));
  const us = usFirst || (stocks.length ? null : xiUs(text));
  if (us) {
    const tw = us.tk === "TSM" ? [["看台積電（2330）", "stock:2330"]] : [];
    return { face: "happy", html: `<b>${esc(us.name)}（${us.tk}）</b>是美股，在${us.ex}交易喔。TideBot 目前只收<b>台股</b>上市櫃股票與 ETF，所以查不到它的報價～${us.semi ? "<br>想看台股半導體今天的狀況，可以打開半導體產業。" : ""}`,
      acts: [...tw, ...(us.semi ? [["打開半導體產業", "ind:半導體"]] : []), ["夜盤台指期", "mod:nightTx:"]] };
  }
  if (!stocks.length && XI_US_INDEX.test(text) && !help) {
    return { face: "happy", html: "美股指數（費半、那斯達克、道瓊、標普）TideBot 沒有收錄喔。前一晚美股的影響，可以看<b>夜盤台指期</b>：它在美股開盤時段交易，隔天早上就知道台股大概會怎麼開。",
      acts: [["夜盤台指期", "mod:nightTx:"], ["今天大盤", "ask:今天大盤"]] };
  }
  const stockRoute = XI_STOCK_ROUTES.find(([re]) => re.test(text))?.[1];

  // 「怎麼看 ○○」：用模組說明回答
  if (help) {
    const id = xiModuleByName(text) || (stocks.length ? stockRoute : null) || XI_ROUTES.find(([re]) => re.test(text))?.[1] || stockRoute;
    if (id && HELP[id]) return { face: "excited", html: `${helpHtml(id)}`, acts: [[`帶我去看「${MODULES[id].name}」`, `mod:${id}:${stocks[0]?.code || XI.last || ""}`]] };
  }

  // 只認到 2 個字的短名稱，但其實可能是打錯的長名稱（「聯發可」→ 聯發 還是 聯發科？）→ 先問
  if (stocks.length === 1 && xiNorm(xiPlain(stocks[0].name)).length === 2) {
    const g = xiGuessStocks(text).filter((h) => h.s.code !== stocks[0].code && h.frag.length > 2 && h.frag.includes(xiNorm(xiPlain(stocks[0].name)))); // 只打「中鋼」就是中鋼，不要問
    if (g.length) return { face: "focused", html: `你要找的是哪一檔？`,
      acts: [...g.map((h) => [`${h.s.name} ${h.s.code}`, `ask:${text.replace(h.frag, xiNorm(xiPlain(h.s.name)))}`]),
        [`${stocks[0].name} ${stocks[0].code}`, `ask:${text.replace(g[0].frag, stocks[0].code)}`]] };
  }
  // 有股票
  if (stocks.length) {
    XI.last = stocks[0].code;
    if (stockRoute && stocks.length === 1) {
      xiGo(stockRoute, stocks[0].code);
      return { face: "excited", html: `帶你去看 <b>${esc(stocks[0].name)}</b> 的「${esc(MODULES[stockRoute].name)}」～`, acts: xiStockActs(stocks[0]) };
    }
    const typo = stocks.length === 1 ? xiGuessWords(text)[0] : null; // 「台積電外姿」：股票對了、關鍵字打錯
    if (typo) return { face: "focused", html: `${xiStockCard(stocks[0])}<div class="xi-typo">「${esc(typo.frag)}」是不是要打「${esc(typo.w)}」？</div>`,
      acts: [[`看${stocks[0].name}${typo.w}`, `ask:${text.replace(typo.frag, typo.w)}`], ...xiStockActs(stocks[0])] };
    return { face: "excited", html: stocks.map(xiStockCard).join(""), acts: stocks.length === 1 ? xiStockActs(stocks[0]) : [] };
  }
  // 「那投信呢」：沿用上一檔
  if (stockRoute && XI.last && /^(那|那麼|它|這檔|這支)|呢$/.test(text)) {
    const s = state.market.stocks.find((x) => x.code === XI.last);
    if (s) { xiGo(stockRoute, s.code); return { face: "excited", html: `一樣是 <b>${esc(s.name)}</b>，帶你去看「${esc(MODULES[stockRoute].name)}」～` }; }
  }

  if (XI_MARKET_RE.test(text)) return xiMarket();

  const ind = xiIndustry(text);
  if (ind) {
    openIndustry(ind);
    const i = state.market.industries.find((x) => x.name === ind);
    return { face: "excited", html: `打開了 <b>${esc(ind)}</b>：今天 <span class="${dirOf(i.pct)}">${signed(i.pct, 2)}%</span>，成交 ${fmt(i.value, 0)} 億，上漲 ${i.up} 家、下跌 ${i.down} 家。`, acts: [["看資金潮位", "mod:flowStream:"]] };
  }

  // 「台基電外資」：有個股意圖、但股票名稱打錯 → 先猜股票，不要直接帶去全市場排行
  if (stockRoute) { const g = xiGuess(text); if (g && g.html.startsWith("找不到")) return g; }
  const id = xiModuleByName(text) || XI_ROUTES.find(([re]) => re.test(text))?.[1];
  if (id) {
    if (id === "pfKpis") return xiPortfolio();
    xiGo(id);
    return { face: "excited", html: `帶你去「<b>${esc(MODULES[id].name)}</b>」～${esc(MODULES[id].desc)}。`, acts: HELP[id] ? [["這個怎麼看？", `help:${id}`]] : [] };
  }
  return xiGuess(text);
}

function xiStockCard(s) {
  const fi = s.fi != null ? `外資 <span class="${dirOf(s.fi)}">${signed(s.fi, 2)}</span>` : "";
  const it = s.it != null ? `投信 <span class="${dirOf(s.it)}">${signed(s.it, 2)}</span>` : "";
  return `<div class="xi-stock">
    <div class="xi-stock-h"><b>${esc(s.name)}</b><small>${esc(s.code)} · ${esc(s.mkt)} · ${esc(s.ind)}</small></div>
    <div class="xi-stock-p ${dirOf(s.pct)}">${fmt(s.close, 2)}<span>${signed(s.chg ?? 0, 2)}（${signed(s.pct, 2)}%）</span></div>
    <div class="xi-stock-m">成交 ${fmt(s.value, 1)} 億${fi || it ? ` · ${[fi, it].filter(Boolean).join(" · ")} 億（估算）` : ""}</div>
    ${typeof alertBadges === "function" ? alertBadges(s.code, true) : ""}
  </div>`;
}
function xiStockActs(s) {
  return [["完整個股頁", `stock:${s.code}`], ["法人籌碼", `mod:stkChips:${s.code}`], ["重大訊息", `mod:stkAnn:${s.code}`],
    [isWatched(s.code) ? "移出自選" : "加入自選", `watch:${s.code}`]];
}
function xiMarket() {
  const m = state.market, tx = m.indices.taiex, tp = m.indices.tpex, b = m.breadth;
  return { face: "excited", html: `<b>${m.date.replaceAll("-", "/")} 盤後</b><br>
    加權指數 <b class="${dirOf(tx.pct)}">${fmt(tx.close, 2)}</b>，<span class="${dirOf(tx.pct)}">${signed(tx.chg, 2)}（${signed(tx.pct, 2)}%）</span><br>
    櫃買指數 <span class="${dirOf(tp.pct)}">${fmt(tp.close, 2)}（${signed(tp.pct, 2)}%）</span><br>
    成交 ${fmt(m.turnover.total, 0)} 億；上市上漲 ${b.twse.up} 家、下跌 ${b.twse.down} 家`,
    acts: [["看市場脈搏", "mod:pulse:"], ["法人動向", "mod:instRank:"], ["重訊頭條", "mod:headlines:"]] };
}
function xiPortfolio() {
  const pos = portfolio.map(position).filter((p) => p.shares > 0);
  if (!pos.length) return { face: "happy", html: "你還沒有持股紀錄喔。到「我的持股」新增第一筆，我就能幫你看損益和近期事件。", acts: [["前往我的持股", "page:portfolio"]] };
  const live = pos.filter((p) => p.mv != null);
  const mv = live.reduce((a, p) => a + p.mv, 0), cost = live.reduce((a, p) => a + p.cost, 0), pnl = live.reduce((a, p) => a + p.pnl, 0);
  const day = live.reduce((a, p) => a + (p.day ?? 0), 0);
  return { face: "excited", html: `你有 <b>${pos.length}</b> 檔持股，市值 ${money(mv)} 元<br>
    未實現損益 <b class="${dirOf(pnl)}">${money(pnl)}</b> 元（${signed(cost ? (pnl / cost) * 100 : 0, 2)}%，已扣預估賣出費用）<br>
    今日損益 <span class="${dirOf(day)}">${money(day)}</span> 元`,
    acts: [["前往我的持股", "page:portfolio"], ["持股近期事件", "mod:pfEvents:"]] };
}

// 帶路：切到模組所在的頁面，捲過去並亮一下
function xiGo(id, code = "") {
  const page = MODULES[id]?.page;
  if (!page) return;
  if (page === "stock") { if (!code) return; if (location.hash !== `#/stock/${code}`) location.hash = `#/stock/${code}`; }
  else goToModule(id);
  const b = boards[curBoard === "space" && boards.space.order.includes(id) ? "space" : page];
  if (b?.hidden?.includes(id)) { b.hidden = b.hidden.filter((x) => x !== id); saveBoard(page); applyLayout(); }
  if (matchMedia("(max-width: 880px)").matches) xiOpen(false);
  setTimeout(() => {
    const m = modEl(id);
    if (!m) return;
    m.scrollIntoView({ behavior: "smooth", block: "start" });
    m.classList.remove("flash"); void m.offsetWidth; m.classList.add("flash");
  }, 450);
}

// ---------- 介面 ----------
function xiFace(k) { const f = $("#tidebotFace"); if (f && !f.src.endsWith(XI_FACE[k])) f.src = XI_FACE[k]; }
function xiSay(html, who = "bot", acts = []) {
  const log = $("#xiLog");
  const el = document.createElement("div");
  el.className = `xi-msg ${who}`;
  el.innerHTML = `<div class="xi-bubble">${html}</div>${acts.length ? `<div class="xi-acts">${acts.map(([l, a]) => `<button type="button" data-xi-act="${esc(a)}">${esc(l)}</button>`).join("")}</div>` : ""}`;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}
function xiAsk(raw) {
  raw = String(raw || "").trim().slice(0, 60);
  if (!raw || XI.busy) return;
  xiSay(esc(raw), "me");
  XI.busy = true;
  xiFace("focused");
  setTimeout(() => {
    XI.busy = false;
    let r = null;
    try { r = state.market ? xiAnswer(raw) : { face: "focused", html: "資料還在載入，等我一下下再問一次～" }; }
    catch (e) { console.error(e); }
    if (!r) {
      r = { face: "confused", html: `嗯…這個我還聽不懂 😵<br>我只看得懂網站裡有的東西，可以試試：`, acts: [["台積電外資", "ask:台積電外資"], ["今天大盤", "ask:今天大盤"], ["重訊頭條", "ask:重訊頭條"], ["怎麼看資金潮位", "ask:怎麼看資金潮位"]] };
    }
    xiFace(r.face);
    xiSay(r.html + (r.face === "excited" && /<b class|<span class="(up|down)/.test(r.html) ? `<small class="xi-note">僅陳述資料，非投資建議</small>` : ""), "bot", r.acts || []);
    clearTimeout(XI.faceT);
    XI.faceT = setTimeout(() => xiFace("happy"), 2600);
  }, 320);
}
function xiOpen(on) {
  XI.open = on;
  const p = $("#xiPanel"), btn = $("#tidebotBtn");
  p.hidden = !on;
  btn.setAttribute("aria-expanded", on);
  document.body.classList.toggle("xi-on", on);
  if (on) {
    if (!$("#xiLog").childElementCount) xiSay(`嗨～我是<b>小汐</b>！問我股票、或叫我帶你去看任何功能。<small class="xi-note">我只用網站裡的資料回答</small>`);
    xiFace("excited"); setTimeout(() => xiFace("happy"), 1200);
    setTimeout(() => $("#xiInput").focus(), 50);
  } else xiFace("happy");
}
{
  Object.values(XI_FACE).forEach((src) => { const i = new Image(); i.src = src; }); // 預先載入，換表情不閃爍
  const btn = $("#tidebotBtn");
  $("#xiChips").innerHTML = XI_CHIPS.map((c) => `<button type="button" data-xi-act="ask:${esc(c)}">${esc(c)}</button>`).join("");
  btn.addEventListener("click", () => xiOpen(!XI.open));
  btn.addEventListener("pointerenter", () => { if (!XI.open) xiFace("excited"); });
  btn.addEventListener("pointerleave", () => { if (!XI.open) xiFace("happy"); });
  $("#xiClose").addEventListener("click", () => xiOpen(false));
  $("#xiForm").addEventListener("submit", (e) => { e.preventDefault(); const i = $("#xiInput"); xiAsk(i.value); i.value = ""; });
  $("#xiPanel").addEventListener("click", (e) => {
    const b = e.target.closest("[data-xi-act]");
    if (!b) return;
    const [kind, a, c] = b.dataset.xiAct.split(":");
    if (kind === "ask") xiAsk(a);
    else if (kind === "nope") { xiFace("confused"); xiSay("好的～那可以換個說法，或試試下面的常用問題 🙏"); setTimeout(() => xiFace("happy"), 2000); }
    else if (kind === "mod") xiGo(a, c || XI.last || "");
    else if (kind === "stock") { location.hash = `#/stock/${a}`; if (matchMedia("(max-width: 880px)").matches) xiOpen(false); }
    else if (kind === "watch") { const s = state.market.stocks.find((x) => x.code === a); toggleWatch(a, s?.name); b.textContent = isWatched(a) ? "移出自選" : "加入自選"; }
    else if (kind === "ind") { openIndustry(a); if (matchMedia("(max-width: 880px)").matches) xiOpen(false); }
    else if (kind === "page") { goPage(a); if (matchMedia("(max-width: 880px)").matches) xiOpen(false); }
    else if (kind === "help" && HELP[a]) { xiFace("excited"); xiSay(helpHtml(a), "bot", [[`帶我去看「${MODULES[a].name}」`, `mod:${a}:`]]); }
  });
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && XI.open) { xiOpen(false); $("#tidebotBtn").focus(); return; }
    const typing = e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]");
    if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); xiOpen(true); }
  });
  document.addEventListener("pointerdown", (e) => {
    if (XI.open && matchMedia("(max-width: 880px)").matches && !(e.target instanceof Element && e.target.closest("#tidebot"))) xiOpen(false);
  });
}


// ==========================================================================
// 持股近期事件、個股重大訊息（data/events.json）與 888 文章（data/posts.json）
// ==========================================================================
let eventsPromise = null, postsPromise = null;
function loadEvents() {
  if (!eventsPromise) eventsPromise = fetch("data/events.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.events = j || { calls: {}, meetings: {}, divs: {}, ann: [] };
    return state.events;
  });
  return eventsPromise;
}
function loadPosts() {
  if (!postsPromise) postsPromise = fetch("data/posts.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((j) => {
    state.posts = j || { by: {}, latest: [], url: "https://vocus.cc/salon/stockin8" };
    return state.posts;
  });
  return postsPromise;
}
const EV_KINDS = {
  exdiv:  { tag: "除權息",   grp: "div" },
  div:    { tag: "股利公告", grp: "div" },
  call:   { tag: "法說會",   grp: "call" },
  meet:   { tag: "股東會",   grp: "meet" },
  alert:  { tag: "處置",     grp: "warn" },
  notice: { tag: "注意股",   grp: "warn" },
  ann:    { tag: "重大訊息", grp: "ann" },
};
const EV_GROUPS = [["all", "全部"], ["div", "股利"], ["call", "法說會"], ["meet", "股東會"], ["warn", "處置／注意"], ["ann", "重大訊息"]];
const pfEvUI = { grp: "all", more: false };
const evNum = (v) => (+v).toLocaleString("zh-TW", { maximumFractionDigits: 4 });
// 一組股票代號的事件：{ d, kind, code, text, sub }
function eventsFor(codes) {
  const set = new Set(codes), out = [];
  const ev = state.events || {}, today = exToday();
  for (const x of state.exdiv?.items || []) {
    if (!set.has(x.code)) continue;
    const parts = [];
    if (x.cash != null && x.cash > 0) parts.push(`現金 ${evNum(x.cash)} 元`);
    if (x.stock != null && x.stock > 0) parts.push(`配股 ${evNum(x.stock)} 元`);
    out.push({ d: x.d, kind: "exdiv", code: x.code, text: `除${x.kind}${parts.length ? " · " + parts.join("、") : x.pending ? " · 金額待公告" : ""}` });
  }
  for (const c of set) {
    for (const [d, tm, place, note] of ev.calls?.[c] || []) out.push({ d, kind: "call", code: c, text: [tm, place].filter(Boolean).join(" · ") || "法人說明會", sub: note });
    for (const [d, kind, place] of ev.meetings?.[c] || []) out.push({ d, kind: "meet", code: c, text: `股東${kind || "會"}${place ? " · " + place : ""}` });
    const dv = ev.divs?.[c];
    if (dv) {
      const [d, cash, stock, prog] = dv, parts = [];
      if (cash) parts.push(`現金 ${evNum(cash)} 元`);
      if (stock) parts.push(`股票 ${evNum(stock)} 元`);
      out.push({ d, kind: "div", code: c, text: `${prog || "董事會決議"} · ${parts.join("、")}` });
    }
    const dp = state.alerts?.disposal.get(c);
    if (dp && dp.e >= today) out.push({ d: dp.s, kind: "alert", code: c, text: `處置期間 ${md(dp.s)}～${md(dp.e)}${dp.m ? " · " + dp.m : ""}`, sub: dp.why });
    const nt = state.alerts?.notice.get(c);
    if (nt && state.alerts.date) out.push({ d: state.alerts.date, kind: "notice", code: c, text: nt });
  }
  for (const [d, tm, c, title] of ev.ann || []) if (set.has(c)) out.push({ d, kind: "ann", code: c, text: title, sub: tm });
  return out;
}
function evWhen(d, today) {
  const n = Math.round((Date.parse(d) - Date.parse(today)) / 86400000);
  return n === 0 ? "今天" : n === 1 ? "明天" : n === -1 ? "昨天" : n > 0 ? `${n} 天後` : `${-n} 天前`;
}
function renderPfEvents(pos) {
  const body = $("#pfEventsBody");
  if (!body) return;
  if (!state.events || !state.exdiv || !state.alerts) {
    Promise.all([loadEvents(), loadExdiv(), loadAlerts()]).then(() => renderPfEvents(pos));
    return;
  }
  const names = new Map(pos.map((p) => [p.code, p.name]));
  const today = exToday();
  const since = new Date(Date.parse(today) - 14 * 86400000).toISOString().slice(0, 10);
  const all = eventsFor([...names.keys()]).filter((x) => x.d >= since);
  const counts = Object.fromEntries(EV_GROUPS.map(([g]) => [g, g === "all" ? all.length : all.filter((x) => EV_KINDS[x.kind].grp === g).length]));
  const list = pfEvUI.grp === "all" ? all : all.filter((x) => EV_KINDS[x.kind].grp === pfEvUI.grp);
  const next = list.filter((x) => x.d >= today).sort((a, b) => a.d.localeCompare(b.d));
  const past = list.filter((x) => x.d < today).sort((a, b) => b.d.localeCompare(a.d));
  const LIMIT = 30;
  let shown = 0;
  const section = (title, items) => {
    if (!items.length) return "";
    const days = [];
    for (const x of items) {
      if (!pfEvUI.more && shown >= LIMIT) break;
      shown++;
      if (!days.length || days[days.length - 1].d !== x.d) days.push({ d: x.d, items: [] });
      days[days.length - 1].items.push(x);
    }
    if (!days.length) return "";
    return `<div class="ev-sec">${title}</div>${days.map(({ d, items: its }) => `
      <div class="ev-day${d === today ? " is-today" : ""}">
        <div class="ev-date"><b>${md(d)}</b><span>週${WEEK[new Date(d + "T00:00:00+08:00").getDay()]} · ${evWhen(d, today)}</span></div>
        <ul class="ev-list">${its.map((x) => `<li class="ev-item ev-${EV_KINDS[x.kind].grp}">
          <span class="ev-tag">${EV_KINDS[x.kind].tag}</span>
          <button class="ev-name linkish" data-pf-row="${esc(x.code)}" title="查看 ${esc(names.get(x.code) || x.code)} 個股資訊">${esc(names.get(x.code) || x.code)}</button>
          <span class="ev-text">${esc(x.text)}${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span>
        </li>`).join("")}</ul>
      </div>`).join("")}`;
  };
  const total = next.length + past.length;
  body.innerHTML = `
    <div class="seg ev-seg" role="group" aria-label="事件類別">${EV_GROUPS.map(([g, label]) => `<button data-evgrp="${g}" aria-pressed="${pfEvUI.grp === g}"${counts[g] || g === "all" ? "" : " disabled"}>${label}${counts[g] ? ` <small>${counts[g]}</small>` : ""}</button>`).join("")}</div>
    ${total ? `<div class="ev">${section("接下來", next)}${section("最近 14 天", past)}</div>
      ${total > LIMIT ? `<button class="linkish ev-more" data-evmore>${pfEvUI.more ? "收起" : `顯示全部 ${total} 件`}</button>` : ""}`
      : `<p class="faint">你的持股最近 14 天和接下來都沒有${pfEvUI.grp === "all" ? "" : "這類"}事件。</p>`}
    <p class="ev-src faint">資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）· 日期以公告為準</p>`;
  $$("[data-evgrp]", body).forEach((b) => b.addEventListener("click", () => { pfEvUI.grp = b.dataset.evgrp; pfEvUI.more = false; renderPfEvents(pos); }));
  const more = $("[data-evmore]", body);
  if (more) more.addEventListener("click", () => { pfEvUI.more = !pfEvUI.more; renderPfEvents(pos); });
}

// 個股頁：重大訊息（接下來的事件＋公開資訊觀測站重大訊息）
const ANN_TAG = { "第12款": "法說會" };
function mopsAnnUrl(code, d) {
  const y = +d.slice(0, 4) - 1911, mo = +d.slice(5, 7);
  return `https://mopsov.twse.com.tw/mops/web/ajax_t05st01?encodeURIComponent=1&step=1&firstin=1&off=1&queryName=co_id&inpuType=co_id&TYPEK=all&co_id=${encodeURIComponent(code)}&year=${y}&month=${mo}`;
}
function renderStkAnn(m) {
  const body = $("#stkAnnBody");
  if (!body) return;
  const today = exToday();
  const next = eventsFor([m.code]).filter((x) => x.d >= today && x.kind !== "ann").sort((a, b) => a.d.localeCompare(b.d)).slice(0, 6);
  const an = STK.data?.an || [];
  $("#stkAnnBodySub").textContent = `公開資訊觀測站重大訊息 · ${an.length ? `最近 ${an.length} 則` : "本站從 2026/12/15 開始累積"}`;
  body.innerHTML = `
    ${next.length ? `<div class="an-next"><span class="eyebrow">接下來</span>${next.map((x) => `<span class="an-chip ev-${EV_KINDS[x.kind].grp}" title="${esc(x.text)}${x.sub ? " · " + esc(x.sub) : ""}"><b>${md(x.d)}</b>${EV_KINDS[x.kind].tag}</span>`).join("")}</div>` : ""}
    ${an.length ? `<div class="an-list">${an.map(([d, tm, title, clause, desc]) => {
      const tag = ANN_TAG[(clause || "").replace(/\s/g, "")];
      return `<details class="an-item">
        <summary><span class="an-date">${md(d)} <small>${esc(tm)}</small></span>${tag ? `<span class="an-tag">${tag}</span>` : ""}<span class="an-title">${esc(title)}</span></summary>
        <div class="an-desc">${esc(desc || "（沒有說明）")}</div>
        <a class="linkish an-link" href="${mopsAnnUrl(m.code, d)}" target="_blank" rel="noopener">到公開資訊觀測站看 ${md(d).split("/")[0]} 月的重大訊息原文 ↗</a>
      </details>`;
    }).join("")}</div>` : `<p class="faint">最近沒有重大訊息。本站從 2026/12/15 開始每天累積，之後會越來越完整。</p>`}
    <p class="ev-src faint">資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）· 內容以公開資訊觀測站為準</p>`;
}

// 個股頁：888 文章（方格子沙龍）
function renderStkPosts(m) {
  const body = $("#stkPostsBody");
  if (!body) return;
  const p = state.posts || {};
  const list = p.by?.[m.code] || [];
  const salon = p.url || "https://vocus.cc/salon/stockin8";
  $("#stkPostsBodySub").textContent = list.length ? `方格子「888機器人」沙龍 · 提到 ${m.name} 的 ${list.length} 篇文章` : "方格子「888機器人」沙龍";
  body.innerHTML = `
    ${list.length ? `<div class="po-list">${list.map(([id, d, title]) => `
      <a class="po-item" href="https://vocus.cc/article/${esc(id)}" target="_blank" rel="noopener">
        <span class="po-date">${md(d)}</span><span class="po-title">${esc(title)}</span><span class="po-go" aria-hidden="true">↗</span>
      </a>`).join("")}</div>` : `<p class="faint">888機器人沙龍最近還沒有提到 ${esc(m.name)} 的文章。</p>`}
    <a class="linkish po-salon" href="${esc(salon)}" target="_blank" rel="noopener">到 888機器人沙龍看更多文章 ↗</a>`;
}


// 市場總覽：重訊頭條（從最新一天的重大訊息挑重點，分類在 pipeline/fetch_events.py）
const HL_WEIGHT = { "交易異動": 6, "突發事件": 6, "併購合作": 5, "澄清報導": 4, "財報更正": 4, "營運數字": 3, "庫藏股": 3, "人事": 3, "股利": 3, "訴訟裁罰": 3, "籌資": 2 };
const HL_TONE = { "交易異動": "warn", "突發事件": "warn", "訴訟裁罰": "warn", "財報更正": "warn", "併購合作": "call", "澄清報導": "meet", "營運數字": "div", "股利": "div", "庫藏股": "div" };
const hlUI = { cat: "top", more: false };
function renderHeadlines() {
  const body = $("#headlinesBody");
  if (!body || !state.market) return;
  const ann = state.events?.ann || [];
  const byCode = new Map(state.market.stocks.map((x) => [x.code, x]));
  const rank = new Map([...state.market.stocks].sort((a, b) => (b.value || 0) - (a.value || 0)).map((x, i) => [x.code, i]));
  const N = rank.size || 1;
  // 同一家、同一類合併成一列
  const groups = new Map();
  for (const [d, tm, code, title, cat] of ann) {
    const key = `${code}|${cat || "其他"}`;
    if (!groups.has(key)) groups.set(key, { d, tm, code, cat: cat || "", titles: [] });
    groups.get(key).titles.push(title);
  }
  const all = [...groups.values()].map((g) => ({ ...g, score: (HL_WEIGHT[g.cat] || 0) + 2 * (1 - (rank.has(g.code) ? rank.get(g.code) / N : 1)) }));
  const top = all.filter((g) => g.cat).sort((a, b) => b.score - a.score);
  const cats = Object.keys(HL_WEIGHT).filter((c) => top.some((g) => g.cat === c));
  const list = hlUI.cat === "top" ? top : hlUI.cat === "all" ? [...all].sort((a, b) => (b.d + b.tm).localeCompare(a.d + a.tm)) : top.filter((g) => g.cat === hlUI.cat);
  const LIMIT = 10;
  const shown = hlUI.more ? list : list.slice(0, LIMIT);
  const days = [...new Set(ann.map((a) => a[0]))].sort();
  $("#headlinesSub").textContent = ann.length
    ? `重大訊息 ${days.map(md).join("、")} 發言 · 共 ${ann.length} 則，挑出 ${top.length} 則重點`
    : "公開資訊觀測站重大訊息";
  if (!ann.length) { body.innerHTML = `<p class="faint">今天還沒有重大訊息資料。</p>`; return; }
  body.innerHTML = `
    <div class="seg ev-seg" role="group" aria-label="頭條類別">
      <button data-hlcat="top" aria-pressed="${hlUI.cat === "top"}">重點 <small>${top.length}</small></button>
      ${cats.map((c) => `<button data-hlcat="${c}" aria-pressed="${hlUI.cat === c}">${c} <small>${top.filter((g) => g.cat === c).length}</small></button>`).join("")}
      <button data-hlcat="all" aria-pressed="${hlUI.cat === "all"}">全部 <small>${ann.length}</small></button>
    </div>
    <ul class="hl-list">${shown.map((g) => {
      const s = byCode.get(g.code);
      return `<li><button class="hl-item ev-${HL_TONE[g.cat] || "ann"}" data-hl-code="${esc(g.code)}" title="到 ${esc(s?.name || g.code)} 個股頁看重大訊息全文">
        <span class="ev-tag">${esc(g.cat || "其他")}</span>
        <span class="hl-who"><b>${esc(s?.name || g.code)}</b><small>${esc(g.code)}</small></span>
        <span class="hl-title">${esc(g.titles[0])}${g.titles.length > 1 ? `<small>還有 ${g.titles.length - 1} 則同類公告</small>` : ""}</span>
        <span class="hl-time">${md(g.d)} ${esc(g.tm)}</span>
      </button></li>`;
    }).join("")}</ul>
    ${list.length > LIMIT ? `<button class="linkish ev-more" data-hlmore>${hlUI.more ? "收起" : `顯示全部 ${list.length} 列`}</button>` : ""}
    <p class="ev-src faint">公司自己發布的公告，不是新聞、也不代表利多利空 · 資料來源：臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（政府資料開放授權條款第 1 版）</p>`;
  $$("[data-hlcat]", body).forEach((b) => b.addEventListener("click", () => { hlUI.cat = b.dataset.hlcat; hlUI.more = false; renderHeadlines(); }));
  $$("[data-hl-code]", body).forEach((b) => b.addEventListener("click", () => { location.hash = `#/stock/${b.dataset.hlCode}`; }));
  const more = $("[data-hlmore]", body);
  if (more) more.addEventListener("click", () => { hlUI.more = !hlUI.more; renderHeadlines(); });
}
