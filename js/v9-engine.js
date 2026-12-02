/* ============================================================================
   龙脉 LongMai v10.0 — Final Institutional A-Share Ultra-Short-Term Engine
   Pure Static · Zero Build · 100% Free Public Data + Local Sync Backup
   ============================================================================ */
(function () {
  "use strict";

  const V9 = {
    breadth: null,
    openPctMap: new Map(),
    reasonMap: new Map(),   // code -> { reason, plate, plateReason }
    lhbCache: new Map(),    // code -> { date, buys, sells, buySum, sellSum, netSum }
    annCache: new Map(),
    newsList: [],
    convBonds: [],
    trendCaps: [],
    sectorFlows: [],        // Real f62 main-force flow or computed pool flow
    wyIntraday: null,       // { times, white, yellow, dateLbl }
    pkCodes: [],
    dateHistory: [],        // Undo stack for date switching
    p02Sub: "cards",
    p03Sub: "ladder",
    p05Sub: "screener",
    sentinelOn: false,
    sentinelFired: new Set(),
    blindState: { active: false, idx: -1, score: 0, total: 0, lastMsg: "" },
    heatmapBackfilling: false
  };
  window.V9 = V9;

  // =========================================================================
  // 1. JSONP + SAFE FETCH + AUDIO CHIME + TOAST
  // =========================================================================
  let _jpSeq = 0;
  function fetchJsonp(url, timeoutMs = 8000, cbParam = "callback") {
    return new Promise((resolve, reject) => {
      const cb = "__lm_jp_" + (++_jpSeq) + "_" + Date.now();
      const s = document.createElement("script");
      const sep = url.includes("?") ? "&" : "?";
      let done = false;
      function cleanup(isTimeout) {
        clearTimeout(timer);
        if (isTimeout) {
          window[cb] = () => {};
          setTimeout(() => { try { delete window[cb]; } catch { window[cb] = undefined; } }, 15000);
        } else {
          try { delete window[cb]; } catch { window[cb] = undefined; }
        }
        if (s.parentNode) s.parentNode.removeChild(s);
      }
      const timer = setTimeout(() => {
        if (done) return;
        done = true; cleanup(true); reject(new Error("JSONP timeout"));
      }, timeoutMs);
      window[cb] = (data) => {
        if (done) return;
        done = true; cleanup(false); resolve(data);
      };
      s.onerror = () => {
        if (done) return;
        done = true; cleanup(false); reject(new Error("JSONP error"));
      };
      s.src = `${url}${sep}${cbParam}=${cb}`;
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

  async function fetchTencentText(syms, timeoutMs = 5000) {
    if (!syms.length) return "";
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(`https://qt.gtimg.cn/q=${syms.join(",")}`, { signal: ctrl.signal });
      if (!r.ok) return "";
      const buf = await r.arrayBuffer();
      try { return new TextDecoder("gbk").decode(buf); } catch { return new TextDecoder("utf-8").decode(buf); }
    } catch { return ""; } finally { clearTimeout(t); }
  }

  const NOISY_PLATES = /^(其他|ST|ST板块|ST摘帽|次新股|注册制次新|昨日涨停|昨日连板|连板|首板|微盘股|百元股|高价股|融资融券|深股通|沪股通|MSCI|标普道琼斯|业绩预增|高股息|破净股|超跌反弹)$/i;
  function pickCleanPlate(relatedPlates, fallbackSector = "") {
    if (Array.isArray(relatedPlates)) {
      for (const p of relatedPlates) {
        const nm = String(p?.plate_name || "").trim();
        if (nm && !NOISY_PLATES.test(nm)) return nm;
      }
    }
    const fb = String(fallbackSector || "").trim();
    if (fb && !NOISY_PLATES.test(fb)) return fb;
    return Array.isArray(relatedPlates) && relatedPlates[0]?.plate_name ? String(relatedPlates[0].plate_name).trim() : (fb || "其他");
  }
  V9.cleanPlate = function (code, fallbackSector = "") {
    const r = V9.reasonMap.get(String(code || ""));
    if (r?.plate && !NOISY_PLATES.test(r.plate)) return r.plate;
    const fb = String(fallbackSector || "").trim();
    if (fb && !NOISY_PLATES.test(fb)) return fb;
    return r?.plate || fb || "其他";
  };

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
  V9.showToast = showToast;

  // =========================================================================
  // 2. REAL BREADTH + WHITE/YELLOW LINE + YESTERDAY ZT/LB PREMIUM (100% CORS-FREE!)
  // =========================================================================
  async function fetchBreadthAndRegime() {
    try {
      const [xgbLine, qqIdx] = await Promise.all([
        fetchJsonSafe("https://flash-api.xuangubao.cn/api/market_indicator/line?fields=market_temperature,rise_count,fall_count,limit_up_count,limit_down_count,limit_up_broken_ratio", 6000).catch(() => null),
        fetchTencentText(["sh000300", "sh000852", "sz399006"], 4500)
      ]);

      const pts = Array.isArray(xgbLine?.data) ? xgbLine.data : [];
      const lastPt = pts.length ? pts[pts.length - 1] : null;
      const up = +(lastPt?.rise_count || 0);
      const down = +(lastPt?.fall_count || 0);
      const flat = Math.max(0, 5150 - up - down);

      const idxPct = {};
      qqIdx.split(";").forEach(line => {
        const m = line.match(/v_(sh\d{6}|sz\d{6})="([^"]+)"/);
        if (!m) return;
        const p = m[2].split("~");
        idxPct[m[1]] = +p[32] || 0;
      });
      const hs300Pct = +(idxPct.sh000300 || 0);
      const zz1000Pct = +(idxPct.sh000852 || 0);
      const wyGap = +(zz1000Pct - hs300Pct).toFixed(2);

      // Compute TRUE Yesterday ZT (bk815) & Yesterday 2B+ (bk816) average premium via Tencent qt.gtimg.cn
      let bk815Pct = 0, bk816Pct = 0;
      const bars = LM.ST.sseBars || [];
      const curIdx = bars.findIndex(b => b.ymd === (LM.ST.selectedYmd || LM.ST.latestYmd));
      const prevYmd = curIdx > 0 ? bars[curIdx - 1]?.ymd : "";
      const prevPool = prevYmd ? (LM.ST.dayCache.get(prevYmd)?.zt?.pool || []) : [];
      if (prevPool.length) {
        const uniqMap = new Map();
        prevPool.forEach(x => {
          const c = String(x.c || "");
          if (!c) return;
          const ex = uniqMap.get(c);
          if (!ex || (+x.lbc || 1) > (+ex.lbc || 1)) uniqMap.set(c, x);
        });
        const uniq = Array.from(uniqMap.values());
        const lbOnly = uniq.filter(x => (+x.lbc || 1) >= 2);
        const fbOnly = uniq.filter(x => (+x.lbc || 1) < 2);
        const sample = [...lbOnly.slice(0, 45), ...fbOnly.slice(0, 45)];
        const syms = sample.map(x => `${String(x.c).startsWith("6") ? "sh" : "sz"}${x.c}`);
        const chunks = [];
        for (let i = 0; i < syms.length; i += 45) chunks.push(syms.slice(i, i + 45));
        const raws = await Promise.all(chunks.map(ch => fetchTencentText(ch, 4500)));
        const qMap = new Map();
        raws.join(";").split(";").forEach(line => {
          const m = line.match(/v_(?:sh|sz)(\d{6})="([^"]+)"/);
          if (m) qMap.set(m[1], +m[2].split("~")[32] || 0);
        });
        let sAll = 0, nAll = 0, sLB = 0, nLB = 0;
        sample.forEach(x => {
          const pct = qMap.get(String(x.c));
          if (pct == null) return;
          sAll += pct; nAll++;
          if ((+x.lbc || 1) >= 2) { sLB += pct; nLB++; }
        });
        if (nAll) bk815Pct = +(sAll / nAll).toFixed(2);
        if (nLB) bk816Pct = +(sLB / nLB).toFixed(2);
      }

      const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
      const dtCnt = cur?.dt?.total || 0;
      const ztCnt = cur?.zt?.total || 0;
      const blow = cur?.blowRate || 0;

      let route = "经典情绪利润区 · 1–9周期系统", routeCls = "b-ok", routeNote = "昨日连板/涨停强溢价，聚焦主线连板与题材扩散";
      if (dtCnt >= 25 || (up > 0 && up < 1100 && bk816Pct < -1.0)) {
        route = "退潮冰点区 · 严控仓位/防守"; routeCls = "b-err";
        routeNote = `全市场仅 ${up} 家红盘 / 跌停 ${dtCnt} 家，严禁盲目抄底接飞刀`;
      } else if (hs300Pct > 0.6 && wyGap < -0.9 && bk816Pct < 0.5) {
        route = "非经典① 权重拉指数坑小票 · 切趋势/空仓"; routeCls = "b-warn";
        routeNote = `白线(沪深300)强于黄线 ${Math.abs(wyGap)}%，严禁看指数红盘追连板`;
      } else if (hs300Pct < -0.3 && wyGap > 0.8 && bk816Pct > 1.5) {
        route = "非经典② 指数弱情绪强 · 降一级仓做情绪"; routeCls = "b-blue";
        routeNote = `黄线领先白线 +${wyGap}% 且昨连板 +${bk816Pct}%，轻仓博弈穿越活口`;
      } else if (wyGap < -0.5 && hs300Pct > 0.3 && ztCnt < 60) {
        route = "大市值趋势利润区 · 切趋势 A–C 系统"; routeCls = "b-blue";
        routeNote = "权重与容量中军领涨，停止死盯纯情绪小票连板";
      } else if (bk816Pct >= 2.0 && up >= 2600 && blow < 38) {
        route = "经典情绪主升区 · 情绪 1–9 条件放松"; routeCls = "b-ok";
        routeNote = `昨连板 +${bk816Pct}% · 全市场 ${up} 涨/${down} 跌，积极围绕主线核心`;
      } else if (up > 0 && up < 1800) {
        route = "震荡分化退潮期 · 聚焦活口与点1"; routeCls = "b-warn";
        routeNote = `全市场 ${up} 涨 / ${down} 跌，亏钱效应扩散，仅盯最高龙与点1共振`;
      }

      V9.breadth = { up, down, flat, hs300Pct, zz1000Pct, wyGap, bk815Pct, bk816Pct, route, routeCls, routeNote };
      renderRegimeRouterBar();
      renderMobileRegimeStrip();
    } catch {}
  }

  async function fetchYellowWhiteIntraday() {
    try {
      const [rW, rY] = await Promise.all([
        fetchJsonSafe("https://ifzq.gtimg.cn/appstock/app/minute/query?code=sh000300", 5500),
        fetchJsonSafe("https://ifzq.gtimg.cn/appstock/app/minute/query?code=sh000852", 5500)
      ]);
      const dW = rW?.data?.sh000300, dY = rY?.data?.sh000852;
      const arrW = dW?.data?.data || [], arrY = dY?.data?.data || [];
      if (arrW.length < 4 || arrY.length < 4) return;
      const baseW = parseFloat(dW?.qt?.sh000300?.[4]) || parseFloat(arrW[0].split(" ")[1]) || 1;
      const baseY = parseFloat(dY?.qt?.sh000852?.[4]) || parseFloat(arrY[0].split(" ")[1]) || 1;
      const step = Math.max(1, Math.floor(Math.min(arrW.length, arrY.length) / 48));
      const white = [], yellow = [], times = [];
      const len = Math.min(arrW.length, arrY.length);
      for (let i = 0; i < len; i += step) {
        const pw = arrW[i].split(" "), py = arrY[i].split(" ");
        const hhmm = String(pw[0] || "").padStart(4, "0");
        times.push(`${hhmm.slice(0, 2)}:${hhmm.slice(2, 4)}`);
        white.push(+(((parseFloat(pw[1]) - baseW) / baseW) * 100).toFixed(2));
        yellow.push(+(((parseFloat(py[1]) - baseY) / baseY) * 100).toFixed(2));
      }
      const rawDate = String(dW?.data?.date || "");
      const dateLbl = rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : (LM.ST.selectedYmd || "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
      V9.wyIntraday = { times, white, yellow, dateLbl };
      renderYellowWhiteCard();
    } catch {}
  }

  function renderYellowWhiteCard() {
    const el = document.getElementById("wyOverlayBox");
    if (!el || !V9.wyIntraday) return;
    const { times, white, yellow, dateLbl } = V9.wyIntraday;
    const n = times.length;
    const all = [...white, ...yellow, 0];
    const lo = Math.min(...all) - 0.3, hi = Math.max(...all) + 0.3;
    const W = 380, H = 112, PL = 34, PR = 10, PT = 10, PB = 94;
    const gx = i => PL + (i / Math.max(1, n - 1)) * (W - PL - PR);
    const gy = v => PB - ((v - lo) / Math.max(0.5, hi - lo)) * (PB - PT);
    const pW = white.map((v, i) => `${i===0?"M":"L"}${gx(i).toFixed(1)},${gy(v).toFixed(1)}`).join(" ");
    const pY = yellow.map((v, i) => `${i===0?"M":"L"}${gx(i).toFixed(1)},${gy(v).toFixed(1)}`).join(" ");
    const lw = white[n - 1], ly = yellow[n - 1], gap = +(ly - lw).toFixed(2);
    const y0 = gy(0);

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-bottom:4px;flex-wrap:wrap;gap:4px;">
        <span style="font-weight:700;color:var(--ink-1);">大盘分时黄白线同图 (${dateLbl.slice(5)})</span>
        <span style="font-family:var(--font-mono);font-size:10.5px;">
          <span style="color:var(--gold);font-weight:700;">● 黄线(中证1000) ${ly>=0?"+":""}${ly}%</span> ·
          <span style="color:var(--blue);font-weight:700;">● 白线(沪深300) ${lw>=0?"+":""}${lw}%</span>
        </span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;background:var(--muted-2);border:1px solid var(--border);border-radius:8px;">
        <line x1="${PL}" y1="${y0.toFixed(1)}" x2="${W-PR}" y2="${y0.toFixed(1)}" stroke="var(--border-strong)" stroke-dasharray="3,3"/>
        <text x="${PL-4}" y="${(PT+7).toFixed(1)}" text-anchor="end" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">${hi.toFixed(1)}%</text>
        <text x="${PL-4}" y="${(y0+3).toFixed(1)}" text-anchor="end" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">0%</text>
        <text x="${PL-4}" y="${PB}" text-anchor="end" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">${lo.toFixed(1)}%</text>
        <path d="${pW}" fill="none" stroke="var(--blue)" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="${pY}" fill="none" stroke="var(--gold)" stroke-width="2.1" stroke-linejoin="round"/>
        <text x="${PL}" y="${H-3}" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">09:30</text>
        <text x="${(PL+W-PR)/2}" y="${H-3}" text-anchor="middle" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">11:30 / 13:00</text>
        <text x="${W-PR}" y="${H-3}" text-anchor="end" font-size="8.5" font-family="var(--font-mono)" fill="var(--ink-3)">15:00</text>
      </svg>
      <div style="font-size:10.5px;color:var(--ink-2);margin-top:4px;">
        日内剪刀差(黄−白)：<b style="color:${gap>=0?"var(--red)":"var(--blue)"};font-family:var(--font-mono);">${gap>=0?"+":""}${gap}%</b> · ${gap>=0.5?"黄线明显在上，小盘情绪占优":gap<=-0.5?"白线压制黄线，防权重拉指数坑小票":"黄白线同步共振"}
      </div>
    `;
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
  // 3. LIMIT-UP REASON FETCHER (Xuangubao surge_reason, CORS=*) + f17 OPEN
  // =========================================================================
  async function fetchLimitUpReasons() {
    try {
      const ymd = LM.ST.selectedYmd || LM.ST.latestYmd;
      if (!ymd || ymd.length !== 8) return;
      const dateStr = `${ymd.slice(0,4)}-${ymd.slice(4,6)}-${ymd.slice(6,8)}`;
      let j = await fetchJsonSafe(`https://flash-api.xuangubao.cn/api/pool/detail?pool_name=limit_up&date=${dateStr}`, 6500);
      let list = Array.isArray(j?.data) ? j.data : [];
      if (!list.length && ymd === LM.ST.latestYmd) {
        j = await fetchJsonSafe(`https://flash-api.xuangubao.cn/api/pool/detail?pool_name=limit_up`, 5000);
        list = Array.isArray(j?.data) ? j.data : [];
      }
      list.forEach(item => {
        const code = (item.symbol || "").slice(0, 6);
        const sr = item.surge_reason || {};
        if (code && (sr.stock_reason || sr.related_plates?.length)) {
          const plate = pickCleanPlate(sr.related_plates);
          const plateReason = sr.related_plates?.[0]?.plate_reason || "";
          V9.reasonMap.set(code, {
            reason: (sr.stock_reason || plateReason || "").slice(0, 68),
            plate,
            plateReason
          });
        }
      });
      injectReasonBadgesIntoCards();
      window.dispatchEvent(new CustomEvent("lm:reasons-ready"));
      if (V9.p03Sub === "intraday") {
        const bi = document.getElementById("p03SubIntraday");
        if (bi) renderIntradayTimelineAndNews(bi);
      } else if (V9.p03Sub === "kanpan") {
        window.LM13?.renderKanpanbaLadder?.(false);
      }
    } catch {}
  }

  function injectReasonBadgesIntoCards() {
    // Populate v11 high-density table reason slots (Tab 02 & Tab 03)
    document.querySelectorAll(".v11-reason-slot[data-reason-code]").forEach(slot => {
      if (slot.dataset.reasonFilled === "1") return;
      const r = V9.reasonMap.get(slot.dataset.reasonCode);
      if (!r || !r.reason) return;
      const txt = `${r.plate ? `[${r.plate}] ` : ""}${r.reason}`;
      slot.title = txt;
      slot.innerHTML = `<span style="color:var(--blue);font-weight:700;">逻辑:</span> ${txt}`;
      slot.dataset.reasonFilled = "1";
    });
    // Attach crisp 1-line surge reason into IF-THEN cards & Dragon Ladder cards
    document.querySelectorAll("#tomorrowPlanGrid .if-card").forEach(card => {
      if (card.querySelector(".v10-reason")) return;
      const r = V9.reasonMap.get(card.dataset.openCode);
      if (!r || !r.reason) return;
      const div = document.createElement("div");
      div.className = "v10-reason";
      div.innerHTML = `<span class="badge b-blue" style="font-size:9.6px;margin-right:5px;">涨停逻辑</span><span>${r.plate ? `<b>[${r.plate}]</b> ` : ""}${r.reason}</span>`;
      const meta = card.querySelector(".if-meta");
      if (meta) meta.after(div);
    });
    document.querySelectorAll("#ladderTower .d-card").forEach(card => {
      if (card.querySelector(".v10-ld-star")) return;
      const code = card.dataset.openCode;
      const top = card.querySelector(".dc-top");
      if (top && code) {
        const sb = document.createElement("button");
        sb.type = "button";
        sb.className = `star-btn v10-ld-star ${LM.isWatchlisted(code)?"starred":""}`;
        sb.dataset.starCode = code;
        sb.style.cssText = "width:20px;height:20px;font-size:11px;margin-left:3px;";
        sb.textContent = LM.isWatchlisted(code) ? "★" : "☆";
        top.appendChild(sb);
      }
      const r = V9.reasonMap.get(code);
      if (r?.reason && !card.querySelector(".v10-mini-r")) {
        const rd = document.createElement("div");
        rd.className = "v10-mini-r";
        rd.style.cssText = "font-size:9.8px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
        rd.title = r.reason;
        rd.textContent = `${r.plate ? `[${r.plate}] ` : ""}${r.reason}`;
        card.appendChild(rd);
      }
    });
    // Also inject Star button into Screener Table rows
    document.querySelectorAll("#sTbody tr").forEach(tr => {
      if (tr.querySelector(".v10-tbl-star")) return;
      const code = tr.dataset.wbCode;
      const td0 = tr.querySelector("td");
      if (td0 && code) {
        const sb = document.createElement("button");
        sb.type = "button";
        sb.className = `star-btn v10-tbl-star ${LM.isWatchlisted(code)?"starred":""}`;
        sb.dataset.starCode = code;
        sb.style.cssText = "width:19px;height:19px;font-size:10.5px;margin-right:5px;vertical-align:middle;";
        sb.textContent = LM.isWatchlisted(code) ? "★" : "☆";
        td0.prepend(sb);
      }
    });
  }

  async function fetchRealOpenSnapshots() {
    const targets = LM.ST.unifiedStocks.filter(s => (s.isZT && s.lbc >= 2) || (s.is20 && s.pct >= 9)).slice(0, 45);
    if (!targets.length) return;
    try {
      const syms = targets.map(s => `${String(s.code).startsWith("6") ? "sh" : "sz"}${s.code}`);
      const raw = await fetchTencentText(syms, 4500);
      raw.split(";").forEach(line => {
        const m = line.match(/v_(?:sh|sz)(\d{6})="([^"]+)"/);
        if (!m) return;
        const p = m[2].split("~");
        const curPx = +p[3] || 0, prev = +p[4] || 0, open = +p[5] || 0;
        const curPct = +p[32] || 0, fmvYi = +(+p[44] || 0).toFixed(1);
        if (open > 0 && prev > 0) {
          const openPct = +(((open - prev) / prev) * 100).toFixed(2);
          V9.openPctMap.set(m[1], { open, prev, openPct, curPx, fmvYi, curPct });
        }
      });
      renderP02SubContent();
      runHoldingsAndWatchlistSentinel();
    } catch {}
  }

  // =========================================================================
  // 4. HERO FULLSCREEN CINEMA MODAL + DATE UNDO STACK + SIMILAR DAYS + TRAINER
  // =========================================================================
  function openHeroFullscreen() {
    const modal = document.getElementById("heroFsModal");
    const slot = document.getElementById("heroFsSlot");
    const heroCard = document.getElementById("heroChartCard");
    if (!modal || !slot || !heroCard) return;
    modal.classList.add("open");
    slot.appendChild(heroCard);
    document.body.style.overflow = "hidden";
    const btn = document.getElementById("btnHeroFullscreen");
    if (btn) btn.textContent = "✕ 退出最大屏";
  }

  function closeHeroFullscreen() {
    const modal = document.getElementById("heroFsModal");
    const home = document.getElementById("heroChartHome");
    const heroCard = document.getElementById("heroChartCard");
    if (!modal || !home || !heroCard) return;
    if (heroCard.parentNode !== home) home.appendChild(heroCard);
    modal.classList.remove("open");
    document.body.style.overflow = "";
    const btn = document.getElementById("btnHeroFullscreen");
    if (btn) btn.textContent = "⛶ 最大屏观看";
  }

  function pushDateHistory(prevYmd, nextYmd) {
    if (prevYmd && nextYmd && prevYmd !== nextYmd) {
      if (V9.dateHistory[V9.dateHistory.length - 1] !== prevYmd) {
        V9.dateHistory.push(prevYmd);
        if (V9.dateHistory.length > 20) V9.dateHistory.shift();
      }
    }
    updateUndoBtn();
  }

  function updateUndoBtn() {
    const b = document.getElementById("btnUndoDate");
    if (!b) return;
    const hasPrev = V9.dateHistory.length > 0;
    b.style.display = hasPrev ? "inline-flex" : "none";
    if (hasPrev) {
      const last = V9.dateHistory[V9.dateHistory.length - 1];
      b.textContent = `↩ 撤回 (${last.slice(4,6)}.${last.slice(6,8)})`;
    }
  }
  V9.pushDateHistory = pushDateHistory;

  function renderSimilarDaysAndTrainer() {
    const simEl = document.getElementById("similarDaysCard");
    if (!simEl) return;

    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    const bars = LM.ST.sseBars || [];
    const curIdx = bars.findIndex(b => b.ymd === LM.ST.selectedYmd);
    if (!cur || curIdx < 0) return;

    const hist = [];
    for (let i = 0; i < bars.length - 1; i++) {
      if (i === curIdx) continue;
      const sum = LM.getDaySummary(bars[i].ymd);
      const nextSum = LM.getDaySummary(bars[i + 1].ymd);
      if (!sum || !nextSum) continue;
      const dist = Math.abs(sum.emoScore - cur.emoScore) * 1.4
        + Math.abs((sum.blowRate || 25) - cur.blowRate) * 0.5
        + Math.abs((sum.maxB || 4) - cur.maxB) * 3.5;
      hist.push({ ymd: bars[i].ymd, full: bars[i].full, sum, nextSum, nextSsePct: bars[i + 1].pct, dist });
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
          <span>分时黄白线 &amp; 160 日相似情绪日回测</span>
          <span class="badge b-blue">对标 ${cur.emoScore}°</span>
        </div>
        <div id="wyOverlayBox" style="margin-bottom:10px;"></div>
        <div class="relay-mini-grid" style="margin-bottom:8px;">
          <div class="relay-mini"><div class="rm-l">相似次日胜率</div><div class="rm-v" style="color:${upCnt>=3?"var(--red)":"var(--green)"};">${Math.round(upCnt/top5.length*100)}% (${avgNextPct>=0?"+":""}${avgNextPct}%)</div></div>
          <div class="relay-mini"><div class="rm-l">次日炸板均值</div><div class="rm-v" style="color:${avgNextBlow>=35?"var(--red)":"var(--blue)"};">${avgNextBlow}%</div></div>
          <div class="relay-mini"><div class="rm-l">最高板延续率</div><div class="rm-v" style="color:var(--gold);">${Math.round(promoCnt/top5.length*100)}%</div></div>
        </div>
        <div class="tbl-wrap" style="max-height:145px;">
          <table>
            <thead><tr><th>历史日期</th><th>温度/高度</th><th>次日大盘</th><th>次日最高</th></tr></thead>
            <tbody>
              ${top5.map(x => `
                <tr data-jump-ymd="${x.ymd}" title="点击切至该日并自动居中K线">
                  <td style="font-family:var(--font-mono);font-weight:600;">${x.full}</td>
                  <td>${x.sum.emoScore}° · ${x.sum.maxB}B</td>
                  <td style="font-family:var(--font-mono);font-weight:700;color:${x.nextSsePct>=0?"var(--red)":"var(--green)"};">${x.nextSsePct>=0?"+":""}${x.nextSsePct.toFixed(2)}%</td>
                  <td><b>${x.nextSum.maxB}B</b> ${x.nextSum.topName}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
      simEl.querySelectorAll("[data-jump-ymd]").forEach(tr => {
        tr.addEventListener("click", () => {
          pushDateHistory(LM.ST.selectedYmd, tr.dataset.jumpYmd);
          LM.bootOrRefresh(tr.dataset.jumpYmd);
        });
      });
      renderYellowWhiteCard();
    }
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
          <span>160 日历史盲测复盘训练场</span>
          <span class="badge b-dark">战绩 ${V9.blindState.score}/${V9.blindState.total}</span>
        </div>
        <div style="font-size:11.8px;color:var(--ink-2);line-height:1.6;margin-bottom:10px;">
          随机抽取 160 日真实历史节点，隐藏日期与未来走势；根据当日温度、涨跌停、炸板率与最高板高度做出次日仓位决策，立即揭晓真实次日走势并核验 24 课纪律！
        </div>
        <button class="zbtn on" id="btnStartBlind" type="button" style="width:100%;padding:8px;">随机抽取历史节点开始盲测 →</button>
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
        <span>盲测节点 #${i}（已隐藏未来）</span>
        <span class="badge b-blue">战绩 ${V9.blindState.score}/${V9.blindState.total}</span>
      </div>
      <div class="relay-mini-grid" style="margin-bottom:8px;">
        <div class="relay-mini"><div class="rm-l">当日大盘/温度</div><div class="rm-v">${b.pct>=0?"+":""}${b.pct.toFixed(1)}% · ${sum.emoScore}°</div></div>
        <div class="relay-mini"><div class="rm-l">涨/跌/炸板</div><div class="rm-v">${sum.ztTotal}/${sum.dtTotal}/${sum.blowRate}%</div></div>
        <div class="relay-mini"><div class="rm-l">最高板/前日</div><div class="rm-v">${sum.maxB}B · ${prevSum ? prevSum.emoScore + "°" : "--"}</div></div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
        <button class="zbtn on" data-blind-act="attack" type="button">重仓进攻</button>
        <button class="zbtn" data-blind-act="probe" type="button">轻仓试错</button>
        <button class="zbtn" data-blind-act="cash" type="button">0% 空仓</button>
        <button class="zbtn" id="btnNextBlind" type="button" style="margin-left:auto;">下一题 →</button>
      </div>
      ${V9.blindState.lastMsg ? `<div style="padding:7px 10px;border-radius:8px;background:var(--muted-2);border:1px solid var(--border);font-size:11.2px;line-height:1.5;">${V9.blindState.lastMsg}</div>` : `<div style="font-size:11px;color:var(--ink-3);">做出决策后立即揭晓真实日期与次日行情。</div>`}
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
        V9.blindState.lastMsg = `<b style="color:${ok?"var(--green)":"var(--red)"};">${ok ? "决策命中纪律！" : "触发偏差警示！"}</b> 真实日期 <b>${b.full}</b> → 次日(${nextB.full}) 大盘 <b>${nextB.pct>=0?"+":""}${nextB.pct.toFixed(2)}%</b> · ${nextSum.ztTotal}涨/${nextSum.dtTotal}跌/炸${nextSum.blowRate}% · 最高${nextSum.maxB}B(${nextSum.topName})。`;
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
  // 5. TAB 02: AUCTION RADAR + SIDE-BY-SIDE 2-3 DRAGON PK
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
    el.innerHTML = '<section class="glass-card" style="padding:14px;">' +
      '<div class="card-h"><span>真实竞价与早盘验证</span></div>' +
      '<p>按交易日、9:25 撮合、同口径成交额和开盘后证据逐项核实。</p>' +
      '<button class="zbtn on" type="button" data-muzi-go="auction">打开木子竞价验证台</button>' +
      '</section>';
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
    if (!V9.pkCodes.length) {
      V9.pkCodes = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).sort((a, b) => b.lbc - a.lbc || b.fund - a.fund).slice(0, 3).map(s => s.code);
    }
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));
    const picks = V9.pkCodes.map(c => uMap.get(c)).filter(Boolean);
    const quickPool = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).slice(0, 12);

    el.innerHTML = `
      <div class="glass-card" style="display:flex;flex-direction:column;gap:10px;">
        <div class="card-h" style="margin-bottom:0;">
          <span>同身位 2–3 龙同屏并排 PK 台</span>
          <button class="zbtn" id="btnAutoPkTop3" type="button">一键载入最高梯队前 3 只</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${quickPool.map(s => `<button class="tsort ${V9.pkCodes.includes(s.code)?"active":""}" data-pk-toggle="${s.code}" type="button">${s.name} · ${s.spanTxt}</button>`).join("")}
        </div>
      </div>
      <div class="pk-compare-grid">
        ${picks.map(s => {
          const det = LM.ST.sparkCache.get(s.secid) || LM.ST.detailCache.get(s.secid);
          const anom = LM.ST.anomList?.find(x => x.s.code === s.code);
          const snap = V9.openPctMap.get(s.code);
          const gene = computeStockGene(s, det?.klines);
          const r = V9.reasonMap.get(s.code);
          const rem10 = anom?.w10 ? `${anom.w10.remBoards}板` : "测算中";
          const ma5Txt = anom?.ma5 ? `${anom.ma5.toFixed(2)} (${anom.ma5Bias>=0?"+":""}${anom.ma5Bias.toFixed(1)}%)` : "--";
          return `
            <div class="glass-card pk-col-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;padding-bottom:8px;border-bottom:1px solid var(--border);">
                <div>
                  <div style="font-size:16px;font-weight:800;color:var(--ink-1);">${s.name} <span style="font-family:var(--font-mono);font-size:11px;color:var(--ink-3);">${s.code}</span></div>
                  <div style="font-size:11px;color:var(--ink-2);margin-top:2px;">${s.sector} · ${s.spanTxt} · <b>候选 ${s.role}</b></div>
                </div>
                <div style="text-align:right;">
                  <div style="font-family:var(--font-mono);font-size:15px;font-weight:800;color:${s.pct>=0?"var(--red)":"var(--green)"};">${s.price.toFixed(2)}</div>
                  <div style="font-family:var(--font-mono);font-size:11px;color:${s.pct>=0?"var(--red)":"var(--green)"};">${s.pct>=0?"+":""}${s.pct.toFixed(2)}%</div>
                </div>
              </div>
              ${r?.reason ? `<div class="v10-reason" style="margin:4px 0;"><span class="badge b-blue" style="font-size:9.5px;margin-right:4px;">逻辑</span><span>${r.reason}</span></div>` : ""}
              <div class="spark-row" style="margin:6px 0;">
                <div class="spark-cell" style="min-height:54px;"><span class="spark-lbl">分时VWAP</span>${LM.renderMiniIntradaySvg(det)}</div>
                <div class="spark-cell" style="min-height:54px;"><span class="spark-lbl">近期日K</span>${LM.renderMiniKlineSvg(det)}</div>
              </div>
              <div class="pk-kv-list">
                <div class="pk-kv"><span>行情今开涨幅</span><b>${LM.ST.followLatest && LM.ST.selectedYmd === LM.beijingMarketClock().ymd && Number.isFinite(snap?.openPct) ? (snap.openPct>=0?"+":"")+snap.openPct+"%" : "待核"}</b></div>
                <div class="pk-kv"><span>首封时间 / 炸板</span><b>${s.fbtStr} / ${s.zbc}次</b></div>
                <div class="pk-kv"><span>封单 / 成交额</span><b style="color:var(--red);">${s.fund}亿 / ${s.amt}亿</b></div>
                <div class="pk-kv"><span>换手率</span><b>${s.turn}%</b></div>
                <div class="pk-kv"><span>10日100% 剩余空间</span><b style="color:${anom?.level==="danger"?"var(--red)":"var(--blue)"};">${rem10}</b></div>
                <div class="pk-kv"><span>MA5 五日均线</span><b>${ma5Txt}</b></div>
                <div class="pk-kv"><span>历史股性基因</span><span>${gene.badgeHtml}</span></div>
              </div>
              <div style="display:flex;gap:6px;margin-top:8px;">
                <button class="zbtn on" style="flex:1;" data-open-code="${s.code}" type="button">打开个股窗口</button>
                <button class="zbtn" type="button" data-muzi-go="auction" data-muzi-code="${s.code}">核查竞价</button>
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
  // 6. STOCK GENE + DRAGON DRAWER LHB (BUY TOP 5 × SELL TOP 5!) + BLACK SWAN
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
        label: `一字闷杀前科×${aKillCount}`,
        badgeHtml: `<span class="badge b-err">一字闷杀前科×${aKillCount}</span>`,
        detail: `近 160 日最高连板 ${maxHistRun}B，曾出现 ${aKillCount} 次连板后一字跌停闷杀，高位防 A 杀`
      };
    }
    if (ztRuns >= 2 || maxHistRun >= 4) {
      return {
        label: `妖股基因·${maxHistRun}B`,
        badgeHtml: `<span class="badge b-warn">妖股基因·历史${maxHistRun}B</span>`,
        detail: `近 160 日走出 ${ztRuns} 轮 3B+ 连板行情（最高 ${maxHistRun}B），市场辨识度极高`
      };
    }
    return {
      label: `股性健康·${maxHistRun}B`,
      badgeHtml: `<span class="badge b-ok">股性健康·最高${maxHistRun}B</span>`,
      detail: `近 160 日无一字闷杀前科，筹码流动性良好`
    };
  }

  const SEAT_PROFILES = [
    { kw: "大连黄河路", tag: "陈小群(格局游资)", cls: "b-err" },
    { kw: "北京呼家楼", tag: "呼家楼(顶级游资)", cls: "b-err" },
    { kw: "北京京城大厦", tag: "京城主力", cls: "b-warn" },
    { kw: "深圳益田路", tag: "益田路游资", cls: "b-err" },
    { kw: "西安朱雀大街", tag: "方新侠", cls: "b-err" },
    { kw: "南京太平南路", tag: "作手新一", cls: "b-err" },
    { kw: "上海江苏路", tag: "章盟主", cls: "b-err" },
    { kw: "上海宛平南路", tag: "养家系", cls: "b-err" },
    { kw: "宁波桑田路", tag: "桑田路", cls: "b-warn" },
    { kw: "上塘路", tag: "上塘路(防砸)", cls: "b-warn" },
    { kw: "机构专用", tag: "机构专用", cls: "b-ok" },
    { kw: "深股通专用", tag: "深股通", cls: "b-blue" },
    { kw: "沪股通专用", tag: "沪股通", cls: "b-blue" },
    { kw: "拉萨", tag: "拉萨天团(防接盘)", cls: "b-warn" },
    { kw: "中国国际金融上海", tag: "中金量化", cls: "b-warn" },
    { kw: "华鑫证券上海", tag: "华鑫量化", cls: "b-warn" }
  ];

  function classifySeat(name) {
    for (const p of SEAT_PROFILES) if (name && name.includes(p.kw)) return p;
    return { tag: "普通席位", cls: "b-blue" };
  }

  const BLACK_SWAN_KWS = ["减持", "监管", "问询", "立案", "异常波动", "严重异常", "停牌", "风险提示", "澄清", "警示函"];

  async function hydrateDrawerProIntel(s, klines) {
    const box = document.getElementById("dProIntel");
    if (!box || !s) return;
    const gene = computeStockGene(s, klines);
    const r = V9.reasonMap.get(s.code);

    box.innerHTML = `
      ${r?.reason ? `<div class="v10-reason" style="margin-bottom:8px;padding:7px 10px;"><span class="badge b-blue" style="margin-right:6px;">今日涨停核心逻辑</span><span>${r.plate ? `<b>[${r.plate}]</b> ` : ""}${r.reason}</span></div>` : ""}
      <div class="pro-intel-grid">
        <div class="drawer-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;">
            <span style="font-size:11.5px;font-weight:700;color:var(--ink-1);">龙虎榜对手盘（买五 × 卖五双栏）</span>
            <span class="badge b-blue" id="dLhbDate">拉取中...</span>
          </div>
          <div id="dLhbBody" style="font-size:11px;color:var(--ink-3);">正在查询东方财富最新龙虎榜买卖前五席位...</div>
        </div>
        <div class="drawer-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap;">
            <span style="font-size:11.5px;font-weight:700;color:var(--ink-1);">公告黑天鹅排雷 &amp; 160日股性基因</span>
            ${gene.badgeHtml}
          </div>
          <div style="font-size:10.8px;color:var(--ink-2);margin-bottom:6px;padding-bottom:6px;border-bottom:1px dashed var(--border);">${gene.detail}</div>
          <div id="dAnnBody" style="font-size:11px;color:var(--ink-3);">正在扫描近 15 日减持/监管/问询公告...</div>
        </div>
      </div>
    `;

    const code = s.code;
    const firstIntelPanel = box.firstElementChild;
    const isCurrent = () => LM.ST.currentStockObj?.code === code && box.firstElementChild === firstIntelPanel;
    // 1. Dual LHB Buy Top 5 + Sell Top 5 (JSONP)
    (async () => {
      try {
        let data = V9.lhbCache.get(code);
        if (!data) {
          const buyUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&filter=(SECURITY_CODE%3D%22${code}%22)&pageSize=8&sortColumns=TRADE_DATE&sortTypes=-1`;
          const sellUrl = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSSELL&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&filter=(SECURITY_CODE%3D%22${code}%22)&pageSize=8&sortColumns=TRADE_DATE&sortTypes=-1`;
          const [jB, jS] = await Promise.allSettled([fetchJsonp(buyUrl, 6500), fetchJsonp(sellUrl, 6500)]);
          const rowsB = jB.status === "fulfilled" ? (jB.value?.result?.data || []) : [];
          const rowsS = jS.status === "fulfilled" ? (jS.value?.result?.data || []) : [];
          const latestDate = rowsB[0]?.TRADE_DATE?.slice(0, 10) || rowsS[0]?.TRADE_DATE?.slice(0, 10) || "";
          const buys = rowsB.filter(r => (r.TRADE_DATE || "").startsWith(latestDate)).slice(0, 5);
          const sells = rowsS.filter(r => (r.TRADE_DATE || "").startsWith(latestDate)).slice(0, 5);
          const buySum = Math.round(buys.reduce((a, r) => a + (+r.BUY || 0), 0) / 1e4);
          const sellSum = Math.round(sells.reduce((a, r) => a + (+r.SELL || 0), 0) / 1e4);
          data = { date: latestDate, buys, sells, buySum, sellSum, netSum: buySum - sellSum };
          V9.lhbCache.set(code, data);
        }
        if (!isCurrent()) return;
        const dEl = document.getElementById("dLhbDate"), bEl = document.getElementById("dLhbBody");
        if (!data.buys.length && !data.sells.length) {
          if (dEl) dEl.textContent = "近期未上榜";
          if (bEl) bEl.innerHTML = `<span style="color:var(--ink-3);">近阶段未触发龙虎榜（或非 3日20% 异动标的）</span>`;
          return;
        }
        if (dEl) dEl.textContent = `${data.date} · 净${data.netSum>=0?"+":""}${data.netSum}万`;
        const buyLasa = data.buys.filter(r => (r.OPERATEDEPT_NAME||"").includes("拉萨") || (r.OPERATEDEPT_NAME||"").includes("量化")).length;
        const sellBig = data.sells.filter(r => classifySeat(r.OPERATEDEPT_NAME).tag.includes("游资") || classifySeat(r.OPERATEDEPT_NAME).tag.includes("机构")).length;
        const verdict = data.netSum < -3000 || sellBig >= 2
          ? `<div class="badge b-err" style="margin-bottom:5px;">砸盘警报：卖五净出货 ${Math.abs(data.netSum)}万（主力/游资兑现）</div>`
          : buyLasa >= 2
            ? `<div class="badge b-warn" style="margin-bottom:5px;">警惕：买五拉萨/量化扎堆 (${buyLasa}席)，高开防砸</div>`
            : `<div class="badge b-ok" style="margin-bottom:5px;">买五净流入 +${data.netSum}万（买${data.buySum}万 vs 卖${data.sellSum}万）</div>`;

        const fmtRow = (r, isBuy) => {
          const p = classifySeat(r.OPERATEDEPT_NAME);
          const amtW = Math.round(((isBuy ? +r.BUY : +r.SELL) || 0) / 1e4);
          const sn = (r.OPERATEDEPT_NAME || "").replace("股份有限公司", "").replace("证券营业部", "").slice(0, 12);
          return `<div style="display:flex;justify-content:space-between;align-items:center;gap:4px;padding:2px 0;border-bottom:1px solid var(--border);font-size:10px;">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${r.OPERATEDEPT_NAME}">${sn}</span>
            <span style="display:flex;align-items:center;gap:3px;flex-shrink:0;">
              ${p.tag !== "普通席位" ? `<span class="badge ${p.cls}" style="font-size:8.6px;padding:0 4px;">${p.tag.slice(0,5)}</span>` : ""}
              <b style="font-family:var(--font-mono);color:${isBuy?"var(--red)":"var(--green)"};">${isBuy?"+":"-"}${amtW}万</b>
            </span>
          </div>`;
        };

        if (bEl) {
          bEl.innerHTML = verdict + `
            <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:4px;">
              <div><div style="font-size:10px;font-weight:700;color:var(--red);margin-bottom:2px;">买前5 (${data.buySum}万)</div>${data.buys.map(r => fmtRow(r, true)).join("") || "--"}</div>
              <div><div style="font-size:10px;font-weight:700;color:var(--green);margin-bottom:2px;">卖前5 (${data.sellSum}万)</div>${data.sells.map(r => fmtRow(r, false)).join("") || "--"}</div>
            </div>
          `;
        }
      } catch {
        if (!isCurrent()) return;
        const bEl = document.getElementById("dLhbBody");
        if (bEl) bEl.textContent = "龙虎榜接口暂忙，请稍后重试";
      }
    })();

    // 2. Company Announcements Black-Swan Scanner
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
        if (!isCurrent()) return;
        const aEl = document.getElementById("dAnnBody");
        if (!aEl) return;
        if (!ann.list.length) { aEl.innerHTML = `<span class="badge b-ok">近阶段无异常公告</span>`; return; }
        aEl.innerHTML = (ann.redCnt > 0
          ? `<div class="badge b-err" style="margin-bottom:5px;">发现 ${ann.redCnt} 条高危/异动公告，请注意排雷</div>`
          : `<div class="badge b-ok" style="margin-bottom:5px;">近 6 条公告未命中减持/监管/立案黑天鹅</div>`)
          + ann.list.slice(0, 4).map(a => `
            <div style="display:flex;justify-content:space-between;gap:6px;padding:2.5px 0;border-bottom:1px solid var(--border);font-size:10.5px;">
              <span style="color:${a.hits.length?"var(--red)":"var(--ink-2)"};font-weight:${a.hits.length?700:500};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${a.title}">${a.hits.length ? `[${a.hits[0]}] ` : ""}${a.title}</span>
              <span style="font-family:var(--font-mono);color:var(--ink-3);flex-shrink:0;">${a.date.slice(5)}</span>
            </div>
          `).join("");
      } catch {
        if (!isCurrent()) return;
        const aEl = document.getElementById("dAnnBody");
        if (aEl) aEl.textContent = "公告接口暂忙";
      }
    })();
  }

  // =========================================================================
  // 7. TAB 03 PRO SUB-WORKSPACES:
  //    - TRUE 10-Day Sector Heatmap + Sector Main-Force Flow + ConvBonds T+0
  //    - Intraday Fermentation Timeline + Clickable 7x24 News + Reseal Radar
  //    - Yesterday Broken Dragon / LongHuiTou + Limit-Down Nuke Pool
  // =========================================================================
  function renderP03SubContent() {
    const nav = document.getElementById("p03SubNav");
    const boxLadder = document.getElementById("p03SubLadder");
    const boxKanpan = document.getElementById("p03SubKanpan");
    const boxHeat = document.getElementById("p03SubHeatmap");
    const boxIntra = document.getElementById("p03SubIntraday");
    const boxBroken = document.getElementById("p03SubBroken");
    const boxYouzi = document.getElementById("p03SubYouzi");
    if (!nav || !boxLadder) return;

    nav.querySelectorAll("[data-p03-sub]").forEach(b => b.classList.toggle("active", b.dataset.p03Sub === V9.p03Sub));
    boxLadder.style.display = V9.p03Sub === "ladder" ? "flex" : "none";
    if (boxKanpan) boxKanpan.style.display = V9.p03Sub === "kanpan" ? "flex" : "none";
    boxHeat.style.display = V9.p03Sub === "heatmap" ? "flex" : "none";
    boxIntra.style.display = V9.p03Sub === "intraday" ? "flex" : "none";
    boxBroken.style.display = V9.p03Sub === "broken" ? "flex" : "none";
    if (boxYouzi) boxYouzi.style.display = V9.p03Sub === "youzi" ? "flex" : "none";

    if (V9.p03Sub === "ladder") {
      requestAnimationFrame(() => {
        const w = document.getElementById("exScrollWrap");
        if (w && window._exNeedsSnapRight !== false) {
          w.scrollLeft = Math.max(0, w.scrollWidth - w.clientWidth);
          window._exNeedsSnapRight = false;
        }
      });
    }
    if (V9.p03Sub === "kanpan") window.LM13?.renderKanpanbaLadder?.(false);
    if (V9.p03Sub === "heatmap") renderSectorHeatmapAndBonds(boxHeat);
    if (V9.p03Sub === "intraday") renderIntradayTimelineAndNews(boxIntra);
    if (V9.p03Sub === "broken") renderBrokenAndNukePool(boxBroken);
    if (V9.p03Sub === "youzi") window.LM13?.renderYouziRadar?.(false);
  }

  async function backfill10DaysForHeatmap() {
    if (V9.heatmapBackfilling) return;
    const recent10 = (LM.ST.sseBars || []).slice(-10).map(b => b.ymd);
    const missing = recent10.filter(ymd => !LM.ST.dayCache.get(ymd)?.zt?.pool?.length);
    if (!missing.length) return;
    V9.heatmapBackfilling = true;
    try {
      await Promise.allSettled(missing.map(async (ymd) => {
        const ck = `lm_zt10_${ymd}`;
        const cached = sessionStorage.getItem(ck);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.length) {
            if (!LM.ST.dayCache.has(ymd)) LM.ST.dayCache.set(ymd, { ymd, zt: { total: parsed.length, pool: parsed }, dt: { total: 0, pool: [] }, zb: { total: 0, pool: [] }, blowRate: 0, maxB: 1, topName: "", emoScore: 50 });
            return;
          }
        }
        const j = await fetchJsonSafe(`https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=160&sort=fbt%3Aasc&date=${ymd}`, 6000);
        const pool = j?.data?.pool || [];
        if (pool.length) {
          try { sessionStorage.setItem(ck, JSON.stringify(pool.map(x => ({ c: x.c, n: x.n, hybk: x.hybk, lbc: x.lbc })))); } catch {}
          if (!LM.ST.dayCache.has(ymd)) {
            LM.ST.dayCache.set(ymd, { ymd, zt: { total: pool.length, pool }, dt: { total: 0, pool: [] }, zb: { total: 0, pool: [] }, blowRate: 0, maxB: Math.max(...pool.map(x=>x.lbc||1)), topName: pool[0]?.n||"", emoScore: 50 });
          }
        }
      }));
    } finally {
      V9.heatmapBackfilling = false;
    }
  }

  async function fetchSectorMainForceFlow() {
    const map = {};
    LM.ST.unifiedStocks.forEach(s => {
      const k = V9.cleanPlate(s.code, s.sector);
      if (!map[k]) map[k] = { f14: k, amt: 0, seal: 0, zt: 0, zb: 0 };
      map[k].amt += s.amt;
      if (s.isZT) { map[k].zt++; map[k].seal += s.fund; }
      if (s.blewBoard) map[k].zb++;
    });
    const arr = Object.values(map);
    const ins = [...arr].sort((a, b) => (b.seal * 3 + b.zt * 4 + b.amt * 0.2) - (a.seal * 3 + a.zt * 4 + a.amt * 0.2)).slice(0, 8);
    const outs = [...arr].filter(x => x.zb > 0).sort((a, b) => b.zb - a.zb || b.amt - a.amt).slice(0, 8);
    V9.sectorFlows = { mode: "pool", ins, outs };
  }

  async function renderSectorHeatmapAndBonds(el) {
    const needBackfill = (LM.ST.sseBars || []).slice(-10).some(b => !LM.ST.dayCache.get(b.ymd)?.zt?.pool?.length);
    if (needBackfill && !V9.heatmapBackfilling) {
      backfill10DaysForHeatmap().then(() => {
        if (V9.p03Sub === "heatmap") renderSectorHeatmapAndBonds(el);
      });
    }
    await fetchSectorMainForceFlow();
    if (!V9.convBonds.length) {
      try {
        const arr = await fetchJsonSafe("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=20&sort=changepercent&asc=0&node=hskzz_z", 6000);
        if (Array.isArray(arr)) {
          V9.convBonds = arr.map(b => ({
            f12: String(b.code || ""),
            f14: String(b.name || ""),
            f2: +b.trade || 0,
            f3: +b.changepercent || 0,
            f6: +b.amount || 0,
            f8: +b.turnoverratio || 0,
            f232: "",
            f234: String(b.name || "").replace(/转债|转\d+/g, "")
          }));
        }
      } catch {}
    }

    const days = Array.from(LM.ST.dayCache.entries())
      .filter(([, v]) => v?.zt?.pool?.length)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-10);

    const secTotals = {};
    const dayMaps = days.map(([ymd, entry]) => {
      const m = {};
      const seenC = new Set();
      entry.zt.pool.forEach(x => {
        const code = String(x.c || "");
        if (code && seenC.has(code)) return;
        if (code) seenC.add(code);
        const k = ymd === LM.ST.selectedYmd ? V9.cleanPlate(code, x.hybk) : (x.hybk || "其他");
        if (!k || k === "其他") return;
        m[k] = (m[k] || 0) + 1;
        secTotals[k] = (secTotals[k] || 0) + 1;
      });
      return { ymd, label: `${ymd.slice(4,6)}.${ymd.slice(6,8)}`, m };
    });
    const topSecs = Object.entries(secTotals).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);

    const ztList = LM.ST.unifiedStocks.filter(s => s.isZT);
    const ztMap = new Map(ztList.map(s => [s.code, s]));
    const linkedBonds = V9.convBonds.map(b => {
      const stockCode = (b.f232 || "").slice(-6);
      const prefix = String(b.f234 || "").slice(0, 2);
      const hit = (stockCode && ztMap.get(stockCode)) || (prefix.length >= 2 ? ztList.find(s => s.name.startsWith(prefix)) : null);
      return { ...b, stockCode: hit?.code || stockCode, hit };
    });
    const sf = V9.sectorFlows || { mode: "pool", ins: [], outs: [] };

    el.innerHTML = `
      <div class="glass-card" style="padding:14px;">
        <div class="card-h">
          <span>近 ${dayMaps.length} 个交易日主线板块轮动热力矩阵（持续深红=真主线 · 闪现即灭=电风扇）</span>
          <span class="badge b-blue">${dayMaps.length >= 10 ? "完整 10 日矩阵" : "正在补齐 10 日..."}</span>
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

      <!-- SECTOR MAIN-FORCE NET INFLOW / OUTFLOW -->
      <div class="rj-grid">
        <div class="glass-card" style="padding:13px;">
          <div class="card-h"><span>主力封单与资金进攻主线 Top 8</span><span class="badge b-err">资金进攻前兆</span></div>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;">
            ${sf.ins.map((x, idx) => `
              <div class="chip-tile">
                <div class="cl">#${idx+1} ${x.f14}</div>
                <div class="cv" style="color:var(--red);">封 ${x.seal.toFixed(1)}亿</div>
                <div class="cs">${x.zt}涨停 · 成交 ${x.amt.toFixed(0)}亿</div>
              </div>
            `).join("")}
          </div>
        </div>
        <div class="glass-card" style="padding:13px;">
          <div class="card-h"><span>炸板分歧与资金兑现 Top 8</span><span class="badge b-ok">避坑兑现区</span></div>
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;">
            ${sf.outs.length ? sf.outs.map((x, idx) => `
              <div class="chip-tile">
                <div class="cl">#${idx+1} ${x.f14}</div>
                <div class="cv" style="color:var(--green);">炸板 ${x.zb}只</div>
                <div class="cs">涨停 ${x.zt} · 成交 ${x.amt.toFixed(0)}亿</div>
              </div>
            `).join("") : `<div style="grid-column:span 2;color:var(--ink-3);font-size:11.5px;padding:12px;">当前全市场分歧极小，无明显砸盘流出板块</div>`}
          </div>
        </div>
      </div>

      <div class="glass-card" style="padding:14px;">
        <div class="card-h">
          <span>可转债 T+0 弹性套利榜 × 正股涨停联动（新浪实时 Top 20）</span>
          <span class="badge b-warn">T+0 · ${linkedBonds.length} 只活跃转债</span>
        </div>
        <div class="tbl-wrap" style="max-height:360px;">
          <table>
            <thead><tr><th>可转债</th><th>现价</th><th>涨跌幅</th><th>成交额</th><th>换手率</th><th>对应正股联动</th></tr></thead>
            <tbody>
              ${linkedBonds.length ? linkedBonds.slice(0, 18).map(b => `
                <tr ${b.hit ? `data-open-code="${b.hit.code}"` : (b.stockCode ? `data-custom-stock="${b.stockCode}|${b.f234||b.stockCode}"` : "")}>
                  <td><b>${b.f14}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${b.f12}</span></td>
                  <td style="font-family:var(--font-mono);font-weight:700;">${(+b.f2||0).toFixed(2)}</td>
                  <td style="font-family:var(--font-mono);font-weight:700;color:${(+b.f3||0)>=0?"var(--red)":"var(--green)"};">${(+b.f3||0)>=0?"+":""}${(+b.f3||0).toFixed(2)}%</td>
                  <td style="font-family:var(--font-mono);">${((+b.f6||0)/1e8).toFixed(2)}亿</td>
                  <td style="font-family:var(--font-mono);">${(+b.f8||0).toFixed(1)}%</td>
                  <td>${b.hit ? `<span class="badge b-err">正股涨停：${b.hit.name} (${b.hit.spanTxt})</span>` : `<span style="color:var(--ink-3);">${b.f234 || "--"}</span>`}</td>
                </tr>
              `).join("") : `<tr><td colspan="6" style="text-align:center;padding:18px;color:var(--ink-3);">暂无可转债实时数据</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function renderIntradayTimelineAndNews(el) {
    const allZts = LM.ST.unifiedStocks.filter(s => s.isZT).sort((a, b) => (a.fbt || 999999) - (b.fbt || 999999));
    const isFbItem = (s) => !!(s.isFanbaoOrMulti1B || ((s.lbc || 1) === 1 && s.ct >= 2 && s.days > 1));
    const isLbItem = (s) => (s.lbc || 1) >= 2;
    const cntLB = allZts.filter(isLbItem).length;
    const cntFB = allZts.filter(isFbItem).length;
    const cnt1B = allZts.length - cntLB - cntFB;
    if (!V9.intraFilter) V9.intraFilter = "all";
    if (V9.intraQuery == null) V9.intraQuery = "";
    const q = String(V9.intraQuery || "").trim().toLowerCase();

    const plateOf = (s) => V9.cleanPlate(s.code, s.sector);

    const zts = allZts.filter(s => {
      if (V9.intraFilter === "2b" && !isLbItem(s)) return false;
      if (V9.intraFilter === "fb" && !isFbItem(s)) return false;
      if (V9.intraFilter === "1b" && (isLbItem(s) || isFbItem(s))) return false;
      if (q) {
        const pl = plateOf(s).toLowerCase();
        const bt = String(s.boardBadge || s.spanTxt || "").toLowerCase();
        if (!s.name.toLowerCase().includes(q) && !s.code.includes(q) && !pl.includes(q) && !(s.sector || "").toLowerCase().includes(q) && !bt.includes(q)) return false;
      }
      return true;
    });

    const buckets = [
      { cls: "bk-anchor", lbl: "09:25 竞价一字定锚", list: zts.filter(s => (s.fbt || 0) <= 92600) },
      { cls: "bk-gold",   lbl: "09:30–09:45 开盘黄金 15 分（真主线诞生区）", list: zts.filter(s => s.fbt > 92600 && s.fbt <= 94500) },
      { cls: "bk-spread", lbl: "09:45–10:30 早盘发酵扩散", list: zts.filter(s => s.fbt > 94500 && s.fbt <= 103000) },
      { cls: "bk-mid",    lbl: "10:30–11:30 午盘前补涨", list: zts.filter(s => s.fbt > 103000 && s.fbt <= 113000) },
      { cls: "bk-pm",     lbl: "13:00–15:00 午后情绪与尾盘偷袭（防被动带板）", list: zts.filter(s => s.fbt > 113000) }
    ];

    const resealRadar = LM.ST.unifiedStocks.filter(s => s.blewBoard && s.pct >= 4.5).sort((a, b) => b.pct - a.pct).slice(0, 8);
    const weakSeal = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2 && s.fund > 0 && s.fund < 0.35).sort((a, b) => a.fund - b.fund).slice(0, 6);

    const renderNewsRowsHtml = () => V9.newsList.length ? V9.newsList.map(n => {
      const stkTags = (n.stockList || []).filter(x => /^[01]\.(00|30|60|68)/.test(x)).slice(0, 4).map(sec => {
        const c6 = sec.split(".")[1];
        return `<button type="button" class="tsort" data-custom-stock="${c6}|${c6}" style="font-size:9.8px;padding:1.5px 6px;">${c6} ↗</button>`;
      }).join("");
      return `<div style="padding:8px 10px;border-radius:8px;background:var(--muted-2);border:1px solid var(--border);font-size:11.5px;line-height:1.55;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;flex-wrap:wrap;">
          <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${(n.showTime || "").slice(5, 16)}</span>
          ${stkTags ? `<span style="display:flex;gap:4px;">${stkTags}</span>` : ""}
        </div>
        ${window.LongMaiDisclosures.renderNews(n)}
      </div>`;
    }).join("") : `<div style="font-size:12px;color:var(--ink-3);padding:16px;text-align:center;">${V9._newsFetching ? "正在同步 7×24 实时电报…" : '暂未读取到快讯。可刷新，或在东方财富查看。 <a href="https://kuaixun.eastmoney.com/" target="_blank" rel="noopener noreferrer">打开快讯</a>'}</div>`;

    if (!V9.newsList.length && !V9._newsFetching) {
      V9._newsFetching = true;
      (async () => {
        try {
          const j = await fetchJsonp(`https://np-listapi.eastmoney.com/comm/web/getFastNewsList?client=web&biz=web_724&fastColumn=102&sortEnd=&pageSize=16&req_trace=${Date.now()}`, 5500, "callback");
          V9.newsList = j?.data?.fastNewsList || [];
        } catch {}
        if (!V9.newsList.length) {
          try {
            const sj = await fetchJsonp("https://zhibo.sina.com.cn/api/zhibo/feed?page=1&page_size=16&zhibo_id=152&tag_id=0&dire=f&dpc=1", 5500, "callback");
            const sList = sj?.result?.data?.feed?.list || [];
            V9.newsList = sList.map(x => ({
              code: "",
              title: String(x.rich_text || "").replace(/<[^>]+>/g, "").slice(0, 120),
              summary: String(x.rich_text || "").replace(/<[^>]+>/g, ""),
              showTime: x.create_time || "",
              stockList: []
            })).filter(x => x.title);
          } catch {}
        }
        V9._newsFetching = false;
        const nb = document.getElementById("tlNewsListHost");
        if (nb) nb.innerHTML = renderNewsRowsHtml();
      })();
    }

    el.innerHTML = `
      <div class="rj-grid">
        <div class="glass-card" style="display:flex;flex-direction:column;gap:11px;">
          <div class="card-h" style="margin-bottom:0;flex-wrap:wrap;gap:6px;">
            <span>盘中题材发酵时间轴（100% 全量还原连板 + 昨断今反/多板 + 纯首板 · 精确到分钟）</span>
            <span class="badge b-dark">共 ${allZts.length} 涨停 · ${cntLB}连板 / ${cntFB}反包 / ${cnt1B}首板</span>
          </div>
          <div class="tl-toolbar">
            <div class="tl-filter-seg">
              <button class="zbtn ${V9.intraFilter==="all"?"on":""}" data-tl-filter="all" type="button">全部涨停 (${allZts.length})</button>
              <button class="zbtn ${V9.intraFilter==="2b"?"on":""}" data-tl-filter="2b" type="button" style="${V9.intraFilter==="2b"?"":"color:#C8232C;"}">🔴 仅看连板 (${cntLB})</button>
              <button class="zbtn ${V9.intraFilter==="fb"?"on":""}" data-tl-filter="fb" type="button" style="${V9.intraFilter==="fb"?"":"color:#EA580C;font-weight:800;"}">🟠 反包/多板 (${cntFB})</button>
              <button class="zbtn ${V9.intraFilter==="1b"?"on":""}" data-tl-filter="1b" type="button" style="${V9.intraFilter==="1b"?"":"color:#2563EB;"}">🔵 纯首板 (${cnt1B})</button>
            </div>
            <input class="tl-search" id="tlSearchInput" type="text" value="${V9.intraQuery.replace(/"/g, "&quot;")}" placeholder="筛选股名/题材/反包，如 四川长虹" />
          </div>
          ${buckets.map(bk => {
            const nLb = bk.list.filter(isLbItem).length;
            const nFb = bk.list.filter(isFbItem).length;
            const n1b = bk.list.length - nLb - nFb;
            const thCnt = new Map();
            bk.list.forEach(s => { const p = plateOf(s); thCnt.set(p, (thCnt.get(p) || 0) + 1); });
            const topTh = [...thCnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
            return `
            <div class="tl-bucket ${bk.cls}">
              <div class="tl-bk-head">
                <div style="font-size:11.6px;font-weight:800;color:var(--ink-1);">
                  ${bk.lbl}
                  <span style="color:var(--ink-3);font-weight:600;margin-left:4px;">(共 ${bk.list.length} 只 · <b style="color:#C8232C;">${nLb}连板</b>${nFb ? ` / <b style="color:#EA580C;">${nFb}反包</b>` : ""} / <b style="color:#2563EB;">${n1b}首板</b>)</span>
                </div>
                ${topTh.length ? `<div class="tl-bk-themes">${topTh.map(([t, c]) => `<span class="badge b-blue" style="font-size:9.5px;padding:1px 6px;">${t}(${c})</span>`).join("")}</div>` : ""}
              </div>
              <div class="tl-chip-wrap">
                ${bk.list.length ? bk.list.map(s => {
                  const isLB = isLbItem(s);
                  const isFB = !isLB && isFbItem(s);
                  const pl = plateOf(s);
                  const chipCls = isLB ? "tl-chip-lb" : isFB ? "tl-chip-fb" : "tl-chip-1b";
                  const btagCls = isLB ? "tl-btag-lb" : isFB ? "tl-btag-fb" : "tl-btag-1b";
                  const badgeTxt = s.boardBadge || (isLB ? `${s.lbc}B` : (isFB ? (s.isFanbao ? `反·${s.days}天${s.ct}板` : `${s.days}天${s.ct}板`) : "首板"));
                  const tipRole = isFB ? (s.isFanbao ? `昨断今反 · ${s.spanTxt}` : `多板活口 · ${s.spanTxt}`) : (isLB ? s.spanTxt : "首板");
                  return `
                  <button class="tl-chip ${chipCls}" data-open-code="${s.code}" type="button" title="${s.name} ${s.code} · 首封 ${s.fbtStr} · ${tipRole} · ${pl}">
                    <span class="tl-time">${s.fbtStr}</span>
                    <span>${s.name}</span>
                    <span class="tl-btag ${btagCls}">${badgeTxt}</span>
                    <span class="tl-plate">${pl.slice(0, 6)}</span>
                  </button>`;
                }).join("") : `<span style="font-size:11px;color:var(--ink-3);">该时段无匹配涨停</span>`}
              </div>
            </div>`;
          }).join("")}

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
            <span>东方财富 7×24 财经快讯</span>
            <button class="zbtn" id="btnReloadNews" type="button">↻ 刷新快讯</button>
          </div>
          <div id="tlNewsListHost" style="max-height:540px;overflow-y:auto;display:flex;flex-direction:column;gap:7px;">
            ${renderNewsRowsHtml()}
          </div>
        </div>
      </div>
    `;
    el.querySelectorAll("[data-tl-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        V9.intraFilter = btn.dataset.tlFilter;
        renderIntradayTimelineAndNews(el);
      });
    });
    const sInp = el.querySelector("#tlSearchInput");
    if (sInp) {
      sInp.addEventListener("input", () => {
        const pos = sInp.selectionStart;
        V9.intraQuery = sInp.value;
        renderIntradayTimelineAndNews(el);
        const nextInp = el.querySelector("#tlSearchInput");
        if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch {} }
      });
    }
    document.getElementById("btnReloadNews")?.addEventListener("click", () => { V9.newsList = []; renderIntradayTimelineAndNews(el); });
  }

  function renderBrokenAndNukePool(el) {
    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    const sseIdx = LM.ST.sseBars.findIndex(b => b.ymd === LM.ST.selectedYmd);
    const prevEntry = sseIdx > 0 ? LM.ST.dayCache.get(LM.ST.sseBars[sseIdx - 1].ymd) : null;
    const todayZtCodes = new Set((cur?.zt?.pool || []).map(x => x.c));
    const prevDragons = (prevEntry?.zt?.pool || []).filter(x => (x.lbc || 1) >= 2 && !todayZtCodes.has(x.c));
    const phase = window.LongMaiMuziUI?.phase(LM.ST.selectedYmd);
    const isRetreat = phase?.system === "emotion" && ["6-7", "8-9"].includes(phase.stage);
    const dtPool = cur?.dt?.pool || [];
    const bigLoss = LM.ST.unifiedStocks.filter(s => s.blewBoard || s.pct <= -5).sort((a, b) => a.pct - b.pct).slice(0, 14);

    el.innerHTML = `
      <div class="anom-kpis">
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-red"></span>今日跌停核按钮</div><div class="ak-v" style="color:var(--green);">${dtPool.length} 只</div><div class="ak-s">${dtPool.length<=3?"核按钮清零，环境安全":"警惕老高标核按钮传染"}</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-gold"></span>昨日高标今日断板</div><div class="ak-v" style="color:var(--gold);">${prevDragons.length} 只</div><div class="ak-s">追踪首阴 / 龙回头信号</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-red"></span>当日炸板/大面样本</div><div class="ak-v" style="color:var(--red);">${cur?.zb?.total || 0} 只</div><div class="ak-s">炸板率 ${cur?.blowRate || 0}%</div></div>
        <div class="anom-kpi"><div class="ak-l"><span class="sdot sdot-blue"></span>龙回头观察</div><div class="ak-v" style="color:${isRetreat?"var(--red)":"var(--ink-2)"};font-size:15px;">${isRetreat?"已复核退潮 · 暂停":"等待核对主线和首分歧"}</div><div class="ak-s">个股条件在木子红线页核对</div></div>
      </div>
      <div class="rj-grid">
        <div class="glass-card" style="padding:14px;">
          <div class="card-h"><span>昨日断板高标观察（第 22 课）</span><span class="badge b-blue">${prevDragons.length} 只断板</span></div>
          <div class="tbl-wrap" style="max-height:380px;">
            <table>
              <thead><tr><th>前高标</th><th>昨日高度</th><th>板块</th><th>龙回头核查</th></tr></thead>
              <tbody>
                ${prevDragons.length ? prevDragons.map(x => {
                  const ban = isRetreat ? "退潮暂停" : "待核主线和首分歧";
                  const cls = isRetreat ? "b-err" : "b-warn";
                  return `<tr data-custom-stock="${x.c}|${x.n}">
                    <td><b>${x.n}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${x.c}</span></td>
                    <td><span class="badge b-dark">昨 ${x.lbc}B</span></td>
                    <td>${x.hybk || "--"}</td>
                    <td><span class="badge ${cls}">${ban}</span> <button type="button" class="zbtn" data-muzi-go="risk" data-muzi-code="${x.c}" data-muzi-setup="dragon-return">核查</button></td>
                  </tr>`;
                }).join("") : `<tr><td colspan="4" style="text-align:center;color:var(--ink-3);padding:18px;">昨日高标晋级顺畅或暂无前日缓存数据</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
        <div class="glass-card" style="padding:14px;">
          <div class="card-h"><span>跌停池核按钮明细 &amp; 当日大面亏钱效应榜</span><span class="badge ${dtPool.length>=10?"b-err":"b-ok"}">跌停 ${dtPool.length} 只</span></div>
          <div class="tbl-wrap" style="max-height:380px;">
            <table>
              <thead><tr><th>标的</th><th>板块</th><th>状态 / 连跌</th><th>成交额</th><th>风险提示</th></tr></thead>
              <tbody>
                ${dtPool.length ? dtPool.slice(0, 15).map(d => `
                  <tr data-custom-stock="${d.c}|${d.n}">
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
  // 8. TAB 05: TREND A–C LARGE-CAP RADAR (NOW CLICKABLE TO OPEN DRAWER!)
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
      el.innerHTML = `<div class="glass-card" style="text-align:center;padding:24px;color:var(--ink-3);">正在直连新浪行情拉取全市场成交额 Top 40 大容量趋势中军...</div>`;
      try {
        const arr = await fetchJsonSafe("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=40&sort=amount&asc=0&node=hs_a", 6000);
        if (Array.isArray(arr)) {
          const uMap = new Map((LM.ST.unifiedStocks || []).map(s => [s.code, s]));
          V9.trendCaps = arr.filter(x => (+x.amount || 0) >= 18e8).map(x => {
            const c = String(x.code || "");
            const u = uMap.get(c);
            return {
              f12: c,
              f14: String(x.name || c),
              f100: V9.cleanPlate(c, u?.sector || "核心中军"),
              f2: +x.trade || 0,
              f3: +x.changepercent || 0,
              f6: +x.amount || 0,
              f21: (+x.nmc || 0) * 1e4
            };
          });
        }
      } catch {}
      // 24x7 Real Fallback: derive top capacity cores from active day's real pool
      if (V9.trendCaps.length < 5 && LM.ST.unifiedStocks?.length) {
        V9.trendCaps = [...LM.ST.unifiedStocks]
          .filter(s => s.amt >= 5)
          .sort((a, b) => b.amt - a.amt)
          .slice(0, 32)
          .map(s => ({
            f12: s.code, f14: s.name, f100: V9.cleanPlate(s.code, s.sector),
            f2: s.price, f3: s.pct, f6: s.amt * 1e8,
            f21: s.turn > 0 ? (s.amt / (s.turn / 100)) * 1e8 : s.amt * 8e8
          }));
      }
    }

    const secCluster = {};
    V9.trendCaps.forEach(x => {
      const k = x.f100 || "其他";
      if (!secCluster[k]) secCluster[k] = { cnt: 0, amt: 0, avgPct: 0 };
      secCluster[k].cnt++; secCluster[k].amt += (+x.f6 || 0) / 1e8; secCluster[k].avgPct += (+x.f3 || 0);
    });
    const topClusters = Object.entries(secCluster)
      .map(([k, v]) => ({ name: k, cnt: v.cnt, amt: v.amt.toFixed(0), avgPct: (v.avgPct / v.cnt).toFixed(2) }))
      .sort((a, b) => b.cnt - a.cnt || b.amt - a.amt).slice(0, 6);

    el.innerHTML = `
      <div class="glass-card">
        <div class="card-h"><span>趋势 A–C 系统 · 产业容量集群霸屏检测</span><span class="badge b-blue">点击任意个股直接打开 K 线与龙虎榜抽屉</span></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          ${topClusters.map(c => `
            <div class="chip-tile" style="min-width:150px;flex:1;">
              <div class="cl">${c.name} · ${c.cnt}只容量核心</div>
              <div class="cv" style="color:${+c.avgPct>=0?"var(--red)":"var(--green)"};">${+c.avgPct>=0?"+":""}${c.avgPct}%</div>
              <div class="cs">集群成交 ${c.amt} 亿</div>
            </div>
          `).join("")}
        </div>
      </div>

      <div class="glass-card" style="padding:14px;">
        <div class="card-h"><span>大容量趋势中军监控池（成交额 ≥ 20 亿 · 点击行看盘）</span><span class="badge b-dark">共 ${V9.trendCaps.length} 只</span></div>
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
                return `<tr data-custom-stock="${x.f12}|${x.f14}|${x.f100||""}">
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
  // 9. TAB 06: HOLDINGS GUARD + 26W HEATMAP + PC<->PHONE SYNC BACKUP CODE
  // =========================================================================
  const HOLD_KEY = "longmai_holdings_v9";
  function getHoldings() { try { return JSON.parse(localStorage.getItem(HOLD_KEY) || "[]"); } catch { return []; } }
  function saveHoldings(arr) { localStorage.setItem(HOLD_KEY, JSON.stringify(arr)); }

  function renderHoldingsGuard() {
    const el = document.getElementById("holdingsGuardCard");
    if (!el) return;
    const list = getHoldings();
    const uMap = new Map(LM.ST.unifiedStocks.map(x => [x.code, x]));

    el.innerHTML = `
      <div class="card-h" style="margin-bottom:8px;">
        <span>个人持仓卖点守护（+20%兑现一半 / 破VWAP / 破MA5 / 异动）</span>
        <span class="badge b-dark">持仓 ${list.length} 只</span>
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
      <div class="tbl-wrap" style="max-height:210px;">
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
              if (pnlPct >= 20) guard = `<span class="badge b-warn">浮盈≥20%：按体系至少兑现一半！</span>`;
              else if (pnlPct <= -5) guard = `<span class="badge b-err">触发 -5% 止损警报：破均价线砍！</span>`;
              else if (anom?.level === "danger") guard = `<span class="badge b-err">触及10日异动红线：滞涨即兑现！</span>`;
              else if (s && !s.aboveVwap) guard = `<span class="badge b-err">跌破分时均价线 VWAP：反抽不过止损！</span>`;
              return `<tr data-custom-stock="${h.code}|${s?s.name:h.code}">
                <td><b>${s ? s.name : h.code}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${h.code}</span></td>
                <td style="font-family:var(--font-mono);">${h.cost.toFixed(2)} / <b>${curPx.toFixed(2)}</b></td>
                <td style="font-family:var(--font-mono);font-weight:700;color:${pnlPct>=0?"var(--red)":"var(--green)"};">${pnlPct>=0?"+":""}${pnlPct.toFixed(1)}% (${pnlYuan>=0?"+":""}${pnlYuan}元)</td>
                <td>${guard}</td>
                <td><button type="button" data-del-h="${i}" style="border:none;background:none;color:var(--ink-3);cursor:pointer;">✕</button></td>
              </tr>`;
            }).join("") : `<tr><td colspan="5" style="text-align:center;color:var(--ink-3);padding:16px;">添加持仓后，盘中自动盯守 +20% 兑现线、VWAP 与 MA5 五日生命线</td></tr>`}
          </tbody>
        </table>
      </div>
      <!-- PC <-> Phone Cross-Device Sync Bar -->
      <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <span style="font-size:11px;color:var(--ink-2);font-weight:600;">电脑 ↔ 手机数据同步（自选 + 持仓 + 30样本台账）</span>
        <div style="display:flex;gap:6px;">
          <button class="zbtn" id="btnCopySyncCode" type="button">复制同步备份码</button>
          <button class="zbtn" id="btnImportSyncCode" type="button">导入同步码</button>
        </div>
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
    el.querySelectorAll("[data-del-h]").forEach(b => b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const arr = getHoldings(); arr.splice(+b.dataset.delH, 1); saveHoldings(arr); renderHoldingsGuard();
    }));
    document.getElementById("btnCopySyncCode")?.addEventListener("click", async () => {
      const payload = {
        v: 10,
        w: JSON.parse(localStorage.getItem("longmai_watchlist_v8") || "[]"),
        h: getHoldings(),
        j: LM.getJournal()
      };
      const code = "LM10:" + btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
      try { await navigator.clipboard.writeText(code); showToast("已复制跨端同步码！发微信到手机点「导入同步码」即可 100% 同步"); }
      catch { prompt("请全选复制下方跨端同步码：", code); }
    });
    document.getElementById("btnImportSyncCode")?.addEventListener("click", () => {
      const raw = prompt("请粘贴从电脑/手机复制的 LM10:... 同步备份码：");
      if (!raw || !raw.trim().startsWith("LM10:")) return;
      try {
        const obj = JSON.parse(decodeURIComponent(escape(atob(raw.trim().slice(5)))));
        if (Array.isArray(obj.w)) localStorage.setItem("longmai_watchlist_v8", JSON.stringify(obj.w));
        if (Array.isArray(obj.h)) saveHoldings(obj.h);
        if (Array.isArray(obj.j)) localStorage.setItem("longmai_journal_v8", JSON.stringify(obj.j));
        renderHoldingsGuard();
        renderDisciplineHeatmap();
        if (LM.renderSidebarWatchlist) LM.renderSidebarWatchlist();
        if (LM.renderJournal) LM.renderJournal();
        showToast("跨端同步恢复成功！自选、持仓与台账已更新");
      } catch { showToast("同步码格式无效，请确认复制完整"); }
    });
  }

  function renderDisciplineHeatmap() {
    const el = document.getElementById("disciplineHeatmapCard");
    if (!el) return;
    const list = LM.getJournal();
    const byDate = {};
    list.forEach(x => { if (!byDate[x.date]) byDate[x.date] = { pnl: 0 }; byDate[x.date].pnl += x.pnl; });

    const cells = [];
    const today = new Date();
    for (let d = 181; d >= 0; d--) {
      const dt = new Date(today.getTime() - d * 86400000);
      const key = dt.toISOString().slice(0, 10);
      const rec = byDate[key];
      const bg = !rec ? "var(--muted)" : rec.pnl >= 5 ? "#DC2626" : rec.pnl > 0 ? "rgba(220,38,38,0.45)" : rec.pnl <= -4 ? "#059669" : "rgba(5,150,105,0.45)";
      cells.push(`<span class="hm-cell" style="background:${bg};" title="${key}${rec ? `：${rec.pnl>=0?"+":""}${rec.pnl.toFixed(1)}%` : "：无交易"}"></span>`);
    }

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
  // 10. ONE-CLICK DAILY REVIEW MD EXPORTER + 1080P PNG REVIEW POSTER GENERATOR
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
      `> **自动归档位置**：Google Drive \`木子 / AI保存/\` ｜ **生成终端**：龙脉 LongMai v10.0`,
      ``,
      `## 一、定“道”仪表盘`,
      `- **周期象限**：${qVal} ｜ **建议总仓上限**：${posT}`,
      `- **大盘与情绪**：上证 ${sseB?.c?.toFixed(2)} (${sseB?.pct>=0?"+":""}${sseB?.pct?.toFixed(2)}%) ｜ S型情绪温度 **${cur.emoScore}°**`,
      `- **涨跌停与炸板**：真实涨停 **${cur.zt.total}** 家 / 跌停 **${cur.dt.total}** 家 / 炸板率 **${cur.blowRate}%** / 最高高度 **${cur.maxB}连板 (${cur.topName})**`,
      b ? `- **唯一主系统路由**：${b.route}（全市场 ${b.up}涨/${b.down}跌，白黄差 ${b.wyGap>=0?"+":""}${b.wyGap}%，昨涨停 ${b.bk815Pct}%，昨连板 ${b.bk816Pct}%）` : "",
      ``,
      `## 二、全梯队 2B+ 核心股与涨停逻辑`,
      `| 标的 | 代码 | 高度 | 板块 | 首封 | 封单(亿) | 换手% | 涨停核心逻辑 |`,
      `| :--- | :--- | :---: | :--- | :---: | ---: | ---: | :--- |`,
      ...top2p.map(s => `| **${s.name}** | ${s.code} | ${s.spanTxt} | ${s.sector} | ${s.fbtStr} | ${s.fund} | ${s.turn}% | ${V9.reasonMap.get(s.code)?.reason || "-"} |`),
      ``,
      `## 三、监管异动警戒清单（10日100% / 30日200% & MA5 五日线）`,
      ...(anomHigh.length
        ? anomHigh.map(x => `- **${x.s.name} (${x.s.code})**：10日偏离 ${x.w10.dev}%（剩余约 **${x.w10.remBoards} 板**，明日触发价 ${x.w10.trigPrice}元）｜ MA5 生命线 ${x.ma5 ? x.ma5.toFixed(2) + "元" : "--"}`)
        : [`- 当前 2B+ 梯队均处于监管安全绿灯区。`]),
      ``,
      `*(免责声明：本复盘日报由龙脉 LongMai v10.0 自动导出，仅用于短线方法论复盘与纪律训练，不构成投资建议。)*`
    ].filter(Boolean).join("\n");

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `复盘_${sseB?.full || LM.ST.selectedYmd}_情绪周期与明日IF-THEN预案.md`;
    a.click();
    showToast(`已导出 ${sseB?.full || ""} 完整复盘日报 (.md)`);
  }

  function exportReviewPosterPng() {
    const cur = LM.ST.dayCache.get(LM.ST.selectedYmd);
    if (!cur) return;
    const sseB = LM.ST.sseBars.find(b => b.ymd === LM.ST.selectedYmd) || LM.ST.sseBars[LM.ST.sseBars.length - 1];
    const isDark = document.documentElement.classList.contains("dark");
    const cv = document.createElement("canvas");
    cv.width = 1080; cv.height = 1350;
    const ctx = cv.getContext("2d");

    // Background & Card Framing (Shadcn Fintech Editorial Poster)
    ctx.fillStyle = isDark ? "#09090B" : "#FAFAFA";
    ctx.fillRect(0, 0, 1080, 1350);
    ctx.fillStyle = isDark ? "#16161A" : "#FFFFFF";
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.12)" : "#E4E4E7";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(48, 48, 984, 1254, 24); ctx.fill(); ctx.stroke();

    const fg = isDark ? "#FAFAFA" : "#09090B";
    const sub = isDark ? "#A1A1AA" : "#52525B";
    const red = isDark ? "#F87171" : "#DC2626";
    const grn = isDark ? "#34D399" : "#059669";

    ctx.fillStyle = red; ctx.font = "700 22px Inter, sans-serif";
    ctx.fillText("LONGMAI · 龙脉 v10.0 · 每日情绪周期复盘摘要", 96, 118);
    ctx.fillStyle = fg; ctx.font = "800 44px Inter, 'PingFang SC', sans-serif";
    ctx.fillText(`${sseB?.full || LM.ST.selectedYmd} 情绪复盘卡`, 96, 178);
    ctx.fillStyle = sub; ctx.font = "500 22px Inter, 'PingFang SC', sans-serif";
    ctx.fillText(`周期定位：${document.getElementById("quadVal")?.textContent || "--"}  ｜  建议仓位：${document.getElementById("posTxt")?.textContent || "--"}`, 96, 224);

    // 4 Big Stat Tiles
    const stats = [
      ["上证指数", `${sseB?.c?.toFixed(2)}`, `${sseB?.pct>=0?"+":""}${sseB?.pct?.toFixed(2)}%`, sseB?.pct>=0?red:grn],
      ["S型情绪温度", `${cur.emoScore}°`, document.getElementById("p1ScoreBadge")?.textContent || "", red],
      ["涨停 / 跌停", `${cur.zt.total} / ${cur.dt.total}`, `炸板率 ${cur.blowRate}%`, red],
      ["空间最高板", `${cur.maxB} 连板`, cur.topName, red]
    ];
    stats.forEach(([l, v, s, c], idx) => {
      const x = 96 + (idx % 2) * 456, y = 266 + Math.floor(idx / 2) * 150;
      ctx.fillStyle = isDark ? "#1E1E24" : "#F8F8FA";
      ctx.beginPath(); ctx.roundRect(x, y, 432, 130, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = sub; ctx.font = "600 20px Inter, sans-serif"; ctx.fillText(l, x + 26, y + 38);
      ctx.fillStyle = c; ctx.font = "800 38px 'JetBrains Mono', monospace"; ctx.fillText(v, x + 26, y + 86);
      ctx.fillStyle = sub; ctx.font = "500 18px Inter, sans-serif"; ctx.fillText(s, x + 26, y + 114);
    });

    // Top 8 2B+ Dragons Table
    ctx.fillStyle = fg; ctx.font = "700 28px Inter, 'PingFang SC', sans-serif";
    ctx.fillText("核心连板天梯前排（2B+）", 96, 622);
    const tops = LM.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2).sort((a, b) => b.lbc - a.lbc || b.fund - a.fund).slice(0, 8);
    tops.forEach((s, i) => {
      const y = 668 + i * 62;
      ctx.fillStyle = isDark ? "rgba(255,255,255,0.04)" : "#F4F4F5";
      ctx.beginPath(); ctx.roundRect(96, y - 34, 888, 50, 10); ctx.fill();
      ctx.fillStyle = fg; ctx.font = "700 22px Inter, 'PingFang SC', sans-serif";
      ctx.fillText(`${s.name} (${s.code})`, 118, y);
      ctx.fillStyle = red; ctx.font = "700 21px 'JetBrains Mono', monospace";
      ctx.fillText(s.spanTxt, 405, y);
      ctx.fillStyle = sub; ctx.font = "500 20px Inter, 'PingFang SC', sans-serif";
      ctx.fillText(`${s.sector} · 首封${s.fbtStr} · 封${s.fund}亿 · 换${s.turn}%`, 515, y);
    });

    // Footer
    ctx.fillStyle = sub; ctx.font = "500 18px Inter, 'PingFang SC', sans-serif";
    ctx.fillText("「真龙无惧压力位，只畏惧监管异动 · 龙头唯一支撑看 MA5 五日线」 · https://longmai-pro.github.io/", 96, 1246);
    ctx.font = "400 16px Inter, 'PingFang SC', sans-serif";
    ctx.fillText("仅供短线情绪周期体系学习与历史复盘记录，不构成投资建议", 96, 1278);

    const a = document.createElement("a");
    a.href = cv.toDataURL("image/png");
    a.download = `龙脉复盘卡_${sseB?.full || LM.ST.selectedYmd}.png`;
    a.click();
    showToast(`已生成 1080P 高清复盘卡片图 (.png)`);
  }

  // =========================================================================
  // 11. 3-DAY REGULAR ANOMALY + SHORTCUTS + CUSTOM STOCK CLICK + SOP DRAWER
  // =========================================================================
  function inject3DayAnomalyBadges() {
    document.querySelectorAll("#anomGrid .anom-card").forEach(card => {
      if (card.querySelector(".anom-3d-tag")) return;
      const code = card.dataset.openCode;
      const item = (LM.ST.anomList || []).find(x => x.s.code === code);
      const ks = item ? LM.ST.detailCache.get(item.s.secid)?.klines : null;
      if (!ks || ks.length < 4) return;
      const n = ks.length, cNow = ks[n - 1].c, c3 = ks[Math.max(0, n - 4)].c;
      const pct3 = ((cNow - c3) / c3) * 100;
      const lim3 = item.s.is20 ? 30 : 20;
      const rem3 = Math.max(0, lim3 - pct3), hit3 = pct3 >= lim3;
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

  function bindProShortcutsAndEvents() {
    document.addEventListener("click", (e) => {
      const p2 = e.target.closest("[data-p02-sub]");
      if (p2) { V9.p02Sub = p2.dataset.p02Sub; renderP02SubContent(); return; }
      const p3 = e.target.closest("[data-p03-sub]");
      if (p3) { V9.p03Sub = p3.dataset.p03Sub; renderP03SubContent(); return; }
      const p5 = e.target.closest("[data-p05-sub]");
      if (p5) { V9.p05Sub = p5.dataset.p05Sub; renderP05SubContent(); return; }
      const pk = e.target.closest("[data-add-pk]");
      if (pk) { e.stopPropagation(); e.preventDefault(); togglePkCode(pk.dataset.addPk); return; }
      const custom = e.target.closest("[data-custom-stock]");
      if (custom && !e.target.closest("[data-star-code]") && !e.target.closest("[data-del-h]")) {
        const [code, name, sec] = custom.dataset.customStock.split("|");
        if (code && LM.inspectCustomSearchStock) {
          LM.inspectCustomSearchStock({ Code: code, Name: name || code, SecurityTypeName: sec || "A股全市场" });
        }
        return;
      }
    });

    // Hero Toolbar: Fullscreen Toggle, Sidebar Collapse Shortcut, Date Undo
    document.getElementById("btnHeroFullscreen")?.addEventListener("click", () => {
      if (document.getElementById("heroFsModal")?.classList.contains("open")) closeHeroFullscreen();
      else openHeroFullscreen();
    });
    document.getElementById("btnCloseHeroFs")?.addEventListener("click", closeHeroFullscreen);
    document.getElementById("btnHeroSidebar")?.addEventListener("click", () => {
      document.getElementById("btnSidebarToggle")?.click();
    });
    document.getElementById("btnUndoDate")?.addEventListener("click", () => {
      const prev = V9.dateHistory.pop();
      updateUndoBtn();
      if (prev) LM.bootOrRefresh(prev);
    });

    // SOP v3.0 Quick Cheat-Sheet Drawer
    const sopDrawer = document.getElementById("sopDrawer"), sopBg = document.getElementById("sopBackdrop");
    const toggleSop = (force) => {
      const open = typeof force === "boolean" ? force : !sopDrawer?.classList.contains("open");
      sopDrawer?.classList.toggle("open", open);
      sopBg?.classList.toggle("open", open);
    };
    document.getElementById("btnOpenSop")?.addEventListener("click", () => toggleSop(true));
    document.getElementById("btnCloseSop")?.addEventListener("click", () => toggleSop(false));
    sopBg?.addEventListener("click", () => toggleSop(false));

    // Export Daily Review MD & 1080P PNG Poster
    document.getElementById("btnExportReview")?.addEventListener("click", exportDailyReviewMarkdown);
    document.getElementById("btnExportPng")?.addEventListener("click", exportReviewPosterPng);

    // Sentinel Toggle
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

    // Pro Trader Keyboard Shortcuts (1-6, [/], D, S, ?, F, ESC)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (document.getElementById("heroFsModal")?.classList.contains("open")) { closeHeroFullscreen(); return; }
        if (sopDrawer?.classList.contains("open")) { toggleSop(false); return; }
      }
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "1" && e.key <= "6") { LM.switchTab("p0" + e.key); return; }
      if (e.key.toLowerCase() === "d") { document.getElementById("btnTheme")?.click(); return; }
      if (e.key === "[") { document.getElementById("btnPrevStock")?.click(); return; }
      if (e.key === "]") { document.getElementById("btnNextStock")?.click(); return; }
      if (e.key === "?") { toggleSop(); return; }
      if (e.key.toLowerCase() === "s" && LM.ST.currentStockObj?.code) {
        LM.toggleWatchlist(LM.ST.currentStockObj.code);
        showToast(`已切换自选收藏：${LM.ST.currentStockObj.name}`);
      }
    });

    // Mobile Two-Finger Pinch-to-Zoom on K-line charts
    ["heroSCurveSvg", "dKlineSvg", "wbKlineSvg"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      let startDist = 0;
      el.addEventListener("touchstart", (e) => {
        if (e.touches.length === 2) startDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      }, { passive: true });
      el.addEventListener("touchmove", (e) => {
        if (!el._boundChartNavigation && e.touches.length === 2 && startDist > 0 && el._meta) {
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

    const ag = document.getElementById("anomGrid");
    if (ag) {
      let _agRaf = 0, _agBusy = false;
      new MutationObserver(() => {
        if (_agBusy || _agRaf) return;
        _agRaf = requestAnimationFrame(() => {
          _agRaf = 0;
          _agBusy = true;
          try { inject3DayAnomalyBadges(); } finally { _agBusy = false; }
        });
      }).observe(ag, { childList: true });
    }
    let _injTimer = null, _injBusy = false;
    const schedInject = () => {
      if (_injBusy) return;
      if (_injTimer) clearTimeout(_injTimer);
      _injTimer = setTimeout(() => {
        _injTimer = null;
        _injBusy = true;
        try { injectReasonBadgesIntoCards(); } finally { _injBusy = false; }
      }, 60);
    };
    ["tomorrowPlanGrid", "ladderTower", "sTbody"].forEach(id => {
      const el = document.getElementById(id);
      if (el) new MutationObserver(() => {
        if (id === "ladderTower" && LM?.ST?.ladderView === "excel") return;
        schedInject();
      }).observe(el, { childList: true });
    });
  }

  V9._dirtyTabs = new Set(["p01", "p02", "p03", "p05"]);
  let _lastV9FetchAt = 0, _lastV9Ymd = "";

  V9.flushTab = function (tabId) {
    if (!V9._dirtyTabs.has(tabId)) return;
    V9._dirtyTabs.delete(tabId);
    if (tabId === "p01") {
      renderSimilarDaysAndTrainer();
    } else if (tabId === "p02") {
      renderP02SubContent();
      schedInjectSafe();
    } else if (tabId === "p03") {
      renderP03SubContent();
      if (LM?.ST?.ladderView !== "excel") schedInjectSafe();
    } else if (tabId === "p05") {
      renderP05SubContent();
      renderHoldingsGuard();
      renderDisciplineHeatmap();
      schedInjectSafe();
    }
  };

  function schedInjectSafe() {
    setTimeout(() => {
      try { injectReasonBadgesIntoCards(); } catch {}
    }, 50);
  }

  V9.onTabActivated = function (tabId) {
    V9.flushTab(tabId);
  };

  V9.onDataRendered = function () {
    const curYmd = LM?.ST?.selectedYmd || "";
    const now = Date.now();
    // Deduplicate heavy network calls if triggered twice within 12s on the same day
    if (curYmd !== _lastV9Ymd || (now - _lastV9FetchAt) > 12000) {
      _lastV9Ymd = curYmd;
      _lastV9FetchAt = now;
      fetchBreadthAndRegime();
      fetchYellowWhiteIntraday();
      fetchLimitUpReasons();
      fetchRealOpenSnapshots();
    }
    V9._dirtyTabs = new Set(["p01", "p02", "p03", "p05"]);
    renderMobileRegimeStrip();
    updateUndoBtn();
    V9.flushTab(LM?.ST?.activeTab || "p01");
  };

  V9.onDrawerLoaded = function (s, klines) { hydrateDrawerProIntel(s, klines); };
  V9.onJournalChanged = function () { renderDisciplineHeatmap(); };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindProShortcutsAndEvents);
  else bindProShortcutsAndEvents();
})();
