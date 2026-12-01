(function () {
  'use strict';

  const eastern = 'America/New_York';
  const quotePage = 'https://emwap.eastmoney.com/quote/stock/';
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
  const timeText = new Intl.DateTimeFormat('zh-CN', {
    timeZone: eastern, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const clean = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);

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

  function historyQuote(item, data) {
    const last = data?.bars?.at(-1);
    const previous = data?.bars?.at(-2);
    if (!last || !previous) return null;
    const start = data.bars.at(-6);
    return {
      id: item.id, price: last.close, move: (last.close / previous.close - 1) * 100,
      timestamp: last.date, date: last.date, volume: last.volume,
      high: last.high, low: last.low, source: data.source, daily: true, backup: Boolean(data.snapshot),
      fiveDay: start ? { start: start.date, end: last.date, move: (last.close / start.close - 1) * 100, source: data.source } : null,
    };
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

  function chartButton(item, selected) {
    return `<button class="lm-us-chart-link" type="button" data-chart-id="${item.id}" aria-pressed="${selected}" aria-label="查看 ${item.ticker} 日 K">${item.ticker} <span>日 K</span></button>`;
  }

  function quoteTime(quote, retained) {
    if (!quote) return '<small class="lm-us-missing">行情暂缺</small>';
    const when = quote.daily ? quote.date + ' · 日线' : quote.timestamp.slice(0, 16);
    const source = (quote.backup ? '备用 · ' : '') + quote.source + (retained ? ' · 上次有效' : '');
    return `<time>${clean(when)}</time><small>${clean(source)}</small>`;
  }

  function references(item, compact = false) {
    const nasdaq = `https://www.nasdaq.com/market-activity/${item.ticker === 'QQQ' ? 'etf' : 'stocks'}/${item.ticker.toLowerCase()}`;
    const extended = item.index ? '' : `<span class="lm-us-extended"><a href="${nasdaq}/pre-market" target="_blank" rel="noopener noreferrer" aria-label="${item.ticker} 盘前行情">盘前</a><a href="${nasdaq}/after-hours" target="_blank" rel="noopener noreferrer" aria-label="${item.ticker} 盘后行情">盘后</a></span>`;
    const market = compact ? `<a href="${quotePage}${item.id}.html" target="_blank" rel="noopener noreferrer">行情</a>` : '';
    return `<div class="lm-us-references"><a class="lm-us-official" target="_blank" rel="noopener noreferrer" href="${item.official}" aria-label="${item.name} 官方资料">官网 ↗</a>${market}${extended}</div>`;
  }

  function renderRow(row, scale, period, symbol) {
    const { item, quote, trend, move, retained } = row;
    const changeTitle = period === 'five' && trend ? ` title="${clean(trend.source)} · ${trend.start ? `美东 ${trend.start} 至 ${trend.end}` : `截至美东 ${trend.end}`}"` : '';
    return `<tr>
      <th scope="row">${chartButton(item, item.id === symbol)}<span>${item.name}</span><small>${item.detail}</small></th>
      <td class="lm-us-price">${price(quote?.price, item.index)}</td>
      <td${changeTitle}><div class="lm-us-move"><strong class="${direction(move)}">${percent(move)}</strong>${movementBar(move, scale)}</div></td>
      <td class="lm-us-range"><span>${quote?.low && quote?.high ? price(quote.low, item.index) + ' – ' + price(quote.high, item.index) : '暂缺'}</span><small>${!quote || item.index ? '' : volume(quote.volume)}</small></td>
      <td class="lm-us-time">${quoteTime(quote, retained)}</td>
      <td>${references(item, true)}</td>
    </tr>`;
  }

  function renderCard(row, symbol) {
    const { item, quote, move, retained } = row;
    return `<article class="lm-us-card">
      <div><strong>${item.name}</strong> <small>${item.detail}</small></div>
      <div class="lm-us-card-values"><b>${price(quote?.price, item.index)}</b><strong class="${direction(move)}">${percent(move)}</strong></div>
      <div class="lm-us-card-source">${quoteTime(quote, retained)}</div>
      ${chartButton(item, item.id === symbol)}
      <details><summary>区间与来源</summary>
        <p>最近一日区间 ${quote?.low && quote?.high ? price(quote.low, item.index) + ' – ' + price(quote.high, item.index) : '暂缺'}${item.index || !quote?.volume ? '' : ' · 成交 ' + volume(quote.volume)}</p>
        ${references(item, true)}
      </details>
    </article>`;
  }

  function mount(root) {
    if (!root) return () => {};
    mounts.get(root)?.();
    root.classList.add('lm-us');
    root.innerHTML = `<div class="lm-us-head">
      <div><h2>美股外围监控</h2><p class="lm-us-clock"></p></div>
      <button class="lm-us-refresh" type="button">刷新行情</button>
    </div>
    <section class="lm-us-chart" aria-label="美股日 K">
      <div class="lm-us-chart-toolbar">
        <div class="lm-us-bench" aria-label="主要指数"> ${groups[0].items.map(item => chartButton(item, item.id === '105.QQQ')).join('')}</div>
        <div class="lm-us-period" role="group" aria-label="日 K 交易日范围">
          <button type="button" data-window="20" aria-pressed="false">20 日</button><button type="button" data-window="60" aria-pressed="true">60 日</button><button type="button" data-window="120" aria-pressed="false">120 日</button>
        </div>
      </div>
      <div class="lm-us-chart-body"></div>
      <p class="lm-us-chart-note">日 K 按美东交易日排列。最近一根若处于常规交易时段，仍可能变化。</p>
    </section>
    <div class="lm-us-list-toolbar"><h3>板块与个股</h3><div class="lm-us-period" role="group" aria-label="列表涨跌幅周期">
      <button type="button" aria-pressed="true" data-period="day">单日涨跌</button><button type="button" aria-pressed="false" data-period="five">5 日涨跌</button>
    </div></div>
    <p class="lm-us-status" role="status" aria-live="polite"></p>
    <div class="lm-us-groups"></div>
    <p class="lm-us-foot">报价为美东常规时段，可能延迟。板块样本为所列代表股的等权涨跌幅。五日涨跌以五个交易日前的收盘价为基准。</p>`;

    const list = root.querySelector('.lm-us-groups');
    const status = root.querySelector('.lm-us-status');
    const refreshButton = root.querySelector('.lm-us-refresh');
    const chartRoot = root.querySelector('.lm-us-chart-body');
    const chartSection = root.querySelector('.lm-us-chart');
    const chartNote = root.querySelector('.lm-us-chart-note');
    const records = new Map();
    const histories = new Map();
    const pendingHistories = new Map();
    const controller = new AbortController();
    let selected = '105.QQQ';
    let activeHistory = null;
    let destroyChart = null;
    let windowBars = 60;
    let period = 'day';
    let loading = false;
    let failed = false;
    let freshIds = new Set();
    let current = true;

    function getHistory(item, force = false) {
      const cached = histories.get(item.id);
      if (!force && cached && Date.now() - cached.loadedAt < 300000) return Promise.resolve(cached.data);
      if (pendingHistories.has(item.id)) return pendingHistories.get(item.id);
      const pending = window.LongMaiOverseasHistory.load(item, { signal: controller.signal, force }).then(data => {
        if (!data?.bars?.length || (cached?.data?.bars.at(-1)?.date > data.bars.at(-1).date)) return cached?.data || null;
        histories.set(item.id, { data, loadedAt: Date.now() });
        return data;
      }, () => cached?.data || null).finally(() => pendingHistories.delete(item.id));
      pendingHistories.set(item.id, pending);
      return pending;
    }

    function updateButtons() {
      root.querySelectorAll('[data-chart-id]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.chartId === selected)));
      root.querySelectorAll('[data-window]').forEach(button => button.setAttribute('aria-pressed', String(+button.dataset.window === windowBars)));
      root.querySelectorAll('[data-period]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === period)));
    }

    function drawChart() {
      destroyChart?.();
      const item = byId.get(selected);
      const data = activeHistory;
      if (!data?.bars?.length) {
        chartRoot.innerHTML = `<p class="lm-us-chart-empty">${item.ticker} 日 K 暂未取得 <button class="lm-us-refresh" type="button" data-chart-retry>重试</button></p>`;
        return;
      }
      const bars = data.bars.slice(-windowBars);
      chartNote.textContent = `美东 ${bars[0].date} 至 ${bars.at(-1).date} · ${bars.length} 个交易日${data.snapshot ? ' · 备用快照' : ''}${data.adjusted ? ' · 前复权' : ''}。最近一根在常规交易时段内可能变化。`;
      destroyChart = window.LongMaiOverseasCandles.mount(chartRoot, {
        symbol: item.ticker, name: item.name, bars, source: data.source,
      });
    }

    async function selectChart(id, scroll = false, force = false) {
      const item = byId.get(id);
      if (!item) return;
      if (selected !== id || !activeHistory || force) {
        if (selected !== id) activeHistory = null;
        selected = id;
        updateButtons();
        if (!activeHistory) {
          destroyChart?.();
          chartRoot.innerHTML = `<p class="lm-us-chart-empty" role="status">正在读取 ${item.ticker} 日 K…</p>`;
          chartNote.textContent = '日期按美东交易日排列';
        }
        const result = await getHistory(item, force);
        if (current && selected === id) {
          activeHistory = result;
          drawChart();
        }
      }
      if (current && scroll) chartSection.scrollIntoView({ block: 'start', behavior: 'auto' });
    }

    function render() {
      refreshButton.disabled = loading;
      const local = window.LM?.beijingMarketClock();
      root.querySelector('.lm-us-clock').textContent = '当前美东 ' + timeText.format(new Date())
        + (local?.time ? ' · 北京 ' + local.time : '');
      const latest = Array.from(records.values()).reduce((date, quote) => quote.date > date ? quote.date : date, '');
      const covered = period === 'five' ? [...records.values()].filter(quote => quote.fiveDay).length : records.size;
      const coverageText = period === 'five' ? '有 5 日涨跌' : '有行情';
      const days = latest ? '最新行情日（美东）' + latest + ' · ' : '';
      const suffix = loading ? ' · 刷新中' : failed && records.size ? ' · 刷新未返回新值' : '';
      status.textContent = days + covered + '/' + instruments.length + ' ' + coverageText + suffix;

      const rowsByGroup = groups.map(group => group.items.map(item => {
        const quote = records.get(item.id);
        const trend = quote?.fiveDay;
        return { item, quote, trend, move: (period === 'five' ? trend?.move : quote?.move) ?? null,
          retained: Boolean(quote && !quote.backup && (!loading && !freshIds.has(item.id) || quote.date < latest)),
          range: period === 'five' ? `${trend?.start}/${trend?.end}` : quote?.date };
      }));
      const scale = Math.max(1, ...rowsByGroup.flat().map(row => Math.abs(row.move ?? 0)));
      const moveLabel = period === 'five' ? '近 5 日涨跌' : '单日涨跌';
      const widths = [...list.querySelectorAll('.lm-us-scroll')].map(box => box.scrollLeft);
      const expanded = [...list.querySelectorAll('.lm-us-card details[open]')].map(details => details.parentNode.querySelector('[data-chart-id]').dataset.chartId);
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.chartId : null;
      list.innerHTML = groups.map((group, index) => {
        const rows = rowsByGroup[index];
        return `<section class="lm-us-group" aria-label="${group.name}">
          <div class="lm-us-group-head"><div><h3>${group.name}</h3><p>${group.note}</p></div>${groupSummary(group, rows, period)}</div>
          <div class="lm-us-scroll" tabindex="0" role="region" aria-label="${group.name}行情表">
            <table><thead><tr><th scope="col">标的</th><th scope="col">最新</th><th scope="col">${moveLabel}</th><th scope="col">最近一日区间 / 成交量</th><th scope="col">行情时点（美东）</th><th scope="col">资料</th></tr></thead>
            <tbody>${rows.map(row => renderRow(row, scale, period, selected)).join('')}</tbody></table>
          </div>
          <div class="lm-us-cards">${rows.map(row => renderCard(row, selected)).join('')}</div>
        </section>`;
      }).join('');
      list.querySelectorAll('.lm-us-scroll').forEach((box, index) => { box.scrollLeft = widths[index] || 0; });
      list.querySelectorAll('.lm-us-card').forEach(card => {
        card.querySelector('details').open = expanded.includes(card.querySelector('[data-chart-id]').dataset.chartId);
      });
      if (focused) [...list.querySelectorAll('[data-chart-id]')].find(button => button.dataset.chartId === focused && button.getClientRects().length)?.focus({ preventScroll: true });
      updateButtons();
    }

    function applyQuotes(rows) {
      if (!current || !rows.length) return;
      for (const quote of rows) {
        const prior = records.get(quote.id);
        if (!prior || quote.timestamp >= prior.timestamp) {
          records.set(quote.id, quote);
          if (!quote.backup) freshIds.add(quote.id);
        }
      }
      render();
    }

    async function refresh(event) {
      if (loading || !current) return;
      loading = true;
      freshIds = new Set();
      render();
      const manually = event?.type === 'click';
      if (manually && selected !== '251.SOX') void selectChart(selected, false, true);
      const stocks = instruments.filter(item => item.tencent);
      const direct = tencentQuotes(stocks).catch(() => []).then(async rows => {
        applyQuotes(rows);
        const known = new Set(rows.map(quote => quote.id));
        const missing = stocks.filter(item => !known.has(item.id));
        if (missing.length) applyQuotes(await eastmoneyQuotes(missing).catch(() => []));
      });
      const sox = byId.get('251.SOX');
      await Promise.allSettled([direct, getHistory(sox, manually).then(data => {
        const quote = historyQuote(sox, data);
        if (quote) applyQuotes([quote]);
        if (data && current && selected === sox.id && data !== activeHistory) {
          activeHistory = data;
          drawChart();
        }
      })]);
      if (!current) return;
      loading = false;
      failed = !freshIds.size;
      render();
    }

    function interact(event) {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-chart-retry')) {
        void selectChart(selected, false, true);
      } else if (button.dataset.chartId) {
        if (list.contains(button)) chartSection.scrollIntoView({ block: 'start', behavior: 'auto' });
        void selectChart(button.dataset.chartId);
      } else if (button.dataset.window) {
        windowBars = +button.dataset.window;
        updateButtons();
        if (activeHistory) drawChart();
      } else if (button.dataset.period && period !== button.dataset.period) {
        period = button.dataset.period;
        render();
      }
    }

    refreshButton.addEventListener('click', refresh);
    root.addEventListener('click', interact);
    const interval = setInterval(() => {
      if (!root.isConnected) destroy();
      else if (document.visibilityState === 'visible' && root.getClientRects().length) void refresh();
    }, 60000);

    function destroy() {
      current = false;
      controller.abort();
      destroyChart?.();
      clearInterval(interval);
      refreshButton.removeEventListener('click', refresh);
      root.removeEventListener('click', interact);
      if (mounts.get(root) === destroy) mounts.delete(root);
    }

    mounts.set(root, destroy);
    void refresh();
    void selectChart(selected);
    return destroy;
  }

  window.LongMaiOverseas = { mount };
})();
