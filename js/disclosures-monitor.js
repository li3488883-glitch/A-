(() => {
  "use strict";

  const NEWS_HOME = "https://kuaixun.eastmoney.com/";
  const BILLBOARD_HOME = "https://data.eastmoney.com/stock/lhb.html";
  const ANNOUNCEMENT_HOME = "https://data.eastmoney.com/notices/";
  const BILLBOARD_API = "https://datacenter-web.eastmoney.com/api/data/v1/get";
  const ANNOUNCEMENT_API = "https://np-anotice-stock.eastmoney.com/api/security/ann";
  const BSE_REGULATION_API = "https://www.bse.cn/superviseDynamicController/superviseDynamicInfoResult.do";
  const SSE_LOCAL_API = "http://127.0.0.1:8781/market/regulation/sse";
  const OFFICIAL = [
    {
      name: "上交所",
      trades: "https://www.sse.com.cn/disclosure/diclosure/public/",
      surveillance: "https://www.sse.com.cn/regulation/trading/dynamic/",
      notices: "https://www.sse.com.cn/disclosure/listedinfo/announcement/",
      extra: [
        ["主板严重异常波动", "https://www.sse.com.cn/disclosure/diclosure/ycjyxx/main/"],
        ["科创板严重异常波动", "https://www.sse.com.cn/disclosure/diclosure/ycjyxx/star/"],
        ["沪市周度监管", "https://www.sse.com.cn/aboutus/mediacenter/conference/"]
      ]
    },
    {
      name: "深交所",
      trades: "https://www.szse.cn/disclosure/deal/public/index.html",
      surveillance: "https://www.szse.cn/disclosure/supervision/dynamic/index.html",
      notices: "https://www.szse.cn/disclosure/listed/notice/index.html"
    },
    {
      name: "北交所",
      trades: "https://www.bse.cn/disclosure/tradepublic.html",
      surveillance: "https://www.bse.cn/disclosure/trade_supervise.html",
      notices: "https://www.bse.cn/disclosure/announcement.html",
      extra: [["监管动态", "https://www.bse.cn/disclosure/supervise_dynamic.html"]]
    }
  ];

  const pageSize = 20;
  const noticeTypes = ["严重异常波动", "异常波动", "交易风险提示", "风险警示及退市", "停牌核查"];
  const exchangeDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });
  const exchangeTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  let regulationRequestId = 0;

  function escapeHtml(value) {
    const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, char => escapes[char]);
  }

  function externalLink(url, label, className = "") {
    return '<a href="' + escapeHtml(url) + '" class="' + escapeHtml(className) +
      '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + " ↗</a>";
  }

  function renderNews(news) {
    const title = String(news?.title || "").trim();
    const summary = String(news?.summary || "").trim();
    const code = String(news?.code || "");
    if (!title && !summary) return "";
    const href = /^\d{18}$/.test(code) ? "https://finance.eastmoney.com/a/" + code + ".html" : "";
    const lead = title || summary;
    const excerpt = title && summary !== title ? summary.replace(/^【[^】]*】/, "").trim() : "";
    return (href ? externalLink(href, lead, "lm-news-link") : '<strong>' + escapeHtml(lead) + "</strong>") +
      (excerpt ? '<div class="lm-news-excerpt">' + escapeHtml(excerpt) + "</div>" : "") +
      (href ? "" : '<div>' + externalLink(NEWS_HOME, "查看快讯列表") + "</div>");
  }

  function normalizeDate(value) {
    const valueAsString = String(value ?? "").replaceAll("-", "");
    if (!/^\d{8}$/.test(valueAsString)) return exchangeDate.format(new Date());
    const iso = valueAsString.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const parsed = new Date(iso);
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().startsWith(iso)
      ? iso
      : exchangeDate.format(new Date());
  }

  async function requestJson(base, params, signal, options = {}) {
    const url = new URL(base);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    const timeout = setTimeout(abort, 10000);
    try {
      const response = await fetch(url, { ...options, signal: request.signal, credentials: "omit" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return await response.json();
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  }

  async function loadBillboard(date, signal) {
    const params = {
      reportName: "RPT_DAILYBILLBOARD_DETAILSNEW",
      columns: "SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,TRADE_ID,CHANGE_TYPE,MARKET,CHANGE_RATE,TURNOVERRATE,EXPLANATION,BILLBOARD_BUY_AMT,BILLBOARD_SELL_AMT,BILLBOARD_NET_AMT",
      filter: "(TRADE_DATE='" + date + "')",
      pageNumber: 1, pageSize: 500,
      sortColumns: "BILLBOARD_NET_AMT", sortTypes: -1,
      source: "WEB", client: "WEB"
    };
    const response = await requestJson(BILLBOARD_API, params, signal);
    if (response.code === 9201) return [];
    if (!response.success || !Array.isArray(response.result?.data)) throw new Error("龙虎榜返回异常");
    return response.result.data.filter(row => String(row.TRADE_DATE).slice(0, 10) === date &&
      /^\d{6}$/.test(String(row.SECURITY_CODE)));
  }

  function classifyNotice(title) {
    const categories = [];
    if (/严重异常波动/.test(title)) {
      categories.push(noticeTypes[0]);
    } else if (/(?:股票|股价|证券|交易).{0,16}异常波动/.test(title)) {
      categories.push(noticeTypes[1]);
    }
    if (/(?:交易|市场炒作|异常波动).{0,8}风险/.test(title)) categories.push(noticeTypes[2]);
    if (/(?:退市|终止上市|风险警示)/.test(title)) categories.push(noticeTypes[3]);
    if (/(?:停牌核查|停牌自查)/.test(title)) categories.push(noticeTypes[4]);
    return categories;
  }

  async function loadNotices(date, signal) {
    const params = {
      sr: -1, page_size: 100, page_index: 1,
      ann_type: "SHA,CYB,SZA,BJA,INV", client_source: "web",
      f_node: 3, s_node: 0, begin_time: date, end_time: date
    };
    async function fetchPage(index) {
      const response = await requestJson(ANNOUNCEMENT_API, { ...params, page_index: index }, signal);
      if (Number(response.success) !== 1 || !Array.isArray(response.data?.list)) {
        throw new Error("公告返回异常");
      }
      return response.data;
    }
    const first = await fetchPage(1);
    const pages = Math.max(Math.ceil(Number(first.total_hits) / params.page_size), 1);
    const rest = await Promise.allSettled(Array.from({ length: Math.min(pages, 4) - 1 },
      (_, index) => fetchPage(index + 2)));
    const rows = first.list.concat(...rest.flatMap(result => result.status === "fulfilled" ? [result.value.list] : []));
    const unique = new Map();
    for (const entry of rows) {
      const title = String(entry.title_ch || entry.title || "").trim();
      const categories = classifyNotice(title);
      if (categories.length && String(entry.notice_date).slice(0, 10) === date &&
          /^AN\d{18}$/.test(String(entry.art_code))) {
        unique.set(entry.art_code, { ...entry, title, categories });
      }
    }
    return { rows: [...unique.values()], incomplete: pages > 4 || rest.some(result => result.status === "rejected") };
  }

  function loadRegulationBulletins(date, signal) {
    // The BSE public supervision page offers this read-only list as JSONP.
    const callback = "lmBseBulletins" + (++regulationRequestId);
    const start = new Date(date);
    start.setUTCDate(start.getUTCDate() - 30);
    const query = new URL(BSE_REGULATION_API);
    query.search = new URLSearchParams({
      page: "0", siteId: "6", keyword: "",
      startTime: start.toISOString().slice(0, 10), endTime: date, callback
    });
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error("请求取消"));
        return;
      }
      const script = document.createElement("script");
      const timeout = setTimeout(fail, 7500);
      function cleanUp() {
        delete window[callback];
        script.remove();
        clearTimeout(timeout);
        signal.removeEventListener("abort", fail);
      }
      function fail() {
        cleanUp();
        reject(new Error("北交所监管动态暂不可用"));
      }
      window[callback] = result => {
        const records = result?.[0]?.pageList?.content;
        if (!Array.isArray(records)) {
          fail();
          return;
        }
        cleanUp();
        resolve(records.filter(record =>
          record.title && /^\d{4}-\d{2}-\d{2}$/.test(record.publishDateStr) && record.publishDateStr <= date &&
          /^\/uploads\/6\/file\/public\/\d{6}\/[a-z0-9_]+\.pdf$/i.test(record.filePath)
        ).sort((a, b) => b.publishDateStr.localeCompare(a.publishDateStr)).slice(0, 3));
      };
      script.async = true;
      script.src = query.href;
      script.onerror = fail;
      signal.addEventListener("abort", fail, { once: true });
      document.head.append(script);
    });
  }

  async function loadSseRegulation(date, signal) {
    const dateKey = date.replaceAll("-", "");
    const response = await requestJson(SSE_LOCAL_API, { date: dateKey }, signal, {
      mode: "cors", targetAddressSpace: "loopback"
    });
    if (response.date !== dateKey || !Array.isArray(response.markets)) {
      throw new Error("上交所数据格式异常");
    }
    return response.markets;
  }

  function amount(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
    const yuan = Number(value);
    return Math.abs(yuan) >= 1e8 ? (yuan / 1e8).toFixed(2) + "亿" : (yuan / 1e4).toFixed(2) + "万";
  }

  function percent(value) {
    return value !== null && value !== undefined && Number.isFinite(Number(value))
      ? Number(value).toFixed(2) + "%"
      : "—";
  }

  function renderBillboard(container, state) {
    const { date, board, page, sort } = state;
    if (!board || board.error) {
      container.innerHTML = '<p class="lm-disclosure-status">' +
        (board?.error ? "龙虎榜暂时连接失败，可刷新或打开来源查看。" : "正在查询龙虎榜…") + "</p>";
      return;
    }
    if (!board.data.length) {
      const pending = date === exchangeDate.format(new Date()) && exchangeTime.format(new Date()) < "15:00";
      container.innerHTML = '<p class="lm-disclosure-status">' + (pending
        ? "当日收盘龙虎榜待发布。"
        : "来源暂未返回该交易日的龙虎榜记录。") + "</p>";
      return;
    }
    const getNetAmount = row => row.BILLBOARD_NET_AMT;
    const sorted = board.data.slice().sort((a, b) => {
      const aNet = getNetAmount(a);
      const bNet = getNetAmount(b);
      if (aNet == null || bNet == null) return Number(aNet == null) - Number(bNet == null);
      return sort === "sell" ? aNet - bNet : bNet - aNet;
    });
    const pages = Math.ceil(sorted.length / pageSize);
    const stockCount = new Set(sorted.map(row => row.SECURITY_CODE)).size;
    const rows = sorted.slice((page - 1) * pageSize, page * pageSize).map(row => {
      const net = getNetAmount(row);
      const trend = net > 0 ? "lm-disclosure-rise" : net < 0 ? "lm-disclosure-fall" : "";
      const detail = "https://data.eastmoney.com/stock/lhb," + date + "," + row.SECURITY_CODE + ".html";
      return "<tr><th scope=\"row\">" +
        externalLink(detail, row.SECURITY_NAME_ABBR || row.SECURITY_CODE) +
        '<span class="lm-disclosure-code">' + row.SECURITY_CODE + "</span></th>" +
        "<td>" + percent(row.CHANGE_RATE) + "</td><td>" + percent(row.TURNOVERRATE) + "</td>" +
        "<td>" + amount(row.BILLBOARD_BUY_AMT) + "</td><td>" + amount(row.BILLBOARD_SELL_AMT) + "</td>" +
        '<td class="' + trend + '">' + amount(net) + "</td><td>" + escapeHtml(row.EXPLANATION || "—") + "</td></tr>";
    }).join("");
    container.innerHTML =
      '<div class="lm-disclosure-toolbar"><span>' + stockCount + " 只 · " + sorted.length + " 条上榜记录</span>" +
      '<label>净买额 <select aria-label="龙虎榜净买额排序" data-lm-disclosure="sort">' +
      '<option value="buy"' + (sort === "buy" ? " selected" : "") + '>从高到低</option>' +
      '<option value="sell"' + (sort === "sell" ? " selected" : "") + '>从低到高</option></select></label></div>' +
      '<div class="lm-disclosure-table-wrap" tabindex="0" role="region" aria-label="龙虎榜明细">' +
      '<table class="lm-disclosure-table"><thead><tr><th scope="col">个股</th><th scope="col">涨跌幅</th>' +
      '<th scope="col">换手率</th><th scope="col">买入额</th><th scope="col">卖出额</th>' +
      '<th scope="col">净买额</th><th scope="col">上榜原因</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<div class="lm-disclosure-toolbar lm-disclosure-pagination"><span>同一只股票可因不同上榜原因出现多条记录。</span>' +
      '<span><button class="zbtn" data-lm-disclosure="prev" type="button"' + (page === 1 ? " disabled" : "") +
      '>上一页</button> ' + page + " / " + pages +
      ' <button class="zbtn" data-lm-disclosure="next" type="button"' + (page >= pages ? " disabled" : "") +
      ">下一页</button></span></div>";
  }

  function renderNotices(container, state) {
    const { notices, type } = state;
    if (!notices || notices.error) {
      container.innerHTML = '<p class="lm-disclosure-status">' +
        (notices?.error ? "公告接口暂时连接失败，可刷新或打开交易所官网查看。" : "正在查询上市公司公告…") + "</p>";
      return;
    }
    const data = notices.data;
    const options = ["全部", ...noticeTypes].map(value =>
      '<option value="' + value + '"' + (value === type ? " selected" : "") + ">" + value + "</option>"
    ).join("");
    const rows = data.rows.filter(row => type === "全部" || row.categories.includes(type));
    const listings = rows.map(row => {
      const codes = (row.codes || []).filter(item => /^\d{6}$/.test(String(item.stock_code)));
      const stock = codes.find(item => String(item.ann_type).split(",").includes("A"));
      const code = stock?.stock_code || codes[0]?.stock_code;
      const link = code ? "https://data.eastmoney.com/notices/detail/" + code + "/" + row.art_code + ".html"
        : "https://pdf.dfcfw.com/pdf/H2_" + row.art_code + "_1.pdf";
      return "<li>" + externalLink(link, row.title) + '<span class="lm-disclosure-tags">' +
        row.categories.map(category => '<span class="lm-disclosure-tag">' + category + "</span>").join("") +
        (code ? '<span class="lm-disclosure-code">' + code + "</span>" : "") + "</span></li>";
    }).join("");
    container.innerHTML = '<div class="lm-disclosure-toolbar"><span>' + rows.length +
      ' 条公告</span><label>公告类型 <select aria-label="公告类型" data-lm-disclosure="type">' + options +
      "</select></label></div>" +
      (data.incomplete ? '<p class="lm-disclosure-status">部分公告页暂未加载，已显示取得的数据。</p>' : "") +
      (listings ? '<ul class="lm-disclosure-notice-list">' + listings + "</ul>" :
        '<p class="lm-disclosure-status">所选日期的已收录公告中暂无此类记录。</p>');
  }

  function renderRegulation(container, state) {
    const { bulletins } = state;
    if (!bulletins || bulletins.error || !bulletins.data.length) {
      const message = !bulletins ? "正在查询北交所监管动态…" : bulletins.error
        ? "北交所监管动态暂未连接，可从下方官网查看。"
        : "北交所来源在所选日期前近 30 天未返回监管动态。";
      container.innerHTML = '<p class="lm-disclosure-status">' + message + "</p>";
      return;
    }
    container.innerHTML = '<ul class="lm-disclosure-bulletins">' + bulletins.data.map(bulletin =>
      '<li><time datetime="' + bulletin.publishDateStr + '">' + bulletin.publishDateStr + "</time>" +
      externalLink("https://www.bse.cn" + bulletin.filePath, bulletin.title) + "</li>"
    ).join("") + "</ul>";
  }

  function renderSseRegulation(container, state) {
    const { sse } = state;
    if (!sse || sse.error) {
      container.innerHTML = '<p class="lm-disclosure-status">' + (sse?.error
        ? "本机上交所数据服务暂未连接，可从下方官网查看。"
        : "正在查询上交所主板与科创板…") + "</p>";
      return;
    }
    container.innerHTML = sse.data.map(market => {
      const name = escapeHtml(market.name);
      const rows = Array.isArray(market.rows) ? market.rows : [];
      const list = rows.map(row => {
        if (!/^\d{6}$/.test(row.code) ||
            !/^https:\/\/www\.sse\.com\.cn\/disclosure\/diclosure\/ycjyxx\/(?:main|star)\/detail\.shtml\?/.test(row.href)) {
          return "";
        }
        const period = row.periodStart && row.periodEnd ? row.periodStart + " 至 " + row.periodEnd : "";
        const deviation = Number.isFinite(row.deviation) ? "累计偏离 " + percent(row.deviation) : "";
        return "<li>" + externalLink(row.href, row.name) +
          '<span class="lm-disclosure-code">' + escapeHtml(row.code) + "</span>" +
          '<span>' + escapeHtml([row.reason, period, deviation].filter(Boolean).join(" · ")) + "</span></li>";
      }).join("");
      const status = market.status === "ok" ? "所选日期暂未返回严重异常波动记录。"
        : market.status === "pending" ? "来源尚未返回所选日期数据。" : "该板数据暂未连接。";
      return '<div class="lm-disclosure-sse-market"><strong>' + name + "</strong>" + (list
        ? '<ul class="lm-disclosure-bulletins">' + list + "</ul>"
        : '<p class="lm-disclosure-status">' + status + "</p>") + "</div>";
    }).join("");
  }

  function mount(root, initialDate) {
    if (!(root instanceof HTMLElement)) return;
    if (root.dataset.lmDisclosuresMounted) return;
    root.dataset.lmDisclosuresMounted = "true";
    root.classList.add("lm-disclosures");
    root.innerHTML =
      '<div class="lm-disclosure-header"><h2>龙虎榜与交易监管</h2><time data-lm-disclosure-date></time>' +
      '<button type="button" class="zbtn" data-lm-disclosure="reload">刷新</button></div>' +
      '<div class="lm-disclosure-grid">' +
      '<section class="lm-disclosure-card"><div class="lm-disclosure-heading"><h3>龙虎榜</h3>' +
      externalLink(BILLBOARD_HOME, "东方财富 Choice") +
      '</div><div data-lm-disclosure-board aria-live="polite"></div></section>' +
      '<section class="lm-disclosure-card"><div class="lm-disclosure-heading"><h3>异常波动与风险公告</h3>' +
      externalLink(ANNOUNCEMENT_HOME, "上市公司公告") +
      '</div><p class="lm-disclosure-note">按公告日期显示，分类依据公告标题。</p>' +
      '<div data-lm-disclosure-notices aria-live="polite"></div></section></div>' +
      '<section class="lm-disclosure-card lm-disclosure-official"><div class="lm-disclosure-heading">' +
      '<h3>重点监控与交易所风险提示</h3></div>' +
      '<p class="lm-disclosure-note">逐日重点监控股票以各交易所正式公开信息为准。下方分别展示严重异常波动披露、监管周报和官网查询入口。</p>' +
      '<h4>上交所官方严重异常波动</h4><div class="lm-disclosure-sse" data-lm-disclosure-sse aria-live="polite"></div>' +
      '<h4>北交所监管动态</h4>' +
      '<div data-lm-disclosure-bulletins aria-live="polite"></div>' +
      '<ul class="lm-disclosure-official-sources">' + OFFICIAL.map(exchange => "<li><strong>" + exchange.name + "</strong>" +
        externalLink(exchange.surveillance, "交易监管") +
        externalLink(exchange.trades, "交易公开信息") +
        externalLink(exchange.notices, "公司公告") +
        (exchange.extra || []).map(([label, link]) => externalLink(link, label)).join("") + "</li>").join("") + "</ul></section>";

    const dateNode = root.querySelector("[data-lm-disclosure-date]");
    const boardNode = root.querySelector("[data-lm-disclosure-board]");
    const noticeNode = root.querySelector("[data-lm-disclosure-notices]");
    const bulletinNode = root.querySelector("[data-lm-disclosure-bulletins]");
    const sseNode = root.querySelector("[data-lm-disclosure-sse]");
    const state = {
      date: "", page: 1, sort: "buy", type: "全部",
      board: null, notices: null, bulletins: null, sse: null, request: null
    };

    function changeDate(value, reload = false) {
      const date = normalizeDate(value);
      if (state.date === date && !reload) return;
      state.request?.abort();
      const request = new AbortController();
      Object.assign(state, { date, request, page: 1, board: null, notices: null, bulletins: null, sse: null });
      dateNode.dateTime = date;
      dateNode.textContent = date;
      renderBillboard(boardNode, state);
      renderNotices(noticeNode, state);
      renderRegulation(bulletinNode, state);
      renderSseRegulation(sseNode, state);

      async function settle(loader, key, render, node) {
        let result;
        try {
          result = { data: await loader(date, request.signal) };
        } catch {
          result = { error: true };
        }
        if (!request.signal.aborted) {
          state[key] = result;
          render(node, state);
        }
      }
      void settle(loadBillboard, "board", renderBillboard, boardNode);
      void settle(loadNotices, "notices", renderNotices, noticeNode);
      void settle(loadRegulationBulletins, "bulletins", renderRegulation, bulletinNode);
      void settle(loadSseRegulation, "sse", renderSseRegulation, sseNode);
    }

    root.addEventListener("click", event => {
      const button = event.target.closest("button[data-lm-disclosure]");
      if (!button) return;
      const key = button.dataset.lmDisclosure;
      if (key === "reload") changeDate(state.date, true);
      if (key === "prev" || key === "next") {
        state.page += key === "prev" ? -1 : 1;
        renderBillboard(boardNode, state);
        const nextButton = boardNode.querySelector('button[data-lm-disclosure="' + key + '"]:not([disabled])');
        (nextButton || boardNode.querySelector('[data-lm-disclosure="sort"]'))?.focus();
      }
    });

    root.addEventListener("change", event => {
      const { lmDisclosure: key } = event.target.dataset;
      if (key === "sort") {
        Object.assign(state, { sort: event.target.value, page: 1 });
        renderBillboard(boardNode, state);
        boardNode.querySelector('[data-lm-disclosure="sort"]')?.focus();
      }
      if (key === "type") {
        state.type = event.target.value;
        renderNotices(noticeNode, state);
        noticeNode.querySelector('[data-lm-disclosure="type"]')?.focus();
      }
    });

    window.addEventListener("longmai:recap-date", event => changeDate(event.detail));
    changeDate(initialDate);
  }

  window.LongMaiDisclosures = { mount, renderNews };
})();
