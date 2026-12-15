"""上市櫃公司每月營收（公開資訊觀測站 每月營業收入彙總表），每天檢查一次。

每個月的原始資料存在 pipeline/revenue/YYYYMM.json（{代號: 當月營收（千元）}），最多保留 26 個月。
最近兩個月每次都重抓（每月 10 日前會陸續公布）；第一次執行會回補 15 個月（約 60 次請求，每次間隔 3 秒）。

輸出 web/data/revenue.json：
  month：最新月份；months：最近 13 個月
  stocks：{代號: [當月營收(千元), 年增率%, 月增率%, 累計年增率%, 近3月平均÷近12月平均−1（%）, 創12個月新高(1/0), [近13個月營收…]]}
資料來源：公開資訊觀測站 每月營業收入彙總表（國內上市、國外上市、國內上櫃、國外上櫃）。
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.request
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE, UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "pipeline" / "revenue"
KEEP = 26
BACKFILL = 15
PAGES = [("sii", 0), ("sii", 1), ("otc", 0), ("otc", 1)]  # 市場、0＝國內 1＝國外（KY）


def get_html(url: str) -> str:
    time.sleep(3)
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=90, context=SSL_CTX) as r:
            return r.read().decode("cp950", "replace")
    except Exception as e:  # noqa: BLE001  某些月份的國外公司頁面可能不存在
        print(f"   讀取失敗：{url}（{e}）")
        return ""


def num(s: str):
    s = re.sub(r"<[^>]+>|&nbsp;|,|\s", "", s)
    try:
        return float(s)
    except ValueError:
        return None


def parse(html: str) -> dict[str, list]:
    """回傳 {代號: [當月營收, 去年當月營收, 當月累計, 去年累計]}（千元）。"""
    out = {}
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S):
        tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)
        if len(tds) < 10:
            continue
        code = re.sub(r"<[^>]+>|\s", "", tds[0])
        if not re.fullmatch(r"\d{4}", code):
            continue
        # 代號 名稱 當月營收 上月營收 去年當月營收 上月比較增減% 當月累計 去年累計 前期比較增減% 備註
        cur, last_y, cum, cum_y = num(tds[2]), num(tds[4]), num(tds[6]), num(tds[7])
        if cur is not None:
            out[code] = [cur, last_y, cum, cum_y]
    return out


def month_list(n: int) -> list[tuple[int, int]]:
    """從上個月往回 n 個月 [(西元年, 月)…]（舊到新）。"""
    t = date.today()
    y, m = t.year, t.month - 1
    out = []
    for _ in range(n):
        if m == 0:
            y, m = y - 1, 12
        out.append((y, m))
        m -= 1
    return out[::-1]


def fetch_month(y: int, m: int) -> dict:
    data = {}
    for market, foreign in PAGES:
        html = get_html(f"https://mopsov.twse.com.tw/nas/t21/{market}/t21sc03_{y - 1911}_{m}_{foreign}.html")
        data.update(parse(html))
    return data


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    months = month_list(BACKFILL)
    for i, (y, m) in enumerate(months):
        f = DIR / f"{y}{m:02d}.json"
        recent = i >= len(months) - 2  # 最近兩個月每次重抓（公布中）
        if f.exists() and not recent:
            continue
        data = fetch_month(y, m)
        if len(data) < 300:
            print(f"   {y}/{m:02d} 還沒有營收資料（{len(data)} 家），略過")
            continue
        old = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
        if old.get("rows") != data:
            f.write_text(json.dumps({"rows": data}, separators=(",", ":")), encoding="utf-8")
            print(f"   {y}/{m:02d} 營收 {len(data)} 家")
    files = sorted(DIR.glob("[0-9]" * 6 + ".json"))
    for p in files[:-KEEP]:
        p.unlink()
    files = files[-KEEP:]
    if not files:
        print("沒有任何營收資料。")
        return 3
    # 最新月份：公司家數超過 1,500 家才算公布齊（10 日前只有一部分公司）
    hist = {p.stem: json.loads(p.read_text(encoding="utf-8"))["rows"] for p in files}
    keys = sorted(hist)
    latest = next((k for k in reversed(keys) if len(hist[k]) >= 1500), keys[-1])
    last13 = [k for k in keys if k <= latest][-13:]
    stocks = {}
    for code, (cur, last_y, cum, cum_y) in hist[latest].items():
        series = [hist[k].get(code, [None])[0] for k in last13]
        vals = [v for v in series if v is not None]
        prev = series[-2] if len(series) > 1 else None
        yoy = round((cur / last_y - 1) * 100, 2) if last_y else None
        mom = round((cur / prev - 1) * 100, 2) if prev else None
        cum_yoy = round((cum / cum_y - 1) * 100, 2) if cum is not None and cum_y else None  # 新上市公司可能沒有去年資料
        r3 = [v for v in series[-3:] if v is not None]
        r12 = [v for v in series[-12:] if v is not None]
        trend = round((sum(r3) / len(r3)) / (sum(r12) / len(r12)) * 100 - 100, 2) if len(r3) == 3 and len(r12) == 12 and sum(r12) else None
        high12 = int(len(r12) == 12 and cur >= max(r12))
        stocks[code] = [cur, yoy, mom, cum_yoy, trend, high12, [None if v is None else round(v) for v in series]]
    body = dict(month=f"{latest[:4]}-{latest[4:]}", months=[f"{k[:4]}-{k[4:]}" for k in last13],
                fields=["rev", "yoy", "mom", "cumyoy", "trend", "high12", "series"], stocks=stocks)
    out_file = OUT / "revenue.json"
    old = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if old.get("stocks") == stocks and old.get("month") == body["month"]:
        print(f"月營收沒有變動（{body['month']}，{len(stocks)} 家）。")
        return 0
    body["generated_at"] = datetime.now(TPE).strftime("%Y-%m-%d %H:%M")
    body["source"] = "公開資訊觀測站 每月營業收入彙總表"
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：月營收 {body['month']}，{len(stocks)} 家（近 {len(last13)} 個月）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
