(() => {
  "use strict";

  const STORE = "longmai-muzi-review-v1";
  const labels = {
    verified: "已核实", failed: "不满足", pending: "待确认", unavailable: "数据不足",
    notApplicable: "不适用", violated: "命中红线", unknown: "待核", confirmed: "已确认",
    waiting: "待时点", watch: "候选", weakened: "转弱", "not-applicable": "不适用",
    available: "已取得", pass: "已满足", weak: "偏弱", missing: "数据不足", fail: "不满足", wait: "待时点",
  };
  const validCode = value => /^\d{6}$/.test(value || "");
  const validDate = value => /^\d{8}$/.test(value || "");
  const tradingDay = date => validDate(date) ? date.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3") : "待同步";
  const html = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);

  let notes = {};
  try {
    const value = JSON.parse(localStorage.getItem(STORE) || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) notes = value;
  } catch {}

  function clock() {
    return window.LM?.beijingMarketClock() || null;
  }

  function sessionDate() {
    return window.LM?.ST.selectedYmd || clock()?.ymd || "";
  }

  function previousDate(date) {
    const dates = (window.LM?.ST.sseBars || []).map(bar => bar.ymd);
    return dates.filter(ymd => ymd < date).at(-1) || "";
  }

  function sessionTime(date) {
    const now = clock();
    return now && now.ymd === date ? now.time : "15:00";
  }

  function read(date) {
    const value = validDate(date) && notes[date];
    return value && typeof value === "object" ? value : {};
  }

  function save(root, date, changes) {
    if (!validDate(date)) return;
    notes = { ...notes, [date]: { ...read(date), ...changes } };
    const stored = Object.fromEntries(Object.entries(notes).sort(([a], [b]) => b.localeCompare(a)).slice(0, 60));
    let saved = true;
    try { localStorage.setItem(STORE, JSON.stringify(stored)); }
    catch { saved = false; }
    root.dataset.message = saved ? "已记录到本机" : "已记在当前页面，本机存储不可用";
    window.dispatchEvent(new CustomEvent("longmai:muzi-review", { detail: date }));
    render(root);
  }

  function phase(date = sessionDate()) {
    const selected = read(date).phase;
    return selected?.confirmed && selected.evidence ? selected : null;
  }

  function point(date = sessionDate()) {
    const now = clock();
    const minutes = now?.ymd === date ? now.minutes : null;
    const currentPhase = minutes == null ? "historical" : minutes < 565 ? "preMarket"
      : minutes < 570 ? "auction" : minutes <= 580 ? "early" : "later";
    return window.MuziCycle.evaluatePoint1({
      date, previousDate: previousDate(date), phase: currentPhase, asOf: date + "T" + sessionTime(date),
      factors: read(date).factors, exception: read(date).exception,
    });
  }

  function halt(date, code) {
    return validCode(code) ? window.LongMaiTradingStatus?.get(code, date) : null;
  }

  function auction(date = sessionDate(), code) {
    const stored = read(date).auctions?.[code];
    return window.LongMaiMuziAuction.evaluate({
      ...stored, code, date, asOf: sessionTime(date), previousDate: previousDate(date),
    });
  }

  function risk(date = sessionDate(), code, setup) {
    const suspended = halt(date, code)?.status === "halted" ? true : undefined;
    return window.LongMaiMuziRisk.assess({
      date, phase: phase(date), suspended, setup,
      reviews: read(date).reviews?.[code],
    });
  }

  function badge(state, label = labels[state] || "待核") {
    return '<span class="muzi-tag" data-state="' + html(state) + '">' + html(label) + '</span>';
  }

  function phaseName(record) {
    if (!record) return "周期待确认";
    if (record.stage === "6-7" || record.stage === "8-9") return record.stage.replace("-", " → ") + " 退潮";
    return window.MuziCycle.getPhase(record.system, record.stage)?.label || record.stage;
  }

  function pointLabel(result) {
    return result.status === "verified"
      ? result.path === "classic" ? "经典共振已复核" : "共振例外已复核"
      : result.status === "failed" ? "经典条件未满足" : labels[result.status] || "待核";
  }

  function select(name, options, value = "", required = false) {
    return '<select name="' + name + '"' + (required ? " required" : "") + ">" + options.map(([key, label]) =>
      '<option value="' + html(key) + '"' + (key === value ? " selected" : "") + ">" +
      html(label) + "</option>").join("") + "</select>";
  }

  function input(name, type, value, attributes = "") {
    return '<input name="' + name + '" type="' + type + '" value="' + html(value ?? "") + '" ' + attributes + ">";
  }

  function field(label, content) {
    return '<label class="muzi-field"><span>' + html(label) + "</span>" + content + "</label>";
  }

  function paneHeader(title, copy) {
    return '<div class="muzi-pane-heading"><h2>' + html(title) + "</h2><p>" + html(copy) + "</p></div>";
  }

  function market(date) {
    const state = window.LM?.ST;
    const entry = state?.dayCache.get(date);
    const revision = state?.localArchive?.[date];
    const poolDate = [entry?.zt, entry?.dt, entry?.zb].every(pool => pool?.date === date);
    const hasArchive = ["em", "xgb"].includes(revision?.src);
    const bar = state?.sseBars.find(item => item.ymd === date);
    const src = poolDate ? "东方财富股池" : hasArchive
      ? (revision.src === "em" ? "东方财富" : "选股宝") + "收盘归档" : "";
    const number = value => Number.isFinite(value) ? String(value) : "—";
    const cells = [
      ["上证涨跌幅", Number.isFinite(bar?.pct) ? number(bar.pct) + "%" : "—", bar?.quoteTime ? (bar.quoteSource || "指数报价") + " " + bar.quoteTime : bar ? "日 K" : ""],
      ["涨停 / 跌停", poolDate ? number(entry.zt.total) + " / " + number(entry.dt.total) : hasArchive ? number(revision.ztTotal) + " / " + number(revision.dtTotal) : "—", src],
      ["炸板率", poolDate && Number.isFinite(entry.blowRate) ? number(entry.blowRate) + "%" : hasArchive && Number.isFinite(revision.blowRate) ? number(revision.blowRate) + "%" : "—", src],
    ];
    const groups = new Map();
    if (poolDate) {
      for (const row of entry.zt.pool || []) {
        if (row.hybk) groups.set(row.hybk, (groups.get(row.hybk) || 0) + 1);
      }
    }
    const sectors = [...groups.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { cells, sectors };
  }

  const stages = [
    ["", "选择周期或趋势阶段"], ["emotion:1", "情绪 1 · 共振"],
    ["emotion:2", "情绪 2 · 一次一致"], ["emotion:3", "情绪 3 · 首次分歧"],
    ["emotion:4", "情绪 4 · 二次一致"], ["emotion:5", "情绪 5 · 二次一致尾段"],
    ["emotion:6", "情绪 6 · 顶部观察"], ["emotion:6-7", "情绪 6→7 · 第一次杀跌"],
    ["emotion:7", "情绪 7 · 短修复观察"], ["emotion:8", "情绪 7→8 · 短反弹"],
    ["emotion:8-9", "情绪 8→9 · 第二次杀跌"], ["emotion:9", "情绪 9→1 · 冰点混沌"],
    ["trend:A", "趋势 A · 启动"], ["trend:AB", "趋势 A→B · 轮动"],
    ["trend:B", "趋势 B · 高位风险"], ["trend:BC", "趋势 B→C · 高低切"],
    ["trend:C", "趋势 C · 破位"],
  ];

  function renderMarket(date) {
    const recorded = phase(date);
    const recordedKey = recorded ? recorded.system + ":" + recorded.stage : "";
    const mapped = recorded?.stage === "6-7" ? "6" : recorded?.stage === "8-9" ? "9" : recorded?.stage;
    const entry = recorded && window.MuziCycle.getPhase(recorded.system, mapped);
    const { cells, sectors } = market(date);
    return paneHeader("周期与主线", "用当日数据核对赚钱效应。周期结论由对应时点的证据确认。") +
      '<div class="muzi-metrics">' + cells.map(([label, value, source]) =>
        "<div><span>" + html(label) + "</span><b>" + html(value) + "</b><small>" + html(source || "待同步") + "</small></div>").join("") + "</div>" +
      '<div class="muzi-columns"><section class="muzi-card"><h3>市场阶段复核</h3><form data-review="phase">' +
        field("阶段", select("stage", stages, recordedKey, true)) +
        field("观察时点（北京时间）", input("time", "time", recorded?.asOf?.slice(-5), "required")) +
        field("依据与来源", input("evidence", "text", recorded?.evidence, 'maxlength="220" required placeholder="例：昨日连板反馈、指数关键位、板块扩散"')) +
        '<div class="muzi-form-actions"><button type="submit">保存阶段判断</button>' +
        (recorded ? '<button type="button" class="muzi-secondary" data-clear-phase>清除记录</button>' : "") + "</div>" +
        (entry ? "<p>" + html(entry.criteria) + ' <small>' + html(entry.reference) + "</small></p>" : "") + '</form></section>' +
      '<section class="muzi-card"><h3>板块涨停分布</h3><p>行业股池统计，供核对板块扩散。</p>' +
        (sectors.length ? '<ul class="muzi-sector">' + sectors.map(([name, count]) =>
          "<li><span>" + html(name) + '</span><meter value="' + count + '" max="' + sectors[0][1] + '">' + count + '</meter><b>' + count + " 只</b></li>").join("") + "</ul>"
          : "<p>待同步当日同源股池。</p>") +
        '<div class="muzi-role"><b>主线龙</b> · 核对谁先主动、同题材谁跟随，以及次日能否延续。<br><b>市场最高板</b> · 按股池连板高度统计。<br><b>补涨</b> · 核对原龙头让位和候选主动带动。</div></section></div>';
  }

  function displayEvidence(item) {
    return [item.detail, item.source, item.asOf ? item.asOf.replace("T", " ") : ""].filter(Boolean).map(html).join(" · ");
  }

  const exceptionChecks = {
    weakFinance: [["indexMa5", "指数收复 MA5"], ["openingVolume", "同刻量能已核对"]],
    strongSentimentLowVolume: [["indexMa5", "指数收复 MA5"], ["strongSentiment", "情绪指标明显增强"], ["financeFeedback", "金融配合已核对"]],
    breakthrough: [["reboundAboveBoxBottom", "7→8 后未回打箱底", true], ["midrangeConsolidation", "中枢横盘已形成", true],
      ["emotionReset", "情绪已走完类 9→1", true], ["indexMa5Breakout", "指数早盘突破 MA5"], ["catalystSupport", "金融或带动题材已有配合"]],
  };

  function renderPoint(date) {
    const result = point(date);
    const steps = [["previousSession", "前一日预判"], ["opening", "次日 9:25 至 9:40 确认"]];
    const chosen = read(date).exception;
    const selected = chosen?.kind || "weakFinance";
    const caseChecks = Object.entries(exceptionChecks).map(([kind, items]) =>
      '<fieldset data-muzi-exception="' + kind + '"' + (kind === selected ? "" : " hidden") + '><legend>独立核查项</legend>' +
      items.map(([id, name]) => '<label><input type="checkbox" name="exceptionCheck" value="' + id + '"' +
        (selected === kind && chosen?.checks?.[id]?.status === "verified" ? " checked" : "") + '> ' + html(name) + "</label>").join("") +
      "</fieldset>").join("");
    return paneHeader("点 1 共振核查", "E1–E5、E9 分别核实，E6–E8 至少满足一项。") +
      '<div class="muzi-banner">' + badge(result.status, pointLabel(result)) + '<span>前一交易日 ' + html(tradingDay(result.previousDate)) + "</span></div>" +
      steps.map(([stage, heading]) => '<section class="muzi-card muzi-point"><h3>' + heading + "</h3>" +
        result.factors.filter(item => item.stage === stage).map(item =>
          '<details class="muzi-row"><summary><span class="muzi-row-name"><code>' + item.id + "</code>" + html(item.label) +
          "</span>" + badge(item.status) + '</summary><div class="muzi-evidence"><p>' + html(item.condition) +
          ' <small>' + html(item.reference) + "</small></p><p>" + (displayEvidence(item) || html(item.reason)) + "</p>" +
          '<form class="muzi-proof" data-review="point" data-id="' + item.id + '" data-stage="' + stage + '">' +
          field("判断", select("status", [["verified", "已核实"], ["failed", "不满足"], ["pending", "待确认"]], item.status)) +
          (stage === "opening" ? field("证据时点", input("time", "time", item.asOf?.slice(-5), 'min="09:25" max="09:40" required')) : "") +
          field("来源", input("source", "text", item.source, 'maxlength="70" required')) +
          field("依据", input("detail", "text", item.detail, 'maxlength="200" required')) +
          '<button type="submit">保存</button></form></div></details>').join("") + "</section>").join("") +
      '<details class="muzi-card"><summary>原课例外与突破共振</summary><p>金融配合较晚、强情绪缩量和中枢突破各有独立的证据要求。</p>' +
        (result.exception ? '<p>' + badge(result.exception.status) + ' ' + html(result.exception.label) + '</p>' : '') +
        '<form class="muzi-proof" data-review="exception">' +
        field("类型", select("kind", [["weakFinance", "金融配合较晚或偏弱"], ["strongSentimentLowVolume", "缩量但情绪强"], ["breakthrough", "中枢突破共振候选"]], selected)) +
        caseChecks +
        field("证据时点", input("time", "time", result.exception?.asOf?.slice(-5), 'min="09:25" max="09:40" required')) +
        field("来源", input("source", "text", result.exception?.source, 'maxlength="70" required')) +
        field("复核说明", input("reason", "text", result.exception?.reason, 'maxlength="200" required')) +
        '<button type="submit">记录例外</button></form></details>';
  }

  const checkNames = { previous: "昨日强弱", auction: "9:25 撮合", reference: "同口径量能", opening: "开盘承接", theme: "同身位与板块", profile: "预案范围" };

  function stockPicker(code) {
    return '<form class="muzi-lookup" data-review="code">' + field("股票代码", input("code", "text", code,
      'inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="六位 A 股代码"')) +
      '<button type="submit">查看核查</button></form>';
  }

  function renderAuction(date, code) {
    const data = read(date).auctions?.[code] || {};
    const result = auction(date, code);
    const stopped = halt(date, code);
    const amount = value => Number.isFinite(value) ? value / 10000 : "";
    return paneHeader("竞价验证台", "依次看前日板态、9:25 真实撮合、早盘承接与板块响应。") + stockPicker(code) +
      (stopped?.status === "halted" ? '<div class="muzi-banner">' + badge("violated", "停牌") + "<span>已暂停当日竞价核查</span></div>" :
      '<div class="muzi-banner">' + badge(result.status, result.label) + "<span>" + html(result.reason) + "</span></div>") +
      '<div class="muzi-checklist">' + Object.entries(result.checks || {}).map(([key, item]) =>
        "<div><b>" + html(checkNames[key] || key) + "</b>" + badge(item.state) + "<small>" + html(item.detail) + "</small></div>").join("") + "</div>" +
      (validCode(code) && stopped?.status !== "halted" ? '<details class="muzi-card"' + (data.auction ? "" : " open") + '><summary>录入核对过的行情</summary>' +
      '<form data-review="auction"><div class="muzi-form-grid">' +
      field("前一交易日板态", select("previousKind", [["", "待核"], ["weak", "走弱"], ["split", "烂板 / 分歧"], ["high-turnover-split", "高换手烂板"], ["stable", "平稳"], ["strong", "偏强"]], data.previous?.kind)) +
      field("前日证据来源", input("previousSource", "text", data.previous?.source, 'maxlength="100"')) +
      field("9:25 撮合价（元）", input("price", "number", data.auction?.price, 'min="0.001" step="any"')) +
      field("昨收（元）", input("previousClose", "number", data.auction?.previousClose, 'min="0.001" step="any"')) +
      field("9:25 成交额（万元）", input("amount", "number", amount(data.auction?.amountYuan), 'min="0.01" step="any"')) +
      field("前日 9:25 成交额（万元）", input("comparison", "number", amount(data.reference?.amountYuan), 'min="0.01" step="any"')) +
      field("两日竞价行情来源", input("auctionSource", "text", data.auction?.source, 'maxlength="100" placeholder="提供真实撮合的终端或记录"')) +
      field("适用预案", select("profile", [["", "原课通用弱转强"], ["v3-high-turnover-example", "v3.0 高换手烂板预案（+3% 至 +7%）"]], data.profile)) +
      field("开盘后观察时点", input("openingTime", "time", data.opening?.time, 'min="09:30" max="15:00"')) +
      field("观察价（元）", input("openingPrice", "number", data.opening?.price, 'min="0.001" step="any"')) +
      field("分时均价（元）", input("vwap", "number", data.opening?.vwap, 'min="0.001" step="any"')) +
      field("均价承接", select("vwapState", [["", "待核"], ["holding", "站稳"], ["testing", "仍在测试"], ["failed-reclaim", "回抽失败"]], data.opening?.vwapState)) +
      field("同题材同身位", select("leadership", [["", "待核"], ["leading", "率先走强"], ["lagging", "落后"], ["overtaken", "被卡位"]], data.theme?.leadership)) +
      field("板块响应", select("expansion", [["", "待核"], ["expanding", "扩散"], ["flat", "无扩散"], ["shrinking", "转弱收缩"]], data.theme?.expansion)) +
      field("早盘与同题材证据来源", input("openingSource", "text", data.opening?.source || data.theme?.source, 'maxlength="100"')) +
      '</div><div class="muzi-form-actions"><button type="submit">保存并核验</button></div></form></details>' : "");
  }

  const redEvidence = {
    R1: "核对早盘分时是否长期在均价线下、午后首封及板块先后顺序。", R2: "核对有效的交易所监管函、公告澄清或减持披露。",
    R3: "区分主线首次分歧后的回流与见顶连续下跌后的超跌反抽。", R4: "核实原主线龙是否已经让位，再判同题材候选的主动性。",
    R5: "逐查纯市场高标、二次分歧、二波或补涨首阴、复牌前补涨走完、点 6 断板。", R6: "核对单独翻红、同题材扩散以及同身位是否被更早走强的股票卡位。",
    R7: "仅在复核为 6→7 或 8→9 时应用退潮段约束。", R8: "核对前期缩量加速、历史同口径天量、失守均价和回封结果。",
    R9: "核对前一轮是否已有充分首分歧，再看回流。", R10: "核对领涨是旧线反抽还是新方向的持续主动扩散。",
  };
  const blockedDescriptions = { suspended: "当日已停牌", retreat: "已复核为情绪退潮", "rule-violation": "当日已核实命中红线", ineligible: "场景不适用" };

  function renderRisk(date, code, setup) {
    const result = risk(date, code, setup);
    const options = [["", "待核"], ["verified", "已核查、未命中"], ["violated", "已命中"], ["notApplicable", "不适用"]];
    return paneHeader("十条红线", "逐条记录适用场景和证据。停复牌状态来自当日披露与行情。") + stockPicker(code) +
      '<form class="muzi-lookup" data-review="setup">' + field("待核手法", select("setup", [
        ["", "暂不指定"], ["dragon-return", "龙回头"], ["catch-up", "补涨"],
        ["weak-to-strong", "弱转强"], ["extreme-rebound", "极值反抽"], ["second-wave", "二波"],
        ["new-mainline", "新主线"],
      ], setup)) + '<button type="submit">查看适用规则</button></form>' +
      '<div class="muzi-banner">' + (result.blocked ? badge("violated", "已阻断") : badge("unknown", "已核查 " + (result.counts.verified + result.counts.violated) + " / 10")) +
      '<span>' + html(blockedDescriptions[result.blockReason] || ("命中 " + result.counts.violated + " · 待核 " + result.counts.unknown + " · 不适用 " + result.counts.notApplicable)) +
      '</span><button class="muzi-secondary" type="button" data-muzi-size="' + html(code) + '">打开仓位计算</button></div>' +
      '<section class="muzi-card muzi-point">' + result.rules.map(item => {
        const proof = read(date).reviews?.[code]?.[item.id];
        return '<details class="muzi-row"><summary><span class="muzi-row-name"><code>' + html(item.id) + "</code>" + html(item.label) +
          "</span>" + badge(item.status, item.status === "verified" ? "已核查、未命中" : undefined) +
          '</summary><div class="muzi-evidence"><p>' + html(redEvidence[item.id]) +
          ' <small>' + html(item.reference || "v3.0 复盘规范 §6.2") + "</small></p>" + (proof ? "<p>" + html(proof.detail) + " · " + html(proof.source) + "</p>" : "") +
          (validCode(code) ? '<form class="muzi-proof" data-review="risk" data-id="' + html(item.id) + '">' +
          field("判断", select("status", options, proof?.status, true)) +
          field("来源", input("source", "text", proof?.source, 'maxlength="70" required')) +
          field("观察时点", input("time", "time", proof?.time, "required")) +
          field("依据", input("detail", "text", proof?.detail, 'maxlength="200" required')) +
          '<button type="submit">保存</button></form>' : "") + "</div></details>";
      }).join("") + "</section>";
  }

  function render(root) {
    const date = sessionDate();
    const pane = root.dataset.pane || "market";
    const code = root.dataset.code || "";
    root.dataset.haltState = halt(date, code)?.status || "";
    const recorded = phase(date);
    const result = point(date);
    root.innerHTML = '<header class="muzi-header"><div><h1>木子规则工作台</h1><p>' +
      html(tradingDay(date)) + ' · ' + html(phaseName(recorded)) + '</p></div>' +
      '<div class="muzi-header-status">' + badge(result.status, pointLabel(result)) +
      (recorded ? badge("verified", "阶段已人工复核") : badge("unknown", "阶段待核")) + '</div></header>' +
      '<nav class="muzi-tabs" aria-label="木子规则">' + [["market", "周期与主线"], ["point", "点 1 共振"], ["auction", "竞价验真"], ["risk", "红线核查"]].map(([id, label]) =>
        '<button type="button" data-pane="' + id + '" aria-pressed="' + (id === pane) + '">' + label + "</button>").join("") + "</nav>" +
      '<p class="muzi-message" role="status">' + html(root.dataset.message || "") + "</p>" +
      (pane === "point" ? renderPoint(date) : pane === "auction" ? renderAuction(date, code)
        : pane === "risk" ? renderRisk(date, code, root.dataset.setup) : renderMarket(date));
  }

  function handleSubmit(root, event) {
    const form = event.target;
    if (!form.dataset.review) return;
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const value = name => String(values[name] || "").trim();
    const numeric = name => value(name) && Number.isFinite(+value(name)) ? +value(name) : undefined;
    const date = sessionDate(), prev = previousDate(date), code = root.dataset.code || "";
    const record = read(date), mode = form.dataset.review;
    const currentTime = sessionTime(date);

    if (mode === "code" && validCode(value("code"))) {
      root.dataset.code = value("code");
      if (date) void window.LongMaiTradingStatus?.refresh(date);
      render(root);
      return;
    }
    if (mode === "setup") {
      root.dataset.setup = value("setup");
      render(root);
      return;
    }
    if (!validDate(date)) return;
    if (mode === "phase") {
      const [system, stage] = value("stage").split(":");
      if (!stage || !value("evidence") || !value("time") || value("time") > currentTime) {
        root.dataset.message = "请填写已发生的观察时点和依据";
        render(root);
        return;
      }
      save(root, date, { phase: { system, stage, evidence: value("evidence"), asOf: date + "T" + value("time"), confirmed: true } });
    }
    if (mode === "point") {
      const prior = form.dataset.stage === "previousSession";
      if (prior ? !prev : !value("time") || value("time") > currentTime) {
        root.dataset.message = "等待前一交易日或已发生的开盘时点";
        render(root);
        return;
      }
      const entry = { status: value("status"), source: value("source"), detail: value("detail"),
        asOf: prior ? prev : date + "T" + value("time") };
      save(root, date, { factors: { ...record.factors, [form.dataset.id]: entry } });
    }
    if (mode === "exception" && value("time") && value("time") <= currentTime) {
      const kind = value("kind");
      const source = value("source"), reason = value("reason"), asOf = date + "T" + value("time");
      const checked = new FormData(form).getAll("exceptionCheck");
      const attached = (exceptionChecks[kind] || []).filter(([id, , prior]) => checked.includes(id) && (!prior || prev));
      const checks = Object.fromEntries(attached.map(([id, , prior]) =>
        [id, { status: "verified", source, detail: reason, asOf: prior ? prev : asOf }]));
      save(root, date, { exception: { kind, status: "verified", source, reason, asOf, checks } });
    }
    if (mode === "risk" && validCode(code) && value("time") && value("time") <= currentTime) {
      save(root, date, { reviews: { ...record.reviews, [code]: {
        ...record.reviews?.[code], [form.dataset.id]: { date, time: value("time"), status: value("status"), source: value("source"), detail: value("detail") },
      } } });
    }
    if (mode === "auction" && validCode(code)) {
      const auctionSource = value("auctionSource"), openSource = value("openingSource");
      const amount = numeric("amount"), refAmount = numeric("comparison");
      const time = value("openingTime");
      const match = { kind: "opening-auction-match", time: "09:25", final: true, source: auctionSource };
      const profile = value("profile") || undefined;
      const inputData = {
        profile,
        previous: { date: prev, kind: value("previousKind"), verified: !!value("previousSource"), source: value("previousSource") },
        auction: { ...match, date, price: numeric("price"), previousClose: numeric("previousClose"),
          amountYuan: amount === undefined ? undefined : amount * 10000 },
        reference: { ...match, code, date: prev, amountYuan: refAmount === undefined ? undefined : refAmount * 10000 },
        opening: { date, time, source: openSource, price: numeric("openingPrice"), vwap: numeric("vwap"), vwapState: value("vwapState") },
        theme: { date, time, source: openSource, sameTheme: !!value("leadership"), leadership: value("leadership"), expansion: value("expansion") },
      };
      save(root, date, { auctions: { ...record.auctions, [code]: inputData } });
    }
  }

  function open(pane, code) {
    const root = document.getElementById("muziWorkbench");
    if (!root) return;
    if (pane) root.dataset.pane = pane;
    if (validCode(code)) root.dataset.code = code;
    if (!root.dataset.bound) {
      root.dataset.bound = "true";
      root.addEventListener("submit", event => handleSubmit(root, event));
      root.addEventListener("change", event => {
        if (!event.target.matches('form[data-review="exception"] select[name="kind"]')) return;
        for (const fieldset of event.target.form.querySelectorAll("[data-muzi-exception]")) {
          const active = fieldset.dataset.muziException === event.target.value;
          fieldset.hidden = !active;
          fieldset.disabled = !active;
        }
      });
      root.addEventListener("click", event => {
        const tab = event.target.closest("button[data-pane]");
        if (tab) {
          root.dataset.pane = tab.dataset.pane;
          root.dataset.message = "";
          render(root);
        }
        if (event.target.closest("[data-clear-phase]")) save(root, sessionDate(), { phase: null });
      });
      window.addEventListener("longmai:trading-status", event => {
        if (window.LM?.ST.activeTab !== "p08" || sessionDate() !== event.detail) return;
        if (!["auction", "risk"].includes(root.dataset.pane)) return;
        const status = halt(event.detail, root.dataset.code)?.status || "";
        if (status !== root.dataset.haltState) render(root);
      });
      window.addEventListener("longmai:recap-date", event => {
        if (window.LM?.ST.activeTab !== "p08" || root.dataset.renderedDate === event.detail) return;
        root.dataset.renderedDate = event.detail;
        root.dataset.message = "";
        render(root);
      });
    }
    root.dataset.renderedDate = sessionDate();
    if (sessionDate()) void window.LongMaiTradingStatus?.refresh(sessionDate());
    render(root);
  }

  function openFor(pane, code, setup) {
    const root = document.getElementById("muziWorkbench");
    if (!root) return;
    root.dataset.pane = pane;
    if (validCode(code)) root.dataset.code = code;
    if (pane === "risk") root.dataset.setup = setup || "";
    if (window.LM?.ST.activeTab === "p08") open(pane, code);
    else window.LM?.switchTab("p08");
  }

  function renderMini(date) {
    const view = point(date);
    const score = document.getElementById("p1ScoreBadge");
    const verdict = document.getElementById("p1VerdictTxt");
    const list = document.getElementById("p1FactorList");
    if (!list || !score || !verdict) return;
    score.textContent = pointLabel(view);
    score.className = "muzi-tag";
    score.dataset.state = view.status;
    verdict.textContent = tradingDay(date);
    list.innerHTML = view.factors.map(item =>
      '<div class="p1-item"><span class="p1-code">' + item.id + "</span><span>" + html(item.label) + "</span>" +
      badge(item.status) + "</div>").join("");
  }

  function questionEvidence(date, code) {
    const reviewed = phase(date);
    const resonance = point(date);
    const result = {
      date,
      phase: reviewed ? { system: reviewed.system, stage: reviewed.stage, reviewed: true } : null,
      point: { status: resonance.status, path: resonance.path,
        factors: Object.fromEntries(resonance.factors.map(item => [item.id, item.status])) },
    };
    if (validCode(code)) {
      const check = auction(date, code);
      const red = risk(date, code);
      result.stock = {
        code, auction: check.status, red: Object.fromEntries(red.rules.map(item => [item.id, item.status])),
        block: red.blockReason,
      };
    }
    return result;
  }

  window.LongMaiMuziUI = { open, openFor, renderMini, sessionDate, phase, point, auction, risk, phaseName, questionEvidence };
})();
