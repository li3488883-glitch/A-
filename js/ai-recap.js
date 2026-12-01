(() => {
  const dateLabel = document.getElementById("aiRecapDate");
  const status = document.getElementById("aiRecapStatus");
  const body = document.getElementById("aiRecapBody");
  const summary = document.getElementById("aiRecapSummary");
  const source = document.getElementById("aiRecapSource");
  const refresh = document.getElementById("aiRecapRefresh");
  const sections = [
    ["observations", document.getElementById("aiRecapObservations")],
    ["risks", document.getElementById("aiRecapRisks")],
    ["watch_next", document.getElementById("aiRecapWatch")],
  ];
  const timeFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short",
  });

  let selectedDate = null;
  let request = null;

  async function load(date, force = false) {
    if (typeof date !== "string" || !/^\d{8}$/.test(date)) return;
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
