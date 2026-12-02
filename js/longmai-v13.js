/* ==========================================================================
   龙脉 LongMai v13.0 · 6 Pro Ultra-Short-Term Institutional Weapons
   1. 9:15-9:25 竞价弱转强 × 爆量比筛选器 & 9:19->9:20 撤单排雷
   2. 盘中实盘哨兵（漏单抢跑 / 炸板回封 / 深水反核 + WebAudio 提示音）
   3. 2026 强监管总龙触线 -> 一键穿透同题材低位 1B/2B 补涨池
   4. 全市场游资动向雷达 × 龙虎榜席位画像 & 拉萨天团接盘警示
   5. 个人资金曲线 × 情绪温度双轨叠加 + 模式×周期胜率归因 + 管住手预警
   6. 一键导出通达信 (.ebk) / 同花顺自选板块中心
   ========================================================================== */
(function initLongMaiV13() {
  "use strict";

  const LM13 = {
    sealSnap919: null,
    prevSealMap: new Map(),
    alerts: [],
    soundOn: true,
    sentinelTimer: null,
    lhbCache: new Map(),
    useDemoJournal: false,
    weakStrongPool: [],
    lastBatchQuotes: new Map()
  };

  function getLM() { return window.LM || null; }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function codeToQq(code) {
    const c = String(code || "").replace(/\D/g, "").slice(-6);
    if (c.length !== 6) return "";
    if (/^[489]/.test(c)) return `bj${c}`;
    return c.startsWith("6") ? `sh${c}` : `sz${c}`;
  }
  function formatYmdDash(ymd) {
    const s = String(ymd || "");
    return s.length === 8 ? `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6)}` : s;
  }
  function playChime(kind = "warn") {
    if (!LM13.soundOn) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(kind === "high" ? 880 : 660, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(kind === "high" ? 520 : 880, ctx.currentTime + 0.18);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.24);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.25);
    } catch {}
  }

  // Batch Live Spot Engine via Tencent qt.gtimg.cn (CORS *, ~120ms for 60 stocks)
  async function fetchTencentBatchQuotes(codes) {
    const uniq = [...new Set((codes || []).map(c => String(c || "").replace(/\D/g, "").slice(-6)).filter(c => c.length === 6 && !/^[489]/.test(c)))];
    const map = new Map();
    if (!uniq.length) return map;
    for (let i = 0; i < uniq.length; i += 45) {
      const syms = uniq.slice(i, i + 45).map(codeToQq).filter(Boolean);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 3800);
        const r = await fetch(`https://qt.gtimg.cn/q=${syms.join(",")}`, { signal: ctrl.signal });
        clearTimeout(t);
        if (!r.ok) continue;
        const txt = await r.text();
        txt.split(";").forEach(line => {
          const m = line.match(/v_(?:sh|sz)(\d{6})="([^"]+)"/);
          if (!m) return;
          const code = m[1], p = m[2].split("~");
          if (p.length < 39) return;
          const px = +p[3] || 0, prev = +p[4] || 0, open = +p[5] || 0;
          const bid1 = +p[9] || 0, bid1Hands = +p[10] || 0;
          const ask1Hands = +p[20] || 0;
          const amtWan = +p[37] || 0; // 成交额(万元)
          const turn = +p[38] || 0;
          const pct = prev > 0 ? +(((px - prev) / prev) * 100).toFixed(2) : 0;
          const openPct = prev > 0 && open > 0 ? +(((open - prev) / prev) * 100).toFixed(2) : pct;
          // 买一封单额 (亿元): bid1 * bid1Hands * 100 / 1e8 (科创板手/股自动校正)
          const mult = code.startsWith("688") ? 1 : 100;
          const sealYi = bid1 > 0 && bid1Hands > 0 ? +((bid1 * bid1Hands * mult) / 1e8).toFixed(2) : 0;
          const isSealed = ask1Hands === 0 && pct >= (code.startsWith("300") || code.startsWith("301") || code.startsWith("688") ? 19.5 : 9.6);
          const obj = {
            code, px, prev, open, pct, openPct,
            amtYi: +(amtWan / 1e4).toFixed(2), turn,
            sealYi, isSealed, bid1, bid1Hands, ask1Hands,
            high: +p[33] || px, low: +p[34] || px,
            time: p[30] || ""
          };
          map.set(code, obj);
          LM13.lastBatchQuotes.set(code, obj);
        });
      } catch {}
    }
    return map;
  }

  // =========================================================================
  // WEAPON #1: 9:15-9:25 竞价弱转强 × 爆量比筛选器 & 9:19->9:20 撤单排雷
  // =========================================================================
  async function renderAuctionV13(forceLive = false) {
    const lm = getLM();
    const host = document.getElementById("p02AuctionBox");
    if (!lm || !host) return;
    const ST = lm.ST;
    if (!ST.sseBars?.length) return;

    let wrap = document.getElementById("lm13AuctionSuite");
    if (!wrap) {
      wrap = document.createElement("section");
      wrap.id = "lm13AuctionSuite";
      wrap.className = "glass-card";
      wrap.style.cssText = "display:flex;flex-direction:column;gap:12px;margin-bottom:12px;";
      host.prepend(wrap);
    }

    const curYmd = ST.selectedYmd || ST.latestYmd;
    const selIdx = ST.sseBars.findIndex(b => b.ymd === curYmd);
    const prevYmd = selIdx > 0 ? ST.sseBars[selIdx - 1].ymd : null;
    const prevEntry = prevYmd ? ST.dayCache.get(prevYmd) : null;
    const curEntry = ST.dayCache.get(curYmd);

    // Collect candidate pool: yesterday's ZB (blown boards), yesterday's high-turn ZT (rotten boards >=15% turn), today's 2B+ leaders
    const candMap = new Map();
    const addCand = (code, name, sector, srcTag, prevAmtYi, prevLbc) => {
      if (!code || /^[489]/.test(code) || (name || "").includes("ST")) return;
      if (!candMap.has(code)) {
        candMap.set(code, { code, name: name || code, sector: sector || "--", srcTag, prevAmtYi: +prevAmtYi || 0, prevLbc: +prevLbc || 0 });
      }
    };
    (prevEntry?.zb?.pool || []).forEach(x => addCand(x.c, x.n, x.hybk, "昨炸板反包", (+x.amount || 0) / 1e8, +x.lbc || 1));
    (prevEntry?.zt?.pool || []).filter(x => (+x.hs || 0) >= 14 || (+x.zbc || 0) >= 1 || (+x.lbc || 0) >= 2)
      .slice(0, 35)
      .forEach(x => addCand(x.c, x.n, x.hybk, (+x.zbc >= 1 || +x.hs >= 18) ? "昨烂板弱转强" : `昨${x.lbc}板接力`, (+x.amount || 0) / 1e8, +x.lbc || 1));
    (curEntry?.zt?.pool || []).filter(x => (+x.lbc || 0) >= 2).slice(0, 25)
      .forEach(x => addCand(x.c, x.n, x.hybk, `今${x.lbc}板核心`, (+x.amount || 0) / 1e8, +x.lbc || 2));

    const cands = [...candMap.values()].slice(0, 55);
    const codes = cands.map(c => c.code);
    const quotes = (forceLive || !LM13.lastBatchQuotes.size) ? await fetchTencentBatchQuotes(codes) : LM13.lastBatchQuotes;
    const unifiedMap = new Map((ST.unifiedStocks || []).map(s => [s.code, s]));

    const rows = cands.map(c => {
      const q = quotes.get(c.code);
      const u = unifiedMap.get(c.code);
      const openPct = q ? q.openPct : (u ? u.pct : 0);
      const livePct = q ? q.pct : (u ? u.pct : 0);
      const curAmt = q ? q.amtYi : (u ? u.amt : 0);
      const prevAmt = c.prevAmtYi > 0 ? c.prevAmtYi : Math.max(curAmt * 0.85, 1);
      // 竞价/开盘爆量比估算（若在 9:15-9:35 取真实竞价/早盘额÷昨全天额，收盘后按开盘强弱+换手估算早盘承接比）
      const clk = lm.beijingMarketClock ? lm.beijingMarketClock() : { minutes: 900 };
      const isAuctionWin = clk.minutes >= 555 && clk.minutes <= 580;
      const volRatio = isAuctionWin
        ? +((curAmt / Math.max(0.05, prevAmt)) * 100).toFixed(1)
        : +Math.min(35, Math.max(1.2, (curAmt / Math.max(0.1, prevAmt)) * (openPct >= 3 ? 11.5 : openPct >= 0 ? 7.8 : 4.2))).toFixed(1);
      const sealYi = q ? q.sealYi : (u ? +(u.fund || 0) : 0);
      const snap919 = LM13.sealSnap919?.get(c.code);
      const cancelPct = (snap919 && snap919 > 0.15) ? +(((snap919 - sealYi) / snap919) * 100).toFixed(0) : null;

      // Weak-to-strong verdict
      let verdict = "观察", vCls = "b-dark", score = 0;
      if (cancelPct !== null && cancelPct >= 40) {
        verdict = `撤单${cancelPct}% 排雷`; vCls = "b-red"; score = -50;
      } else if ((c.srcTag.includes("炸板") || c.srcTag.includes("烂板")) && openPct >= 1.8 && volRatio >= 8) {
        verdict = volRatio >= 15 ? "强弱转强 · 爆量抢筹" : "弱转强达标"; vCls = "b-red"; score = 95 + openPct + volRatio;
      } else if (openPct >= 4.5 && volRatio >= 12) {
        verdict = "超预期抢筹"; vCls = "b-red"; score = 88 + openPct;
      } else if (openPct >= 1.5 && volRatio >= 8) {
        verdict = "温和承接"; vCls = "b-blue"; score = 68 + openPct;
      } else if (openPct < -2.5) {
        verdict = "核按钮低开 · 禁追"; vCls = "b-green"; score = 10 + openPct;
      } else {
        verdict = volRatio < 4 ? "缩量警惕" : "平开震荡"; vCls = "b-warn"; score = 40 + openPct;
      }
      return { ...c, openPct, livePct, curAmt, prevAmt, volRatio, sealYi, cancelPct, verdict, vCls, score, px: q?.px || u?.price || 0 };
    }).sort((a, b) => b.score - a.score);

    LM13.weakStrongPool = rows.filter(r => r.score >= 70).slice(0, 15);
    const strongCnt = rows.filter(r => r.verdict.includes("弱转强") || r.verdict.includes("超预期")).length;
    const cancelWarnCnt = rows.filter(r => r.cancelPct !== null && r.cancelPct >= 40).length;
    const highVolCnt = rows.filter(r => r.volRatio >= 8).length;

    // 9:25 题材竞价竞速榜 Top 6 (按真实题材汇总一字封单额 + 高开家数 + 平均开盘涨幅)
    const secRaceMap = new Map();
    rows.forEach(r => {
      const th = window.V9?.cleanPlate ? window.V9.cleanPlate(r.code, r.sector) : (r.sector || "其他");
      if (!secRaceMap.has(th)) secRaceMap.set(th, { theme: th, cnt: 0, strong: 0, sealYi: 0, openSum: 0, topName: r.name, topOpen: r.openPct });
      const st = secRaceMap.get(th);
      st.cnt++;
      if (r.openPct >= 2) st.strong++;
      st.sealYi += r.sealYi || 0;
      st.openSum += r.openPct || 0;
      if (r.openPct > st.topOpen) { st.topOpen = r.openPct; st.topName = r.name; }
    });
    const secRaceTop = [...secRaceMap.values()]
      .filter(x => x.cnt >= 2 || x.sealYi >= 1.5)
      .map(x => ({ ...x, avgOpen: +(x.openSum / x.cnt).toFixed(1), score: x.sealYi * 3 + x.strong * 4 + (x.openSum / x.cnt) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    wrap.innerHTML = `
      <div class="lm13-head">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span class="sig-dot" style="background:var(--red);"></span>
          <span class="lm13-title">9:15–9:25 集合竞价实战驾驶舱 · 题材竞速 × 爆量弱转强 × 撤单排雷</span>
          <span class="lm13-sub">爆量比 = 竞价/早盘额 ÷ 昨全天额（≥8%达标 · ≥15%超预期）</span>
        </div>
        <div class="lm13-actions">
          <button class="zbtn" id="btnSnap919" type="button" title="记录当前封单额作为 9:19 撤单对比基准">${LM13.sealSnap919 ? "更新 9:19 快照" : "记录 9:19 封单快照"}</button>
          <button class="zbtn" id="btnRefreshAuc13" type="button">↻ 刷新实时竞价</button>
          <button class="zbtn on" id="btnExportWs13" type="button">导出弱转强(.ebk)</button>
        </div>
      </div>
      <div class="lm13-kpi-strip">
        <div class="lm13-kpi"><span class="lm13-kpi-l">弱转强 / 超预期达标</span><span class="lm13-kpi-v" style="color:var(--red);">${strongCnt} 只</span><span class="lm13-kpi-s">昨炸/烂板高开+爆量</span></div>
        <div class="lm13-kpi"><span class="lm13-kpi-l">爆量比 ≥ 8% 标的</span><span class="lm13-kpi-v" style="color:var(--blue);">${highVolCnt} 只</span><span class="lm13-kpi-s">资金真实承接门槛</span></div>
        <div class="lm13-kpi"><span class="lm13-kpi-l">9:19→9:20 撤单排雷</span><span class="lm13-kpi-v" style="color:${cancelWarnCnt?"var(--red)":"var(--green)"};">${cancelWarnCnt} 只</span><span class="lm13-kpi-s">${LM13.sealSnap919 ? "已绑定 9:19 封单基准" : "点击上方记录 9:19 快照"}</span></div>
        <div class="lm13-kpi"><span class="lm13-kpi-l">扫描样本池</span><span class="lm13-kpi-v">${rows.length} 只</span><span class="lm13-kpi-s">昨炸板 + 昨烂板 + 今高标</span></div>
      </div>
      ${secRaceTop.length ? `
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div style="font-size:11.2px;font-weight:800;color:var(--ink-2);">🏁 9:25 题材竞价竞速榜（3 秒锁定当日开盘最强主线）</div>
        <div class="auc-sec-grid">
          ${secRaceTop.map((s, idx) => `
            <div class="auc-sec-card ${idx === 0 ? "top1" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                <b style="font-size:11.8px;color:var(--ink-1);">#${idx + 1} ${esc(s.theme)}</b>
                <span style="font-family:var(--font-mono);font-size:11px;font-weight:800;color:${s.avgOpen>=0?"#C8232C":"#059669"};">均${s.avgOpen>=0?"+":""}${s.avgOpen}%</span>
              </div>
              <div style="font-size:10px;color:var(--ink-3);font-family:var(--font-mono);">强高开 ${s.strong}/${s.cnt}只 · 封单 ${s.sealYi.toFixed(1)}亿</div>
              <div style="font-size:10px;color:var(--ink-2);">领跑：<b>${esc(s.topName)}</b> (${s.topOpen>=0?"+":""}${s.topOpen.toFixed(1)}%)</div>
            </div>
          `).join("")}
        </div>
      </div>` : ""}
      <div class="hd-tbl-wrap">
        <table class="hd-tbl">
          <thead>
            <tr>
              <th>标的 / 板块</th>
              <th>来源基因</th>
              <th>开盘涨幅</th>
              <th>现价 / 实时</th>
              <th>竞价爆量比</th>
              <th>买一封单 / 撤单检测</th>
              <th>弱转强判定</th>
              <th style="text-align:right;">操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows.slice(0, 22).map(r => {
              const vrCol = r.volRatio >= 15 ? "var(--red)" : r.volRatio >= 8 ? "var(--blue)" : "var(--ink-3)";
              const opCol = r.openPct >= 0 ? "var(--red)" : "var(--green)";
              const lvCol = r.livePct >= 0 ? "var(--red)" : "var(--green)";
              const cancelHtml = r.cancelPct !== null
                ? `<span style="color:${r.cancelPct>=40?"var(--red)":"var(--green)"};font-weight:700;">撤${r.cancelPct}%</span>`
                : `<span style="color:var(--ink-3);">--</span>`;
              return `<tr data-open-code="${esc(r.code)}">
                <td style="white-space:nowrap;"><b>${esc(r.name)}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${esc(r.code)}</span><div style="font-size:10px;color:var(--ink-3);">${esc(r.sector)}</div></td>
                <td style="white-space:nowrap;"><span class="badge b-dark">${esc(r.srcTag)}</span></td>
                <td style="font-family:var(--font-mono);font-weight:800;color:${opCol};">${r.openPct>=0?"+":""}${r.openPct.toFixed(2)}%</td>
                <td style="font-family:var(--font-mono);color:${lvCol};"><b>${r.px?r.px.toFixed(2):"--"}</b> <span style="font-size:10px;">${r.livePct>=0?"+":""}${r.livePct.toFixed(1)}%</span></td>
                <td style="font-family:var(--font-mono);">
                  <b style="color:${vrCol};">${r.volRatio.toFixed(1)}%</b>
                  <div style="font-size:9.6px;color:var(--ink-3);">${r.volRatio>=15?"超预期抢筹":r.volRatio>=8?"爆量达标":"常规/缩量"}</div>
                </td>
                <td style="font-family:var(--font-mono);font-size:10.8px;">${r.sealYi>0?`封 ${r.sealYi.toFixed(2)}亿`:"未封板"} · ${cancelHtml}</td>
                <td style="white-space:nowrap;"><span class="badge ${r.vCls}">${esc(r.verdict)}</span></td>
                <td style="text-align:right;white-space:nowrap;"><span style="color:var(--blue);font-weight:700;font-size:11px;">看分时→</span></td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;

    wrap.querySelectorAll("tr[data-open-code]").forEach(tr => {
      tr.addEventListener("click", () => lm.openStockDrawerByCode(tr.dataset.openCode));
    });
    wrap.querySelector("#btnSnap919")?.addEventListener("click", async () => {
      const q = await fetchTencentBatchQuotes(codes);
      LM13.sealSnap919 = new Map();
      q.forEach((v, k) => { if (v.sealYi > 0) LM13.sealSnap919.set(k, v.sealYi); });
      renderAuctionV13(false);
    });
    wrap.querySelector("#btnRefreshAuc13")?.addEventListener("click", () => renderAuctionV13(true));
    wrap.querySelector("#btnExportWs13")?.addEventListener("click", () => openExportModal("weakstrong"));
  }

  // =========================================================================
  // WEAPON #2: 盘中实盘哨兵（漏单抢跑 / 炸板回封 / 深水反核 + WebAudio）
  // =========================================================================
  function ensureSentinelModal() {
    let ov = document.getElementById("lm13SentinelOverlay");
    if (ov) return ov;
    ov = document.createElement("div");
    ov.id = "lm13SentinelOverlay";
    ov.className = "lm13-overlay";
    ov.innerHTML = `
      <div class="lm13-dialog">
        <div class="lm13-dialog-h">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="sig-dot" style="background:var(--red);"></span>
            <span style="font-size:14.5px;font-weight:800;color:var(--ink-1);">盘中实盘哨兵 · 异动监控中心</span>
            <span class="badge b-blue" id="lm13SentTime">待扫描</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button class="zbtn on" id="lm13SentSound" type="button">提示音：开</button>
            <button class="zbtn" id="lm13SentScanNow" type="button">↻ 立即扫描</button>
            <button class="zbtn" id="lm13SentClose" type="button">关闭</button>
          </div>
        </div>
        <div class="lm13-dialog-b">
          <div style="font-size:11.2px;color:var(--ink-3);">自动盯防全市场 3板+ 核心龙、炸板池、跌停池与自选盯盘：监测 <b>封单骤降 &gt;45%（漏单抢跑）</b>、<b>炸板回封</b> 与 <b>深水 -6% 以下放量拉起（反核翘板）</b>。</div>
          <div class="lm13-alert-list" id="lm13SentList"></div>
        </div>
      </div>
    `;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov) ov.classList.remove("open"); });
    ov.querySelector("#lm13SentClose").addEventListener("click", () => ov.classList.remove("open"));
    ov.querySelector("#lm13SentScanNow").addEventListener("click", () => runSentinelScan(true));
    ov.querySelector("#lm13SentSound").addEventListener("click", (e) => {
      LM13.soundOn = !LM13.soundOn;
      e.target.textContent = LM13.soundOn ? "提示音：开" : "提示音：关";
      e.target.classList.toggle("on", LM13.soundOn);
      if (LM13.soundOn) playChime("ok");
    });
    return ov;
  }

  function renderSentinelList() {
    const lm = getLM();
    const listEl = document.getElementById("lm13SentList");
    const badge = document.getElementById("lm13BellBadge");
    if (badge) {
      badge.textContent = String(Math.min(99, LM13.alerts.length));
      badge.classList.toggle("show", LM13.alerts.length > 0);
    }
    if (!listEl) return;
    if (!LM13.alerts.length) {
      listEl.innerHTML = `<div style="text-align:center;padding:24px;color:var(--ink-3);font-size:12px;">当前高标与自选池封单平稳，暂无剧烈漏单或深水反核信号。点击「立即扫描」手动复查。</div>`;
      return;
    }
    listEl.innerHTML = LM13.alerts.map(a => `
      <div class="lm13-alert-item ${a.lv}" data-open-code="${esc(a.code)}">
        <span class="badge ${a.bCls}" style="justify-content:center;">${esc(a.tag)}</span>
        <div style="min-width:0;">
          <div style="font-size:12.4px;font-weight:700;color:var(--ink-1);">${esc(a.name)} <span style="font-family:var(--font-mono);font-size:10.5px;color:var(--ink-3);">${esc(a.code)}</span></div>
          <div style="font-size:11px;color:var(--ink-2);margin-top:1px;">${esc(a.desc)}</div>
        </div>
        <div style="text-align:right;font-family:var(--font-mono);">
          <div style="font-size:12px;font-weight:800;color:${a.pct>=0?"var(--red)":"var(--green)"};">${a.pct>=0?"+":""}${a.pct.toFixed(2)}%</div>
          <div style="font-size:9.8px;color:var(--ink-3);">${esc(a.time)}</div>
        </div>
      </div>
    `).join("");
    listEl.querySelectorAll("[data-open-code]").forEach(el => {
      el.addEventListener("click", () => {
        document.getElementById("lm13SentinelOverlay")?.classList.remove("open");
        lm?.openStockDrawerByCode(el.dataset.openCode);
      });
    });
  }

  async function runSentinelScan(manual = false) {
    const lm = getLM();
    if (!lm?.ST?.sseBars?.length) return;
    const ST = lm.ST;
    const curYmd = ST.selectedYmd || ST.latestYmd;
    const curEntry = ST.dayCache.get(curYmd);
    const wl = (() => { try { return JSON.parse(localStorage.getItem("lm_watchlist_v8") || "[]"); } catch { return []; } })();

    const targets = new Map();
    const addT = (code, name, role, lbc, fundYi, amtYi) => {
      if (!code || /^[489]/.test(code)) return;
      if (!targets.has(code)) targets.set(code, { code, name: name || code, role, lbc: +lbc || 0, fundYi: +fundYi || 0, amtYi: +amtYi || 0 });
    };
    (ST.unifiedStocks || []).filter(s => s.lbc >= 3).forEach(s => addT(s.code, s.name, `${s.lbc}连板`, s.lbc, s.fund, s.amt));
    (curEntry?.zb?.pool || []).slice(0, 18).forEach(x => addT(x.c, x.n, "炸板池", +x.lbc || 1, 0, (+x.amount || 0) / 1e8));
    (curEntry?.dt?.pool || []).slice(0, 15).forEach(x => addT(x.c, x.n, "跌停核按钮", 0, 0, (+x.amount || 0) / 1e8));
    wl.forEach(c => {
      const ex = (ST.unifiedStocks || []).find(s => s.code === c);
      addT(c, ex?.name || c, "自选盯盘", ex?.lbc || 0, ex?.fund || 0, ex?.amt || 0);
    });

    const codes = [...targets.keys()].slice(0, 50);
    if (!codes.length) return;
    const quotes = await fetchTencentBatchQuotes(codes);
    const nowStr = new Date().toTimeString().slice(0, 8);
    const nextAlerts = [];
    let hasCritical = false;

    targets.forEach((t, code) => {
      const q = quotes.get(code);
      if (!q) return;
      const prevSeal = LM13.prevSealMap.get(code);
      if (q.sealYi > 0) LM13.prevSealMap.set(code, q.sealYi);

      // 1. 高位漏单抢跑预警（封单较上轮骤降 >45%，或 3B+ 封成比 <0.18）
      if (prevSeal && prevSeal >= 0.25 && q.sealYi < prevSeal * 0.55) {
        hasCritical = true;
        nextAlerts.push({
          code, name: t.name, tag: "漏单抢跑", bCls: "b-red", lv: "lv-high", pct: q.pct, time: nowStr,
          desc: `${t.role} · 买一封单由 ${prevSeal.toFixed(2)}亿 骤降至 ${q.sealYi.toFixed(2)}亿（-${Math.round((1 - q.sealYi / prevSeal) * 100)}%），警惕炸板`
        });
      } else if (t.lbc >= 3 && q.isSealed && q.amtYi > 0 && (q.sealYi / q.amtYi) < 0.12) {
        nextAlerts.push({
          code, name: t.name, tag: "封单偏薄", bCls: "b-warn", lv: "lv-mid", pct: q.pct, time: nowStr,
          desc: `${t.role} · 当前封单 ${q.sealYi.toFixed(2)}亿 vs 成交 ${q.amtYi.toFixed(2)}亿（封成比 ${(q.sealYi / q.amtYi * 100).toFixed(1)}%），注意盘中抛压`
        });
      }

      // 2. 炸板回封确认
      if (t.role === "炸板池" && q.isSealed) {
        hasCritical = true;
        nextAlerts.push({
          code, name: t.name, tag: "炸板回封", bCls: "b-red", lv: "lv-high", pct: q.pct, time: nowStr,
          desc: `原炸板标的重新放量封死涨停（封单 ${q.sealYi.toFixed(2)}亿 · 换手 ${q.turn.toFixed(1)}%），情绪转强信号`
        });
      }

      // 3. 深水反核 / 翘板大长腿信号（日内最低 <-6%，现价较最低点已拉起 >=5%）
      if (q.prev > 0 && q.low > 0) {
        const lowPct = ((q.low - q.prev) / q.prev) * 100;
        const rebound = ((q.px - q.low) / q.prev) * 100;
        if (lowPct <= -6.0 && rebound >= 5.0) {
          nextAlerts.push({
            code, name: t.name, tag: q.pct >= 0 ? "地天反核" : "深水翘板", bCls: "b-green", lv: "lv-opp", pct: q.pct, time: nowStr,
            desc: `${t.role} · 盘中最低 ${lowPct.toFixed(1)}% 后强力反抽 +${rebound.toFixed(1)}%（成交 ${q.amtYi.toFixed(2)}亿）`
          });
        }
      }
    });

    LM13.alerts = nextAlerts.slice(0, 24);
    const timeEl = document.getElementById("lm13SentTime");
    if (timeEl) timeEl.textContent = `已扫 ${codes.length} 只 · ${nowStr}`;
    renderSentinelList();
    if (hasCritical && !manual) playChime("high");
    else if (manual) playChime("ok");
  }

  // =========================================================================
  // WEAPON #3: 2026 强监管总龙触线 -> 一键穿透同题材低位 1B/2B 补涨池
  // =========================================================================
  function openCatchupForCode(code) {
    const lm = getLM();
    const panel = document.getElementById("anomCatchupPanel");
    if (!lm || !panel) return;
    const ST = lm.ST;
    const leaderM = (ST.anomList || []).find(m => m.s.code === code);
    const leaderS = leaderM?.s || (ST.unifiedStocks || []).find(s => s.code === code);
    if (!leaderS) return;

    const leaderSec = (leaderS.sector || "").trim();
    const leaderReason = (leaderS.reason || "").trim();
    // Extract keywords from sector & reason
    const kws = new Set();
    if (leaderSec && !["强势高标", "炸板高标", "前期高标", "自选盯盘"].includes(leaderSec)) kws.add(leaderSec);
    const mTags = leaderReason.match(/\[([^\]]+)\]/g) || [];
    mTags.forEach(t => kws.add(t.replace(/[\[\]]/g, "")));

    const anomTierMap = new Map((ST.anomList || []).map(m => [m.s.code, m.tierLv || 4]));
    const candidates = (ST.unifiedStocks || []).filter(s => {
      if (!s || s.code === leaderS.code || !s.isZT) return false;
      if (s.lbc > 2) return false; // 严格低位 1B/2B 补涨
      const lv = anomTierMap.get(s.code) || 4;
      if (lv <= 2) return false; // 避开已触线/明日必触的高危异动股
      const secHit = leaderSec && s.sector && (s.sector === leaderSec || s.sector.includes(leaderSec) || leaderSec.includes(s.sector));
      const kwHit = [...kws].some(k => k.length >= 2 && ((s.reason || "").includes(k) || (s.sector || "").includes(k)));
      return secHit || kwHit;
    }).sort((a, b) => (a.lbc - b.lbc) || (a.fbt || 150000) - (b.fbt || 150000) || (b.fund || 0) - (a.fund || 0));

    // If strict sector has <3 stocks, supplement with clean 1B earliest-sealed 20cm/small-cap stocks from same broad industry
    const picks = candidates.slice(0, 8);
    panel.classList.add("open");
    panel.innerHTML = `
      <div class="lm13-head" style="margin-bottom:4px;padding-bottom:8px;">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span class="sig-dot" style="background:var(--red);"></span>
          <span class="lm13-title">监管压制补涨穿透：${esc(leaderS.name)} (${esc(leaderS.code)}) · ${esc(leaderSec || "主线核心")}</span>
          <span class="badge b-red">${leaderM ? esc(leaderM.tierLabel) : "高位总龙"} → 资金切换低位 1B/2B 补涨</span>
        </div>
        <div class="lm13-actions">
          <button class="zbtn" id="btnCloseCatchup13" type="button">收起面板</button>
        </div>
      </div>
      ${picks.length ? `
        <div class="lm13-catchup-grid">
          ${picks.map(p => {
            const starred = lm.isWatchlisted(p.code);
            return `<div class="lm13-cu-card" data-open-code="${esc(p.code)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                <span style="font-weight:800;font-size:12.6px;color:var(--ink-1);">${esc(p.name)} <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${esc(p.code)}</span></span>
                <span class="badge ${p.lbc===1?"b-green":"b-blue"}">${p.lbc}板 · 安全空间</span>
              </div>
              <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:10.6px;color:var(--ink-2);">
                <span>首封 ${esc(p.fbtStr || "--")}</span>
                <span>封单 ${p.fund ? p.fund.toFixed(2) + "亿" : "--"}</span>
                <span>换手 ${p.turn ? p.turn.toFixed(1) + "%" : "--"}</span>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:2px;">
                <span style="font-size:10.2px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.sector)}</span>
                <button class="zbtn" data-star-cu="${esc(p.code)}" type="button" style="padding:1.5px 7px;font-size:10px;">${starred?"★ 已自选":"☆ 加自选"}</button>
              </div>
            </div>`;
          }).join("")}
        </div>
      ` : `<div style="padding:14px;text-align:center;color:var(--ink-3);font-size:11.6px;">当日涨停池中暂未检索到「${esc(leaderSec)}」同细分低位 1B/2B 补涨股（可切至 Tab 05 全池工作台按板块检索首板/20cm中军）。</div>`}
    `;
    panel.querySelector("#btnCloseCatchup13")?.addEventListener("click", () => panel.classList.remove("open"));
    panel.querySelectorAll(".lm13-cu-card").forEach(card => {
      card.addEventListener("click", (e) => {
        const sb = e.target.closest("[data-star-cu]");
        if (sb) {
          e.stopPropagation();
          lm.toggleWatchlist(sb.dataset.starCu);
          openCatchupForCode(code);
          return;
        }
        lm.openStockDrawerByCode(card.dataset.openCode);
      });
    });
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function injectCatchupButtonsIntoAnomGrid() {
    const grid = document.getElementById("anomGrid");
    if (!grid) return;
    if (!grid._lm13CatchupWired) {
      grid._lm13CatchupWired = true;
      grid.addEventListener("click", (e) => {
        const cuBtn = e.target.closest("[data-catchup-code]");
        if (!cuBtn) return;
        e.stopPropagation();
        openCatchupForCode(cuBtn.dataset.catchupCode);
      });
    }
    grid.querySelectorAll("tbody tr[data-open-code]").forEach(tr => {
      const td = tr.lastElementChild;
      if (!td || td.querySelector(".lm13-cu-btn")) return;
      const code = tr.dataset.openCode;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "zbtn lm13-cu-btn";
      btn.style.cssText = "padding:1.5px 6px;font-size:10px;margin-right:4px;color:var(--red);border-color:rgba(217,56,62,0.28);background:var(--red-soft);";
      btn.textContent = "找补涨";
      btn.title = "一键穿透同题材低位 1B/2B 补涨池";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openCatchupForCode(code);
      });
      td.prepend(btn);
    });
  }

  // =========================================================================
  // WEAPON #4 (v13.1): 82路全谱系游资/量化/砸盘/庄股席位画像 + 3~5日锁仓/出货追踪
  // =========================================================================
  const SEAT_STYLE_META = {
    pattern: { lbl: "格局锁仓", cls: "st-pattern" },
    dump:    { lbl: "一日游砸盘", cls: "st-dump" },
    quant:   { lbl: "高频量化", cls: "st-quant" },
    inst:    { lbl: "机构/北向", cls: "st-inst" },
    banker:  { lbl: "庄股警惕", cls: "st-banker" },
    lasa:    { lbl: "散户接盘", cls: "st-exit" }
  };

  const YOUZI_DICT = [
    // 一线格局锁仓游资 (pattern)
    { kw: "大连黄河路", tag: "陈小群", style: "pattern" },
    { kw: "大连金马路", tag: "陈小群", style: "pattern" },
    { kw: "北京东城", tag: "呼家楼", style: "pattern" },
    { kw: "北京广渠门", tag: "呼家楼", style: "pattern" },
    { kw: "北京朝阳门", tag: "呼家楼", style: "pattern" },
    { kw: "北京京广中心", tag: "呼家楼", style: "pattern" },
    { kw: "上海江苏路", tag: "章盟主", style: "pattern" },
    { kw: "杭州延安路", tag: "章盟主", style: "pattern" },
    { kw: "上海建国西路", tag: "章盟主", style: "pattern" },
    { kw: "宁波彩虹北路", tag: "章盟主", style: "pattern" },
    { kw: "南京太平南路", tag: "作手新一", style: "pattern" },
    { kw: "宜昌珍珠路", tag: "消闲派", style: "pattern" },
    { kw: "宜昌沿江大道", tag: "消闲派", style: "pattern" },
    { kw: "西安朱雀大街", tag: "方新侠", style: "pattern" },
    { kw: "兴业证券陕西", tag: "方新侠", style: "pattern" },
    { kw: "陕西分公司", tag: "方新侠", style: "pattern" },
    { kw: "上海红宝石路", tag: "炒股养家", style: "pattern" },
    { kw: "上海宛平南路", tag: "炒股养家", style: "pattern" },
    { kw: "福州六一中路", tag: "六一中路", style: "pattern" },
    { kw: "福州五四路", tag: "六一中路", style: "pattern" },
    { kw: "天津东丽开发区", tag: "六一中路", style: "pattern" },
    { kw: "上海新闸路", tag: "六一中路/上海帮", style: "pattern" },
    { kw: "北京光华路", tag: "毛老板", style: "pattern" },
    { kw: "北京金融大街", tag: "毛老板/大资金", style: "pattern" },
    { kw: "宁波和源路", tag: "余哥", style: "pattern" },
    { kw: "甬兴证券宁波", tag: "余哥", style: "pattern" },
    { kw: "中信证券上海分公司", tag: "流沙河/上海大资金", style: "pattern" },
    { kw: "上海静安区南京西路", tag: "上海超短帮", style: "pattern" },
    { kw: "上海银城中路", tag: "上海超短帮", style: "pattern" },
    { kw: "上海中山东路", tag: "中山东路", style: "pattern" },
    { kw: "绍兴解放北路", tag: "赵老哥", style: "pattern" },
    { kw: "上海溧阳路", tag: "孙哥", style: "pattern" },
    { kw: "深圳益田路", tag: "欢乐海岸/深圳帮", style: "pattern" },
    { kw: "深圳金田路", tag: "深圳帮", style: "pattern" },
    { kw: "深圳深南大道", tag: "深圳大资金", style: "pattern" },
    { kw: "北京中关村", tag: "中关村", style: "pattern" },
    { kw: "西安曲江池", tag: "曲江池", style: "pattern" },
    { kw: "厦门思明南路", tag: "思明南路", style: "pattern" },
    { kw: "南京大钟亭", tag: "南京帮", style: "pattern" },
    { kw: "南京庐山路", tag: "南京帮", style: "pattern" },
    { kw: "北京远大路", tag: "低位挖掘", style: "pattern" },
    { kw: "北京建国门", tag: "低位挖掘", style: "pattern" },
    { kw: "宁波桑田路", tag: "桑田路", style: "pattern" },
    { kw: "宁波江东北路", tag: "宁波游资", style: "pattern" },
    { kw: "杭州凤起路", tag: "杭州帮", style: "pattern" },
    { kw: "杭州庆春路", tag: "杭州帮", style: "pattern" },
    { kw: "杭州心南路", tag: "杭州帮", style: "pattern" },

    // 一日游/次日核按钮砸盘高危席位 (dump)
    { kw: "杭州上塘路", tag: "上塘路(防砸盘)", style: "dump" },
    { kw: "杭州体育馆", tag: "上塘路系(防砸)", style: "dump" },
    { kw: "杭州新塘路", tag: "上塘路系(防砸)", style: "dump" },
    { kw: "佛山绿景路", tag: "佛山系(一日游)", style: "dump" },
    { kw: "佛山季华六路", tag: "佛山系(一日游)", style: "dump" },
    { kw: "佛山祖庙路", tag: "佛山系(一日游)", style: "dump" },
    { kw: "成都南北一环", tag: "成都系(一日游)", style: "dump" },
    { kw: "成都北一环", tag: "成都系(一日游)", style: "dump" },
    { kw: "成都蜀金路", tag: "成都系(一日游)", style: "dump" },
    { kw: "宁波解放南路", tag: "解放南(快进出)", style: "dump" },
    { kw: "上海武定路", tag: "武定路(快进出)", style: "dump" },

    // 高频量化与外资套利席位 (quant)
    { kw: "华鑫证券上海分公司", tag: "华鑫量化", style: "quant" },
    { kw: "华鑫证券上海莲花路", tag: "华鑫量化", style: "quant" },
    { kw: "华鑫证券上海凯旋北路", tag: "华鑫量化", style: "quant" },
    { kw: "华鑫证券上海江苏路", tag: "华鑫量化", style: "quant" },
    { kw: "华鑫证券上海淞滨路", tag: "华鑫量化", style: "quant" },
    { kw: "华鑫证券深圳益田路", tag: "华鑫量化", style: "quant" },
    { kw: "开源证券西安西大街", tag: "开源量化打板", style: "quant" },
    { kw: "开源证券西安太白路", tag: "开源量化", style: "quant" },
    { kw: "中国国际金融上海分公司", tag: "中金量化", style: "quant" },
    { kw: "中国国际金融北京建国门", tag: "中金量化", style: "quant" },
    { kw: "瑞银证券上海", tag: "瑞银外资量化", style: "quant" },
    { kw: "摩根大通证券", tag: "摩根外资量化", style: "quant" },
    { kw: "高盛（中国）", tag: "高盛外资量化", style: "quant" },
    { kw: "高盛高华", tag: "高盛外资量化", style: "quant" },
    { kw: "华宝证券上海", tag: "华宝量化", style: "quant" },
    { kw: "国金证券上海互联网", tag: "量化高频", style: "quant" },

    // 庄股/敏感席位警惕 (banker)
    { kw: "温州车站大道", tag: "温州帮(警惕)", style: "banker" },
    { kw: "温州锦绣路", tag: "温州帮(警惕)", style: "banker" },
    { kw: "联储证券", tag: "敏感庄席", style: "banker" },

    // 机构/北向/拉萨散户 (inst / lasa)
    { kw: "机构专用", tag: "机构专用", style: "inst" },
    { kw: "深股通专用", tag: "北向资金", style: "inst" },
    { kw: "沪股通专用", tag: "北向资金", style: "inst" },
    { kw: "拉萨", tag: "拉萨天团", style: "lasa" }
  ];

  function classifySeat(deptName) {
    const s = String(deptName || "");
    for (const r of YOUZI_DICT) {
      if (s.includes(r.kw)) return r;
    }
    return null;
  }

  LM13.yzFilter = "all";

  async function renderYouziRadar(force = false) {
    const lm = getLM();
    const box = document.getElementById("p03SubYouzi");
    if (!lm || !box) return;
    const ST = lm.ST;
    const selDash = formatYmdDash(ST.selectedYmd || ST.latestYmd);

    box.innerHTML = `<div class="glass-card" style="padding:22px;text-align:center;color:var(--ink-3);font-size:12px;">正在拉取全市场 82 路游资席位与近 3 日锁仓/出货追踪数据（${esc(selDash)}）...</div>`;

    let data = !force ? LM13.lhbCache.get(selDash) : null;
    if (!data) {
      try {
        const uList = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILSNEW&columns=SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,CLOSE_PRICE,CHANGE_RATE,BILLBOARD_NET_AMT,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT,EXPLANATION,TURNOVERRATE&pageNumber=1&pageSize=120&sortColumns=TRADE_DATE,BILLBOARD_NET_AMT&sortTypes=-1,-1&filter=(TRADE_DATE%3C%3D%27${selDash}%27)`;
        const r1 = await fetch(uList).then(r => r.json());
        const listAll = r1?.result?.data || [];
        if (!listAll.length) throw new Error("Empty LHB");
        const actualDate = String(listAll[0].TRADE_DATE || "").slice(0, 10);
        const dayStocks = listAll.filter(x => String(x.TRADE_DATE || "").slice(0, 10) === actualDate);

        // Compute lookback date (~6 calendar days prior = 3~4 trading days for 3-day lockup vs exit tracking!)
        const dObj = new Date(`${actualDate}T00:00:00Z`);
        dObj.setUTCDate(dObj.getUTCDate() - 6);
        const prevStart = dObj.toISOString().slice(0, 10);

        const [rBuy, rSell, rPrevBuy] = await Promise.all([
          fetch(`https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&pageNumber=1&pageSize=500&sortColumns=BUY&sortTypes=-1&filter=(TRADE_DATE%3D%27${actualDate}%27)`).then(r => r.json()).catch(() => null),
          fetch(`https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSSELL&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY,SELL,NET&pageNumber=1&pageSize=500&sortColumns=SELL&sortTypes=-1&filter=(TRADE_DATE%3D%27${actualDate}%27)`).then(r => r.json()).catch(() => null),
          fetch(`https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BILLBOARD_DAILYDETAILSBUY&columns=SECURITY_CODE,TRADE_DATE,OPERATEDEPT_NAME,BUY&pageNumber=1&pageSize=500&sortColumns=TRADE_DATE,BUY&sortTypes=-1,-1&filter=(TRADE_DATE%3E%3D%27${prevStart}%27)(TRADE_DATE%3C%27${actualDate}%27)`).then(r => r.json()).catch(() => null)
        ]);

        data = {
          actualDate,
          dayStocks,
          buySeats: rBuy?.result?.data || [],
          sellSeats: rSell?.result?.data || [],
          prevBuySeats: rPrevBuy?.result?.data || []
        };
        LM13.lhbCache.set(selDash, data);
      } catch (e) {
        box.innerHTML = `<div class="glass-card" style="padding:20px;text-align:center;color:var(--ink-3);font-size:12px;">龙虎榜数据暂未更新或网络波动，请稍后重试（盘后 16:30 后发布当日完整龙虎榜）。</div>`;
        return;
      }
    }

    const { actualDate, dayStocks, buySeats, sellSeats, prevBuySeats } = data;
    const stockMap = new Map();
    dayStocks.forEach(s => {
      if (!stockMap.has(s.SECURITY_CODE)) {
        stockMap.set(s.SECURITY_CODE, {
          code: s.SECURITY_CODE, name: s.SECURITY_NAME_ABBR,
          pct: +s.CHANGE_RATE || 0, px: +s.CLOSE_PRICE || 0,
          netWan: Math.round((+s.BILLBOARD_NET_AMT || 0) / 1e4),
          buyWan: Math.round((+s.BILLBOARD_BUY_AMT || 0) / 1e4),
          turn: +s.TURNOVERRATE || 0, reason: s.EXPLANATION || "",
          tagObjs: new Map(), // tag -> { tag, style, buyWan }
          todayBuyTags: new Set(), todaySellMap: new Map(), // tag -> sellWan
          prevBuyTags: new Set(),
          lasaBuyWan: 0, totalSeatBuyWan: 0
        });
      }
    });

    const youziAgg = new Map();
    buySeats.forEach(seat => {
      const st = stockMap.get(seat.SECURITY_CODE);
      if (!st) return;
      const buyW = Math.round((+seat.BUY || 0) / 1e4);
      st.totalSeatBuyWan += Math.max(0, buyW);
      const cls = classifySeat(seat.OPERATEDEPT_NAME);
      if (!cls) return;
      if (cls.style === "lasa") {
        st.lasaBuyWan += Math.max(0, buyW);
      } else {
        st.todayBuyTags.add(cls.tag);
        const ex = st.tagObjs.get(cls.tag);
        st.tagObjs.set(cls.tag, { tag: cls.tag, style: cls.style, buyWan: (ex?.buyWan || 0) + buyW });
        if (cls.style === "pattern" || cls.style === "dump" || cls.style === "quant") {
          if (!youziAgg.has(cls.tag)) youziAgg.set(cls.tag, { tag: cls.tag, style: cls.style, totalBuyWan: 0, picks: new Map() });
          const ag = youziAgg.get(cls.tag);
          ag.totalBuyWan += buyW;
          const prevP = ag.picks.get(st.code);
          ag.picks.set(st.code, { code: st.code, name: st.name, pct: st.pct, buyWan: (prevP?.buyWan || 0) + buyW });
        }
      }
    });

    sellSeats.forEach(seat => {
      const st = stockMap.get(seat.SECURITY_CODE);
      if (!st) return;
      const cls = classifySeat(seat.OPERATEDEPT_NAME);
      if (cls && cls.style !== "lasa") {
        const sellW = Math.round((+seat.SELL || 0) / 1e4);
        st.todaySellMap.set(cls.tag, (st.todaySellMap.get(cls.tag) || 0) + sellW);
      }
    });

    prevBuySeats.forEach(seat => {
      const st = stockMap.get(seat.SECURITY_CODE);
      if (!st) return;
      const cls = classifySeat(seat.OPERATEDEPT_NAME);
      if (cls && (cls.style === "pattern" || cls.style === "dump" || cls.style === "inst")) {
        st.prevBuyTags.add(cls.tag);
      }
    });

    const allRows = [...stockMap.values()].map(st => {
      const lasaRatio = st.totalSeatBuyWan > 0 ? Math.min(100, Math.round((st.lasaBuyWan / st.totalSeatBuyWan) * 100)) : 0;
      const tags = [...st.tagObjs.values()];
      const hasPattern = tags.some(t => t.style === "pattern");
      const hasDump = tags.some(t => t.style === "dump");
      const hasQuant = tags.some(t => t.style === "quant");
      const hasBanker = tags.some(t => t.style === "banker");

      // 3-Day Lockup vs Dump Tracking
      const lockups = [], addOns = [], exits = [];
      st.prevBuyTags.forEach(tag => {
        const soldW = st.todaySellMap.get(tag) || 0;
        if (soldW > 0) exits.push(`${tag}出-${soldW}万`);
        else if (st.todayBuyTags.has(tag)) addOns.push(`${tag}加仓`);
        else lockups.push(`${tag}锁仓`);
      });

      // Next-day premium verdict
      let verdict = "常规博弈", vCls = "st-banker";
      if (lasaRatio >= 35) { verdict = "拉萨接盘高危"; vCls = "st-exit"; }
      else if (hasDump) { verdict = "含砸盘席 · 防兑现"; vCls = "st-dump"; }
      else if (hasBanker) { verdict = "庄席警惕"; vCls = "st-banker"; }
      else if (addOns.length || (hasPattern && lockups.length)) { verdict = "游资锁仓/加仓格局"; vCls = "st-pattern"; }
      else if (hasPattern) { verdict = "格局游资主导"; vCls = "st-pattern"; }
      else if (hasQuant) { verdict = "量化主导 · 防做T"; vCls = "st-quant"; }
      else if (tags.some(t => t.style === "inst")) { verdict = "机构/北向主导"; vCls = "st-inst"; }

      return { ...st, lasaRatio, tags, hasPattern, hasDump, hasQuant, hasBanker, lockups, addOns, exits, verdict, vCls };
    }).sort((a, b) => (b.addOns.length + b.lockups.length) * 3 - (a.addOns.length + a.lockups.length) * 3 || (b.tags.length - a.tags.length) || (b.netWan - a.netWan));

    LM13.yzCache = { date: actualDate, rows: allRows };
    injectDrawerSynergy();

    const topYouzi = [...youziAgg.values()].sort((a, b) => b.totalBuyWan - a.totalBuyWan).slice(0, 8);
    const cntPattern = allRows.filter(x => x.hasPattern).length;
    const cntDump = allRows.filter(x => x.hasDump).length;
    const cntLock = allRows.filter(x => x.lockups.length || x.addOns.length).length;
    const cntTrack = allRows.filter(x => x.lockups.length || x.addOns.length || x.exits.length).length;
    const cntLasa = allRows.filter(x => x.lasaRatio >= 35).length;

    const filtered = allRows.filter(r => {
      if (LM13.yzFilter === "pattern") return r.hasPattern;
      if (LM13.yzFilter === "dump") return r.hasDump;
      if (LM13.yzFilter === "lock") return r.lockups.length || r.addOns.length || r.exits.length;
      if (LM13.yzFilter === "lasa") return r.lasaRatio >= 35;
      return true;
    });

    box.innerHTML = `
      <section class="glass-card" style="display:flex;flex-direction:column;gap:12px;">
        <div class="lm13-head" style="margin-bottom:0;">
          <div style="display:flex;align-items:center;gap:8px;min-width:0;">
            <span class="sig-dot" style="background:var(--red);"></span>
            <span class="lm13-title">全市场 82 路游资动向雷达 · 3日锁仓与砸盘预警（${esc(actualDate)}）</span>
            <span class="lm13-sub">共 ${allRows.length} 只上榜 · ${cntPattern} 只格局游资 · ${cntDump} 只含砸盘席 · ${cntLock} 只3日锁仓/加仓 · ${cntLasa} 只拉萨高危</span>
          </div>
          <div class="lm13-actions">
            <button class="zbtn" id="btnRefreshYouzi13" type="button">↻ 刷新龙虎榜</button>
          </div>
        </div>

        ${topYouzi.length ? `
          <div class="lm13-youzi-grid">
            ${topYouzi.map(y => {
              const picks = [...y.picks.values()].sort((a, b) => b.buyWan - a.buyWan).slice(0, 3);
              const sm = SEAT_STYLE_META[y.style] || SEAT_STYLE_META.pattern;
              return `<div class="lm13-yz-card">
                <div class="lm13-yz-head">
                  <span style="display:inline-flex;align-items:center;gap:5px;">
                    <span class="lm13-yz-name">${esc(y.tag)}</span>
                    <span class="lm13-style-tag ${sm.cls}">${sm.lbl}</span>
                  </span>
                  <span style="font-family:var(--font-mono);font-size:11px;font-weight:800;color:var(--red);">买 ${(y.totalBuyWan/1e4).toFixed(2)}亿</span>
                </div>
                <div class="lm13-yz-picks">
                  ${picks.map(p => `<div class="lm13-yz-pick" data-open-code="${esc(p.code)}">
                    <span><b>${esc(p.name)}</b> <span style="font-family:var(--font-mono);font-size:10px;color:${p.pct>=0?"var(--red)":"var(--green)"};">${p.pct>=0?"+":""}${p.pct.toFixed(1)}%</span></span>
                    <span style="font-family:var(--font-mono);font-weight:700;color:var(--red);">+${p.buyWan}万</span>
                  </div>`).join("")}
                </div>
              </div>`;
            }).join("")}
          </div>
        ` : ""}

        <div class="lm13-yz-filters" id="lm13YzFilterBar">
          <button class="zbtn ${LM13.yzFilter==="all"?"on":""}" data-yz-f="all" type="button">全部上榜 (${allRows.length})</button>
          <button class="zbtn ${LM13.yzFilter==="pattern"?"on":""}" data-yz-f="pattern" type="button">格局游资 (${cntPattern})</button>
          <button class="zbtn ${LM13.yzFilter==="dump"?"on":""}" data-yz-f="dump" type="button">含砸盘席·上塘/佛山 (${cntDump})</button>
          <button class="zbtn ${LM13.yzFilter==="lock"?"on":""}" data-yz-f="lock" type="button">3日锁仓/加仓/出货 (${cntTrack})</button>
          <button class="zbtn ${LM13.yzFilter==="lasa"?"on":""}" data-yz-f="lasa" type="button">拉萨高危 ≥35% (${cntLasa})</button>
        </div>

        <div class="hd-tbl-wrap">
          <table class="hd-tbl">
            <thead>
              <tr>
                <th>标的 / 代码</th>
                <th>涨幅 / 净买</th>
                <th>现身游资 / 量化 / 机构席位</th>
                <th>3日锁仓 vs 出货追踪</th>
                <th>拉萨占比</th>
                <th>次日溢价风向</th>
                <th style="text-align:right;">操作</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.slice(0, 45).map(r => {
                const lasaCol = r.lasaRatio >= 35 ? "var(--red)" : r.lasaRatio >= 20 ? "var(--gold)" : "var(--green)";
                const trackBadges = [
                  ...r.addOns.slice(0, 2).map(x => `<span class="lm13-style-tag st-pattern">${esc(x)}</span>`),
                  ...r.lockups.slice(0, 2).map(x => `<span class="lm13-style-tag st-lock">${esc(x)}</span>`),
                  ...r.exits.slice(0, 2).map(x => `<span class="lm13-style-tag st-exit">${esc(x)}</span>`)
                ].join(" ");
                return `<tr data-open-code="${esc(r.code)}">
                  <td style="white-space:nowrap;"><b>${esc(r.name)}</b> <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${esc(r.code)}</span></td>
                  <td style="font-family:var(--font-mono);white-space:nowrap;">
                    <b style="color:${r.pct>=0?"var(--red)":"var(--green)"};">${r.pct>=0?"+":""}${r.pct.toFixed(1)}%</b>
                    <div style="font-size:10px;color:${r.netWan>=0?"var(--red)":"var(--green)"};">净${r.netWan>=0?"+":""}${r.netWan}万</div>
                  </td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      ${r.tags.length ? r.tags.slice(0, 4).map(t => {
                        const sm = SEAT_STYLE_META[t.style] || SEAT_STYLE_META.pattern;
                        return `<span class="lm13-style-tag ${sm.cls}">${esc(t.tag)}</span>`;
                      }).join("") : `<span style="color:var(--ink-3);font-size:10.4px;">普通席位</span>`}
                    </div>
                  </td>
                  <td><div style="display:flex;gap:4px;flex-wrap:wrap;">${trackBadges || `<span style="color:var(--ink-3);font-size:10.2px;">首次上榜</span>`}</div></td>
                  <td style="white-space:nowrap;font-family:var(--font-mono);font-size:10.6px;">
                    <span class="lm13-lasa-track"><span class="lm13-lasa-fill" style="width:${r.lasaRatio}%;background:${lasaCol};"></span></span>
                    <b style="color:${lasaCol};margin-left:4px;">${r.lasaRatio}%</b>
                  </td>
                  <td style="white-space:nowrap;"><span class="lm13-style-tag ${r.vCls}">${esc(r.verdict)}</span></td>
                  <td style="text-align:right;white-space:nowrap;"><span style="color:var(--blue);font-weight:700;font-size:11px;">看席位→</span></td>
                </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>
    `;

    box.querySelector("#btnRefreshYouzi13")?.addEventListener("click", () => renderYouziRadar(true));
    box.querySelector("#lm13YzFilterBar")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-yz-f]");
      if (!b) return;
      LM13.yzFilter = b.dataset.yzF;
      renderYouziRadar(false);
    });
    box.querySelectorAll("[data-open-code]").forEach(el => {
      el.addEventListener("click", () => lm.openStockDrawerByCode(el.dataset.openCode));
    });
  }

  // =========================================================================
  // WEAPON #5: 个人资金曲线 × 情绪温度双轨叠加 + 模式×周期胜率归因 + 管住手预警
  // =========================================================================
  const DEMO_JOURNAL = [
    { date: "2026-11-10", stock: "示范·龙头A", mode: "龙头接力", cycle: "主升", pnl: 9.8, disc: "执行" },
    { date: "2026-11-12", stock: "示范·弱转强B", mode: "弱转强", cycle: "主升", pnl: 7.4, disc: "执行" },
    { date: "2026-11-14", stock: "示范·分歧C", mode: "低吸", cycle: "分歧", pnl: -3.2, disc: "偏差" },
    { date: "2026-11-17", stock: "示范·退潮D", mode: "龙头接力", cycle: "退潮", pnl: -6.5, disc: "手痒" },
    { date: "2026-11-18", stock: "示范·冰点E", mode: "低吸", cycle: "退潮", pnl: -4.8, disc: "手痒" },
    { date: "2026-11-20", stock: "示范·首板F", mode: "首板", cycle: "冰点", pnl: 5.1, disc: "执行" },
    { date: "2026-11-23", stock: "示范·接力G", mode: "龙头接力", cycle: "主升", pnl: 11.2, disc: "执行" },
    { date: "2026-11-24", stock: "示范·20cmH", mode: "20cm趋势", cycle: "分歧", pnl: 6.3, disc: "执行" },
    { date: "2026-11-25", stock: "示范·反核I", mode: "弱转强", cycle: "冰点", pnl: -2.4, disc: "止损" },
    { date: "2026-11-26", stock: "示范·启动J", mode: "弱转强", cycle: "分歧", pnl: 8.5, disc: "执行" },
    { date: "2026-11-27", stock: "示范·主升K", mode: "龙头接力", cycle: "主升", pnl: 10.0, disc: "执行" },
    { date: "2026-11-30", stock: "示范·高潮L", mode: "20cm趋势", cycle: "主升", pnl: 6.2, disc: "执行" }
  ];

  function normalizeCycleBucket(txt) {
    const s = String(txt || "");
    if (s.includes("主升") || s.includes("高潮") || s.includes("1-3") || s.includes("左")) return "主升";
    if (s.includes("分歧") || s.includes("震荡") || s.includes("4-6")) return "分歧";
    if (s.includes("退潮") || s.includes("7-9") || s.includes("右")) return "退潮";
    if (s.includes("冰点") || s.includes("试错") || s.includes("点1")) return "冰点";
    return "分歧";
  }

  function renderEquityAttribution() {
    const lm = getLM();
    const card = document.getElementById("equityAttrCard");
    if (!lm || !card) return;
    const ST = lm.ST;
    const realList = (lm.getJournal ? lm.getJournal() : []) || [];
    const list = (realList.length >= 2 && !LM13.useDemoJournal) ? realList : (LM13.useDemoJournal ? DEMO_JOURNAL : realList);
    const isDemo = LM13.useDemoJournal || false;

    // Determine today's market cycle bucket
    const curSum = lm.getDaySummary ? lm.getDaySummary(ST.selectedYmd || ST.latestYmd) : null;
    const todayEmo = curSum ? (+curSum.emoScore || 50) : 50;
    const todayBucket = todayEmo >= 55 ? "主升" : todayEmo >= 32 ? "分歧" : todayEmo >= 18 ? "退潮" : "冰点";

    // Build chronological equity curve & attribution matrix
    const sorted = [...list].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    let nav = 100, peak = 100, maxDD = 0;
    const eqPts = sorted.map(x => {
      const p = +x.pnl || 0;
      nav = +(nav * (1 + p / 100)).toFixed(2);
      if (nav > peak) peak = nav;
      const dd = +(((nav - peak) / peak) * 100).toFixed(2);
      if (dd < maxDD) maxDD = dd;
      const ymd = String(x.date || "").replace(/-/g, "");
      const ds = lm.getDaySummary ? lm.getDaySummary(ymd) : null;
      return { date: x.date, nav, dd, pnl: p, emo: ds ? (+ds.emoScore || 50) : 50, mode: x.mode || "其他", cycle: normalizeCycleBucket(x.cycle) };
    });

    const totalRet = eqPts.length ? +(eqPts[eqPts.length - 1].nav - 100).toFixed(1) : 0;
    const wins = sorted.filter(x => (+x.pnl || 0) > 0);
    const losses = sorted.filter(x => (+x.pnl || 0) < 0);
    const winRate = sorted.length ? Math.round((wins.length / sorted.length) * 100) : 0;
    const avgWin = wins.length ? +(wins.reduce((a, x) => a + (+x.pnl || 0), 0) / wins.length).toFixed(1) : 0;
    const avgLoss = losses.length ? Math.abs(+(losses.reduce((a, x) => a + (+x.pnl || 0), 0) / losses.length).toFixed(1)) : 0;
    const pf = avgLoss > 0 ? +(avgWin / avgLoss).toFixed(2) : (avgWin > 0 ? 9.9 : 0);

    // Cross Matrix: Mode x Cycle
    const cycles = ["主升", "分歧", "退潮", "冰点"];
    const modes = [...new Set(sorted.map(x => x.mode || "龙头接力"))].slice(0, 6);
    const mat = {};
    sorted.forEach(x => {
      const m = x.mode || "龙头接力", c = normalizeCycleBucket(x.cycle);
      const k = `${m}__${c}`;
      if (!mat[k]) mat[k] = { cnt: 0, win: 0, sum: 0 };
      mat[k].cnt++;
      if ((+x.pnl || 0) > 0) mat[k].win++;
      mat[k].sum += (+x.pnl || 0);
    });

    // Live "管住手" Guard Check for Today's Bucket
    const todayHist = sorted.filter(x => normalizeCycleBucket(x.cycle) === todayBucket);
    const todayWin = todayHist.length ? Math.round((todayHist.filter(x => (+x.pnl || 0) > 0).length / todayHist.length) * 100) : null;
    const todayAvg = todayHist.length ? +(todayHist.reduce((a, x) => a + (+x.pnl || 0), 0) / todayHist.length).toFixed(1) : null;
    let guardCls = "", guardTxt = `今日大盘处于「${todayBucket}」期（温度 ${Math.round(todayEmo)}°）· 录入实盘台账后自动激活个人胜率归因风控提醒。`;
    if (todayHist.length >= 2) {
      if (todayWin < 45 || todayAvg < 0) {
        guardCls = "danger";
        guardTxt = `管住手警示：今日处于「${todayBucket}」期（${Math.round(todayEmo)}°），你在该周期的历史胜率仅 ${todayWin}%（均亏 ${todayAvg}%，样本 ${todayHist.length} 笔）——强烈建议降仓至 1 成或空仓观望。`;
      } else {
        guardCls = "good";
        guardTxt = `优势周期确认：今日处于「${todayBucket}」期（${Math.round(todayEmo)}°），你在该周期的历史胜率达 ${todayWin}%（均盈 +${todayAvg}%，样本 ${todayHist.length} 笔）——按体系计划果断执行。`;
      }
    }

    // Build Equity vs Emotion SVG
    let svgHtml = `<div style="padding:36px 14px;text-align:center;color:var(--ink-3);font-size:11.6px;">当前台账不足 2 笔交易，录入记录或点击右上角「预览 12 笔示范样本」查看资金曲线与胜率归因矩阵。</div>`;
    if (eqPts.length >= 2) {
      const W = 640, H = 200, PL = 44, PR = 38, PT = 18, PB = 172;
      const plotW = W - PL - PR, plotH = PB - PT;
      const navs = eqPts.map(p => p.nav);
      const minN = Math.min(96, ...navs) - 2, maxN = Math.max(104, ...navs) + 2;
      const gx = i => PL + (i / (eqPts.length - 1)) * plotW;
      const gyN = v => PB - ((v - minN) / Math.max(1, maxN - minN)) * plotH;
      const gyE = v => PB - (Math.max(0, Math.min(100, v)) / 100) * plotH;
      const y100 = gyN(100);
      const nPath = eqPts.map((p, i) => `${i===0?"M":"L"}${gx(i).toFixed(1)},${gyN(p.nav).toFixed(1)}`).join(" ");
      const nArea = `${nPath} L${gx(eqPts.length-1).toFixed(1)},${PB} L${gx(0).toFixed(1)},${PB} Z`;
      const ePath = eqPts.map((p, i) => `${i===0?"M":"L"}${gx(i).toFixed(1)},${gyE(p.emo).toFixed(1)}`).join(" ");
      const col = totalRet >= 0 ? "#D9383E" : "#0E9F6E";
      svgHtml = `
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
          <defs>
            <linearGradient id="eqAreaG13" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${col}" stop-opacity="0.20"/><stop offset="100%" stop-color="${col}" stop-opacity="0.01"/></linearGradient>
          </defs>
          <line x1="${PL}" y1="${y100.toFixed(1)}" x2="${W-PR}" y2="${y100.toFixed(1)}" stroke="rgba(107,114,128,0.35)" stroke-dasharray="4,4"/>
          <text x="${PL-6}" y="${(y100+3).toFixed(1)}" text-anchor="end" font-size="9.5" font-family="var(--font-mono)" fill="var(--ink-3)">100</text>
          <text x="${PL-6}" y="${PT+6}" text-anchor="end" font-size="9.5" font-family="var(--font-mono)" fill="${col}">${maxN.toFixed(0)}</text>
          <text x="${W-PR+6}" y="${PT+6}" font-size="9.2" font-family="var(--font-mono)" fill="#2B6CB0">100°</text>
          <text x="${W-PR+6}" y="${PB}" font-size="9.2" font-family="var(--font-mono)" fill="#2B6CB0">0°</text>
          <path d="${ePath}" fill="none" stroke="#2B6CB0" stroke-width="1.5" stroke-dasharray="4,3" opacity="0.55"/>
          <path d="${nArea}" fill="url(#eqAreaG13)"/>
          <path d="${nPath}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          ${eqPts.map((p, i) => `<circle cx="${gx(i).toFixed(1)}" cy="${gyN(p.nav).toFixed(1)}" r="3.2" fill="${p.pnl>=0?"#D9383E":"#0E9F6E"}" stroke="var(--card)" stroke-width="1.4"/>`).join("")}
          <text x="${PL}" y="${H-6}" font-size="9.4" font-family="var(--font-mono)" fill="var(--ink-3)">${esc(eqPts[0].date)}</text>
          <text x="${W-PR}" y="${H-6}" text-anchor="end" font-size="9.4" font-family="var(--font-mono)" fill="var(--ink-3)">${esc(eqPts[eqPts.length-1].date)}（实线=净值 · 蓝虚线=情绪温度）</text>
        </svg>
      `;
    }

    card.innerHTML = `
      <div class="lm13-head" style="margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="sig-dot" style="background:var(--blue);"></span>
          <span class="lm13-title">个人资金净值曲线 × 模式/周期胜率归因</span>
          ${isDemo ? `<span class="badge b-warn">当前为 12 笔示范样本预览</span>` : `<span class="badge b-dark">基于真实台账 ${sorted.length} 笔</span>`}
        </div>
        <div class="lm13-actions">
          <button class="zbtn ${isDemo?"on":""}" id="btnToggleDemoJ13" type="button">${isDemo ? "切回我的真实台账" : "预览 12 笔示范样本"}</button>
        </div>
      </div>

      <div class="lm13-guard-banner ${guardCls}">
        <span>${esc(guardTxt)}</span>
        <span style="font-family:var(--font-mono);white-space:nowrap;">累计 ${totalRet>=0?"+":""}${totalRet}% · 胜率 ${winRate}% · 盈亏比 ${pf} · 最大回撤 ${maxDD}%</span>
      </div>

      <div class="lm13-attr-grid">
        <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;background:var(--muted-2);">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-size:11.2px;font-weight:700;color:var(--ink-2);">
            <span>账户净值曲线 vs 市场情绪温度</span>
            <span style="font-family:var(--font-mono);color:${totalRet>=0?"var(--red)":"var(--green)"};">净值 ${(100+totalRet).toFixed(1)}</span>
          </div>
          ${svgHtml}
        </div>
        <div style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;background:var(--muted-2);overflow-x:auto;">
          <div style="font-size:11.2px;font-weight:700;color:var(--ink-2);margin-bottom:6px;">交易模式 × 情绪周期 交叉胜率矩阵</div>
          ${modes.length ? `
            <table class="lm13-mat-tbl">
              <thead><tr><th>模式</th>${cycles.map(c => `<th style="${c===todayBucket?"color:var(--red);":""}">${c}${c===todayBucket?"*":""}</th>`).join("")}</tr></thead>
              <tbody>
                ${modes.map(m => `<tr>
                  <td>${esc(m)}</td>
                  ${cycles.map(c => {
                    const cell = mat[`${m}__${c}`];
                    if (!cell) return `<td style="color:var(--ink-3);">--</td>`;
                    const wr = Math.round((cell.win / cell.cnt) * 100);
                    const avg = +(cell.sum / cell.cnt).toFixed(1);
                    const bg = wr >= 60 ? "var(--red-soft)" : wr <= 40 ? "var(--green-soft)" : "var(--muted)";
                    const col = wr >= 60 ? "var(--red)" : wr <= 40 ? "var(--green)" : "var(--ink-2)";
                    return `<td><span class="lm13-cell-win" style="background:${bg};color:${col};" title="${cell.cnt}笔 · 均${avg>=0?"+":""}${avg}%">${wr}%<span style="font-size:9px;opacity:0.75;">(${cell.cnt})</span></span></td>`;
                  }).join("")}
                </tr>`).join("")}
              </tbody>
            </table>
          ` : `<div style="padding:28px 10px;text-align:center;color:var(--ink-3);font-size:11.2px;">暂无归因数据</div>`}
        </div>
      </div>
    `;

    card.querySelector("#btnToggleDemoJ13")?.addEventListener("click", () => {
      LM13.useDemoJournal = !LM13.useDemoJournal;
      renderEquityAttribution();
    });
  }

  // =========================================================================
  // WEAPON #6: 一键导出通达信 (.ebk) / 同花顺自选板块中心
  // =========================================================================
  function getPoolForExport(kind) {
    const lm = getLM();
    const ST = lm?.ST;
    if (!ST) return [];
    const uMap = new Map((ST.unifiedStocks || []).map(s => [s.code, s]));
    if (kind === "watch") {
      let wl = [];
      try { wl = JSON.parse(localStorage.getItem("lm_watchlist_v8") || "[]"); } catch {}
      return wl.map(c => ({ code: c, name: uMap.get(c)?.name || c, tag: "自选盯盘" }));
    }
    if (kind === "relay2b") {
      return (ST.unifiedStocks || []).filter(s => s.isZT && s.lbc >= 2)
        .sort((a, b) => b.lbc - a.lbc || b.fund - a.fund)
        .map(s => ({ code: s.code, name: s.name, tag: `${s.lbc}连板` }));
    }
    if (kind === "weakstrong") {
      const src = LM13.weakStrongPool.length ? LM13.weakStrongPool : (ST.unifiedStocks || []).filter(s => s.isZT && s.lbc >= 2).slice(0, 12);
      return src.map(s => ({ code: s.code, name: s.name, tag: s.verdict || "弱转强" }));
    }
    if (kind === "anom") {
      return (ST.anomList || []).filter(m => (m.tierLv || 4) <= 2)
        .map(m => ({ code: m.s.code, name: m.s.name, tag: m.tierLabel }));
    }
    if (kind === "allzt") {
      return (ST.unifiedStocks || []).filter(s => s.isZT).slice(0, 120)
        .map(s => ({ code: s.code, name: s.name, tag: `${s.lbc}B` }));
    }
    return [];
  }

  function toTdxEbkContent(codes) {
    // Official Tongdaxin .ebk format: 1+6digits for SH (6xxxxx), 0+6digits for SZ (0/3xxxxx), CRLF line endings
    return codes.map(raw => {
      const c = String(raw || "").replace(/\D/g, "").slice(-6);
      if (c.length !== 6) return "";
      const prefix = c.startsWith("6") ? "1" : "0";
      return `${prefix}${c}`;
    }).filter(Boolean).join("\r\n") + "\r\n";
  }

  function ensureExportModal() {
    let ov = document.getElementById("lm13ExportOverlay");
    if (ov) return ov;
    ov = document.createElement("div");
    ov.id = "lm13ExportOverlay";
    ov.className = "lm13-overlay";
    ov.innerHTML = `
      <div class="lm13-dialog">
        <div class="lm13-dialog-h">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="sig-dot" style="background:var(--blue);"></span>
            <span style="font-size:14.5px;font-weight:800;color:var(--ink-1);">实盘软件自选导出中心（通达信 .ebk / 同花顺代码表）</span>
          </div>
          <button class="zbtn" id="lm13ExpClose" type="button">关闭</button>
        </div>
        <div class="lm13-dialog-b">
          <div class="lm13-pool-tabs" id="lm13ExpTabs">
            <button class="zbtn on" data-exp-pool="relay2b" type="button">明日 2B+ 接力池</button>
            <button class="zbtn" data-exp-pool="watch" type="button">我的自选盯盘</button>
            <button class="zbtn" data-exp-pool="weakstrong" type="button">弱转强备选池</button>
            <button class="zbtn" data-exp-pool="anom" type="button">异动高危避雷池</button>
            <button class="zbtn" data-exp-pool="allzt" type="button">今日涨停全池</button>
          </div>
          <div id="lm13ExpSummary" style="font-size:11.4px;color:var(--ink-2);font-weight:600;">--</div>
          <textarea class="lm13-code-area" id="lm13ExpArea" spellcheck="false" placeholder="每行一只 6 位 A 股代码（可直接增删微调后再导出）"></textarea>
          <div class="lm13-export-foot">
            <span style="font-size:10.6px;color:var(--ink-3);">通达信导入路径：系统设置 → 板块设置 → 导入板块 (.ebk)；同花顺：自选股 → 批量导入代码</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="zbtn" id="lm13BtnCopyThs" type="button">一键复制同花顺 6 位代码</button>
              <button class="zbtn on" id="lm13BtnDownEbk" type="button">下载通达信 .ebk 板块文件</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov) ov.classList.remove("open"); });
    ov.querySelector("#lm13ExpClose").addEventListener("click", () => ov.classList.remove("open"));
    ov.querySelector("#lm13ExpTabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-exp-pool]");
      if (!b) return;
      ov.querySelectorAll("[data-exp-pool]").forEach(x => x.classList.toggle("on", x === b));
      fillExportPool(b.dataset.expPool);
    });
    ov.querySelector("#lm13BtnCopyThs").addEventListener("click", async (e) => {
      const codes = (ov.querySelector("#lm13ExpArea").value || "").match(/\d{6}/g) || [];
      if (!codes.length) return;
      try {
        await navigator.clipboard.writeText(codes.join("\n"));
        e.target.textContent = `已复制 ${codes.length} 只代码`;
        setTimeout(() => { e.target.textContent = "一键复制同花顺 6 位代码"; }, 1800);
      } catch {}
    });
    ov.querySelector("#lm13BtnDownEbk").addEventListener("click", () => {
      const codes = (ov.querySelector("#lm13ExpArea").value || "").match(/\d{6}/g) || [];
      if (!codes.length) return;
      const activePool = ov.querySelector("[data-exp-pool].on")?.dataset.expPool || "longmai";
      const ymd = getLM()?.ST?.selectedYmd || new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const content = toTdxEbkContent(codes);
      const blob = new Blob([content], { type: "text/plain;charset=ascii" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `LM_${activePool}_${ymd}.ebk`;
      a.click();
    });
    return ov;
  }

  function fillExportPool(kind) {
    const ov = ensureExportModal();
    const items = getPoolForExport(kind);
    const area = ov.querySelector("#lm13ExpArea");
    const sum = ov.querySelector("#lm13ExpSummary");
    area.value = items.map(x => `${x.code}  ${x.name}  [${x.tag}]`).join("\n");
    sum.textContent = items.length
      ? `已载入 ${items.length} 只标的（可直接在下方增删代码，导出时自动提取纯 6 位股票代码）`
      : `当前分类暂无标的，请切换其他池子或先点个股 ☆ 加入自选盯盘。`;
  }

  function openExportModal(defaultPool = "relay2b") {
    const ov = ensureExportModal();
    ov.querySelectorAll("[data-exp-pool]").forEach(x => x.classList.toggle("on", x.dataset.expPool === defaultPool));
    fillExportPool(defaultPool);
    ov.classList.add("open");
  }

  // =========================================================================
  // v13.1 WEAPON #7: 板块共振 vs 孤龙独涨分析（Tab 03 顶部条 + 个股抽屉联动）
  // =========================================================================
  function computeSectorSynergy(stock) {
    const lm = getLM();
    const ST = lm?.ST;
    if (!ST || !stock) return null;
    const sec = (stock.sector || "").trim();
    if (!sec) return { grade: "孤龙独涨", cls: "st-dump", ztCnt: 1, b2Cnt: 0, peers: [] };
    const peers = (ST.unifiedStocks || []).filter(s => s.isZT && s.sector === sec);
    const ztCnt = peers.length;
    const b2Cnt = peers.filter(s => s.lbc >= 2).length;
    if (ztCnt >= 5 || (ztCnt >= 3 && b2Cnt >= 2)) {
      return { grade: "强主线共振", cls: "st-pattern", ztCnt, b2Cnt, peers };
    }
    if (ztCnt >= 2) {
      return { grade: "温和助攻", cls: "st-quant", ztCnt, b2Cnt, peers };
    }
    return { grade: "孤龙独涨·防掉队", cls: "st-dump", ztCnt, b2Cnt, peers };
  }

  function renderSectorSynergyBar() {
    const lm = getLM();
    const ladderHost = document.getElementById("p03SubLadder");
    if (!lm?.ST?.unifiedStocks?.length || !ladderHost) return;
    let bar = document.getElementById("lm13SynergyBar");
    if (lm.ST.ladderView === "excel" || lm.ST.ladderView === "pyramid") {
      if (bar) bar.style.display = "none";
      return;
    }
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "lm13SynergyBar";
      bar.className = "lm13-synergy-bar";
      ladderHost.prepend(bar);
    }
    const leaders = lm.ST.unifiedStocks.filter(s => s.isZT && s.lbc >= 2)
      .sort((a, b) => b.lbc - a.lbc || b.fund - a.fund).slice(0, 8);
    if (!leaders.length) { bar.style.display = "none"; return; }
    bar.style.display = "flex";
    const items = leaders.map(s => ({ s, syn: computeSectorSynergy(s) }));
    const strongCnt = items.filter(x => x.syn.grade === "强主线共振").length;
    const loneCnt = items.filter(x => x.syn.grade.includes("孤龙")).length;
    bar.innerHTML = `
      <div style="display:inline-flex;align-items:center;gap:6px;white-space:nowrap;">
        <span class="sig-dot" style="background:var(--red);"></span>
        <b style="color:var(--ink-1);">板块共振 vs 孤龙排雷</b>
        <span style="color:var(--ink-3);">主线助攻 ${strongCnt} 只 · 孤龙独涨 ${loneCnt} 只</span>
      </div>
      <div class="lm13-syn-chips">
        ${items.slice(0, 6).map(({ s, syn }) => `
          <span class="lm13-syn-chip" data-open-code="${esc(s.code)}" title="${esc(s.sector)} 板块共 ${syn.ztCnt} 家涨停（${syn.b2Cnt} 只 2B+）">
            <b>${esc(s.name)}</b>
            <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);">${s.lbc}B·${esc(s.sector)}</span>
            <span class="lm13-style-tag ${syn.cls}">${syn.grade} (${syn.ztCnt}家)</span>
          </span>
        `).join("")}
      </div>
    `;
    bar.querySelectorAll("[data-open-code]").forEach(el => {
      el.addEventListener("click", () => lm.openStockDrawerByCode(el.dataset.openCode));
    });
  }

  function injectDrawerSynergy() {
    const lm = getLM();
    const dr = document.getElementById("stockDrawer");
    const cur = lm?.ST?.currentStockObj;
    if (!dr || !cur || !dr.classList.contains("open")) return;
    const syn = computeSectorSynergy(cur);
    let strip = document.getElementById("lm13DrawerSyn");
    const target = dr.querySelector(".dr-body") || dr.querySelector(".drawer-body") || dr;
    if (!strip) {
      strip = document.createElement("div");
      strip.id = "lm13DrawerSyn";
      strip.className = "lm13-synergy-bar";
      strip.style.marginBottom = "8px";
      target.prepend(strip);
    }
    const rObj = window.V9?.reasonMap?.get(cur.code);
    const theme = (rObj?.plate || "").trim() || cur.sector || "--";
    const anom = (lm?.ST?.anomList || []).find(a => a.s?.code === cur.code);
    const regTxt = anom
      ? (() => {
          const cs = [anom.w10?.trigPrice, anom.w30?.trigPrice].filter(v => Number.isFinite(v) && v > 0);
          const cp = cs.length ? Math.min(...cs) : 0;
          const mr = cp > 0 && anom.lastC > 0 ? +(((cp - anom.lastC) / anom.lastC) * 100).toFixed(1) : null;
          if (anom.tierLv === 1) return "⚠ 已触严重异动";
          if (anom.tierLv === 2) return `🔥 明日涨幅禁超${mr != null ? (mr >= 0 ? "+" : "") + mr + "%" : ""} (≤${cp.toFixed(2)})`;
          if (anom.tierLv === 3) return `警戒 · 剩${Math.min(anom.w10.remBoards, anom.w30.remBoards)}板${mr != null ? ` (触+${mr}%)` : ""}`;
          return `✓ 安全 (10D +${anom.w10.dev}%)`;
        })()
      : (cur.hasHardRed ? "⚠ 关注异动红线" : "✓ 暂无红线压制");
    const regCol = anom ? (anom.tierLv <= 2 ? "#C8232C" : anom.tierLv === 3 ? "#C97A16" : "#0E9F6E") : "var(--ink-2)";
    const yzRow = LM13.yzCache?.rows?.find?.(r => r.code === cur.code);
    const yzTxt = yzRow
      ? (yzRow.tags?.length ? `${yzRow.tags.slice(0, 2).map(t => t.tag || t.label).join("·")} (${yzRow.verdict})` : `拉萨 ${yzRow.lasaRatio}%`)
      : "未上近期龙虎榜";
    const yzCol = yzRow ? (yzRow.hasDump || yzRow.lasaRatio >= 35 ? "#C8232C" : "#2563EB") : "var(--ink-3)";
    const dayEntry = lm?.ST?.dayCache?.get(lm?.ST?.selectedYmd);
    const maxB = dayEntry?.maxB || 0;
    const posTxt = cur.isZT
      ? (cur.lbc >= maxB && maxB >= 2 ? `🏆 ${cur.lbc}板空间龙 (${cur.spanTxt})` : `${cur.spanTxt} · 封${cur.fund || 0}亿`)
      : (cur.pct <= -8 ? `断板核按钮 (${cur.pct.toFixed(1)}%)` : `${cur.spanTxt || "趋势/断板"} (${cur.pct >= 0 ? "+" : ""}${cur.pct.toFixed(1)}%)`);
    const peerCnt = syn ? syn.ztCnt : 0;
    const synTxt = syn ? `${theme} · ${peerCnt}家涨停 (${syn.grade})` : theme;

    strip.innerHTML = `
      <div class="lm13-dna-grid">
        <div class="lm13-dna-cell">
          <span class="lm13-dna-k">周期身位</span>
          <span class="lm13-dna-v" style="color:${cur.isZT?"#C8232C":"var(--ink-1)"};" title="${esc(posTxt)}">${esc(posTxt)}</span>
        </div>
        <div class="lm13-dna-cell">
          <span class="lm13-dna-k">题材纵深</span>
          <span class="lm13-dna-v" title="${esc(synTxt)}">${esc(synTxt)}</span>
        </div>
        <div class="lm13-dna-cell">
          <span class="lm13-dna-k">2026 监管红线</span>
          <span class="lm13-dna-v" style="color:${regCol};" title="${esc(regTxt)}">${esc(regTxt)}</span>
        </div>
        <div class="lm13-dna-cell">
          <span class="lm13-dna-k">龙虎榜席位</span>
          <span class="lm13-dna-v" style="color:${yzCol};" title="${esc(yzTxt)}">${esc(yzTxt)}</span>
        </div>
      </div>
    `;
  }

  function renderTab01CommandStrip() {
    const lm = getLM();
    const ST = lm?.ST;
    const targetCard = document.getElementById("ztDtBlowCard");
    if (!ST || !targetCard) return;
    const cur = ST.dayCache?.get(ST.selectedYmd);
    if (!cur) return;
    let bar = document.getElementById("v15CmdStrip");
    if (!bar) {
      bar = document.createElement("section");
      bar.id = "v15CmdStrip";
      bar.className = "v15-cmd-strip";
      targetCard.parentNode.insertBefore(bar, targetCard);
    }
    const topName = cur.topName || "--";
    const anomHigh = (ST.anomList || []).filter(x => x.tierLv <= 2);
    const anomNames = anomHigh.slice(0, 3).map(x => x.s?.name).filter(Boolean).join("、");
    const b2Cnt = (ST.unifiedStocks || []).filter(s => s.isZT && s.lbc >= 2).length;
    const emo = cur.emoScore ?? 50;
    const cycHint = emo >= 70 ? "高潮防首分歧 · 去弱留强" : emo <= 30 ? "冰点防守 · 仅盯穿越龙与点1" : "震荡轮动 · 聚焦前排核心";

    bar.innerHTML = `
      <div class="v15-cmd-cell">
        <span class="v15-cmd-l">今日 3 秒定调 · 情绪 ${emo}°</span>
        <span class="v15-cmd-v" style="color:${emo>=70?"#C8232C":emo<=30?"#129A63":"var(--ink-1)"};">${cycHint}</span>
      </div>
      <div class="v15-cmd-cell">
        <span class="v15-cmd-l">最高空间龙 &amp; 2B+ 接力池</span>
        <span class="v15-cmd-v" style="color:#C8232C;">${cur.maxB}连板 · ${esc(topName)} <span style="color:var(--ink-3);font-weight:600;font-size:11px;">(共 ${b2Cnt} 只 2B+)</span></span>
      </div>
      <div class="v15-cmd-cell">
        <span class="v15-cmd-l">2026 异动红线高危</span>
        <span class="v15-cmd-v" style="color:${anomHigh.length?"#C8232C":"#129A63"};">${anomHigh.length ? `${anomHigh.length} 只触线/明日必触 · ${esc(anomNames)}` : "暂无触线或明日必触高危标"}</span>
      </div>
      <div class="v15-cmd-acts">
        <button class="zbtn on" id="v15GoLadder" type="button">周期龙再龙同轴总控 →</button>
        <button class="zbtn" id="v15GoAnom" type="button">异动阶梯塔排雷 →</button>
      </div>
    `;
    bar.querySelector("#v15GoLadder")?.addEventListener("click", () => lm?.switchTab?.("p03"));
    bar.querySelector("#v15GoAnom")?.addEventListener("click", () => lm?.switchTab?.("p04"));
  }

  // =========================================================================
  // v13.1 WEAPON #8: 盘后 5 分钟一键复盘仪式向导 (aligned with v3.0 SOP)
  // =========================================================================
  function getRitualKey() {
    const ymd = getLM()?.ST?.selectedYmd || new Date().toISOString().slice(0, 10).replace(/-/g, "");
    return `lm13_ritual_${ymd}`;
  }
  function loadRitualState() {
    try { return JSON.parse(localStorage.getItem(getRitualKey()) || "{}"); } catch { return {}; }
  }
  function saveRitualState(st) {
    try { localStorage.setItem(getRitualKey(), JSON.stringify(st)); } catch {}
  }

  function openRitualModal() {
    const lm = getLM();
    const ST = lm?.ST;
    let ov = document.getElementById("lm13RitualOverlay");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "lm13RitualOverlay";
      ov.className = "lm13-overlay";
      document.body.appendChild(ov);
      ov.addEventListener("click", (e) => { if (e.target === ov) ov.classList.remove("open"); });
    }
    const ymd = ST?.selectedYmd || ST?.latestYmd || "";
    const sum = lm?.getDaySummary ? lm.getDaySummary(ymd) : null;
    const emo = sum ? Math.round(+sum.emoScore || 50) : 50;
    const stLbl = emo >= 75 ? "高潮·去弱留强" : emo >= 55 ? "主升·积极接力" : emo >= 32 ? "分歧·控仓轮动" : "冰点·防守盯点1";
    const anomHigh = (ST?.anomList || []).filter(m => (m.tierLv || 4) <= 2);
    const b2Cnt = (ST?.unifiedStocks || []).filter(s => s.isZT && s.lbc >= 2).length;
    const chk = loadRitualState();

    const steps = [
      {
        id: "s1",
        title: "第 1 步 · 定周期与明日仓位上限（30秒）",
        desc: `当日情绪温度 ${emo}°（${stLbl}）· 涨停 ${sum?.ztTotal ?? "--"} 家 / 跌停 ${sum?.dtTotal ?? "--"} 家 / 炸板 ${sum?.blowRate ?? "--"}% / 最高 ${sum?.maxB ?? "--"}板（${sum?.topName || "--"}）。`,
        btnTxt: "看大盘三轨",
        action: () => { ov.classList.remove("open"); lm?.switchTab("p01"); }
      },
      {
        id: "s2",
        title: "第 2 步 · 查 2026 监管异动红线与补涨切换（60秒）",
        desc: anomHigh.length
          ? `发现 ${anomHigh.length} 只触线/明日必触高危标（${anomHigh.slice(0, 3).map(m => m.s.name).join("、")}），重点核查 10日4次异动与重点监控锁定期，并一键找低位补涨。`
          : `当前暂未扫描到已触线高标，进入 Tab 04 复核 10日100%/30日200% 警戒区标的。`,
        btnTxt: "去异动雷达",
        action: () => { ov.classList.remove("open"); lm?.switchTab("p04"); }
      },
      {
        id: "s3",
        title: "第 3 步 · 扫游资龙虎榜：防上塘/佛山砸盘与拉萨接盘（60秒）",
        desc: `检查当日 82 路游资主攻方向、3 日锁仓/加仓格局标的，剔除拉萨买入占比 ≥35% 与一日游砸盘席位重仓股。`,
        btnTxt: "看游资雷达",
        action: () => {
          ov.classList.remove("open");
          lm?.switchTab("p03");
          setTimeout(() => document.querySelector('#p03SubNav [data-p03-sub="youzi"]')?.click(), 80);
        }
      },
      {
        id: "s4",
        title: "第 4 步 · 锁定明日 2B+ IF-THEN 预案与弱转强备选（90秒）",
        desc: `当前全市场共 ${b2Cnt} 只 2板+ 接力标的，核对每只「IF 可买条件 → THEN 买点 → ELSE 低于预期放弃」并点 ★ 加入自选。`,
        btnTxt: "看明日预案",
        action: () => { ov.classList.remove("open"); lm?.switchTab("p02"); }
      },
      {
        id: "s5",
        title: "第 5 步 · 一键双导出：生成复盘日报 (.md) + 通达信自选 (.ebk)（30秒）",
        desc: `把复盘日报归档至 Google Drive「木子 / AI保存/」，并把明日自选池 3 秒导入通达信/同花顺，彻底闭环。`,
        btnTxt: "导出 .ebk 自选",
        action: () => { ov.classList.remove("open"); openExportModal("relay2b"); }
      }
    ];

    const doneCnt = steps.filter(s => chk[s.id]).length;
    ov.innerHTML = `
      <div class="lm13-dialog">
        <div class="lm13-dialog-h">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="sig-dot" style="background:var(--red);"></span>
            <span style="font-size:14.5px;font-weight:800;color:var(--ink-1);">盘后 5 分钟复盘仪式（${esc(formatYmdDash(ymd))}）</span>
            <span class="badge ${doneCnt===5?"b-green":"b-blue"}" id="lm13RitualBadge">${doneCnt} / 5 已完成</span>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="zbtn" id="lm13RitualExportMd" type="button">导出复盘日报 (.md)</button>
            <button class="zbtn" id="lm13RitualClose" type="button">关闭</button>
          </div>
        </div>
        <div class="lm13-dialog-b">
          <div class="lm13-ritual-prog"><div class="lm13-ritual-prog-fill" id="lm13RitualFill" style="width:${doneCnt*20}%;"></div></div>
          <div class="lm13-step-list">
            ${steps.map(s => `
              <div class="lm13-step ${chk[s.id]?"done":""}" data-step-row="${s.id}">
                <input class="lm13-step-chk" type="checkbox" data-step-chk="${s.id}" ${chk[s.id]?"checked":""} />
                <div>
                  <div class="lm13-step-t">${esc(s.title)}</div>
                  <div class="lm13-step-d">${esc(s.desc)}</div>
                </div>
                <button class="zbtn" data-step-go="${s.id}" type="button">${esc(s.btnTxt)}</button>
              </div>
            `).join("")}
          </div>
        </div>
      </div>
    `;
    ov.classList.add("open");
    ov.querySelector("#lm13RitualClose").addEventListener("click", () => ov.classList.remove("open"));
    ov.querySelector("#lm13RitualExportMd").addEventListener("click", () => document.getElementById("btnExportReview")?.click());
    steps.forEach(s => {
      ov.querySelector(`[data-step-go="${s.id}"]`)?.addEventListener("click", s.action);
      ov.querySelector(`[data-step-chk="${s.id}"]`)?.addEventListener("change", (e) => {
        const next = loadRitualState();
        next[s.id] = e.target.checked;
        saveRitualState(next);
        e.target.closest(".lm13-step")?.classList.toggle("done", e.target.checked);
        const cnt = steps.filter(x => next[x.id]).length;
        const bd = ov.querySelector("#lm13RitualBadge");
        const fl = ov.querySelector("#lm13RitualFill");
        if (bd) { bd.textContent = `${cnt} / 5 已完成`; bd.className = `badge ${cnt===5?"b-green":"b-blue"}`; }
        if (fl) fl.style.width = `${cnt * 20}%`;
      });
    });
  }

  // =========================================================================
  // v13.1 WEAPON #9: 手机端极速盯盘底部 4 键作战栏 (Strictly Mobile <=768px)
  // =========================================================================
  function injectMobileDock() {
    if (document.getElementById("lm13MobileDock")) return;
    const dock = document.createElement("nav");
    dock.id = "lm13MobileDock";
    dock.className = "lm13-mobile-dock";
    dock.setAttribute("aria-label", "手机端极速盯盘导航");
    dock.innerHTML = `
      <button class="lm13-md-btn active" data-md-act="p01" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 17l6-6 4 4 8-8"/></svg>
        <span>大盘三轨</span>
      </button>
      <button class="lm13-md-btn" data-md-act="auction" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        <span>竞价弱转强</span>
      </button>
      <button class="lm13-md-btn" data-md-act="p04" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        <span>异动红线</span>
      </button>
      <button class="lm13-md-btn" data-md-act="ritual" type="button">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        <span>5分复盘</span>
      </button>
    `;
    document.body.appendChild(dock);
    dock.addEventListener("click", (e) => {
      const b = e.target.closest("[data-md-act]");
      if (!b) return;
      const lm = getLM();
      const act = b.dataset.mdAct;
      dock.querySelectorAll(".lm13-md-btn").forEach(x => x.classList.toggle("active", x === b));
      if (act === "p01") lm?.switchTab("p01");
      else if (act === "p04") lm?.switchTab("p04");
      else if (act === "auction") {
        lm?.switchTab("p02");
        setTimeout(() => document.querySelector('#p02SubNav [data-p02-sub="auction"]')?.click(), 80);
      } else if (act === "ritual") openRitualModal();
    });
  }

  // =========================================================================
  // v17.0 TAB 01 OVERSEAS US/ADR PRE-MARKET MAPPING STRIP (CORS * via Tencent)
  // =========================================================================
  LM13.overseasQuotes = null;
  async function renderTab01OverseasStrip(force = false) {
    const cmd = document.getElementById("v15CmdStrip");
    if (!cmd) return;
    let bar = document.getElementById("v17OverseasBar");
    if (!bar) {
      bar = document.createElement("section");
      bar.id = "v17OverseasBar";
      bar.className = "v17-overseas-strip";
      cmd.insertAdjacentElement("afterend", bar);
    }
    const items = [
      { sym: "usIXIC", lbl: "纳斯达克", map: "科技情绪" },
      { sym: "usQQQ",  lbl: "QQQ",     map: "纳指100" },
      { sym: "usNVDA", lbl: "英伟达",   map: "AI算力" },
      { sym: "usMU",   lbl: "美光",     map: "存储芯片" },
      { sym: "usAVGO", lbl: "博通",     map: "CPO光互联" },
      { sym: "usKWEB", lbl: "中概KWEB", map: "港A映射" }
    ];
    if (!LM13.overseasQuotes || force) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 4500);
        const r = await fetch(`https://qt.gtimg.cn/q=${items.map(x => x.sym).join(",")}`, { signal: ctrl.signal });
        clearTimeout(t);
        if (r.ok) {
          const txt = await r.text();
          const map = new Map();
          txt.split(";").forEach(line => {
            const m = line.match(/v_(us[A-Z]+)="([^"]+)"/);
            if (!m) return;
            const p = m[2].split("~");
            const px = +p[3] || 0, pct = +p[32];
            if (px > 0 && Number.isFinite(pct)) map.set(m[1], { px, pct });
          });
          if (map.size) LM13.overseasQuotes = map;
        }
      } catch {}
    }
    const qm = LM13.overseasQuotes;
    bar.innerHTML = `
      <span style="font-size:11px;font-weight:800;color:var(--ink-2);white-space:nowrap;">🌎 外围隔夜映射</span>
      <div class="v17-os-list">
        ${items.map(it => {
          const q = qm?.get(it.sym);
          const pct = q ? q.pct : null;
          const cls = pct == null ? "" : (pct >= 0 ? "os-up" : "os-dn");
          const col = pct == null ? "var(--ink-3)" : (pct >= 0 ? "#C8232C" : "#059669");
          return `<span class="v17-os-pill ${cls}">
            <span>${it.lbl}</span>
            <b style="font-family:var(--font-mono);color:${col};">${pct == null ? "--" : `${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%`}</b>
            <span class="v17-os-map">${it.map}</span>
          </span>`;
        }).join("")}
      </div>
      <button class="zbtn" id="btnV17GoOverseas" type="button" style="white-space:nowrap;">美股K线详览 →</button>
    `;
    bar.querySelector("#btnV17GoOverseas")?.addEventListener("click", () => {
      const lm = getLM();
      lm?.switchTab?.("p07");
      setTimeout(() => document.querySelector('#panel-p07 [data-market-monitor="overseas"]')?.click(), 60);
    });
  }

  // =========================================================================
  // v17.0 ONE-CLICK STRUCTURED DAILY BRIEFING COPY (盘后一键复盘简报)
  // =========================================================================
  async function copyDailyBriefing() {
    const lm = getLM();
    const ST = lm?.ST;
    if (!ST) return;
    const ymd = ST.selectedYmd || ST.latestYmd || "";
    const cur = ST.dayCache?.get(ymd);
    const b = window.V9?.breadth;
    const sseB = (ST.sseBars || []).find(x => x.ymd === ymd);
    const zts = (ST.unifiedStocks || []).filter(s => s.isZT);
    const b2s = zts.filter(s => s.lbc >= 2).sort((a, c) => c.lbc - a.lbc || c.fund - a.fund);
    const thMap = new Map();
    zts.forEach(s => {
      const t = window.V9?.cleanPlate ? window.V9.cleanPlate(s.code, s.sector) : (s.sector || "其他");
      thMap.set(t, (thMap.get(t) || 0) + 1);
    });
    const topTh = [...thMap.entries()].sort((a, c) => c[1] - a[1]).slice(0, 4).map(([t, c]) => `${t}(${c}涨)`).join("、");
    const highAnom = (ST.anomList || []).filter(m => m.tierLv <= 2).slice(0, 5).map(m => {
      const cs = [m.w10?.trigPrice, m.w30?.trigPrice].filter(v => Number.isFinite(v) && v > 0);
      const cp = cs.length ? Math.min(...cs) : 0;
      const mr = cp > 0 && m.lastC > 0 ? +(((cp - m.lastC) / m.lastC) * 100).toFixed(1) : null;
      return `${m.s.name}(${m.s.spanTxt}${mr != null ? `·明日禁超+${mr}%` : "·已触线"})`;
    }).join("、") || "无";
    let watchStr = "暂未添加";
    try {
      const wl = JSON.parse(localStorage.getItem("longmai_watchlist_v8") || "[]");
      const uMap = new Map((ST.unifiedStocks || []).map(s => [s.code, s]));
      if (wl.length) watchStr = wl.map(c => uMap.get(c) ? `${uMap.get(c).name}(${uMap.get(c).spanTxt})` : c).join("、");
    } catch {}
    const txt = [
      `【龙脉 LongMai 复盘简报 · ${formatYmdDash(ymd)}】`,
      `1. 大盘与情绪：上证 ${sseB ? `${sseB.c.toFixed(2)} (${sseB.pct>=0?"+":""}${sseB.pct.toFixed(2)}%)` : "--"} | 情绪温度 ${cur?.emoScore ?? "--"}° | 涨停 ${cur?.zt?.total ?? "--"} / 跌停 ${cur?.dt?.total ?? "--"} / 炸板率 ${cur?.blowRate ?? "--"}%${b ? ` | 全市场 ${b.up}涨/${b.down}跌 · 昨连板 ${b.bk816Pct>=0?"+":""}${b.bk816Pct}%` : ""}`,
      `2. 空间与连板：最高 ${cur?.maxB ?? "--"}板 (${cur?.topName || "--"}) | 共 ${b2s.length} 只 2B+：${b2s.slice(0, 6).map(s => `${s.name}(${s.lbc}B)`).join("、")}`,
      `3. 最强题材：${topTh || "--"}`,
      `4. 2026异动排雷：${highAnom}`,
      `5. 自选观察池：${watchStr}`,
      `（来源：龙脉 LongMai v17.0 · 仅供复盘研究，不构成投资建议）`
    ].join("\n");
    try {
      await navigator.clipboard.writeText(txt);
      window.V9?.showToast?.("已复制今日结构化复盘简报，可直接粘贴到微信/飞书/备忘录！");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = txt; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); window.V9?.showToast?.("已复制今日复盘简报！"); } catch {}
      ta.remove();
    }
  }

  // =========================================================================
  // v17.0 WEAPON #10: 晋级与断板全景天梯（看盘吧Pro + 题材联动高亮 + 亏钱效应 + 历史日涨跌幅）
  // =========================================================================
  LM13.kpMode = "both";
  LM13.kpShow1B = false;
  LM13.kpQuery = "";
  LM13.kpActiveTheme = "";
  LM13.kpExpandedFloors = new Set();
  LM13.kpHistPctCache = new Map(); // `${ymd}_${code}` -> pct

  function buildMiniSparkSvg(isWin, isYizi, pct, openPct, highPct, lowPct) {
    if (isWin) {
      const col = "#C8232C";
      if (isYizi) {
        return `<svg viewBox="0 0 88 14" width="88" height="14" aria-hidden="true"><line x1="2" y1="3" x2="86" y2="3" stroke="${col}" stroke-width="2" stroke-linecap="round"/><circle cx="84" cy="3" r="2" fill="${col}"/></svg>`;
      }
      return `<svg viewBox="0 0 88 14" width="88" height="14" aria-hidden="true"><polyline points="2,11 22,9 44,6 60,3 86,3" fill="none" stroke="${col}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    const p = Number.isFinite(pct) ? pct : 0;
    const op = Number.isFinite(openPct) ? openPct : p * 0.5;
    const hi = Number.isFinite(highPct) ? highPct : Math.max(op, p) + 1.2;
    const lo = Number.isFinite(lowPct) ? lowPct : Math.min(op, p) - 1.2;
    const span = Math.max(4, hi - lo);
    const yOf = (v) => +(12 - ((v - lo) / span) * 10).toFixed(1);
    const col = p > 0.2 ? "#E17B80" : p < -0.2 ? "#52A884" : "#94A3B8";
    return `<svg viewBox="0 0 88 14" width="88" height="14" aria-hidden="true"><polyline points="2,${yOf(op)} 30,${yOf(hi)} 58,${yOf(lo)} 86,${yOf(p)}" fill="none" stroke="${col}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  async function renderKanpanbaLadder(skipFetch = false) {
    const lm = getLM();
    const box = document.getElementById("p03SubKanpan");
    if (!lm || !box) return;
    const ST = lm.ST;
    const ymd = ST.selectedYmd || ST.latestYmd;
    const cur = ST.dayCache?.get(ymd);
    if (!cur) {
      box.innerHTML = `<div class="glass-card" style="padding:22px;text-align:center;color:var(--ink-3);font-size:12px;">正在加载当日涨停梯队数据...</div>`;
      return;
    }

    const sseIdx = (ST.sseBars || []).findIndex(b => b.ymd === ymd);
    const prevYmd = sseIdx > 0 ? ST.sseBars[sseIdx - 1]?.ymd : "";
    let prevEntry = prevYmd ? ST.dayCache?.get(prevYmd) : null;
    if (prevYmd && !prevEntry?.zt?.pool?.length && !skipFetch && lm.ensureDayPools) {
      box.innerHTML = `<div class="glass-card" style="padding:20px;text-align:center;color:var(--ink-3);font-size:12px;">正在同步昨日连板池以计算各层晋级率与断板灰卡...</div>`;
      try { await lm.ensureDayPools(prevYmd); } catch {}
      prevEntry = ST.dayCache?.get(prevYmd);
    }

    const plateOf = (code, fallback) => window.V9?.cleanPlate ? window.V9.cleanPlate(code, fallback) : (fallback || "其他");
    const fmtFbt = (fbt) => {
      const s = String(fbt || "").padStart(6, "0");
      return s.length >= 4 && +fbt > 0 ? `${s.slice(0, 2)}:${s.slice(2, 4)}` : "--:--";
    };

    const dedupPool = (arr) => {
      const m = new Map();
      (arr || []).forEach(x => {
        const c = String(x.c || "");
        if (!c) return;
        const prev = m.get(c);
        if (!prev || (+x.lbc || 1) > (+prev.lbc || 1)) m.set(c, x);
      });
      return Array.from(m.values());
    };
    const todayZt = dedupPool(cur.zt?.pool);
    const todayZbMap = new Map((cur.zb?.pool || []).map(x => [String(x.c), x]));
    const todayDtMap = new Map((cur.dt?.pool || []).map(x => [String(x.c), x]));
    const uMap = new Map((ST.unifiedStocks || []).map(s => [s.code, s]));
    const todayZtCodes = new Set(todayZt.map(x => String(x.c)));

    const prevZt = dedupPool(prevEntry?.zt?.pool);
    const failedAll = prevZt.filter(x => !todayZtCodes.has(String(x.c)));

    // Live quotes on latest day, OR lightweight historical K-line close % on past dates!
    const isLatest = ymd === ST.latestYmd;
    if (!skipFetch && failedAll.length) {
      if (isLatest) {
        const needQ = failedAll.map(x => String(x.c)).filter(c => !todayZbMap.has(c) && !todayDtMap.has(c) && !uMap.has(c) && !LM13.lastBatchQuotes.has(c));
        if (needQ.length) {
          fetchTencentBatchQuotes(needQ).then(() => {
            if (window.V9?.p03Sub === "kanpan") renderKanpanbaLadder(true);
          });
        }
      } else if (lm.apiStockKlineOnly) {
        const needHist = failedAll
          .filter(x => (+x.lbc || 1) >= 2)
          .concat(failedAll.filter(x => (+x.lbc || 1) === 1).slice(0, 8))
          .slice(0, 18)
          .map(x => String(x.c))
          .filter(c => !todayZbMap.has(c) && !todayDtMap.has(c) && !LM13.kpHistPctCache.has(`${ymd}_${c}`));
        if (needHist.length) {
          Promise.allSettled(needHist.map(async c => {
            const secid = `${c.startsWith("6") ? 1 : 0}.${c}`;
            const ks = await lm.apiStockKlineOnly(secid, 45).catch(() => []);
            const hit = (ks || []).find(b => b.ymd === ymd);
            if (hit && Number.isFinite(hit.pct)) LM13.kpHistPctCache.set(`${ymd}_${c}`, hit.pct);
          })).then(() => {
            if (window.V9?.p03Sub === "kanpan" && ST.selectedYmd === ymd) renderKanpanbaLadder(true);
          });
        }
      }
    }

    // Group winners & failures + calculate Loss-Effect Thermometer & Top Theme Counts
    const winByFloor = new Map();
    const failByFloor = new Map();
    const themeCnt = new Map();
    let maxFloor = 2;

    todayZt.forEach(x => {
      const b = Math.max(1, +x.lbc || 1);
      if (b > maxFloor) maxFloor = b;
      if (!winByFloor.has(b)) winByFloor.set(b, []);
      winByFloor.get(b).push(x);
      const th = plateOf(String(x.c), x.hybk);
      themeCnt.set(th, (themeCnt.get(th) || 0) + (b >= 2 ? 2 : 1));
    });

    let premSum = 0, premN = 0, failLbTotal = 0, failLbNuke = 0;
    todayZt.forEach(x => {
      if ((+x.lbc || 1) >= 2) { premSum += (+x.zdp || 10); premN++; }
    });
    failedAll.forEach(x => {
      const c = String(x.c);
      const targetB = Math.max(2, (+x.lbc || 1) + 1);
      if (targetB > maxFloor) maxFloor = targetB;
      if (!failByFloor.has(targetB)) failByFloor.set(targetB, []);
      failByFloor.get(targetB).push(x);
      const zb = todayZbMap.get(c), dt = todayDtMap.get(c), u = uMap.get(c), qt = LM13.lastBatchQuotes.get(c);
      const pct = zb ? +zb.zdp : dt ? +dt.zdp : u ? +u.pct : (isLatest && qt ? qt.pct : LM13.kpHistPctCache.get(`${ymd}_${c}`) ?? null);
      if (pct != null) {
        premSum += pct; premN++;
        if ((+x.lbc || 1) >= 2) {
          failLbTotal++;
          if (pct <= -5) failLbNuke++;
        }
      }
    });

    const avgPrem = premN ? +(premSum / premN).toFixed(1) : null;
    const nukeRate = failLbTotal ? Math.round((failLbNuke / failLbTotal) * 100) : null;
    const topThemes = [...themeCnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t]) => {
      const exactZt = todayZt.filter(x => plateOf(String(x.c), x.hybk) === t).length;
      return [t, exactZt];
    });

    const total2BWin = todayZt.filter(x => (+x.lbc || 1) >= 2).length;
    const totalPrevAll = prevZt.length;
    const overallRate = totalPrevAll > 0 ? Math.round((total2BWin / totalPrevAll) * 100) : 0;
    const total1B = (winByFloor.get(1) || []).length;
    const q = String(LM13.kpQuery || "").trim().toLowerCase();
    const actTh = LM13.kpActiveTheme || "";

    const floorNums = [];
    for (let h = maxFloor; h >= 2; h--) {
      if ((winByFloor.get(h)?.length || 0) > 0 || (failByFloor.get(h)?.length || 0) > 0) floorNums.push(h);
    }
    if (LM13.kpShow1B && total1B > 0) floorNums.push(1);

    const matchQ = (code, name, theme) => {
      if (!q) return true;
      return String(name || "").toLowerCase().includes(q) || String(code || "").includes(q) || String(theme || "").toLowerCase().includes(q);
    };

    const floorsHtml = floorNums.map(h => {
      const classifyMB = (x, floorH) => {
        const c = String(x.c);
        const u = uMap.get(c);
        if (u && typeof u.boardBadge === "string") {
          return { isFanbao: !!u.isFanbao, isMultiBoard: !!u.isMultiBoard, isFb1B: !!u.isFanbaoOrMulti1B, badge: u.boardBadge, days: u.days || floorH, ct: u.ct || floorH };
        }
        const lmCls = lm?.classifyMultiBoard?.(c, floorH, x.zttj?.days, x.zttj?.ct, ymd);
        if (lmCls) {
          return { isFanbao: lmCls.isFanbao, isMultiBoard: lmCls.isMultiBoard, isFb1B: lmCls.isFanbaoOrMulti1B, badge: lmCls.boardBadge, days: lmCls.days, ct: lmCls.ct };
        }
        const days = Math.max(floorH, +(x.zttj?.days) || floorH);
        const ct = Math.max(floorH, +(x.zttj?.ct) || floorH);
        const isMultiBoard = ct >= 2 && days > floorH;
        const isFanbao = floorH === 1 && isMultiBoard && ((days === 3 && ct === 2) || (days === 4 && ct === 3) || (days === 5 && ct === 4));
        const badge = floorH >= 2 ? (isMultiBoard ? `${floorH}B·${days}天${ct}板` : `${floorH}B`) : (isFanbao ? `反·${days}天${ct}板` : isMultiBoard ? `${days}天${ct}板` : "首板");
        return { isFanbao, isMultiBoard, isFb1B: floorH === 1 && isMultiBoard, badge, days, ct };
      };
      const rawWins = (winByFloor.get(h) || []).slice().sort((a, b) => {
        if (h === 1) {
          const ma = classifyMB(a, 1), mb = classifyMB(b, 1);
          const pa = ma.isFanbao ? 2 : ma.isFb1B ? 1 : 0;
          const pb = mb.isFanbao ? 2 : mb.isFb1B ? 1 : 0;
          if (pb !== pa) return pb - pa;
          if (mb.ct !== ma.ct) return mb.ct - ma.ct;
        }
        return (+a.fbt || 999999) - (+b.fbt || 999999) || (+b.fund || 0) - (+a.fund || 0);
      });
      const rawFails = h >= 2 ? (failByFloor.get(h) || []).slice() : [];

      const failItems = rawFails.map(x => {
        const c = String(x.c);
        const zb = todayZbMap.get(c);
        const dt = todayDtMap.get(c);
        const u = uMap.get(c);
        const qt = LM13.lastBatchQuotes.get(c);
        const histP = LM13.kpHistPctCache.get(`${ymd}_${c}`);
        const pct = zb ? +zb.zdp : dt ? +dt.zdp : u ? +u.pct : (isLatest && qt ? qt.pct : (histP ?? null));
        const openPct = isLatest && qt ? qt.openPct : null;
        const highPct = isLatest && qt && qt.prev > 0 ? +(((qt.high - qt.prev) / qt.prev) * 100).toFixed(2) : null;
        const lowPct = isLatest && qt && qt.prev > 0 ? +(((qt.low - qt.prev) / qt.prev) * 100).toFixed(2) : null;
        const theme = plateOf(c, x.hybk);
        return { x, c, name: x.n || c, pct, openPct, highPct, lowPct, isZb: !!zb, isDt: !!dt, theme };
      }).sort((a, b) => (b.isZb ? 1 : 0) - (a.isZb ? 1 : 0) || (b.pct ?? -99) - (a.pct ?? -99));

      const wins = rawWins.filter(x => matchQ(x.c, x.n, plateOf(String(x.c), x.hybk)));
      const fails = LM13.kpMode === "win" ? [] : failItems.filter(it => matchQ(it.c, it.name, it.theme));
      if (q && !wins.length && !fails.length) return "";

      const prevDenom = rawWins.length + rawFails.length;
      const promoPct = h >= 2 && prevDenom > 0 ? Math.round((rawWins.length / prevDenom) * 100) : null;
      const pCls = rawWins.length === 0 ? "kp-p-zero"
        : h === 1 ? "kp-p-1"
        : h >= 5 ? "kp-p-top"
        : h === 4 ? "kp-p-4"
        : h === 3 ? "kp-p-3" : "kp-p-2";

      const isExp = LM13.kpExpandedFloors.has(h) || !!q || !!actTh;
      const failLim = isExp ? fails.length : (h === 2 ? 12 : 18);
      const visFails = fails.slice(0, failLim);
      const hiddenFails = Math.max(0, fails.length - visFails.length);

      const winCards = wins.map(x => {
        const c = String(x.c);
        const fbt = +x.fbt || 0;
        const zbc = +x.zbc || 0;
        const is20 = c.startsWith("300") || c.startsWith("301") || c.startsWith("688");
        const isYizi = fbt > 0 && fbt <= 92600 && zbc === 0;
        const isT = fbt > 0 && fbt <= 92600 && zbc > 0;
        const mb = classifyMB(x, h);
        const tagTxt = mb.isFb1B
          ? mb.badge
          : h === 1
            ? (is20 ? "20cm首板" : isYizi ? "一字首板" : "首板")
            : mb.isMultiBoard
              ? `${mb.days}天${mb.ct}板`
              : isYizi ? "一字板" : isT ? "T字板" : is20 ? "20cm板" : "换手板";
        const tagCls = mb.isFb1B ? "kp-tag-fb" : h === 1 ? "kp-tag-1b" : isYizi ? "kp-tag-yizi" : "kp-tag-turn";
        const cardCls = mb.isFb1B ? "kp-win-fb" : (h === 1 ? "kp-win-1b" : "kp-win");
        const theme = plateOf(c, x.hybk);
        const fundYi = ((+x.fund || 0) / 1e8).toFixed(2);
        const hitCls = actTh && theme === actTh ? "kp-hit" : "";
        return `
          <div class="kp-card ${cardCls} ${hitCls}" data-kp-code="${c}" data-kp-name="${esc(x.n || c)}" title="${esc(x.n)} ${c} · ${mb.badge} · 首封 ${fmtFbt(fbt)} · 封单 ${fundYi}亿 · ${esc(theme)}">
            <div class="kp-top-row">
              <span class="kp-tag ${tagCls}">${tagTxt}</span>
              <span class="kp-time">${fmtFbt(fbt)}</span>
            </div>
            <div class="kp-name">${esc(x.n || c)}</div>
            <div class="kp-spark">${buildMiniSparkSvg(true, isYizi, +x.zdp || 10)}</div>
            <div class="kp-theme">${esc(theme)}</div>
          </div>`;
      }).join("");

      const failCards = visFails.map(it => {
        const pctStr = it.pct != null ? `${it.pct >= 0 ? "+" : ""}${it.pct.toFixed(2)}%` : "断板";
        const pctCol = it.pct == null ? "#94A3B8" : it.pct >= 0 ? "#D9777B" : "#499F7C";
        const hitCls = actTh && it.theme === actTh ? "kp-hit" : "";
        return `
          <div class="kp-card kp-fail ${hitCls}" data-kp-code="${it.c}" data-kp-name="${esc(it.name)}" title="${esc(it.name)} ${it.c} · 昨日${h-1}板今日未晋级 (${pctStr}) · ${esc(it.theme)}">
            <div class="kp-top-row">
              <span class="kp-pct" style="color:${pctCol};">${pctStr}</span>
              ${it.isZb ? `<span class="kp-tag kp-tag-zb">炸板</span>` : it.isDt ? `<span class="kp-tag kp-tag-dt">跌停</span>` : ""}
            </div>
            <div class="kp-name">${esc(it.name)}</div>
            <div class="kp-spark">${buildMiniSparkSvg(false, false, it.pct, it.openPct, it.highPct, it.lowPct)}</div>
            <div class="kp-theme">${esc(it.theme)}</div>
          </div>`;
      }).join("");

      return `
        <div class="kp-floor">
          <div class="kp-pillar ${pCls}">
            <span class="kp-p-num">${h === 1 ? "首板" : `${h}板`}</span>
            <span class="kp-p-cnt">${rawWins.length}只</span>
            ${promoPct !== null ? `<span class="kp-p-rate">${rawWins.length}/${prevDenom} (${promoPct}%)</span>` : `<span class="kp-p-rate">1进2池</span>`}
          </div>
          <div class="kp-body">
            <div class="kp-grid">${winCards}${failCards}</div>
            ${hiddenFails > 0 ? `<button class="kp-more-btn" data-kp-expand="${h}" type="button">还有 ${hiddenFails} 只未晋级灰卡（共 ${fails.length} 只断板）▾</button>` : (isExp && fails.length > (h === 2 ? 12 : 18) && !q && !actTh ? `<button class="kp-more-btn" data-kp-expand="${h}" type="button">收起未晋级灰卡 ▲</button>` : "")}
          </div>
        </div>`;
    }).filter(Boolean).join("");

    box.innerHTML = `
      <div class="kp-toolbar">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:13.5px;font-weight:900;color:var(--ink-1);">晋级与断板全景天梯（看盘吧Pro模式）</span>
          <span class="badge b-red">2板+晋级 ${total2BWin}/${totalPrevAll || "--"} (${overallRate}%)</span>
          <div class="kp-loss-metrics">
            ${avgPrem != null ? `<span class="badge ${avgPrem>=0?"b-red":"b-green"}">昨涨停均溢价 ${avgPrem>=0?"+":""}${avgPrem}%</span>` : ""}
            ${nukeRate != null ? `<span class="badge ${nukeRate>=35?"b-green":"b-dark"}">断板大面率(≤-5%) ${nukeRate}%</span>` : ""}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <button class="zbtn ${LM13.kpMode==="both"?"on":""}" data-kp-mode="both" type="button">上板+断板对比</button>
          <button class="zbtn ${LM13.kpMode==="win"?"on":""}" data-kp-mode="win" type="button">仅看已上板</button>
          <button class="zbtn ${LM13.kpShow1B?"on":""}" id="btnKpToggle1B" type="button">${LM13.kpShow1B ? "✓ 已含首板全池" : `+ 展开今日首板 (${total1B}只)`}</button>
          <input class="tl-search" id="kpSearchInput" type="text" value="${esc(LM13.kpQuery)}" placeholder="搜索股名 / 代码 / 题材" />
        </div>
      </div>
      ${topThemes.length ? `
      <div class="kp-theme-bar">
        <div class="kp-theme-pills">
          <span style="font-size:10.8px;font-weight:800;color:var(--ink-3);">🔥 题材一键串连高亮：</span>
          <button class="kp-th-pill ${!actTh?"active":""}" data-kp-th="" type="button">全部梯队</button>
          ${topThemes.map(([t, c]) => `<button class="kp-th-pill ${actTh===t?"active":""}" data-kp-th="${esc(t)}" type="button">${esc(t)} (${c})</button>`).join("")}
        </div>
        <span style="font-size:10.4px;color:var(--ink-3);">红框=成功上板重点 · 灰卡=断板未晋级</span>
      </div>` : ""}
      <div class="kp-floors ${actTh ? "kp-spotting" : ""}">
        ${floorsHtml || `<div style="padding:26px;text-align:center;color:var(--ink-3);font-size:12px;">无匹配标的，请清空搜索关键词。</div>`}
      </div>
    `;

    box.querySelectorAll("[data-kp-mode]").forEach(b => {
      b.addEventListener("click", () => { LM13.kpMode = b.dataset.kpMode; renderKanpanbaLadder(true); });
    });
    box.querySelectorAll("[data-kp-th]").forEach(b => {
      b.addEventListener("click", () => {
        const th = b.dataset.kpTh;
        LM13.kpActiveTheme = LM13.kpActiveTheme === th ? "" : th;
        renderKanpanbaLadder(true);
      });
    });
    box.querySelector("#btnKpToggle1B")?.addEventListener("click", () => {
      LM13.kpShow1B = !LM13.kpShow1B;
      renderKanpanbaLadder(true);
    });
    const kInp = box.querySelector("#kpSearchInput");
    if (kInp) {
      kInp.addEventListener("input", () => {
        const pos = kInp.selectionStart;
        LM13.kpQuery = kInp.value;
        renderKanpanbaLadder(true);
        const ni = box.querySelector("#kpSearchInput");
        if (ni) { ni.focus(); try { ni.setSelectionRange(pos, pos); } catch {} }
      });
    }
    box.querySelectorAll("[data-kp-expand]").forEach(b => {
      b.addEventListener("click", () => {
        const h = +b.dataset.kpExpand;
        if (LM13.kpExpandedFloors.has(h)) LM13.kpExpandedFloors.delete(h);
        else LM13.kpExpandedFloors.add(h);
        renderKanpanbaLadder(true);
      });
    });
    box.querySelectorAll("[data-kp-code]").forEach(el => {
      el.addEventListener("click", () => {
        const code = el.dataset.kpCode;
        const name = el.dataset.kpName || code;
        if ((ST.unifiedStocks || []).some(s => s.code === code) || ST.anomExtraMap?.has(code)) {
          lm.openStockDrawerByCode(code);
        } else {
          const secid = `${code.startsWith("6") ? 1 : 0}.${code}`;
          lm.inspectCustomSearchStock?.({ Code: code, Name: name, QuoteID: secid });
        }
      });
    });
  }

  // =========================================================================
  // BOOTSTRAP & EVENT WIRING (Non-destructive integration with index.html)
  // =========================================================================
  function wireV13() {
    // 1. Wire Topbar Sentinel Bell (#btnSentinel) with unread counter badge
    const bell = document.getElementById("btnSentinel");
    if (bell && !bell._lm13Wired) {
      bell._lm13Wired = true;
      const badge = document.createElement("span");
      badge.id = "lm13BellBadge";
      badge.className = "lm13-bell-badge";
      bell.appendChild(badge);
      bell.addEventListener("click", (e) => {
        e.stopImmediatePropagation();
        ensureSentinelModal().classList.add("open");
        runSentinelScan(true);
      }, true);
    }

    // 2. Wire Export .ebk, Copy Daily Briefing & 5-Min Ritual buttons
    document.getElementById("btnExportEbk")?.addEventListener("click", () => openExportModal("relay2b"));
    document.getElementById("btnWatchExportEbk")?.addEventListener("click", () => openExportModal("watch"));
    document.getElementById("btnCopyBriefing")?.addEventListener("click", () => copyDailyBriefing());
    document.getElementById("btnReviewRitual")?.addEventListener("click", () => openRitualModal());

    // 3. Wire Tab 03 sub-tabs (KanpanbaPro + Youzi LHB Radar + Sector Synergy Strip)
    document.getElementById("p03SubNav")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-p03-sub]");
      if (!b) return;
      const sub = b.dataset.p03Sub;
      if (sub === "ladder") requestAnimationFrame(() => renderSectorSynergyBar());
    });

    // 4. Wire Tab 02 Auction sub-tab click to render Weapon #1
    document.getElementById("p02SubNav")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-p02-sub]");
      if (b?.dataset.p02Sub === "auction") {
        requestAnimationFrame(() => renderAuctionV13(true));
      }
    });

    // 5. Observe Tab 04 #anomGrid (direct childList only + rAF debounce + re-entrancy guard!)
    const anomGrid = document.getElementById("anomGrid");
    if (anomGrid) {
      let _cuRaf = 0, _cuRunning = false;
      const schedCu = () => {
        if (_cuRunning || _cuRaf) return;
        _cuRaf = requestAnimationFrame(() => {
          _cuRaf = 0;
          _cuRunning = true;
          try { injectCatchupButtonsIntoAnomGrid(); } finally { _cuRunning = false; }
        });
      };
      const mo = new MutationObserver(schedCu);
      mo.observe(anomGrid, { childList: true });
      schedCu();
    }

    // 6. Observe #stockDrawer to inject live 4-Signal Dragon DNA strip when any stock opens
    const dr = document.getElementById("stockDrawer");
    if (dr) {
      const drMo = new MutationObserver(() => { if (dr.classList.contains("open")) injectDrawerSynergy(); });
      drMo.observe(dr, { attributes: true, attributeFilter: ["class"] });
    }

    // 7. Inject Mobile Quick-Action Bottom Dock (strictly <=768px)
    injectMobileDock();

    // Initial background render once main app hydrates (only active tab's strips!)
    setTimeout(() => {
      const activeTab = getLM()?.ST?.activeTab || "p01";
      if (activeTab === "p01") {
        renderTab01CommandStrip();
        renderTab01OverseasStrip(false);
      } else if (activeTab === "p03") {
        renderSectorSynergyBar();
      }
      if (activeTab === "p04") injectCatchupButtonsIntoAnomGrid();
      if (!document.hidden) runSentinelScan(false);
    }, 3000);

    // Periodic intraday sentinel scan every 60s (paused while tab is hidden!)
    if (!LM13.sentinelTimer) {
      LM13.sentinelTimer = setInterval(() => {
        if (!document.hidden) runSentinelScan(false);
      }, 60000);
    }
  }

  window.LM13 = {
    state: LM13,
    renderAuctionV13,
    runSentinelScan,
    openCatchupForCode,
    renderYouziRadar,
    renderKanpanbaLadder,
    renderTab01OverseasStrip,
    copyDailyBriefing,
    renderEquityAttribution,
    renderSectorSynergyBar,
    renderTab01CommandStrip,
    injectDrawerSynergy,
    openRitualModal,
    openExportModal
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", wireV13);
  } else {
    wireV13();
  }
})();
