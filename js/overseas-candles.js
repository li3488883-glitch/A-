(() => {
  "use strict";

  const activeMounts = new WeakMap();
  const priceFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const volumeFormat = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
  const fields = [["open", "开"], ["high", "高"], ["low", "低"], ["close", "收"]];

  function normalizeBars(input) {
    const rows = new Map();
    for (const bar of Array.isArray(input) ? input : []) {
      if (!bar || typeof bar.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(bar.date)) continue;
      const day = new Date(bar.date + "T00:00:00Z");
      if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== bar.date) continue;
      const { open, high, low, close, volume } = bar;
      if (![open, high, low, close].every(value => Number.isFinite(value) && value > 0)) continue;
      if (low > Math.min(open, close) || high < Math.max(open, close)) continue;
      rows.set(bar.date, {
        date: bar.date, open, high, low, close,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : null,
      });
    }
    return [...rows.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  function el(tag, className, label) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (label) node.textContent = label;
    return node;
  }

  function marketName(options) {
    const name = [options.symbol, options.name].filter(value => typeof value === "string" && value).join(" · ");
    return name || "美股走势";
  }

  function mount(root, options = {}) {
    activeMounts.get(root)?.();
    const bars = normalizeBars(options.bars);
    const chart = el("section", "lm-us-candles");
    const heading = el("h3", "lm-us-candles-title", marketName(options) + " 日 K");
    chart.append(heading);
    root.replaceChildren(chart);

    if (!bars.length) {
      chart.append(el("p", "lm-us-candles-meta", "暂未取得可核对的日 K 数据。"));
      return () => chart.remove();
    }

    const maxVolume = bars.reduce((max, bar) => Math.max(max, bar.volume || 0), 0);
    const observed = el("div", "lm-us-candles-observed");
    const selectedDate = el("time", "lm-us-candles-date");
    const priceList = el("dl", "lm-us-candles-ohlc");
    const quantities = fields.map(([key, label]) => [key, el("dd", ""), label]);
    if (maxVolume > 0) quantities.push(["volume", el("dd", ""), "成交量"]);
    for (const [, value, label] of quantities) {
      const cell = el("div", "");
      cell.append(el("dt", "", label), value);
      priceList.append(cell);
    }
    observed.append(selectedDate, priceList);

    const canvas = el("canvas", "lm-us-candles-plot");
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", marketName(options) + "日 K 图。左右键查看前后交易日，Home 与 End 跳到首尾。");
    canvas.textContent = "日 K 数据可在上方查看。";
    const announcement = el("p", "lm-us-candles-sr-only");
    announcement.setAttribute("role", "status");
    const metadata = "美东交易日 · " + bars[0].date + " 至 " + bars.at(-1).date +
      (typeof options.source === "string" && options.source ? " · " + options.source : "");
    chart.append(observed, canvas, el("p", "lm-us-candles-meta", metadata), announcement);
    const context = canvas.getContext("2d");
    const high = Math.max(...bars.map(bar => bar.high));
    const low = Math.min(...bars.map(bar => bar.low));
    const padding = Math.max((high - low) * 0.08, high * 0.001);
    const upper = high + padding;
    const lower = Math.max(0, low - padding);

    let selected = bars.length - 1;
    let frame = 0;
    let geometry = null;
    let touchStart = null;
    let lastWidth = 0;
    let lastHeight = 0;
    let lastScale = 0;

    function updateSelected(announce = false) {
      const bar = bars[selected];
      selectedDate.dateTime = bar.date;
      selectedDate.textContent = bar.date;
      for (const [key, item] of quantities) {
        item.textContent = key === "volume" ? bar.volume === null ? "—" : volumeFormat.format(bar.volume)
          : priceFormat.format(bar[key]);
      }
      if (announce) {
        announcement.textContent = bar.date + "，" + quantities.map(([, value, label]) => label + value.textContent).join("，");
      }
    }

    function paint() {
      frame = 0;
      if (!context) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width < 80 || height < 100) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      if (width !== lastWidth || height !== lastHeight || scale !== lastScale) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        lastWidth = width;
        lastHeight = height;
        lastScale = scale;
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);

      const styles = getComputedStyle(chart);
      const color = (key, fallback) => styles.getPropertyValue(key).trim() || fallback;
      const gridColor = color("--border", "#e4e4e7");
      const labelColor = color("--ink-2", "#52525b");
      const red = color("--red", "#dc2626");
      const green = color("--green", "#059669");
      const cursorColor = color("--blue", "#2563eb");

      context.font = "11px ui-monospace, monospace";
      context.textBaseline = "middle";
      const axisWidth = Math.ceil(context.measureText(priceFormat.format(upper)).width) + 13;
      const plotLeft = 8;
      const plotRight = width - axisWidth;
      if (plotRight <= plotLeft) return;
      const plotTop = 10;
      const plotBottom = height - 24;
      const priceBottom = maxVolume > 0 ? Math.round(plotBottom * 0.79) : plotBottom;
      const volumeTop = priceBottom + 10;

      const step = (plotRight - plotLeft) / bars.length;
      const x = index => plotLeft + (index + 0.5) * step;
      const y = price => plotTop + (upper - price) / (upper - lower) * (priceBottom - plotTop);
      const candleWidth = Math.max(1, Math.min(12, step * 0.65));
      geometry = { plotLeft, plotRight, step };

      context.strokeStyle = gridColor;
      context.fillStyle = labelColor;
      context.textAlign = "left";
      for (let tick = 0; tick < 4; tick += 1) {
        const price = upper - (upper - lower) * tick / 3;
        const lineY = Math.round(y(price)) + 0.5;
        context.beginPath();
        context.moveTo(plotLeft, lineY);
        context.lineTo(plotRight, lineY);
        context.stroke();
        context.fillText(priceFormat.format(price), plotRight + 6, lineY);
      }

      context.strokeStyle = cursorColor;
      context.globalAlpha = 0.42;
      context.setLineDash([3, 3]);
      context.beginPath();
      context.moveTo(x(selected), plotTop);
      context.lineTo(x(selected), plotBottom);
      context.stroke();
      context.setLineDash([]);
      context.globalAlpha = 1;

      bars.forEach((bar, index) => {
        const mid = x(index);
        const tone = bar.close > bar.open ? red : bar.close < bar.open ? green : labelColor;
        context.strokeStyle = tone;
        context.fillStyle = tone;
        context.beginPath();
        context.moveTo(mid, y(bar.high));
        context.lineTo(mid, y(bar.low));
        context.stroke();
        const bodyTop = y(Math.max(bar.open, bar.close));
        const bodyHeight = Math.max(1, Math.abs(y(bar.open) - y(bar.close)));
        context.fillRect(mid - candleWidth / 2, bodyTop, candleWidth, bodyHeight);
        if (maxVolume > 0 && bar.volume > 0) {
          const volumeHeight = bar.volume / maxVolume * (plotBottom - volumeTop);
          context.globalAlpha = 0.35;
          context.fillRect(mid - candleWidth / 2, plotBottom - volumeHeight, candleWidth, volumeHeight);
          context.globalAlpha = 1;
        }
      });

      context.fillStyle = labelColor;
      context.textAlign = "center";
      const timeTicks = Math.min(bars.length, Math.max(2, Math.floor((plotRight - plotLeft) / 68)));
      for (let tick = 0; tick < timeTicks; tick += 1) {
        const index = timeTicks === 1 ? 0 : Math.round(tick * (bars.length - 1) / (timeTicks - 1));
        const labelX = Math.max(plotLeft + 18, Math.min(plotRight - 18, x(index)));
        context.fillText(bars[index].date.slice(5), labelX, plotBottom + 13);
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint);
    }

    function select(index, announce = false) {
      const bounded = Math.min(bars.length - 1, Math.max(0, index));
      if (bounded === selected) return;
      selected = bounded;
      updateSelected(announce);
      schedule();
    }

    function selectPointer(event, announce = false) {
      if (!geometry) return;
      const x = event.clientX - canvas.getBoundingClientRect().left;
      if (x < geometry.plotLeft || x > geometry.plotRight) return;
      select(Math.floor((x - geometry.plotLeft) / geometry.step), announce);
    }

    canvas.addEventListener("pointermove", event => {
      if (event.pointerType === "mouse") selectPointer(event);
    });
    canvas.addEventListener("pointerdown", event => {
      if (event.pointerType === "touch" || event.pointerType === "pen") {
        touchStart = { x: event.clientX, y: event.clientY, id: event.pointerId };
      }
    });
    canvas.addEventListener("pointerup", event => {
      if (event.pointerType === "mouse") selectPointer(event, true);
      if (touchStart?.id === event.pointerId && Math.hypot(
        event.clientX - touchStart.x, event.clientY - touchStart.y,
      ) < 12) selectPointer(event, true);
      touchStart = null;
    });
    canvas.addEventListener("pointercancel", () => { touchStart = null; });
    canvas.addEventListener("keydown", event => {
      const destinations = { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: bars.length - 1 };
      if (!Object.hasOwn(destinations, event.key)) return;
      event.preventDefault();
      select(destinations[event.key], true);
    });

    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    const theme = new MutationObserver(schedule);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    updateSelected();
    schedule();

    function cleanup() {
      resize.disconnect();
      theme.disconnect();
      cancelAnimationFrame(frame);
      chart.remove();
      if (activeMounts.get(root) === cleanup) activeMounts.delete(root);
    }
    activeMounts.set(root, cleanup);
    return cleanup;
  }

  window.LongMaiOverseasCandles = { mount };
})();
