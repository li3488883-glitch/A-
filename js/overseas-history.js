(function () {
  'use strict';

  const historySymbols = {
    COMP: 'us.IXIC', QQQ: 'usQQQ.OQ', MU: 'usMU.OQ', SNDK: 'usSNDK.OQ',
    WDC: 'usWDC.OQ', STX: 'usSTX.OQ', AVGO: 'usAVGO.OQ', COHR: 'usCOHR.N',
    LITE: 'usLITE.OQ', CIEN: 'usCIEN.N'
  };
  const tencentRoots = [
    'https://ifzq.gtimg.cn/appstock/app',
    'https://proxy.finance.qq.com/ifzqgtimg/appstock/app'
  ];
  const sinaRoot = 'https://stock.finance.sina.com.cn';
  const sinaSox = sinaRoot + '/usstock/api/jsonp.php/longMaiSoxHistory/US_MinKService.getDailyK?symbol=.SOX';
  const snapshotUrl = document.currentScript
    ? new URL('../data/us-market-history.json', document.currentScript.src)
    : new URL('./data/us-market-history.json', document.baseURI);
  const easternDates = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const cache = new Map();
  const days = 120;
  const minDays = 6;

  function finite(value) {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const result = Number(value);
    return Number.isFinite(result) ? result : null;
  }

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }

  function normalize(rows, index) {
    if (!Array.isArray(rows)) return [];
    const end = easternDates.format(new Date());
    const byDate = new Map();
    for (const row of rows) {
      const date = row?.date;
      if (!validDate(date) || date > end) continue;
      const open = finite(row.open), high = finite(row.high);
      const low = finite(row.low), close = finite(row.close);
      const shares = finite(row.volume);
      if (!(low > 0 && open >= low && close >= low && high >= open && high >= close)) continue;
      byDate.set(date, { date, open, high, low, close, volume: index || shares === null || shares < 0 ? null : shares });
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
  }

  function throwIfAborted(signal) {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }

  async function fetchJson(url, signal) {
    throwIfAborted(signal);
    const local = new AbortController();
    const onAbort = () => local.abort(signal.reason);
    const timer = setTimeout(() => local.abort(), 4500);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await fetch(url, { signal: local.signal, credentials: 'omit', cache: 'no-cache' });
      if (!response.ok) throw new Error('History request failed');
      return await response.json();
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async function fromTencent(ticker, signal) {
    const symbol = historySymbols[ticker];
    for (const base of tencentRoots) {
      try {
        const query = new URLSearchParams({ param: [symbol, 'day', '', '', days, 'qfq'].join(',') });
        const payload = await fetchJson(base + '/usfqkline/get?' + query, signal);
        const detail = payload?.data?.[symbol];
        const adjusted = Array.isArray(detail?.qfqday);
        const rows = adjusted ? detail.qfqday : detail?.day;
        const bars = normalize(Array.isArray(rows) ? rows.filter(Array.isArray).map(([date, open, close, high, low, volume]) =>
          ({ date, open, close, high, low, volume })) : [], ticker === 'COMP');
        if (payload?.code === 0 && bars.length >= minDays) return { bars, source: '腾讯自选股', adjusted };
      } catch {
        throwIfAborted(signal);
      }
    }
    return null;
  }

  function fromSina(signal) {
    throwIfAborted(signal);
    return new Promise((resolve, reject) => {
      // Sina wraps the series in a script. Keep it in an opaque-origin frame so
      // provider code cannot read the site or its browser storage.
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('aria-hidden', 'true');
      frame.referrerPolicy = 'no-referrer';
      const eventName = 'longmai:sox-history';
      let timer;
      function finish(result, error) {
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        signal?.removeEventListener('abort', onAbort);
        frame.remove();
        if (error) reject(error);
        else resolve(result);
      }
      function onAbort() {
        finish(null, signal.reason ?? new DOMException('Aborted', 'AbortError'));
      }
      function receive(event) {
        if (event.source !== frame.contentWindow || event.origin !== 'null' || event.data?.type !== eventName) return;
        const rows = Array.isArray(event.data.rows) ? event.data.rows.slice(-days).map(row => ({
          date: row?.d, open: row?.o, high: row?.h, low: row?.l, close: row?.c
        })) : [];
        const bars = normalize(rows, true);
        finish(bars.length >= minDays ? { bars, source: '新浪财经', adjusted: false } : null);
      }
      window.addEventListener('message', receive);
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => finish(null), 6500);
      frame.srcdoc = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' ' + sinaRoot + '">' +
        '<script>function longMaiSoxHistory(data) { parent.postMessage({type:' + JSON.stringify(eventName) +
        ',rows: Array.isArray(data) ? data.slice(-' + days + ') : null}, "*"); }<' + '/script>' +
        '<script referrerpolicy="no-referrer" src="' + sinaSox + '" onerror="longMaiSoxHistory(null)"><' + '/script>';
      document.body.append(frame);
    });
  }

  async function fromSnapshot(ticker, signal) {
    try {
      const payload = await fetchJson(snapshotUrl, signal);
      if (payload?.version !== 1) return null;
      const item = payload.instruments?.[ticker];
      const bars = normalize(item?.bars, ticker === 'SOX' || ticker === 'COMP');
      const source = ['Yahoo Finance', '新浪财经', '腾讯自选股'].includes(item?.source) ? item.source : null;
      if (bars.length >= minDays && source) return { bars, source, adjusted: item.adjusted === true, snapshot: true };
    } catch {
      throwIfAborted(signal);
    }
    return null;
  }

  async function load(item, { signal, force = false } = {}) {
    const ticker = typeof item === 'string' ? item : item?.ticker;
    if (ticker !== 'SOX' && !Object.hasOwn(historySymbols, ticker)) return null;
    throwIfAborted(signal);
    const cached = cache.get(ticker);
    if (!force && cached && Date.now() - cached.loadedAt < 5 * 60 * 1000) return cached.result;
    let result = await (ticker === 'SOX' ? fromSina(signal) : fromTencent(ticker, signal));
    if (!result) result = await fromSnapshot(ticker, signal);
    if (result) cache.set(ticker, { result, loadedAt: Date.now() });
    return result;
  }

  window.LongMaiOverseasHistory = { load };
})();
