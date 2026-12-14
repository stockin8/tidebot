"""處置股、注意股（上市＋上櫃），每天盤後更新。

輸出 web/data/alerts.json：
- disposal：還在處置中或即將開始處置的股票 {代號: {"s": 起日, "e": 迄日, "why": 原因, "m": 第幾次處置}}
- notice：資料日當天被公布為注意股的股票 {代號: 原因}
只收普通股與 ETF（4～6 碼且不是權證），內容沒變就不改寫。

資料來源：證交所 OpenAPI 公布處置股票、證交所 公布注意有價證券資訊（依日期查詢）；
櫃買中心 OpenAPI 上櫃處置有價證券資訊、上櫃公布注意股票資訊。
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TPEX_OPENAPI, TWSE_OPENAPI, TWSE_RWD, get_json  # noqa: E402

STOCK_RE = re.compile(r"^(\d{4}|00\d{2,4}[A-Z]?)$")  # 普通股 4 碼、ETF 00 開頭；權證等 6 碼數字不收


def roc_slash(s: str) -> str:
    """'115/12/10' 或 '1151210' → '2026-12-10'。"""
    s = s.strip().replace("/", "")
    return f"{int(s[:-4]) + 1911}-{s[-4:-2]}-{s[-2:]}"


def clean(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", s or "")).strip()  # 去掉證交所夾帶的 HTML 標籤


def main():
    market = json.loads((OUT / "market.json").read_text(encoding="utf-8"))
    day = market["date"]  # 資料日（最近一個交易日）
    ymd = day.replace("-", "")
    disposal, notice = {}, {}

    for r in get_json(f"{TWSE_OPENAPI}/announcement/punish"):
        code = str(r.get("Code", "")).strip()
        period = str(r.get("DispositionPeriod", ""))
        if not STOCK_RE.match(code) or "～" not in period:
            continue
        s, e = (roc_slash(x) for x in period.split("～"))
        disposal[code] = {"s": s, "e": e, "why": clean(r.get("ReasonsOfDisposition")), "m": clean(r.get("DispositionMeasures"))}
    for r in get_json(f"{TPEX_OPENAPI}/tpex_disposal_information"):
        code = str(r.get("SecuritiesCompanyCode", "")).strip()
        period = str(r.get("DispositionPeriod", ""))
        if not STOCK_RE.match(code) or "~" not in period:
            continue
        s, e = (roc_slash(x) for x in period.split("~"))
        cond = str(r.get("DisposalCondition", ""))
        nth = re.search(r"第[一二三四五六七八九十\d]+次處置", cond)
        disposal[code] = {"s": s, "e": e, "why": clean(r.get("DispositionReasons")), "m": nth.group(0) if nth else "處置"}
    disposal = {k: v for k, v in disposal.items() if v["e"] >= day}  # 已經結束的不留

    j = get_json(f"{TWSE_RWD}/announcement/notice?querytype=1&stockNo=&selectType=&startDate={ymd}&endDate={ymd}&response=json", polite=True)
    for r in j.get("data") or []:
        # 編號 代號 名稱 累計次數 注意交易資訊 日期 收盤價 本益比
        code = str(r[1]).strip()
        if STOCK_RE.match(code):
            notice[code] = clean(str(r[4]))
    roc = f"{int(ymd[:4]) - 1911}{ymd[4:]}"
    for r in get_json(f"{TPEX_OPENAPI}/tpex_trading_warning_information"):
        code = str(r.get("SecuritiesCompanyCode", "")).strip()
        if STOCK_RE.match(code) and str(r.get("Date", "")).strip() == roc:
            notice[code] = clean(r.get("TradingInformation"))

    out_file = OUT / "alerts.json"
    old = json.loads(out_file.read_text(encoding="utf-8")) if out_file.exists() else {}
    if old.get("date") == day and old.get("disposal") == disposal and old.get("notice") == notice:
        print(f"處置／注意股沒有變動（處置 {len(disposal)}、注意 {len(notice)}）。")
        return 0
    body = dict(date=day, generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所、證券櫃檯買賣中心 公布處置／注意有價證券資訊", disposal=disposal, notice=notice)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：處置股 {len(disposal)} 檔、注意股 {len(notice)} 檔（{day}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
