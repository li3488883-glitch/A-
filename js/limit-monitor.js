(() => {
  "use strict";

  const TOPIC_HOME = "https://quote.eastmoney.com/ztb/";
  const FLOW_HOME = "https://data.eastmoney.com/bkzj/hy.html";
  const POOL_PAGE_SIZE = 250;
  const NEAR_LIMIT_PCT = 0.5;
  const NEAR_PAGE_SIZE = 20;
  const NEAR_PAGE_COUNT = 3;
  const POOLS = {
    zt: ["getTopicZTPool", "lbc:desc"],
    zb: ["getTopicZBPool", "fbt:asc"],
    dt: ["getTopicDTPool", "fund:asc"],
    yesterday: ["getYesterdayZTPool", "zs:desc"],
    strong: ["getTopicQSPool", "zdp:desc"],
  };
  const VIEWS = [
    ["leaders", "涨停龙头"], ["auction", "竞价涨停"], ["zt", "封板"],
    ["near", "接近涨停"], ["zb", "炸板"], ["yesterday", "昨日涨停"], ["dt", "跌停"],
    ["multi", "多板个股"], ["ladder", "连板天梯"], ["promotion", "晋级统计"], ["rotation", "板块轮动"],
  ];
  const QUOTE_PATH = "/api/qt/clist/get";
  const STOCK_MARKETS = "m:0+t:6+f:!2,m:0+t:80+f:!2,m:1+t:2+f:!2,m:1+t:23+f:!2,m:0+t:81+s:262144+f:!2";
  const BX_TIME = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const mounted = new WeakSet();

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function link(label, href) {
    const anchor = node("a", label);
    anchor.href = href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  }

  function number(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  function fixed(value, digits = 2) {
    return number(value) === null ? "—" : value.toFixed(digits);
  }

  function percentage(value, digits = 2) {
    if (number(value) === null) return "—";
    return node("span", `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`, value > 0 ? "lm-limit-up" : value < 0 ? "lm-limit-down" : "");
  }

  function yuan(value, signed = false) {
    if (number(value) === null) return "—";
    const text = `${signed && value > 0 ? "+" : ""}${(value / 1e8).toFixed(2)} 亿`;
    return signed ? node("span", text, value > 0 ? "lm-limit-up" : value < 0 ? "lm-limit-down" : "") : text;
  }

  function dateLabel(ymd) {
    return ymd ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}` : "—";
  }

  function poolTime(value) {
    if (!Number.isInteger(value) || value <= 0) return "—";
    return String(value).padStart(6, "0").match(/\d{2}/g).join(":");
  }

  function stockLink(row) {
    const display = `${row.n || row.c} ${row.c}`;
    if (!/^\d{6}$/.test(row.c)) return display;
    const prefix = row.c.startsWith("6") ? "sh" : /^(?:[48]|92)/.test(row.c) ? "bj" : "sz";
    return link(display, `https://quote.eastmoney.com/${prefix}${row.c}.html`);
  }

  function table(title, columns, rows) {
    const container = node("div", undefined, "lm-limit-table");
    container.tabIndex = 0;
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", title);
    const grid = node("table");
    grid.setAttribute("aria-label", title);
    const head = grid.createTHead().insertRow();
    columns.forEach(label => {
      const heading = node("th", label);
      heading.scope = "col";
      head.append(heading);
    });
    const body = grid.createTBody();
    rows.forEach(values => {
      const row = body.insertRow();
      values.forEach(value => {
        const cell = row.insertCell();
        if (value instanceof Node) cell.append(value);
        else cell.textContent = value ?? "—";
      });
    });
    container.append(grid);
    return container;
  }

  function poolColumns(variant) {
    if (variant === "dt") return ["个股", "涨跌幅", "现价", "成交额", "封单额", "连续跌停", "最后封板", "开板次数", "行业"];
    if (variant === "zb") return ["个股", "涨跌幅", "现价", "成交额", "涨停价", "首次触板", "开板次数", "行业"];
    return ["个股", "涨跌幅", "现价", "成交额", "连板", "首次封板", "最后封板", "封单额", "开板次数", "行业"];
  }

  function poolRow(row, variant) {
    const common = [stockLink(row), percentage(row.zdp), number(row.p) === null ? "—" : fixed(row.p / 1000), yuan(row.amount)];
    if (variant === "dt") return [...common, yuan(row.fund), row.days, poolTime(row.lbt), row.oc, row.hybk];
    if (variant === "zb") return [...common, number(row.ztp) === null ? "—" : fixed(row.ztp / 1000), poolTime(row.fbt), row.zbc, row.hybk];
    return [...common, row.lbc, poolTime(row.fbt), poolTime(row.lbt), yuan(row.fund), row.zbc, row.hybk];
  }

  function stockRows(rows) {
    return rows.filter(row => row && typeof row.c === "string" && /^\d{6}$/.test(row.c));
  }

  function poolLink() {
    return link("东方财富涨停专题", TOPIC_HOME);
  }

  async function topicPage(ymd, key, page = 0) {
    const [endpoint, sort] = POOLS[key];
    const url = `https://push2ex.eastmoney.com/${endpoint}?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=${page}&pagesize=${POOL_PAGE_SIZE}&sort=${sort}&date=${ymd}`;
    return window.LM.jsonpOnce(url, 5500);
  }

  async function loadPool(ymd, key, clock, cached) {
    if (!ymd || ymd > clock.ymd || (ymd === clock.ymd && clock.minutes < 565)) return null;
    const validPool = (total, pool, date) => Number.isInteger(total) && total >= 0
      && Array.isArray(pool) && /^\d{8}$/.test(date) && date >= ymd && date <= clock.ymd;
    const readPage = async page => {
      const response = await topicPage(ymd, key, page);
      const data = response?.data;
      const date = String(data?.qdate ?? "");
      const pool = data?.pool ?? [];
      return response?.rc === 0 && validPool(data?.tc, pool, date) ? { total: data.tc, pool, date } : null;
    };
    // qdate tracks the latest date at Eastmoney. Known past sessions use the requested
    // date parameter. A future request may be silently served the current pool.
    const first = cached && cached.pool.length === cached.total && validPool(cached.total, cached.pool, cached.date)
      ? cached : await readPage(0).catch(() => null);
    if (!first) return null;
    const extraPages = Math.max(0, Math.min(8, Math.ceil(first.total / POOL_PAGE_SIZE)) - 1);
    const pages = await Promise.all(Array.from({ length: extraPages }, (_, i) =>
      readPage(i + 1).catch(() => null)));
    const joined = [first, ...pages.filter(page => page && page.date === first.date && page.total === first.total)]
      .flatMap(page => stockRows(page.pool));
    const currentMinute = clock.minutes + 5;
    const notAhead = raw => {
      if (!Number.isInteger(raw) || raw < 0) return true;
      const hour = Math.floor(raw / 10000);
      const minute = Math.floor(raw / 100) % 100;
      return hour * 60 + minute <= currentMinute;
    };
    const valid = ymd < clock.ymd ? joined : joined.filter(row => notAhead(row.fbt) && notAhead(row.lbt));
    const rows = [...new Map(valid.map(row => [row.c, row])).values()];
    const ahead = valid.length !== joined.length;
    return { rows, total: ahead ? null : first.total, complete: !ahead && rows.length === first.total };
  }

  async function loadSession(ymd, previous, clock) {
    const { ST } = window.LM;
    const cached = ST.dayCache.get(ymd);
    const [zt, zb, dt, prev] = await Promise.all([
      loadPool(ymd, "zt", clock, cached?.zt),
      loadPool(ymd, "zb", clock, cached?.zb),
      loadPool(ymd, "dt", clock, cached?.dt),
      loadPool(previous, "zt", clock, ST.dayCache.get(previous)?.zt),
    ]);
    const historic = ymd < clock.ymd;
    const hasCoverage = !historic || [zt, zb, dt].some(pool => pool?.total > 0);
    return { zt: hasCoverage ? zt : null, zb: hasCoverage ? zb : null, dt: hasCoverage ? dt : null,
      prev: prev?.total > 0 ? prev : null };
  }

  function summarizeSector(rows) {
    const summary = new Map();
    rows.forEach(row => {
      if (!row.hybk || row.hybk === "-") return;
      const entry = summary.get(row.hybk) || { count: 0, leader: row };
      entry.count++;
      if ((row.lbc || 0) > (entry.leader.lbc || 0)) entry.leader = row;
      summary.set(row.hybk, entry);
    });
    return summary;
  }

  function byBoard(a, b) {
    return (b.lbc || 0) - (a.lbc || 0) || (a.fbt || Infinity) - (b.fbt || Infinity)
      || (b.fund || 0) - (a.fund || 0);
  }

  function byTime(a, b) {
    return (a.fbt || Infinity) - (b.fbt || Infinity) || byBoard(a, b);
  }

  function validQuoteTime(timestamp, ymd) {
    if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > Date.now() + 5 * 60000) return false;
    return window.LM.beijingMarketClock(timestamp).ymd === ymd;
  }

  async function clist({ page = 1, size, markets, fields, sort = "f3" }) {
    const path = `${QUOTE_PATH}?pn=${page}&pz=${size}&po=1&np=1&fltt=2&invt=2&fid=${sort}&fs=${markets}&fields=${fields}`;
    const result = await window.LM.jsonpPush2(path);
    if (result?.rc !== 0 || !Array.isArray(result.data?.diff)) throw new Error("行情未取得");
    return result.data.diff;
  }

  async function localMarketFeed(resource) {
    try {
      const response = await fetch(`http://127.0.0.1:8781/market/a-share/${resource}`, {
        cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(8500),
      });
      if (!response.ok) return null;
      const payload = await response.json();
      return Array.isArray(payload?.rows) ? payload : null;
    } catch {
      return null;
    }
  }

  async function loadLocalNearLimits(ymd) {
    const payload = await localMarketFeed("near-limit");
    if (!payload || !Number.isInteger(payload.scanned) || payload.scanned < 1) return null;
    const rows = stockRows(payload.rows).filter(row => validQuoteTime(row.timestamp, ymd)
      && row.price > 0 && row.price < row.limit && row.gap > 0 && row.gap <= NEAR_LIMIT_PCT + 1e-9);
    return { rows, scanned: payload.scanned, failures: payload.failures || 0, incomplete: payload.incomplete === true,
      scope: "新浪沪深 A 股涨幅榜 + 腾讯涨停价" };
  }

  async function loadNearLimits(ymd, clock) {
    if (ymd !== clock.ymd || clock.minutes < 570) return null;
    const fields = "f2,f3,f6,f12,f13,f14,f18,f100,f124";
    const requests = await Promise.allSettled(Array.from({ length: NEAR_PAGE_COUNT }, (_, i) =>
      clist({ page: i + 1, size: NEAR_PAGE_SIZE, markets: STOCK_MARKETS, fields })));
    const batch = requests.flatMap(result => result.status === "fulfilled" ? result.value : []);
    const verified = batch.filter(row => /^\d{6}$/.test(row?.f12) && [0, 1].includes(row.f13)
      && validQuoteTime(row.f124 * 1000, ymd));
    const unique = [...new Map(verified.map(row => [row.f12, row])).values()];
    if (!unique.length) return loadLocalNearLimits(ymd);

    const rows = [];
    let failures = 0;
    // An approximate screen saves requests. Final rows always use the actual quote's
    // exchange limit price and current price, which account for tick rounding and exemptions.
    const possible = unique.filter(row => {
      if (!(row.f2 > 0) || number(row.f3) === null) return false;
      const tickAsPct = row.f18 > 0 ? 1 / row.f18 : 1;
      return [5, 10, 20, 30].some(band => Math.abs(band - row.f3) <= 1 + tickAsPct);
    });
    for (let start = 0; start < possible.length; start += 6) {
      const responses = await Promise.allSettled(possible.slice(start, start + 6).map(async r => {
        const query = `?secid=${r.f13}.${r.f12}&fields=f43,f51,f57,f59,f86,f170`;
        const reply = await window.LM.jsonpOnce("https://push2.eastmoney.com/api/qt/stock/get" + query, 3500);
        const q = reply?.data;
        if (reply?.rc !== 0 || q?.f57 !== r.f12 || ![2, 3].includes(q.f59) || !validQuoteTime(q.f86 * 1000, ymd) || !(q.f43 > 0)) {
          throw new Error("缺少同日个股快照");
        }
        if (!(q.f51 > q.f43)) return null;
        const gap = ((q.f51 - q.f43) / q.f51) * 100;
        if (gap > NEAR_LIMIT_PCT) return null;
        return { c: r.f12, n: r.f14, pct: number(q.f170) === null ? null : q.f170 / 100,
          price: q.f43 / (10 ** q.f59), limit: q.f51 / (10 ** q.f59), gap,
          timestamp: q.f86 * 1000, sector: r.f100 };
      }));
      responses.forEach(result => {
        if (result.status === "rejected") failures++;
        else if (result.value) rows.push(result.value);
      });
    }
    if (possible.length > 0 && failures === possible.length) {
      const local = await loadLocalNearLimits(ymd);
      if (local) return local;
    }
    return { rows: rows.sort((a, b) => a.gap - b.gap), scanned: unique.length, failures,
      incomplete: unique.length < NEAR_PAGE_COUNT * NEAR_PAGE_SIZE };
  }

  async function loadSectorQuotes(ymd, clock) {
    if (ymd !== clock.ymd || clock.minutes < 570) return null;
    const fields = "f3,f6,f12,f14,f62,f124";
    const verified = rows => rows.filter(q =>
      /^BK\d+$/.test(q?.f12) && number(q.f3) !== null && validQuoteTime(q.f124 * 1000, ymd));
    return Promise.all([["industry", "m:90+s:2"], ["concept", "m:90+t:3"]].map(async ([resource, markets]) => {
      const direct = verified(await clist({ size: 12, markets, fields }).catch(() => []));
      if (direct.length) return direct;
      return verified((await localMarketFeed(resource))?.rows || []);
    }));
  }

  function showPool(content, label, pool, variant, compare) {
    if (!pool) {
      content.append(node("p", "所选交易日的股池未取得。", "lm-limit-note"));
      return;
    }
    if (pool.total === null) content.append(node("p", `源端含晚于当前时间的记录，已取得可核对明细 ${pool.rows.length} 只。`, "lm-limit-note"));
    else content.append(node("p", `股池 ${pool.total} 只${pool.complete ? "" : `，源端明细取得 ${pool.rows.length} 只`}`, "lm-limit-note"));
    const rows = [...pool.rows].sort(compare);
    if (rows.length) content.append(table(label, poolColumns(variant), rows.map(row => poolRow(row, variant))));
  }

  function renderLeaders(content, session) {
    if (!session.zt) return showPool(content, "涨停龙头", null, "zt", byBoard);
    const rows = [...session.zt.rows].sort(byBoard);
    if (!rows.length) return showPool(content, "涨停龙头", session.zt, "zt", byBoard);
    const topHeight = rows[0].lbc || 1;
    const highest = rows.filter(row => (row.lbc || 1) === topHeight);
    const industries = [...summarizeSector(rows).entries()]
      .sort(([, a], [, b]) => b.count - a.count || byBoard(a.leader, b.leader)).slice(0, 10);
    content.append(node("h4", `市场最高 ${topHeight} 板`));
    content.append(node("p", "取东方财富涨停股池的最高连板层，全部并列股均显示。同层按首次封板时间、封单额排序。", "lm-limit-note"));
    if (!session.zt.complete) content.append(node("p", `源端仅取得可核对明细 ${rows.length} 只，最高板与行业排名可能缺漏。`, "lm-limit-note"));
    content.append(table("市场最高板", poolColumns("zt"), highest.map(row => poolRow(row, "zt"))));
    if (industries.length) {
      content.append(node("h4", "强势行业龙头"), table("强势行业龙头", ["行业", "封板数", "行业最高板", "龙头"],
        industries.map(([name, data]) => [name, data.count, data.leader.lbc, stockLink(data.leader)])));
    }
  }

  function renderAuction(content, session) {
    content.append(node("p", "用东方财富股池记录的首次封板/触板时间回看开盘竞价。纳入北京时间 09:25:00 至 09:29:59 首次触板且进入封板或炸板池的股票。", "lm-limit-note"));
    const { zt, zb } = session;
    const rows = [zt, zb].flatMap((pool, index) => (pool?.rows || [])
      .filter(row => row.fbt >= 92500 && row.fbt < 93000)
      .map(row => ({ ...row, status: index === 0 ? "在封板池" : "在炸板池" })));
    const complete = zt?.complete && zb?.complete;
    if (!complete) content.append(node("p", "所选日期的封板池或炸板池明细不全，竞价样本可能缺漏。", "lm-limit-note"));
    if (!rows.length) {
      content.append(node("p", complete ? "现有两份股池没有符合首触时间的股票。" : "暂未取得可显示的竞价记录。", "lm-limit-note"));
      return;
    }
    const unique = [...new Map(rows.map(row => [row.c, row])).values()].sort(byTime);
    content.append(table("竞价涨停", ["个股", "首次触板", "当前股池状态", "涨跌幅", "开板次数", "行业"],
      unique.map(row => [stockLink(row), poolTime(row.fbt), row.status, percentage(row.zdp), row.zbc, row.hybk])));
  }

  function renderYesterday(content, session, yesterday, previous) {
    const baselineLabel = previous ? `上一交易日 ${dateLabel(previous)}` : "上一交易日";
    content.append(node("p", `基准为${baselineLabel}。涨跌幅取所选日期东财「昨日涨停」股池。`, "lm-limit-note"));
    const baseline = session.prev;
    const source = baseline?.rows.length ? baseline.rows : yesterday?.rows;
    if (!source?.length) return content.append(node("p", "上一交易日的股池未取得。", "lm-limit-note"));
    const changes = new Map((yesterday?.rows || []).map(row => [row.c, row]));
    const today = new Map((session.zt?.rows || []).map(row => [row.c, row]));
    const sorted = [...source].sort((a, b) => (b.lbc ?? b.ylbc ?? 0) - (a.lbc ?? a.ylbc ?? 0) || a.c.localeCompare(b.c));
    const coverage = source.filter(row => number(changes.get(row.c)?.zdp) !== null).length;
    const caption = yesterday === undefined ? `已取得昨日封板明细 ${source.length} 只，正在同步当日涨跌幅。`
      : `已取得昨日封板明细 ${source.length} 只，当日涨跌幅可对照 ${coverage} 只。`;
    content.append(node("p", caption, "lm-limit-note"));
    content.append(table("昨日涨停", ["个股", "昨日连板", "昨日封板时间", "当日涨跌幅", "当日连板", "行业"],
      sorted.map(row => [stockLink(row), row.lbc ?? row.ylbc, poolTime(row.lbt ?? row.yfbt),
        percentage(changes.get(row.c)?.zdp), today.get(row.c)?.lbc, row.hybk])));
  }

  function renderMultiple(content, session, strong) {
    const rows = new Map();
    (session.zt?.rows || []).filter(row => row.lbc >= 2 || row.zttj?.ct >= 2)
      .forEach(row => rows.set(row.c, { ...row, official: "封板" }));
    (strong?.rows || []).filter(row => row.zttj?.ct >= 2 && !rows.has(row.c))
      .forEach(row => rows.set(row.c, { ...row, official: "强势" }));
    content.append(node("p", "合并封板池与强势股池中近期至少两次涨停的记录。连板为连续涨停，区间涨停使用东财股池提供的统计窗口。", "lm-limit-note"));
    if (!strong?.complete || !session.zt?.complete) content.append(node("p", "部分股池记录未取得，列表可能缺漏。", "lm-limit-note"));
    const sorted = [...rows.values()].sort((a, b) => (b.zttj?.ct || 0) - (a.zttj?.ct || 0) || byBoard(a, b));
    if (!sorted.length) return content.append(node("p", "当前已取得的股池没有多板记录。", "lm-limit-note"));
    content.append(table("多板个股", ["个股", "股池", "区间涨停", "当前连板", "涨跌幅", "成交额", "行业"], sorted.map(row =>
      [stockLink(row), row.official, row.zttj?.days ? `${row.zttj.days} 天 ${row.zttj.ct} 板` : "—",
        row.lbc, percentage(row.zdp), yuan(row.amount), row.hybk])));
  }

  function renderLadder(content, session) {
    if (!session.zt) return showPool(content, "连板天梯", null, "zt", byBoard);
    const levels = new Map();
    [...session.zt.rows].sort(byBoard).forEach(row => {
      if (!Number.isInteger(row.lbc) || row.lbc < 1) return;
      if (!levels.has(row.lbc)) levels.set(row.lbc, []);
      levels.get(row.lbc).push(row);
    });
    if (!session.zt.complete || !levels.size) {
      content.append(node("p", `股池 ${session.zt.total ?? "—"} 只，取得明细 ${session.zt.rows.length} 只。`, "lm-limit-note"));
    }
    levels.forEach((rows, level) => {
      const names = node("div", undefined, "lm-limit-stock-list");
      rows.forEach(row => names.append(stockLink(row)));
      content.append(node("h4", `${level === 1 ? "首板" : `${level} 连板`} · ${rows.length} 只`), names);
    });
  }

  function renderPromotion(content, session, ymd, previous) {
    content.append(node("p", `比较 ${dateLabel(previous)} 与 ${dateLabel(ymd)} 的同源封板池。分母为前一交易日该梯队实际封板股数，分子为其中当日连板数正好增加一板的股数。盘中结果随封板变化。`, "lm-limit-note"));
    if (!session.zt?.complete || !session.prev?.complete) {
      return content.append(node("p", "两日封板股池明细待补全，晋级率暂不可计算。", "lm-limit-note"));
    }
    const current = new Map(session.zt.rows.map(row => [row.c, row]));
    const levels = new Map();
    [...session.prev.rows].sort(byBoard).forEach(row => {
      const level = row.lbc;
      if (!Number.isInteger(level) || level < 1) return;
      const result = levels.get(level) || { total: 0, promoted: [] };
      result.total++;
      const next = current.get(row.c);
      if (next?.lbc === level + 1) result.promoted.push(next);
      levels.set(level, result);
    });
    if (!levels.size) return content.append(node("p", "上一交易日无可计算的连板梯队。", "lm-limit-note"));
    content.append(table("逐板晋级统计", ["梯队", "昨日封板数", "晋级股数", "晋级率", "晋级个股"],
      [...levels].map(([level, entry]) => {
        const promoted = node("div", undefined, "lm-limit-stock-list");
        entry.promoted.forEach(row => promoted.append(stockLink(row)));
        return [`${level} → ${level + 1} 板`, entry.total, entry.promoted.length,
          `${((entry.promoted.length / entry.total) * 100).toFixed(1)}%`, entry.promoted.length ? promoted : "—"];
      })));
  }

  function renderNear(content, result, brokenPool, historical) {
    content.append(node("p", `距离涨停价大于 0 且不超过 ${NEAR_LIMIT_PCT}%。扫描东方财富沪深京 A 股涨幅榜前 ${NEAR_PAGE_SIZE * NEAR_PAGE_COUNT} 条，再用个股行情的涨停价校验。`, "lm-limit-note"));
    if (historical) return content.append(node("p", "所选日期的盘中快照未归档。", "lm-limit-note"));
    if (result?.scope) content.append(node("p", `备用行情范围为${result.scope}。`, "lm-limit-note"));
    if (result?.rows.length) {
      content.append(node("p", `取得 ${result.scanned} 条同日榜单行情${result.incomplete ? "，榜单有缺项" : ""}${result.failures ? `，${result.failures} 条候选个股报价未核实` : ""}。`, "lm-limit-note"));
      content.append(table("接近涨停", ["个股", "涨跌幅", "现价", "涨停价", "距涨停", "报价时间（北京）", "行业"],
        result.rows.map(row => [stockLink(row), percentage(row.pct), fixed(row.price), fixed(row.limit),
          `${fixed(row.gap)}%`, BX_TIME.format(row.timestamp), row.sector])));
      return;
    }
    const status = result === undefined ? "正在核对今日涨幅榜和涨停价。" : !result ? "未取得同日涨幅榜行情。"
      : `从 ${result.scanned} 条同日榜单行情中暂未查到符合条件的已核实候选。`;
    content.append(node("p", status, "lm-limit-note"));
    const fromBroken = (brokenPool?.rows || []).filter(row => row.p > 0 && row.ztp > row.p).map(row =>
      ({ ...row, gap: ((row.ztp - row.p) / row.ztp) * 100 })).filter(row => row.gap <= NEAR_LIMIT_PCT).sort((a, b) => a.gap - b.gap);
    if (!fromBroken.length) return;
    content.append(node("p", "已在炸板池内触过涨停、当前股池报价回落至距离涨停不超过阈值的个股。", "lm-limit-note"));
    content.append(table("接近涨停（炸板池样本）", ["个股", "涨跌幅", "股池现价", "涨停价", "距涨停", "行业"],
      fromBroken.map(row => [stockLink(row), percentage(row.zdp), fixed(row.p / 1000), fixed(row.ztp / 1000),
        `${fixed(row.gap)}%`, row.hybk])));
  }

  function renderRotation(content, session, quotes, ymd, previous, historical) {
    content.append(node("h4", "封板热度迁移"), node("p", `按东方财富封板池的行业标签统计，比较 ${dateLabel(previous)} 到 ${dateLabel(ymd)} 的封板数及排名。`, "lm-limit-note"));
    const current = summarizeSector(session.zt?.rows || []);
    const baseline = summarizeSector(session.prev?.rows || []);
    const rank = map => [...new Set([...map.values()].map(x => x.count))].sort((a, b) => b - a);
    const currentRank = rank(current), baselineRank = rank(baseline);
    const complete = session.zt?.complete && session.prev?.complete;
    if (!complete) content.append(node("p", "两日股池明细不全，表中仅显示可核对的行业计数。", "lm-limit-note"));
    const industries = [...new Set([...current.keys(), ...baseline.keys()])].map(name => ({
      name, now: current.get(name)?.count ?? (session.zt?.complete ? 0 : null),
      before: baseline.get(name)?.count ?? (session.prev?.complete ? 0 : null),
    })).sort((a, b) => (b.now || 0) - (a.now || 0) || (b.before || 0) - (a.before || 0));
    if (industries.length) {
      content.append(table("封板热度迁移", ["行业", "昨日封板数", "当日封板数", "增加 / 减少", "名次变化", "当日最高板"],
        industries.map(({ name, now, before }) => {
          const priorRank = before ? baselineRank.indexOf(before) + 1 : "—";
          const nextRank = now ? currentRank.indexOf(now) + 1 : "—";
          const delta = now - before;
          const change = complete ? `${delta > 0 ? "+" : ""}${delta}` : "—";
          const leader = current.get(name)?.leader;
          return [name, before, now, change, complete ? `${priorRank} → ${nextRank}` : "—", leader ? stockLink(leader) : "—"];
        })));
    }
    content.append(node("h4", "行业与概念资金"));
    if (historical) {
      content.append(node("p", "所选日期的板块资金快照未接入。", "lm-limit-note"));
      return;
    }
    if (quotes === undefined) return content.append(node("p", "正在同步板块涨幅和主力净流入。", "lm-limit-note"));
    const [industry = [], concept = []] = quotes || [];
    if (!industry.length && !concept.length) return content.append(node("p", "东方财富当日板块资金行情未取得。", "lm-limit-note"));
    content.append(node("p", "按涨幅排序。主力净流入为东方财富估算口径，行业与概念成分可能重叠。", "lm-limit-note"));
    [["领涨行业（一级）", industry], ["领涨概念", concept]].forEach(([label, list]) => {
      if (!list.length) return content.append(node("p", `${label}行情未取得。`, "lm-limit-note"));
      content.append(node("h4", label), table(label, ["板块", "涨跌幅", "成交额", "主力净流入", "报价时间（北京）"],
        list.map(row => [link(row.f14, `https://quote.eastmoney.com/bk/90.${row.f12}.html`),
          percentage(row.f3), yuan(row.f6), yuan(row.f62, true), BX_TIME.format(row.f124 * 1000)])));
    });
  }

  function mount(root) {
    if (!root || mounted.has(root)) return;
    const lm = window.LM;
    if (!lm?.ST || !lm.jsonpOnce || !lm.jsonpPush2) {
      root.append(node("p", "行情服务尚未就绪。", "lm-limit-note"));
      return;
    }
    mounted.add(root);
    root.classList.add("lm-limit-monitor");
    const header = node("div", undefined, "lm-limit-header");
    const title = node("h3", "涨跌停监控");
    const status = node("span", "等待选定交易日", "lm-limit-note");
    status.setAttribute("role", "status");
    const refresh = node("button", "刷新股池", "lm-limit-button");
    refresh.type = "button";
    header.append(title, status, refresh);
    const nav = node("div", undefined, "lm-limit-nav");
    nav.setAttribute("role", "group");
    nav.setAttribute("aria-label", "涨跌停监控视图");
    const content = node("div", undefined, "lm-limit-content");
    const footer = node("div", undefined, "lm-limit-links");
    footer.append(poolLink(), link("板块资金原页", FLOW_HOME));
    root.replaceChildren(header, nav, content, footer);

    let selected = "leaders";
    let ymd = "";
    let previous = "";
    let session;
    let requestId = 0;
    let fetchedAt = 0;
    let extras = {};
    const buttons = new Map(VIEWS.map(([key, label]) => {
      const button = node("button", label, "lm-limit-button");
      button.type = "button";
      button.setAttribute("aria-pressed", String(key === selected));
      button.addEventListener("click", () => {
        selected = key;
        buttons.forEach((item, name) => item.setAttribute("aria-pressed", String(name === selected)));
        render();
        loadExtra(lm.beijingMarketClock(), requestId);
      });
      nav.append(button);
      return [key, button];
    }));

    function render() {
      content.replaceChildren();
      if (!session) {
        content.append(node("p", ymd ? "正在同步所选交易日的股池。" : "行情页载入交易日后显示股池。", "lm-limit-note"));
        return;
      }
      const historical = ymd < lm.beijingMarketClock().ymd;
      switch (selected) {
        case "leaders": renderLeaders(content, session); break;
        case "auction": renderAuction(content, session); break;
        case "zt": showPool(content, "封板", session.zt, "zt", byBoard); break;
        case "near": renderNear(content, extras.near, session.zb, historical); break;
        case "zb": showPool(content, "炸板", session.zb, "zb", byTime); break;
        case "yesterday": renderYesterday(content, session, extras.yesterday, previous); break;
        case "dt": showPool(content, "跌停", session.dt, "dt", (a, b) => (b.fund || 0) - (a.fund || 0)); break;
        case "multi": renderMultiple(content, session, extras.multi); break;
        case "ladder": renderLadder(content, session); break;
        case "promotion": renderPromotion(content, session, ymd, previous); break;
        case "rotation": renderRotation(content, session, extras.rotation, ymd, previous, historical); break;
      }
    }

    async function loadExtra(clock, token) {
      const key = selected;
      if (!session || Object.hasOwn(extras, key)) return;
      const methods = {
        near: () => loadNearLimits(ymd, clock),
        yesterday: () => loadPool(ymd, "yesterday", clock),
        multi: () => loadPool(ymd, "strong", clock),
        rotation: () => loadSectorQuotes(ymd, clock),
      };
      if (!methods[key]) return;
      extras[key] = undefined;
      const result = await methods[key]().catch(() => null);
      if (token !== requestId) return;
      extras[key] = result;
      if (selected === key) render();
    }

    async function load(date, force = false) {
      if (!/^\d{8}$/.test(date)) return;
      const clock = lm.beijingMarketClock();
      if (date > clock.ymd) return;
      if (!force && date === ymd && (session === undefined || date < clock.ymd || Date.now() - fetchedAt < 45_000)) return;
      const token = ++requestId;
      if (date !== ymd) session = undefined;
      ymd = date;
      previous = lm.ST.sseBars.filter(row => row.ymd < date).at(-1)?.ymd || "";
      extras = {};
      refresh.disabled = true;
      status.textContent = `${dateLabel(ymd)} · 同步股池中`;
      render();
      const result = await loadSession(ymd, previous, clock).catch(() => ({}));
      if (token !== requestId) return;
      session = result;
      fetchedAt = Date.now();
      refresh.disabled = false;
      const phase = ymd < clock.ymd ? "历史交易日" : clock.minutes < 900 ? "盘中" : "收盘后";
      const coverage = [result.zt, result.zb, result.dt].filter(Boolean).length;
      status.textContent = `${dateLabel(ymd)} · ${phase} · ${coverage ? `股池查询 ${BX_TIME.format(fetchedAt)}` : "股池未取得"}`;
      render();
      loadExtra(clock, token);
    }

    refresh.addEventListener("click", () => load(ymd || lm.ST.selectedYmd, true));
    window.addEventListener("longmai:recap-date", event => load(event.detail));
    render();
    load(lm.ST.selectedYmd || lm.ST.latestYmd);
  }

  window.LongMaiLimitMonitor = { mount };
})();
