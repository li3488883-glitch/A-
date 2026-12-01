#!/usr/bin/env python3
"""Generate one LongMai recap from an archived daily market snapshot."""

import argparse
import json
import math
import os
import re
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = ROOT / "data" / "daily_history.json"
REPORTS = ROOT / "data" / "ai-recaps"
BEIJING = timezone(timedelta(hours=8))
MODEL = "gemini-3.1-flash-lite"
ENDPOINT = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
METRIC_LABELS = {
    "ztTotal": "涨停家数",
    "dtTotal": "跌停家数",
    "zbTotal": "炸板家数",
    "blowRate": "炸板率（百分比）",
    "maxB": "最高连板数",
    "emoScore": "龙脉情绪温度（模型指标，0–100）",
}
SOURCES = {"em": "东方财富", "xgb": "选股宝"}
TEXT_LISTS = ("observations", "risks", "watch_next")
SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string", "description": "用一到两句总结当日盘面，最多 160 字。"},
        "observations": {
            "type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 4,
            "description": "收盘观察，每项最多 120 字，注明支持判断的归档指标。",
        },
        "risks": {
            "type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 4,
            "description": "局限和风险，每项最多 120 字。",
        },
        "watch_next": {
            "type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 4,
            "description": "下一交易日可核对的现象，每项最多 120 字。",
        },
    },
    "required": ["summary", *TEXT_LISTS],
    "additionalProperties": False,
}
INSTRUCTIONS = (
    "用简洁直接的中文撰写 A 股收盘复盘。只能使用输入中的数值归档，以目标日为主；"
    "历史比较注明是前一条归档，不能默认为连续交易日。口径来自不同数据源时不要直接比较数量。"
    "区分可核对的观察与下一交易日待验证的情景。解释情绪温度是龙脉指标，非概率。"
    "没有全市场涨跌家数、成交量、板块、事件或指数涨跌数据时，不要补造相应数字或原因。"
    "不作个股推荐、交易指令、仓位建议、概率预测或收益承诺。按 JSON 结构反馈。"
)


class RecapError(Exception):
    """A concise error message suitable for the public workflow log."""


def date_key(value):
    value = value.strip()
    if not re.fullmatch(r"[0-9]{8}|[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("Expected YYYYMMDD or YYYY-MM-DD.")
    compact = value.replace("-", "")
    datetime.strptime(compact, "%Y%m%d")
    return compact


def market_inputs(history, target):
    if not isinstance(history, dict):
        raise RecapError("The market archive is not a date map.")
    if target not in history:
        return None

    observations = []
    for day in sorted(day for day in history if day <= target)[-5:]:
        record = history[day]
        if not isinstance(record, dict):
            raise RecapError("The market archive has an invalid record.")
        metrics = {
            label: record.get(key)
            for key, label in METRIC_LABELS.items()
            if type(record.get(key)) in (int, float) and math.isfinite(record[key])
        }
        if day == target and len(metrics) != len(METRIC_LABELS):
            raise RecapError("Target archive is missing market metrics.")
        observations.append({
            "日期": f"{day[:4]}-{day[4:6]}-{day[6:]}",
            "归档来源": SOURCES.get(record.get("src"), "未标注"),
            **metrics,
        })
    return {"目标日期": observations[-1]["日期"], "收盘归档": observations}


def validate_content(content):
    if not isinstance(content, dict):
        raise RecapError("Gemini response is not a review object.")
    summary = content.get("summary")
    if not isinstance(summary, str) or not 0 < len(summary.strip()) <= 200:
        raise RecapError("Gemini returned an invalid summary.")
    result = {"summary": summary.strip()}
    for field in TEXT_LISTS:
        items = content.get(field)
        if not isinstance(items, list) or not 1 <= len(items) <= 4 or any(
            not isinstance(item, str) or not 0 < len(item.strip()) <= 160 for item in items
        ):
            raise RecapError("Gemini returned an invalid review section.")
        result[field] = [item.strip() for item in items]
    return result


def existing_report(path, target):
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
        validate_content(report)
        return (
            report.get("date") == target
            and report.get("model") == MODEL
            and datetime.fromisoformat(report.get("generated_at")).tzinfo is not None
        )
    except (OSError, ValueError, TypeError, RecapError):
        return False


def request_review(api_key, market_data):
    payload = {
        "systemInstruction": {"parts": [{"text": INSTRUCTIONS}]},
        "contents": [{"role": "user", "parts": [{"text": json.dumps(market_data, ensure_ascii=False)}]}],
        "generationConfig": {
            "responseMimeType": "application/json",
            "responseJsonSchema": SCHEMA,
            "maxOutputTokens": 2600,
        },
    }
    request = Request(
        ENDPOINT,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        method="POST",
    )
    for attempt in range(2):
        try:
            with urlopen(request, timeout=75) as response:
                data = json.load(response)
            break
        except HTTPError as error:
            if attempt or error.code not in (500, 502, 503, 504):
                raise RecapError(f"Gemini request failed with HTTP {error.code}.") from None
        except (URLError, OSError):
            if attempt:
                raise RecapError("Gemini could not respond within the retry window.") from None
        except ValueError:
            raise RecapError("Gemini returned an invalid API response.") from None
        sleep(2)

    try:
        candidate = data["candidates"][0]
        if candidate["finishReason"] != "STOP":
            raise RecapError("Gemini did not complete the review.")
        parts = candidate["content"]["parts"]
        content = json.loads("".join(part.get("text", "") for part in parts if not part.get("thought")))
    except (AttributeError, IndexError, KeyError, TypeError, ValueError):
        raise RecapError("Gemini did not return a complete JSON review.") from None
    return validate_content(content)


def write_report(path, report):
    path.parent.mkdir(parents=True, exist_ok=True)
    staging = path.with_suffix(".tmp")
    staging.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    staging.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--date", default="", help="Archive date in YYYYMMDD or YYYY-MM-DD (defaults to today in Beijing).")
    args = parser.parse_args()
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("Skipping AI recap because GEMINI_API_KEY is not configured.")
        return 0

    now = datetime.now(BEIJING)
    today = now.strftime("%Y%m%d")
    try:
        target = date_key(args.date) if args.date else today
        if target > today or (target == today and now.time() < time(15)):
            raise RecapError("Target trading date has not closed in Beijing.")
        history = json.loads(ARCHIVE.read_text(encoding="utf-8"))
        inputs = market_inputs(history, target)
        if inputs is None:
            print(f"Skipping AI recap because the archive has no entry for {target}.")
            return 0
        path = REPORTS / f"{target}.json"
        if existing_report(path, target):
            print(f"AI recap for {target} already exists.")
            return 0
        content = request_review(api_key, inputs)
        report = {
            "date": target,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "model": MODEL,
            **content,
        }
        write_report(path, report)
        print(f"Saved AI recap for {target}.")
        return 0
    except RecapError as error:
        print(f"::warning title=AI recap::{error}")
        return 1
    except ValueError:
        print("::warning title=AI recap::Invalid archive date or JSON.")
        return 1
    except OSError:
        print("::warning title=AI recap::Could not read the archive or write the report.")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
