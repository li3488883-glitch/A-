(() => {
  "use strict";

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function bind(element) {
    if (element._boundChartNavigation) return;
    element._boundChartNavigation = true;
    element.classList.add("chart-navigable");
    element.tabIndex = 0;
    if (!element.hasAttribute("aria-label")) {
      element.setAttribute("aria-label", "行情图表。左右方向键平移，Home 查看最早，End 回到最新");
    }

    const initialCount = element._meta.view.count;
    const pointers = new Map();
    let pan = null;
    let pinch = null;
    let moved = false;
    let frame = 0;
    let pending = null;
    let hover = null;

    function point(meta, event) {
      const rect = element.querySelector("svg")?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return null;
      return {
        sx: (event.clientX - rect.left) / rect.width * meta.W,
        sy: (event.clientY - rect.top) / rect.height * meta.H,
        pixelsPerBar: rect.width * meta.step / meta.W,
      };
    }

    function stage(meta, count, offset) {
      const view = meta.view;
      const next = {
        meta,
        count: clamp(count, Math.min(12, meta.totalLen), Math.min(meta.maxCount, meta.totalLen)),
        offset,
      };
      next.offset = clamp(Math.round(offset), 0, Math.max(0, meta.totalLen - next.count));
      pending = next.count !== view.count || next.offset !== view.endOffset ? next : null;
      schedule();
    }

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const change = pending;
        const cursor = hover;
        pending = null;
        hover = null;
        if (change && element._meta === change.meta) {
          change.meta.view.count = change.count;
          change.meta.view.endOffset = change.offset;
          change.meta.rerender();
        }
        const meta = element._meta;
        if (!cursor || !meta || pointers.size) return;
        const p = point(meta, cursor);
        if (p) meta.onCross(Math.floor((p.sx - meta.PL) / meta.step), p.sx, p.sy, cursor);
      });
    }

    function ratioAt(meta, event) {
      const p = point(meta, event);
      return p ? clamp((p.sx - meta.PL) / meta.plotW, 0, 1) : 0.5;
    }

    function zoom(meta, count, anchor, fraction) {
      const nextCount = clamp(Math.round(count), Math.min(12, meta.totalLen), Math.min(meta.totalLen, meta.maxCount));
      const start = anchor - fraction * nextCount;
      stage(meta, nextCount, meta.totalLen - nextCount - start);
    }

    element.addEventListener("wheel", event => {
      const meta = element._meta;
      if (!meta || !meta.totalLen || !point(meta, event)) return;
      event.preventDefault();
      const current = pending?.meta === meta ? pending : { count: meta.n, offset: meta.view.endOffset };
      const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (horizontal) {
        const delta = event.deltaX || event.deltaY;
        const bars = Math.sign(delta) * Math.max(1, Math.round(Math.abs(delta) / 30));
        stage(meta, current.count, current.offset - bars);
      } else if (event.deltaY) {
        const fraction = ratioAt(meta, event);
        const anchor = meta.totalLen - current.offset - (1 - fraction) * current.count;
        const delta = clamp(event.deltaY * (event.deltaMode ? 12 : 1), -150, 150);
        const step = Math.max(1, Math.round(current.count * Math.abs(Math.exp(delta / 620) - 1)));
        zoom(meta, current.count + Math.sign(delta) * step, anchor, fraction);
      }
      hover = event;
    }, { passive: false });

    function touchPair() {
      const [first, second] = pointers.values();
      if (!first || !second || first.pointerType !== "touch" || second.pointerType !== "touch") return null;
      return {
        clientX: (first.clientX + second.clientX) / 2,
        clientY: (first.clientY + second.clientY) / 2,
        distance: Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
      };
    }

    element.addEventListener("pointerdown", event => {
      const meta = element._meta;
      if (!meta || !meta.totalLen || event.button !== 0 || pointers.size >= 2) return;
      const p = point(meta, event);
      if (!p || p.sx < meta.PL || p.sx > meta.PL + meta.plotW || p.sy < meta.PT || p.sy > meta.SB_Y) return;
      pointers.set(event.pointerId, event);
      if (pointers.size === 1) {
        pending = null;
        moved = false;
        pan = { start: event.clientX, offset: meta.view.endOffset, pixelsPerBar: p.pixelsPerBar };
      } else {
        const pair = touchPair();
        if (!pair?.distance) return;
        const ratio = ratioAt(meta, pair);
        pinch = {
          distance: pair.distance,
          count: meta.n,
          anchor: meta.totalLen - meta.view.endOffset - (1 - ratio) * meta.n,
        };
        moved = true;
      }
      element.setPointerCapture(event.pointerId);
    });

    element.addEventListener("pointermove", event => {
      const meta = element._meta;
      if (!meta) return;
      if (!pointers.has(event.pointerId)) {
        if (event.pointerType !== "touch") {
          hover = event;
          schedule();
        }
        return;
      }
      pointers.set(event.pointerId, event);
      const pair = pinch && touchPair();
      if (pair) {
        if (pair.distance > 1) zoom(meta, pinch.count * pinch.distance / pair.distance, pinch.anchor, ratioAt(meta, pair));
        return;
      }
      if (!pan) return;
      const dx = event.clientX - pan.start;
      if (!moved && Math.abs(dx) <= 5) return;
      if (!moved) meta.onLeave();
      moved = true;
      stage(meta, meta.n, pan.offset + dx / pan.pixelsPerBar);
    });

    function finishPointer(event) {
      if (!pointers.delete(event.pointerId)) return;
      pinch = null;
      pan = null;
      if (!pointers.size) {
        if (event.type !== "pointerup") moved = false;
        const meta = element._meta;
        if (meta && !moved && event.pointerType === "touch") {
          hover = event;
          schedule();
        }
      }
    }

    element.addEventListener("pointerup", finishPointer);
    element.addEventListener("pointercancel", finishPointer);
    element.addEventListener("lostpointercapture", finishPointer);
    element.addEventListener("pointerleave", () => {
      if (pointers.size) return;
      hover = null;
      element._meta?.onLeave();
    });
    element.addEventListener("click", event => {
      const meta = element._meta;
      if (!meta?.onClickBar || moved) return;
      const p = point(meta, event);
      if (p) meta.onClickBar(Math.floor((p.sx - meta.PL) / meta.step));
    });
    element.addEventListener("dblclick", () => {
      const meta = element._meta;
      if (meta && !meta.onClickBar && !moved) stage(meta, initialCount, 0);
    });
    element.addEventListener("keydown", event => {
      const meta = element._meta;
      if (!meta || event.altKey || event.ctrlKey || event.metaKey) return;
      const count = pending?.meta === meta ? pending.count : meta.n;
      const offset = pending?.meta === meta ? pending.offset : meta.view.endOffset;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        stage(meta, count, offset + (event.key === "ArrowLeft" ? 1 : -1) * (event.shiftKey ? 5 : 1));
      } else if (event.key === "Home" || event.key === "End") {
        stage(meta, count, event.key === "Home" ? meta.totalLen - count : 0);
      } else {
        return;
      }
      event.preventDefault();
    });
  }

  window.LongMaiChart = { bind };
})();
