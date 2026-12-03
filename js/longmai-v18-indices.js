/**
 * ============================================================================
 * 龙脉 LongMai v19.0 · 全市场核心指数 × 同花顺热股前十 × 今/昨成交额前十
 * · 4 模式视图切换：紧凑条 / 分开看·日K / 盘中分时 / 合并看·叠图
 * · 真「昨成交前十」今日实时溢价 & 红绿比 & MA5/MA10 触线监测
 * · 全站历史复盘日期同步切片 (longmai:recap-date)
 * · 「指数 vs 热股」风格背离自动警报 + localStorage 偏好记忆
 * · 顶部版本更新日志弹窗 (What's New)
 * ============================================================================
 */
(() => {
  if (window.__LM18_BOOTED) return;
  window.__LM18_BOOTED = true;

  const VERSION = "v20.0";
  const SEEN_KEY = "longmai_seen_version";
  const PREFS_KEY = "longmai_v19_prefs";

  function loadPrefs() {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {}; } catch { return {}; }
  }
  function savePrefs(patch) {
    try {
      const cur = loadPrefs();
      localStorage.setItem(PREFS_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {}
  }
  const savedP = loadPrefs();

  // 12 Core Market Anchors (5 Broad/Growth + 5 Equity Style + 2 Live Sentiment/Turnover Baskets)
  const INDEX_DEFS = [
    { id: "sh000001", sym: "sh000001", secid: "1.000001", name: "上证指数",     tag: "主板锚",     cat: "core",   color: "#E11D48", defaultMerge: true },
    { id: "sz399001", sym: "sz399001", secid: "0.399001", name: "深证成指",     tag: "深市核心",   cat: "core",   color: "#2563EB", defaultMerge: true },
    { id: "sz399006", sym: "sz399006", secid: "0.399006", name: "创业板指",     tag: "20cm成长",   cat: "core",   color: "#D97706", defaultMerge: true },
    { id: "sh000688", sym: "sh000688", secid: "1.000688", name: "科创50",       tag: "硬科技核心", cat: "core",   color: "#7C3AED", defaultMerge: true },
    { id: "sh000680", sym: "sh000680", secid: "1.000680", name: "科创综指",     tag: "科创全貌",   cat: "core",   color: "#0891B2", defaultMerge: true },
    { id: "sz399317", sym: "sz399317", secid: "0.399317", name: "国证A指",      tag: "全A权益",    cat: "equity", color: "#059669", defaultMerge: true },
    { id: "sh000300", sym: "sh000300", secid: "1.000300", name: "沪深300",      tag: "权重权益",   cat: "equity", color: "#475569", defaultMerge: false },
    { id: "sh000852", sym: "sh000852", secid: "1.000852", name: "中证1000",     tag: "中小盘权益", cat: "equity", color: "#EA580C", defaultMerge: false },
    { id: "sz399303", sym: "sz399303", secid: "0.399303", name: "国证2000",     tag: "小微盘权益", cat: "equity", color: "#DB2777", defaultMerge: false },
    { id: "bj899050", sym: "bj899050", secid: "0.899050", name: "北证50",       tag: "北交高弹",   cat: "equity", color: "#0D9488", defaultMerge: false },
    { id: "syn_ths_hot", sym: "syn_ths_hot", secid: "",   name: "同花顺热股前十", tag: "人气温度锚", cat: "basket", color: "#DC2626", defaultMerge: true, isBasket: true },
    { id: "syn_top_amt", sym: "syn_top_amt", secid: "",   name: "成交额前十中军", tag: "容量资金锚", cat: "basket", color: "#4F46E5", defaultMerge: true, isBasket: true }
  ];

  const VALID_MODES = ["compact", "split", "intraday", "merge"];

  const LM18 = {
    version: VERSION,
    defs: INDEX_DEFS,
    mode: VALID_MODES.includes(savedP.mode) ? savedP.mode : "split",
    cat: "all",              // "all" | "core" | "equity" | "basket" | "touch"
    amtMode: savedP.amtMode === "yesterday" ? "yesterday" : "today", // "today" (今成交前十) | "yesterday" (昨成交前十)
    mergeDays: 20,           // 5 | 10 | 20 | 60
    mergeSet: new Set(INDEX_DEFS.filter(d => d.defaultMerge).map(d => d.id)),
    activeHeroId: savedP.activeHeroId || "sh000001",
    openBasketId: "",        // "syn_ths_hot" | "syn_top_amt" | ""
    recapYmd: "",            // synced from longmai:recap-date (empty or latestYmd = live)
    dataMap: new Map(),      // id -> { def, bars, livePx, livePct, ma, members?, redCnt?, greenCnt? }
    amtVariants: { today: null, yesterday: null },
    minuteMap: new Map(),    // id -> { prev, pts: [{t, px}], date }
    minutesLoading: false,
    loading: false,
    loadedOnce: false,
    basketsLoading: false,
    basketsLoaded: false,
    collapsed: false
  };

  function getLM() { return window.LM || null; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function isHistoricalRecap() {
    const lm = getLM();
    const latest = lm?.ST?.latestYmd || "";
    return !!(LM18.recapYmd && latest && LM18.recapYmd < latest);
  }

  // --- Attach MA5 / MA10 / MA20 / MA30 / MA60 ---
  function attachMAsLocal(rows) {
    const out = rows.map(r => ({ ...r }));
    const ns = [5, 10, 20, 30, 60];
    for (let i = 0; i < out.length; i++) {
      for (const n of ns) {
        if (i + 1 >= n) {
          let sum = 0;
          for (let k = i - n + 1; k <= i; k++) sum += out[k].c;
          out[i][`ma${n}`] = +(sum / n).toFixed(2);
        } else {
          out[i][`ma${n}`] = null;
        }
      }
    }
    return out;
  }

  // --- Analyze MA5 & MA10 Touch & Position Precisely ---
  function analyzeMaTouch(bars) {
    if (!bars || !bars.length) {
      return {
        ma5: null, ma10: null, gap5: null, gap10: null,
        touch5: false, touch10: false, anyTouch: false,
        s5: { txt: "5日线 --", cls: "ma-neu" },
        s10: { txt: "10日线 --", cls: "ma-neu" },
        summary: "数据同步中", summaryCls: "ma-neu",
        cum5: null, cum20: null
      };
    }
    const last = bars[bars.length - 1];
    const c = last.c, h = last.h, l = last.l;
    const ma5 = last.ma5, ma10 = last.ma10;
    const gap5 = ma5 ? +(((c - ma5) / ma5) * 100).toFixed(2) : null;
    const gap10 = ma10 ? +(((c - ma10) / ma10) * 100).toFixed(2) : null;

    // Intraday candle crossed MA or closed tightly within ±0.55% of MA
    const touch5 = ma5 != null && ((l <= ma5 * 1.0035 && h >= ma5 * 0.9965) || Math.abs(gap5) <= 0.55);
    const touch10 = ma10 != null && ((l <= ma10 * 1.0035 && h >= ma10 * 0.9965) || Math.abs(gap10) <= 0.65);

    let s5 = { txt: "5日 --", cls: "ma-neu" };
    if (ma5 != null) {
      if (touch5 && c >= ma5 * 0.997) {
        const lbl = gap5 >= 2.5 ? "回踩5日拉起" : "触及5日线";
        s5 = { txt: `🔥 ${lbl} (${gap5 >= 0 ? "+" : ""}${gap5.toFixed(1)}%)`, cls: "ma-touch5" };
      } else if (touch5 && c < ma5 * 0.997) s5 = { txt: `⚡ 下穿5日线 (${gap5.toFixed(1)}%)`, cls: "ma-warn" };
      else if (c >= ma5) s5 = { txt: `▲ 5日线上 +${gap5.toFixed(1)}%`, cls: "ma-above" };
      else s5 = { txt: `▼ 破5日线 ${gap5.toFixed(1)}%`, cls: "ma-below" };
    }

    let s10 = { txt: "10日 --", cls: "ma-neu" };
    if (ma10 != null) {
      if (touch10 && c >= ma10 * 0.997) {
        const lbl = gap10 >= 2.5 ? "回踩10日拉起" : "触及10日线";
        s10 = { txt: `🎯 ${lbl} (${gap10 >= 0 ? "+" : ""}${gap10.toFixed(1)}%)`, cls: "ma-touch10" };
      } else if (touch10 && c < ma10 * 0.997) s10 = { txt: `⚠ 下穿10日线 (${gap10.toFixed(1)}%)`, cls: "ma-warn" };
      else if (c >= ma10) s10 = { txt: `▲ 10日线上 +${gap10.toFixed(1)}%`, cls: "ma-above10" };
      else s10 = { txt: `🛑 破10日线 ${gap10.toFixed(1)}%`, cls: "ma-below" };
    }

    let summary = "均线观察", summaryCls = "ma-neu";
    if (touch5 && c >= ma5 * 0.997) { summary = "精准回踩5日线"; summaryCls = "ma-touch5"; }
    else if (touch10 && c >= ma10 * 0.997) { summary = "精准触及10日线"; summaryCls = "ma-touch10"; }
    else if (touch5 || touch10) { summary = touch5 ? "盘中下穿5日线" : "盘中下穿10日线"; summaryCls = "ma-warn"; }
    else if (ma5 != null && ma10 != null && c > ma5 && c > ma10) { summary = "多头站稳双线"; summaryCls = "ma-above"; }
    else if (ma5 != null && ma10 != null && c < ma5 && c >= ma10) { summary = "破5日线·守10日线"; summaryCls = "ma-warn"; }
    else if (ma5 != null && ma10 != null && c < ma5 && c < ma10) { summary = "双破5/10日线"; summaryCls = "ma-below"; }

    const b5 = bars.length >= 6 ? bars[bars.length - 6] : bars[0];
    const b20 = bars.length >= 21 ? bars[bars.length - 21] : bars[0];
    const cum5 = b5?.c > 0 ? +(((c - b5.c) / b5.c) * 100).toFixed(2) : null;
    const cum20 = b20?.c > 0 ? +(((c - b20.c) / b20.c) * 100).toFixed(2) : null;

    return { ma5, ma10, gap5, gap10, touch5, touch10, anyTouch: touch5 || touch10, s5, s10, summary, summaryCls, cum5, cum20 };
  }

  // --- Historical Date Time-Travel View Projection ---
  function getViewItem(def) {
    let raw = LM18.dataMap.get(def.id);
    if (def.id === "syn_top_amt" && LM18.amtVariants[LM18.amtMode]) {
      raw = LM18.amtVariants[LM18.amtMode];
    }
    if (!raw) {
      return { def, bars: [], livePx: 0, livePct: 0, ma: analyzeMaTouch([]) };
    }
    if (!def.isBasket && isHistoricalRecap() && raw.bars?.length) {
      const sliced = raw.bars.filter(b => b.ymd && b.ymd <= LM18.recapYmd);
      if (sliced.length >= 2) {
        const last = sliced[sliced.length - 1];
        return {
          ...raw,
          bars: sliced,
          livePx: last.c,
          livePct: last.pct ?? 0,
          ma: analyzeMaTouch(sliced),
          isSliced: true
        };
      }
    }
    return raw;
  }

  // --- Sina Daily K-Line JSONP (Empirically verified 100% live for sh/sz/bj indices & stocks!) ---
  function fetchSinaDailyBySym(sym, datalen = 65, timeoutMs = 5500) {
    if (!sym) return Promise.resolve([]);
    return new Promise((resolve) => {
      const cb = `__lm18_sk_${sym.replace(/[^a-z0-9]/gi, "")}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const s = document.createElement("script");
      let done = false;
      const finish = (rows) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        window[cb] = () => {};
        setTimeout(() => { try { delete window[cb]; } catch { window[cb] = undefined; } }, 15000);
        s.remove();
        resolve(rows);
      };
      const t = setTimeout(() => finish([]), timeoutMs);
      window[cb] = (data) => {
        if (!Array.isArray(data) || !data.length) { finish([]); return; }
        let prevC = 0;
        const rows = data.map(x => {
          const full = String(x.day || "").slice(0, 10);
          const o = +x.open, c = +x.close, h = +x.high, l = +x.low, vol = +x.volume || 0;
          const pct = prevC > 0 ? +(((c - prevC) / prevC) * 100).toFixed(2) : 0;
          prevC = c;
          return {
            full, ymd: full.replace(/-/g, ""), d: full.slice(5).replace("-", "."),
            o, c, h, l, v: +(vol / 1e6).toFixed(1), volRaw: vol, amtEst: vol * c, amt: Math.round((vol * 16) / 1e8), pct, turn: 0
          };
        }).filter(r => r.full && Number.isFinite(r.c) && r.c > 0);
        finish(attachMAsLocal(rows));
      };
      s.onerror = () => finish([]);
      s.src = `https://quotes.sina.cn/cn/api/jsonp_v2.php/${cb}/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${datalen}`;
      document.head.appendChild(s);
    });
  }

  // --- Batch Tencent Live Quotes (ACAO: * + Safe GBK Decoding) ---
  async function fetchTencentQuotes(syms, timeoutMs = 4500) {
    const out = new Map();
    if (!syms.length) return out;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const r = await fetch(`https://qt.gtimg.cn/q=${syms.join(",")}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!r.ok) return out;
      const buf = await r.arrayBuffer();
      let txt = "";
      try { txt = new TextDecoder("gbk").decode(buf); } catch { txt = new TextDecoder().decode(buf); }
      txt.split(";").forEach(line => {
        const m = line.match(/v_([a-z]{2}\d{6})="([^"]+)"/i);
        if (!m) return;
        const p = m[2].split("~");
        const px = +p[3] || 0;
        const prev = +p[4] || 0;
        const o = +p[5] || px;
        const h = +p[33] || px;
        const l = +p[34] || px;
        const pct = Number.isFinite(+p[32]) ? +p[32] : (prev > 0 ? +(((px - prev) / prev) * 100).toFixed(2) : 0);
        if (px > 0) out.set(m[1].toLowerCase(), { name: p[1], px, prev, o, h, l, pct });
      });
    } catch {}
    return out;
  }

  // --- Live Intraday Minute Data via Zero-CORS ifzq.gtimg.cn ---
  async function fetchTencentMinuteBySym(sym, timeoutMs = 5000) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      const r = await fetch(`https://ifzq.gtimg.cn/appstock/app/minute/query?code=${sym}`, { signal: ctrl.signal });
      clearTimeout(t);
      if (!r.ok) return null;
      const j = await r.json();
      const node = j?.data?.[sym];
      const rawArr = node?.data?.data;
      const prev = +(node?.qt?.[sym]?.[4] || 0);
      if (!Array.isArray(rawArr) || !rawArr.length) return null;
      const pts = rawArr.map(row => {
        const sp = String(row).trim().split(/\s+/);
        return { t: sp[0] || "", px: +sp[1] || 0 };
      }).filter(p => p.px > 0);
      if (!pts.length) return null;
      return { prev: prev > 0 ? prev : pts[0].px, date: node?.data?.date || "", pts };
    } catch {
      return null;
    }
  }

  function synthesizeBasketMinute(minResults) {
    const valid = minResults.filter(m => m && m.prev > 0 && m.pts?.length >= 5);
    if (valid.length < 3) return null;
    const ref = valid.reduce((a, b) => (b.pts.length > a.pts.length ? b : a), valid[0]);
    const maps = valid.map(m => {
      const mp = new Map();
      m.pts.forEach(p => mp.set(p.t, (p.px - m.prev) / m.prev));
      return mp;
    });
    const pts = [];
    for (const rp of ref.pts) {
      let sum = 0, cnt = 0;
      maps.forEach(mp => {
        if (mp.has(rp.t)) { sum += mp.get(rp.t); cnt++; }
      });
      if (cnt >= Math.max(2, Math.ceil(valid.length * 0.4))) {
        pts.push({ t: rp.t, px: +(1000 * (1 + sum / cnt)).toFixed(2) });
      }
    }
    if (pts.length < 4) return null;
    return { prev: 1000.0, date: ref.date || "", pts };
  }

  async function loadBasketMinutes(force = false) {
    const targets = [
      { key: "syn_ths_hot", item: LM18.dataMap.get("syn_ths_hot") },
      { key: "syn_top_amt_today", item: LM18.amtVariants.today || LM18.dataMap.get("syn_top_amt") },
      { key: "syn_top_amt_yesterday", item: LM18.amtVariants.yesterday }
    ];
    for (const tg of targets) {
      if (!tg.item?.members?.length) continue;
      if (!force && LM18.minuteMap.has(tg.key)) continue;
      const syms = tg.item.members.slice(0, 10).map(m => m.sym).filter(Boolean);
      const res = [];
      for (let i = 0; i < syms.length; i += 5) {
        const chunk = await Promise.all(syms.slice(i, i + 5).map(s => fetchTencentMinuteBySym(s, 4500)));
        res.push(...chunk);
      }
      const synM = synthesizeBasketMinute(res);
      if (synM) {
        LM18.minuteMap.set(tg.key, synM);
        if (LM18.mode === "intraday") renderIndexHub();
      }
    }
  }

  async function loadIntradayMinutes(force = false) {
    if (LM18.minutesLoading && !force) return;
    const stdDefs = INDEX_DEFS.filter(d => !d.isBasket);
    const need = stdDefs.filter(d => force || !LM18.minuteMap.has(d.id));
    LM18.minutesLoading = true;
    for (let i = 0; i < need.length; i += 4) {
      const batch = need.slice(i, i + 4);
      const res = await Promise.all(batch.map(d => fetchTencentMinuteBySym(d.sym, 5500)));
      batch.forEach((d, idx) => {
        if (res[idx]) LM18.minuteMap.set(d.id, res[idx]);
      });
      if (LM18.mode === "intraday") renderIndexHub();
      await new Promise(r => setTimeout(r, 80));
    }
    await loadBasketMinutes(force);
    LM18.minutesLoading = false;
    if (LM18.mode === "intraday") renderIndexHub();
  }

  // --- Synthesize Equal-Weight Daily OHLC Index from 10 Constituents' Real Daily K-Lines (Up to 62 Trading Days!) ---
  function synthesizeBasketIndex(memberKlinesList) {
    const valid = memberKlinesList.filter(arr => arr && arr.length >= 10);
    if (valid.length < 3) return [];
    const dateCounts = new Map();
    const memberMaps = valid.map(arr => {
      const m = new Map();
      arr.forEach(b => {
        m.set(b.ymd, b);
        dateCounts.set(b.ymd, (dateCounts.get(b.ymd) || 0) + 1);
      });
      return m;
    });
    const minNeeded = Math.max(3, Math.ceil(valid.length * 0.6));
    const dates = [...dateCounts.entries()]
      .filter(([, cnt]) => cnt >= minNeeded)
      .map(([ymd]) => ymd)
      .sort()
      .slice(-63);
    if (dates.length < 5) return [];

    const out = [];
    let level = 1000.0;
    for (let i = 1; i < dates.length; i++) {
      const d = dates[i], pd = dates[i - 1];
      let sumO = 0, sumH = 0, sumL = 0, sumC = 0, cnt = 0;
      memberMaps.forEach(m => {
        const cur = m.get(d), prev = m.get(pd);
        if (!cur || !prev || prev.c <= 0) return;
        sumO += (cur.o / prev.c) - 1;
        sumH += (cur.h / prev.c) - 1;
        sumL += (cur.l / prev.c) - 1;
        sumC += (cur.c / prev.c) - 1;
        cnt++;
      });
      if (!cnt) continue;
      const rO = sumO / cnt, rH = sumH / cnt, rL = sumL / cnt, rC = sumC / cnt;
      const o = +(level * (1 + rO)).toFixed(2);
      const c = +(level * (1 + rC)).toFixed(2);
      const h = +(Math.max(o, c, level * (1 + rH))).toFixed(2);
      const l = +(Math.min(o, c, level * (1 + rL))).toFixed(2);
      const pct = +(rC * 100).toFixed(2);
      const full = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      out.push({ full, ymd: d, d: `${d.slice(4, 6)}.${d.slice(6, 8)}`, o, c, h, l, v: cnt, amt: 0, pct, turn: 0 });
      level = c;
    }
    return attachMAsLocal(out);
  }

  function codeToSym(code) {
    const c = String(code || "").replace(/\D/g, "").slice(-6);
    if (c.length !== 6) return "";
    if (/^[489]/.test(c)) return `bj${c}`;
    return c.startsWith("6") ? `sh${c}` : `sz${c}`;
  }

  // --- Load Standard 10 Indices (Batch Live Quote + Sina K-Lines) ---
  async function loadStandardIndices(force = false) {
    if (LM18.loading && !force) return;
    LM18.loading = true;
    const stdDefs = INDEX_DEFS.filter(d => !d.isBasket);
    const qMap = await fetchTencentQuotes(stdDefs.map(d => d.sym), 5000);

    const lm = getLM();
    stdDefs.forEach(def => {
      const q = qMap.get(def.sym);
      const existing = LM18.dataMap.get(def.id);
      let seedBars = existing?.bars || [];
      if (!seedBars.length && def.id === "sh000001" && lm?.ST?.sseBars?.length) seedBars = lm.ST.sseBars;
      if (!seedBars.length && def.id === "sz399006" && lm?.ST?.cybBars?.length) seedBars = lm.ST.cybBars;
      const last = seedBars[seedBars.length - 1];
      LM18.dataMap.set(def.id, {
        def,
        bars: seedBars,
        livePx: q?.px || last?.c || 0,
        livePct: q ? q.pct : (last?.pct ?? 0),
        ma: analyzeMaTouch(seedBars)
      });
    });
    renderIndexHub();

    // Fetch 70-day daily K-lines via Sina JSONP in gentle batches of 3
    const needK = stdDefs.filter(d => force || !(LM18.dataMap.get(d.id)?.bars?.length >= 25));
    for (let i = 0; i < needK.length; i += 3) {
      const batch = needK.slice(i, i + 3);
      const results = await Promise.all(batch.map(d => fetchSinaDailyBySym(d.sym, 70, 5500)));
      batch.forEach((def, idx) => {
        let bars = results[idx];
        if (!bars.length && def.id === "sh000001" && lm?.ST?.sseBars?.length) bars = lm.ST.sseBars;
        if (!bars.length && def.id === "sz399006" && lm?.ST?.cybBars?.length) bars = lm.ST.cybBars;
        const q = qMap.get(def.sym);
        if (bars.length && q && q.px > 0) {
          const last = bars[bars.length - 1];
          if (Math.abs(last.c - q.px) / Math.max(1, q.px) < 0.15) {
            last.c = q.px;
            last.pct = q.pct;
            if (q.h > last.h) last.h = q.h;
            if (q.l > 0 && q.l < last.l) last.l = q.l;
            bars = attachMAsLocal(bars);
          }
        }
        const last = bars[bars.length - 1];
        LM18.dataMap.set(def.id, {
          def,
          bars,
          livePx: q?.px || last?.c || 0,
          livePct: q ? q.pct : (last?.pct ?? 0),
          ma: analyzeMaTouch(bars)
        });
      });
      renderIndexHub();
      await new Promise(r => setTimeout(r, 110));
    }

    LM18.loading = false;
    LM18.loadedOnce = true;
    renderIndexHub();
    if (LM18.mode === "intraday") loadIntradayMinutes(force);
  }

  // --- Load 同花顺热股前十 + 今成交前十 + 真「昨成交前十」(今日实时溢价监控!) ---
  async function loadSentimentBaskets(force = false) {
    if (LM18.basketsLoading || (LM18.basketsLoaded && !force)) return;
    LM18.basketsLoading = true;

    const fetchJson = async (url, ms = 8500) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), ms);
          const r = await fetch(url, { signal: ctrl.signal });
          clearTimeout(t);
          if (r.ok) {
            const data = await r.json();
            if (data) return data;
          }
        } catch {}
        if (attempt === 0) await new Promise(res => setTimeout(res, 500));
      }
      return null;
    };

    const [thsRes, sinaRes] = await Promise.all([
      fetchJson("https://dq.10jqka.com.cn/fuyao/hot_list_data/out/hot_list/v1/stock?stock_type=a&type=hour&list_type=normal", 8500),
      fetchJson("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?page=1&num=35&sort=amount&asc=0&node=hs_a", 8500)
    ]);

    const thsRaw = (thsRes?.data?.stock_list || [])
      .filter(x => x.code && !/^[489]/.test(String(x.code)) && !(x.name || "").includes("ST"))
      .slice(0, 10)
      .map((x, idx) => ({
        rank: idx + 1,
        code: String(x.code),
        sym: codeToSym(x.code),
        name: x.name || x.code,
        pct: Number.isFinite(+x.rise_and_fall) ? +(+x.rise_and_fall).toFixed(2) : 0,
        metric: x.rate ? `热度 ${(Number(x.rate) / 1e4).toFixed(1)}万` : (x.tag?.popularity_tag || "热股榜"),
        concept: (x.tag?.concept_tag || [])[0] || x.tag?.popularity_tag || "人气热股",
        px: 0
      }));

    const sinaPool = (Array.isArray(sinaRes) ? sinaRes : [])
      .filter(x => x.code && !/^[489]/.test(String(x.code)) && !(x.name || "").includes("ST"))
      .slice(0, 22)
      .map((x, idx) => ({
        rank: idx + 1,
        code: String(x.code),
        sym: String(x.symbol || codeToSym(x.code)).toLowerCase(),
        name: x.name || x.code,
        pct: Number.isFinite(+x.changepercent) ? +(+x.changepercent).toFixed(2) : 0,
        todayAmtYi: +(((+x.amount || 0) / 1e8).toFixed(1)),
        metric: `今额 ${((+x.amount || 0) / 1e8).toFixed(1)}亿`,
        concept: "容量中军",
        px: +x.trade || 0
      }));

    const amtTodayRaw = sinaPool.slice(0, 10);

    // Hydrate live O/H/L/C/prev quotes for BOTH THS Hot 10 & Sina Top-20 in ONE single zero-CORS qt.gtimg.cn batch!
    const allSyms = [...new Set([...thsRaw, ...sinaPool].map(x => x.sym).filter(Boolean))];
    const liveQ = await fetchTencentQuotes(allSyms, 4500);
    const applyLiveQ = (m) => {
      const q = liveQ.get(m.sym);
      if (q) {
        m.px = q.px;
        m.liveQ = q;
        if (Number.isFinite(q.pct)) m.pct = q.pct;
      }
    };
    thsRaw.forEach(applyLiveQ);
    sinaPool.forEach(applyLiveQ);

    const latestYmd = getLM()?.ST?.latestYmd || "";
    const appendLiveBarToStock = (kb, m) => {
      if (!kb.length || !latestYmd || !m?.liveQ || m.liveQ.px <= 0) return kb;
      const last = kb[kb.length - 1];
      if (last.ymd >= latestYmd) return kb;
      const q = m.liveQ;
      const full = `${latestYmd.slice(0, 4)}-${latestYmd.slice(4, 6)}-${latestYmd.slice(6, 8)}`;
      const next = [...kb, {
        full, ymd: latestYmd, d: `${latestYmd.slice(4, 6)}.${latestYmd.slice(6, 8)}`,
        o: q.o || q.px, c: q.px, h: q.h || q.px, l: q.l || q.px,
        v: 0, amt: 0, pct: q.pct, turn: 0
      }];
      return attachMAsLocal(next);
    };

    const buildStats = (def, members, kList, extra = {}) => {
      const avgPct = members.length ? +(members.reduce((s, m) => s + (m.pct || 0), 0) / members.length).toFixed(2) : 0;
      const redCnt = members.filter(m => m.pct > 0).length;
      const greenCnt = members.filter(m => m.pct < 0).length;
      let synBars = synthesizeBasketIndex(kList);
      // Append TODAY's live intraday synthetic OHLC candle if Sina daily K-lines end on yesterday!
      if (synBars.length && latestYmd && synBars[synBars.length - 1].ymd < latestYmd) {
        const last = synBars[synBars.length - 1];
        const qList = members.map(m => m.liveQ).filter(q => q && q.prev > 0 && q.px > 0);
        if (qList.length >= 3) {
          const rO = qList.reduce((s, q) => s + ((q.o || q.px) / q.prev - 1), 0) / qList.length;
          const rH = qList.reduce((s, q) => s + ((q.h || q.px) / q.prev - 1), 0) / qList.length;
          const rL = qList.reduce((s, q) => s + ((q.l || q.px) / q.prev - 1), 0) / qList.length;
          const rC = qList.reduce((s, q) => s + (q.px / q.prev - 1), 0) / qList.length;
          const o = +(last.c * (1 + rO)).toFixed(2);
          const c = +(last.c * (1 + rC)).toFixed(2);
          const h = +(Math.max(o, c, last.c * (1 + rH))).toFixed(2);
          const l = +(Math.min(o, c, last.c * (1 + rL))).toFixed(2);
          const full = `${latestYmd.slice(0, 4)}-${latestYmd.slice(4, 6)}-${latestYmd.slice(6, 8)}`;
          synBars = attachMAsLocal([...synBars, {
            full, ymd: latestYmd, d: `${latestYmd.slice(4, 6)}.${latestYmd.slice(6, 8)}`,
            o, c, h, l, v: qList.length, amt: 0, pct: +(rC * 100).toFixed(2), turn: 0
          }]);
        }
      }
      return {
        def,
        bars: synBars,
        livePx: synBars.length ? synBars[synBars.length - 1].c : 1000,
        livePct: avgPct,
        ma: analyzeMaTouch(synBars),
        members,
        redCnt,
        greenCnt,
        ...extra
      };
    };

    const fetchBatchWithRetry = async (items, datalen = 70) => {
      const outMap = new Map();
      for (let i = 0; i < items.length; i += 3) {
        const batch = items.slice(i, i + 3);
        const ks = await Promise.all(batch.map(m => fetchSinaDailyBySym(m.sym, datalen, 5500)));
        batch.forEach((m, idx) => outMap.set(m.code, ks[idx] || []));
        await new Promise(r => setTimeout(r, 120));
      }
      // Retry once for any member throttled by Sina JSONP
      const missed = items.filter(m => !(outMap.get(m.code)?.length));
      for (let i = 0; i < missed.length; i += 2) {
        const batch = missed.slice(i, i + 2);
        await new Promise(r => setTimeout(r, 180));
        const ks = await Promise.all(batch.map(m => fetchSinaDailyBySym(m.sym, datalen, 5500)));
        batch.forEach((m, idx) => {
          if (ks[idx]?.length) outMap.set(m.code, ks[idx]);
        });
      }
      return outMap;
    };

    // 1. Seed & Hydrate 同花顺热股前十 (70D constituent history -> 62D real OHLC K-line + live today bar!)
    const thsDef = INDEX_DEFS.find(d => d.id === "syn_ths_hot");
    if (thsDef && thsRaw.length) {
      LM18.dataMap.set("syn_ths_hot", buildStats(thsDef, thsRaw, []));
      renderIndexHub();
      const thsMap = await fetchBatchWithRetry(thsRaw, 70);
      const thsK = [];
      thsRaw.forEach(m => {
        const kb = appendLiveBarToStock(thsMap.get(m.code) || [], m);
        thsK.push(kb);
        m.ma = analyzeMaTouch(kb);
        if (!m.px && kb.length) m.px = kb[kb.length - 1].c;
      });
      const thsDone = buildStats(thsDef, thsRaw, thsK);
      LM18.dataMap.set("syn_ths_hot", thsDone);
      if (LM18.activeHeroId === "syn_ths_hot" && thsDone.bars.length >= 4) {
        getLM()?.setHeroIndex?.({ id: "syn_ths_hot", name: "同花顺热股前十", bars: thsDone.bars });
      }
      renderIndexHub();
    }

    // 2. Seed Today Top-10 Turnover immediately, then hydrate Top-20 candidates (70D) to derive BOTH 今成交前十 & 真·昨成交前十!
    const amtDef = INDEX_DEFS.find(d => d.id === "syn_top_amt");
    if (amtDef && amtTodayRaw.length) {
      const seededToday = buildStats(amtDef, amtTodayRaw, [], { variant: "today" });
      LM18.amtVariants.today = seededToday;
      LM18.dataMap.set("syn_top_amt", seededToday);
      renderIndexHub();

      const candList = sinaPool.slice(0, 20);
      const rawKMap = await fetchBatchWithRetry(candList, 70);
      const kMap = new Map();
      candList.forEach(m => {
        const kb = appendLiveBarToStock(rawKMap.get(m.code) || [], m);
        kMap.set(m.code, kb);
        m.ma = analyzeMaTouch(kb);
        if (!m.px && kb.length) m.px = kb[kb.length - 1].c;
      });

      // Build 今成交前十
      const todayMembers = amtTodayRaw.map((m, idx) => ({ ...m, rank: idx + 1 }));
      const todayItem = buildStats(amtDef, todayMembers, todayMembers.map(m => kMap.get(m.code) || []), { variant: "today" });
      LM18.amtVariants.today = todayItem;

      // Derive 真·昨成交前十 from the previous full trading bar (prevBar.volRaw * prevBar.c) across Top-20 turnover heavyweights
      const ydayScored = candList.map(m => {
        const kb = rawKMap.get(m.code) || [];
        const prevBar = kb.length >= 2 ? (kb[kb.length - 1].ymd === latestYmd ? kb[kb.length - 2] : kb[kb.length - 1]) : null;
        const yAmtYi = prevBar ? +(((prevBar.amtEst || 0) / 1e8).toFixed(1)) : 0;
        const yPct = prevBar ? prevBar.pct : 0;
        return { m, yAmtYi, yPct, yDate: prevBar?.d || "昨日" };
      }).filter(x => x.yAmtYi > 0).sort((a, b) => b.yAmtYi - a.yAmtYi).slice(0, 10);

      if (ydayScored.length >= 5) {
        const ydayMembers = ydayScored.map((x, idx) => ({
          ...x.m,
          rank: idx + 1,
          metric: `昨${x.yAmtYi.toFixed(0)}亿`,
          concept: `昨#${idx + 1} (${x.yPct >= 0 ? "+" : ""}${x.yPct.toFixed(1)}%)`
        }));
        const ydayDef = { ...amtDef, name: "昨成交前十·今溢价", tag: "次日承接锚" };
        const ydayItem = buildStats(ydayDef, ydayMembers, ydayMembers.map(m => kMap.get(m.code) || []), { variant: "yesterday", yDate: ydayScored[0].yDate });
        LM18.amtVariants.yesterday = ydayItem;
      }

      LM18.dataMap.set("syn_top_amt", LM18.amtVariants[LM18.amtMode] || todayItem);
      if (LM18.activeHeroId === "syn_top_amt" && todayItem.bars.length >= 4) {
        getLM()?.setHeroIndex?.({ id: "syn_top_amt", name: "今成交前十中军", bars: todayItem.bars });
      } else if (LM18.activeHeroId === "syn_top_amt_yday" && LM18.amtVariants.yesterday?.bars?.length >= 4) {
        getLM()?.setHeroIndex?.({ id: "syn_top_amt_yday", name: "昨成交前十·今溢价", bars: LM18.amtVariants.yesterday.bars });
      }
      renderIndexHub();
    }

    LM18.basketsLoading = false;
    LM18.basketsLoaded = true;
    renderIndexHub();
    if (LM18.mode === "intraday") loadBasketMinutes(force);
  }

  // --- Detect Automatic 「指数 vs 热股」Style Divergence Alert ---
  function computeDivergenceAlert(viewItems) {
    if (isHistoricalRecap()) return null;
    const byId = new Map(viewItems.map(it => [it.def.id, it]));
    const sse = byId.get("sh000001");
    const cyb = byId.get("sz399006");
    const kc50 = byId.get("sh000688");
    const hot = byId.get("syn_ths_hot");
    if (!hot || !hot.members?.length || !cyb) return null;

    const sseP = sse?.livePct ?? 0;
    const cybP = cyb.livePct ?? 0;
    const kcP = kc50?.livePct ?? 0;
    const hotP = hot.livePct ?? 0;
    const fmt = v => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;

    if ((cybP <= -0.7 || kcP <= -0.9 || sseP <= -0.5) && hotP >= 1.2 && (hotP - Math.min(cybP, kcP)) >= 2.2) {
      return {
        cls: "",
        html: `<span>⚡ <b>风格背离警报 · 指数偏弱但热股亢奋</b>：创业板 <b>${fmt(cybP)}</b> / 科创50 <b>${fmt(kcP)}</b> vs 同花顺热股前十 <b style="color:#E11D48;">${fmt(hotP)}</b>（${hot.redCnt}红/${hot.greenCnt}绿）→ 资金抱团题材情绪票，轻指数重连板与核心辨识度！</span>`
      };
    }
    if ((cybP >= 0.8 || sseP >= 0.6) && hotP <= -0.8 && (Math.max(cybP, sseP) - hotP) >= 2.2) {
      return {
        cls: "is-bear-hot",
        html: `<span>🧭 <b>风格背离警报 · 指数走强但热股分歧</b>：创业板 <b>${fmt(cybP)}</b> / 上证 <b>${fmt(sseP)}</b> vs 同花顺热股前十 <b style="color:#059669;">${fmt(hotP)}</b>（${hot.redCnt}红/${hot.greenCnt}绿）→ 资金虹吸权重与容量趋势中军，谨防高位连板兑现！</span>`
      };
    }
    return null;
  }

  // --- Render Crisp Intraday Minute Sparkline SVG (盘中分时模式 — 全12锚含热股/成交前十!) ---
  function renderIntradayMiniSvg(item) {
    const minKey = item.def.id === "syn_top_amt"
      ? (LM18.amtMode === "yesterday" ? "syn_top_amt_yesterday" : "syn_top_amt_today")
      : item.def.id;
    const md = LM18.minuteMap.get(minKey);
    if (!md || !md.pts?.length) {
      return item.def.isBasket
        ? renderMiniIndexSvg(item)
        : `<div class="v18-k-loading">正在加载今日分时走势...</div>`;
    }
    const pts = md.pts, prev = md.prev;
    const W = 280, H = 96, PL = 6, PR = 6, PT = 14, PB = 82;
    const vals = pts.map(p => p.px).concat([prev]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const sp = Math.max(prev * 0.004, hi - lo);
    lo -= sp * 0.12;
    hi += sp * 0.15;
    const totalSlots = Math.max(241, pts.length);
    const gx = i => +(PL + (i / (totalSlots - 1)) * (W - PL - PR)).toFixed(1);
    const gy = v => +(PB - ((v - lo) / (hi - lo)) * (PB - PT)).toFixed(1);
    const yPrev = gy(prev);
    const last = pts[pts.length - 1];
    const up = last.px >= prev;
    const col = up ? "#E11D48" : "#059669";
    const gid = `v19Min_${item.def.id}`;
    const linePts = pts.map((p, i) => `${gx(i)},${gy(p.px)}`).join(" ");
    const lx = gx(pts.length - 1), ly = gy(last.px);
    const areaPts = `${gx(0)},${yPrev} ${linePts} ${lx},${yPrev}`;
    const lastPct = prev > 0 ? ((last.px - prev) / prev * 100) : 0;
    const tStr = last.t.length === 4 ? `${last.t.slice(0, 2)}:${last.t.slice(2)}` : last.t;

    return `
      <svg viewBox="0 0 ${W} ${H}" class="v18-mini-svg" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${col}" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="${col}" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <line x1="${PL}" y1="${yPrev}" x2="${W - PR}" y2="${yPrev}" stroke="rgba(100,116,139,0.55)" stroke-width="1" stroke-dasharray="3 2.5"/>
        <polygon points="${areaPts}" fill="url(#${gid})"/>
        <polyline points="${linePts}" fill="none" stroke="${col}" stroke-width="1.85" stroke-linejoin="round"/>
        <circle cx="${lx}" cy="${ly}" r="3.2" fill="${col}" stroke="#FFF" stroke-width="1.4"/>
        <text x="${PL + 2}" y="${H - 3}" font-family="JetBrains Mono,monospace" font-size="7.8" fill="var(--ink-3)">09:30</text>
        <text x="${(W / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="7.8" fill="var(--ink-3)">11:30/13:00</text>
        <text x="${W - PR - 2}" y="${H - 3}" text-anchor="end" font-family="JetBrains Mono,monospace" font-size="7.8" font-weight="800" fill="${col}">${tStr} (${lastPct >= 0 ? "+" : ""}${lastPct.toFixed(2)}%)</text>
      </svg>
    `;
  }

  // --- Render Crisp High-Contrast Tight-Spacing Mini K-Line SVG with MA5/MA10 Touch Markers ---
  function renderMiniIndexSvg(item) {
    const bars = (item?.bars || []).slice(-20);
    if (bars.length < 4) {
      return `<div class="v18-k-loading">正在同步 20 日 K 线与 5/10 日均线...</div>`;
    }
    const n = bars.length;
    const W = 280, H = 96, PL = 6, PR = 6, PT = 14, PB = 82;
    const step = (W - PL - PR) / n;
    const cw = Math.max(4.5, Math.min(11, step * 0.72));
    const gx = i => +(PL + (i + 0.5) * step).toFixed(1);

    const vals = [];
    bars.forEach(b => {
      vals.push(b.l, b.h);
      if (b.ma5 != null) vals.push(b.ma5);
      if (b.ma10 != null) vals.push(b.ma10);
    });
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const sp = Math.max(0.01, hi - lo);
    lo -= sp * 0.08;
    hi += sp * 0.14;
    const gy = v => +(PB - ((v - lo) / (hi - lo)) * (PB - PT)).toFixed(1);

    const out = [];
    out.push(`<line x1="${PL}" y1="${((PT + PB) / 2).toFixed(1)}" x2="${W - PR}" y2="${((PT + PB) / 2).toFixed(1)}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="2 2"/>`);

    let maxUpI = -1, maxDnI = -1;
    bars.forEach((b, i) => {
      if (b.pct >= 1.2 && (maxUpI < 0 || b.pct > bars[maxUpI].pct)) maxUpI = i;
      if (b.pct <= -1.2 && (maxDnI < 0 || b.pct < bars[maxDnI].pct)) maxDnI = i;
    });

    bars.forEach((b, i) => {
      const cx = gx(i);
      const up = b.c >= b.o;
      const col = up ? "#E11D48" : "#059669";
      const yo = gy(b.o), yc = gy(b.c), yh = gy(b.h), yl = gy(b.l);
      const bodyTop = Math.min(yo, yc);
      const bodyH = Math.max(2.2, Math.abs(yc - yo));
      out.push(`<line x1="${cx}" y1="${yh}" x2="${cx}" y2="${yl}" stroke="${col}" stroke-width="1.25"/>`);
      out.push(`<rect x="${(cx - cw / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${cw.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="0.9" fill="${col}"/>`);

      const isExtreme = (i === maxUpI || i === maxDnI) && i <= n - 3;
      const showLatest = i === n - 1;
      if (showLatest || isExtreme) {
        const isTop = b.pct >= 0;
        const ty = isTop ? Math.max(10, yh - 3) : Math.min(H - 3, yl + 9.5);
        const pTxt = `${b.pct >= 0 ? "+" : ""}${b.pct.toFixed(1)}%`;
        const anchor = showLatest ? "end" : (i <= 1 ? "start" : "middle");
        const tx = showLatest ? W - PR : cx;
        out.push(`<text x="${tx}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-family="JetBrains Mono,monospace" font-size="8.2" font-weight="800" fill="${b.pct >= 0 ? "#E11D48" : "#059669"}">${pTxt}</text>`);
      }
    });

    const pts5 = [], pts10 = [];
    bars.forEach((b, i) => {
      if (b.ma5 != null) pts5.push(`${gx(i)},${gy(b.ma5)}`);
      if (b.ma10 != null) pts10.push(`${gx(i)},${gy(b.ma10)}`);
    });
    if (pts10.length > 1) out.push(`<polyline points="${pts10.join(" ")}" fill="none" stroke="#2563EB" stroke-width="1.65" stroke-linejoin="round" opacity="0.92"/>`);
    if (pts5.length > 1) out.push(`<polyline points="${pts5.join(" ")}" fill="none" stroke="#F59E0B" stroke-width="1.95" stroke-linejoin="round" opacity="0.98"/>`);

    const last = bars[n - 1], lx = gx(n - 1);
    if (item.ma?.touch5 && last.ma5 != null) {
      out.push(`<circle cx="${lx}" cy="${gy(last.ma5)}" r="4.2" fill="#F59E0B" fill-opacity="0.28" stroke="#D97706" stroke-width="1.6"/>`);
    }
    if (item.ma?.touch10 && last.ma10 != null) {
      out.push(`<circle cx="${lx}" cy="${gy(last.ma10)}" r="4.2" fill="#2563EB" fill-opacity="0.25" stroke="#2563EB" stroke-width="1.6"/>`);
    }

    return `<svg viewBox="0 0 ${W} ${H}" class="v18-mini-svg" preserveAspectRatio="none">${out.join("")}</svg>`;
  }

  // --- Render Merged Overlay Normalized % Comparison Chart (合并看) ---
  function renderMergedComparison(wrap) {
    const activeItems = INDEX_DEFS
      .filter(d => LM18.mergeSet.has(d.id))
      .map(d => getViewItem(d))
      .filter(it => it && it.bars && it.bars.length >= 4);

    const refDef = INDEX_DEFS[0];
    const refBars = (getViewItem(refDef)?.bars || activeItems[0]?.bars || []).slice(-(LM18.mergeDays + 1));
    const dates = refBars.map(b => b.ymd);
    if (dates.length < 3) {
      wrap.innerHTML = `<div style="padding:28px;text-align:center;color:var(--ink-3);font-size:12px;">正在同步多指数历史 K 线以绘制同图涨跌幅对比...</div>`;
      return;
    }

    const seriesList = activeItems.map(it => {
      const m = new Map(it.bars.map(b => [b.ymd, b]));
      let baseC = null;
      const pts = dates.map((ymd, i) => {
        const b = m.get(ymd);
        if (!b) return null;
        if (baseC == null) baseC = b.c;
        return { i, ymd, d: b.d, pctCum: +(((b.c - baseC) / baseC) * 100).toFixed(2), dayPct: b.pct, c: b.c };
      });
      const validPts = pts.filter(Boolean);
      const lastCum = validPts.length ? validPts[validPts.length - 1].pctCum : 0;
      return { it, pts, validPts, lastCum };
    }).sort((a, b) => b.lastCum - a.lastCum);

    const W = 940, H = 310, PL = 52, PR = 22, PT = 18, PB = 276;
    const allVals = [0];
    seriesList.forEach(s => s.validPts.forEach(p => allVals.push(p.pctCum)));
    let lo = Math.min(...allVals), hi = Math.max(...allVals);
    const sp = Math.max(2, hi - lo);
    lo -= sp * 0.12;
    hi += sp * 0.14;
    const n = dates.length;
    const gx = i => +(PL + (i / Math.max(1, n - 1)) * (W - PL - PR)).toFixed(1);
    const gy = v => +(PB - ((v - lo) / (hi - lo)) * (PB - PT)).toFixed(1);
    const y0 = gy(0);

    const out = [];
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * (k / 4);
      const y = gy(v);
      out.push(`<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="rgba(148,163,184,0.28)" stroke-dasharray="3 3"/>`);
      out.push(`<text x="${PL - 7}" y="${y + 3.5}" text-anchor="end" font-family="JetBrains Mono,monospace" font-size="10" font-weight="700" fill="${v >= 0 ? "#E11D48" : "#059669"}">${v >= 0 ? "+" : ""}${v.toFixed(1)}%</text>`);
    }
    out.push(`<line x1="${PL}" y1="${y0}" x2="${W - PR}" y2="${y0}" stroke="var(--ink-2)" stroke-width="1.2" stroke-dasharray="5 3" opacity="0.65"/>`);

    const stride = Math.max(1, Math.floor(n / 7));
    dates.forEach((ymd, i) => {
      if (i % stride === 0 || i === n - 1) {
        out.push(`<text x="${gx(i)}" y="${H - 10}" text-anchor="middle" font-family="JetBrains Mono,monospace" font-size="9.5" font-weight="600" fill="var(--ink-3)">${ymd.slice(4, 6)}.${ymd.slice(6, 8)}</text>`);
      }
    });

    seriesList.forEach(s => {
      const dStr = s.validPts.map((p, idx) => `${idx === 0 ? "M" : "L"}${gx(p.i)},${gy(p.pctCum)}`).join(" ");
      if (dStr) {
        out.push(`<path d="${dStr}" fill="none" stroke="${s.it.def.color}" stroke-width="${s.it.def.isBasket ? 2.5 : 2.1}" ${s.it.def.isBasket ? 'stroke-dasharray="5 2.5"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`);
        const lp = s.validPts[s.validPts.length - 1];
        out.push(`<circle cx="${gx(lp.i)}" cy="${gy(lp.pctCum)}" r="3.6" fill="${s.it.def.color}" stroke="#FFF" stroke-width="1.4"/>`);
      }
    });

    out.push(`<line id="v18MergeCross" x1="0" y1="${PT}" x2="0" y2="${PB}" stroke="var(--ink-1)" stroke-width="1" stroke-dasharray="3 3" style="display:none;"/>`);

    wrap.innerHTML = `
      <div class="v18-merge-controls">
        <div class="v18-merge-pills">
          <span style="font-size:11px;font-weight:800;color:var(--ink-3);">勾选对比标的：</span>
          ${INDEX_DEFS.map(d => {
            const on = LM18.mergeSet.has(d.id);
            return `<button type="button" class="v18-mpill ${on ? "on" : ""}" data-merge-id="${d.id}" style="--mc:${d.color};">
              <span class="v18-mdot" style="background:${d.color};"></span>${esc(d.name)}
            </button>`;
          }).join("")}
        </div>
        <div class="v18-win-group">
          ${[5, 10, 20, 60].map(w => `<button type="button" class="zbtn ${LM18.mergeDays === w ? "on" : ""}" data-merge-win="${w}">近${w}日</button>`).join("")}
        </div>
      </div>
      <div class="v18-merge-stage">
        <div class="v18-merge-chart-box">
          <div class="v18-merge-hud" id="v18MergeHud">移动鼠标查看任意交易日各指数累计涨跌幅对比（虚线 = 热股前十 / 成交前十合成指数）</div>
          <svg id="v18MergeSvg" viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;cursor:crosshair;">${out.join("")}</svg>
        </div>
        <div class="v18-merge-rank">
          <div style="font-size:11.2px;font-weight:800;color:var(--ink-1);padding-bottom:6px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;">
            <span>近 ${LM18.mergeDays} 日强弱榜</span>
            <span style="color:var(--ink-3);font-weight:600;">区间 / 当日</span>
          </div>
          ${seriesList.map((s, idx) => {
            const it = s.it;
            const cCum = s.lastCum >= 0 ? "#E11D48" : "#059669";
            const cDay = it.livePct >= 0 ? "#E11D48" : "#059669";
            return `
              <div class="v18-rank-row" data-pick-idx="${it.def.id}" title="点击查看详细 K 线或成分股">
                <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                  <span style="width:9px;height:9px;border-radius:3px;background:${it.def.color};flex-shrink:0;"></span>
                  <div style="min-width:0;">
                    <div style="font-size:11.4px;font-weight:800;color:var(--ink-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">#${idx + 1} ${esc(it.def.name)}</div>
                    <div style="font-size:9.6px;color:var(--ink-3);">${esc(it.ma?.summary || "--")}</div>
                  </div>
                </div>
                <div style="text-align:right;font-family:var(--font-mono);flex-shrink:0;">
                  <div style="font-size:12px;font-weight:800;color:${cCum};">${s.lastCum >= 0 ? "+" : ""}${s.lastCum.toFixed(2)}%</div>
                  <div style="font-size:9.8px;font-weight:700;color:${cDay};">${it.livePct >= 0 ? "+" : ""}${it.livePct.toFixed(2)}%</div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;

    const svg = wrap.querySelector("#v18MergeSvg");
    const cross = wrap.querySelector("#v18MergeCross");
    const hud = wrap.querySelector("#v18MergeHud");
    if (svg && cross && hud) {
      svg.addEventListener("mousemove", (e) => {
        const rect = svg.getBoundingClientRect();
        const sx = ((e.clientX - rect.left) / rect.width) * W;
        const idx = Math.max(0, Math.min(n - 1, Math.round(((sx - PL) / (W - PL - PR)) * (n - 1))));
        const cx = gx(idx);
        cross.setAttribute("x1", cx);
        cross.setAttribute("x2", cx);
        cross.style.display = "block";
        const ymd = dates[idx];
        const dStr = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
        const snap = seriesList.map(s => {
          const p = s.pts[idx];
          if (!p) return "";
          const c = p.pctCum >= 0 ? "#E11D48" : "#059669";
          return `<span style="display:inline-flex;align-items:center;gap:3px;white-space:nowrap;"><i style="width:7px;height:7px;border-radius:2px;background:${s.it.def.color};display:inline-block;"></i>${esc(s.it.def.name)} <b style="color:${c};">${p.pctCum >= 0 ? "+" : ""}${p.pctCum.toFixed(1)}%</b></span>`;
        }).filter(Boolean).join(" ");
        hud.innerHTML = `<b style="color:var(--ink-1);margin-right:6px;">${dStr}</b> ${snap}`;
      });
      svg.addEventListener("mouseleave", () => {
        cross.style.display = "none";
      });
    }
  }

  // --- Render Basket Constituent Breakdown Drawer (同花顺热股前十 / 今·昨成交前十明细) ---
  function renderBasketDrawer(item) {
    if (!item || !item.members?.length) return "";
    const isThs = item.def.id === "syn_ths_hot";
    const isYday = !isThs && LM18.amtMode === "yesterday";
    const heroTargetId = isThs ? "syn_ths_hot" : (isYday ? "syn_top_amt_yday" : "syn_top_amt");
    return `
      <div class="v18-basket-panel">
        <div class="v18-basket-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:12.5px;font-weight:800;color:var(--ink-1);">
              ${isThs
                ? "🔥 同花顺实时人气热股前十 · 点击任意个股看日K与分时"
                : (isYday ? `⏳ 昨日(${item.yDate || "昨"})成交额前十 · 今日实时溢价（点击个股看日K/分时）` : "💰 今日全市场成交额前十中军 · 点击任意个股看日K与分时")}
            </span>
            <span class="badge ${item.livePct >= 0 ? "b-err" : "b-ok"}">${isYday ? "昨前十今均溢价" : "前十等权均涨"} ${item.livePct >= 0 ? "+" : ""}${item.livePct.toFixed(2)}% · ${item.redCnt || 0}红 / ${item.greenCnt || 0}绿</span>
            ${!isThs ? `
              <div class="v19-yday-seg">
                <button type="button" class="v19-yday-btn ${LM18.amtMode === "today" ? "active" : ""}" data-amt-mode="today">今成交前十</button>
                <button type="button" class="v19-yday-btn ${LM18.amtMode === "yesterday" ? "active" : ""}" data-amt-mode="yesterday">昨成交前十·今溢价</button>
              </div>
            ` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="zbtn on" data-jump-hero-basket="${heroTargetId}" title="在下方大图放大查看该板块 60 日 K 线与 5/10 日线">📈 主图放大K线 ↗</button>
            <button type="button" class="zbtn" data-close-basket="1">收起明细 ✕</button>
          </div>
        </div>
        <div class="v18-basket-grid">
          ${item.members.map(m => {
            const ma = m.ma || analyzeMaTouch([]);
            return `
              <div class="v18-bm-card ${ma.touch5 ? "bm-t5" : ma.touch10 ? "bm-t10" : ""}" data-open-code="${m.code}" title="点击打开 ${esc(m.name)} (${m.code}) 完整日K线与实时量价分时图">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <span style="font-weight:800;font-size:12px;color:var(--ink-1);">#${m.rank} ${esc(m.name)} <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);font-weight:600;">${m.code}</span></span>
                  <span class="v18-pct-pill ${m.pct >= 0 ? "up" : "dn"}" style="font-size:11.5px;padding:1px 6px;">${m.pct >= 0 ? "+" : ""}${m.pct.toFixed(2)}%</span>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--ink-3);margin:3px 0 5px;">
                  <span>${esc(m.concept)}</span>
                  <span style="font-family:var(--font-mono);font-weight:700;color:var(--ink-2);">${m.px > 0 ? m.px.toFixed(2) + "元 · " : ""}${esc(m.metric)}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <div class="v18-ma-tags">
                    <span class="v18-ma-tag ${ma.s5.cls}">${ma.s5.txt}</span>
                    <span class="v18-ma-tag ${ma.s10.cls}">${ma.s10.txt}</span>
                  </div>
                  <span style="font-size:9.2px;font-weight:800;color:var(--blue);white-space:nowrap;">K线/分时→</span>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  // --- Single Delegated Event Handler (Bound ONCE on #v18IndexHub!) ---
  function bindHubDelegationOnce(hub) {
    if (!hub || hub._lm18Delegated) return;
    hub._lm18Delegated = true;

    const handlePick = async (id) => {
      const def = INDEX_DEFS.find(d => d.id === id);
      if (!def) return;
      if (def.isBasket) {
        const heroTargetId = id === "syn_top_amt"
          ? (LM18.amtMode === "yesterday" ? "syn_top_amt_yday" : "syn_top_amt")
          : id;
        LM18.openBasketId = LM18.openBasketId === id ? "" : id;
        if (LM18.mode === "merge") {
          LM18.mode = "split";
          _renderIndexHubNow();
        }
        await switchHeroToIndex(heroTargetId);
        return;
      }
      await switchHeroToIndex(id);
    };

    hub.addEventListener("click", async (e) => {
      const t = e.target;
      const modeBtn = t.closest("[data-v18-mode]");
      if (modeBtn) {
        LM18.mode = modeBtn.dataset.v18Mode;
        LM18.collapsed = false;
        savePrefs({ mode: LM18.mode });
        _renderIndexHubNow();
        if (LM18.mode === "intraday") loadIntradayMinutes(false);
        return;
      }
      const catBtn = t.closest("[data-v18-cat]");
      if (catBtn) {
        LM18.cat = catBtn.dataset.v18Cat;
        _renderIndexHubNow();
        return;
      }
      const amtBtn = t.closest("[data-amt-mode]");
      if (amtBtn) {
        e.stopPropagation();
        LM18.amtMode = amtBtn.dataset.amtMode;
        savePrefs({ amtMode: LM18.amtMode });
        if (LM18.amtVariants[LM18.amtMode]) {
          LM18.dataMap.set("syn_top_amt", LM18.amtVariants[LM18.amtMode]);
        }
        if (LM18.activeHeroId === "syn_top_amt" || LM18.activeHeroId === "syn_top_amt_yday") {
          await switchHeroToIndex(LM18.amtMode === "yesterday" ? "syn_top_amt_yday" : "syn_top_amt");
        }
        _renderIndexHubNow();
        return;
      }
      if (t.closest("#btnV18Refresh")) {
        loadStandardIndices(true);
        loadSentimentBaskets(true);
        if (LM18.mode === "intraday") loadIntradayMinutes(true);
        return;
      }
      if (t.closest("#btnV18Collapse")) {
        LM18.collapsed = !LM18.collapsed;
        _renderIndexHubNow();
        return;
      }
      const mergeBtn = t.closest("[data-merge-id]");
      if (mergeBtn) {
        const id = mergeBtn.dataset.mergeId;
        if (LM18.mergeSet.has(id)) {
          if (LM18.mergeSet.size > 1) LM18.mergeSet.delete(id);
        } else {
          LM18.mergeSet.add(id);
        }
        _renderIndexHubNow();
        return;
      }
      const winBtn = t.closest("[data-merge-win]");
      if (winBtn) {
        LM18.mergeDays = +winBtn.dataset.mergeWin || 20;
        _renderIndexHubNow();
        return;
      }
      if (t.closest("[data-close-basket]")) {
        LM18.openBasketId = "";
        patchHubSelectionAndBasket();
        return;
      }
      const jumpBtn = t.closest("[data-jump-hero-basket]");
      if (jumpBtn) {
        await switchHeroToIndex(jumpBtn.dataset.jumpHeroBasket);
        document.getElementById("heroChartCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
      const card = t.closest("[data-idx-card]");
      if (card) {
        handlePick(card.dataset.idxCard);
        return;
      }
      const pickRow = t.closest("[data-pick-idx]");
      if (pickRow) {
        handlePick(pickRow.dataset.pickIdx);
      }
    });
  }

  function isCardInHero(id) {
    if (id === "syn_top_amt") {
      return LM18.activeHeroId === (LM18.amtMode === "yesterday" ? "syn_top_amt_yday" : "syn_top_amt");
    }
    return LM18.activeHeroId === id;
  }

  // Surgical O(12) in-place highlight + basket drawer patch — ZERO 12-SVG innerHTML rebuild!
  function patchHubSelectionAndBasket() {
    const hub = document.getElementById("v18IndexHub");
    if (!hub || LM18.collapsed || LM18.mode === "merge") return false;
    const cards = hub.querySelectorAll("[data-idx-card]");
    if (!cards.length) return false;
    cards.forEach(el => {
      const id = el.dataset.idxCard;
      const isHero = isCardInHero(id);
      const isOpenB = LM18.openBasketId === id;
      el.classList.toggle("is-selected", isHero || isOpenB);
      const footAct = el.querySelector(".v18-foot-act");
      if (footAct) {
        const isBasket = id === "syn_ths_hot" || id === "syn_top_amt";
        footAct.textContent = isBasket
          ? ((isHero ? "● 主图中 · " : "主图+") + (isOpenB ? "收起▴" : "明细▾"))
          : (isHero ? "● 主图中" : "主图 →");
      }
    });
    const host = hub.querySelector("#v18BasketHost");
    if (host) {
      const openBasketItem = LM18.openBasketId
        ? (LM18.openBasketId === "syn_top_amt" ? (LM18.amtVariants[LM18.amtMode] || LM18.dataMap.get("syn_top_amt")) : LM18.dataMap.get(LM18.openBasketId))
        : null;
      host.innerHTML = openBasketItem ? renderBasketDrawer(openBasketItem) : "";
    }
    return true;
  }

  // --- Coalesced Render Scheduler (merges rapid boot/fetch updates into 1 frame & skips hidden tabs!) ---
  let _hubRaf = 0;
  function renderIndexHub(immediate = false) {
    const lm = getLM();
    if (!immediate && lm?.ST?.activeTab && lm.ST.activeTab !== "p01") {
      LM18._dirtyHub = true;
      return;
    }
    if (immediate) {
      if (_hubRaf) { cancelAnimationFrame(_hubRaf); _hubRaf = 0; }
      _renderIndexHubNow();
      return;
    }
    if (_hubRaf) return;
    _hubRaf = requestAnimationFrame(() => {
      _hubRaf = 0;
      _renderIndexHubNow();
    });
  }

  // --- Actual DOM Render Function for #v18IndexHub ---
  function _renderIndexHubNow() {
    const hub = document.getElementById("v18IndexHub");
    if (!hub) return;
    LM18._dirtyHub = false;
    bindHubDelegationOnce(hub);

    const allItems = INDEX_DEFS.map(def => getViewItem(def));
    const touchCount = allItems.filter(it => it.ma?.anyTouch).length;
    const upCount = allItems.filter(it => it.livePct > 0).length;
    const divAlert = computeDivergenceAlert(allItems);
    const histMode = isHistoricalRecap();
    const histLbl = histMode ? `${LM18.recapYmd.slice(4, 6)}.${LM18.recapYmd.slice(6, 8)}` : "";

    const filtered = allItems.filter(it => {
      if (LM18.cat === "all") return true;
      if (LM18.cat === "touch") return it.ma?.anyTouch;
      return it.def.cat === LM18.cat;
    });

    const openBasketItem = LM18.openBasketId
      ? (LM18.openBasketId === "syn_top_amt" ? (LM18.amtVariants[LM18.amtMode] || LM18.dataMap.get("syn_top_amt")) : LM18.dataMap.get(LM18.openBasketId))
      : null;

    let bodyHtml = "";
    if (!LM18.collapsed) {
      if (LM18.mode === "merge") {
        bodyHtml = `<div id="v18MergeHost"></div>`;
      } else if (LM18.mode === "compact") {
        bodyHtml = `
          <div class="v19-compact-strip">
            ${allItems.map(it => {
              const up = it.livePct >= 0;
              const isHero = isCardInHero(it.def.id);
              const isOpenB = LM18.openBasketId === it.def.id;
              const ma = it.ma || analyzeMaTouch([]);
              const tCls = ma.touch5 ? "cs-t5" : (ma.touch10 ? "cs-t10" : "");
              const maShort = ma.touch5 ? "🔥触5日" : (ma.touch10 ? "🎯触10日" : (ma.gap5 != null ? `5日${ma.gap5 >= 0 ? "+" : ""}${ma.gap5.toFixed(1)}%` : "--"));
              return `
                <div class="v19-cs-chip ${up ? "is-up" : "is-dn"} ${tCls} ${isHero || isOpenB ? "is-selected" : ""}" data-idx-card="${it.def.id}" title="点击切入下方主图放大K线（热股/成交同步展开前十成分股）">
                  <div class="v19-cs-top">
                    <span class="v19-cs-name">${esc(it.def.name)}</span>
                    <span class="v19-cs-pct ${up ? "up" : "dn"}">${it.livePct >= 0 ? "+" : ""}${it.livePct.toFixed(2)}%</span>
                  </div>
                  <div class="v19-cs-sub">
                    <span>${it.def.isBasket ? `${it.redCnt ?? "-"}红/${it.greenCnt ?? "-"}绿` : (it.livePx > 0 ? it.livePx.toFixed(1) : "--")}</span>
                    <span style="font-weight:800;color:${ma.touch5 ? "#D97706" : ma.touch10 ? "#2563EB" : "var(--ink-2)"};">${maShort}</span>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
          <div id="v18BasketHost">${openBasketItem ? renderBasketDrawer(openBasketItem) : ""}</div>
        `;
      } else {
        // "split" (分开看·日K) OR "intraday" (盘中分时)
        const isIntra = LM18.mode === "intraday";
        bodyHtml = `
          <div class="v18-cat-bar">
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="v18-cat-btn ${LM18.cat === "all" ? "active" : ""}" data-v18-cat="all">全部全景 (${allItems.length})</button>
              <button type="button" class="v18-cat-btn ${LM18.cat === "core" ? "active" : ""}" data-v18-cat="core">核心宽基 (上证/深成/创业/科创50/科创综指)</button>
              <button type="button" class="v18-cat-btn ${LM18.cat === "equity" ? "active" : ""}" data-v18-cat="equity">权益风格 (国证A指/沪深300/中证1000/国证2000/北证50)</button>
              <button type="button" class="v18-cat-btn ${LM18.cat === "basket" ? "active" : ""}" data-v18-cat="basket">🔥 同花顺热股前十 &amp; 今/昨成交前十</button>
              <button type="button" class="v18-cat-btn ${LM18.cat === "touch" ? "active" : ""}" data-v18-cat="touch">🎯 仅看触及 5/10 日线 (${touchCount})</button>
            </div>
            <span style="font-size:10.5px;color:var(--ink-3);">${isIntra ? "全 12 锚实时分时轨迹（含热股/成交前十合成）· 点击卡片切入主图" : "点击任意卡片（含热股前十/昨今成交前十）→ 切入下方主图放大K线 + 展开前十个股"}</span>
          </div>

          <div class="v18-idx-grid">
            ${filtered.length ? filtered.map(it => {
              const up = it.livePct >= 0;
              const isHero = isCardInHero(it.def.id);
              const isOpenB = LM18.openBasketId === it.def.id;
              const isAmtCard = it.def.id === "syn_top_amt";
              const ma = it.ma || analyzeMaTouch([]);
              const touchCls = ma.touch5 ? "card-touch5" : (ma.touch10 ? "card-touch10" : "");
              const fmtMa = (v) => v == null ? "--" : (v >= 1000 ? Math.round(v) : v.toFixed(1));
              return `
                <div class="v18-idx-card ${up ? "is-up" : "is-dn"} ${touchCls} ${isHero || isOpenB ? "is-selected" : ""}" data-idx-card="${it.def.id}">
                  <div class="v18-card-top">
                    <div style="min-width:0;overflow:hidden;">
                      <div style="display:flex;align-items:center;gap:4px;overflow:hidden;">
                        <span class="v18-idx-name">${esc(it.def.name)}</span>
                        ${it.def.isBasket ? "" : `<span class="v18-idx-tag">${esc(it.def.tag)}</span>`}
                      </div>
                      <div class="v18-idx-px" style="white-space:nowrap;">
                        ${it.def.isBasket
                          ? `<span style="color:#E11D48;">${it.redCnt ?? "-"}红</span>/<span style="color:#059669;">${it.greenCnt ?? "-"}绿</span>`
                          : (it.livePx > 0 ? it.livePx.toFixed(2) : "--")}
                        ${ma.cum5 != null ? `<span class="v18-cum5">5日<b style="color:${ma.cum5 >= 0 ? "#E11D48" : "#059669"};">${ma.cum5 >= 0 ? "+" : ""}${ma.cum5.toFixed(1)}%</b></span>` : ""}
                      </div>
                    </div>
                    <div class="v18-pct-pill ${up ? "up" : "dn"}">
                      ${it.livePct >= 0 ? "+" : ""}${it.livePct.toFixed(2)}%
                    </div>
                  </div>

                  <div class="v18-ma-tags">
                    <span class="v18-ma-tag ${ma.s5.cls}">${ma.s5.txt}</span>
                    <span class="v18-ma-tag ${ma.s10.cls}">${ma.s10.txt}</span>
                  </div>

                  <div class="v18-k-wrap">
                    ${isIntra ? renderIntradayMiniSvg(it) : renderMiniIndexSvg(it)}
                  </div>

                  <div class="v18-card-foot" style="white-space:nowrap;gap:4px;">
                    ${isAmtCard ? `
                      <div class="v19-yday-seg" data-stop-card="1">
                        <button type="button" class="v19-yday-btn ${LM18.amtMode === "today" ? "active" : ""}" data-amt-mode="today">今前十</button>
                        <button type="button" class="v19-yday-btn ${LM18.amtMode === "yesterday" ? "active" : ""}" data-amt-mode="yesterday">昨前十</button>
                      </div>
                    ` : `
                      <span style="font-family:var(--font-mono);overflow:hidden;text-overflow:ellipsis;">
                        <i style="color:#D97706;font-style:normal;font-weight:800;">5日</i>${fmtMa(ma.ma5)}
                        · <i style="color:#2563EB;font-style:normal;font-weight:800;">10日</i>${fmtMa(ma.ma10)}
                      </span>
                    `}
                    <span class="v18-foot-act" style="flex-shrink:0;">
                      ${it.def.isBasket
                        ? (isHero ? "● 主图中 · " : "主图+") + (isOpenB ? "收起▴" : "明细▾")
                        : (isHero ? "● 主图中" : "主图 →")}
                    </span>
                  </div>
                </div>
              `;
            }).join("") : `<div style="grid-column:1/-1;padding:22px;text-align:center;color:var(--ink-3);font-size:12px;">当前全部指数暂未触发 5/10 日线精准触线，点击「全部全景」查看所有 12 个市场锚。</div>`}
          </div>

          <div id="v18BasketHost">${openBasketItem ? renderBasketDrawer(openBasketItem) : ""}</div>
        `;
      }
    }

    hub.innerHTML = `
      <div class="v18-hub-head">
        <div class="v18-hub-title">
          <span class="sig-dot" style="background:#E11D48;"></span>
          <span style="font-size:13.5px;font-weight:900;color:var(--ink-1);">全市场 12 指数 × 热股前十 × 今/昨成交前十 · MA5/MA10 看盘台</span>
          <span class="badge ${upCount >= 6 ? "b-err" : "b-ok"}">${upCount}/${allItems.length} 收红</span>
          ${touchCount ? `<span class="badge b-warn">🔥 ${touchCount} 触5/10日线</span>` : ""}
          ${histMode ? `<span class="v19-hist-pill">🕒 历史切片 ${histLbl}</span>` : ""}
        </div>
        <div class="v18-hub-actions">
          <div class="v18-mode-seg" role="tablist">
            <button type="button" class="v18-mode-btn ${LM18.mode === "compact" ? "active" : ""}" data-v18-mode="compact" title="单排紧凑条，首屏直见下方 160 日主图">紧凑条</button>
            <button type="button" class="v18-mode-btn ${LM18.mode === "split" ? "active" : ""}" data-v18-mode="split">分开看 · 日K</button>
            <button type="button" class="v18-mode-btn ${LM18.mode === "intraday" ? "active" : ""}" data-v18-mode="intraday">盘中分时</button>
            <button type="button" class="v18-mode-btn ${LM18.mode === "merge" ? "active" : ""}" data-v18-mode="merge">合并看 · 叠图</button>
          </div>
          <button type="button" class="zbtn" id="btnV18Refresh" title="强制刷新全部12个指数与热股/成交前十">↻ 刷新</button>
          <button type="button" class="zbtn" id="btnV18Collapse">${LM18.collapsed ? "展开 ▾" : "收起 ▴"}</button>
        </div>
      </div>

      ${divAlert && !LM18.collapsed ? `<div class="v19-div-alert ${divAlert.cls}">${divAlert.html}</div>` : ""}

      ${bodyHtml}
    `;

    if (!LM18.collapsed && LM18.mode === "merge") {
      const host = hub.querySelector("#v18MergeHost");
      if (host) renderMergedComparison(host);
    }
  }

  // --- Switch Main Hero Interactive K-Line to ANY Standard Index OR Synthesized Basket (同花顺热股前十 / 今成交前十 / 昨成交前十) ---
  async function switchHeroToIndex(id) {
    const lm = getLM();
    // Handle the 3 Synthesized Basket K-Lines in the Big Hero Chart!
    if (id === "syn_ths_hot" || id === "syn_top_amt" || id === "syn_top_amt_yday") {
      LM18.activeHeroId = id;
      if (id === "syn_top_amt") {
        LM18.amtMode = "today";
        if (LM18.amtVariants.today) LM18.dataMap.set("syn_top_amt", LM18.amtVariants.today);
      } else if (id === "syn_top_amt_yday") {
        LM18.amtMode = "yesterday";
        if (LM18.amtVariants.yesterday) LM18.dataMap.set("syn_top_amt", LM18.amtVariants.yesterday);
      }
      savePrefs({ activeHeroId: id, amtMode: LM18.amtMode });
      if (!patchHubSelectionAndBasket()) renderIndexHub(true);
      syncHeroSwitcherPills();

      const item = id === "syn_ths_hot"
        ? LM18.dataMap.get("syn_ths_hot")
        : (id === "syn_top_amt_yday" ? (LM18.amtVariants.yesterday || LM18.dataMap.get("syn_top_amt")) : (LM18.amtVariants.today || LM18.dataMap.get("syn_top_amt")));
      const heroName = id === "syn_ths_hot" ? "同花顺热股前十" : (id === "syn_top_amt_yday" ? "昨成交前十·今溢价" : "今成交前十中军");
      if (item?.bars?.length >= 4) {
        lm?.setHeroIndex?.({ id, name: heroName, bars: item.bars });
      } else if (!LM18.basketsLoaded && !LM18.basketsLoading) {
        await loadSentimentBaskets(false);
      }
      return;
    }

    const def = INDEX_DEFS.find(d => d.id === id && !d.isBasket);
    if (!def) return;
    LM18.activeHeroId = id;
    savePrefs({ activeHeroId: id });
    if (!patchHubSelectionAndBasket()) renderIndexHub(true);
    syncHeroSwitcherPills();

    if (id === "sh000001") {
      lm?.setHeroIndex?.({ id, name: def.name, bars: null });
      return;
    }
    const cur = LM18.dataMap.get(id);
    if (cur?.bars?.length >= 120) {
      lm?.setHeroIndex?.({ id, name: def.name, bars: cur.bars });
      return;
    }
    if (cur?.bars?.length) {
      lm?.setHeroIndex?.({ id, name: def.name, bars: cur.bars });
    }
    const full160 = await fetchSinaDailyBySym(def.sym, 160, 6000);
    if (full160.length >= 20) {
      if (cur) { cur.bars = full160; cur.ma = analyzeMaTouch(full160); }
      if (LM18.activeHeroId === id) {
        lm?.setHeroIndex?.({ id, name: def.name, bars: full160 });
      }
      renderIndexHub();
    }
  }

  function syncHeroSwitcherPills() {
    const bar = document.getElementById("heroIdxSwitcher");
    if (!bar) return;
    bar.querySelectorAll("[data-hero-idx]").forEach(b => {
      b.classList.toggle("active", b.dataset.heroIdx === LM18.activeHeroId);
    });
  }

  function mountHeroIndexSwitcher() {
    const bar = document.getElementById("heroIdxSwitcher");
    if (!bar) return;
    const picks = [
      ...INDEX_DEFS.filter(d => !d.isBasket).map(d => ({ id: d.id, name: d.name })),
      { id: "syn_ths_hot", name: "🔥 同花顺热股前十" },
      { id: "syn_top_amt", name: "💰 今成交前十" },
      { id: "syn_top_amt_yday", name: "⏳ 昨成交前十" }
    ];
    bar.innerHTML = picks.map(d =>
      `<button type="button" class="v18-hidx-btn ${LM18.activeHeroId === d.id ? "active" : ""}" data-hero-idx="${d.id}">${esc(d.name)}</button>`
    ).join("");
    bar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-hero-idx]");
      if (btn) switchHeroToIndex(btn.dataset.heroIdx);
    });
  }

  // =========================================================================
  // IN-APP VERSION CHANGELOG MODAL (明确展示「本次更新了什么」)
  // =========================================================================
  function openChangelogModal() {
    try { localStorage.setItem(SEEN_KEY, VERSION); } catch {}
    document.getElementById("v18NewDot")?.remove();

    let modal = document.getElementById("v18ChangelogModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "v18ChangelogModal";
      modal.className = "v18-modal-backdrop";
      modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.classList.remove("open");
      });
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="v18-modal-card" role="dialog" aria-label="龙脉版本更新日志">
        <div class="v18-modal-head">
          <div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="badge b-err" style="font-size:11px;">当前版本 ${VERSION}</span>
              <span style="font-size:15px;font-weight:900;color:var(--ink-1);">龙脉 LongMai · 更新日志与新功能导览</span>
            </div>
            <div style="font-size:11px;color:var(--ink-3);margin-top:3px;">每次发版均会同步更新此清单，点击下方快捷按钮直接体验</div>
          </div>
          <button type="button" class="zbtn" id="btnCloseV18Log">关闭 ✕</button>
        </div>

        <div class="v18-log-body">
          <div class="v18-log-ver current">
            <div class="v18-log-vh">
              <b>${VERSION}（最新）· 极简职业作战版 · 全站大瘦身（删 12 个冗余文件 / 砍 ~5,600 行代码）</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>7 Tab → 4 大作战区</b>：重构为 <code>01 市场总览</code> / <code>02 龙头周期</code> / <code>03 异动雷达</code> / <code>04 明日预案（含竞价 · PK · ≥20亿趋势中军）</code>；外围美股 K 线升级为顶栏与首页一键滑出的独立抽屉，手机端底部导航解放为宽松 4 键。</li>
              <li><b>首页主图 K 线拉满 100% 全宽</b>：移除主图右侧 336px 冗余仪表副栏（含拍脑袋模拟溢价公式与点1灰条）、7日卡片带、本机 DeepSeek 报错框与历史相似日卡，160日指数/热股/成交前排 K 线柱子更舒展、涨跌幅标更清晰。</li>
              <li><b>个股抽屉 &amp; 左侧自选盯盘池大提效</b>：删掉抽屉假打分条与永久 0/10 红线噪音，龙虎榜与黑天鹅公告直接上移一屏；侧边栏底栏压成紧凑 2 行，自选盯盘高度自动铺满剩余空间（一屏直看 8–10 只）。</li>
              <li><b>龙头周期 &amp; 异动雷达零噪点</b>：原样保留「周期龙再龙」经典红底阶梯×森林绿视觉，砍掉旧 3 套重复天梯/5日折线/炸板条/板块卡片/可转债与无涨跌幅的断板左表；异动雷达砍掉笨重展开卡片视图，0 只停牌时自动收为单行状态条。</li>
              <li><b>底层再提速</b>：删除全局 <code>pointerdown</code> 水波纹强制回流引擎、停止盘中哨兵默认 60s 后台静默扫盘（改为手动点铃铛或主动开启自动盯盘）、停复牌按需拉取，并彻底清除 12 个废弃 JS/CSS 外链文件。</li>
            </ul>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
              <button type="button" class="zbtn on" data-v18-jump="cycle">查看周期龙再龙 →</button>
              <button type="button" class="zbtn" data-v18-jump="hero-hot">100% 全宽主图看热股前十 →</button>
            </div>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v19.3 · 全站识别「昨断今反 / N天M板」反包妖股（如 四川长虹 🟠 反·4天3板）</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>精准识别「昨断今反」与所有「N天M板」</b>：结合接口统计与近 10 日涨停历史池交叉验证，昨天断板今天反包自动标 <b><code>反·4天3板</code></b> / <b><code>反·3天2板</code></b>，隔日多板活口标 <b><code>5天3板</code></b>，连板二波标 <b><code>2B·5天4板</code></b>，再也不会埋没在普通首板堆里！</li>
              <li><b>发酵时间轴升级 4 档筛选与三色分层</b>：新增 <b><code>🟠 反包/多板</code></b> 一键筛选，每个时段同步统计「连板 / 反包 / 首板」，橙金高亮卡片一眼直锁反包核心。</li>
            </ul>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v19.2 · 全站底层性能架构重构（点击零卡顿 · 切页毫秒级响应）</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>按需脏标签懒渲染架构</b>：首屏启动与日期切换仅渲染当前可见 Tab，不再同步构建隐藏 Tab 的数千个 DOM/SVG 节点；重复切换 Tab 02/03/05 不再整页销毁重建，彻底消除 200~385ms 切页冻结。</li>
              <li><b>12 指数看盘台局部补丁 + 单事件委托 + rAF 合并</b>：点击切换任意指数或热股/成交前十时，不再重绘全部 12 张 SVG 小图，仅毫秒级原地更新高亮与明细区。</li>
              <li><b>清除全局子树 MutationObserver 风暴 &amp; O(1) 悬停预索引</b>：修复 Tab 03 鼠标滑动一次触发 30 次全页 DOM 扫描的暗病；预索引表格列与个股轨迹，鼠标滑动丝滑跟手。</li>
              <li><b>CSS 渲染隔离 &amp; 零阻塞加载</b>：移除全局 <code>backdrop-filter</code> 与 280ms 整页位移动画，全卡片启用 <code>contain: layout style</code> + 表格行 <code>content-visibility: auto</code>；Google Fonts 改为异步加载，国内网络首屏不阻塞；后台定时器与 174KB 快照序列化改为静默空闲执行。</li>
            </ul>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v19.1 · 全市场任意个股点开直看日K+分时 × 热股/昨今成交前十同步接入主图大K线</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>全站任意标的 100% 可点开看「日K + 实时量价分时」</b>：彻底打通同花顺热股前十（如九阳股份、华胜天成）、今/昨成交前十、历史连板与自选股点击链路；同步接入主图大 K 线（60 交易日合成）与盘中分时。</li>
              <li><b>保留 Tab 03「周期龙再龙」经典高对比视觉</b>：实心深红 45° 连板阶梯 × 森林绿断板柱 × 清爽黑框聚焦。</li>
            </ul>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v19.0 · 数据硬核修复 × 昨成交前十溢价 × 抽屉自动红色板标</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>修复 2 处真实行情 Bug</b>：校准两市历史成交额至真实 1.6~2.3 万亿、清除 501 报错、左侧自选池实时显示真名/涨跌幅/10字战术备忘；抽屉 K 线新增自动红色「板」标与键盘 <code>←/→/S</code> 极速复盘。</li>
            </ul>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v18.0 · 全市场 12 大指数全景看盘框 × 主图 K 线振幅重构 × MA5/MA10 触线标注</b>
              <span>2026-12-01</span>
            </div>
            <ul>
              <li>集成上证、深证成指、创业板指、科创50、科创综指、国证A指、沪深300、中证1000、国证2000、北证50，以及实时合成「同花顺热股前十」「成交额前十中军」等权指数；分开看/合并看切换；主图 72% 紧凑蜡烛 + 直接涨跌幅标签。</li>
            </ul>
          </div>

          <div class="v18-log-ver">
            <div class="v18-log-vh">
              <b>v17.0 · 复活 5 条实时行情通道 × 3日异动滚出日历 × 看盘吧Pro题材串连</b>
              <span>2026-12-01</span>
            </div>
            <ul>
              <li>全线复活 Tab 01 情绪风格路由条、黄白线同图、7×24 电报、可转债 T+0 榜、趋势 A–C 容量雷达；新增 9:25 题材竞价竞速榜与 3 日异动滚出日历。</li>
            </ul>
          </div>
        </div>
      </div>
    `;

    modal.classList.add("open");
    modal.querySelector("#btnCloseV18Log")?.addEventListener("click", () => modal.classList.remove("open"));
    modal.querySelectorAll("[data-v18-jump]").forEach(btn => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.v18Jump;
        modal.classList.remove("open");
        const lm = getLM();
        if (act === "cycle") {
          lm?.switchTab?.("p03");
          setTimeout(() => document.querySelector('#p03SubNav [data-p03-sub="ladder"]')?.click(), 80);
        } else if (act === "hero-hot" || act === "hero-yday") {
          lm?.switchTab?.("p01");
          const hid = act === "hero-hot" ? "syn_ths_hot" : "syn_top_amt_yday";
          switchHeroToIndex(hid);
          document.getElementById("heroChartCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (act === "hub-compact" || act === "hub-intraday" || act === "hub-split" || act === "hub-merge") {
          lm?.switchTab?.("p01");
          LM18.collapsed = false;
          LM18.mode = act.replace("hub-", "");
          savePrefs({ mode: LM18.mode });
          renderIndexHub(true);
          if (LM18.mode === "intraday") loadIntradayMinutes(false);
          document.getElementById("v18IndexHub")?.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (act === "hub-yday") {
          lm?.switchTab?.("p01");
          LM18.collapsed = false;
          LM18.mode = "split";
          LM18.amtMode = "yesterday";
          LM18.openBasketId = "syn_top_amt";
          savePrefs({ mode: "split", amtMode: "yesterday" });
          if (LM18.amtVariants.yesterday) LM18.dataMap.set("syn_top_amt", LM18.amtVariants.yesterday);
          renderIndexHub(true);
          document.getElementById("v18IndexHub")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });
  }

  function wireVersionBadge() {
    const btn = document.getElementById("btnVersionLog");
    if (!btn) return;
    let seen = "";
    try { seen = localStorage.getItem(SEEN_KEY) || ""; } catch {}
    if (seen === VERSION) {
      document.getElementById("v18NewDot")?.remove();
    }
    btn.addEventListener("click", openChangelogModal);
  }

  // --- Listen to Global Historical Recap Date Selection ---
  window.addEventListener("longmai:recap-date", (e) => {
    const ymd = String(e?.detail || "");
    if (ymd && ymd !== LM18.recapYmd) {
      LM18.recapYmd = ymd;
      renderIndexHub();
    }
  });

  function onTabActivated(tabId) {
    if (tabId === "p01" && LM18._dirtyHub) {
      renderIndexHub(true);
    }
  }

  // --- Boot ---
  function bootV18() {
    wireVersionBadge();
    mountHeroIndexSwitcher();
    renderIndexHub(true);

    setTimeout(async () => {
      await loadStandardIndices(false);
      await loadSentimentBaskets(false);
      if (LM18.activeHeroId && LM18.activeHeroId !== "sh000001") {
        switchHeroToIndex(LM18.activeHeroId);
      }
    }, 1500);
  }

  window.LM18 = {
    state: LM18,
    renderIndexHub,
    onTabActivated,
    loadStandardIndices,
    loadSentimentBaskets,
    loadIntradayMinutes,
    switchHeroToIndex,
    openChangelogModal,
    analyzeMaTouch
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootV18);
  } else {
    bootV18();
  }
})();
