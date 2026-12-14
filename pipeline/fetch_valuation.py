"""個股本益比、殖利率、股價淨值比（上市：證交所 BWIBBU_ALL；上櫃：櫃買 本益比／殖利率／淨值比分析）。

輸出 web/data/valuation.json：{"date": 資料日, "fields": ["pe", "dy", "pb"], "stocks": {代號: [本益比, 殖利率%, 淨值比]}}
本益比在虧損或無資料時為 null。內容沒變就不改寫。
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TPEX_OPENAPI, TWSE_OPENAPI, get_json, roc_to_iso  # noqa: E402


def val(x):
    """把 '23.20'、'-'、'' 轉成數字或 None；0 視為沒有資料（交易所在虧損時常填 0 或空白）。"""
    try:
        v = float(str(x).replace(",", "").strip())
    except ValueError:
        return None
    return round(v, 2) if v > 0 else None


def main():
    stocks, dates = {}, set()
    for r in get_json(f"{TWSE_OPENAPI}/exchangeReport/BWIBBU_ALL"):
        code = str(r.get("Code", "")).strip()
        if code:
            stocks[code] = [val(r.get("PEratio")), val(r.get("DividendYield")), val(r.get("PBratio"))]
            dates.add(str(r.get("Date", "")).strip())
    for r in get_json(f"{TPEX_OPENAPI}/tpex_mainboard_peratio_analysis"):
        code = str(r.get("SecuritiesCompanyCode", "")).strip()
        if code:
            stocks[code] = [val(r.get("PriceEarningRatio")), val(r.get("YieldRatio")), val(r.get("PriceBookRatio"))]
            dates.add(str(r.get("Date", "")).strip())
    if len(stocks) < 1500:
        print(f"本益比資料不足（{len(stocks)} 檔），這次不更新。")
        return 3
    out_file = OUT / "valuation.json"
    if out_file.exists() and json.loads(out_file.read_text(encoding="utf-8")).get("stocks") == stocks:
        print(f"本益比資料沒有變動（{len(stocks)} 檔）。")
        return 0
    body = dict(date=roc_to_iso(max(d for d in dates if d)), generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所 個股日本益比、殖利率及股價淨值比；證券櫃檯買賣中心 上櫃股票個股本益比、殖利率、股價淨值比",
                fields=["pe", "dy", "pb"], stocks=stocks)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：本益比／殖利率／淨值比 {len(stocks)} 檔（{body['date']}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
