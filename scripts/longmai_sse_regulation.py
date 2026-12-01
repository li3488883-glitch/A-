"""Read dated serious-volatility disclosures from the SSE public website."""

import json
import math
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener


QUERY_BASE = "https://query.sse.com.cn/marketdata/tradedata/"
SSE_BASE = "https://www.sse.com.cn/disclosure/diclosure/ycjyxx/"
CALLBACK = "longMaiRegulation"
CALENDAR_DAY = re.compile(r"[0-9]{8}")
REASON_LABELS = (
    "10 个交易日内 {count} 次同向上涨异常",
    "10 个交易日内 {count} 次同向下跌异常",
    "10 个交易日累计涨幅偏离达 100%",
    "10 个交易日累计跌幅偏离达 50%",
    "30 个交易日累计涨幅偏离达 200%",
    "30 个交易日累计跌幅偏离达 70%",
)
MARKETS = (
    ("main", "主板", "queryAllTradeOpenDate.do", ("Z3", "Z4", "Z5", "Z6", "Z7", "Z8")),
    ("star", "科创板", "queryKCBTradeInfo.do", ("7", "8", "9", "10", "11", "12")),
)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_args):
        return None


def iso_date(value):
    if not isinstance(value, str) or CALENDAR_DAY.fullmatch(value) is None:
        return None
    try:
        return date(int(value[:4]), int(value[4:6]), int(value[6:])).isoformat()
    except ValueError:
        return None


def query_market(day, market):
    board, name, endpoint, reason_codes = market
    params = {"jsonCallBack": CALLBACK, "tradeDate": day, "flag": "0"}
    if board == "main":
        params["token"] = "QUERY"
    request = Request(
        QUERY_BASE + endpoint + "?" + urlencode(params),
        headers={
            "Referer": SSE_BASE + board + "/",
            "User-Agent": "Mozilla/5.0",
        },
    )
    with build_opener(NoRedirect()).open(request, timeout=6) as response:
        raw = response.read(2_000_001).decode("utf-8-sig").strip()
    match = re.fullmatch(re.escape(CALLBACK) + r"\((.*)\);?", raw, flags=re.DOTALL)
    if len(raw) > 2_000_000 or not match:
        raise ValueError("Invalid SSE response")
    payload = json.loads(match.group(1))
    data = (payload.get("pageHelp") or {}).get("data")
    if payload.get("success") in (False, "false"):
        raise ValueError("SSE feed unavailable")
    if data is None and "pageHelp" in payload and payload.get("tradeDate") == day:
        return {"name": name, "status": "pending", "rows": []}
    if not isinstance(data, list):
        raise ValueError("SSE feed unavailable")
    if data and not any(isinstance(row, dict) and row.get("tradeDate") == day for row in data):
        return {"name": name, "status": "pending", "rows": []}

    count = 4 if board == "main" else 3
    reasons = dict(zip(reason_codes, (label.format(count=count) for label in REASON_LABELS)))
    accumulated = {}
    for row in data:
        if not isinstance(row, dict) or row.get("tradeDate") != day or row.get("secType") != "A":
            continue
        code, security_name, reason = row.get("secCode"), row.get("secAbbr"), row.get("refType")
        if not isinstance(code, str) or re.fullmatch(r"[0-9]{6}", code) is None:
            continue
        if not isinstance(security_name, str) or not security_name.strip() or not isinstance(reason, str) or reason not in reasons:
            continue
        try:
            deviation = float(row.get("secIndct"))
        except (TypeError, ValueError):
            deviation = None
        query = urlencode({"refType": reason, "secAbbr": security_name, "secCode": code, "tradeDate": day})
        accumulated[code, reason] = {
            "code": code,
            "name": security_name,
            "reason": reasons[reason],
            "periodStart": iso_date(row.get("unnormalStart") or row.get("unnormalStartDate")),
            "periodEnd": iso_date(row.get("unnormalEnd") or row.get("unnormalEndDate")),
            "deviation": deviation if deviation is not None and math.isfinite(deviation) else None,
            "href": SSE_BASE + board + "/detail.shtml?" + query,
        }
    return {"name": name, "status": "ok", "rows": list(accumulated.values())}


def load_sse_regulation(day):
    """Return same-day published disclosures plus an independent status per board."""
    if iso_date(day) is None:
        raise ValueError("Invalid SSE date")

    def load(market):
        try:
            return query_market(day, market)
        except (OSError, ValueError, AttributeError):
            return {"name": market[1], "status": "unavailable", "rows": []}

    with ThreadPoolExecutor(max_workers=len(MARKETS)) as executor:
        markets = list(executor.map(load, MARKETS))
    return {"date": day, "markets": markets}
