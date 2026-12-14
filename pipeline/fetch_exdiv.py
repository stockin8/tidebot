"""除權除息預告：上市（證交所 TWT48U）＋上櫃（櫃買中心 除權除息預告表），每天更新。

輸出 web/data/exdiv.json：資料日前 7 天起到之後公布的所有除權息，
供「近期除權息」模組、個股頁／追蹤卡提醒、選股條件使用。內容沒變動時不改寫檔案。
"""
from __future__ import annotations

import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TPEX_OPENAPI, TWSE_RWD, get_json, num, roc_to_iso  # noqa: E402


def roc_text_to_iso(s: str) -> str:
    """'115年12月14日' → '2026-12-14'。"""
    y, rest = s.split("年")
    m, rest = rest.split("月")
    d = rest.rstrip("日")
    return f"{int(y) + 1911}-{int(m):02d}-{int(d):02d}"


def kind_of(text: str, cash: float | None, stock: float) -> str:
    t = text.replace("除", "")
    if "權" in t and "息" in t:
        return "權息"
    return "權" if "權" in t else "息"


def main():
    items = []
    j = get_json(f"{TWSE_RWD}/exRight/TWT48U?response=json", polite=True)
    for r in j.get("data") or []:
        cash_txt = str(r[7])
        pending = "待公告" in cash_txt
        cash = None if pending else num(cash_txt)
        stock = num(r[4])
        items.append(dict(d=roc_text_to_iso(r[0]), code=r[1].strip(), name=r[2].strip(), mkt="上市",
                          kind=kind_of(r[3], cash, stock), cash=cash, stock=stock, pending=pending))
    for r in get_json(f"{TPEX_OPENAPI}/tpex_exright_prepost"):
        cash = num(r.get("CashDividend"))
        stock = num(r.get("StockDividendRatio"))
        items.append(dict(d=roc_to_iso(r["ExRrightsExDividendDate"].strip()), code=r["SecuritiesCompanyCode"].strip(),
                          name=r["CompanyName"].strip(), mkt="上櫃", kind=kind_of(r.get("ExRrightsExDividend", ""), cash, stock),
                          # 櫃買中心在金額還沒公布時填 0，跟證交所的「待公告」視為同一件事
                          cash=cash if (cash or stock) else None, stock=stock, pending=not (cash or stock)))
    since = (date.today() - timedelta(days=7)).isoformat()
    items = sorted((x for x in items if x["d"] >= since), key=lambda x: (x["d"], x["code"]))
    for x in items:  # 數字整理成好讀的位數
        if x["cash"] is not None:
            x["cash"] = round(x["cash"], 4)
        x["stock"] = round(x["stock"], 4)
    out_file = OUT / "exdiv.json"
    if out_file.exists() and json.loads(out_file.read_text(encoding="utf-8")).get("items") == items:
        print(f"除權除息預告沒有變動（{len(items)} 筆）。")
        return 0
    body = dict(generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所 除權除息預告表、證券櫃檯買賣中心 除權除息預告表", items=items)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：除權除息預告 {len(items)} 筆（{items[0]['d'] if items else '—'} ～ {items[-1]['d'] if items else '—'}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
