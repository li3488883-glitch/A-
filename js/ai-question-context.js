(() => {
  const DATE = /^\d{8}$/;
  const CODE = /^\d{6}$/;
  const MARKET_ID = /^[012]\.\d{6}$/;
  const QUOTE_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const STOCK_QUERY = /能不能买|还能买吗|可不可以买|可以买|能买吗|能否买|适合买|是否值得|值得买|怎么看|怎么样|怎么走|如何看|还能|适合|能不能|有没有|能否|可不可以|买入|卖出|加仓|减仓|持有|追高|低吸|支撑位|压力位|给我|分析一下|分析|看一下|请问|这个|这支|这只|股票|个股|标的|今天|现在|目前|昨天|明天|盘中|走势|行情|股价|近期|短线|买|卖/g;
  const STOCK_INTENT = /买|卖|持有|加仓|减仓|这只|这支|个股|股票|股价|支撑位|压力位|标的|低吸|追高/;

  function withNumbers(target, values) {
    for (const [key, value] of Object.entries(values)) {
      if (Number.isFinite(value)) target[key] = value;
    }
    return target;
  }

  function marketAt(state, date) {
    const bar = state.liveSse?.ymd === date ? state.liveSse : state.sseBars?.find(item => item.ymd === date);
    const day = state.dayCache?.get(date);
    const archive = state.localArchive?.[date];
    const verifiedPools = [day?.zt, day?.dt, day?.zb].every(pool => pool?.date === date);
    const archiveSource = { em: "东方财富", xgb: "选股宝" }[archive?.src];
    if (!bar && !verifiedPools && !archiveSource) return null;

    const result = { date };
    if (bar?.quoteAt && QUOTE_TIME.test(bar.quoteTime) && bar.quoteSource) {
      result.quote_time = bar.quoteTime;
      result.source = "上证指数：" + bar.quoteSource;
    } else if (bar) {
      result.source = "上证指数日K";
    }
    if (verifiedPools || archiveSource) {
      const label = verifiedPools ? "东方财富当日涨跌停池" : archiveSource + "收盘归档";
      result.source = result.source ? result.source + "；" + label : label;
    }
    return withNumbers(result, {
      index_change_pct: bar?.pct,
      zt: verifiedPools ? day.zt.total : archiveSource ? archive.ztTotal : undefined,
      dt: verifiedPools ? day.dt.total : archiveSource ? archive.dtTotal : undefined,
      zb: verifiedPools ? day.zb.total : archiveSource ? archive.zbTotal : undefined,
      blow_rate: verifiedPools ? day.blowRate : archiveSource ? archive.blowRate : undefined,
      emotion: verifiedPools ? day.emoScore : archiveSource ? archive.emoScore : undefined,
      max_board: verifiedPools ? day.maxB : archiveSource ? archive.maxB : undefined,
    });
  }

  function identity(code, name, marketId) {
    if (!CODE.test(code) || typeof name !== "string" || name.length > 30 || !name.trim()) return null;
    const secid = typeof marketId === "string" && MARKET_ID.test(marketId) && marketId.endsWith("." + code)
      ? marketId : (/^6/.test(code) ? "1." : "0.") + code;
    return { code, name: name.trim(), market_id: secid };
  }

  function poolMatches(state, date, question, explicitCode) {
    const day = state.dayCache?.get(date);
    const known = state.selectedYmd === date ? [...(state.unifiedStocks || [])] : [];
    for (const pool of [day?.zt, day?.dt, day?.zb]) {
      for (const row of pool?.pool || []) known.push({ code: row.c, name: row.n, secid: row.m + "." + row.c });
    }
    return known.map(row => identity(String(row.code || ""), row.name, row.secid)).filter(stock =>
      stock && (explicitCode ? explicitCode === stock.code : stock.name.length >= 2 && question.includes(stock.name)));
  }

  function distinctMatches(matches) {
    const unique = [...new Map(matches.map(match => [match.code, match])).values()];
    // If a short issuer name occurs only within another complete issuer name, prefer the full name.
    return unique.filter(match => !unique.some(other => other !== match && other.name.length > match.name.length && other.name.includes(match.name)));
  }

  function searchTerms(question) {
    const pieces = question.replace(STOCK_QUERY, " ").split(/[\s，。,：:；;？！?!、（）()\d]+/u);
    const words = pieces.map(piece => piece.replace(/^(?:一下|看看|想看|看看|的|了|是)/, ""));
    return [...new Set(words.filter(term => /^(?:\*?ST)?[\p{Script=Han}A-Za-z]{2,8}$/iu.test(term) &&
      !/^(?:大盘|指数|行情|市场|收盘|盘面|复盘|情绪|涨停|跌停|成交|继续|一点)$|账号|密码|工资|余额|身份证|手机号|我的|我有|我把|个人|地址/.test(term)))].slice(0, 3);
  }

  async function findStock(app, date, question) {
    const codes = [...new Set([...question.matchAll(/(?:^|[^\d])(\d{6})(?=$|[^\d])/g)].map(match => match[1]))];
    const stockIntent = codes.length > 0 || STOCK_INTENT.test(question);
    if (codes.length > 1) return { requested: true };
    const explicitCode = codes[0];
    const pool = distinctMatches(poolMatches(app.ST, date, question, explicitCode));
    if (pool.length > 1) return { requested: true };
    if (pool.length === 1) return { stock: pool[0], requested: true };
    const terms = explicitCode ? [explicitCode] : searchTerms(question);
    if (typeof app.apiGlobalSearch !== "function" || !terms.length) return { requested: stockIntent };

    const groups = await Promise.all(terms.map(term => app.apiGlobalSearch(term).catch(() => [])));
    const matches = distinctMatches(groups.flatMap((group, i) => group.map(row =>
      identity(String(row.Code || ""), row.Name, row.QuoteID)
    ).filter(stock => stock && (explicitCode ? stock.code === explicitCode
      : stock.name.length >= 2 && question.includes(stock.name) && terms[i].includes(stock.name)))));
    return { ...(matches.length === 1 ? { stock: matches[0] } : {}), requested: matches.length > 0 || stockIntent };
  }

  function bounded(task, milliseconds, fallback) {
    let timeout;
    return Promise.race([Promise.resolve().then(task).catch(() => fallback), new Promise(resolve => {
      timeout = setTimeout(() => resolve(fallback), milliseconds);
    })]).finally(() => clearTimeout(timeout));
  }

  function validBars(rows, end, current) {
    if (!Array.isArray(rows)) return [];
    const dates = new Set();
    return rows.filter(bar => {
      if (!DATE.test(bar?.ymd) || bar.ymd > end || (current && bar.ymd === end) || dates.has(bar.ymd) ||
          ![bar.o, bar.c, bar.h, bar.l].every(value => Number.isFinite(value) && value > 0) ||
          bar.l > Math.min(bar.o, bar.c) || bar.h < Math.max(bar.o, bar.c)) return false;
      dates.add(bar.ymd);
      return true;
    }).sort((a, b) => a.ymd.localeCompare(b.ymd)).slice(-18).map(bar => withNumbers({ date: bar.ymd }, {
      open: bar.o, close: bar.c, high: bar.h, low: bar.l, change_pct: bar.pct,
      volume_shares: bar.volumeShares, amount_yuan: bar.amountYuan,
    }));
  }

  async function collect(date, question) {
    if (typeof date !== "string" || !DATE.test(date) || typeof question !== "string") return { stock_requested: false };
    const app = window.LM;
    if (!app?.ST || !app.beijingMarketClock) return { stock_requested: STOCK_INTENT.test(question) };
    const market = marketAt(app.ST, date);
    const { stock, requested } = await findStock(app, date, question);
    const context = {
      ...(market ? { market } : {}), stock_requested: requested,
      muzi: window.LongMaiMuziUI?.questionEvidence(date, stock?.code),
    };
    if (!stock) return context;

    const session = app.beijingMarketClock();
    const current = session.ymd === date;
    const [rows, quote] = await Promise.all([
      bounded(() => app.apiQuestionStockHistory(stock.market_id, date), 5500, []),
      current && session.weekday && session.minutes >= 570
        ? bounded(() => app.apiQuestionStockQuote(stock.market_id, session), 4500, null) : null,
    ]);
    const hasQuote = quote?.ymd === date && Number.isFinite(quote.quoteAt) && QUOTE_TIME.test(quote.quoteTime) && quote.quoteSource;
    stock.bars = validBars(rows, date, current && (hasQuote || session.minutes < 900));
    if (stock.bars.length) {
      stock.history_source = rows.find(row => row.ymd === stock.bars.at(-1).date)?.historySource;
    }
    if (hasQuote) {
      stock.quote_date = date;
      stock.quote_time = quote.quoteTime;
      stock.source = quote.quoteSource;
      withNumbers(stock, {
        price: quote.c, change_pct: quote.pct, open: quote.o, high: quote.h, low: quote.l, prev_close: quote.prev,
        volume_shares: Number.isFinite(quote.volumeLots) ? quote.volumeLots * 100 : undefined,
        amount_yuan: quote.amountYuan,
      });
    }
    context.stock = stock;
    return context;
  }

  window.LongMaiQuestionContext = { collect };
})();
