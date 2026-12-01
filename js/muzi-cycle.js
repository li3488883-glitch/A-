(() => {
  "use strict";

  const VERIFIED = "verified";
  const FAILED = "failed";
  const PENDING = "pending";
  const UNAVAILABLE = "unavailable";
  const NOT_APPLICABLE = "notApplicable";
  const STATUSES = new Set([VERIFIED, FAILED, PENDING, UNAVAILABLE, NOT_APPLICABLE]);
  const BEFORE = "previousSession";
  const DURING = "opening";
  const FACTORS = [
    ["E1", "指数关键位止跌", BEFORE, "前日回踩箱底等关键位后收回，结合下影与 MA5/MA10。", "第 1 课第 2 页"],
    ["E2", "前日量能近地量", BEFORE, "核对前日成交量在同一市场近期的位置，保留观察区间。", "第 1 课第 4、13 页"],
    ["E3", "前日接力溢价低", BEFORE, "昨涨停和昨连板指数横盘或连续走弱。", "第 1 课第 4–5 页"],
    ["E4", "前周期核心止跌", BEFORE, "查明上轮核心急跌后的缩量止跌。", "第 1 课第 4 页"],
    ["E5", "昨日股池反馈改善", DURING, "观察昨连板、昨涨停走强及昨炸板止跌，三组分别记录。", "第 1 课第 6 页"],
    ["E6", "高标弱转强或加速", DURING, "核对高标前日板态与当日竞价抢筹或快速走强。", "第 1 课第 6 页，第 17 课第 9 页"],
    ["E7", "超预期一字带题材", DURING, "一字封单超出盘前预期，有可核对的同题材响应。", "第 1 课第 6 页，第 17 课第 9 页"],
    ["E8", "有地位的反包带题材", DURING, "前日断板的有地位标的超预期反包，同题材有反馈。", "第 1 课第 6 页，第 20 课第 4、7 页"],
    ["E9", "指数与早盘量能确认", DURING, "指数站上或迅速收复 MA5，再核对同刻量能、金融配合及资金口径。", "第 1 课第 6、9、12–16 页"],
  ].map(([id, label, stage, condition, reference]) => ({ id, label, stage, condition, reference }));
  const CLASSIC_REQUIRED = ["E1", "E2", "E3", "E4", "E5", "E9"];
  const TRIGGERS = ["E6", "E7", "E8"];
  const PHASES = new Set(["preMarket", "auction", "early", "later", "historical"]);
  const EXCEPTIONS = {
    weakFinance: {
      label: "金融配合较晚或偏弱",
      reference: "第 1 课第 12、15 页",
      replaces: "E9",
      checks: [
        ["indexMa5", "指数开盘站上或快速收复 MA5", DURING],
        ["openingVolume", "集合竞价或开盘十分钟同刻放量", DURING],
      ],
    },
    strongSentimentLowVolume: {
      label: "缩量但情绪指标强",
      reference: "第 1 课第 9 页",
      replaces: "E9",
      checks: [
        ["indexMa5", "指数开盘站上或快速收复 MA5", DURING],
        ["strongSentiment", "缩量回暖且昨涨停、昨连板指标明显走强", DURING],
        ["financeFeedback", "核对本轮金融或权重配合", DURING],
      ],
    },
    breakthrough: {
      label: "中枢突破共振",
      reference: "第 12 课第 8 页，第 20 课第 12 页",
      checks: [
        ["reboundAboveBoxBottom", "退潮反弹后指数没有再次下探箱底", BEFORE],
        ["midrangeConsolidation", "指数在箱体中枢盘整", BEFORE],
        ["emotionReset", "情绪先走类冰点至启动的修复结构", BEFORE],
        ["indexMa5Breakout", "指数突破中枢并收复 MA5", DURING],
        ["catalystSupport", "确认权重带动和本轮题材跟随", DURING],
      ],
    },
  };

  function dateKey(value) {
    const match = typeof value === "string" && value.match(/^(\d{4})(-?)(\d{2})\2(\d{2})$/);
    if (!match) return "";
    const [, year, , month, day] = match;
    const date = new Date(year + "-" + month + "-" + day + "T00:00:00Z");
    const key = year + month + day;
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10).replaceAll("-", "") === key ? key : "";
  }

  function observation(value) {
    const match = typeof value === "string" && value.match(/^(\d{8}|\d{4}-\d{2}-\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?:\+08:00)?)?$/);
    if (!match) return null;
    const key = dateKey(match[1]);
    if (!key) return null;
    return { key, minutes: match[2] === undefined ? null : Number(match[2]) * 60 + Number(match[3]) };
  }

  function cleaned(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function isUsable(factor, result, session) {
    const time = observation(result.asOf);
    const relevantDay = factor.stage === BEFORE ? session.previousDate : session.date;
    if (!result.source || !(result.detail || result.reason) || !relevantDay || time?.key !== relevantDay) return false;
    if (factor.stage === BEFORE) return time.minutes === null || time.minutes >= 900;

    const latest = session.phase === "auction" ? 569 : 580;
    return time.minutes !== null && time.minutes >= 565 &&
      time.minutes <= Math.min(latest, session.cutoff?.minutes ?? latest);
  }

  function factorResult(factor, raw, session) {
    const inAdvance = factor.stage === DURING && session.phase === "preMarket";
    const openingInProgress = factor.stage === DURING && (session.phase === "auction" || session.phase === "early");
    const supplied = STATUSES.has(raw?.status) ? raw.status : null;
    const result = {
      ...factor,
      status: inAdvance ? PENDING : supplied ?? (openingInProgress ? PENDING : UNAVAILABLE),
      source: cleaned(raw?.source),
      detail: cleaned(raw?.detail),
      asOf: cleaned(raw?.asOf),
      reason: cleaned(raw?.reason),
    };
    if (inAdvance) {
      result.reason = "等待本交易日竞价或开盘确认";
    } else if ((result.status === VERIFIED || result.status === FAILED) && !isUsable(factor, result, session)) {
      result.status = UNAVAILABLE;
      result.reason = "缺少对应交易日、时点、来源或可核对证据";
    } else if (!result.reason && result.status === UNAVAILABLE) {
      result.reason = "尚未读取到可核对数据";
    } else if (!result.reason && result.status === PENDING) {
      result.reason = "尚待核对";
    }
    return result;
  }

  function evaluateGate(results, required) {
    const needs = required.map(id => results.get(id).status);
    const triggers = TRIGGERS.map(id => results.get(id).status);
    if (needs.includes(FAILED) || triggers.every(status => status === FAILED || status === NOT_APPLICABLE)) return FAILED;
    if (needs.every(status => status === VERIFIED) && triggers.includes(VERIFIED)) return VERIFIED;
    if (needs.includes(PENDING) || (!triggers.includes(VERIFIED) && triggers.includes(PENDING))) return PENDING;
    return UNAVAILABLE;
  }

  function readException(raw, results, session) {
    if (!raw || !Object.hasOwn(EXCEPTIONS, raw.kind)) return null;
    const descriptor = EXCEPTIONS[raw.kind];
    const reason = cleaned(raw.reason), source = cleaned(raw.source), asOf = cleaned(raw.asOf);
    const time = observation(asOf);
    const checks = descriptor.checks.map(([id, label, stage]) =>
      factorResult({ id, label, stage, reference: descriptor.reference }, raw.checks?.[id], session));
    let status = raw.status === FAILED ? FAILED : PENDING;
    const phaseCutoff = session.phase === "auction" ? 569 : 1439;
    const latest = Math.min(phaseCutoff, session.cutoff?.minutes ?? phaseCutoff);
    const confirmed = raw.status === VERIFIED && reason && source && time?.key === session.date &&
      time.minutes !== null && time.minutes >= 565 && time.minutes <= latest && session.phase !== "preMarket";
    if (confirmed && checks.some(check => check.status === FAILED)) status = FAILED;
    if (confirmed && checks.every(check => check.status === VERIFIED)) {
      status = descriptor.replaces ? evaluateGate(results, CLASSIC_REQUIRED.filter(id => id !== descriptor.replaces)) : VERIFIED;
    }
    return {
      kind: raw.kind, label: descriptor.label, reference: descriptor.reference,
      classicallyWaived: descriptor.replaces, status, reason, source, asOf, checks,
    };
  }

  function evaluatePoint1(evidence = {}) {
    evidence = evidence && typeof evidence === "object" ? evidence : {};
    const session = {
      date: dateKey(evidence.date),
      previousDate: dateKey(evidence.previousDate),
      phase: PHASES.has(evidence.phase) ? evidence.phase : "historical",
      cutoff: observation(evidence.asOf),
    };
    if (session.previousDate >= session.date) session.previousDate = "";
    if (session.cutoff?.key !== session.date) session.cutoff = null;
    const factors = FACTORS.map(factor => factorResult(factor, evidence.factors?.[factor.id], session));
    const results = new Map(factors.map(factor => [factor.id, factor]));
    const classicStatus = evaluateGate(results, CLASSIC_REQUIRED);
    const exception = readException(evidence.exception, results, session);
    const path = classicStatus === VERIFIED ? "classic" : exception?.status === VERIFIED ? exception.kind : null;
    return { date: session.date, previousDate: session.previousDate, phase: session.phase,
      status: path ? VERIFIED : classicStatus, classicStatus, path, factors, exception };
  }

  const phaseCatalog = Object.freeze({
    emotion: Object.freeze({
      "1": Object.freeze({ label: "新周期共振", criteria: "前日预判后核对指数和情绪同步回升，记录谁主动带动新主线。", reference: "第 1 课第 2–7 页，第 2 课第 1 页" }),
      "2": Object.freeze({ label: "第一次一致向分歧过渡", criteria: "跟踪前日主线封单、梯队反馈和是否被新题材卡位。", reference: "第 3 课第 3–6 页，第 4 课第 1–3 页" }),
      "3": Object.freeze({ label: "主线第一次分歧", criteria: "中后排掉队，前排承接弱，核心封单缩水，结合指数与市场广度。", reference: "第 5 课第 1–4 页" }),
      "4": Object.freeze({ label: "二次一致推进", criteria: "充分首分歧后，查主线回流、主动反包或弱转强及新的带动者。", reference: "第 2 课第 1 页，第 6 课第 1–5 页" }),
      "5": Object.freeze({ label: "二次一致尾段", criteria: "核心再加速后留意后排亏钱与高低切。大行情的主线首分歧可能延至这一段。", reference: "第 6 课第 5–7 页，第 22 课第 1 页" }),
      "6": Object.freeze({ label: "顶部向第一次杀跌转折", criteria: "观察双头冲顶失败、破 MA5 和情绪高标同步断板。", reference: "第 9 课第 1–4 页，第 11 课第 3–4 页" }),
      "7": Object.freeze({ label: "第一次杀跌后观察修复", criteria: "先记录指数和高标杀跌是否止住，短反抽仍按所在阶段核对。", reference: "第 11 课第 8–10 页，第 12 课第 1 页" }),
      "8": Object.freeze({ label: "退潮反弹向再次分歧过渡", criteria: "短反弹可能触及均线，不能延续且再次破位时回到退潮语境。", reference: "第 12 课第 1–7 页，第 13 课第 1 页" }),
      "9": Object.freeze({ label: "第二次杀跌后的冰点", criteria: "观察箱底支撑、地量、旧核心止跌和候选活口，等下一次共振。", reference: "第 13 课第 1–4 页，第 23 课第 1 页" }),
    }),
    trend: Object.freeze({
      A: Object.freeze({ label: "趋势利润区启动", criteria: "核对情绪接力是否持续失效，趋势核心和板块是否在当日及多日涨幅榜上同时走强。", reference: "第 7 课第 4 页，第 8 课第 2 页" }),
      AB: Object.freeze({ label: "趋势轮动", criteria: "结合起爆、加速、分歧与回流顺序，验证活口及同板块扩散。", reference: "第 8 课第 2、7–8 页" }),
      B: Object.freeze({ label: "趋势高位风险出现", criteria: "老核心放量滞涨，低位的主动性和盘口相对更强。", reference: "第 8 课第 7 页" }),
      BC: Object.freeze({ label: "高低切与晚段轮动", criteria: "回流不创新高先记为预警，观察老主线和新增趋势板块。", reference: "第 8 课第 7 页，第 23 课第 3 页" }),
      C: Object.freeze({ label: "趋势系统破位", criteria: "核心结构破位，核对 MA10/MA20 及是否有新趋势板块或情绪接管。", reference: "第 8 课第 7 页，第 23 课第 3 页" }),
    }),
  });

  function getPhase(system, phase) {
    const states = Object.hasOwn(phaseCatalog, system) ? phaseCatalog[system] : null;
    const key = String(phase);
    return states && Object.hasOwn(states, key) ? { system, phase: key, ...states[key] } : null;
  }

  window.MuziCycle = Object.freeze({ evaluatePoint1, getPhase, phaseCatalog });
})();
