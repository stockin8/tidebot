"""大戶持股資料管線：集保戶股權分散表（每週一次）。

資料來源：臺灣集中保管結算所 開放資料「集保戶股權分散表」
https://opendata.tdcc.com.tw/getOD.ashx?id=1-5
官方檔案只有最新一週，所以這裡每週把它存下來、自己累積歷史：
- pipeline/holders/YYYYMMDD.json：該週完整分級（只保留最近 2 週，用來算週變化）
- pipeline/holders/history.json：每週的重點指標（千張大戶比例等），最多保留 52 週

持股分級（集保官網公布的級距，單位：股）：
 1: 1-999            2: 1,000-5,000       3: 5,001-10,000      4: 10,001-15,000
 5: 15,001-20,000    6: 20,001-30,000     7: 30,001-40,000     8: 40,001-50,000
 9: 50,001-100,000  10: 100,001-200,000  11: 200,001-400,000  12: 400,001-600,000
13: 600,001-800,000 14: 800,001-1,000,000 15: 1,000,001 以上   16: 差異數調整  17: 合計

本站的分類：千張大戶＝第 15 級；400 張以上大戶＝第 12～15 級；散戶＝50 張以下（第 1～8 級）。

輸出 web/data/holders.json，供網站「大戶持股」頁與個股面板使用。
"""
from __future__ import annotations

import csv
import io
import json
import os
import sys
import urllib.request
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "pipeline" / "holders"
HISTORY = DIR / "history.json"
URL = "https://opendata.tdcc.com.tw/getOD.ashx?id=1-5"
FORCE = os.environ.get("FORCE") == "1"
KEEP_WEEKS = 52
LEVEL_LABELS = ["1-999 股", "1-5 張", "5-10 張", "10-15 張", "15-20 張", "20-30 張", "30-40 張", "40-50 張",
                "50-100 張", "100-200 張", "200-400 張", "400-600 張", "600-800 張", "800-1,000 張", "1,000 張以上"]


def download() -> tuple[str, dict]:
    """下載最新一週，回傳 (資料日 YYYYMMDD, {代號: 17 級 [人數, 股數, 比例]})。"""
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (market-dashboard data pipeline)"})
    with urllib.request.urlopen(req, timeout=120, context=SSL_CTX) as r:
        text = r.read().decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    if not rows or rows[0][:3] != ["資料日期", "證券代號", "持股分級"]:
        raise RuntimeError(f"集保檔案格式不符：{rows[0] if rows else '空檔案'}")
    snap: dict[str, dict] = {}
    day = ""
    for d, code, lv, ppl, shares, pct in rows[1:]:
        day = d
        snap.setdefault(code.strip(), {})[int(lv)] = [int(ppl or 0), int(shares or 0), float(pct or 0)]
    stocks = {code: [v.get(i, [0, 0, 0.0]) for i in range(1, 18)] for code, v in snap.items()}
    return day, stocks


def metrics(levels: list) -> dict:
    """由 17 級分布算出重點指標。比例單位：%。"""
    pct = [lv[2] for lv in levels[:15]]
    ppl = [lv[0] for lv in levels[:15]]
    return dict(
        big=round(pct[14], 2), big_ppl=ppl[14],
        b400=round(sum(pct[11:15]), 2),
        retail=round(sum(pct[:8]), 2), retail_ppl=sum(ppl[:8]),
        holders=levels[16][0],
    )


def week_streak(vals: list) -> int:
    """從最新一週往回數，比例連續增加（正）或減少（負）幾週；遇到持平或缺資料就停。"""
    n = sign = 0
    for i in range(len(vals) - 1, 0, -1):
        a, b = vals[i], vals[i - 1]
        if a is None or b is None or round(a - b, 2) == 0:
            break
        sg = 1 if a > b else -1
        if sign and sg != sign:
            break
        sign = sg
        n += 1
    return n * sign


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    out_file = OUT / "holders.json"
    # 一週才更新一次：上次的資料還不到 6 天就不用下載
    if out_file.exists() and not FORCE:
        old = json.loads(out_file.read_text(encoding="utf-8"))
        age = (datetime.now(TPE).date() - date.fromisoformat(old["date"])).days
        if age < 6:
            print(f"大戶持股資料為 {old['date']}（{age} 天前），還不到下一週，不需要更新。")
            return 0

    day, stocks = download()
    print(f"集保股權分散表：資料日 {day}，{len(stocks)} 檔")
    if out_file.exists() and not FORCE:
        if json.loads(out_file.read_text(encoding="utf-8"))["date"] == f"{day[:4]}-{day[4:6]}-{day[6:]}":
            print("集保還沒公布新的一週，不需要更新。")
            return 0
    # 只存網站用得到的普通股（集保檔另含權證、ETF 等），每週檔案約小一半
    market = json.loads((OUT / "market.json").read_text(encoding="utf-8"))
    universe = {s[0] for s in market["stocks"]}
    snap_file = DIR / f"{day}.json"
    if not snap_file.exists():
        keep = {k: v for k, v in stocks.items() if k in universe}
        snap_file.write_text(json.dumps({"date": day, "stocks": keep}, separators=(",", ":")), encoding="utf-8")

    # 歷史：每週重點指標
    hist = json.loads(HISTORY.read_text(encoding="utf-8")) if HISTORY.exists() else {"dates": [], "stocks": {}}
    # 把資料夾裡已存的週（例如手動先存下來的）也補進歷史
    for p in sorted(DIR.glob("[0-9]" * 8 + ".json")):
        d = p.stem
        if d in hist["dates"]:
            continue
        snap = json.loads(p.read_text(encoding="utf-8"))["stocks"]
        hist["dates"].append(d)
        hist["dates"].sort()
        idx = hist["dates"].index(d)
        for code, levels in snap.items():
            m = metrics(levels)
            series = hist["stocks"].setdefault(code, [None] * (len(hist["dates"]) - 1))
            series.insert(idx, [m["big"], m["b400"], m["retail"], m["holders"]])
        for code, series in hist["stocks"].items():  # 這週沒出現的股票補空值
            if len(series) < len(hist["dates"]):
                series.insert(idx, None)
    if len(hist["dates"]) > KEEP_WEEKS:
        cut = len(hist["dates"]) - KEEP_WEEKS
        hist["dates"] = hist["dates"][cut:]
        hist["stocks"] = {k: v[cut:] for k, v in hist["stocks"].items()}
    HISTORY.write_text(json.dumps(hist, separators=(",", ":")), encoding="utf-8")

    # 完整分級只留最近 2 週
    for p in sorted(DIR.glob("[0-9]" * 8 + ".json"))[:-2]:
        p.unlink()

    weeks = sorted(DIR.glob("[0-9]" * 8 + ".json"))
    latest = json.loads(weeks[-1].read_text(encoding="utf-8"))
    prev = json.loads(weeks[-2].read_text(encoding="utf-8")) if len(weeks) > 1 else None

    fields = ["code", "name", "mkt", "ind", "close", "pct",
              "big", "dbig", "bigppl", "dbigppl", "b400", "db400", "retail", "dretail",
              "holders", "dholders", "rppl", "drppl",
              "series",  # 千張大戶比例的每週歷史（%）
              "bigs", "rets",  # 千張大戶比例、散戶比例連續增加（正）／減少（負）的週數
              "dist", "ppl"]  # 第 1～15 級的持股比例（%）與人數
    hi = {d: i for i, d in enumerate(hist["dates"])}
    rows = []
    for s in market["stocks"]:
        st = dict(zip(market["stocks_fields"], s))
        lv = latest["stocks"].get(st["code"])
        if not lv:
            continue
        m = metrics(lv)
        pm = metrics(prev["stocks"][st["code"]]) if prev and st["code"] in prev["stocks"] else None
        d = (lambda k, nd=2: round(m[k] - pm[k], nd) if pm else None)
        hs = hist["stocks"].get(st["code"], [])
        series = [x[0] if x else None for x in hs]
        rows.append([
            st["code"], st["name"], st["mkt"], st["ind"], st["close"], st["pct"],
            m["big"], d("big"), m["big_ppl"], d("big_ppl", 0), m["b400"], d("b400"), m["retail"], d("retail"),
            m["holders"], d("holders", 0), m["retail_ppl"], d("retail_ppl", 0),
            series,
            week_streak([x[0] if x else None for x in hs]), week_streak([x[2] if x else None for x in hs]),
            [round(x[2], 2) for x in lv[:15]], [x[0] for x in lv[:15]],
        ])

    iso = lambda d: f"{d[:4]}-{d[4:6]}-{d[6:]}"
    result = dict(
        date=iso(latest["date"]),
        prev_date=iso(prev["date"]) if prev else None,
        weeks=[iso(d) for d in hist["dates"]],
        generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
        levels=LEVEL_LABELS,
        stocks_fields=fields,
        stocks=rows,
        notes="千張大戶＝持股 1,000 張以上；400 張以上大戶＝第 12～15 級；散戶＝50 張以下。資料為每週最後一個交易日收盤後的集保庫存。",
    )
    out_file.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：大戶持股 {result['date']}（上一週 {result['prev_date'] or '尚無'}），"
          f"{len(rows)} 檔、累積 {len(hist['dates'])} 週，{out_file.stat().st_size / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
