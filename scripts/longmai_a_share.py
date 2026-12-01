"""Public A-share quote fallbacks for the local LongMai helper."""

import json
import math
import re
from datetime import datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, build_opener


_MAX_BYTES = 256 * 1024
_RANK_SIZE = 60
_NEAR_LIMIT_PCT = 0.5
_CHINA = timezone(timedelta(hours=8))
_RANK_URL = (
    "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
    f"Market_Center.getHQNodeData?page=1&num={_RANK_SIZE}&sort=changepercent&asc=0&node=hs_a&symbol=&_s_r_a=page"
)
_STOCK_QUOTE_URL = "https://qt.gtimg.cn/q="
_SECTOR_URLS = (
    "https://push2delay.eastmoney.com/api/qt/clist/get?",
    "https://push2.eastmoney.com/api/qt/clist/get?",
)
_SECTOR_MARKETS = {"industry": "m:90+s:2", "concept": "m:90+t:3"}


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = build_opener(_NoRedirect())


def _read(url):
    try:
        with _OPENER.open(url, timeout=4) as response:
            body = response.read(_MAX_BYTES + 1)
    except HTTPError as exc:
        raise OSError("Public market provider rejected the request") from exc
    if len(body) > _MAX_BYTES:
        raise OSError("Public market response is too large")
    return body


def _read_near_limit():
    ranks = json.loads(_read(_RANK_URL))
    if not isinstance(ranks, list):
        raise OSError("Public stock ranking is unavailable")
    securities = {
        row["symbol"]: row for row in ranks[:_RANK_SIZE]
        if isinstance(row, dict) and re.fullmatch(r"(?:sh|sz)\d{6}", str(row.get("symbol", "")))
        and str(row.get("code", "")) == row["symbol"][2:]
    }
    if not securities:
        raise OSError("Public stock ranking did not contain any valid symbols")

    # The quote API takes only the fixed number of symbols from the public ranking.
    quotes = _read(_STOCK_QUOTE_URL + ",".join(securities)).decode("gb18030", "replace")
    rows = []
    verified = set()
    today = datetime.now(_CHINA).date()
    for symbol, entry in re.findall(r'v_((?:sh|sz)\d{6})="([^"\r\n]+)"', quotes):
        fields = entry.split("~")
        if symbol not in securities or symbol in verified or len(fields) <= 47 or fields[2] != symbol[2:]:
            continue
        try:
            timestamp = datetime.strptime(fields[30], "%Y%m%d%H%M%S").replace(tzinfo=_CHINA)
            price, limit, percent = map(float, (fields[3], fields[47], fields[32]))
        except ValueError:
            continue
        if timestamp.date() != today or not all(math.isfinite(x) for x in (price, limit, percent)) or price <= 0:
            continue
        verified.add(symbol)
        if limit <= price:
            continue
        gap = (limit - price) / limit * 100
        if gap <= _NEAR_LIMIT_PCT + 1e-9:
            name = securities[symbol].get("name")
            rows.append({"c": symbol[2:], "n": name if isinstance(name, str) else symbol[2:],
                         "price": price, "limit": limit, "pct": percent, "gap": gap,
                         "timestamp": int(timestamp.timestamp() * 1000)})

    if not verified:
        raise OSError("Public stock ranking has no same-day quotes")
    return {"rows": sorted(rows, key=lambda row: row["gap"]), "scanned": len(securities),
            "failures": len(securities) - len(verified), "incomplete": len(securities) < _RANK_SIZE,
            "scope": "新浪沪深 A 股涨幅榜前 60 条 · 腾讯行情校验涨停价"}


def load_a_share_market(resource):
    """Return only a fixed market feed. Callers pass a route enum, never a URL."""
    if resource != "near-limit" and resource not in _SECTOR_MARKETS:
        raise ValueError("Unknown public market feed")
    try:
        if resource == "near-limit":
            return _read_near_limit()
        query = urlencode({"pn": 1, "pz": 12, "po": 1, "np": 1, "fltt": 2, "invt": 2, "fid": "f3",
                           "fields": "f3,f6,f12,f14,f62,f124", "cb": "longmai_market",
                           "fs": _SECTOR_MARKETS[resource], "ut": "8dec03ba335b81bf4ebdf7b29ec27d15"})
        try:
            payload = _read(_SECTOR_URLS[0] + query).decode("utf-8").strip()
        except OSError:
            payload = _read(_SECTOR_URLS[1] + query).decode("utf-8").strip()
        match = re.fullmatch(r"longmai_market\((.*)\);?", payload, re.DOTALL)
        data = json.loads(match[1] if match else payload)
        rows = data.get("data", {}).get("diff") if isinstance(data, dict) and isinstance(data.get("data"), dict) else None
        if not isinstance(rows, list) or not rows:
            raise OSError("Public sector ranking is unavailable")
        return {"rows": rows[:12]}
    except (ValueError, UnicodeError) as exc:
        raise OSError("Public market data could not be decoded") from exc
