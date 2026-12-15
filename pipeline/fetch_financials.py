"""上市櫃公司季報重點（公開資訊觀測站 彙總報表：綜合損益表），每天檢查一次，有新的季報才更新。

季報是「累計」數字（例：第三季＝1～9 月），單季要用相鄰兩季相減。
每季的原始累計資料存在 pipeline/fin/YYYYQn.json（{代號: [營收, 毛利, 營業利益, 歸屬母公司淨利, 每股盈餘]}，千元／元），
最近一季每次重抓（申報期間公司陸續公布）；第一次執行回補 9 季（約 18 次請求）。

輸出 web/data/fin.json：quarters＝最近 5 個「單季」（新到舊），stocks：{代號: [[營收, 毛利, 營業利益, 淨利, EPS] × 5]}
資料來源：公開資訊觀測站 彙總報表 綜合損益表（上市、上櫃；一般業、金融、證券、保險等各種格式）。
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE, UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "pipeline" / "fin"
QUARTERS = 9  # 回補幾季累計資料（可算出 8 個單季）
COLS = {  # 各產業格式的欄位名稱，依序找第一個有的
    "rev": ["營業收入", "淨收益", "收益", "收入", "利息淨收益"],
    "gp": ["營業毛利（毛損）淨額", "營業毛利（毛損）"],
    "op": ["營業利益（損失）", "營業利益"],
    "ni": ["淨利（損）歸屬於母公司業主", "淨利（淨損）歸屬於母公司業主", "本期淨利（淨損）", "本期稅後淨利（淨損）"],
    "eps": ["基本每股盈餘（元）", "基本每股盈餘"],
}


def fetch(market: str, y: int, q: int) -> str:
    time.sleep(3)
    data = urllib.parse.urlencode({"encodeURIComponent": "1", "step": "1", "firstin": "1", "off": "1", "isQuery": "Y",
                                   "TYPEK": market, "year": str(y - 1911), "season": f"{q:02d}"}).encode()
    req = urllib.request.Request("https://mopsov.twse.com.tw/mops/web/ajax_t163sb04", data=data, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=120, context=SSL_CTX) as r:
            return r.read().decode("utf-8", "replace")
    except Exception as e:  # noqa: BLE001
        print(f"   讀取失敗：{market} {y}Q{q}（{e}）")
        return ""


def val(s: str):
    s = re.sub(r"<[^>]+>|,|\s|&nbsp;", "", s)
    try:
        return float(s)
    except ValueError:
        return None


def parse(html: str) -> dict[str, list]:
    out = {}
    for tb in re.findall(r"<table class='hasBorder'.*?</table>", html, flags=re.S):
        ths = [re.sub(r"<[^>]+>|\s", "", x) for x in re.findall(r"<th[^>]*>(.*?)</th>", tb, flags=re.S)]
        idx = {k: next((ths.index(c) for c in names if c in ths), None) for k, names in COLS.items()}
        for tr in re.findall(r"<tr class='(?:even|odd)'>(.*?)</tr>", tb, flags=re.S):
            tds = re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)
            code = re.sub(r"<[^>]+>|\s", "", tds[0]) if tds else ""
            if re.fullmatch(r"\d{4}", code):
                out[code] = [val(tds[i]) if i is not None and i < len(tds) else None for i in idx.values()]
    return out


def candidates(n: int) -> list[tuple[int, int]]:
    """從可能已公布的最新一季往回 n 季（新到舊）。"""
    t = date.today()
    y, q = t.year, (t.month - 1) // 3  # 本季的前一季
    if q == 0:
        y, q = y - 1, 4
    out = []
    for _ in range(n + 1):
        out.append((y, q))
        y, q = (y - 1, 4) if q == 1 else (y, q - 1)
    return out


def main():
    DIR.mkdir(parents=True, exist_ok=True)
    have = {}
    newest_done = False
    for y, q in candidates(QUARTERS):
        f = DIR / f"{y}Q{q}.json"
        old = json.loads(f.read_text(encoding="utf-8"))["rows"] if f.exists() else None
        # 最新一季（還在申報期）每次重抓；更早的有存檔就不再抓
        if old is not None and (newest_done or len(old) >= 1700):
            have[(y, q)] = old
            newest_done = True
            continue
        rows = {}
        for market in ("sii", "otc"):
            rows.update(parse(fetch(market, y, q)))
        if len(rows) < 500:
            print(f"   {y}Q{q} 還沒有季報（{len(rows)} 家），略過")
            continue
        newest_done = True
        if rows != old:
            f.write_text(json.dumps({"rows": rows}, separators=(",", ":")), encoding="utf-8")
            print(f"   {y}Q{q} 季報 {len(rows)} 家")
        have[(y, q)] = rows
        if len(have) >= QUARTERS:
            break
    if not have:
        print("沒有任何季報資料。")
        return 3
    keys = sorted(have, reverse=True)  # 新到舊

    def single(code: str, y: int, q: int):
        cur = have.get((y, q), {}).get(code)
        if cur is None:
            return None
        if q == 1:
            return cur
        prev = have.get((y, q - 1), {}).get(code)
        if prev is None:
            return None
        return [None if a is None or b is None else round(a - b, 2) for a, b in zip(cur, prev)]

    quarters = [k for k in keys if k[1] == 1 or (k[0], k[1] - 1) in have][:5]
    stocks = {}
    for code in have[keys[0]]:
        rows = [single(code, y, q) for y, q in quarters]
        if rows[0] is not None:
            stocks[code] = rows
    body = dict(quarters=[f"{y}Q{q}" for y, q in quarters], fields=["rev", "gp", "op", "ni", "eps"], stocks=stocks)
    out_file = OUT / "fin.json"
    old = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if old.get("stocks") == stocks and old.get("quarters") == body["quarters"]:
        print(f"季報沒有變動（最新 {body['quarters'][0]}，{len(stocks)} 家）。")
        return 0
    body["generated_at"] = datetime.now(TPE).strftime("%Y-%m-%d %H:%M")
    body["source"] = "公開資訊觀測站 彙總報表 綜合損益表（單季＝相鄰兩季累計數相減）"
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：季報 {body['quarters'][0]}（共 {len(quarters)} 個單季），{len(stocks)} 家")
    return 0


if __name__ == "__main__":
    sys.exit(main())
