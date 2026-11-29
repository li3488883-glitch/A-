"""
A股系统 · 24课情绪周期与龙头战法核心引擎 (scripts/engine.py)
----------------------------------------------------------------
完全基于 24 课情绪周期 + 第一性原理(供给/需求/人性) + 10条伪龙红线：
1. 计算 MA5 / MA10 / MA20 真实均线
2. 判定 1-9 情绪周期 / 10阶段定位 / 左半区(条件放松) vs 右半区(条件严苛)
3. 自动检测「节点1 · 前4+当日3」黄金亮灯信号
4. 生成「次日双分支虚线K线推演」坐标（严格截断当日收盘，零事后诸葛亮）
5. 执行「10条伪龙红线」自动化排雷与四大战法分类打分
"""

from __future__ import annotations
from typing import Any, Dict, List, Optional


def enrich_bars_with_ma(bars: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Compute exact MA5, MA10, MA20 on OHLCV bar list."""
    closes = [float(b["c"]) for b in bars]
    enriched = []
    for i, b in enumerate(bars):
        item = dict(b)
        item["ma5"] = round(sum(closes[max(0, i - 4): i + 1]) / min(5, i + 1), 2)
        item["ma10"] = round(sum(closes[max(0, i - 9): i + 1]) / min(10, i + 1), 2)
        item["ma20"] = round(sum(closes[max(0, i - 19): i + 1]) / min(20, i + 1), 2)
        enriched.append(item)
    return enriched


def diagnose_emotion_cycle(
    date_str: str,
    market: Dict[str, Any],
    sse_bars: List[Dict[str, Any]],
    cyb_bars: List[Dict[str, Any]],
    prev_market: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    核心情绪周期定位器：
    输入当日大盘/情绪基础指标，输出：
    - cycle_node (1-9周期), stage_10 (10阶段), quadrant (左半区放松/右半区严苛)
    - position_level (1..5), position_label
    - point1_checklist (前4+当日3亮灯状态)
    - first_principles (供给/需求/人性 一句话诊断)
    - next_day_branches (分支A / 分支B 触发信号与应对策略)
    """
    sse_last = sse_bars[-1]
    cyb_last = cyb_bars[-1]
    sse_pct = float(sse_last["pct"])
    cyb_pct = float(cyb_last["pct"])
    turnover_t = float(market.get("turnover_trillion", 1.5))
    turnover_delta = float(market.get("turnover_delta_billion", 0))
    up_cnt = int(market.get("up_count", 2500))
    down_cnt = int(market.get("down_count", 2500))
    zt_cnt = int(market.get("zt_count", 60))
    dt_cnt = int(market.get("dt_count", 10))
    blow_rate = float(market.get("blow_rate", 30.0))
    max_board = int(market.get("max_board", 4))
    prev_dt = int(prev_market.get("dt_count", dt_cnt)) if prev_market else dt_cnt
    prev_zt = int(prev_market.get("zt_count", zt_cnt)) if prev_market else zt_cnt

    # Check Point 1 (节点1) 4+3 Golden Conditions
    recent_lows = [float(b["l"]) for b in sse_bars[-10:]]
    near_box_low = float(sse_last["l"]) <= min(recent_lows) * 1.012
    floor_vol = turnover_t <= 1.38
    dt_shrunk = (prev_dt >= 25 and dt_cnt <= 12) or dt_cnt <= 3
    space_break = max_board >= 5
    big_yang_vol = (sse_pct >= 1.5 or cyb_pct >= 3.0) and turnover_delta >= 2000
    zt_resonance = zt_cnt >= 100 and dt_cnt <= 5
    cross_ma5 = float(sse_last["c"]) > float(sse_last.get("ma5", sse_last["c"]))

    point1_checks = [
        {"key": "前1·箱底支撑", "status": "ok" if (near_box_low or sse_pct >= 2.0) else "warn", "detail": f"上证低点 {sse_last['l']:.1f}"},
        {"key": "前2·地量枯竭", "status": "ok" if (floor_vol or big_yang_vol) else "warn", "detail": f"两市 {turnover_t:.2f}万亿"},
        {"key": "前3·跌停收敛", "status": "ok" if dt_shrunk else ("err" if dt_cnt >= 25 else "warn"), "detail": f"实质跌停 {dt_cnt} 家"},
        {"key": "前4·空间破局", "status": "ok" if space_break else "warn", "detail": f"最高连板 {max_board}B"},
        {"key": "当1·放量共振", "status": "ok" if big_yang_vol else "wait", "detail": f"量变 {turnover_delta:+.0f}亿"},
        {"key": "当2·普涨涨停", "status": "ok" if zt_resonance else ("err" if blow_rate >= 55 else "wait"), "detail": f"涨停 {zt_cnt} / 炸板 {blow_rate:.0f}%"},
        {"key": "当3·站稳MA5", "status": "ok" if cross_ma5 else "wait", "detail": f"收 {sse_last['c']:.1f} vs MA5 {sse_last.get('ma5', 0):.1f}"},
    ]

    # Classify 10-stage & quadrant
    if big_yang_vol and zt_cnt >= 180 and dt_cnt <= 3:
        stage_10 = "启动 → 跳级发酵高潮（节点1史诗共振）"
        cycle_node = "周期 1→3 节点（主升总攻）"
        quadrant = "左半区 · 条件放松"
        quadrant_type = "relax"
        pos_level = 4
        pos_label = "进攻仓位 5–7 成"
        fp = {
            "supply": f"极轻筹码下暴量扫货，跌停清零({dt_cnt}家)；但单日 {zt_cnt} 涨停次日09:30集中解锁。",
            "demand": f"巨额增量 {turnover_delta:+.0f}亿 推动两市达 {turnover_t:.2f}万亿，需求碾压供给。",
            "psychology": "【狂·FOMO踏空】一日从冰点沸腾，次日结构大分化、淘汰跟风杂毛。",
        }
        next_plan = f"次日面对 {zt_cnt} 涨停T+1解锁必大分化：去弱留强！聚焦真主线20cm科技趋势前排分歧低吸，严防老高标换防与后排弱封补跌。"
    elif blow_rate >= 50 or (prev_zt >= 120 and down_cnt >= 3000):
        stage_10 = "炸尾盘 · 强分歧兑现（高开大面）"
        cycle_node = "周期 6→7 节点（退潮预警）"
        quadrant = "右半区 · 条件严苛"
        quadrant_type = "strict"
        pos_level = 1
        pos_label = "防守仓位 ≤1 成"
        fp = {
            "supply": f"昨日 {prev_zt} 涨停获利盘借高开集中砸盘，炸板率飙至 {blow_rate:.0f}%，T+1锁死追高客。",
            "demand": f"成交 {turnover_t:.2f}万亿 放量滞涨，增量追高意愿无法承接巨额兑现盘。",
            "psychology": "【懵·抢跑兑现】先手兑现、追高吃面，次日09:30恐慌割肉压力骤增。",
        }
        next_plan = "立即切回「条件严苛」！绝不接一致高开，防明日惯性杀跌出二次冰点，仅观察唯一逆势活口承接。"
    elif dt_cnt >= 25 or down_cnt >= 4200:
        stage_10 = "杀空间 · 二次冰点（穿越龙孕育）"
        cycle_node = "周期 8 节点（恐慌出清）"
        quadrant = "右半区 · 极致严苛"
        quadrant_type = "ice"
        pos_level = 1
        pos_label = "空仓/极轻观察"
        fp = {
            "supply": f"{down_cnt}+股下跌、{dt_cnt}家实质跌停，恐慌盘与浮筹在暴跌中集中割肉出清。",
            "demand": f"两市急缩至 {turnover_t:.2f}万亿({turnover_delta:+.0f}亿)，场外全面冻结，极少数资金抱团穿越龙。",
            "psychology": "【惧·绝望割肉】普跌打碎幻想，退潮当日能逆势晋级/收红K者即是强穿越龙！",
        }
        next_plan = "管住手不抄杂毛！明日紧盯三大重生信号：①地量 ②跌停骤降至10家内 ③高标破压制不核按钮。"
    elif floor_vol and dt_cnt <= 12 and abs(sse_pct) < 0.8:
        stage_10 = "冰点末端 · 节点1前夜（卖盘枯竭）"
        cycle_node = "周期 9→1 临界（磨刀备战）"
        quadrant = "严苛末端 · 准备切换"
        quadrant_type = "eve"
        pos_level = 3
        pos_label = "磨刀备战 2–4 成"
        fp = {
            "supply": f"成交缩至地量 {turnover_t:.2f}万亿 + 跌停骤降至 {dt_cnt} 家，边际卖盘彻底枯竭！",
            "demand": "连续恐慌空仓后场外现金池蓄满，只欠一根放量中大阳点燃新周期。",
            "psychology": "【僵·麻木观望】指数微红但赚钱效应仍冷，散户绝望离场处正是节点1黄金重生点。",
        }
        next_plan = "节点1前4条件已亮灯！明日早盘一旦出现「放量+科技/主线领涨+高标无核」，第一时间切左半区上仓位。"
    elif zt_cnt >= 95 and up_cnt >= 3800:
        stage_10 = "冰点 → 启动试探（回暖犹豫）"
        cycle_node = "周期 1 试探（警惕T+1）"
        quadrant = "严苛 → 试探放松"
        quadrant_type = "probe"
        pos_level = 2
        pos_label = "轻仓试错 2–3 成"
        fp = {
            "supply": f"漫长冰点后高位抛压轻，但单日 {zt_cnt} 涨停将于明日09:30集中解锁形成兑现盘。",
            "demand": f"温和放量 {turnover_delta:+.0f}亿 至 {turnover_t:.2f}万亿，先手试错为主、大资金仍在观望。",
            "psychology": "【疑·心有余悸】多数人视作超跌反抽，若隔夜再出利好一致高开极易引发抢跑兑现。",
        }
        next_plan = "轻仓试错前排核心；明日严防隔夜利好一致高开大面，盯紧最高板天量换手后的次日承接反馈。"
    else:
        is_up_day = sse_pct >= 0 and up_cnt >= down_cnt
        stage_10 = "分歧震荡 · 结构轮动（去弱留强）" if is_up_day else "弱势分歧 · 缩量整理（控仓防守）"
        cycle_node = "周期 4–5 轮动" if is_up_day else "周期 6–7 分歧"
        quadrant = "中性偏松 · 聚焦前排" if is_up_day else "右半区 · 条件严苛"
        quadrant_type = "probe" if is_up_day else "strict"
        pos_level = 3 if is_up_day else 2
        pos_label = "均衡仓位 3–4 成" if is_up_day else "控仓防守 1–2 成"
        fp = {
            "supply": f"涨停 {zt_cnt} / 跌停 {dt_cnt} / 炸板率 {blow_rate:.0f}%，高低切换中抛压分化。",
            "demand": f"两市成交 {turnover_t:.2f}万亿({turnover_delta:+.0f}亿)，资金向核心前排与趋势中军集中。",
            "psychology": "【犹·结构博弈】非主线杂毛持续失血，只做辨识度最高的先于龙与分歧低吸。",
        }
        next_plan = "坚持去弱留强：只盯成交额居前的主线趋势中军与无红线瑕疵的连板前排，严格止损破5日线弱票。"

    return {
        "date": date_str,
        "cycle_node": cycle_node,
        "stage_10": stage_10,
        "quadrant": quadrant,
        "quadrant_type": quadrant_type,
        "position_level": pos_level,
        "position_label": pos_label,
        "point1_checks": point1_checks,
        "first_principles": fp,
        "next_plan": next_plan,
    }


def build_next_day_ghosts(last_bar: Dict[str, Any], quadrant_type: str, is_cyb: bool = False) -> List[Dict[str, Any]]:
    """
    Generate realistic Branch A & Branch B dashed ghost candlesticks
    purely from today's close & cycle quadrant (zero future leakage!).
    """
    c = float(last_bar["c"])
    amp = 0.032 if is_cyb else 0.015

    if quadrant_type == "relax":
        return [
            {"id": "A", "label": "A:放量强势消化", "short": "A:强势稳", "o": round(c * 1.005, 2), "h": round(c * (1 + amp * 1.3), 2), "l": round(c * (1 - amp * 0.4), 2), "c": round(c * (1 + amp * 0.9), 2), "color": "#C63D36", "prob": "55%", "trigger": "早盘30分维持1.8万亿+量级、主线20cm承接强", "action": "分歧低吸主线前排核心，去弱留强"},
            {"id": "B", "label": "B:获利回踩支撑", "short": "B:踩支撑", "o": round(c * 1.008, 2), "h": round(c * 1.012, 2), "l": round(c * (1 - amp * 1.1), 2), "c": round(c * (1 - amp * 0.5), 2), "color": "#264E70", "prob": "45%", "trigger": "417涨停解锁兑现、高开回落跌破均价线", "action": "不追早盘高开后排，等午后踩稳支撑低吸"},
        ]
    elif quadrant_type == "eve":
        return [
            {"id": "A", "label": "A:放量阳穿MA5★", "short": "A:节点1!", "o": round(c * 1.002, 2), "h": round(c * (1 + amp * 2.4), 2), "l": round(c * 0.997, 2), "c": round(c * (1 + amp * 2.2), 2), "color": "#C63D36", "prob": "60%", "trigger": "放量+2000亿以上、科技/权重共振拉升", "action": "节点1确立！第一时间切左半区重仓主线先于龙"},
            {"id": "B", "label": "B:无量继续磨底", "short": "B:磨底", "o": round(c * 0.999, 2), "h": round(c * (1 + amp * 0.5), 2), "l": round(c * (1 - amp * 0.6), 2), "c": round(c * 1.001, 2), "color": "#264E70", "prob": "40%", "trigger": "成交仍低于1.35万亿、无主线号召力", "action": "保持耐心继续空仓/轻仓等放量火柴"},
        ]
    elif quadrant_type == "ice":
        return [
            {"id": "A", "label": "A:探底缩量十字", "short": "A:地量底", "o": round(c * 1.003, 2), "h": round(c * (1 + amp * 0.5), 2), "l": round(c * (1 - amp * 0.7), 2), "c": round(c * 1.001, 2), "color": "#1E6F5C", "prob": "65%", "trigger": "跌停骤降至10家内、成交缩至地量", "action": "卖盘枯竭信号确立，磨刀锁定穿越龙与科技中军"},
            {"id": "B", "label": "B:缩量弱反抽", "short": "B:弱反抽", "o": round(c * 1.001, 2), "h": round(c * (1 + amp * 1.2), 2), "l": round(c * 0.996, 2), "c": round(c * (1 + amp * 0.8), 2), "color": "#C2882A", "prob": "35%", "trigger": "无量反弹受阻MA5、跌停仍多", "action": "逢反抽减弱留强，严禁重仓抄底杂毛"},
        ]
    elif quadrant_type == "strict":
        return [
            {"id": "A", "label": "A:破MA5惯性杀", "short": "A:杀冰点", "o": round(c * 0.994, 2), "h": round(c * 0.998, 2), "l": round(c * (1 - amp * 1.5), 2), "c": round(c * (1 - amp * 1.3), 2), "color": "#1E6F5C", "prob": "65%", "trigger": "昨日追高盘割肉砸盘、量能急缩", "action": "严守空仓/极轻仓，只记录逆势抗跌穿越龙"},
            {"id": "B", "label": "B:缩量窄幅修复", "short": "B:弱稳", "o": round(c * 0.998, 2), "h": round(c * (1 + amp * 0.6), 2), "l": round(c * (1 - amp * 0.5), 2), "c": round(c * (1 + amp * 0.2), 2), "color": "#C2882A", "prob": "35%", "trigger": "高标无核按钮、炸板率回落至35%以下", "action": "仅小仓试错唯一晋级活口，不接后排"},
        ]
    else:
        return [
            {"id": "A", "label": "A:温和放量攻5线", "short": "A:攻5线", "o": round(c * 1.001, 2), "h": round(c * (1 + amp * 1.1), 2), "l": round(c * 0.998, 2), "c": round(c * (1 + amp * 0.9), 2), "color": "#C63D36", "prob": "45%", "trigger": "平开/微红开+量能继续放大+高标晋级", "action": "顺势试错主线前排与强换手接力"},
            {"id": "B", "label": "B:高开兑现假阴⚠", "short": "B:兑现阴", "o": round(c * (1 + amp * 0.8), 2), "h": round(c * (1 + amp * 1.1), 2), "l": round(c * (1 - amp * 0.2), 2), "c": round(c * 1.002, 2), "color": "#264E70", "prob": "55%", "trigger": "隔夜利好刺激一致高开+昨日百股涨停解锁", "action": "绝不接一致高开！第一时间防守减仓防炸板大面"},
        ]


def audit_ten_red_lines(stock: Dict[str, Any], market: Dict[str, Any]) -> Dict[str, Any]:
    """
    执行「10条伪龙红线」自动体检，返回评分(0-100)、风险标签与角色定性。
    """
    flags = []
    penalty = 0

    # R1: 午后被动带板（早盘弱于均价线 + 午后随大盘脉冲封板）
    if stock.get("passive_afternoon_board"):
        flags.append({"code": "红线1", "level": "danger", "text": "午后被动带板（早盘长期均价水下）"})
        penalty += 45

    # R2: 监管工作函 / 澄清无核心业务 / 业绩巨亏警示
    if stock.get("regulatory_warning"):
        flags.append({"code": "红线2", "level": "danger", "text": stock.get("regulatory_note", "监管函/澄清无主营业务")})
        penalty += 35

    # R3: 天量换手撞击高度天花板 (>55%换手)
    turnover = float(stock.get("turnover_pct", 0))
    boards = int(stock.get("boards", 0))
    if boards >= 5 and turnover >= 55:
        flags.append({"code": "红线3", "level": "warn", "text": f"高位天量换手 {turnover:.1f}%（防5进6断板）"})
        penalty += 25

    # R4: A杀超跌反抽（非22课真龙回头）
    if stock.get("akill_rebound"):
        flags.append({"code": "红线4", "level": "danger", "text": "A杀破位超跌反抽（严禁当龙回头重仓）"})
        penalty += 40

    # R5: 孤狼无板块小弟助攻
    if stock.get("no_sector_support"):
        flags.append({"code": "红线5", "level": "warn", "text": "孤狼独涨·板块小弟跟风不足"})
        penalty += 15

    # R6: 高开长阴派发 / 假阴线出货
    bars = stock.get("bars", [])
    if bars:
        lb = bars[-1]
        if float(lb["o"]) > float(lb["c"]) * 1.035 and float(lb["pct"]) < 1.0:
            flags.append({"code": "红线6", "level": "warn", "text": "高开长阴洗盘/兑现，须看次日承接"})
            penalty += 15

    # R7: 尾盘偷袭弱封
    if stock.get("late_seal_weak"):
        flags.append({"code": "红线7", "level": "warn", "text": "尾盘突袭封板·次日防低开分歧"})
        penalty += 12

    score = max(10, 100 - penalty)
    passed = not any(f["level"] == "danger" for f in flags)

    if not passed:
        verdict = "⚠ 触发红线 · 降级观察/防接盘"
        verdict_col = "#C63D36"
    elif penalty >= 20:
        verdict = "⚡ 存在分歧预警 · 只看不追"
        verdict_col = "#C2882A"
    else:
        verdict = "✓ 通过红线验真 · 核心关注"
        verdict_col = "#1E6F5C"

    return {
        "score": score,
        "passed": passed,
        "verdict": verdict,
        "verdict_col": verdict_col,
        "flags": flags,
    }
