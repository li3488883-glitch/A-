(() => {
  const EASTMONEY_API = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  const EASTMONEY_PAGE = "https://data.eastmoney.com/tfpxx/";
  const EASTMONEY_NAME = "东方财富停复牌";
  const CACHE_CURRENT = 60 * 1000;
  const CACHE_HISTORY = 30 * 60 * 1000;
  const CACHE_ERROR = 20 * 1000;
  const CODE = /^\d{6}$/;
  const sessions = new Map();
  const requests = new Map();
  const announcement = {
    code: "603030",
    name: "全筑股份",
    exchangeCode: "603030.SH",
    status: "halted",
    since: "2026-12-01",
    startTime: "09:30",
    until: null,
    resumeDate: null,
    reason: "股票交易波动停牌核查",
    source: "全筑股份停牌公告",
    url: "https://static.cninfo.com.cn/finalpage/2026-12-01/1225698171.PDF",
  };

  function chinaClock() {
    return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19);
  }

  function isoDate(value) {
    if (typeof value !== "string") return "";
    const date = value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
    const time = new Date(date);
    return Number.isFinite(time.valueOf()) && time.toISOString().startsWith(date) ? date : "";
  }

  function timestamp(value) {
    const match = typeof value === "string" && value.match(/^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d):([0-5]\d)$/);
    return match && isoDate(match[1]) ? match[1] + "T" + match[2] + ":" + match[3] + ":" + match[4] : "";
  }

  function recordsOnDate(rows, date, now) {
    const byCode = new Map();
    for (const row of rows) {
      if (!CODE.test(row?.SECURITY_CODE) || row.SECURITY_TYPE_CODE !== "058001001" ||
          typeof row.SECURITY_NAME_ABBR !== "string" || !row.SECURITY_NAME_ABBR.trim()) continue;
      const start = timestamp(row.SUSPEND_START_TIME);
      const end = timestamp(row.SUSPEND_END_TIME);
      const expectedResume = timestamp(row.PREDICT_RESUME_DATE).slice(0, 10);
      if (!start || start.slice(0, 10) > date || (end && (end < start || end.slice(0, 10) < date)) ||
          (date === now.slice(0, 10) && start > now)) continue;
      const dayEnd = end.startsWith(date + "T");
      const intraday = dayEnd && end.slice(11) < "15:00:00";
      const completed = intraday && (date < now.slice(0, 10) || end <= now);
      const state = {
        code: row.SECURITY_CODE,
        name: row.SECURITY_NAME_ABBR.trim().slice(0, 30),
        exchangeCode: typeof row.SECUCODE === "string" && row.SECUCODE.match(/^\d{6}\.(?:SH|SZ|BJ)$/) &&
          row.SECUCODE.startsWith(row.SECURITY_CODE + ".") ? row.SECUCODE : null,
        status: completed ? "resumed" : "halted",
        since: start.slice(0, 10),
        startTime: start.slice(11, 16),
        until: end || null,
        resumeDate: expectedResume || null,
        reason: typeof row.SUSPEND_REASON === "string" ? row.SUSPEND_REASON.slice(0, 100) : "",
        source: EASTMONEY_NAME,
        url: EASTMONEY_PAGE,
      };
      const existing = byCode.get(state.code);
      const newer = existing && start > existing.since + "T" + existing.startTime + ":00";
      if (!existing || (state.status === "halted" && existing.status === "resumed") || (state.status === existing.status && newer)) {
        byCode.set(state.code, state);
      }
    }
    for (const confirmed of fallback(date, now)) {
      const verified = byCode.get(confirmed.code);
      if (verified?.status !== "resumed") {
        byCode.set(confirmed.code, verified
          ? { ...verified, source: confirmed.source, url: confirmed.url, reason: confirmed.reason }
          : confirmed);
      }
    }
    return [...byCode.values()].sort((a, b) => a.status.localeCompare(b.status) ||
      b.since.localeCompare(a.since) || a.code.localeCompare(b.code));
  }

  async function readPage(date, page) {
    const url = new URL(EASTMONEY_API);
    url.search = new URLSearchParams({
      sortColumns: "SUSPEND_START_DATE",
      sortTypes: "-1",
      pageSize: "500",
      pageNumber: String(page),
      reportName: "RPT_CUSTOM_SUSPEND_DATA_INTERFACE",
      columns: "ALL",
      source: "WEB",
      client: "WEB",
      filter: "(MARKET=\"全部\")(DATETIME='" + date + "')",
    });
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5500) });
    if (!response.ok) throw new Error("Suspension feed unavailable");
    const payload = await response.json();
    if (payload?.code === 9201 && payload.result == null) return { data: [], pages: 0 };
    const result = payload?.result;
    if (payload?.success !== true || !result || !Array.isArray(result.data) || !Number.isInteger(result.pages) ||
        result.pages < 0 || result.pages > 8) throw new Error("Unexpected suspension feed response");
    return result;
  }

  async function readSession(date) {
    const first = await readPage(date, 1);
    const pages = await Promise.allSettled(Array.from({ length: Math.max(0, first.pages - 1) },
      (_, index) => readPage(date, index + 2)));
    return {
      rows: [first, ...pages.flatMap(page => page.status === "fulfilled" ? [page.value] : [])].flatMap(page => page.data),
      complete: pages.every(page => page.status === "fulfilled"),
    };
  }

  function fallback(date, now = chinaClock()) {
    return date === announcement.since && announcement.since + "T" + announcement.startTime + ":00" <= now
      ? [announcement] : [];
  }

  function getCoverage(ymd) {
    const date = isoDate(ymd);
    const cached = sessions.get(date);
    const loading = requests.has(date);
    if (cached) return { state: cached.state, source: cached.source, url: cached.url, checkedAt: cached.checkedAt, count: cached.records.length, loading };
    return { state: loading ? "loading" : "idle", source: "", url: "", checkedAt: null, count: fallback(date).length, loading };
  }

  function list(ymd) {
    const date = isoDate(ymd);
    return (sessions.get(date)?.records || fallback(date)).slice();
  }

  function get(code, ymd) {
    const date = isoDate(ymd);
    return (sessions.get(date)?.records || fallback(date)).find(record => record.code === String(code)) || null;
  }

  function refresh(ymd, force = false) {
    const date = isoDate(ymd);
    if (!date || date > chinaClock().slice(0, 10)) return Promise.resolve([]);
    if (requests.has(date)) return requests.get(date);
    const cached = sessions.get(date);
    const age = cached?.state !== "live" ? CACHE_ERROR : date === chinaClock().slice(0, 10) ? CACHE_CURRENT : CACHE_HISTORY;
    if (!force && cached && Date.now() - cached.checkedAt < age) return Promise.resolve(list(date));

    const request = readSession(date).then(result => ({
      records: recordsOnDate(result.rows, date, chinaClock()),
      state: result.complete ? "live" : "partial",
      source: EASTMONEY_NAME,
      url: EASTMONEY_PAGE,
    })).catch(() => {
      const records = fallback(date);
      return {
        records,
        state: records.length ? "partial" : "unavailable",
        source: records[0]?.source || "",
        url: records[0]?.url || "",
      };
    }).then(result => {
      sessions.set(date, { ...result, checkedAt: Date.now() });
      requests.delete(date);
      window.dispatchEvent(new CustomEvent("longmai:trading-status", { detail: date.replaceAll("-", "") }));
      return list(date);
    });
    requests.set(date, request);
    return request;
  }

  window.LongMaiTradingStatus = { refresh, get, list, getCoverage };
})();
