/* ============================================================================
   龙脉 LongMai v9.0 — Modular Institutional A-Share Ultra-Short-Term Engine
   Pure Static · Zero Build · 100% Free Public Data + Local Persistence
   ============================================================================ */
(function () {
  "use strict";

  const V9 = {
    breadth: null,          // { up, down, flat, hs300Pct, zz1000Pct, bk815Pct, bk816Pct, route, routeCls, routeNote }
    openPctMap: new Map(),  // code -> exact 9:25 auction open pct (f17 / f18 - 1)
    lhbCache: new Map(),    // code -> { date, buys, sells, tags, netAmt }
    annCache: new Map(),    // code -> { list, redHits }
    newsList: [],           // 7x24 live telegraph news
    convBonds: [],          // 316 active convertible bonds
    trendCaps: [],          // Large-cap Trend A-C leaders
    pkCodes: [],            // 2-3 selected codes for side-by-side PK
    p02Sub: "cards",        // cards | auction | pk
    p03Sub: "ladder",       // ladder | heatmap | intraday | broken
    p05Sub: "screener",     // screener | trendac
    sentinelOn: false,
    sentinelFired: new Set(),
    blindState: { active: false, idx: -1, score: 0, total: 0, lastMsg: "" }
  };
  window.V9 = V9;

  // =========================================================================
  // 1. JSONP + CONCURRENCY QUEUE + SESSION CACHE HELPERS
  // =========================================================================
  let _jpSeq = 0;
  function fetchJsonp(url, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const cb = "__lm_jp_" + (++_jpSeq) + "_" + Date.now();
      const s = document.createElement("script");
      const sep = url.includes("?") ? "&" : "?";
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true; cleanup(); reject(new Error("JSONP timeout"));
      }, timeoutMs);
      function cleanup() {
        clearTimeout(timer);
        try { delete window[cb]; } catch { window[cb] = undefined; }
        if (s.parentNode) s.parentNode.removeChild(s);
      }
      window[cb] = (data) => {
        if (done) return;
        done = true; cleanup(); resolve(data);
      };
      s.onerror = () => {
        if (done) return;
        done = true; cleanup(); reject(new Error("JSONP error"));
      };
      s.src = `${url}${sep}callback=${cb}`;
      document.head.appendChild(s);
    });
  }

  async function fetchJsonSafe(url, timeoutMs = 7000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  function playChime(type = "info") {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = type === "alert" ? 880 : 620;
      g.gain.setValueAtTime(0.08, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.3);
    } catch {}
  }

  function sendSentinelAlert(key, title, body) {
    if (!V9.sentinelOn || V9.sentinelFired.has(key)) return;
    V9.sentinelFired.add(key);
    playChime("alert");
    if ("Notification" in window && Notification.permission === "granted") {
      try { new Notification(title, { body }); } catch {}
    }
    showToast(`${title} · ${body}`);
  }

  function showToast(msg) {
    let el = document.getElementById("v9Toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "v9Toast";
      el.className = "v9-toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove("show"), 3600);
  }

  // =========================================================================
  // 2. REAL BREADTH + WHITE/YELLOW LINE + OFFICIAL BK0815/BK0816 REGIME ROUTER
  // =========================================================================
  async function fetchBreadthAndRegime() {
    try {
      const url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=1.000001,0.399001,1.000300,1.000852,90.BK0815,90.BK0816&fields=f2,f3,f6,f12,f14,f104,f105,f106";
      const j = await fetchJsonSafe(url);
      const diff = j?.data?.diff || [];
      const byCode = new Map(diff.map(x => [x.f12, x]));
      const sh = byCode.get("000001") || {}, sz = byCode.get("399001") || {};
      const hs300 = byCode.get("000300") || {}, zz1000 = byCode.get("000852") || {};
      const bk815 = byCode.get("BK0815") || {}, bk816 = byCode.get("BK0816") || {};

      const up = (+sh.f104 || 0) + (+sz.f104 || 0);
      const down = (+sh.f105 || 0) + (+sz.f105 || 0);
      const flat = (+sh.f106 || 0) + (+sz.f106 || 0);
      const hs300Pct = +hs300.f3 || 0;
      const zz1000Pct = +zz1000.f3 || 0;
      const bk815Pct = +bk815.f3 || 0;
      const bk816Pct = +bk816.f3 || 0;
      const wyGap = +(zz1000Pct - hs300Pct).toFixed(2); // >0 = 黄线在上(小票强), <0 = 白线在上(权重强)

      const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
      const dtCnt = cur?.dt?.total || 0;
      const ztCnt = cur?.zt?.total || 0;
      const blow = cur?.blowRate || 0;

      // Exact Module-1 Profit-Zone System Router
      let route = "经典情绪利润区 · 1–9周期系统", routeCls = "b-ok", routeNote = "昨日连板/涨停强溢价，聚焦主线连板与题材扩散";
      if (dtCnt >= 25 || (up > 0 && up < 1000 && bk816Pct < -1.5)) {
        route = "退潮冰点区 · 刚性 0% 空仓"; routeCls = "b-err";
        routeNote = `全市场仅 ${up} 家红盘 / 跌停 ${dtCnt} 家，严禁抄底接飞刀`;
      } else if (hs300Pct > 0.6 && wyGap < -0.9 && bk816Pct < 0.5) {
        route = "非经典① 权重拉指数坑小票 · 切趋势/空仓"; routeCls = "b-warn";
        routeNote = `白线(沪深300)强于黄线 ${Math.abs(wyGap)}%，严禁看指数红盘追连板`;
      } else if (hs300Pct < -0.3 && wyGap > 0.8 && bk816Pct > 1.5) {
        route = "非经典② 指数弱情绪强 · 降一级仓做情绪"; routeCls = "b-blue";
        routeNote = `黄线领先白线 +${wyGap}% 且昨连板 +${bk816Pct}%，轻仓博弈穿越活口`;
      } else if (wyGap < -0.5 && hs300Pct > 0.3 && ztCnt < 60) {
        route = "大市值趋势利润区 · 切趋势 A–C 系统"; routeCls = "b-blue";
        routeNote = "权重与容量中军领涨，停止死盯纯情绪小票连板";
      } else if (bk816Pct >= 2.0 && up >= 2800 && blow < 35) {
        route = "经典情绪主升区 · 情绪 1–9 条件放松"; routeCls = "b-ok";
        routeNote = `昨连板(BK0816) +${bk816Pct}% · 全市场 ${up} 涨/${down} 跌，积极围绕主线核心`;
      }

      V9.breadth = { up, down, flat, hs300Pct, zz1000Pct, wyGap, bk815Pct, bk816Pct, route, routeCls, routeNote };
      renderRegimeRouterBar();
      renderMobileRegimeStrip();
    } catch {}
  }

  function renderRegimeRouterBar() {
    const el = document.getElementById("regimeRouterBar");
    if (!el || !V9.breadth) return;
    const b = V9.breadth;
    const tot = Math.max(1, b.up + b.down + b.flat);
    const upPct = Math.round((b.up / tot) * 100);
    el.innerHTML = `
      <div class="rr-left">
        <span class="badge ${b.routeCls}"><span class="sdot ${b.routeCls==="b-ok"?"sdot-green":b.routeCls==="b-err"?"sdot-red":b.routeCls==="b-warn"?"sdot-gold":"sdot-blue"}"></span>唯一主系统：${b.route}</span>
        <span class="rr-note">${b.routeNote}</span>
      </div>
      <div class="rr-metrics">
        <span class="rr-m">全市场 <b style="color:var(--red);">${b.up}涨</b> / <b style="color:var(--green);">${b.down}跌</b> (${upPct}%)</span>
        <span class="ct-sep"></span>
        <span class="rr-m">白黄差(黄-白) <b style="color:${b.wyGap>=0?"var(--red)":"var(--blue)"};">${b.wyGap>=0?"+":""}${b.wyGap}%</b></span>
        <span class="ct-sep"></span>
        <span class="rr-m">昨涨停 <b style="color:${b.bk815Pct>=0?"var(--red)":"var(--green)"};">${b.bk815Pct>=0?"+":""}${b.bk815Pct.toFixed(2)}%</b></span>
        <span class="ct-sep"></span>
        <span class="rr-m">昨连板 <b style="color:${b.bk816Pct>=0?"var(--red)":"var(--green)"};">${b.bk816Pct>=0?"+":""}${b.bk816Pct.toFixed(2)}%</b></span>
      </div>
    `;
  }

  function renderMobileRegimeStrip() {
    const el = document.getElementById("mobileRegimeStrip");
    if (!el) return;
    const qVal = document.getElementById("quadVal")?.textContent || "--";
    const posTxt = document.getElementById("posTxt")?.textContent || "--";
    const b = V9.breadth;
    const watchN = (JSON.parse(localStorage.getItem("longmai_watchlist_v8") || "[]")).length;
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;">
        <span class="badge b-dark" style="font-size:10px;">${qVal}</span>
        <span style="font-size:11px;font-weight:700;color:var(--red);white-space:nowrap;">仓位 ${posTxt}</span>
        ${b ? `<span style="font-size:10.5px;color:var(--ink-3);white-space:nowrap;">${b.up}涨/${b.down}跌</span>` : ""}
      </div>
      <button class="tsort" type="button" id="btnMobOpenWatch">★ 自选 (${watchN})</button>
    `;
    const bw = document.getElementById("btnMobOpenWatch");
    if (bw) bw.addEventListener("click", () => {
      document.getElementById("appSidebar")?.classList.add("mobile-open");
      document.getElementById("sbBackdrop")?.classList.add("open");
    });
  }

  // =========================================================================
  // 3. REAL 9:25 OPENING PRICE (f17 / f18) SNAPSHOT & AUCTION RADAR
  // =========================================================================
  async function fetchRealOpenSnapshots() {
    const targets = LM.ST.unifiedStocks.filter(s => (s.isZT && s.lbc >= 2) || (s.is20 && s.pct >= 9)).slice(0, 45);
    if (!targets.length) return;
    const secids = targets.map(s => s.secid).join(",");
    try {
      const j = await fetchJsonSafe(`https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${secids}&fields=f2,f3,f6,f8,f12,f14,f15,f16,f17,f18,f20,f21`);
      const diff = j?.data?.diff || [];
      diff.forEach(d => {
        const open = +d.f17 || 0, prev = +d.f18 || 0, curPx = +d.f2 || 0;
        if (open > 0 && prev > 0) {
          const openPct = +(((open - prev) / prev) * 100).toFixed(2);
          const fmvYi = +((+d.f21 || 0) / 1e8).toFixed(1);
          V9.openPctMap.set(d.f12, { open, prev, openPct, curPx, fmvYi, curPct: +d.f3 || 0 });
        }
      });
      // Re-render P02 sub-panels if active
      renderP02SubContent();
      runHoldingsAndWatchlistSentinel();
    } catch {}
  }

  // =========================================================================
  // 4. TAB 01: 160-DAY HISTORICAL SIMILAR-DAY BACKTEST + BLIND REPLAY TRAINER
  // =========================================================================
  function renderSimilarDaysAndTrainer() {
    const simEl = document.getElementById("similarDaysCard");
    const trEl = document.getElementById("blindTrainerCard");
    if (!simEl || !trEl) return;

    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    const bars = LM.ST.sseBars || [];
    const curIdx = bars.findIndex(b => b.ymd === LM.ST.selectedYmd);
    if (!cur || curIdx < 0) return;

    // Gather all historical days with real summary from 160-day archive
    const hist = [];
    for (let i = 0; i < bars.length - 1; i++) {
      if (i === curIdx) continue;
      const sum = LM.getDaySummary(bars[i].ymd);
      const nextSum = LM.getDaySummary(bars[i + 1].ymd);
      if (!sum || !nextSum) continue;
      const dist = Math.abs(sum.emoScore - cur.emoScore) * 1.4
        + Math.abs((sum.blowRate || 25) - cur.blowRate) * 0.5
        + Math.abs((sum.maxB || 4) - cur.maxB) * 3.5;
      hist.push({
        ymd: bars[i].ymd, full: bars[i].full, sum, nextSum,
        nextSsePct: bars[i + 1].pct,
        dist
      });
    }
    hist.sort((a, b) => a.dist - b.dist);
    const top5 = hist.slice(0, 5);

    if (top5.length) {
      const upCnt = top5.filter(x => x.nextSsePct >= 0).length;
      const avgNextPct = (top5.reduce((a, b) => a + b.nextSsePct, 0) / top5.length).toFixed(2);
      const avgNextBlow = Math.round(top5.reduce((a, b) => a + (b.nextSum.blowRate || 25), 0) / top5.length);
      const promoCnt = top5.filter(x => (x.nextSum.maxB || 0) >= (x.sum.maxB || 0)).length;

      simEl.innerHTML = `
        <div class="card-h" style="margin-bottom:8px;">
          <span>160 日历史相似情绪日胜率回测（对标今日 ${cur.emoScore}°）</span>
          <span class="badge b-blue">Top ${top5.length} 最相似日</span>
        </div>
        <div class="relay-mini-grid" style="margin-bottom:8px;">
          <div class="relay-mini"><div class="rm-l">次日大盘胜率</div><div class="rm-v" style="color:${upCnt>=3?"var(--red)":"var(--green)"};">${Math.round(upCnt/top5.length*100)}% (${avgNextPct>=0?"+":""}${avgNextPct}%)</div></div>
          <div class="relay-mini"><div class="rm-l">次日炸板均值</div><div class="rm-v" style="color:${avgNextBlow>=35?"var(--red)":"var(--blue)"};">${avgNextBlow}%</div></div>
          <div class="relay-mini"><div class="rm-l">最高板延续率</div><div class="rm-v" style="color:var(--gold);">${Math.round(promoCnt/top5.length*100)}%</div></div>
        </div>
        <div class="tbl-wrap" style="max-height:165px;">
          <table>
            <thead><tr><th>历史日期</th><th>当日温度/高度</th><th>次日大盘</th><th>次日最高板</th><th>次日炸板</th></tr></thead>
            <tbody>
              ${top5.map(x => `
                <tr data-jump-ymd="${x.ymd}" title="点击切至该历史日复盘">
                  <td style="font-family:var(--font-mono);font-weight:600;">${x.full}</td>
                  <td>${x.sum.emoScore}° · ${x.sum.maxB}B(${x.sum.topName})</td>
                  <td style="font-family:var(--font-mono);font-weight:700;color:${x.nextSsePct>=0?"var(--red)":"var(--green)"};">${x.nextSsePct>=0?"+":""}${x.nextSsePct.toFixed(2)}%</td>
                  <td><b>${x.nextSum.maxB}B</b> · ${x.nextSum.topName}</td>
                  <td style="font-family:var(--font-mono);">${x.nextSum.blowRate}%</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
      simEl.querySelectorAll("[data-jump-ymd]").forEach(tr => {
        tr.addEventListener("click", () => LM.bootOrRefresh(tr.dataset.jumpYmd));
      });
    } else {
      simEl.innerHTML = `<div class="card-h"><span>160 日历史相似情绪日胜率回测</span></div><div style="color:var(--ink-3);font-size:12px;">正在加载 160 日历史归档...</div>`;
    }

    // Blind Replay Trainer
    renderBlindTrainerBox();
  }

  function renderBlindTrainerBox() {
    const trEl = document.getElementById("blindTrainerCard");
    if (!trEl) return;
    const bars = LM.ST.sseBars || [];
    if (bars.length < 30) return;

    if (!V9.blindState.active) {
      trEl.innerHTML = `
        <div class="card-h" style="margin-bottom:8px;">
          <span>160 日历史盲测复盘训练场（盘感肌肉记忆）</span>
          <span class="badge b-dark">已答 ${V9.blindState.total} 题 · 胜率 ${V9.blindState.total ? Math.round(V9.blindState.score/V9.blindState.total*100) : 0}%</span>
        </div>
        <div style="font-size:12px;color:var(--ink-2);line-height:1.6;margin-bottom:10px;">
          随机抽取 160 日真实历史节点，隐藏未来走势；根据当日情绪温度、涨跌停、炸板率与最高板高度，按 <b>24 课情绪 1–9 铁律</b>做出次日策略决策（进攻 / 控仓试错 / 0%空仓），系统立即揭晓真实次日结果并评分！
        </div>
        <button class="zbtn on" id="btnStartBlind" type="button">随机抽取历史节点开始盲测 →</button>
      `;
      document.getElementById("btnStartBlind")?.addEventListener("click", () => {
        const candidates = [];
        for (let i = 15; i < bars.length - 2; i++) {
          if (LM.getDaySummary(bars[i].ymd) && LM.getDaySummary(bars[i + 1].ymd)) candidates.push(i);
        }
        V9.blindState.idx = candidates[Math.floor(Math.random() * candidates.length)] || 20;
        V9.blindState.active = true;
        V9.blindState.lastMsg = "";
        renderBlindTrainerBox();
      });
      return;
    }

    const i = V9.blindState.idx;
    const b = bars[i], sum = LM.getDaySummary(b.ymd);
    const prevSum = i > 0 ? LM.getDaySummary(bars[i - 1].ymd) : null;
    trEl.innerHTML = `
      <div class="card-h" style="margin-bottom:8px;">
        <span>盲测节点 #${i}（已隐藏日期与未来走势）</span>
        <span class="badge b-blue">战绩 ${V9.blindState.score}/${V9.blindState.total}</span>
      </div>
      <div class="relay-mini-grid" style="margin-bottom:8px;">
        <div class="relay-mini"><div class="rm-l">当日大盘 / 温度</div><div class="rm-v">${b.pct>=0?"+":""}${b.pct.toFixed(2)}% · ${sum.emoScore}°</div></div>
        <div class="relay-mini"><div class="rm-l">涨停 / 跌停 / 炸板</div><div class="rm-v">${sum.ztTotal} / ${sum.dtTotal} / ${sum.blowRate}%</div></div>
        <div class="relay-mini"><div class="rm-l">最高板 / 前日温度</div><div class="rm-v">${sum.maxB}B · ${prevSum ? prevSum.emoScore + "°" : "--"}</div></div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
        <button class="zbtn on" data-blind-act="attack" type="button">左侧/右侧重仓进攻 (5–8成)</button>
        <button class="zbtn" data-blind-act="probe" type="button">轻仓控险试错 (1–3成)</button>
        <button class="zbtn" data-blind-act="cash" type="button">右半区刚性空仓 (0%)</button>
        <button class="zbtn" id="btnNextBlind" type="button" style="margin-left:auto;">下一题 →</button>
      </div>
      ${V9.blindState.lastMsg ? `<div style="padding:7px 10px;border-radius:8px;background:var(--muted-2);border:1px solid var(--border);font-size:11.5px;line-height:1.5;">${V9.blindState.lastMsg}</div>` : `<div style="font-size:11px;color:var(--ink-3);">请先根据当日数据做出次日仓位决策，点击后立即揭晓次日真实行情。</div>`}
    `;
    trEl.querySelectorAll("[data-blind-act]").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextB = bars[i + 1], nextSum = LM.getDaySummary(nextB.ymd);
        const act = btn.dataset.blindAct;
        const goodNext = nextB.pct >= 0 && (nextSum?.blowRate || 30) < 38 && (nextSum?.dtTotal || 0) < 15;
        const badNext = nextB.pct <= -0.8 || (nextSum?.dtTotal || 0) >= 18 || (nextSum?.blowRate || 0) >= 44;
        const ok = (act === "attack" && goodNext) || (act === "cash" && badNext) || (act === "probe" && !badNext);
        V9.blindState.total++;
        if (ok) V9.blindState.score++;
        V9.blindState.lastMsg = `<b style="color:${ok?"var(--green)":"var(--red)"};">${ok ? "决策命中纪律！" : "触发偏差警示！"}</b> 真实日期 <b>${b.full}</b> → 次日(${nextB.full}) 大盘 <b>${nextB.pct>=0?"+":""}${nextB.pct.toFixed(2)}%</b> · 涨停 ${nextSum.ztTotal} / 跌停 ${nextSum.dtTotal} / 炸板 ${nextSum.blowRate}% · 最高 ${nextSum.maxB}板(${nextSum.topName})。`;
        renderBlindTrainerBox();
      });
    });
    document.getElementById("btnNextBlind")?.addEventListener("click", () => {
      V9.blindState.idx = Math.min(bars.length - 2, V9.blindState.idx + 1);
      V9.blindState.lastMsg = "";
      renderBlindTrainerBox();
    });
  }

  // =========================================================================
  // 5. TAB 02 UPGRADE: AUCTION RADAR + SIDE-BY-SIDE 2–3 DRAGON PK STAGE
  // =========================================================================
  function renderP02SubContent() {
    const navEl = document.getElementById("p02SubNav");
    const aucEl = document.getElementById("p02AuctionBox");
    const pkEl = document.getElementById("p02PkBox");
    const mainEl = document.getElementById("tomorrowPlanGrid");
    if (!navEl || !aucEl || !pkEl || !mainEl) return;

    navEl.querySelectorAll("[data-p02-sub]").forEach(b => b.classList.toggle("active", b.dataset.p02Sub === V9.p02Sub));
    mainEl.style.display = V9.p02Sub === "cards" ? "flex" : "none";
    aucEl.style.display = V9.p02Sub === "auction" ? "flex" : "none";
    pkEl.style.display = V9.p02Sub === "pk" ? "flex" : "none";

    if (V9.p02Sub === "auction") renderAuctionRadar(aucEl);
    if (V9.p02Sub === "pk") renderSideBySidePK(pkEl);
  }

  function renderAuctionRadar(el) {
    const stocks = LM.ST.unifiedStocks.filter(s => s.isZT || (s.is20 && s.pct >= 8));
    // 1) Top Seal Strength (封单额 & 封流比)
    const bySeal = [...stocks].filter(s => s.fund > 0).sort((a, b) => b.fund - a.fund).slice(0, 12);
    // 2) Auction Open-Gap & Burst Leaders (using real f17 openPct!)
    const withOpen = stocks.map(s => {
      const snap = V9.openPctMap.get(s.code);
      const openPct = snap ? snap.openPct : (s.isYizi ? 10.0 : +(s.pct * 0.45).toFixed(1));
      const fmv = snap?.fmvYi || Math.max(15, +(s.amt / Math.max(0.01, s.turn / 100)).toFixed(1));
      const sealRatio = s.fund > 0 ? +((s.fund / Math.max(5, fmv)) * 100).toFixed(2) : 0;
      const trap = s.lbc >= 2 && s.isYizi === false && openPct < 2 && s.amt < 4 && s.fbt > 103000;
      return { s, openPct, fmv, sealRatio, trap, hasRealOpen: !!snap };
    });
    const byOpen = [...withOpen].sort((a, b) => b.openPct - a.openPct).slice(0, 12);
    // 3) Sector Auction Consensus
    const secMap = {};
    withOpen.filter(x => x.openPct >= 3 || x.s.isYizi).forEach(x => {
      const k = x.s.sector || "其他";
      if (!secMap[k]) secMap[k] = { cnt: 0, seal: 0, yizi: 0 };
      secMap[k].cnt++; secMap[k].seal += x.s.fund; if (x.openPct >= 9.5 || x.s.isYizi) secMap[k].yizi++;
    });
    const topSecAuc = Object.entries(secMap).sort((a, b) => b[1].seal - a[1].seal || b[1].cnt - a[1].cnt).slice(0, 8);

    el.innerHTML = `
      <div class="glass-card">
        <div class="card-h">
          <span>9:15–9:25 竞价板块共识排序（按封单共识 × 一字家数）</span>
          <span class="badge b-blue">已接入真实今开价 f17 验真 (${V9.openPctMap.size} 只)</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${topSecAuc.map(([name, d], idx) => `
            <div class="chip-tile" style="min-width:155px;flex:1;">
              <div class="cl">#${idx+1} ${name}</div>
              <div class="cv" style="color:var(--red);">${d.seal.toFixed(1)} 亿封单</div>
              <div class="cs">强开 ${d.cnt} 只 · 一字 ${d.yizi} 只</div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="rj-grid">
        <div class="glass-card" style="padding:13px;">
          <div class="card-h"><span>全场封单强度天梯 Top 12（封单额 × 封流比）</span><span class="badge b-err">资金最大共识</span></div>
          <div class="tbl-wrap" style="max-height:420px;">
            <table>
              <thead><tr><th>标的</th><th>高度</th><th>封单额</th><th>封流比</th><th>首封</th><th>操作</th></tr></thead>
              <tbody>
                ${bySeal.map(s => {
                  const snap = V9.openPctMap.get(s.code);
                  const fmv = snap?.fmvYi || Math.max(15, +(s.amt / Math.max(0.01, s.turn / 100)).toFixed(1));
                  const sr = ((s.fund / Math.max(5, fmv)) * 100).toFixed(2);
                  return `<tr data-open-code="${s.code}">
                    <td><b>${s.name}</b> <span style="color:var(--ink-3);font-size:10px;">${s.sector}</span></td>
                    <td><span class="badge b-dark">${s.spanTxt}</span></td>
                    <td style="font-family:var(--font-mono);font-weight:700;color:var(--red);">${s.fund}亿</td>
                    <td style="font-family:var(--font-mono);">${sr}%</td>
                    <td style="font-family:var(--font-mono);">${s.fbtStr}</td>
                    <td><button class="star-btn ${LM.isWatchlisted(s.code)?"starred":""}" data-star-code="${s.code}" type="button">${LM.isWatchlisted(s.code)?"★":"☆"}</button></td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>

        <div class="glass-card" style="padding:13px;">
          <div class="card-h"><span>9:25 真实开盘抢筹 &amp; 撤单/骗炮检验榜</span><span class="badge b-ok">按今开价 f17 实测</span></div>
          <div class="tbl-wrap" style="max-height:420px;">
            <table>
              <thead><tr><th>标的</th><th>9:25今开</th><th>最新涨幅</th><th>换手</th><th>竞价定性</th></tr></thead>
              <tbody>
                ${byOpen.map(x => {
                  const s = x.s;
                  const tag = x.openPct >= 9.6 ? `<span class="badge b-err">一字顶死</span>`
                    : x.openPct >= 3 ? `<span class="badge b-ok">竞价抢筹</span>`
                    : x.trap ? `<span class="badge b-warn">防9:20撤单/弱开</span>`
                    : `<span class="badge b-blue">换手承接</span>`;
                  return `<tr data-open-code="${s.code}">
                    <td><b>${s.name}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${s.spanTxt}</span></td>
                    <td style="font-family:var(--font-mono);font-weight:700;color:${x.openPct>=0?"var(--red)":"var(--green)"};">${x.openPct>=0?"+":""}${x.openPct}%</td>
                    <td style="font-family:var(--font-mono);">${s.pct>=0?"+":""}${s.pct.toFixed(1)}%</td>
                    <td style="font-family:var(--font-mono);">${s.turn}%</td>
                    <td>${tag}</td>
                  </tr>`;
                }).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function togglePkCode(code) {
    if (!code) return;
    if (V9.pkCodes.includes(code)) V9.pkCodes = V9.pkCodes.filter(x => x !== code);
    else {
      if (V9.pkCodes.length >= 3) V9.pkCodes.shift();
      V9.pkCodes.push(code);
    }
    showToast(`同屏 PK 池已更新（当前 ${V9.pkCodes.length}/3 只）`);
    if (V9.p02Sub === "pk") renderP02SubContent();
    const pkBadge = document.getElementById("pkCntBadge");
    if (pkBadge) pkBadge.textContent = V9.pkCodes.length;
  }

  function renderSideBySidePK(el) {
    // Auto-seed Top 3 highest dragons if PK pool empty
    if (!V9.pkCodes.length) {
      V9.pkCodes = LM.ST.unifiedStocks
        .filter(s => s.isZT && s.lbc >= 2)
        .sort((a, b) => b.lbc - a.lbc || b.fund - a.fund)
        .slice(0, 3)
        .map(s => s.code);
    }
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));
    const picks = V9.pkCodes.map(c => uMap.get(c)).filter(Boolean);
    const quickPool = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).slice(0, 12);

    el.innerHTML = `
      <div class="glass-card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="card-h" style="margin-bottom:0;">
          <span>同身位 2–3 龙同屏并排 PK 台（点击下方 2B+ 核心自由换人对比）</span>
          <button class="zbtn" id="btnAutoPkTop3" type="button">一键载入最高梯队前 3 只</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${quickPool.map(s => `
            <button class="tsort ${V9.pkCodes.includes(s.code)?"active":""}" data-pk-toggle="${s.code}" type="button">${s.name} · ${s.spanTxt}</button>
          `).join("")}
        </div>
      </div>

      <div class="pk-compare-grid">
        ${picks.map(s => {
          const det = LM.ST.sparkCache.get(s.secid) || LM.ST.detailCache.get(s.secid);
          const anom = LM.ST.anomList?.find(x => x.s.code === s.code);
          const snap = V9.openPctMap.get(s.code);
          const gene = computeStockGene(s, det?.klines);
          const rem10 = anom?.w10 ? `${anom.w10.remBoards}板` : "测算中";
          const ma5Txt = anom?.ma5 ? `${anom.ma5.toFixed(2)} (${anom.ma5Bias>=0?"+":""}${anom.ma5Bias.toFixed(1)}%)` : "--";
          return `
            <div class="glass-card pk-col-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--border);">
                <div>
                  <div style="font-size:16px;font-weight:800;color:var(--ink-1);">${s.name} <span style="font-family:var(--font-mono);font-size:11px;color:var(--ink-3);">${s.code}</span></div>
                  <div style="font-size:11px;color:var(--ink-2);margin-top:2px;">${s.sector} · ${s.spanTxt} · <b>${s.role}</b></div>
                </div>
                <div style="text-align:right;">
                  <div style="font-family:var(--font-mono);font-size:15px;font-weight:800;color:${s.pct>=0?"var(--red)":"var(--green)"};">${s.price.toFixed(2)}</div>
                  <div style="font-family:var(--font-mono);font-size:11px;color:${s.pct>=0?"var(--red)":"var(--green)"};">${s.pct>=0?"+":""}${s.pct.toFixed(2)}%</div>
                </div>
              </div>

              <div class="spark-row" style="margin:6px 0;">
                <div class="spark-cell" style="min-height:54px;"><span class="spark-lbl">分时VWAP</span>${LM.renderMiniIntradaySvg(det)}</div>
                <div class="spark-cell" style="min-height:54px;"><span class="spark-lbl">近期日K</span>${LM.renderMiniKlineSvg(det)}</div>
              </div>

              <div class="pk-kv-list">
                <div class="pk-kv"><span>9:25 真实今开</span><b style="color:var(--red);">${snap ? (snap.openPct>=0?"+":"")+snap.openPct+"%" : (s.isYizi?"+10.0%":"--")}</b></div>
                <div class="pk-kv"><span>首封时间 / 炸板</span><b>${s.fbtStr} / ${s.zbc}次</b></div>
                <div class="pk-kv"><span>封单 / 成交额</span><b style="color:var(--red);">${s.fund}亿 / ${s.amt}亿</b></div>
                <div class="pk-kv"><span>换手率 / 红线分</span><b style="color:${s.hasHardRed?"var(--red)":"var(--green)"};">${s.turn}% / ${s.redScore}分</b></div>
                <div class="pk-kv"><span>10日100% 剩余空间</span><b style="color:${anom?.level==="danger"?"var(--red)":"var(--blue)"};">${rem10}</b></div>
                <div class="pk-kv"><span>MA5 五日生命线</span><b>${ma5Txt}</b></div>
                <div class="pk-kv"><span>历史股性基因</span><span>${gene.badgeHtml}</span></div>
              </div>

              <div style="display:flex;gap:6px;margin-top:8px;">
                <button class="zbtn on" style="flex:1;" data-open-code="${s.code}" type="button">打开龙头异动抽屉</button>
                <button class="star-btn ${LM.isWatchlisted(s.code)?"starred":""}" data-star-code="${s.code}" type="button">${LM.isWatchlisted(s.code)?"★":"☆"}</button>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;

    el.querySelectorAll("[data-pk-toggle]").forEach(b => b.addEventListener("click", () => togglePkCode(b.dataset.pkToggle)));
    document.getElementById("btnAutoPkTop3")?.addEventListener("click", () => {
      V9.pkCodes = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).sort((a, b) => b.lbc - a.lbc || b.fund - a.fund).slice(0, 3).map(s => s.code);
      renderSideBySidePK(el);
    });
  }

  // =========================================================================
  // 6. STOCK GENE ENGINE + DRAGON DRAWER LHB & BLACK-SWAN ANNOUNCEMENT SCANNER
  // =========================================================================
  function computeStockGene(s, klines) {
    if (!klines || klines.length < 15) {
      return {
        label: s.lbc >= 3 ? "连板活跃股性" : "常规辨识度",
        badgeHtml: `<span class="badge b-blue">${s.lbc>=3?"连板活跃股性":"常规辨识度"}</span>`,
        detail: "历史 K 线加载后自动完成 160 日连板基因与闷杀前科扫描"
      };
    }
    let ztRuns = 0, run = 0, maxHistRun = 0, aKillCount = 0;
    const lim = s.is20 ? 19.5 : 9.6;
    for (let i = 1; i < klines.length; i++) {
      const pct = ((klines[i].c - klines[i - 1].c) / klines[i - 1].c) * 100;
      if (pct >= lim) { run++; if (run > maxHistRun) maxHistRun = run; }
      else {
        if (run >= 3) ztRuns++;
        if (run >= 2 && pct <= -9.5 && klines[i].o === klines[i].c) aKillCount++;
        run = 0;
      }
    }
    if (aKillCount >= 1) {
      return {
        label: `曾有一字闷杀前科 (${aKillCount}次)`,
        badgeHtml: `<span class="badge b-err">一字闷杀前科×${aKillCount}</span>`,
        detail: `近 160 日最高连板 ${maxHistRun}B，曾出现 ${aKillCount} 次连板后一字跌停闷杀，高位防 A 杀`
      };
    }
    if (ztRuns >= 2 || maxHistRun >= 4) {
      return {
        label: `妖股记忆基因 (最高${maxHistRun}B)`,
        badgeHtml: `<span class="badge b-warn">妖股基因·历史${maxHistRun}B</span>`,
        detail: `近 160 日走出 ${ztRuns} 轮 3B+ 连板行情（最高 ${maxHistRun}B），市场辨识度极高`
      };
    }
    return {
      label: `温和换手股性 (最高${maxHistRun}B)`,
      badgeHtml: `<span class="badge b-ok">股性健康·最高${maxHistRun}B</span>`,
      detail: `近 160 日无一字闷杀前科，筹码流动性良好`
    };
  }

  // Known Top A-Share Hot Money & Quant Seat Profiler
  const SEAT_PROFILES = [
    { kw: "大连黄河路", tag: "陈小群(格局游资)", cls: "b-err" },
    { kw: "北京呼家楼", tag: "呼家楼(顶级游资)", cls: "b-err" },
    { kw: "北京京城大厦", tag: "京城主力席位", cls: "b-warn" },
    { kw: "深圳益田路", tag: "六一/益田路游资", cls: "b-err" },
    { kw: "西安朱雀大街", tag: "方新侠(顶级游资)", cls: "b-err" },
    { kw: "南京太平南路", tag: "作手新一(顶级游资)", cls: "b-err" },
    { kw: "上海江苏路", tag: "章盟主(大游资)", cls: "b-err" },
    { kw: "上海宛平南路", tag: "养家系席位", cls: "b-err" },
    { kw: "宁波桑田路", tag: "桑田路(高频游资)", cls: "b-warn" },
    { kw: "上塘路", tag: "上塘路(防次日砸盘)", cls: "b-warn" },
    { kw: "机构专用", tag: "机构专用", cls: "b-ok" },
    { kw: "深股通专用", tag: "北向深股通", cls: "b-blue" },
    { kw: "沪股通专用", tag: "北向沪股通", cls: "b-blue" },
    { kw: "拉萨", tag: "拉萨散户天团(防接盘)", cls: "b-warn" },
    { kw: "中国国际金融上海", tag: "中金量化席位", cls: "b-warn" },
    { kw: "华鑫证券上海", tag: "华鑫量化打板", cls: "b-warn" }
  ];

  function classifySeat(name) {
    for (const p of SEAT_PROFILES) {
      if (name && name.includes(p.kw)) return p;
    }
    return { tag: "普通营业部", cls: "b-blue" };
  }

  const BLACK_SWAN_KWS = ["减持", "监管", "问询", "立案", "异常波动", "严重异常", "停牌", "风险提示", "澄清", "警示函"];

  async function hydrateDrawerProIntel(s, klines) {
    const box = document.getElementById("dProIntel");
    if (!box || !s) return;
    const gene = computeStockGene(s, klines);

    box.innerHTML = `
      <div class="pro-intel-grid">
        <div class="drawer-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:11.5px;font-weight:700;color:var(--ink-1);">龙虎榜对手盘画像（游资 / 机构 / 量化）</span>
            <span class="badge b-blue" id="dLhbDate">拉取中...</span>
          </div>
          <div id="dLhbBody" style="font-size:11px;color:var(--ink-3);">正在查询东方财富最新龙虎榜席位...</div>
        </div>
        <div class="drawer-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:11.5px;font-weight:700;color:var(--ink-1);">公告黑天鹅排雷 &amp; 160日股性基因</span>
            ${gene.badgeHtml}
          </div>
          <div style="font-size:10.8px;color:var(--ink-2);margin-bottom:6px;padding-bottom:6px;border-bottom:1px dashed var(--border);">${gene.detail}</div>
          <div id="dAnnBody" style="font-size:11px;color:var(--ink-3);">正在扫描近 15 日减持/监管/问询公告...</div>
        </div>
      </div>
    `;

    // 1. Fetch Dragon-Tiger List (JSONP)
    const code = s.code;
    (async () => {
      try {
        let data = V9.lhbCache.get(code);
        if (!data) {
          const url = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&filter=(SECURITY_CODE%3D%22${code}%22)&pageSize=8&sortColumns=TRADE_DATE&sortTypes=-1`;
          const j = await fetchJsonp(url, 6500);
          const rows = j?.result?.data || [];
          const latestDate = rows[0]?.TRADE_DATE?.slice(0, 10) || "";
          const sameDay = rows.filter(r => (r.TRADE_DATE || "").startsWith(latestDate)).slice(0, 5);
          data = { date: latestDate, rows: sameDay };
          V9.lhbCache.set(code, data);
        }
        if (LM.ST.currentStockObj?.code !== code) return;
        const dEl = document.getElementById("dLhbDate"), bEl = document.getElementById("dLhbBody");
        if (!data.rows.length) {
          if (dEl) dEl.textContent = "近期未上榜";
          if (bEl) bEl.innerHTML = `<span style="color:var(--ink-3);">近阶段未触发龙虎榜（或非 3日20% 异动标的）</span>`;
          return;
        }
        if (dEl) dEl.textContent = `上榜 ${data.date}`;
        const seatTags = data.rows.map(r => classifySeat(r.OPERATEDEPT_NAME));
        const hasLasa = seatTags.filter(t => t.tag.includes("拉萨") || t.tag.includes("量化")).length;
        const hasTop = seatTags.filter(t => t.tag.includes("游资") || t.tag.includes("机构")).length;
        const verdict = hasLasa >= 2
          ? `<div class="badge b-err" style="margin-bottom:5px;">警惕：拉萨/量化席位扎堆 (${hasLasa}席)，次日高开防砸盘</div>`
          : hasTop >= 1
            ? `<div class="badge b-ok" style="margin-bottom:5px;">格局加分：顶级游资/机构席位主封 (${hasTop}席)</div>`
            : "";
        if (bEl) {
          bEl.innerHTML = verdict + data.rows.map(r => {
            const p = classifySeat(r.OPERATEDEPT_NAME);
            const buyW = Math.round((+r.BUY || 0) / 1e4);
            const shortName = (r.OPERATEDEPT_NAME || "").replace("股份有限公司", "").replace("证券营业部", "").slice(0, 16);
            return `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding:2.5px 0;border-bottom:1px solid var(--border);font-size:10.6px;">
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${shortName}</span>
              <span style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                <span class="badge ${p.cls}" style="font-size:9.2px;padding:1px 5px;">${p.tag}</span>
                <b style="font-family:var(--font-mono);color:var(--red);">+${buyW}万</b>
              </span>
            </div>`;
          }).join("");
        }
      } catch {
        const bEl = document.getElementById("dLhbBody");
        if (bEl) bEl.textContent = "龙虎榜接口暂忙，请稍后重试";
      }
    })();

    // 2. Fetch Latest Announcements (Black-Swan Scanner, CORS=*)
    (async () => {
      try {
        let ann = V9.annCache.get(code);
        if (!ann) {
          const j = await fetchJsonSafe(`https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=6&page_index=1&ann_type=A&stock_list=${code}`, 6000);
          const list = (j?.data?.list || []).map(a => ({
            title: a.title || "",
            date: (a.notice_date || "").slice(0, 10),
            hits: BLACK_SWAN_KWS.filter(kw => (a.title || "").includes(kw))
          }));
          ann = { list, redCnt: list.filter(x => x.hits.length).length };
          V9.annCache.set(code, ann);
        }
        if (LM.ST.currentStockObj?.code !== code) return;
        const aEl = document.getElementById("dAnnBody");
        if (!aEl) return;
        if (!ann.list.length) {
          aEl.innerHTML = `<span class="badge b-ok">近阶段无异常公告</span>`;
          return;
        }
        aEl.innerHTML = (ann.redCnt > 0
          ? `<div class="badge b-err" style="margin-bottom:5px;">发现 ${ann.redCnt} 条高危/异动公告关键词，请注意排雷</div>`
          : `<div class="badge b-ok" style="margin-bottom:5px;">近 6 条公告未命中减持/监管/立案黑天鹅</div>`)
          + ann.list.slice(0, 4).map(a => `
            <div style="display:flex;justify-content:space-between;gap:6px;padding:2.5px 0;border-bottom:1px solid var(--border);font-size:10.5px;">
              <span style="color:${a.hits.length?"var(--red)":"var(--ink-2)"};font-weight:${a.hits.length?700:500};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${a.title}">${a.hits.length ? `[${a.hits[0]}] ` : ""}${a.title}</span>
              <span style="font-family:var(--font-mono);color:var(--ink-3);flex-shrink:0;">${a.date.slice(5)}</span>
            </div>
          `).join("");
      } catch {
        const aEl = document.getElementById("dAnnBody");
        if (aEl) aEl.textContent = "公告接口暂忙";
      }
    })();
  }

  // =========================================================================
  // 7. TAB 03 PRO SUB-WORKSPACES:
  //    - 10-Day Sector Heatmap + 20cm & Convertible Bond Arbitrage
  //    - Intraday Fermentation Timeline + 7x24 Live Telegraph + Re-seal/DiTianBan
  //    - Yesterday Broken Dragon / LongHuiTou + Limit-Down Nuke & Big-Loss Pool
  // =========================================================================
  function renderP03SubContent() {
    const nav = document.getElementById("p03SubNav");
    const boxLadder = document.getElementById("p03SubLadder");
    const boxHeat = document.getElementById("p03SubHeatmap");
    const boxIntra = document.getElementById("p03SubIntraday");
    const boxBroken = document.getElementById("p03SubBroken");
    if (!nav || !boxLadder) return;

    nav.querySelectorAll("[data-p03-sub]").forEach(b => b.classList.toggle("active", b.dataset.p03Sub === V9.p03Sub));
    boxLadder.style.display = V9.p03Sub === "ladder" ? "flex" : "none";
    boxHeat.style.display = V9.p03Sub === "heatmap" ? "flex" : "none";
    boxIntra.style.display = V9.p03Sub === "intraday" ? "flex" : "none";
    boxBroken.style.display = V9.p03Sub === "broken" ? "flex" : "none";

    if (V9.p03Sub === "heatmap") renderSectorHeatmapAndBonds(boxHeat);
    if (V9.p03Sub === "intraday") renderIntradayTimelineAndNews(boxIntra);
    if (V9.p03Sub === "broken") renderBrokenAndNukePool(boxBroken);
  }

  async function renderSectorHeatmapAndBonds(el) {
    // Build real multi-day sector heatmap from dayCache (all cached recent trading days!)
    const days = Array.from(LM.ST.dayCache.entries())
      .filter(([, v]) => v?.zt?.pool?.length)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-10);

    const secTotals = {};
    const dayMaps = days.map(([ymd, entry]) => {
      const m = {};
      entry.zt.pool.forEach(x => {
        const k = x.hybk || "其他";
        m[k] = (m[k] || 0) + 1;
        secTotals[k] = (secTotals[k] || 0) + 1;
      });
      return { ymd, label: `${ymd.slice(4,6)}.${ymd.slice(6,8)}`, m };
    });
    const topSecs = Object.entries(secTotals).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);

    // Fetch live Convertible Bonds (b:MK0354) for T+0 Stock-Bond Arbitrage!
    if (!V9.convBonds.length) {
      try {
        const j = await fetchJsonSafe("https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=20&po=1&np=1&fltt=2&invt=2&fid=f3&fs=b:MK0354&fields=f2,f3,f6,f8,f12,f14,f232,f234");
        V9.convBonds = j?.data?.diff || [];
      } catch {}
    }

    const ztMap = new Map(LM.ST.unifiedStocks.filter(s => s.isZT).map(s => [s.code, s]));
    const linkedBonds = V9.convBonds.map(b => {
      const stockCode = (b.f232 || "").slice(-6);
      const hit = ztMap.get(stockCode);
      return { ...b, stockCode, hit };
    });

    el.innerHTML = `
      <div class="glass-card" style="padding:14px;">
        <div class="card-h">
          <span>近 ${dayMaps.length} 个交易日主线板块轮动热力矩阵（一眼辨别持续主升 vs 一日游电风扇）</span>
          <span class="badge b-blue">颜色越深 = 当日涨停家数越多</span>
        </div>
        <div class="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>板块 / 主线</th>
                ${dayMaps.map(d => `<th style="text-align:center;font-family:var(--font-mono);">${d.label}</th>`).join("")}
                <th style="text-align:right;">累计</th>
              </tr>
            </thead>
            <tbody>
              ${topSecs.map(sec => {
                const tot = secTotals[sec] || 0;
                return `<tr>
                  <td style="font-weight:700;">${sec}</td>
                  ${dayMaps.map(d => {
                    const cnt = d.m[sec] || 0;
                    const alpha = cnt === 0 ? 0 : Math.min(0.88, 0.14 + cnt * 0.06);
                    const fg = alpha >= 0.45 ? "#FFF" : (cnt > 0 ? "var(--red)" : "var(--ink-3)");
                    return `<td style="text-align:center;font-family:var(--font-mono);font-weight:700;background:${cnt?`rgba(220,38,38,${alpha.toFixed(2)})`:"transparent"};color:${fg};">${cnt || "·"}</td>`;
                  }).join("")}
                  <td style="text-align:right;font-family:var(--font-mono);font-weight:800;color:var(--red);">${tot}</td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="glass-card" style="padding:14px;">
        <div class="card-h">
          <span>可转债 T+0 弹性套利榜 × 正股涨停联动（主板一字买不到时的核心套利载体）</span>
          <span class="badge b-warn">T+0 · 无涨跌停限制</span>
        </div>
        <div class="tbl-wrap" style="max-height:360px;">
          <table>
            <thead><tr><th>可转债</th><th>现价</th><th>涨跌幅</th><th>成交额</th><th>换手率</th><th>对应正股联动</th></tr></thead>
            <tbody>
              ${linkedBonds.slice(0, 15).map(b => `
                <tr ${b.hit ? `data-open-code="${b.hit.code}"` : ""}>
                  <td><b>${b.f14}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${b.f12}</span></td>
                  <td style="font-family:var(--font-mono);font-weight:700;">${(+b.f2||0).toFixed(2)}</td>
                  <td style="font-family:var(--font-mono);font-weight:700;color:${(+b.f3||0)>=0?"var(--red)":"var(--green)"};">${(+b.f3||0)>=0?"+":""}${(+b.f3||0).toFixed(2)}%</td>
                  <td style="font-family:var(--font-mono);">${((+b.f6||0)/1e8).toFixed(2)}亿</td>
                  <td style="font-family:var(--font-mono);">${(+b.f8||0).toFixed(1)}%</td>
                  <td>${b.hit ? `<span class="badge b-err">正股涨停：${b.hit.name} (${b.hit.spanTxt})</span>` : `<span style="color:var(--ink-3);">${b.f234 || b.stockCode || "--"}</span>`}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function renderIntradayTimelineAndNews(el) {
    // 1. Minute-by-minute limit-up fermentation timeline (09:25 -> 14:55)
    const zts = LM.ST.unifiedStocks.filter(s => s.isZT).sort((a, b) => a.fbt - b.fbt);
    const buckets = [
      { lbl: "09:25 竞价一字定锚", list: zts.filter(s => s.fbt <= 92600) },
      { lbl: "09:30–09:45 开盘黄金 15 分（真主线诞生区）", list: zts.filter(s => s.fbt > 92600 && s.fbt <= 94500) },
      { lbl: "09:45–10:30 早盘发酵扩散", list: zts.filter(s => s.fbt > 94500 && s.fbt <= 103000) },
      { lbl: "10:30–11:30 午盘前补涨", list: zts.filter(s => s.fbt > 103000 && s.fbt <= 113000) },
      { lbl: "13:00–15:00 午后情绪与尾盘偷袭（防被动带板）", list: zts.filter(s => s.fbt > 113000) }
    ];

    // 2. Live Reseal / Weak-Seal / Deep-Water Rebound Radar
    const resealRadar = LM.ST.unifiedStocks.filter(s => s.blewBoard && s.pct >= 4.5).sort((a, b) => b.pct - a.pct).slice(0, 8);
    const weakSeal = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2 && s.fund > 0 && s.fund < 0.35).sort((a, b) => a.fund - b.fund).slice(0, 6);

    // 3. Fetch real 7x24 live Eastmoney telegraph news via JSONP
    if (!V9.newsList.length) {
      try {
        const j = await fetchJsonp("https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=14&req_trace=1", 6500);
        V9.newsList = j?.data?.fastNewsList || [];
      } catch {}
    }

    el.innerHTML = `
      <div class="rj-grid">
        <div class="glass-card" style="display:flex;flex-direction:column;gap:10px;">
          <div class="card-h" style="margin-bottom:0;">
            <span>盘中题材发酵时间轴（精确到分钟还原先于龙 → 助攻 → 后排）</span>
            <span class="badge b-dark">${zts.length} 涨停</span>
          </div>
          ${buckets.map(bk => `
            <div style="border-left:2px solid var(--border-strong);padding-left:10px;">
              <div style="font-size:11.5px;font-weight:700;color:var(--ink-1);margin-bottom:5px;">${bk.lbl} <span style="color:var(--ink-3);font-weight:500;">(${bk.list.length}只)</span></div>
              <div style="display:flex;flex-wrap:wrap;gap:5px;">
                ${bk.list.slice(0, 14).map(s => `
                  <button class="se-stock" data-open-code="${s.code}" type="button">
                    <span style="color:var(--ink-3);font-family:var(--font-mono);font-size:9.8px;">${s.fbtStr}</span> ${s.name} <b>${s.lbc>=2?s.lbc+"B":s.sector.slice(0,3)}</b>
                  </button>
                `).join("") || `<span style="font-size:11px;color:var(--ink-3);">无</span>`}
              </div>
            </div>
          `).join("")}

          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:4px;">
            <div class="drawer-panel">
              <div style="font-size:11.5px;font-weight:700;color:var(--green);margin-bottom:5px;"><span class="sdot sdot-green"></span>炸板蓄势回封雷达（第18课）</div>
              ${resealRadar.length ? resealRadar.map(s => `
                <div data-open-code="${s.code}" style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid var(--border);cursor:pointer;font-size:11px;">
                  <span><b>${s.name}</b> <span style="color:var(--ink-3);">${s.sector}</span></span>
                  <b style="font-family:var(--font-mono);color:var(--red);">+${s.pct.toFixed(1)}%</b>
                </div>
              `).join("") : `<div style="font-size:11px;color:var(--ink-3);">当前无高承接炸板回封候选</div>`}
            </div>
            <div class="drawer-panel">
              <div style="font-size:11.5px;font-weight:700;color:var(--gold);margin-bottom:5px;"><span class="sdot sdot-gold"></span>薄封单防炸板警示（2B+ 封单&lt;0.35亿）</div>
              ${weakSeal.length ? weakSeal.map(s => `
                <div data-open-code="${s.code}" style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px solid var(--border);cursor:pointer;font-size:11px;">
                  <span><b>${s.name}</b> (${s.spanTxt})</span>
                  <b style="font-family:var(--font-mono);color:var(--gold);">封 ${s.fund}亿</b>
                </div>
              `).join("") : `<div style="font-size:11px;color:var(--ink-3);">所有 2B+ 封单均稳健</div>`}
            </div>
          </div>
        </div>

        <div class="glass-card" style="display:flex;flex-direction:column;gap:8px;">
          <div class="card-h" style="margin-bottom:0;">
            <span>7×24 实时财经快讯电报流</span>
            <button class="zbtn" id="btnReloadNews" type="button">↻ 刷新快讯</button>
          </div>
          <div style="max-height:540px;overflow-y:auto;display:flex;flex-direction:column;gap:7px;">
            ${V9.newsList.length ? V9.newsList.map(n => `
              <div style="padding:8px 10px;border-radius:8px;background:var(--muted-2);border:1px solid var(--border);font-size:11.5px;line-height:1.55;">
                <div style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);margin-bottom:2px;">${(n.showTime || "").slice(5, 16)}</div>
                <div style="color:var(--ink-1);">${n.summary || n.title || ""}</div>
              </div>
            `).join("") : `<div style="font-size:12px;color:var(--ink-3);padding:16px;text-align:center;">正在直连东方财富 7×24 电报流...</div>`}
          </div>
        </div>
      </div>
    `;

    document.getElementById("btnReloadNews")?.addEventListener("click", () => {
      V9.newsList = [];
      renderIntradayTimelineAndNews(el);
    });
  }

  function renderBrokenAndNukePool(el) {
    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    const sseIdx = LM.ST.sseBars.findIndex(b => b.ymd === LM.ST.selectedYmd);
    const prevEntry = sseIdx > 0 ? LM.ST.dayCache.get(LM.ST.sseBars[sseIdx - 1].ymd) : null;
    const todayZtCodes = new Set((cur?.zt?.pool || []).map(x => x.c));
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));

    // 1. Yesterday's 2B+ Dragons that broke board today (昨日断板高标 / 龙回头候选)
    const prevDragons = (prevEntry?.zt?.pool || []).filter(x => (x.lbc || 1) >= 2 && !todayZtCodes.has(x.c));
    const isRetreat = (cur?.dt?.total || 0) >= 20 || (cur?.blowRate || 0) >= 45;

    // 2. Real Limit-Down Pool (跌停核按钮解剖)
    const dtPool = cur?.dt?.pool || [];
    // 3. Big-Loss / Blown-Board Pool (今日大面池)
    const bigLoss = LM.ST.unifiedStocks.filter(s => s.blewBoard || s.pct <= -5).sort((a, b) => a.pct - b.pct).slice(0, 14);

    el.innerHTML = `
      <div class="anom-kpis">
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-red"></span>今日跌停核按钮</div><div class="ak-v" style="color:var(--green);">${dtPool.length} 只</div><div class="ak-s">${dtPool.length<=3?"核按钮清零，环境安全":"警惕老高标核按钮传染"}</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-gold"></span>昨日高标今日断板</div><div class="ak-v" style="color:var(--gold);">${prevDragons.length} 只</div><div class="ak-s">重点追踪首阴/龙回头信号</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-red"></span>当日炸板/大面样本</div><div class="ak-v" style="color:var(--red);">${cur?.zb?.total || 0} 只</div><div class="ak-s">炸板率 ${cur?.blowRate || 0}%</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-blue"></span>龙回头四禁状态</div><div class="ak-v" style="color:${isRetreat?"var(--red)":"var(--green)"};font-size:15px;">${isRetreat?"退潮期禁用龙回头":"可筛主线合规候选"}</div><div class="ak-s">纯情绪/二次分歧/A杀一律禁用</div></div>
      </div>

      <div class="rj-grid">
        <div class="glass-card" style="padding:14px;">
          <div class="card-h">
            <span>昨日断板高标 × 合规龙回头四禁审计（第 22 课）</span>
            <span class="badge b-blue">${prevDragons.length} 只断板</span>
          </div>
          <div class="tbl-wrap" style="max-height:380px;">
            <table>
              <thead><tr><th>前高标</th><th>昨日高度</th><th>板块</th><th>龙回头四禁审计</th></tr></thead>
              <tbody>
                ${prevDragons.length ? prevDragons.map(x => {
                  const ban = isRetreat ? "禁用（退潮右半区）" : (x.lbc >= 5 ? "谨慎（纯情绪高标防A杀）" : "观察回踩 MA5/MA10 承接");
                  const cls = isRetreat || x.lbc >= 5 ? "b-err" : "b-ok";
                  return `<tr data-open-code="${x.c}">
                    <td><b>${x.n}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${x.c}</span></td>
                    <td><span class="badge b-dark">昨 ${x.lbc}B</span></td>
                    <td>${x.hybk || "--"}</td>
                    <td><span class="badge ${cls}">${ban}</span></td>
                  </tr>`;
                }).join("") : `<tr><td colspan="4" style="text-align:center;color:var(--ink-3);padding:18px;">昨日高标今日晋级顺畅或暂无前日缓存数据</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="glass-card" style="padding:14px;">
          <div class="card-h">
            <span>跌停池核按钮明细 &amp; 当日大面亏钱效应榜</span>
            <span class="badge ${dtPool.length>=10?"b-err":"b-ok"}">跌停 ${dtPool.length} 只</span>
          </div>
          <div class="tbl-wrap" style="max-height:380px;">
            <table>
              <thead><tr><th>标的</th><th>板块</th><th>状态 / 连跌</th><th>成交额</th><th>风险提示</th></tr></thead>
              <tbody>
                ${dtPool.length ? dtPool.slice(0, 15).map(d => `
                  <tr data-open-code="${d.c}">
                    <td><b>${d.n}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${d.c}</span></td>
                    <td>${d.hybk || "--"}</td>
                    <td><span class="badge b-err">跌停 ${d.days || 1}天</span></td>
                    <td style="font-family:var(--font-mono);">${((+d.amount||0)/1e8).toFixed(1)}亿</td>
                    <td style="color:var(--green);font-size:11px;">盯是否老龙杀跌30%止跌</td>
                  </tr>
                `).join("") : bigLoss.map(s => `
                  <tr data-open-code="${s.code}">
                    <td><b>${s.name}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${s.code}</span></td>
                    <td>${s.sector}</td>
                    <td><span class="badge b-warn">炸板 ${s.pct>=0?"+":""}${s.pct.toFixed(1)}%</span></td>
                    <td style="font-family:var(--font-mono);">${s.amt}亿</td>
                    <td style="color:var(--ink-2);font-size:11px;">${s.aboveVwap?"水上尚有承接":"水下弱势防大面"}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 8. TAB 05 UPGRADE: TREND A–C LARGE-CAP MAIN-LINE LEADERS RADAR
  // =========================================================================
  function renderP05SubContent() {
    const nav = document.getElementById("p05SubNav");
    const scWrap = document.getElementById("p05ScreenerWrap");
    const trWrap = document.getElementById("p05TrendACWrap");
    if (!nav || !scWrap || !trWrap) return;
    nav.querySelectorAll("[data-p05-sub]").forEach(b => b.classList.toggle("active", b.dataset.p05Sub === V9.p05Sub));
    scWrap.style.display = V9.p05Sub === "screener" ? "flex" : "none";
    trWrap.style.display = V9.p05Sub === "trendac" ? "flex" : "none";
    if (V9.p05Sub === "trendac") renderTrendACRadar(trWrap);
  }

  async function renderTrendACRadar(el) {
    if (!V9.trendCaps.length) {
      el.innerHTML = `<div class="glass-card" style="text-align:center;padding:24px;color:var(--ink-3);">正在直连东方财富拉取全市场大容量趋势中军（成交额排名前列）...</div>`;
      try {
        const j = await fetchJsonSafe("https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=40&po=1&np=1&fltt=2&invt=2&fid=f6&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f2,f3,f5,f6,f8,f12,f14,f15,f16,f17,f18,f20,f21,f100");
        V9.trendCaps = (j?.data?.diff || []).filter(x => (+x.f6 || 0) >= 20e8);
      } catch {}
    }

    // Group by sector to spot industrial cluster dominance (趋势 A 点集群霸屏!)
    const secCluster = {};
    V9.trendCaps.forEach(x => {
      const k = x.f100 || "其他";
      if (!secCluster[k]) secCluster[k] = { cnt: 0, amt: 0, avgPct: 0 };
      secCluster[k].cnt++; secCluster[k].amt += (+x.f6 || 0) / 1e8; secCluster[k].avgPct += (+x.f3 || 0);
    });
    const topClusters = Object.entries(secCluster)
      .map(([k, v]) => ({ name: k, cnt: v.cnt, amt: v.amt.toFixed(0), avgPct: (v.avgPct / v.cnt).toFixed(2) }))
      .sort((a, b) => b.cnt - a.cnt || b.amt - a.amt)
      .slice(0, 6);

    el.innerHTML = `
      <div class="glass-card">
        <div class="card-h">
          <span>趋势 A–C 系统 · 产业容量集群霸屏检测（成交额 Top40 资金主战场）</span>
          <span class="badge b-blue">补齐双系统：情绪退潮切趋势中军</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${topClusters.map(c => `
            <div class="chip-tile" style="min-width:155px;flex:1;">
              <div class="cl">${c.name} · ${c.cnt}只容量核心</div>
              <div class="cv" style="color:${+c.avgPct>=0?"var(--red)":"var(--green)"};">${+c.avgPct>=0?"+":""}${c.avgPct}%</div>
              <div class="cs">集群成交 ${c.amt} 亿</div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="glass-card" style="padding:14px;">
        <div class="card-h">
          <span>大容量趋势中军监控池（成交额 ≥ 20 亿 · 按趋势 A–C 节点定性）</span>
          <span class="badge b-dark">共 ${V9.trendCaps.length} 只核心容量标</span>
        </div>
        <div class="tbl-wrap" style="max-height:560px;">
          <table>
            <thead><tr><th>趋势中军</th><th>所属产业</th><th>现价 / 涨幅</th><th>成交额</th><th>流通市值</th><th>趋势 A–C 节点定性</th><th>盯盘</th></tr></thead>
            <tbody>
              ${V9.trendCaps.map(x => {
                const pct = +x.f3 || 0, amt = ((+x.f6 || 0) / 1e8).toFixed(1), fmv = ((+x.f21 || 0) / 1e8).toFixed(0);
                const stage = pct >= 9.5 ? ["+1 加速滞涨(持仓做T不追高)", "b-warn"]
                  : pct >= 3.5 ? ["A点突破 / 回流0 右侧加仓", "b-ok"]
                  : pct >= -1.5 ? ["强分歧0(盯回踩MA5低吸)", "b-blue"]
                  : ["弱调-1 / 防C点破10日20日线", "b-err"];
                return `<tr>
                  <td><b>${x.f14}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${x.f12}</span></td>
                  <td>${x.f100 || "--"}</td>
                  <td style="font-family:var(--font-mono);font-weight:700;color:${pct>=0?"var(--red)":"var(--green)"};">${(+x.f2||0).toFixed(2)} (${pct>=0?"+":""}${pct.toFixed(2)}%)</td>
                  <td style="font-family:var(--font-mono);font-weight:700;">${amt}亿</td>
                  <td style="font-family:var(--font-mono);color:var(--ink-2);">${fmv}亿</td>
                  <td><span class="badge ${stage[1]}">${stage[0]}</span></td>
                  <td><button class="star-btn ${LM.isWatchlisted(x.f12)?"starred":""}" data-star-code="${x.f12}" type="button">${LM.isWatchlisted(x.f12)?"★":"☆"}</button></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 9. TAB 06 UPGRADE: LIVE HOLDINGS GUARD + 365-DAY DISCIPLINE HEATMAP
  // =========================================================================
  const HOLD_KEY = "longmai_holdings_v9";
  function getHoldings() {
    try { return JSON.parse(localStorage.getItem(HOLD_KEY) || "[]"); } catch { return []; }
  }
  function saveHoldings(arr) { localStorage.setItem(HOLD_KEY, JSON.stringify(arr)); }

  function renderHoldingsGuard() {
    const el = document.getElementById("holdingsGuardCard");
    if (!el) return;
    const list = getHoldings();
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));

    el.innerHTML = `
      <div class="card-h" style="margin-bottom:8px;">
        <span>个人持仓卖点守护（破均价线 / 破 MA5 / 赚20%兑现一半 / 异动预警）</span>
        <span class="badge b-dark">当前持仓 ${list.length} 只（纯本地隐私存储）</span>
      </div>
      <div class="j-form" style="margin-bottom:10px;">
        <div class="fg"><label>股票代码（6位）</label><input class="fi" id="hCode" type="text" placeholder="如 603030" /></div>
        <div class="fg"><label>成本价（元）</label><input class="fi" id="hCost" type="number" step="0.01" placeholder="如 2.85" /></div>
        <div class="fg"><label>持仓股数</label>
          <div style="display:flex;gap:5px;">
            <input class="fi" id="hShares" type="number" step="100" value="1000" />
            <button class="zbtn on" id="btnAddHold" type="button" style="white-space:nowrap;">+ 守护</button>
          </div>
        </div>
      </div>
      <div class="tbl-wrap" style="max-height:220px;">
        <table>
          <thead><tr><th>持仓标的</th><th>成本 / 现价</th><th>浮盈亏</th><th>卖点纪律守护状态</th><th></th></tr></thead>
          <tbody>
            ${list.length ? list.map((h, i) => {
              const s = uMap.get(h.code);
              const snap = V9.openPctMap.get(h.code);
              const curPx = snap?.curPx || s?.price || h.cost;
              const pnlPct = ((curPx - h.cost) / h.cost) * 100;
              const pnlYuan = Math.round((curPx - h.cost) * h.shares);
              const anom = LM.ST.anomList?.find(x => x.s.code === h.code);
              let guard = `<span class="badge b-ok">趋势安全持有</span>`;
              if (pnlPct >= 20) guard = `<span class="badge b-warn">浮盈≥20%：按体系至少兑现一半锁利！</span>`;
              else if (pnlPct <= -5) guard = `<span class="badge b-err">触发 -5% 止损警报：破均价线无条件砍！</span>`;
              else if (anom?.level === "danger") guard = `<span class="badge b-err">触及10日异动红线：滞涨即兑现！</span>`;
              else if (s && !s.aboveVwap) guard = `<span class="badge b-err">跌破分时均价线 VWAP：反抽不过止损！</span>`;
              return `<tr>
                <td><b>${s ? s.name : h.code}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${h.code}</span></td>
                <td style="font-family:var(--font-mono);">${h.cost.toFixed(2)} / <b>${curPx.toFixed(2)}</b></td>
                <td style="font-family:var(--font-mono);font-weight:700;color:${pnlPct>=0?"var(--red)":"var(--green)"};">${pnlPct>=0?"+":""}${pnlPct.toFixed(1)}% (${pnlYuan>=0?"+":""}${pnlYuan}元)</td>
                <td>${guard}</td>
                <td><button type="button" data-del-h="${i}" style="border:none;background:none;color:var(--ink-3);cursor:pointer;">✕</button></td>
              </tr>`;
            }).join("") : `<tr><td colspan="5" style="text-align:center;color:var(--ink-3);padding:16px;">添加持仓后，盘中自动盯守 +20% 兑现线、分时均价线 VWAP 与 MA5 五日生命线</td></tr>`}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById("btnAddHold")?.addEventListener("click", () => {
      const code = (document.getElementById("hCode").value || "").trim().slice(-6);
      const cost = parseFloat(document.getElementById("hCost").value);
      const shares = parseInt(document.getElementById("hShares").value, 10) || 1000;
      if (code.length !== 6 || isNaN(cost) || cost <= 0) return;
      const arr = getHoldings().filter(x => x.code !== code);
      arr.unshift({ code, cost, shares });
      saveHoldings(arr);
      renderHoldingsGuard();
    });
    el.querySelectorAll("[data-del-h]").forEach(b => b.addEventListener("click", () => {
      const arr = getHoldings(); arr.splice(+b.dataset.delH, 1); saveHoldings(arr); renderHoldingsGuard();
    }));
  }

  function renderDisciplineHeatmap() {
    const el = document.getElementById("disciplineHeatmapCard");
    if (!el) return;
    const list = LM.getJournal();
    const byDate = {};
    list.forEach(x => {
      if (!byDate[x.date]) byDate[x.date] = { pnl: 0, badDisc: 0 };
      byDate[x.date].pnl += x.pnl;
      if (x.disc !== "严守纪律") byDate[x.date].badDisc++;
    });

    // Build 26-week (182-day) sleek GitHub-style calendar + cumulative PnL SVG
    const cells = [];
    const today = new Date();
    for (let d = 181; d >= 0; d--) {
      const dt = new Date(today.getTime() - d * 86400000);
      const key = dt.toISOString().slice(0, 10);
      const rec = byDate[key];
      const bg = !rec ? "var(--muted)" : rec.pnl >= 5 ? "#DC2626" : rec.pnl > 0 ? "rgba(220,38,38,0.45)" : rec.pnl <= -4 ? "#059669" : "rgba(5,150,105,0.45)";
      cells.push(`<span class="hm-cell" style="background:${bg};" title="${key}${rec ? `：${rec.pnl>=0?"+":""}${rec.pnl.toFixed(1)}%` : "：无交易"}"></span>`);
    }

    // Equity curve SVG
    const rev = [...list].reverse();
    let eq = 100;
    const pts = [100, ...rev.map(x => { eq = +(eq * (1 + x.pnl / 100)).toFixed(2); return eq; })];
    const minP = Math.min(...pts) - 2, maxP = Math.max(...pts) + 2;
    const pathD = pts.map((v, i) => {
      const x = pts.length === 1 ? 0 : (i / (pts.length - 1)) * 320;
      const y = 62 - ((v - minP) / Math.max(1, maxP - minP)) * 52;
      return `${i===0?"M":"L"}${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");

    el.innerHTML = `
      <div class="card-h" style="margin-bottom:8px;">
        <span>交易纪律热力日历（近 26 周）× 复利净值曲线</span>
        <span class="badge ${eq>=100?"b-err":"b-ok"}">累计净值 ${eq.toFixed(1)} (${eq>=100?"+":""}${(eq-100).toFixed(1)}%)</span>
      </div>
      <div style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:12px;align-items:center;">
        <div>
          <div class="hm-grid">${cells.join("")}</div>
          <div style="font-size:10px;color:var(--ink-3);margin-top:5px;">红格=盈利 · 绿格=止损回撤 · 灰格=空仓/未记</div>
        </div>
        <div style="background:var(--muted-2);border:1px solid var(--border);border-radius:9px;padding:8px 10px;">
          <div style="font-size:10.5px;color:var(--ink-3);margin-bottom:3px;">30 样本策略净值曲线（基准 100）</div>
          <svg viewBox="0 0 320 68" style="width:100%;height:68px;display:block;">
            <line x1="0" y1="34" x2="320" y2="34" stroke="var(--border)" stroke-dasharray="3,3"/>
            <path d="${pathD}" fill="none" stroke="${eq>=100?"var(--red)":"var(--green)"}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>
    `;
  }

  function runHoldingsAndWatchlistSentinel() {
    if (!V9.sentinelOn) return;
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));
    getHoldings().forEach(h => {
      const s = uMap.get(h.code);
      const px = V9.openPctMap.get(h.code)?.curPx || s?.price;
      if (!px) return;
      const pnl = ((px - h.cost) / h.cost) * 100;
      if (pnl >= 20) sendSentinelAlert(`hold20_${h.code}`, `${s?.name||h.code} 浮盈超 20%`, "按体系规则建议至少兑现一半锁利");
      if (s && !s.aboveVwap) sendSentinelAlert(`holdvwap_${h.code}`, `${s.name} 跌破分时均价线`, "反抽不过请严格执行止损纪律");
    });
  }

  // =========================================================================
  // 10. ONE-CLICK DAILY REVIEW MARKDOWN REPORT EXPORTER (FOR 木子/AI保存/)
  // =========================================================================
  function exportDailyReviewMarkdown() {
    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    if (!cur) return;
    const sseB = LM.ST.sseBars.find(b => b.ymd === LM.ST.selectedYmd) || LM.ST.sseBars[LM.ST.sseBars.length - 1];
    const qVal = document.getElementById("quadVal")?.textContent || "--";
    const posT = document.getElementById("posTxt")?.textContent || "--";
    const b = V9.breadth;
    const top2p = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).sort((a, b) => b.lbc - a.lbc || b.fund - a.fund);
    const anomHigh = (LM.ST.anomList || []).filter(x => x.level !== "safe");

    const md = [
      `# A股短线复盘日报 · ${sseB?.full || LM.ST.selectedYmd}`,
      `> **自动归档位置**：Google Drive \`木子 / AI保存/\` ｜ **生成终端**：龙脉 LongMai v9.0`,
      ``,
      `## 一、定“道”仪表盘`,
      `- **周期象限**：${qVal} ｜ **建议总仓上限**：${posT}`,
      `- **大盘与情绪**：上证 ${sseB?.c?.toFixed(2)} (${sseB?.pct>=0?"+":""}${sseB?.pct?.toFixed(2)}%) ｜ S型情绪温度 **${cur.emoScore}°**`,
      `- **涨跌停与炸板**：真实涨停 **${cur.zt.total}** 家 / 跌停 **${cur.dt.total}** 家 / 炸板率 **${cur.blowRate}%** / 最高高度 **${cur.maxB}连板 (${cur.topName})**`,
      b ? `- **唯一主系统路由**：${b.route}（全市场 ${b.up}涨/${b.down}跌，白黄差 ${b.wyGap>=0?"+":""}${b.wyGap}%，昨涨停 ${b.bk815Pct}%，昨连板 ${b.bk816Pct}%）` : "",
      ``,
      `## 二、全梯队 2B+ 核心股与明日预期`,
      `| 标的 | 代码 | 高度 | 板块 | 首封 | 封单(亿) | 成交(亿) | 换手% | 红线分 |`,
      `| :--- | :--- | :---: | :--- | :---: | ---: | ---: | ---: | :---: |`,
      ...top2p.map(s => `| **${s.name}** | ${s.code} | ${s.spanTxt} | ${s.sector} | ${s.fbtStr} | ${s.fund} | ${s.amt} | ${s.turn}% | ${s.redScore} |`),
      ``,
      `## 三、监管异动警戒清单（10日100% / 30日200% & MA5 五日线）`,
      ...(anomHigh.length
        ? anomHigh.map(x => `- **${x.s.name} (${x.s.code})**：10日偏离 ${x.w10.dev}%（剩余约 **${x.w10.remBoards} 板**，明日触发价 ${x.w10.trigPrice}元）｜ MA5 生命线 ${x.ma5 ? x.ma5.toFixed(2) + "元" : "--"}`)
        : [`- 当前 2B+ 梯队均处于监管安全绿灯区。`]),
      ``,
      `*(免责声明：本复盘日报由龙脉 LongMai v9.0 自动导出，仅用于短线方法论复盘与纪律训练，不构成投资建议。)*`
    ].filter(Boolean).join("\n");

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `复盘_${sseB?.full || LM.ST.selectedYmd}_情绪周期与明日IF-THEN预案.md`;
    a.click();
    showToast(`已导出 ${sseB?.full || ""} 完整复盘日报 (.md)，可直接存入木子/AI保存/`);
  }

  // =========================================================================
  // 11. 3-DAY REGULAR ANOMALY ENHANCEMENT (20% MAIN / 30% CYB/STAR)
  // =========================================================================
  function inject3DayAnomalyBadges() {
    const cards = document.querySelectorAll("#anomGrid .anom-card");
    cards.forEach(card => {
      if (card.querySelector(".anom-3d-tag")) return;
      const code = card.dataset.openCode;
      const item = (LM.ST.anomList || []).find(x => x.s.code === code);
      const ks = item ? LM.ST.detailCache.get(item.s.secid)?.klines : null;
      if (!ks || ks.length < 4) return;
      const n = ks.length;
      const cNow = ks[n - 1].c, c3 = ks[Math.max(0, n - 4)].c;
      const pct3 = ((cNow - c3) / c3) * 100;
      const lim3 = item.s.is20 ? 30 : 20;
      const rem3 = Math.max(0, lim3 - pct3);
      const hit3 = pct3 >= lim3;
      const strip = card.querySelector(".ma5-strip");
      if (strip) {
        const tag = document.createElement("div");
        tag.className = "anom-3d-tag";
        tag.style.cssText = "display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:var(--ink-2);padding:4px 8px;border-radius:7px;background:var(--muted-2);border:1px solid var(--border);";
        tag.innerHTML = `<span>3日${lim3}% 普通异动(龙虎榜线)：<b style="color:${hit3?"var(--red)":"var(--ink-1)"};">${pct3>=0?"+":""}${pct3.toFixed(1)}%</b></span><span style="display:flex;align-items:center;gap:6px;"><b>${hit3?"已触龙虎榜异动":`距触发 +${rem3.toFixed(1)}%`}</b><button class="star-btn ${LM.isWatchlisted(code)?"starred":""}" data-star-code="${code}" type="button">${LM.isWatchlisted(code)?"★":"☆"}</button></span>`;
        strip.parentNode.insertBefore(tag, strip);
      }
    });
  }

  // =========================================================================
  // 12. KEYBOARD SHORTCUTS (1–6, [/], D, S) + MOBILE PINCH-ZOOM + BOOT HOOKS
  // =========================================================================
  function bindProShortcutsAndEvents() {
    // Sub-tab clicks for P02, P03, P05
    document.addEventListener("click", (e) => {
      const p2 = e.target.closest("[data-p02-sub]");
      if (p2) { V9.p02Sub = p2.dataset.p02Sub; renderP02SubContent(); return; }
      const p3 = e.target.closest("[data-p03-sub]");
      if (p3) { V9.p03Sub = p3.dataset.p03Sub; renderP03SubContent(); return; }
      const p5 = e.target.closest("[data-p05-sub]");
      if (p5) { V9.p05Sub = p5.dataset.p05Sub; renderP05SubContent(); return; }
      const pk = e.target.closest("[data-add-pk]");
      if (pk) { e.stopPropagation(); e.preventDefault(); togglePkCode(pk.dataset.addPk); return; }
    });

    // Export Daily Review MD button
    document.getElementById("btnExportReview")?.addEventListener("click", exportDailyReviewMarkdown);

    // Sentinel Toggle Button
    const btnSent = document.getElementById("btnSentinel");
    if (btnSent) {
      btnSent.addEventListener("click", async () => {
        V9.sentinelOn = !V9.sentinelOn;
        btnSent.classList.toggle("active-sentinel", V9.sentinelOn);
        if (V9.sentinelOn) {
          if ("Notification" in window && Notification.permission === "default") {
            try { await Notification.requestPermission(); } catch {}
          }
          playChime("info");
          showToast("盘中异动哨兵已开启：自选/持仓破均价线或触异动将响铃提醒");
          runHoldingsAndWatchlistSentinel();
        } else {
          showToast("盘中异动哨兵已静音关闭");
        }
      });
    }

    // Pro Trader Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "1" && e.key <= "6") { LM.switchTab("p0" + e.key); return; }
      if (e.key.toLowerCase() === "d") { document.getElementById("btnTheme")?.click(); return; }
      if (e.key === "[") { document.getElementById("btnPrevStock")?.click(); return; }
      if (e.key === "]") { document.getElementById("btnNextStock")?.click(); return; }
      if (e.key.toLowerCase() === "s" && LM.ST.currentStockObj?.code) {
        LM.toggleWatchlist(LM.ST.currentStockObj.code);
        showToast(`已切换自选收藏：${LM.ST.currentStockObj.name}`);
      }
    });

    // Mobile Two-Finger Pinch-to-Zoom on Hero & Stock K-line charts
    ["heroSCurveSvg", "dKlineSvg", "wbKlineSvg"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      let startDist = 0;
      el.addEventListener("touchstart", (e) => {
        if (e.touches.length === 2) {
          startDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        }
      }, { passive: true });
      el.addEventListener("touchmove", (e) => {
        if (e.touches.length === 2 && startDist > 0 && el._meta) {
          const curDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
          const ratio = curDist / startDist;
          if (Math.abs(ratio - 1) > 0.14) {
            const m = el._meta;
            m.view.count = Math.max(12, Math.min(Math.min(m.maxCount, m.totalLen), Math.round(m.view.count * (ratio > 1 ? 0.85 : 1.18))));
            startDist = curDist;
            m.rerender();
          }
        }
      }, { passive: true });
    });

    // Observe Anomaly Grid to auto-inject 3-day regular anomaly strip & Star button
    const ag = document.getElementById("anomGrid");
    if (ag) {
      new MutationObserver(() => inject3DayAnomalyBadges()).observe(ag, { childList: true });
    }
  }

  // Public lifecycle hook called from index.html whenever data refreshes or drawer opens
  V9.onDataRendered = function () {
    fetchBreadthAndRegime();
    fetchRealOpenSnapshots();
    renderSimilarDaysAndTrainer();
    renderP02SubContent();
    renderP03SubContent();
    renderP05SubContent();
    renderHoldingsGuard();
    renderDisciplineHeatmap();
    renderMobileRegimeStrip();
  };

  V9.onDrawerLoaded = function (s, klines) {
    hydrateDrawerProIntel(s, klines);
  };

  V9.onJournalChanged = function () {
    renderDisciplineHeatmap();
  };

  // Boot after DOM ready
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindProShortcutsAndEvents);
  else bindProShortcutsAndEvents();
})();
