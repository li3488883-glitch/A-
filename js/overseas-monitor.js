(function () {
  'use strict';

  const eastern = 'America/New_York';
  const quotePage = 'https://emwap.eastmoney.com/quote/stock/';
  const historyBase = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
  const groups = [
    {
      name: '指数与 ETF',
      note: '纳斯达克综合、跟踪纳斯达克 100 的 QQQ、费城半导体指数。',
      items: [
        { ticker: 'COMP', id: '100.NDX', name: '纳斯达克综合', detail: '综合指数', tencent: 'usIXIC', index: true, official: 'https://indexes.nasdaq.com/Index/Overview/COMP' },
        { ticker: 'QQQ', id: '105.QQQ', name: 'Invesco QQQ', detail: '纳斯达克 100 ETF', tencent: 'usQQQ', official: 'https://www.invesco.com/us/en/financial-products/etfs/invesco-qqq-trust-series-1.html' },
        { ticker: 'SOX', id: '251.SOX', name: '费城半导体', detail: 'PHLX 半导体指数', index: true, official: 'https://indexes.nasdaq.com/Index/Overview/SOX' }
      ]
    },
    {
      name: '存储',
      note: '跟踪内存、闪存和硬盘代表公司。',
      basket: true,
      items: [
        { ticker: 'MU', id: '105.MU', name: '美光科技', detail: 'DRAM · HBM · NAND', tencent: 'usMU', official: 'https://investors.micron.com/' },
        { ticker: 'SNDK', id: '105.SNDK', name: '闪迪', detail: 'NAND · SSD', tencent: 'usSNDK', official: 'https://investor.sandisk.com/' },
        { ticker: 'WDC', id: '105.WDC', name: '西部数据', detail: '硬盘 · 云存储', tencent: 'usWDC', official: 'https://investor.wdc.com/' },
        { ticker: 'STX', id: '105.STX', name: '希捷科技', detail: '硬盘 · 大容量存储', tencent: 'usSTX', official: 'https://investors.seagate.com/' }
      ]
    },
    {
      name: 'CPO 与光互联',
      note: '覆盖共封装光学、光模块和数据中心光互联代表公司。',
      basket: true,
      items: [
        { ticker: 'AVGO', id: '105.AVGO', name: '博通', detail: 'CPO · 交换芯片', tencent: 'usAVGO', official: 'https://investors.broadcom.com/' },
        { ticker: 'COHR', id: '106.COHR', name: 'Coherent', detail: '光器件 · 光模块', tencent: 'usCOHR', official: 'https://www.coherent.com/company/investor-relations' },
        { ticker: 'LITE', id: '105.LITE', name: 'Lumentum', detail: '光源 · 光器件', tencent: 'usLITE', official: 'https://investor.lumentum.com/' },
        { ticker: 'CIEN', id: '106.CIEN', name: 'Ciena', detail: '数据中心光互联', tencent: 'usCIEN', official: 'https://investor.ciena.com/' }
      ]
    }
  ];
  const instruments = groups.flatMap(group => group.items);
  const byId = new Map(instruments.map(item => [item.id, item]));
  const mounts = new WeakMap();
  const formattedPrice = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatEastern = new Intl.DateTimeFormat('sv-SE', {
    timeZone: eastern, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;

  function number(value) {
    if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
    const result = Number(value);
    return Number.isFinite(result) ? result : null;
  }

  function positive(value) {
    const result = number(value);
    return result > 0 ? result : null;
  }

  function eastTimestamp(value) {
    const seconds = positive(value);
    return seconds && seconds < 4102444800 ? formatEastern.format(new Date(seconds * 1000)) : '';
  }

  async function request(url, type = 'json', options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store', credentials: 'omit', ...options });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (type === 'gbk') return new TextDecoder('gbk').decode(await response.arrayBuffer());
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function eastmoneyQuotes(items, server = 'push2.eastmoney.com') {
    const ids = items.map(item => item.id).join(',');
    const fields = 'f2,f3,f4,f5,f6,f12,f13,f14,f15,f16,f17,f18,f124';
    const payload = await request(`https://${server}/api/qt/ulist.np/get?fltt=2&secids=${ids}&fields=${fields}`);
    const rows = payload?.data?.diff;
    if (!rows || typeof rows !== 'object') return [];

    return Object.values(rows).flatMap(row => {
      if (!row) return [];
      const id = `${row.f13}.${row.f12}`;
      const price = positive(row.f2);
      const move = number(row.f3);
      const timestamp = eastTimestamp(row.f124);
      if (!byId.has(id) || !price || move === null || !timestamp) return [];
      return [{ id, price, move, timestamp, date: timestamp.slice(0, 10), volume: positive(row.f5),
        high: positive(row.f15), low: positive(row.f16), source: '东方财富' }];
    });
  }

  async function tencentQuotes(items) {
    if (!items.length) return [];
    const codes = new Map(items.map(item => [item.tencent, item]));
    const payload = await request(`https://qt.gtimg.cn/q=${Array.from(codes.keys()).join(',')}`, 'gbk');
    return Array.from(payload.matchAll(/v_(us[A-Z]+)="([^"\r\n]+)"/g)).flatMap(([, symbol, raw]) => {
      const item = codes.get(symbol);
      const parts = raw.split('~');
      const expected = item?.index ? '.IXIC' : `${item?.ticker}.`;
      if (!item || !parts[2]?.startsWith(expected)) return [];
      const price = positive(parts[3]);
      const move = number(parts[32]);
      const timestamp = parts[30];
      if (!price || move === null || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp ?? '')) return [];
      const date = timestamp.slice(0, 10);
      // Field 55 is the provider's five-session move, checked against daily closes.
      const fiveDayMove = number(parts[55]);
      const fiveDay = fiveDayMove === null ? null : { start: '', end: date, move: fiveDayMove, source: '腾讯自选股' };
      return [{ id: item.id, price, move, timestamp, date, volume: positive(parts[6]),
        high: positive(parts[33]), low: positive(parts[34]), source: '腾讯自选股', fiveDay }];
    });
  }

  async function loopbackSox() {
    const result = await request('http://127.0.0.1:8781/market/overseas/sox', 'json', {
      mode: 'cors', targetAddressSpace: 'loopback'
    });
    const price = positive(result?.price);
    const move = number(result?.move);
    const date = result?.date;
    const timestamp = result?.timestamp;
    if (!price || move === null || !isoDate.test(date ?? '') ||
        !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp ?? '') || !timestamp.startsWith(date)) return [];

    const start = result.fiveDay?.start;
    const fiveDayMove = number(result.fiveDay?.move);
    const fiveDay = isoDate.test(start ?? '') && start < date && result.fiveDay?.end === date && fiveDayMove !== null
      ? { start, end: date, move: fiveDayMove, source: 'Yahoo Finance' }
      : null;
    return [{ id: '251.SOX', price, move, timestamp, date, high: positive(result.high), low: positive(result.low),
      source: 'Yahoo Finance', fiveDay }];
  }

  async function quotes() {
    const benchmarks = ['251.SOX', '100.NDX', '105.QQQ'].map(id => byId.get(id));
    const [tencent, eastmoney] = await Promise.all([
      tencentQuotes(instruments.filter(item => item.tencent)).catch(() => []),
      eastmoneyQuotes(benchmarks, 'push2delay.eastmoney.com').catch(() => [])
    ]);
    const records = new Map(eastmoney.concat(tencent).map(row => [row.id, row]));
    const missing = instruments.filter(item => !records.has(item.id));
    if (missing.length) {
      const otherMissing = missing.filter(item => item.tencent);
      const results = await Promise.all([
        otherMissing.length ? eastmoneyQuotes(otherMissing).catch(() => []) : [],
        missing.some(item => item.id === '251.SOX') ? eastmoneyQuotes(benchmarks, '82.push2.eastmoney.com').catch(() => []) : []
      ]);
      results.flat().forEach(row => {
        if (!records.has(row.id) || row.timestamp > records.get(row.id).timestamp) records.set(row.id, row);
      });
      if (!records.has('251.SOX')) {
        const [sox] = await loopbackSox().catch(() => []);
        if (sox) records.set(sox.id, sox);
      }
    }
    return records;
  }

  async function history(item, quote) {
    if (!quote) return null;
    if (quote.fiveDay) return quote.fiveDay;
    const url = `${historyBase}?secid=${item.id}&klt=101&fqt=${item.index ? 0 : 1}&lmt=8&end=20500101` +
      '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&ut=fa5fd1943c7b386f172d6893dbfba10b';
    const payload = await request(url);
    if (`${payload?.data?.market}.${payload?.data?.code}` !== item.id || !Array.isArray(payload?.data?.klines)) return null;
    const rows = new Map(payload.data.klines.flatMap(line => {
      if (typeof line !== 'string') return [];
      const [date, , raw] = line.split(',');
      const price = positive(raw);
      return isoDate.test(date) && date <= quote.date && price ? [[date, price]] : [];
    }));
    const dates = Array.from(rows.keys()).sort();
    const start = dates.at(-6);
    // Require the daily series to cover the quote's date before comparing periods.
    if (!start || dates.at(-1) !== quote.date) return null;
    return { start, end: quote.date, move: (quote.price / rows.get(start) - 1) * 100, source: '东方财富' };
  }

  function percent(value) {
    if (value === null) return '—';
    const rounded = Math.round(value * 100) / 100;
    return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}%`;
  }

  function direction(value) {
    return value > 0 ? 'is-up' : value < 0 ? 'is-down' : '';
  }

  function price(value, index) {
    return value === null || value === undefined ? '—' : `${index ? '' : '$'}${formattedPrice.format(value)}`;
  }

  function volume(value) {
    if (!value) return '—';
    if (value >= 100000000) return `${(value / 100000000).toFixed(2)} 亿股`;
    if (value >= 10000) return `${(value / 10000).toFixed(1)} 万股`;
    return `${value.toLocaleString('zh-CN')} 股`;
  }

  function movementBar(move, scale) {
    if (move === null) return '<span class="lm-us-bar" aria-hidden="true"></span>';
    const width = Math.min(Math.abs(move) / scale * 50, 50).toFixed(2);
    return `<span class="lm-us-bar ${direction(move)}" aria-hidden="true"><i style="--lm-us-width:${width}%"></i></span>`;
  }

  function groupSummary(group, rows, period) {
    if (!group.basket) return '';
    const matched = rows.filter(row => row.move !== null);
    if (!matched.length) return '';
    const dates = new Set(matched.map(row => row.range));
    if (dates.size !== 1 || matched.length !== rows.length) {
      return `<span class="lm-us-coverage">同期可比数据不足 · ${matched.length}/${rows.length} 只有涨跌数据</span>`;
    }
    const mean = matched.reduce((sum, row) => sum + row.move, 0) / matched.length;
    const rises = matched.filter(row => row.move > 0).length;
    const falls = matched.filter(row => row.move < 0).length;
    const unchanged = matched.length - rises - falls;
    return `<span class="lm-us-summary"><span>${period === 'five' ? '5 日' : '单日'}样本平均</span> <strong class="${direction(mean)}">${percent(mean)}</strong> <span>${rises} 涨 / ${falls} 跌${unchanged ? ` / ${unchanged} 平` : ''}</span></span>`;
  }

  function renderRow({ item, quote, trend, move }, scale, period) {
    const changeTitle = period === 'five' && trend ? ` title="${trend.source} · ${trend.start ? `美东 ${trend.start} 收盘至 ${trend.end} 行情` : `截至美东 ${trend.end} 的近五个交易日`}"` : '';
    const timestamp = quote ? `<time title="${quote.source} · ${quote.timestamp} 美东">${quote.timestamp.slice(0, 16)}</time><small>${quote.source}</small>` : '<span>暂缺</span>';
    const nasdaq = `https://www.nasdaq.com/market-activity/${item.ticker === 'QQQ' ? 'etf' : 'stocks'}/${item.ticker.toLowerCase()}`;
    const extended = item.index ? '' : `<small class="lm-us-extended"><a href="${nasdaq}/pre-market" target="_blank" rel="noopener noreferrer" aria-label="${item.ticker} 盘前行情">盘前</a><a href="${nasdaq}/after-hours" target="_blank" rel="noopener noreferrer" aria-label="${item.ticker} 盘后行情">盘后</a></small>`;
    return `<tr>
      <th scope="row"><a class="lm-us-ticker" target="_blank" rel="noopener noreferrer" href="${quotePage}${item.id}.html" aria-label="${item.name} ${item.ticker} 行情">${item.ticker}</a><span>${item.name}</span><small>${item.detail}</small></th>
      <td class="lm-us-price">${price(quote?.price, item.index)}</td>
      <td${changeTitle}><div class="lm-us-move"><strong class="${direction(move)}">${percent(move)}</strong>${movementBar(move, scale)}</div></td>
      <td class="lm-us-range"><span>${price(quote?.low, item.index)} – ${price(quote?.high, item.index)}</span><small>${!quote || item.index ? '' : volume(quote.volume)}</small></td>
      <td class="lm-us-time">${timestamp}</td>
      <td><a class="lm-us-official" target="_blank" rel="noopener noreferrer" href="${item.official}" aria-label="${item.name} 官方资料">官网 <span aria-hidden="true">↗</span></a>${extended}</td>
    </tr>`;
  }

  function mount(root) {
    if (!root) return () => {};
    mounts.get(root)?.();
    root.classList.add('lm-us');
    root.innerHTML = `<div class="lm-us-head">
      <div><h2>美股外围监控</h2><p>指数、存储与 CPO 代表标的，同屏查看强弱。</p></div>
      <div class="lm-us-actions">
        <div class="lm-us-period" role="group" aria-label="涨跌幅周期">
          <button type="button" aria-pressed="true" data-period="day">单日</button><button type="button" aria-pressed="false" data-period="five">近 5 日</button>
        </div>
        <button class="lm-us-refresh" type="button">刷新</button>
      </div>
    </div>
    <p class="lm-us-status" role="status" aria-live="polite"></p>
    <div class="lm-us-groups"></div>
    <p class="lm-us-foot">行情时间为美东时间。表内为美股常规时段行情，可能延迟。个股和 ETF 的盘前、盘后数据可从表内链接查看。存储和 CPO 的样本平均为所列标的的等权涨跌幅。五日涨跌以五个交易日前收盘价为基准。</p>`;

    const list = root.querySelector('.lm-us-groups');
    const status = root.querySelector('.lm-us-status');
    const refreshButton = root.querySelector('.lm-us-refresh');
    const periods = root.querySelectorAll('[data-period]');
    let records = new Map();
    let trends = new Map();
    let period = 'day';
    let loading = false;
    let loadingTrends = false;
    let failed = false;
    let attemptedTrends = false;
    let version = 0;
    let current = true;

    function render() {
      refreshButton.disabled = loading;
      periods.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === period)));
      const latest = Array.from(records.values()).reduce((date, quote) => quote.date > date ? quote.date : date, '');
      const coverage = `${records.size}/${instruments.length} 个标的有行情`;
      if (loading) status.textContent = records.size ? '正在刷新常规行情…' : '正在读取美股常规行情…';
      else if (failed) status.textContent = latest ? `行情刷新失败 · 保留美东 ${latest} 已取得的行情` : '行情暂时无法读取 · 可刷新重试或打开各标的行情页';
      else if (loadingTrends && period === 'five') status.textContent = `美东 ${latest} · 正在读取五日行情…`;
      else if (period === 'five' && attemptedTrends) status.textContent = `美东 ${latest} · ${trends.size}/${instruments.length} 个标的有可比五日行情`;
      else status.textContent = `最近行情日期（美东）${latest} · ${coverage}`;

      const rowsByGroup = groups.map(group => group.items.map(item => {
        const quote = records.get(item.id);
        const trend = trends.get(item.id);
        return { item, quote, trend, move: (period === 'five' ? trend?.move : quote?.move) ?? null,
          range: period === 'five' ? `${trend?.start}/${trend?.end}` : quote?.date };
      }));
      const scale = Math.max(1, ...rowsByGroup.flat().map(row => Math.abs(row.move ?? 0)));
      const moveLabel = period === 'five' ? '近 5 日涨跌' : '单日涨跌';
      list.innerHTML = groups.map((group, index) => {
        const rows = rowsByGroup[index];
        return `<section class="lm-us-group" aria-label="${group.name}">
          <div class="lm-us-group-head"><div><h3>${group.name}</h3><p>${group.note}</p></div>${groupSummary(group, rows, period)}</div>
          <div class="lm-us-scroll" tabindex="0" role="region" aria-label="${group.name}行情表">
            <table><thead><tr><th scope="col">标的</th><th scope="col">最新</th><th scope="col">${moveLabel}</th><th scope="col">日内区间 / 成交量</th><th scope="col">时间（美东）</th><th scope="col">资料</th></tr></thead>
            <tbody>${rows.map(row => renderRow(row, scale, period)).join('')}</tbody></table>
          </div>
        </section>`;
      }).join('');
    }

    async function loadTrends() {
      if (loadingTrends || attemptedTrends || !records.size || !current) return;
      loadingTrends = true;
      const pendingVersion = version;
      const snapshot = records;
      render();
      const results = new Map();
      for (let offset = 0; offset < instruments.length; offset += 4) {
        if (pendingVersion !== version || !current) return;
        const batch = instruments.slice(offset, offset + 4);
        const values = await Promise.all(batch.map(item => history(item, snapshot.get(item.id)).catch(() => null)));
        values.forEach((value, index) => {
          if (value) results.set(batch[index].id, value);
        });
      }
      if (pendingVersion !== version || !current) return;
      trends = results;
      loadingTrends = false;
      attemptedTrends = true;
      render();
    }

    async function refresh() {
      if (loading || !current) return;
      loading = true;
      render();
      const fresh = await quotes().catch(() => new Map());
      if (!current) return;
      loading = false;
      failed = !fresh.size;
      if (!failed) {
        records = fresh;
        version += 1;
        trends = new Map();
        loadingTrends = false;
        attemptedTrends = false;
      }
      render();
      if (period === 'five') void loadTrends();
    }

    function selectPeriod(event) {
      if (period === event.currentTarget.dataset.period) return;
      period = event.currentTarget.dataset.period;
      render();
      if (period === 'five') void loadTrends();
    }

    refreshButton.addEventListener('click', refresh);
    periods.forEach(button => button.addEventListener('click', selectPeriod));
    const interval = setInterval(() => {
      if (!root.isConnected) destroy();
      else if (document.visibilityState === 'visible' && root.getClientRects().length && !loadingTrends) void refresh();
    }, 60000);

    function destroy() {
      current = false;
      clearInterval(interval);
      refreshButton.removeEventListener('click', refresh);
      periods.forEach(button => button.removeEventListener('click', selectPeriod));
      if (mounts.get(root) === destroy) mounts.delete(root);
    }

    mounts.set(root, destroy);
    void refresh();
    return destroy;
  }

  window.LongMaiOverseas = { mount };
})();
