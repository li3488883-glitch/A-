#!/usr/bin/env python3
"""
LongMai Daily History Archiver (160+ Trading Days Forever Archive)
------------------------------------------------------------------
Automatically backfills & updates data/daily_history.json with 100% REAL
A-share daily limit-up, limit-down, broken-board, max-board, top dragons,
and emotion temperature scores (matching Eastmoney getTopicZTPool rules).

Sources:
  1. Eastmoney push2his (160-day SSE trading calendar & index pct)
  2. Eastmoney push2ex (recent ~15 trading days ZT/ZB/DT pools)
  3. Xuangubao flash-api (full multi-month historical backfill, non-ST/non-BSE)
"""
import json
import math
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_MAIN = os.path.join(REPO_ROOT, "data", "daily_history.json")
OUT_DOCS = os.path.join(REPO_ROOT, "docs", "data", "daily_history.json")

HEADERS = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"}


def http_json(url, timeout=10, retries=2):
    last_err = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", "ignore"))
        except Exception as e:
            last_err = e
            time.sleep(0.5 * (attempt + 1))
    raise last_err


def fetch_sse_calendar(lmt=160):
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/kline/get?"
        f"secid=1.000001&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57,f59"
        f"&klt=101&fqt=1&end=20500101&lmt={lmt}"
    )
    data = http_json(url, timeout=12)
    rows = []
    for line in (data.get("data") or {}).get("klines") or []:
        p = line.split(",")
        rows.append({"full": p[0], "ymd": p[0].replace("-", ""), "pct": float(p[7])})
    return rows


def calc_emo_score(zt_total, dt_total, blow_rate, max_b, sse_pct):
    emo = (
        46.0
        + math.tanh((zt_total - 58.0) / 68.0) * 28.0
        - math.tanh(dt_total / 18.0) * 26.0
        - max(0.0, (blow_rate - 28.0) * 0.42)
        + max(-10.0, min(14.0, (max_b - 4.0) * 5.2))
        + math.tanh(sse_pct / 1.8) * 14.0
    )
    return max(10, min(95, round(emo)))


def is_clean_ashare(name, symbol_or_code):
    nm = (name or "").upper()
    if "ST" in nm or "退" in nm:
        return False
    code = str(symbol_or_code or "").split(".")[0]
    if code.startswith(("4", "8", "9")):
        return False
    return True


def fetch_day_eastmoney(ymd, sse_pct):
    base = "https://push2ex.eastmoney.com"
    ut = "7eea3edcaed734bea9cbfc24409ed989"
    zt_d = http_json(f"{base}/getTopicZTPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=250&sort=lbc:desc&date={ymd}", timeout=8, retries=1)
    zt_data = zt_d.get("data") or {}
    zt_total = int(zt_data.get("tc") or 0)
    zt_pool = zt_data.get("pool") or []
    if zt_total == 0 and not zt_pool:
        return None
    zb_d = http_json(f"{base}/getTopicZBPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=10&sort=fbt:asc&date={ymd}", timeout=8, retries=1)
    dt_d = http_json(f"{base}/getTopicDTPool?ut={ut}&dpt=wz.ztzt&Pageindex=0&pagesize=10&sort=fund:asc&date={ymd}", timeout=8, retries=1)
    zb_total = int((zb_d.get("data") or {}).get("tc") or 0)
    dt_total = int((dt_d.get("data") or {}).get("tc") or 0)

    zt_sorted = sorted(zt_pool, key=lambda x: (int(x.get("lbc") or 1), float(x.get("fund") or 0)), reverse=True)
    max_b = int(zt_sorted[0].get("lbc") or 1) if zt_sorted else 0
    top_name = zt_sorted[0].get("n", "-") if zt_sorted else "-"
    top_list = [f"{x.get('n','')}({int(x.get('lbc') or 1)}B)" for x in zt_sorted[:3]]
    blow_rate = round(zb_total / max(1, zt_total + zb_total) * 100.0, 1)
    emo_score = calc_emo_score(zt_total, dt_total, blow_rate, max_b, sse_pct)
    return {
        "maxB": max_b,
        "topName": top_name,
        "topList": top_list,
        "ztTotal": zt_total,
        "dtTotal": dt_total,
        "zbTotal": zb_total,
        "blowRate": blow_rate,
        "emoScore": emo_score,
        "src": "em",
    }


def fetch_day_xuangubao(full_date, sse_pct):
    base = "https://flash-api.xuangubao.cn/api/pool/detail"
    r_zt = http_json(f"{base}?pool_name=limit_up&date={full_date}", timeout=10, retries=2)
    r_zb = http_json(f"{base}?pool_name=limit_up_broken&date={full_date}", timeout=10, retries=2)
    r_dt = http_json(f"{base}?pool_name=limit_down&date={full_date}", timeout=10, retries=2)

    zt_raw = r_zt.get("data") or []
    zb_raw = r_zb.get("data") or []
    dt_raw = r_dt.get("data") or []

    zt_clean = [x for x in zt_raw if is_clean_ashare(x.get("stock_chi_name"), x.get("symbol"))]
    zb_clean = [x for x in zb_raw if is_clean_ashare(x.get("stock_chi_name"), x.get("symbol"))]
    dt_clean = [x for x in dt_raw if is_clean_ashare(x.get("stock_chi_name"), x.get("symbol"))]

    zt_total = len(zt_clean)
    zb_total = len(zb_clean)
    dt_total = len(dt_clean)
    if zt_total == 0 and zb_total == 0 and dt_total == 0:
        return None

    zt_sorted = sorted(
        zt_clean,
        key=lambda x: (
            int(x.get("limit_up_days") or 1),
            float(x.get("buy_lock_volume_ratio") or 0),
            -(int(x.get("first_limit_up") or 9999999999)),
        ),
        reverse=True,
    )
    max_b = int(zt_sorted[0].get("limit_up_days") or 1) if zt_sorted else 0
    top_name = zt_sorted[0].get("stock_chi_name", "-") if zt_sorted else "-"
    top_list = [f"{x.get('stock_chi_name','')}({int(x.get('limit_up_days') or 1)}B)" for x in zt_sorted[:3]]
    blow_rate = round(zb_total / max(1, zt_total + zb_total) * 100.0, 1)
    emo_score = calc_emo_score(zt_total, dt_total, blow_rate, max_b, sse_pct)
    return {
        "maxB": max_b,
        "topName": top_name,
        "topList": top_list,
        "ztTotal": zt_total,
        "dtTotal": dt_total,
        "zbTotal": zb_total,
        "blowRate": blow_rate,
        "emoScore": emo_score,
        "src": "xgb",
    }


def fetch_one_day(bar, prefer_em=False):
    ymd = bar["ymd"]
    full_date = bar["full"]
    sse_pct = bar["pct"]
    if prefer_em:
        try:
            res = fetch_day_eastmoney(ymd, sse_pct)
            if res:
                return ymd, res
        except Exception:
            pass
    try:
        res = fetch_day_xuangubao(full_date, sse_pct)
        if res:
            return ymd, res
    except Exception as e:
        print(f"[WARN] {full_date} failed: {e}", file=sys.stderr)
    return ymd, None


def main():
    os.makedirs(os.path.dirname(OUT_MAIN), exist_ok=True)
    os.makedirs(os.path.dirname(OUT_DOCS), exist_ok=True)

    existing = {}
    if os.path.exists(OUT_MAIN):
        try:
            with open(OUT_MAIN, "r", encoding="utf-8") as f:
                existing = json.load(f)
        except Exception:
            existing = {}

    bars = fetch_sse_calendar(160)
    print(f"Loaded {len(bars)} SSE trading days: {bars[0]['full']} .. {bars[-1]['full']}")

    recent_ymds = {b["ymd"] for b in bars[-15:]}
    force_refresh = {b["ymd"] for b in bars[-3:]}
    todo = [b for b in bars if (b["ymd"] not in existing) or (b["ymd"] in force_refresh)]
    print(f"Existing archived days: {len(existing)}, fetching {len(todo)} days...")

    updated = 0
    with ThreadPoolExecutor(max_workers=5) as ex:
        futs = {ex.submit(fetch_one_day, b, b["ymd"] in recent_ymds): b for b in todo}
        for fut in as_completed(futs):
            ymd, res = fut.result()
            if res:
                existing[ymd] = res
                updated += 1

    ordered = dict(sorted(existing.items()))
    payload = json.dumps(ordered, ensure_ascii=False, separators=(",", ":"))
    for p in (OUT_MAIN, OUT_DOCS):
        with open(p, "w", encoding="utf-8") as f:
            f.write(payload)

    print(f"Saved {len(ordered)} trading days ({updated} newly fetched/refreshed) -> {OUT_MAIN}")
    # Print latest 5 days as sanity check
    for ymd in list(ordered.keys())[-5:]:
        r = ordered[ymd]
        print(f"  {ymd}: maxB={r['maxB']}B {r['topName']} | zt={r['ztTotal']} dt={r['dtTotal']} blow={r['blowRate']}% emo={r['emoScore']} ({r['src']})")


if __name__ == "__main__":
    main()
