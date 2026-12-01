(() => {
  const dateLabel = document.getElementById("aiRecapDate");
  const status = document.getElementById("aiRecapStatus");
  const body = document.getElementById("aiRecapBody");
  const summary = document.getElementById("aiRecapSummary");
  const source = document.getElementById("aiRecapSource");
  const refresh = document.getElementById("aiRecapRefresh");
  const questionForm = document.getElementById("aiRecapQuestionForm");
  const questionInput = document.getElementById("aiRecapQuestion");
  const askButton = document.getElementById("aiRecapAsk");
  const askCheck = document.getElementById("aiRecapAskCheck");
  const askScope = document.getElementById("aiRecapAskScope");
  const askStatus = document.getElementById("aiRecapAskStatus");
  const askLocal = document.getElementById("aiRecapAskLocal");
  const answer = document.getElementById("aiRecapAnswer");
  const localEndpoint = "http://127.0.0.1:8781/";
  const sections = [
    ["observations", document.getElementById("aiRecapObservations")],
    ["risks", document.getElementById("aiRecapRisks")],
    ["watch_next", document.getElementById("aiRecapWatch")],
  ];
  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short",
  });

  let selectedDate = null;
  let questionDate = null;
  let request = null;
  let activeQuestion = null;

  function showQuestionStatus(text) {
    askStatus.textContent = text;
    askStatus.hidden = !text;
  }

  function showQuestionConnectionError() {
    showQuestionStatus("网页暂时连不到本机服务。若浏览器询问本地访问权限，请允许后重试，或打开本机问答。");
    askLocal.hidden = false;
  }

  function questionModelLabel(config) {
    const model = config.model === "deepseek-v4-pro" ? "DeepSeek V4 Pro" : "DeepSeek";
    return config.reasoning_effort === "max" ? `${model} · 最高思考强度` : model;
  }

  function replyDate(value) {
    if (typeof value !== "string" || !/^\d{4}-?\d{2}-?\d{2}$/.test(value)) return "";
    return value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  }

  function replySource(reply) {
    const stockDate = replyDate(reply.stock_date);
    const marketDate = replyDate(reply.market_date);
    const archiveDate = replyDate(reply.through_date);
    const labels = [];
    if (stockDate && reply.stock_name && reply.stock_code) {
      const quoteSource = typeof reply.stock_source === "string" ? reply.stock_source.split("；")[0] : "";
      labels.push(`${reply.stock_name} ${reply.stock_code} · ${stockDate}${reply.stock_quote_time ? " " + reply.stock_quote_time : " 日 K"}${quoteSource ? " · " + quoteSource : ""}`);
    }
    if (marketDate) labels.push(`盘面 ${marketDate}${reply.market_quote_time ? " " + reply.market_quote_time : ""}`);
    if (archiveDate && !stockDate) labels.push(`收盘归档截至 ${archiveDate}`);
    labels.push(questionModelLabel(reply));
    return labels.join(" ｜ ");
  }

  askCheck?.addEventListener("click", async () => {
    if (activeQuestion) return;
    askCheck.disabled = true;
    try {
      const response = await fetch(new URL("health", localEndpoint), {
        mode: "cors", targetAddressSpace: "loopback", signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error("Local connection failed");
      const health = await response.json();
      showQuestionStatus(health.ready ? `${questionModelLabel(health)} · 已连接，可以提问。` : "本机服务已启动，正在等待密钥配置。");
      askLocal.hidden = !!health.ready;
      answer.hidden = true;
    } catch {
      showQuestionConnectionError();
    } finally {
      askCheck.disabled = false;
    }
  });

  function questionDateChanged(date) {
    questionDate = date;
    activeQuestion?.abort();
    activeQuestion = null;
    askButton.disabled = false;
    askCheck.disabled = false;
    askScope.textContent = `复盘日期 ${replyDate(date)}`;
    askLocal.href = `${localEndpoint}?date=${date}`;
    askLocal.hidden = true;
    answer.hidden = true;
    showQuestionStatus("");
  }

  questionInput?.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (questionDate && !askButton.disabled && questionInput.value.trim()) questionForm.requestSubmit(askButton);
  });

  questionForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const question = questionInput.value.trim();
    if (!questionDate || !question || activeQuestion) return;

    const date = questionDate;
    const controller = new AbortController();
    activeQuestion = controller;
    const timeout = setTimeout(() => controller.abort("timeout"), 240000);
    askButton.disabled = true;
    askCheck.disabled = true;
    askLocal.hidden = true;
    answer.hidden = true;
    showQuestionStatus("正在查询所选日期的盘面、个股报价和成交量…");

    try {
      const context = await window.LongMaiQuestionContext?.collect(date, question).catch(() => undefined);
      if (activeQuestion !== controller || controller.signal.aborted) return;
      showQuestionStatus("DeepSeek 正在根据已核对的数据分析…");
      const response = await fetch(new URL("ask", localEndpoint), {
        method: "POST",
        mode: "cors",
        targetAddressSpace: "loopback",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, question, context }),
        signal: controller.signal,
      });
      const reply = await response.json();
      if (activeQuestion !== controller) return;
      if (!response.ok) {
        showQuestionStatus(typeof reply.error === "string" ? reply.error : "DeepSeek 暂时没有返回答案。");
        return;
      }
      if (String(reply.date).replaceAll("-", "") !== date || typeof reply.answer !== "string" || !reply.answer.trim()) {
        showQuestionStatus("收到了格式不完整的问答结果，请重试。");
        return;
      }
      showQuestionStatus(replySource(reply));
      answer.textContent = reply.answer.replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/\*\*|__/g, "");
      answer.hidden = false;
    } catch {
      if (activeQuestion !== controller) return;
      if (controller.signal.reason === "timeout") showQuestionStatus("等候超时，请稍后重试。");
      else showQuestionConnectionError();
    } finally {
      clearTimeout(timeout);
      if (activeQuestion === controller) {
        activeQuestion = null;
        askButton.disabled = false;
        askCheck.disabled = false;
      }
    }
  });

  async function load(date, force = false) {
    if (typeof date !== "string" || !/^\d{8}$/.test(date)) return;
    const state = window.LM?.ST;
    const analysisDate = state?.followLatest && state.liveSse?.ymd > date ? state.liveSse.ymd : date;
    if (questionForm && analysisDate !== questionDate) questionDateChanged(analysisDate);
    if (date === selectedDate && !force) return;
    selectedDate = date;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const dateText = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;
    dateLabel.textContent = dateText;
    status.textContent = "正在读取这一天的 AI 复盘…";
    body.hidden = true;
    refresh.hidden = true;

    try {
      const response = await fetch(`./data/ai-recaps/${date}.json`, {
        cache: "no-cache",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        status.textContent = "该日期尚未发布 AI 收盘复盘。盘中行情可以先在上方查看。";
        refresh.hidden = false;
        return;
      }
      if (!response.ok) throw new Error("Failed to load recap");

      const report = await response.json();
      if (controller.signal.aborted) return;
      const generated = new Date(report.generated_at);
      const isText = value => typeof value === "string" && value.trim().length > 0;
      if (report.date !== date || !isText(report.summary) || !isText(report.model) ||
          !Number.isFinite(generated.getTime()) ||
          sections.some(([key]) => !Array.isArray(report[key]) || !report[key].length || !report[key].every(isText))) {
        throw new Error("Invalid recap");
      }

      summary.textContent = report.summary;
      for (const [key, list] of sections) {
        list.replaceChildren(...report[key].map(text => {
          const item = document.createElement("li");
          item.textContent = text;
          return item;
        }));
      }
      source.textContent = `依据龙脉公开收盘归档 · ${report.model} · 北京时间 ${timeFormat.format(generated)} 生成 · 仅供复盘参考`;
      dateLabel.textContent = `${dateText} · 收盘归档`;
      status.textContent = "";
      body.hidden = false;
    } catch {
      if (controller.signal.aborted) return;
      status.textContent = "暂时无法读取 AI 复盘，请稍后重试。";
      refresh.hidden = false;
    }
  }

  window.addEventListener("longmai:recap-date", event => load(event.detail));
  refresh.addEventListener("click", () => load(selectedDate, true));
  load(window.LM?.ST?.selectedYmd);
})();
