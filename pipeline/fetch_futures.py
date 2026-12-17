"""台指期夜盤與期貨籌碼（期交所公開下載資料），每天盤後與隔天早上各更新一次。

輸出 web/data/futures.json：最近約 40 個交易日，每天一列
- day：台指期近月日盤 [開, 高, 低, 收, 漲跌, 漲跌%, 成交量, 未平倉, 結算價]
- night：歸屬這個交易日的盤後時段（前一個交易日 15:00 ～ 當天 05:00）[開, 高, 低, 收, 漲跌, 漲跌%, 成交量]
- tx：臺股期貨三大法人未平倉淨口數 [外資, 投信, 自營商]
- mx：小型臺指 [三大法人未平倉淨口數合計, 全市場未平倉口數]（算散戶多空比）
- pcr：臺指選擇權 [成交量比, 未平倉比]（%）
- ref：前一個交易日「同一個合約」的日盤收盤 [夜盤用的合約, 日盤用的合約]。結算日當晚起夜盤換成下個月合約，
  算夜盤潮差要跟同一個合約比，才不會把新舊合約的價差當成漲跌
期交所的盤後交易歸屬「次一營業日」，所以早上 05:00 收盤的夜盤，日期就是今天。

資料來源：臺灣期貨交易所 期貨每日交易行情下載、三大法人區分各期貨契約、臺指選擇權 Put/Call 比。
"""
from __future__ import annotations

import csv
import io
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE, UA  # noqa: E402

BASE = "https://www.taifex.com.tw/cht/3/"
DAYS = 40


def post_csv(path: str, data: dict) -> list[list[str]]:
    """期交所下載頁回傳 Big5 CSV。每次請求間隔 2 秒，避免造成對方負擔。"""
    time.sleep(2)
    req = urllib.request.Request(BASE + path, data=urllib.parse.urlencode(data).encode(), headers=UA)
    with urllib.request.urlopen(req, timeout=90, context=SSL_CTX) as r:
        text = r.read().decode("big5", "replace")
    rows = list(csv.reader(io.StringIO(text)))
    return [[c.strip() for c in row] for row in rows[1:] if row and row[0][:4].isdigit()]


def post_range(path: str, data: dict, start: date, end: date) -> list[list[str]]:
    """期交所一次最多查一個月，超過就分段查。"""
    rows, a = [], start
    while a <= end:
        b = min(a + timedelta(days=29), end)
        rows += post_csv(path, {**data, "queryStartDate": f"{a:%Y/%m/%d}", "queryEndDate": f"{b:%Y/%m/%d}"})
        a = b + timedelta(days=1)
    return rows


def n(x: str):
    try:
        return float(x.replace(",", "").replace("%", ""))
    except ValueError:
        return None


def iso(d: str) -> str:
    return d.replace("/", "-")


def main():
    # 用台北時間的「今天」：GitHub 排程機器是 UTC，早上 8 點前 date.today() 還是昨天，會漏掉今天凌晨收盤的夜盤
    end = datetime.now(TPE).date()
    start = end - timedelta(days=int(DAYS * 1.6))
    days: dict[str, dict] = {}

    # 台指期：每天每個時段取「近月」（月份最小的月契約，不含週契約與價差）
    quotes = post_range("futDataDown", {"down_type": "1", "commodity_id": "TX"}, start, end)
    best: dict[tuple, tuple] = {}
    closes: dict[tuple, float] = {}  # (日期, 月份) → 該合約日盤收盤，換月時拿同一個合約比較用
    for r in quotes:
        d, month, session = iso(r[0]), r[2].strip(), r[17]
        if not (month.isdigit() and len(month) == 6) or r[3] in ("-", ""):
            continue
        if session == "一般" and n(r[6]) is not None:
            closes[(d, month)] = n(r[6])
        k = (d, session)
        if k not in best or month < best[k][0]:
            best[k] = (month, r)
    for (d, session), (month, r) in best.items():
        row = [n(r[3]), n(r[4]), n(r[5]), n(r[6]), n(r[7]), n(r[8]), n(r[9])]
        g = days.setdefault(d, {})
        if session == "一般":
            g["day"] = row + [n(r[11]), n(r[10])]
            g["month"] = month
        else:
            g["night"] = row
            g["month_n"] = month

    # 同合約的前一個交易日日盤收盤：[夜盤合約的, 日盤合約的]
    # 結算日當晚起夜盤換成下個月合約，直接拿前一天近月收盤相減會把新舊合約的價差算進漲跌
    prev_day = None
    for d in sorted(days):
        g = days[d]
        if prev_day:
            g["ref"] = [closes.get((prev_day, g["month_n"])) if "month_n" in g else None,
                        closes.get((prev_day, g["month"])) if "month" in g else None]
        if "day" in g:
            prev_day = d

    # 法人、選擇權資料只到最近一個有日盤的交易日（查詢迄日超過已公布的日期，期交所會回傳空的）
    last_day = max(d for d, g in days.items() if "day" in g)
    end2 = date.fromisoformat(last_day)
    # 三大法人：臺股期貨（TXF）與小型臺指（MXF）未平倉淨口數
    who = {"外資及陸資": 0, "投信": 1, "自營商": 2}
    for cid, key in (("TXF", "tx"), ("MXF", "mxi")):
        for r in post_range("futContractsDateDown", {"commodityId": cid}, start, end2):
            d = iso(r[0])
            if r[2] in who:
                days.setdefault(d, {}).setdefault(key, [0, 0, 0])[who[r[2]]] = int(n(r[13]) or 0)

    # 小台全市場未平倉（日盤各契約加總）
    mtx = post_range("futDataDown", {"down_type": "1", "commodity_id": "MTX"}, start, end2)
    tot: dict[str, int] = {}
    for r in mtx:
        if r[17] == "一般" and "/" not in r[2] and n(r[11]) is not None:
            tot[iso(r[0])] = tot.get(iso(r[0]), 0) + int(n(r[11]))
    for d, t in tot.items():
        g = days.setdefault(d, {})
        if "mxi" in g:
            g["mx"] = [sum(g.pop("mxi")), t]
    for g in days.values():
        g.pop("mxi", None)

    for r in post_range("pcRatioDown", {}, start, end2):
        days.setdefault(iso(r[0]), {})["pcr"] = [n(r[3]), n(r[6])]

    rows = []
    for d in sorted(days)[-DAYS:]:
        g = days[d]
        rows.append([d, g.get("day"), g.get("night"), g.get("tx"), g.get("mx"), g.get("pcr"), g.get("ref")])
    if not rows or not any(r[1] for r in rows):
        print("期交所資料讀取不完整，這次不更新。")
        return 3
    out_file = OUT / "futures.json"
    body = dict(fields=["d", "day", "night", "tx", "mx", "pcr", "ref"],
                day_fields=["o", "h", "l", "c", "chg", "pct", "v", "oi", "settle"], night_fields=["o", "h", "l", "c", "chg", "pct", "v"],
                rows=rows)
    old = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if old.get("rows") == rows:
        print(f"期貨資料沒有變動（最新 {rows[-1][0]}）。")
        return 0
    body["generated_at"] = datetime.now(TPE).strftime("%Y-%m-%d %H:%M")
    body["source"] = "臺灣期貨交易所 期貨每日交易行情、三大法人區分各期貨契約、臺指選擇權 Put/Call 比"
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    last = rows[-1]
    print(f"完成：期貨 {len(rows)} 天（{rows[0][0]} ～ {last[0]}），最新夜盤 {last[2][3] if last[2] else '—'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
