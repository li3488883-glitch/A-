(() => {
  "use strict";

  const AUCTION_MATCH = 9 * 60 + 25;
  const MARKET_OPEN = 9 * 60 + 30;
  const OPENING_WINDOW_END = 10 * 60;
  const PROFILE = "v3-high-turnover-example";
  const MATCH_KIND = "opening-auction-match";
  const WEAK_TYPES = new Set(["weak", "split", "high-turnover-split"]);
  const OTHER_PREVIOUS_TYPES = new Set(["stable", "strong"]);
  const LABELS = Object.freeze({
    waiting: "待验证",
    unknown: "证据不足",
    watch: "观察",
    confirmed: "开盘确认",
    weakened: "转弱",
    failed: "失效",
    "not-applicable": "不适用",
  });

  function isDate(value) {
    if (typeof value !== "string" || !/^\d{8}$/.test(value)) return false;
    const iso = value.replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
    const day = new Date(iso + "T00:00:00Z");
    return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === iso;
  }

  function timeAt(value) {
    const match = typeof value === "string" && /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(value);
    if (!match || +match[1] > 23 || +match[2] > 59 || +(match[3] || 0) > 59) return null;
    return +match[1] * 3600 + +match[2] * 60 + +(match[3] || 0);
  }

  const positive = value => Number.isFinite(value) && value > 0;
  const hasSource = evidence => typeof evidence?.source === "string" && evidence.source.trim() !== "";

  function timedEvidence(evidence, date, asOf, start, end) {
    const time = timeAt(evidence?.time);
    return hasSource(evidence) && evidence.date === date && time != null &&
      time <= asOf && time >= start * 60 && time < end * 60;
  }

  function auctionEvidence(evidence, date, asOf) {
    return timedEvidence(evidence, date, asOf, AUCTION_MATCH, AUCTION_MATCH + 1) &&
      evidence.kind === MATCH_KIND && evidence.final === true && positive(evidence.amountYuan);
  }

  function evidenceCheck(state, detail, evidence) {
    const check = { state, detail };
    if (evidence) {
      check.date = evidence.date;
      check.source = evidence.source;
      if (timeAt(evidence.time) != null) check.time = evidence.time;
    }
    return check;
  }

  function evaluate(input = {}) {
    const { code, date, asOf, previousDate, previous, auction, reference, opening, theme, profile } = input || {};
    const now = timeAt(asOf);
    const stage = now != null && now >= MARKET_OPEN * 60 ? "opening" : "auction";
    const checks = {
      previous: evidenceCheck("unknown", "缺上一个交易日的弱势或分歧证据"),
      auction: evidenceCheck("unknown", "缺当日 09:25 最终撮合价及成交金额"),
      reference: evidenceCheck("unknown", "缺同股以往交易日的 09:25 撮合成交额"),
      opening: evidenceCheck("pending", "待开盘后核验均价线"),
      theme: evidenceCheck("pending", "待核验同题材带动"),
    };
    const metrics = { gapPct: null, amountYuan: null, comparableAmountYuan: null, amountRatio: null };
    const result = (status, reason) => ({ status, label: LABELS[status], stage, reason, checks, metrics });
    if (!isDate(date) || now == null) return result("unknown", "缺有效的观察交易日或北京时间。");
    if (now < AUCTION_MATCH * 60) {
      checks.auction = evidenceCheck("pending", "等待 09:25 最终撮合");
      return result("waiting", "等待 09:25 最终撮合。");
    }

    const priorVerified = isDate(previousDate) && previousDate < date && previous?.date === previousDate &&
      previous.verified === true && hasSource(previous);
    const priorWeak = priorVerified && WEAK_TYPES.has(previous.kind);
    const priorOther = priorVerified && OTHER_PREVIOUS_TYPES.has(previous.kind);
    if (priorWeak) checks.previous = evidenceCheck("pass", "已核对上一交易日弱势或分歧", previous);
    if (priorOther) checks.previous = evidenceCheck("not-applicable", "上一交易日表现已核对为稳定或强势", previous);

    const rawGap = positive(auction?.price) && positive(auction?.previousClose)
      ? (auction.price / auction.previousClose - 1) * 100 : NaN;
    const actualMatch = auctionEvidence(auction, date, now) && Number.isFinite(rawGap);
    if (actualMatch) {
      metrics.gapPct = Number(rawGap.toFixed(4));
      metrics.amountYuan = auction.amountYuan;
      checks.auction = evidenceCheck(metrics.gapPct > 0 ? "pass" : "weak", "使用 09:25 最终撮合报价", auction);
    }

    const sameStock = typeof code === "string" && /^\d{6}$/.test(code) && reference?.code === code;
    const amountRatio = actualMatch ? auction.amountYuan / reference?.amountYuan : NaN;
    const comparable = sameStock && isDate(reference.date) && reference.date < date &&
      auctionEvidence(reference, reference.date, 24 * 3600) && positive(amountRatio);
    if (comparable) {
      metrics.comparableAmountYuan = reference.amountYuan;
      metrics.amountRatio = amountRatio;
      checks.reference = evidenceCheck(
        metrics.amountRatio > 1 ? "pass" : "weak",
        metrics.amountRatio > 1 ? "撮合成交额高于以往同口径记录" : "撮合成交额未超过以往同口径记录",
        reference
      );
    }

    if (stage === "opening") {
      checks.opening = evidenceCheck("unknown", "缺当日早盘可核验的分时均价和承接记录");
      checks.theme = evidenceCheck("unknown", "缺同时段的同题材领先及扩散证据");
    }
    const hasOpening = timedEvidence(opening, date, now, MARKET_OPEN, OPENING_WINDOW_END) &&
      positive(opening.price) && positive(opening.vwap);
    const belowVwap = hasOpening && opening.price < opening.vwap;
    const failedVwap = belowVwap && opening.vwapState === "failed-reclaim";
    const holdsVwap = hasOpening && opening.price > opening.vwap && opening.vwapState === "holding";
    if (hasOpening) {
      checks.opening = evidenceCheck(failedVwap ? "fail" : belowVwap ? "weak" : holdsVwap ? "pass" : "watch",
        failedVwap ? "跌破均价线后反抽未收回" : belowVwap ? "早盘价格低于分时均价，待核验反抽" :
          holdsVwap ? "早盘在分时均价线上方保持承接" : "已有均价对照，承接尚待确认", opening);
    }
    const hasTheme = timedEvidence(theme, date, now, MARKET_OPEN, OPENING_WINDOW_END) && theme.sameTheme === true;
    const overtaken = hasTheme && theme.leadership === "overtaken";
    const weakTheme = hasTheme && (theme.leadership === "lagging" || theme.expansion === "shrinking");
    const leadsTheme = hasTheme && theme.leadership === "leading" && theme.expansion === "expanding";
    if (hasTheme) {
      checks.theme = evidenceCheck(overtaken ? "fail" : weakTheme ? "weak" : leadsTheme ? "pass" : "watch",
        overtaken ? "同题材同身位出现可核对的卡位" : weakTheme ? "同题材走弱或未保持领先" :
          leadsTheme ? "同题材主动领先且出现扩散" : "同题材领先与扩散尚未同时确认", theme);
    }

    if (priorOther) return result("not-applicable", "上一交易日没有已核实的弱势或分歧前提。");
    if (!priorWeak || !actualMatch) {
      const missing = [!priorWeak && "昨日弱势或分歧", !actualMatch && "09:25 最终撮合"].filter(Boolean);
      return result("unknown", "待补证据：" + missing.join("、") + "。");
    }
    if (failedVwap || overtaken) {
      return result("failed", failedVwap ? "早盘跌破均价线，反抽未收回。" : "已经出现同题材同身位卡位。");
    }
    const exampleApplies = profile === PROFILE && previous.kind === "high-turnover-split";
    if (exampleApplies) {
      const inRange = metrics.gapPct >= 3 && metrics.gapPct <= 7;
      checks.profile = evidenceCheck(inRange ? "pass" : "weak", "v3.0 高换手分歧示例采用高开 3% 至 7%");
      if (!inRange) return result("weakened", "撮合涨幅偏离所选高换手分歧示例范围。");
    }
    if (metrics.gapPct <= 0 || (comparable && metrics.amountRatio < 1) || weakTheme || belowVwap) {
      return result("weakened", metrics.gapPct <= 0 ? "实际撮合为平开或低开。" :
        weakTheme ? "已观察到同题材走弱或落后。" : belowVwap ? "早盘价格位于分时均价线下方，反抽结果仍待核验。" :
          "撮合成交额低于以往同口径记录。");
    }
    if (!comparable) return result("unknown", "已有撮合报价，缺同股同口径竞价成交额对照。");
    if (metrics.amountRatio === 1) return result("watch", "撮合高开，成交额与前次持平，放大仍待确认。");
    if (holdsVwap && leadsTheme) return result("confirmed", "竞价高开放量，早盘均价线承接、同题材领先及扩散已确认。");
    if (now >= OPENING_WINDOW_END * 60 && (!hasOpening || !hasTheme)) {
      return result("unknown", "已核对竞价，早盘窗口结束时仍缺承接或同题材带动证据。");
    }
    if (stage === "opening") return result("watch", "已有竞价放量，开盘承接及题材带动尚未同时确认。");
    return result("watch", "竞价高开且成交额放大，等待开盘均价线承接和同题材带动确认。");
  }

  window.LongMaiMuziAuction = Object.freeze({ evaluate });
})();
