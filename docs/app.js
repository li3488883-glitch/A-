/* ==========================================================================
   A股系统 · 交互式重K线引擎 & 每日筛选台核心逻辑 (docs/app.js)
   ========================================================================== */

const STATE = {
  indexList: [],
  currentData: null,
  activeTrack: "all",
  onlyPassed: false,
  searchQuery: "",
};

const TEN_RED_LINES = [
  { id: "r1", level: "danger", label: "红线1 · 午后被动带板", desc: "早盘长期均价水下，午后借大盘脉冲偷袭封板" },
  { id: "r2", level: "danger", label: "红线2 · 监管函/澄清无业务", desc: "收交易所监管函或公告澄清无核心题材收入" },
  { id: "r3", level: "danger", label: "红线3 · A杀超跌反抽", desc: "连阴/一字破位大跌>25%后的反抽，非真龙回头" },
  { id: "r4", level: "warn",   label: "红线4 · 高位天量换手", desc: "5板以上换手超55%，筹码松动防次日断板" },
  { id: "r5", level: "warn",   label: "红线5 · 隔夜利好一致高开", desc: "百股涨停次日叠加大号利好高开，防先手兑现" },
  { id: "r6", level: "warn",   label: "红线6 · 孤狼无小弟助攻", desc: "独苗涨停无板块梯队配合，缺乏主线辨识度" },
  { id: "r7", level: "warn",   label: "红线7 · 尾盘14:30后偷袭", desc: "全天弱势、尾盘偷袭封板，次日极易低开核按钮" },
  { id: "r8", level: "warn",   label: "红线8 · 放量滞涨假阴线", desc: "大幅高开低走收长阴且爆天量，主力派发嫌疑" },
  { id: "r9", level: "warn",   label: "红线9 · 逆主线纯炒名字", desc: "无产业逻辑纯玄学跟风，高低切时率先补跌" },
  { id: "r10", level: "warn",  label: "红线10 · 右半区严苛重仓", desc: "炸板率>50%或跌停潮未收敛时逆势重仓接力" },
];

// ==========================================================================
// 1. INTERACTIVE SVG K-LINE ENGINE (Real OHLCV + MA5/10 + Direct Callouts + Ghosts)
// ==========================================================================
function renderInteractiveKline(container, opts) {
  const {
    bars,
    callouts = [],
    ghosts = [],
    W = 680,
    H = 315,
    showMa = true,
    volLabel = "量能",
    compact = false,
  } = opts;

  if (!bars || !bars.length) {
    container.innerHTML = `<div style="padding:30px;text-align:center;color:var(--ink-muted);font-size:12px;">暂无K线数据</div>`;
    return;
  }

  const PL = compact ? 44 : 50;
  const PR = 12;
  const PT = compact ? 18 : 22;
  const PB = compact ? 174 : 230;
  const VT = compact ? 184 : 242;
  const VB = compact ? 228 : 292;
  const hasGhost = ghosts && ghosts.length > 0;
  const ghostW = hasGhost ? (compact ? 94 : 120) : 0;
  const plotW = W - PL - PR - ghostW;
  const n = bars.length;
  const step = plotW / Math.max(1, n);
  const cw = Math.min(compact ? 16 : 19, Math.max(7, step * 0.54));

  const gx = (i) => +(PL + (i + 0.5) * step).toFixed(1);

  let lows = bars.map((b) => b.l);
  let highs = bars.map((b) => b.h);
  if (showMa) {
    bars.forEach((b) => {
      if (b.ma5) { lows.push(b.ma5); highs.push(b.ma5); }
      if (b.ma10 && !compact) { lows.push(b.ma10); highs.push(b.ma10); }
    });
  }
  if (hasGhost) {
    ghosts.forEach((g) => { lows.push(g.l); highs.push(g.h); });
  }

  const loR = Math.min(...lows);
  const hiR = Math.max(...highs);
  const sp = Math.max(0.01, hiR - loR);
  const loA = loR - sp * 0.14;
  const hiA = hiR + sp * 0.17;
  const gy = (p) => +(PB - ((p - loA) / (hiA - loA)) * (PB - PT)).toFixed(1);

  const maxV = Math.max(...bars.map((b) => b.v || 1)) * 1.15;
  const gv = (v) => +(VB - ((v || 0) / maxV) * (VB - VT)).toFixed(1);

  const fmtP = (p) => (p >= 500 ? p.toFixed(0) : p >= 50 ? p.toFixed(1) : p.toFixed(2));
  const svg = [];

  // Grid lines
  const gridSteps = compact ? 3 : 4;
  for (let k = 0; k <= gridSteps; k++) {
    const p = loA + ((hiA - loA) * k) / gridSteps;
    const y = gy(p);
    svg.push(`<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="#EAE4D8" stroke-width="0.9" stroke-dasharray="3 3"/>`);
    svg.push(`<text x="${PL - 6}" y="${y + 3}" text-anchor="end" font-size="9.5" font-weight="600" fill="#818794">${fmtP(p)}</text>`);
  }
  svg.push(`<line x1="${PL}" y1="${PB + 4}" x2="${W - PR}" y2="${PB + 4}" stroke="#DDD6C8" stroke-width="1"/>`);
  svg.push(`<text x="${PL - 6}" y="${VT + 10}" text-anchor="end" font-size="8.5" font-weight="700" fill="#8C929E">${volLabel}</text>`);

  // Ghost forecast zone
  const divX = +(PL + plotW + 4).toFixed(1);
  if (hasGhost) {
    svg.push(`<rect x="${divX}" y="${PT - 10}" width="${W - PR - divX}" height="${VB - PT + 12}" rx="5" fill="#F2EFE8" fill-opacity="0.88" stroke="#D5CEBF" stroke-width="0.9" stroke-dasharray="4 3"/>`);
    svg.push(`<line x1="${divX}" y1="${PT - 10}" x2="${divX}" y2="${VB + 2}" stroke="#264E70" stroke-width="1.2" stroke-dasharray="4 2"/>`);
    svg.push(`<rect x="${divX + 5}" y="${PT - 8}" width="${W - PR - divX - 10}" height="15" rx="3" fill="#264E70"/>`);
    svg.push(`<text x="${(divX + W - PR) / 2}" y="${PT + 2.5}" text-anchor="middle" font-size="${compact ? 8.3 : 9}" font-weight="800" fill="#FAF8F4">${compact ? "明日推演" : "明日推演 · 双分支"}</text>`);
  }

  // Today column highlight
  const lastX = gx(n - 1);
  svg.push(`<rect x="${(lastX - step * 0.46).toFixed(1)}" y="${PT - 4}" width="${(step * 0.92).toFixed(1)}" height="${VB - PT + 6}" rx="3" fill="#C63D36" fill-opacity="0.075" stroke="#C63D36" stroke-opacity="0.35" stroke-dasharray="3 2"/>`);

  // MA lines
  if (showMa && n >= 2) {
    if (!compact) {
      const pts10 = bars.map((b, i) => `${gx(i)},${gy(b.ma10)}`).join(" ");
      svg.push(`<polyline points="${pts10}" fill="none" stroke="#6D4C7D" stroke-width="1.4" stroke-dasharray="4 2" opacity="0.85"/>`);
    }
    const pts5 = bars.map((b, i) => `${gx(i)},${gy(b.ma5)}`).join(" ");
    svg.push(`<polyline points="${pts5}" fill="none" stroke="#C2882A" stroke-width="1.8" opacity="0.95"/>`);
  }

  // Candlesticks + Volume + Interactive Hover Hitboxes
  const d2i = {};
  bars.forEach((b, i) => {
    d2i[b.d] = i;
    const cx = gx(i);
    const isUp = b.c > b.o || (Math.abs(b.c - b.o) < 1e-6 && b.pct >= 0);
    const col = isUp ? "#C63D36" : "#1E6F5C";
    const yo = gy(b.o), yc = gy(b.c), yh = gy(b.h), yl = gy(b.l);
    const isYizi = Math.abs(b.h - b.l) < 1e-4 && b.pct >= 9.5;

    svg.push(`<line x1="${cx}" y1="${yh}" x2="${cx}" y2="${yl}" stroke="${col}" stroke-width="1.5"/>`);
    if (isYizi) {
      svg.push(`<rect x="${(cx - cw / 2).toFixed(1)}" y="${(yc - 2.3).toFixed(1)}" width="${cw.toFixed(1)}" height="4.6" rx="1" fill="#C63D36" stroke="#8C1D18" stroke-width="0.9"/>`);
    } else {
      svg.push(`<rect x="${(cx - cw / 2).toFixed(1)}" y="${Math.min(yo, yc).toFixed(1)}" width="${cw.toFixed(1)}" height="${Math.max(2.4, Math.abs(yc - yo)).toFixed(1)}" rx="1.2" fill="${col}"/>`);
    }
    const vy = gv(b.v);
    svg.push(`<rect x="${(cx - cw / 2).toFixed(1)}" y="${vy}" width="${cw.toFixed(1)}" height="${Math.max(2, VB - vy).toFixed(1)}" rx="1" fill="${col}" fill-opacity="${i === n - 1 ? 0.88 : 0.44}"/>`);

    const showDate = n <= 10 || (i % 2 === 0 && i !== n - 2) || i === n - 1;
    if (showDate) {
      svg.push(`<text x="${cx}" y="${VB + 13}" text-anchor="middle" font-size="${compact ? 8.3 : 9}" font-weight="${i === n - 1 ? 800 : 600}" fill="${i === n - 1 ? "#C63D36" : "#6E7480"}">${b.d}</text>`);
    }
    // Invisible hover hit area
    svg.push(`<rect class="k-hit" data-idx="${i}" x="${(cx - step / 2).toFixed(1)}" y="${PT}" width="${step.toFixed(1)}" height="${VB - PT}" fill="transparent" style="cursor:crosshair;"/>`);
  });

  // Direct Callout Badges on Key Candles
  callouts.forEach((co) => {
    const idx = d2i[co.d];
    if (idx === undefined) return;
    const b = bars[idx];
    const cx = gx(idx);
    const pos = co.p || "top";
    const ay = pos === "top" ? gy(b.h) : gy(b.l);
    const estW = [...co.t].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 9.5 : 5.6), 0) + 10;
    const maxX = (hasGhost ? PL + plotW : W - PR) - estW - 2;
    const bx = Math.max(PL + 2, Math.min(maxX, cx - estW / 2 - (idx === n - 1 ? 10 : 0)));
    const by = pos === "top" ? Math.max(PT - 10, ay - 24) : Math.min(PB - 16, ay + 9);
    const ly2 = pos === "top" ? by + 15.5 : by;
    svg.push(`<line x1="${cx}" y1="${ay}" x2="${(bx + estW / 2).toFixed(1)}" y2="${ly2.toFixed(1)}" stroke="${co.c}" stroke-width="1" stroke-dasharray="2 1.5"/>`);
    svg.push(`<circle cx="${cx}" cy="${ay}" r="2.2" fill="${co.c}"/>`);
    svg.push(`<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${estW.toFixed(1)}" height="15.5" rx="3" fill="#FFFFFF" fill-opacity="0.95" stroke="${co.c}" stroke-width="1"/>`);
    svg.push(`<text x="${(bx + estW / 2).toFixed(1)}" y="${(by + 11.2).toFixed(1)}" text-anchor="middle" font-size="${compact ? 8.5 : 9}" font-weight="800" fill="${co.c}">${co.t}</text>`);
  });

  // Dashed Next-Day Ghost Candles
  if (hasGhost) {
    const lastCy = gy(bars[n - 1].c);
    const slots = compact ? [divX + 26, divX + 66] : [divX + 32, divX + 84];
    ghosts.slice(0, 2).forEach((g, gi) => {
      const gcx = slots[gi];
      const yo = gy(g.o), yc = gy(g.c), yh = gy(g.h), yl = gy(g.l);
      const midX = (lastX + gcx) / 2;
      svg.push(`<path d="M ${(lastX + 6).toFixed(1)},${lastCy} Q ${midX.toFixed(1)},${((lastCy + yc) / 2 + (gi === 0 ? -8 : 8)).toFixed(1)} ${(gcx - 8).toFixed(1)},${yc}" fill="none" stroke="${g.color}" stroke-width="1.3" stroke-dasharray="3 2" opacity="0.8"/>`);
      svg.push(`<line x1="${gcx}" y1="${yh}" x2="${gcx}" y2="${yl}" stroke="${g.color}" stroke-width="1.4" stroke-dasharray="3 2"/>`);
      svg.push(`<rect x="${gcx - 7}" y="${Math.min(yo, yc).toFixed(1)}" width="14" height="${Math.max(4, Math.abs(yc - yo)).toFixed(1)}" rx="1.4" fill="${g.color}" fill-opacity="0.20" stroke="${g.color}" stroke-width="1.4" stroke-dasharray="3 2"/>`);
      svg.push(`<text x="${gcx}" y="${VB + 13}" text-anchor="middle" font-size="${compact ? 8 : 8.5}" font-weight="800" fill="${g.color}">${g.short || (gi === 0 ? "分支A" : "分支B")}</text>`);
      const gvy = VT + (gi === 0 ? 12 : 28);
      svg.push(`<rect x="${gcx - 6}" y="${gvy}" width="12" height="${Math.max(4, VB - gvy)}" rx="1" fill="${g.color}" fill-opacity="0.16" stroke="${g.color}" stroke-width="0.9" stroke-dasharray="2 2"/>`);
    });
  }

  // Crosshair placeholder
  svg.push(`<line class="cross-v" x1="0" y1="${PT}" x2="0" y2="${VB}" stroke="#1E2229" stroke-width="0.9" stroke-dasharray="3 2" style="display:none;pointer-events:none;"/>`);

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${svg.join("")}</svg>
    <div class="chart-tooltip"></div>
  `;

  // Wire interactive crosshair & OHLCV tooltip
  const svgEl = container.querySelector("svg");
  const crossV = svgEl.querySelector(".cross-v");
  const tip = container.querySelector(".chart-tooltip");
  svgEl.querySelectorAll(".k-hit").forEach((rect) => {
    rect.addEventListener("mouseenter", () => {
      const idx = Number(rect.dataset.idx);
      const b = bars[idx];
      const cx = gx(idx);
      crossV.setAttribute("x1", cx);
      crossV.setAttribute("x2", cx);
      crossV.style.display = "block";
      const pctCol = b.pct >= 0 ? "#FF8A80" : "#7DE2C6";
      tip.innerHTML = `
        <div class="tt-d">${b.d} &nbsp; <span style="color:${pctCol};">${b.pct >= 0 ? "+" : ""}${b.pct.toFixed(2)}%</span></div>
        <div class="tt-row"><span>开 / 收</span><span>${fmtP(b.o)} / <b>${fmtP(b.c)}</b></span></div>
        <div class="tt-row"><span>高 / 低</span><span>${fmtP(b.h)} / ${fmtP(b.l)}</span></div>
        <div class="tt-row"><span>MA5 / MA10</span><span>${fmtP(b.ma5)} / ${fmtP(b.ma10)}</span></div>
        <div class="tt-row"><span>${volLabel}</span><span>${b.v}</span></div>
      `;
      tip.style.display = "block";
      const box = container.getBoundingClientRect();
      const relX = (cx / W) * box.width;
      tip.style.left = relX > box.width * 0.56 ? `${Math.max(8, relX - 175)}px` : `${Math.min(box.width - 165, relX + 14)}px`;
      tip.style.top = "10px";
    });
  });
  svgEl.addEventListener("mouseleave", () => {
    crossV.style.display = "none";
    tip.style.display = "none";
  });
}

// ==========================================================================
// 2. INTRADAY VWAP ANATOMY CHART (e.g. Kelai 11.27 Passive Board Proof)
// ==========================================================================
function renderIntradayVwapChart(container, intraday, stockName) {
  const W = 460, H = 315;
  const PL = 46, PR = 14, PT = 30, PB = 248;
  const prices = intraday.price.map((p) => p[1]);
  const loP = Math.min(...prices, intraday.prev_close) * 0.988;
  const hiP = Math.max(...prices, intraday.limit_up) * 1.012;
  const ix = (m) => +(PL + (m / 240) * (W - PL - PR)).toFixed(1);
  const iy = (p) => +(PB - ((p - loP) / (hiP - loP)) * (PB - PT)).toFixed(1);

  const pStr = intraday.price.map(([m, p]) => `${ix(m)},${iy(p)}`).join(" ");
  const vStr = intraday.vwap.map(([m, p]) => `${ix(m)},${iy(p)}`).join(" ");

  container.innerHTML = `
    <div class="kline-panel" style="height:100%;">
      <div class="kp-head">
        <div class="kp-left">
          <span class="kp-badge" style="background:#C63D36;">红线分时解剖</span>
          <span class="kp-name">${stockName} 分时 × 均价线</span>
        </div>
        <div class="kp-right">
          <span style="color:#264E70;">━ 分时价</span>
          <span style="color:#C2882A;">━ 均价线</span>
        </div>
      </div>
      <svg viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto;">
        <rect x="${ix(0)}" y="${PT}" width="${ix(120) - ix(0)}" height="${PB - PT}" fill="#1E6F5C" fill-opacity="0.06"/>
        <text x="${ix(60)}" y="${PT + 13}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#1E6F5C">早盘弱势区（均价线下方运行）</text>
        <rect x="${ix(120)}" y="${PT}" width="${ix(148) - ix(120)}" height="${PB - PT}" fill="#C63D36" fill-opacity="0.09"/>
        ${[
          [intraday.limit_up, "涨停", "#C63D36"],
          [intraday.vwap_morning, "早均", "#C2882A"],
          [intraday.prev_close, "昨收", "#264E70"],
        ].map(([p, lbl, col]) => `
          <line x1="${PL}" y1="${iy(p)}" x2="${W - PR}" y2="${iy(p)}" stroke="${col}" stroke-width="1" stroke-dasharray="4 2" opacity="0.8"/>
          <text x="${PL - 4}" y="${iy(p) + 3}" text-anchor="end" font-size="8.8" font-weight="700" fill="${col}">${p.toFixed(2)}</text>
        `).join("")}
        ${[[0,"09:30"],[60,"10:30"],[120,"11:30/13:00"],[180,"14:00"],[240,"15:00"]].map(([m, t]) => `
          <line x1="${ix(m)}" y1="${PT}" x2="${ix(m)}" y2="${PB}" stroke="#E3DDD1" stroke-width="0.8"/>
          <text x="${ix(m)}" y="${PB + 14}" text-anchor="middle" font-size="8.8" font-weight="700" fill="#6E7480">${t}</text>
        `).join("")}
        <polyline points="${vStr}" fill="none" stroke="#C2882A" stroke-width="1.9"/>
        <polyline points="${pStr}" fill="none" stroke="#264E70" stroke-width="2.3"/>
        <rect x="8" y="274" width="${W - 16}" height="34" rx="5" fill="#FBEAE8" stroke="#C63D36" stroke-width="1"/>
        <text x="${W / 2}" y="295" text-anchor="middle" font-size="9.6" font-weight="900" fill="#C63D36">⚠ 验真结论：${intraday.verdict}（${intraday.seal_time}被动封）</text>
      </svg>
    </div>
  `;
}

// ==========================================================================
// 3. PAGE RENDERER (Masthead + Twin Indices + LEDs + Stock Cards)
// ==========================================================================
function renderSnapshot(data) {
  STATE.currentData = data;
  const m = data.market;
  const diag = data.diagnosis;

  document.getElementById("plateTag").textContent = `A股系统 · ${data.date} ${data.weekday}`;
  document.getElementById("metaSource").textContent = `数据来源：${data.source} · 更新于 ${data.updated_at}`;
  document.getElementById("mhStageSub").textContent = `当前阶段定位：${diag.stage_10} · 右侧虚线K线为次日双分支推演`;

  // Quadrant Pill & Position Meter
  const qPill = document.getElementById("quadrantPill");
  qPill.className = `quadrant-pill ${diag.quadrant_type}`;
  document.getElementById("cycleNodeLbl").textContent = diag.cycle_node;
  document.getElementById("quadrantVal").textContent = diag.quadrant;

  const posColors = { relax: "#C63D36", eve: "#C2882A", probe: "#C2882A", strict: "#264E70", ice: "#1E6F5C" };
  const pCol = posColors[diag.quadrant_type] || "#264E70";
  document.getElementById("posSegs").innerHTML = Array.from({ length: 5 }, (_, i) =>
    `<span class="pos-seg" style="background:${i < diag.position_level ? pCol : "#E3DDD1"};"></span>`
  ).join("");
  const posLbl = document.getElementById("posLabel");
  posLbl.textContent = diag.position_label;
  posLbl.style.color = pCol;

  // Market KPI Strip
  const sseLast = data.indices.sse.bars[data.indices.sse.bars.length - 1];
  const cybLast = data.indices.cyb.bars[data.indices.cyb.bars.length - 1];
  const kpis = [
    { l: "上证指数", v: `${sseLast.c.toFixed(2)}`, s: `${sseLast.pct >= 0 ? "+" : ""}${sseLast.pct.toFixed(2)}%`, c: sseLast.pct >= 0 ? "#C63D36" : "#1E6F5C" },
    { l: "创业板指", v: `${cybLast.c.toFixed(2)}`, s: `${cybLast.pct >= 0 ? "+" : ""}${cybLast.pct.toFixed(2)}%`, c: cybLast.pct >= 0 ? "#C63D36" : "#1E6F5C" },
    { l: "两市成交额", v: `${m.turnover_trillion.toFixed(2)} 万亿`, s: `较前日 ${m.turnover_delta_billion >= 0 ? "+" : ""}${m.turnover_delta_billion} 亿`, c: m.turnover_delta_billion >= 0 ? "#C63D36" : "#264E70" },
    { l: "涨跌停情绪", v: `${m.zt_count} 涨 / ${m.dt_count} 跌`, s: `红 ${m.up_count} · 绿 ${m.down_count}`, c: m.dt_count >= 25 ? "#1E6F5C" : "#C63D36" },
    { l: "今日炸板率", v: `${m.blow_rate.toFixed(1)}%`, s: m.blow_rate >= 50 ? "高开大面·强分歧" : m.blow_rate <= 20 ? "封板极稳·一致强" : "正常换手分歧", c: m.blow_rate >= 50 ? "#C63D36" : "#264E70" },
    { l: "连板高度空间", v: `${m.max_board} 连板`, s: m.max_board >= 6 ? "已破5板天花板" : "5板压制区间", c: m.max_board >= 6 ? "#C63D36" : "#C2882A" },
  ];
  document.getElementById("kpiBar").innerHTML = kpis.map((k) => `
    <div class="kpi-tile" style="border-top-color:${k.c};">
      <div class="kl">${k.l}</div>
      <div class="kv" style="color:${k.c};">${k.v}</div>
      <div class="ks">${k.s}</div>
    </div>
  `).join("");

  // Twin Index K-Line Charts
  const sseEl = document.getElementById("ssePrice");
  sseEl.textContent = `${sseLast.c.toFixed(2)} (${sseLast.pct >= 0 ? "+" : ""}${sseLast.pct.toFixed(2)}%)`;
  sseEl.style.color = sseLast.pct >= 0 ? "#C63D36" : "#1E6F5C";
  renderInteractiveKline(document.getElementById("sseChartWrap"), {
    bars: data.indices.sse.bars,
    callouts: data.indices.sse.callouts,
    ghosts: data.indices.sse.ghosts,
    volLabel: "成交量",
  });
  document.getElementById("sseBranches").innerHTML = data.indices.sse.ghosts.map((g) => `
    <div class="bm-item" style="border-left-color:${g.color};">
      <div class="bm-head" style="color:${g.color};"><span>${g.label}</span><span>${g.prob}</span></div>
      <div class="bm-txt">信号：${g.trigger}</div>
    </div>
  `).join("");

  const cybEl = document.getElementById("cybPrice");
  cybEl.textContent = `${cybLast.c.toFixed(2)} (${cybLast.pct >= 0 ? "+" : ""}${cybLast.pct.toFixed(2)}%)`;
  cybEl.style.color = cybLast.pct >= 0 ? "#C63D36" : "#1E6F5C";
  renderInteractiveKline(document.getElementById("cybChartWrap"), {
    bars: data.indices.cyb.bars,
    callouts: data.indices.cyb.callouts,
    ghosts: data.indices.cyb.ghosts,
    volLabel: "亿股",
  });
  document.getElementById("cybBranches").innerHTML = data.indices.cyb.ghosts.map((g) => `
    <div class="bm-item" style="border-left-color:${g.color};">
      <div class="bm-head" style="color:${g.color};"><span>${g.label}</span><span>${g.prob}</span></div>
      <div class="bm-txt">应对：${g.action}</div>
    </div>
  `).join("");

  // Point 1 LED Checklist & First Principles
  const dotCol = { ok: "#1E6F5C", warn: "#C2882A", err: "#C63D36", wait: "#9BA1AD" };
  document.getElementById("point1Leds").innerHTML = diag.point1_checks.map((c) => `
    <div class="led-item ${c.status}">
      <div class="led-top" style="color:${dotCol[c.status] || "#4C5360"};">
        <span class="led-dot" style="background:${dotCol[c.status] || "#9BA1AD"};"></span>
        <span>${c.key}</span>
      </div>
      <div class="led-val">${c.detail}</div>
    </div>
  `).join("");

  const fp = diag.first_principles;
  document.getElementById("fpStrip").innerHTML = `
    <div class="fp-cell"><strong>第一问·供给：</strong>${fp.supply}</div>
    <div class="fp-cell"><strong>第二问·需求：</strong>${fp.demand}</div>
    <div class="fp-cell"><strong>第三问·人性：</strong>${fp.psychology}</div>
  `;
  document.getElementById("nextPlanText").textContent = diag.next_plan;

  // Render Screened Stock K-Line Cards
  renderStockGrid();
}

function renderStockGrid() {
  const data = STATE.currentData;
  if (!data) return;
  const q = STATE.searchQuery.trim().toLowerCase();
  const filtered = data.stocks.filter((s) => {
    if (STATE.activeTrack !== "all" && s.track !== STATE.activeTrack) return false;
    if (STATE.onlyPassed && !s.audit.passed) return false;
    if (q && !`${s.name} ${s.code} ${s.sector} ${s.role}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const passedCnt = data.stocks.filter((s) => s.audit.passed).length;
  document.getElementById("stockCountNote").textContent =
    `当前展示 ${filtered.length} / ${data.stocks.length} 只核心标的（${passedCnt} 只通过10条红线验真）· 点击卡片看大图/分时解剖`;

  const grid = document.getElementById("stockGrid");
  if (!filtered.length) {
    grid.innerHTML = `<div style="grid-column:1/-1;background:#fff;border:1px dashed var(--border-mid);border-radius:8px;padding:34px;text-align:center;color:var(--ink-muted);font-weight:700;">当前筛选条件下暂无符合标的，请切换战法标签或关闭红线过滤。</div>`;
    return;
  }

  grid.innerHTML = filtered.map((s) => {
    const pCol = s.pct >= 0 ? "#C63D36" : "#1E6F5C";
    const scCls = !s.audit.passed ? "danger" : s.audit.score < 85 ? "warn" : "ok";
    const flagsHtml = s.audit.flags.length
      ? s.audit.flags.map((f) => `<span class="flag-pill ${f.level}">${f.code}：${f.text}</span>`).join("")
      : `<span class="flag-pill clean">✓ 10条伪龙红线全通过 · 无被动带板/监管函瑕疵</span>`;

    return `
      <article class="stock-card ${s.audit.passed ? "passed" : "flagged"}" data-code="${s.code}">
        <div class="sc-top">
          <div>
            <div class="sc-id">
              <span class="sc-name">${s.name}</span>
              <span class="sc-code">${s.code}</span>
            </div>
            <div class="sc-sector">${s.sector}</div>
          </div>
          <div class="sc-price-box">
            <div class="sc-price" style="color:${pCol};">${s.close.toFixed(2)} (${s.pct >= 0 ? "+" : ""}${s.pct.toFixed(2)}%)</div>
            <div class="sc-turn">换手 ${s.turnover_pct.toFixed(1)}%${s.boards > 0 ? ` · ${s.boards}板` : ""}</div>
          </div>
        </div>
        <div class="sc-badges">
          <span class="role-chip" style="background:${s.audit.passed ? "#1B2028" : "#C63D36"};">${s.role}</span>
          <span class="score-chip ${scCls}">红线体检 ${s.audit.score}分 · ${s.audit.verdict}</span>
        </div>
        <div class="svg-wrap" id="sk-${s.code}"></div>
        <div class="sc-flags">${flagsHtml}</div>
        <div class="sc-foot">
          <span>${s.intraday ? "含当日真实分时均价线解剖" : "实心日K + 右侧虚线明日双分支"}</span>
          <span class="sc-cta">查看完整诊断 →</span>
        </div>
      </article>
    `;
  }).join("");

  // Draw crisp real K-lines inside every card & bind modal opener
  filtered.forEach((s) => {
    const wrap = document.getElementById(`sk-${s.code}`);
    const lastBar = s.bars[s.bars.length - 1];
    renderInteractiveKline(wrap, {
      bars: s.bars,
      callouts: [{ d: lastBar.d, t: s.callout, c: s.audit.passed ? "#C63D36" : "#264E70", p: "top" }],
      ghosts: s.ghosts,
      W: 620,
      H: 245,
      compact: true,
      volLabel: "换手/量",
    });
    const card = grid.querySelector(`.stock-card[data-code="${s.code}"]`);
    card.addEventListener("click", () => openStockModal(s));
  });
}

// ==========================================================================
// 4. STOCK DETAIL MODAL (Full K-Line + Intraday VWAP + Audit Breakdown)
// ==========================================================================
function openStockModal(stock) {
  const modal = document.getElementById("stockModal");
  const roleTag = document.getElementById("modalRoleTag");
  roleTag.textContent = `${stock.role} · 红线评分 ${stock.audit.score}分`;
  roleTag.style.background = stock.audit.passed ? "#1E6F5C" : "#C63D36";
  document.getElementById("modalTitle").textContent =
    `${stock.name} (${stock.code}) · 收 ${stock.close.toFixed(2)} (${stock.pct >= 0 ? "+" : ""}${stock.pct.toFixed(2)}%)`;

  const chartsBox = document.getElementById("modalCharts");
  chartsBox.className = stock.intraday ? "modal-charts has-intraday" : "modal-charts";
  chartsBox.innerHTML = `<div class="kline-panel"><div class="kp-head"><div class="kp-left"><span class="kp-badge" style="background:#1B2028;">完整日K</span><span class="kp-name">${stock.name} 日K + 明日推演</span></div><div class="kp-right"><span style="color:#C2882A;">━ MA5</span><span style="color:#6D4C7D;">┄ MA10</span></div></div><div class="svg-wrap" id="modalKlineWrap"></div></div>${stock.intraday ? `<div id="modalIntradayWrap"></div>` : ""}`;

  const lastBar = stock.bars[stock.bars.length - 1];
  renderInteractiveKline(document.getElementById("modalKlineWrap"), {
    bars: stock.bars,
    callouts: [{ d: lastBar.d, t: stock.callout, c: stock.audit.passed ? "#C63D36" : "#264E70", p: "top" }],
    ghosts: stock.ghosts,
    W: 680,
    H: 315,
    volLabel: "换手/量",
  });
  if (stock.intraday) {
    renderIntradayVwapChart(document.getElementById("modalIntradayWrap"), stock.intraday, stock.name);
  }

  const flagsHtml = stock.audit.flags.length
    ? stock.audit.flags.map((f) => `<span class="flag-pill ${f.level}">${f.code}：${f.text}</span>`).join("")
    : `<span class="flag-pill clean">✓ 全部10条红线通过，可按情绪周期节奏跟踪</span>`;

  document.getElementById("modalDiagnosis").innerHTML = `
    <div style="background:#fff;border:1px solid var(--border-mid);border-radius:8px;padding:12px 14px;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">${flagsHtml}</div>
      <p style="font-size:12.5px;color:var(--ink-primary);font-weight:700;margin-bottom:8px;">
        体系核心点评：${stock.note || "严格结合大盘周期象限与板块梯队强弱决定次日去留。"}
      </p>
      <div class="branch-mini-row">
        ${stock.ghosts.map((g) => `
          <div class="bm-item" style="border-left-color:${g.color};">
            <div class="bm-head" style="color:${g.color};"><span>${g.label}</span><span>${g.prob}</span></div>
            <div class="bm-txt">触发：${g.trigger} ｜ 应对：${g.action}</div>
          </div>
        `).join("")}
      </div>
    </div>
  `;
  modal.classList.add("open");
}

// ==========================================================================
// 5. INTERACTIVE 10-RED-LINE CUSTOM STOCK AUDITOR
// ==========================================================================
function initCustomAuditor() {
  const wrap = document.getElementById("auditorChecks");
  wrap.innerHTML = TEN_RED_LINES.map((r) => `
    <label class="ac-item" data-id="${r.id}">
      <input type="checkbox" value="${r.id}" data-level="${r.level}" />
      <span><strong>${r.label}</strong><br/><span style="font-weight:500;font-size:10.3px;opacity:0.85;">${r.desc}</span></span>
    </label>
  `).join("");

  const recompute = () => {
    const name = document.getElementById("customStockName").value.trim() || "当前待检个股";
    let dangerCnt = 0, warnCnt = 0;
    wrap.querySelectorAll(".ac-item").forEach((lbl) => {
      const cb = lbl.querySelector("input");
      lbl.classList.toggle("checked", cb.checked);
      if (cb.checked) {
        if (cb.dataset.level === "danger") dangerCnt++;
        else warnCnt++;
      }
    });
    const score = Math.max(5, 100 - dangerCnt * 35 - warnCnt * 12);
    const res = document.getElementById("auditorResult");
    if (dangerCnt > 0) {
      res.style.background = "#FBEAE8";
      res.style.color = "#C63D36";
      res.style.border = "1px solid #C63D36";
      res.innerHTML = `<span>✕ 【${name}】触发 ${dangerCnt} 条硬红线（评分 ${score} 分）：严禁当作真主线龙头重仓接力！</span><span>建议：管住手 / 降级观察</span>`;
    } else if (warnCnt >= 2) {
      res.style.background = "#FDF5E6";
      res.style.color = "#946315";
      res.style.border = "1px solid #C2882A";
      res.innerHTML = `<span>⚠ 【${name}】触发 ${warnCnt} 项分歧预警（评分 ${score} 分）：筹码或节奏存在瑕疵，仅宜小仓低吸观察。</span><span>建议：≤1–2成 / 不追高</span>`;
    } else {
      res.style.background = "#E6F3EE";
      res.style.color = "#1E6F5C";
      res.style.border = "1px solid #1E6F5C";
      res.innerHTML = `<span>✓ 【${name}】通过 10 条伪龙红线验真（评分 ${score} 分）：符合 24 课龙头结构，可结合大盘象限按预案执行！</span><span>建议：纳入核心自选池</span>`;
    }
  };

  wrap.addEventListener("change", recompute);
  document.getElementById("customStockName").addEventListener("input", recompute);
  document.getElementById("btnResetAuditor").addEventListener("click", () => {
    wrap.querySelectorAll("input").forEach((cb) => (cb.checked = false));
    document.getElementById("customStockName").value = "";
    recompute();
  });
  recompute();
}

// ==========================================================================
// 6. DATA LOADER & DATE TIMELINE CONTROLLER
// ==========================================================================
async function loadDate(dateStr) {
  try {
    const url = dateStr ? `data/history/${dateStr}.json` : "data/latest.json";
    const resp = await fetch(`${url}?t=${Date.now()}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    document.querySelectorAll(".day-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.date === data.date);
    });
    renderSnapshot(data);
  } catch (err) {
    console.error("Load error:", err);
  }
}

async function boot() {
  initCustomAuditor();

  // Bind UI controls
  document.getElementById("trackTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".track-tab");
    if (!btn) return;
    document.querySelectorAll(".track-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    STATE.activeTrack = btn.dataset.track;
    renderStockGrid();
  });
  document.getElementById("chkOnlyPassed").addEventListener("change", (e) => {
    STATE.onlyPassed = e.target.checked;
    renderStockGrid();
  });
  document.getElementById("stockSearch").addEventListener("input", (e) => {
    STATE.searchQuery = e.target.value;
    renderStockGrid();
  });
  document.getElementById("btnCloseModal").addEventListener("click", () => {
    document.getElementById("stockModal").classList.remove("open");
  });
  document.getElementById("stockModal").addEventListener("click", (e) => {
    if (e.target.id === "stockModal") e.target.classList.remove("open");
  });
  document.getElementById("btnOpenAuditor").addEventListener("click", () => {
    document.getElementById("auditorSection").scrollIntoView({ behavior: "smooth" });
  });

  // Load index list & latest snapshot
  try {
    const idxResp = await fetch(`data/index.json?t=${Date.now()}`);
    STATE.indexList = await idxResp.json();
    const chipsBox = document.getElementById("dateChips");
    chipsBox.innerHTML = STATE.indexList.map((item, i) => {
      const pCol = item.sse_pct >= 0 ? "#C63D36" : "#1E6F5C";
      return `
        <button class="day-chip ${i === 0 ? "active" : ""}" data-date="${item.date}" type="button">
          <span class="dc-date">${item.date.slice(5)} ${item.weekday}</span>
          <span class="dc-pct" style="color:${pCol};">沪${item.sse_pct >= 0 ? "+" : ""}${item.sse_pct.toFixed(1)}%</span>
          <span class="dc-stage">${item.stage}</span>
        </button>
      `;
    }).join("");
    chipsBox.addEventListener("click", (e) => {
      const btn = e.target.closest(".day-chip");
      if (btn) loadDate(btn.dataset.date);
    });
  } catch (e) {
    console.warn("index.json fallback:", e);
  }

  await loadDate(null);
}

boot();
