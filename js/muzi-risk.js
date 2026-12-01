(() => {
  "use strict";

  const SETUPS = new Set([
    "dragon-return", "catch-up", "weak-to-strong", "extreme-rebound",
    "second-wave", "new-mainline", "other",
  ]);
  const SAMPLE_MINIMUM = 30;
  const MAX_RISK_PERCENT = 1;

  function all(...values) {
    if (values.includes(false)) return false;
    return values.every(value => value === true) ? true : undefined;
  }

  function any(...values) {
    if (values.includes(true)) return true;
    return values.every(value => value === false) ? false : undefined;
  }

  function invert(value) {
    if (typeof value === "boolean") return !value;
    return undefined;
  }

  function emotionRetreat(phase) {
    if (phase?.confirmed !== true || typeof phase.system !== "string" || typeof phase.stage !== "string") return undefined;
    return phase.system === "emotion" && ["6-7", "8-9"].includes(phase.stage);
  }

  function inSetup(candidate, type) {
    const setups = Array.isArray(candidate) ? candidate : [candidate];
    if (setups.includes(type)) return true;
    return setups.length && setups.every(setup => SETUPS.has(setup)) ? false : undefined;
  }

  function riskRule(id, label, trigger, applies) {
    let status = "unknown";
    if (applies === false) status = "not-applicable";
    else if (applies === true && trigger === true) status = "violated";
    else if (applies === true && trigger === false) status = "verified";
    return { id, label, status, origin: status === "unknown" ? null : "evidence" };
  }

  function sameDateReview(entry, date) {
    if (!entry || typeof entry !== "object" || entry.date !== date || typeof date !== "string" || !/^\d{8}$/.test(date)) return null;
    const isoDate = date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const day = new Date(isoDate);
    if (!Number.isFinite(day.valueOf()) || !day.toISOString().startsWith(isoDate)) return null;
    const status = entry.status === "notApplicable" ? "not-applicable" : entry.status;
    if (!["verified", "violated", "not-applicable"].includes(status) ||
        typeof entry.source !== "string" || !entry.source.trim() ||
        typeof entry.detail !== "string" || !entry.detail.trim()) return null;
    const time = typeof entry.time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(entry.time) ? entry.time : null;
    return {
      status, date, time,
      source: entry.source.trim(),
      detail: entry.detail.trim(),
    };
  }

  function assess(evidence = {}) {
    const e = evidence;
    const scope = e.suspended === true || e.eligible === false ? false : true;
    const setup = name => all(scope, inSetup(e.setup, name));

    const rules = [
      riskRule("R1", "早盘弱势、午后被动封板",
        all(e.firstSealAfternoon, e.belowMorningVwap, e.passiveSectorBoard), all(scope, e.limitBoardSetup)),
      riskRule("R2", "不利正式披露",
        e.officialNegativeDisclosure, scope),
      riskRule("R3", "A 杀超跌反抽参与龙回头",
        e.aKillOversold, setup("dragon-return")),
      riskRule("R4", "主线龙未断板时把低位跟风当补涨",
        all(e.lowPositionFollower, e.mainlineLeaderIntact), setup("catch-up")),
      riskRule("R5", "龙回头排除条件",
        any(e.pureHigh, e.secondDivergence, e.secondWaveCatchupFirstPullback,
          e.catchupEndedBeforeResumption, e.breakAtPoint6), setup("dragon-return")),
      riskRule("R6", "仅翻红、板块无扩散或受卡",
        any(all(e.redOnly, invert(e.sectorExpanded)), e.overtaken), setup("weak-to-strong")),
      riskRule("R7", "退潮阶段的极值反抽",
        emotionRetreat(e.phase), setup("extreme-rebound")),
      riskRule("R8", "缩量加速后天量破 VWAP 且未回封",
        all(e.shrinkAcceleration, e.historicExtremeVolume, e.brokeVwap, e.failedReseal), all(scope, e.limitBoardSetup)),
      riskRule("R9", "首分歧不充分便定为二波",
        invert(e.firstDivergenceSufficient), setup("second-wave")),
      riskRule("R10", "把旧线反抽当共振新主线",
        e.oldLineRebound, setup("new-mainline")),
    ];

    const counts = { verified: 0, violated: 0, unknown: 0, notApplicable: 0 };
    for (const rule of rules) {
      if (rule.status === "unknown" && e.reviews && Object.hasOwn(e.reviews, rule.id)) {
        const review = sameDateReview(e.reviews[rule.id], e.date);
        if (review) {
          rule.status = review.status;
          rule.origin = "review";
          rule.review = review;
        }
      }
      counts[rule.status === "not-applicable" ? "notApplicable" : rule.status] += 1;
    }
    const blockReason = e.suspended === true ? "suspended"
      : e.eligible === false ? "ineligible"
      : emotionRetreat(e.phase) ? "retreat"
      : counts.violated ? "rule-violation"
      : null;
    return { rules, counts, blocked: !!blockReason, blockReason };
  }

  function isPercent(value) {
    return Number.isFinite(value) && value >= 0 && value <= 100;
  }

  function capFor(plan) {
    const phaseCap = plan.phase?.confirmed === true ? plan.phaseCapPercent : null;
    const explicit = [phaseCap, plan.userCapPercent].filter(isPercent);
    if (!explicit.length) return null;
    if (isPercent(plan.displayCapPercent)) explicit.push(plan.displayCapPercent);
    return Math.min(...explicit);
  }

  function size(plan = {}) {
    const capPercent = capFor(plan);
    const { currentExposurePercent, sampleCount, capital, buyPrice, stopPrice } = plan;
    const samples = Number.isSafeInteger(sampleCount) && sampleCount >= 0 ? sampleCount : null;
    const sampleStatus = samples === null ? "unknown" : samples >= SAMPLE_MINIMUM ? "met" : "below";
    const exposure = isPercent(currentExposurePercent) ? currentExposurePercent : null;
    const remainingCapPercent = capPercent === null ? null : Math.max(0, capPercent - (exposure ?? 0));
    const riskPercent = Number.isFinite(plan.riskPercent) && plan.riskPercent > 0
      ? Math.min(plan.riskPercent, MAX_RISK_PERCENT)
      : null;
    const lotSize = plan.lotSize ?? 100;
    const result = {
      capPercent, currentExposurePercent: exposure, remainingCapPercent, riskPercent,
      stopDistancePercent: null, riskBudget: null, shares: null, amount: null,
      positionPercent: null, plannedLoss: null, sampleCount: samples, sampleStatus, lotSize,
    };
    const blocked = reason => ({
      ...result, status: "blocked", reason, remainingCapPercent: 0,
      shares: 0, amount: 0, positionPercent: 0, plannedLoss: 0,
    });

    if (plan.suspended === true) return { ...blocked("suspended"), capPercent: 0 };
    if (plan.eligible === false) return { ...blocked("ineligible"), capPercent: 0 };
    if (emotionRetreat(plan.phase)) return { ...blocked("retreat"), capPercent: 0 };
    if (plan.ruleBlocked === true) return blocked("rule-violation");
    if (plan.heavyAllocation === true && sampleStatus === "below") return blocked("sample-minimum");

    const optionalCaps = [plan.userCapPercent, plan.displayCapPercent, currentExposurePercent];
    if (plan.phase?.confirmed === true) optionalCaps.push(plan.phaseCapPercent);
    if (optionalCaps.some(value => value != null && !isPercent(value))) {
      return { ...result, status: "invalid", reason: "invalid-cap" };
    }
    if (remainingCapPercent === 0) return blocked("exposure-limit");
    if (!Number.isFinite(capital) || capital <= 0 || riskPercent === null ||
        !Number.isSafeInteger(lotSize) || lotSize <= 0) {
      return { ...result, status: "invalid", reason: "invalid-risk-input" };
    }
    if (!Number.isFinite(buyPrice) || !Number.isFinite(stopPrice) || stopPrice <= 0 || buyPrice <= stopPrice) {
      return { ...result, status: "invalid", reason: "invalid-stop" };
    }

    const lossPerShare = buyPrice - stopPrice;
    const stopDistancePercent = lossPerShare / buyPrice * 100;
    const riskBudget = capital * (riskPercent / 100);
    const planDetails = { ...result, stopDistancePercent, riskBudget };
    if (plan.heavyAllocation === true && sampleStatus === "unknown") {
      return { ...planDetails, status: "unknown", reason: "missing-samples" };
    }
    if (remainingCapPercent === null) return { ...planDetails, status: "unknown", reason: "missing-cap" };

    const exposureAmount = capital * (remainingCapPercent / 100);
    const shares = Math.floor(Math.min(exposureAmount / buyPrice, riskBudget / lossPerShare) / lotSize) * lotSize;
    if (!Number.isSafeInteger(shares)) return { ...planDetails, status: "invalid", reason: "amount-out-of-range" };
    const amount = shares * buyPrice;
    return {
      ...planDetails, status: "ok", reason: shares ? null : "below-lot",
      shares, amount, positionPercent: amount / capital * 100, plannedLoss: shares * lossPerShare,
    };
  }

  window.LongMaiMuziRisk = { assess, size };
})();
