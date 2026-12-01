"""Fetch the PHLX Semiconductor Index for the LongMai loopback bridge."""

import json
import math
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


CHART = "/v8/finance/chart/%5ESOX?range=1mo&interval=1d"
HOSTS = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")
MAX_BYTES = 64 * 1024
_lock = threading.Lock()
_cached = None
_expires = 0.0


class _NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _number(value):
    if type(value) not in (float, int) or not math.isfinite(value):
        return None
    return value


def _price(value):
    value = _number(value)
    return value if value is not None and value > 0 else None


def _timestamp(value, eastern):
    if type(value) is not int or not 946684800 <= value < 4102444800:
        raise ValueError("Invalid SOX timestamp")
    return datetime.fromtimestamp(value, eastern)


def _quote(payload):
    series = payload["chart"]["result"][0]
    meta = series["meta"]
    if meta["symbol"] != "^SOX" or meta["exchangeTimezoneName"] != "America/New_York":
        raise ValueError("Unexpected SOX instrument")
    offset = meta["gmtoffset"]
    if offset not in (-18000, -14400):
        raise ValueError("Unexpected New York offset")
    eastern = timezone(timedelta(seconds=offset))
    observed = _timestamp(meta["regularMarketTime"], eastern)
    date = observed.date().isoformat()
    latest = _price(meta["regularMarketPrice"])
    move = _number(meta["regularMarketChangePercent"])
    if latest is None or move is None:
        raise ValueError("Missing SOX quote")

    result = {
        "price": latest,
        "move": move,
        "timestamp": observed.strftime("%Y-%m-%d %H:%M:%S"),
        "date": date,
        "high": _price(meta.get("regularMarketDayHigh")),
        "low": _price(meta.get("regularMarketDayLow")),
        "source": "Yahoo Finance",
    }
    try:
        candles = series["indicators"]["quote"][0]["close"]
        closes = {}
        for timestamp, value in zip(series["timestamp"], candles):
            close = _price(value)
            day = _timestamp(timestamp, eastern).date().isoformat()
            if close is not None and day <= date:
                closes[day] = close
        days = sorted(closes)
        if len(days) >= 6 and days[-1] == date:
            start = days[-6]
            result["fiveDay"] = {"start": start, "end": date, "move": (latest / closes[start] - 1) * 100}
    except (IndexError, KeyError, TypeError, ValueError):
        pass
    return result


def load_sox():
    """Return a validated quote and optional five-day return, or None."""
    global _cached, _expires
    with _lock:
        if time.monotonic() < _expires:
            return _cached

        opener = build_opener(_NoRedirects())
        for host in HOSTS:
            request = Request(f"https://{host}{CHART}", headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
            try:
                with opener.open(request, timeout=3) as response:
                    raw = response.read(MAX_BYTES + 1)
                if len(raw) > MAX_BYTES:
                    continue
                _cached = _quote(json.loads(raw))
                _expires = time.monotonic() + 60
                return _cached
            except (URLError, OSError, IndexError, KeyError, TypeError, ValueError):
                continue
        return None
