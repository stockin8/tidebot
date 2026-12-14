"""近 3 年的每股現金股利（上市＋上櫃，含 ETF），給「我的持股」算已領股利用。

輸出 web/data/dividends.json：
- stocks：{代號: [[除息日, 每股現金股利], …]}，只收現金股利 > 0
- bonus：{代號: [[除權日, 每千股無償配股], …]}，只收配股 > 0（給「我的持股」提醒補登配股）

- 上市：證交所 TWT49U（除權除息計算結果表，一次區間查詢）。「息」的權值＋息值就是現金股利；
  「權」「權息」要另外查 TWT49UDetail 拆出現金與配股（現金增資不算配股），
  結果存在 pipeline/divcache.json（{代號,日期: [現金, 每千股配股]}），查過就不再查。
- 上櫃：櫃買 除權除息計算結果表（exDailyQ），本身就有「現金股利」「每仟股無償配股」欄。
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


def twse_detail(code: str, ymd: str, cache: dict) -> list[float]:
    """除權（息）明細 [每股現金股利, 每千股無償配股]，查過的存在 cache。舊版快取只存現金，會重查一次。"""
    key = f"{code},{ymd}"
    if not isinstance(cache.get(key), list):
        twse_detail.fetched += 1
        j = get_json(f"{TWSE_RWD}/exRight/TWT49UDetail?STK_NO={code}&T1={ymd}&response=json", polite=True)
        row = (j.get("data") or [[None, None, "0", "", "0"]])[0]
        first = lambda x: num(m.group(0)) if (m := re.search(r"[\d.,]+", str(x))) else 0.0  # noqa: E731
        cache[key] = [round(first(row[2]), 6), round(first(row[4]), 6)]
        if twse_detail.fetched % 20 == 0:  # 中途存檔，斷了下次接著查
            CACHE.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
    return cache[key]


twse_detail.fetched = 0


def main():
    a, b = date.today() - timedelta(days=365 * YEARS), date.today()
    cache = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else {}
    rows: list[tuple[str, str, float]] = []
    bonus: list[tuple[str, str, float]] = []

    j = get_json(f"{TWSE_RWD}/exRight/TWT49U?startDate={a:%Y%m%d}&endDate={b:%Y%m%d}&response=json", polite=True)
    data = j.get("data") or []
    if not data:
        print("證交所除權息資料讀取失敗，這次不更新。")
        return 3
    for r in data:
        # 資料日期 代號 名稱 除權息前收盤價 除權息參考價 權值+息值 權/息 … 詳細資料(代號,日期)
        iso, code, kind = roc_text_to_iso(r[0]), r[1].strip(), r[6].strip()
        stock = 0.0
        if kind == "息":
            cash = num(r[5])
        else:  # 權、權息：查明細拆出現金與配股
            cash, stock = twse_detail(code, iso.replace("-", ""), cache)
        if cash > 0:
            rows.append((code, iso, round(cash, 6)))
        if stock > 0:
            bonus.append((code, iso, round(stock, 4)))

    d = get_json(f"{TPEX_WWW}/bulletin/exDailyQ?startDate={a:%Y/%m/%d}&endDate={b:%Y/%m/%d}&response=json", polite=True)
    for r in (d.get("tables") or [{}])[0].get("data") or []:
        # 除權息日期 代號 名稱 … 權值 息值 權值+息值 權/息 … 現金股利(第 14 欄)
        cash = num(r[13]) or num(r[6])
        if cash > 0:
            rows.append((r[1].strip(), roc_to_iso(r[0].strip()), round(cash, 6)))
        if num(r[14]) > 0:
            bonus.append((r[1].strip(), roc_to_iso(r[0].strip()), round(num(r[14]), 4)))

    if twse_detail.fetched:
        CACHE.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
    stocks: dict[str, list] = {}
    for code, iso, cash in sorted(rows):
        stocks.setdefault(code, []).append([iso, cash])
    bonus_map: dict[str, list] = {}
    for code, iso, st in sorted(bonus):
        bonus_map.setdefault(code, []).append([iso, st])
    out_file = OUT / "dividends.json"
    old = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if old.get("stocks") == stocks and old.get("bonus") == bonus_map:
        print(f"現金股利歷史沒有變動（{len(stocks)} 檔）。")
        return 0
    body = dict(since=a.isoformat(), generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所 除權除息計算結果表、證券櫃檯買賣中心 除權除息計算結果表", stocks=stocks, bonus=bonus_map)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"   配股紀錄 {len(bonus_map)} 檔、{len(bonus)} 筆")
    print(f"完成：現金股利歷史 {len(stocks)} 檔、{len(rows)} 筆（{a} 起；新查 {twse_detail.fetched} 筆除權息明細）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
