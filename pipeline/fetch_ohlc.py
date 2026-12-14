"""個股日 K 資料管線：每天全市場的開高低收量，供個股完整頁的 K 線使用。

資料來源（指定日期、一次取得整個市場，第一次回補約半年只需約 240 次請求）：
- 上市：證交所 每日收盤行情 MI_INDEX type=ALLBUT0999
- 上櫃：櫃買中心 上櫃股票行情 afterTrading/otc type=EW

每個交易日存成 pipeline/ohlc/YYYYMMDD.json：{代號: [開, 高, 低, 收, 成交張數]}，最多保留 KEEP_DAYS 天。
網站用的每檔股票歷史檔（web/data/stocks/代號.json）不放進版本庫，
由 build_stocks.py 在發佈網站時從這些每日檔產生，避免每天改動上千個檔案。
價格為原始成交價，未做除權息還原。
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TWSE_RWD, get_json, num  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "pipeline" / "ohlc"
TPEX_WWW = "https://www.tpex.org.tw/www/zh-tw"
BACKFILL_DAYS = 120   # 第一次回補的交易日數（約半年，足夠畫 60 日均線）
KEEP_DAYS = 260       # 最多保留約一年


def bar(o, h, l, c, shares):
    o, h, l, c = num(o), num(h), num(l), num(c)
    if not c:  # 當天沒有成交
        return None
    return [o or c, h or c, l or c, c, round(num(shares) / 1000)]


def fetch_day(ymd: str, universe: set[str]) -> dict | None:
    out: dict[str, list] = {}
    j = get_json(f"{TWSE_RWD}/afterTrading/MI_INDEX?date={ymd}&type=ALLBUT0999&response=json", polite=True)
    table = next((t for t in j.get("tables") or [] if t.get("fields", [""])[0] == "證券代號" and len(t.get("data") or []) > 500), None)
    n_twse = 0
    if table:
        for r in table["data"]:
            code = r[0].strip()
            if code in universe and (b := bar(r[5], r[6], r[7], r[8], r[2])):
                out[code] = b
                n_twse += 1
    d = get_json(f"{TPEX_WWW}/afterTrading/otc?date={ymd[:4]}/{ymd[4:6]}/{ymd[6:]}&type=EW&response=json", polite=True)
    t = (d.get("tables") or [{}])[0]
    n_tpex = 0
    if str(d.get("date", "")) == ymd:
        for r in t.get("data") or []:
            code = r[0].strip()
            # 代號 名稱 收盤 漲跌 開盤 最高 最低 成交股數 …
            if code in universe and (b := bar(r[4], r[5], r[6], r[2], r[7])):
                out[code] = b
                n_tpex += 1
    if n_twse < 800 or n_tpex < 600:
        print(f"   {ymd} 行情不齊（上市 {n_twse}、上櫃 {n_tpex}），先不存")
        return None
    return out


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    market = json.loads((OUT / "market.json").read_text(encoding="utf-8"))
    universe = {s[0] for s in market["stocks"]}
    kline = json.loads((OUT / "taiex.json").read_text(encoding="utf-8"))
    days = [k["t"].replace("-", "") for k in kline if k["t"] <= market["date"]][-BACKFILL_DAYS:]
    have = {p.stem for p in DIR.glob("[0-9]" * 8 + ".json")}
    # REFETCH=1：已存在的日子也重抓（例如股票範圍擴大到 ETF 時）
    missing = days if os.environ.get("REFETCH") == "1" else [d for d in days if d not in have]
    if not missing:
        print(f"個股日 K 已是最新（{len(have)} 天）。")
        return 0
    print(f"個股日 K：需要補 {len(missing)} 天（{missing[0]} ～ {missing[-1]}）")
    added = 0
    for ymd in missing:
        day = fetch_day(ymd, universe)
        if day is None:
            continue
        (DIR / f"{ymd}.json").write_text(json.dumps(day, separators=(",", ":")), encoding="utf-8")
        added += 1
    for p in sorted(DIR.glob("[0-9]" * 8 + ".json"))[:-KEEP_DAYS]:
        p.unlink()
    total = len(list(DIR.glob("[0-9]" * 8 + ".json")))
    print(f"完成：新增 {added} 天，共保留 {total} 個交易日")
    return 0


if __name__ == "__main__":
    sys.exit(main())
