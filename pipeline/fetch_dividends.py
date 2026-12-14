"""近 3 年的每股現金股利（上市＋上櫃，含 ETF），給「我的持股」算已領股利用。

輸出 web/data/dividends.json：{"since": 起日, "stocks": {代號: [[除息日, 每股現金股利], …]}}，只收現金股利 > 0。

- 上市：證交所 TWT49U（除權除息計算結果表，一次區間查詢）。「息」的權值＋息值就是現金股利；
  「權息」要另外查 TWT49UDetail 拆出現金部分，結果存在 pipeline/divcache.json，查過就不再查。
- 上櫃：櫃買 除權除息計算結果表（exDailyQ），本身就有「現金股利」欄。
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TWSE_RWD, get_json, num, roc_to_iso  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "pipeline" / "divcache.json"
TPEX_WWW = "https://www.tpex.org.tw/www/zh-tw"
YEARS = 3


def roc_text_to_iso(s: str) -> str:
    y, rest = s.split("年")
    m, rest = rest.split("月")
    return f"{int(y) + 1911}-{int(m):02d}-{int(rest.rstrip('日')):02d}"


def twse_cash_detail(code: str, ymd: str, cache: dict) -> float:
    """權息的現金部分（元／股），查過的存在 cache。"""
    key = f"{code},{ymd}"
    if key not in cache:
        j = get_json(f"{TWSE_RWD}/exRight/TWT49UDetail?STK_NO={code}&T1={ymd}&response=json", polite=True)
        row = (j.get("data") or [[None, None, "0"]])[0]
        m = re.search(r"[\d.,]+", str(row[2]))
        cache[key] = round(num(m.group(0)), 6) if m else 0.0
    return cache[key]


def main():
    a, b = date.today() - timedelta(days=365 * YEARS), date.today()
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    before = len(cache)
    rows: list[tuple[str, str, float]] = []

    j = get_json(f"{TWSE_RWD}/exRight/TWT49U?startDate={a:%Y%m%d}&endDate={b:%Y%m%d}&response=json", polite=True)
    data = j.get("data") or []
    if not data:
        print("證交所除權息資料讀取失敗，這次不更新。")
        return 3
    for r in data:
        # 資料日期 代號 名稱 除權息前收盤價 除權息參考價 權值+息值 權/息 … 詳細資料(代號,日期)
        iso, code, kind = roc_text_to_iso(r[0]), r[1].strip(), r[6].strip()
        if kind == "息":
            cash = num(r[5])
        elif kind == "權息":
            cash = twse_cash_detail(code, iso.replace("-", ""), cache)
        else:
            continue  # 只有除權（配股或現金增資），沒有現金股利
        if cash > 0:
            rows.append((code, iso, round(cash, 6)))
        if len(cache) != before and (len(cache) - before) % 20 == 0:
            CACHE.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")  # 中途存檔，斷了下次接著查

    d = get_json(f"{TPEX_WWW}/bulletin/exDailyQ?startDate={a:%Y/%m/%d}&endDate={b:%Y/%m/%d}&response=json", polite=True)
    for r in (d.get("tables") or [{}])[0].get("data") or []:
        # 除權息日期 代號 名稱 … 權值 息值 權值+息值 權/息 … 現金股利(第 14 欄)
        cash = num(r[13]) or num(r[6])
        if cash > 0:
            rows.append((r[1].strip(), roc_to_iso(r[0].strip()), round(cash, 6)))

    if len(cache) != before:
        CACHE.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
    stocks: dict[str, list] = {}
    for code, iso, cash in sorted(rows):
        stocks.setdefault(code, []).append([iso, cash])
    out_file = OUT / "dividends.json"
    if out_file.exists() and json.loads(out_file.read_text(encoding="utf-8")).get("stocks") == stocks:
        print(f"現金股利歷史沒有變動（{len(stocks)} 檔）。")
        return 0
    body = dict(since=a.isoformat(), generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所 除權除息計算結果表、證券櫃檯買賣中心 除權除息計算結果表", stocks=stocks)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：現金股利歷史 {len(stocks)} 檔、{len(rows)} 筆（{a} 起；新查 {len(cache) - before} 筆權息明細）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
