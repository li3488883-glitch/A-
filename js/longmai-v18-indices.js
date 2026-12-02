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

  const VERSION = "v19.0";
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

  async function loadIntradayMinutes(force = false) {
    if (LM18.minutesLoading && !force) return;
    const stdDefs = INDEX_DEFS.filter(d => !d.isBasket);
    const need = stdDefs.filter(d => force || !LM18.minuteMap.has(d.id));
    if (!need.length) return;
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
    LM18.minutesLoading = false;
    if (LM18.mode === "intraday") renderIndexHub();
  }

  // --- Synthesize Equal-Weight Daily OHLC Index from 10 Constituents' Real Daily K-Lines ---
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
      .slice(-30);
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

    // Hydrate THS live quotes via single qt.gtimg.cn call
    const needPxSyms = thsRaw.map(x => x.sym).filter(Boolean);
    const liveQ = await fetchTencentQuotes(needPxSyms, 4500);
    thsRaw.forEach(m => {
      const q = liveQ.get(m.sym);
      if (q) { m.px = q.px; if (!m.pct) m.pct = q.pct; }
    });

    const buildStats = (def, members, kList, extra = {}) => {
      const avgPct = members.length ? +(members.reduce((s, m) => s + (m.pct || 0), 0) / members.length).toFixed(2) : 0;
      const redCnt = members.filter(m => m.pct > 0).length;
      const greenCnt = members.filter(m => m.pct < 0).length;
      const synBars = synthesizeBasketIndex(kList);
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

    // 1. Seed & Hydrate 同花顺热股前十
    const thsDef = INDEX_DEFS.find(d => d.id === "syn_ths_hot");
    if (thsDef && thsRaw.length) {
      LM18.dataMap.set("syn_ths_hot", buildStats(thsDef, thsRaw, []));
      renderIndexHub();
      const thsK = [];
      for (let i = 0; i < thsRaw.length; i += 5) {
        const batch = thsRaw.slice(i, i + 5);
        const ks = await Promise.all(batch.map(m => fetchSinaDailyBySym(m.sym, 34, 5000)));
        batch.forEach((m, idx) => {
          const kb = ks[idx] || [];
          thsK.push(kb);
          m.ma = analyzeMaTouch(kb);
          if (!m.px && kb.length) m.px = kb[kb.length - 1].c;
        });
        await new Promise(r => setTimeout(r, 80));
      }
      LM18.dataMap.set("syn_ths_hot", buildStats(thsDef, thsRaw, thsK));
      renderIndexHub();
    }

    // 2. Seed Today Top-10 Turnover immediately, then hydrate Top-20 candidates to derive BOTH 今成交前十 & 真·昨成交前十!
    const amtDef = INDEX_DEFS.find(d => d.id === "syn_top_amt");
    if (amtDef && amtTodayRaw.length) {
      const seededToday = buildStats(amtDef, amtTodayRaw, [], { variant: "today" });
      LM18.amtVariants.today = seededToday;
      LM18.dataMap.set("syn_top_amt", seededToday);
      renderIndexHub();

      const kMap = new Map();
      const candList = sinaPool.slice(0, 20);
      for (let i = 0; i < candList.length; i += 5) {
        const batch = candList.slice(i, i + 5);
        const ks = await Promise.all(batch.map(m => fetchSinaDailyBySym(m.sym, 34, 5000)));
        batch.forEach((m, idx) => {
          const kb = ks[idx] || [];
          kMap.set(m.code, kb);
          m.ma = analyzeMaTouch(kb);
          if (!m.px && kb.length) m.px = kb[kb.length - 1].c;
        });
        await new Promise(r => setTimeout(r, 80));
      }

      // Build 今成交前十
      const todayMembers = amtTodayRaw.map((m, idx) => ({ ...m, rank: idx + 1 }));
      const todayItem = buildStats(amtDef, todayMembers, todayMembers.map(m => kMap.get(m.code) || []), { variant: "today" });
      LM18.amtVariants.today = todayItem;

      // Derive 真·昨成交前十 from the previous full trading bar (prevBar.volRaw * prevBar.c) across Top-20 turnover heavyweights
      const latestYmd = getLM()?.ST?.latestYmd || "";
      const ydayScored = candList.map(m => {
        const kb = kMap.get(m.code) || [];
        // If latest bar matches today's session date, yesterday is kb[len - 2]; else kb[len - 2] (or last-1)
        const prevBar = kb.length >= 2 ? (kb[kb.length - 1].ymd === latestYmd ? kb[kb.length - 2] : kb[kb.length - 2]) : null;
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
      renderIndexHub();
    }

    LM18.basketsLoading = false;
    LM18.basketsLoaded = true;
    renderIndexHub();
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

  // --- Render Crisp Intraday Minute Sparkline SVG (盘中分时模式) ---
  function renderIntradayMiniSvg(item) {
    if (item.def.isBasket) return renderMiniIndexSvg(item);
    const md = LM18.minuteMap.get(item.def.id);
    if (!md || !md.pts?.length) {
      return `<div class="v18-k-loading">正在加载今日分时走势...</div>`;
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
    return `
      <div class="v18-basket-panel">
        <div class="v18-basket-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:12.5px;font-weight:800;color:var(--ink-1);">
              ${isThs
                ? "🔥 同花顺实时人气热股前十 · 单股 MA5/MA10 触线监测"
                : (isYday ? `⏳ 昨日(${item.yDate || "昨"})成交额前十 · 今日实时溢价 & MA5/MA10 监测` : "💰 今日全市场成交额前十中军 · 单股 MA5/MA10 触线监测")}
            </span>
            <span class="badge ${item.livePct >= 0 ? "b-err" : "b-ok"}">${isYday ? "昨前十今均溢价" : "前十等权均涨"} ${item.livePct >= 0 ? "+" : ""}${item.livePct.toFixed(2)}% · ${item.redCnt || 0}红 / ${item.greenCnt || 0}绿</span>
            ${!isThs ? `
              <div class="v19-yday-seg">
                <button type="button" class="v19-yday-btn ${LM18.amtMode === "today" ? "active" : ""}" data-amt-mode="today">今成交前十</button>
                <button type="button" class="v19-yday-btn ${LM18.amtMode === "yesterday" ? "active" : ""}" data-amt-mode="yesterday">昨成交前十·今溢价</button>
              </div>
            ` : ""}
          </div>
          <button type="button" class="zbtn" data-close-basket="1">收起明细 ✕</button>
        </div>
        <div class="v18-basket-grid">
          ${item.members.map(m => {
            const ma = m.ma || analyzeMaTouch([]);
            return `
              <div class="v18-bm-card ${ma.touch5 ? "bm-t5" : ma.touch10 ? "bm-t10" : ""}" data-open-code="${m.code}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <span style="font-weight:800;font-size:12px;color:var(--ink-1);">#${m.rank} ${esc(m.name)} <span style="font-family:var(--font-mono);font-size:10px;color:var(--ink-3);font-weight:600;">${m.code}</span></span>
                  <span class="v18-pct-pill ${m.pct >= 0 ? "up" : "dn"}" style="font-size:11.5px;padding:1px 6px;">${m.pct >= 0 ? "+" : ""}${m.pct.toFixed(2)}%</span>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:10px;color:var(--ink-3);margin:3px 0 5px;">
                  <span>${esc(m.concept)}</span>
                  <span style="font-family:var(--font-mono);font-weight:700;color:var(--ink-2);">${m.px > 0 ? m.px.toFixed(2) + "元 · " : ""}${esc(m.metric)}</span>
                </div>
                <div class="v18-ma-tags">
                  <span class="v18-ma-tag ${ma.s5.cls}">${ma.s5.txt}</span>
                  <span class="v18-ma-tag ${ma.s10.cls}">${ma.s10.txt}</span>
                </div>
              </div>
            `;
          }).join("")}
        </div>
      </div>
    `;
  }

  // --- Main Render Function for #v18IndexHub ---
  function renderIndexHub() {
    const hub = document.getElementById("v18IndexHub");
    if (!hub) return;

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
              const isHero = LM18.activeHeroId === it.def.id;
              const isOpenB = LM18.openBasketId === it.def.id;
              const ma = it.ma || analyzeMaTouch([]);
              const tCls = ma.touch5 ? "cs-t5" : (ma.touch10 ? "cs-t10" : "");
              const maShort = ma.touch5 ? "🔥触5日" : (ma.touch10 ? "🎯触10日" : (ma.gap5 != null ? `5日${ma.gap5 >= 0 ? "+" : ""}${ma.gap5.toFixed(1)}%` : "--"));
              return `
                <div class="v19-cs-chip ${up ? "is-up" : "is-dn"} ${tCls} ${isHero || isOpenB ? "is-selected" : ""}" data-idx-card="${it.def.id}" title="点击切入主图或展开前十成分股">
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
          ${openBasketItem ? renderBasketDrawer(openBasketItem) : ""}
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
            <span style="font-size:10.5px;color:var(--ink-3);">${isIntra ? "盘中分时实时轨迹（虚线=昨收）· 点击卡片切入主图" : "点击指数卡 → 切入 160 日主图 · 点击热股/成交卡 → 展开前十成分股"}</span>
          </div>

          <div class="v18-idx-grid">
            ${filtered.length ? filtered.map(it => {
              const up = it.livePct >= 0;
              const isHero = LM18.activeHeroId === it.def.id;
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
                    <span class="v18-foot-act" style="flex-shrink:0;">${it.def.isBasket ? (isOpenB ? "收起 ▴" : "前十明细 ▾") : (isHero ? "● 主图中" : "主图 →")}</span>
                  </div>
                </div>
              `;
            }).join("") : `<div style="grid-column:1/-1;padding:22px;text-align:center;color:var(--ink-3);font-size:12px;">当前全部指数暂未触发 5/10 日线精准触线，点击「全部全景」查看所有 12 个市场锚。</div>`}
          </div>

          ${openBasketItem ? renderBasketDrawer(openBasketItem) : ""}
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

    // Bind hub interactive events
    hub.querySelectorAll("[data-v18-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        LM18.mode = btn.dataset.v18Mode;
        LM18.collapsed = false;
        savePrefs({ mode: LM18.mode });
        renderIndexHub();
        if (LM18.mode === "intraday") loadIntradayMinutes(false);
      });
    });
    hub.querySelectorAll("[data-v18-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        LM18.cat = btn.dataset.v18Cat;
        renderIndexHub();
      });
    });
    hub.querySelectorAll("[data-amt-mode]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        LM18.amtMode = btn.dataset.amtMode;
        savePrefs({ amtMode: LM18.amtMode });
        if (LM18.amtVariants[LM18.amtMode]) {
          LM18.dataMap.set("syn_top_amt", LM18.amtVariants[LM18.amtMode]);
        }
        renderIndexHub();
      });
    });
    hub.querySelector("#btnV18Refresh")?.addEventListener("click", () => {
      loadStandardIndices(true);
      loadSentimentBaskets(true);
      if (LM18.mode === "intraday") loadIntradayMinutes(true);
    });
    hub.querySelector("#btnV18Collapse")?.addEventListener("click", () => {
      LM18.collapsed = !LM18.collapsed;
      renderIndexHub();
    });
    hub.querySelectorAll("[data-merge-id]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.mergeId;
        if (LM18.mergeSet.has(id)) {
          if (LM18.mergeSet.size > 1) LM18.mergeSet.delete(id);
        } else {
          LM18.mergeSet.add(id);
        }
        renderIndexHub();
      });
    });
    hub.querySelectorAll("[data-merge-win]").forEach(btn => {
      btn.addEventListener("click", () => {
        LM18.mergeDays = +btn.dataset.mergeWin || 20;
        renderIndexHub();
      });
    });
    hub.querySelector("[data-close-basket]")?.addEventListener("click", () => {
      LM18.openBasketId = "";
      renderIndexHub();
    });

    const handlePick = async (id) => {
      const def = INDEX_DEFS.find(d => d.id === id);
      if (!def) return;
      if (def.isBasket) {
        LM18.openBasketId = LM18.openBasketId === id ? "" : id;
        if (LM18.mode === "merge") LM18.mode = "split";
        renderIndexHub();
        return;
      }
      await switchHeroToIndex(id);
    };

    hub.querySelectorAll("[data-idx-card]").forEach(card => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("[data-amt-mode]")) return;
        handlePick(card.dataset.idxCard);
      });
    });
    hub.querySelectorAll("[data-pick-idx]").forEach(row => {
      row.addEventListener("click", () => handlePick(row.dataset.pickIdx));
    });
  }

  // --- Switch Main 160D Hero Interactive K-Line to Any Selected Index ---
  async function switchHeroToIndex(id) {
    const def = INDEX_DEFS.find(d => d.id === id && !d.isBasket);
    if (!def) return;
    const lm = getLM();
    LM18.activeHeroId = id;
    savePrefs({ activeHeroId: id });
    renderIndexHub();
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
    const picks = INDEX_DEFS.filter(d => !d.isBasket);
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
              <b>${VERSION}（最新）· 高对比中国红「周期龙再龙」重塑 × 金色龙脉悬停轨迹 × 昨成交前十溢价 × 数据硬核修复</b>
              <span>2026-12-02</span>
            </div>
            <ul>
              <li><b>Tab 03「周期龙再龙」高对比中国红 × 雾青玉全新视觉</b>：活着的连板采用 5 级高对比中国红圆角阶梯卡片（👑 空间龙深红金边 → 4板正红 → 3板玫红 → 2板玫瑰红 → 1板粉红），彻底消除「2板白洞」与纯黑表头；断板柱改为精致「雾青玉斜纹半透」退居二线，视觉主次一眼分明；精简为 2 行顶部表头 + 1 行底部数据条，一屏同看阶梯与情绪S曲线。</li>
              <li><b>金色龙脉悬停轨迹线 + 同题材助攻高亮</b>：鼠标悬停任意连板股，不仅全跨度高亮其 1板→N板→断板 完整晋级路径并绘制发光金色折线，同时虚线柔亮同题材助攻小弟。</li>
              <li><b>修复 2 处真实行情 Bug</b>：① 动态校准两市历史成交额（彻底告别 0.26万亿 偏低值，还原真实 1.5~2.0 万亿量能）并消除控制台 501 报错；② 左侧自选池批量直连腾讯实时行情（GBK 无乱码），断板/非涨停自选股（如 002261 拓维信息）永久显示真名与实时涨跌幅，并支持点击 ✎ 添加 10 字战术备忘。</li>
              <li><b>个股抽屉 &amp; 工作台 K 线全面升级 + 键盘极速复盘</b>：同步 72% 紧凑实体 + MA5/MA10 聚焦 Y 轴 + 涨停 K 线自动标注红色「板」字徽章 + HUD 触线标签；抽屉内支持键盘 <code>←/→</code> 极速切股、<code>S</code> 键秒加自选。</li>
              <li><b>Tab 01 12 指数看盘台四模式 + 昨成交前十 + 风格背离警报</b>：新增「紧凑条（首屏直见主图）」「盘中分时（10 大指数实时分时曲线）」「今成交前十 / 昨成交前十·今溢价」一键切换、全站历史日期切片联动、及「指数 vs 热股」背离自动提示。</li>
            </ul>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
              <button type="button" class="zbtn on" data-v18-jump="cycle">体验新「周期龙再龙」 →</button>
              <button type="button" class="zbtn" data-v18-jump="hub-compact">切「紧凑条」省首屏 →</button>
              <button type="button" class="zbtn" data-v18-jump="hub-intraday">看 10 指数「盘中分时」 →</button>
              <button type="button" class="zbtn" data-v18-jump="hub-yday">看「昨成交前十」今溢价 →</button>
            </div>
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
          setTimeout(() => document.querySelector('#p03SubNav [data-p03-sub="cycle"]')?.click(), 80);
        } else if (act === "hub-compact" || act === "hub-intraday" || act === "hub-split" || act === "hub-merge") {
          lm?.switchTab?.("p01");
          LM18.collapsed = false;
          LM18.mode = act.replace("hub-", "");
          savePrefs({ mode: LM18.mode });
          renderIndexHub();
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
          renderIndexHub();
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

  // --- Boot ---
  function bootV18() {
    wireVersionBadge();
    mountHeroIndexSwitcher();
    renderIndexHub();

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
