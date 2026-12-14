"""櫃買中心指數成分股（OpenAPI 當日成分股），選股的「指數成分股」條件使用。

輸出 web/data/indexes.json：{"date": 資料日, "sets": {鍵: {"name": 名稱, "codes": [代號…]}}}；內容沒變就不改寫。
上市的臺灣50、高股息等指數由證交所與富時合編，成分股沒有公開資料、使用也需授權，所以不收；
網站改用自己估算的「上市市值前 50 大」。
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TPEX_OPENAPI, get_json, roc_to_iso  # noqa: E402

INDEXES = {
    "tpex50": ("富櫃 50", "tpex50_constituents"),
    "tpex200": ("富櫃 200", "tpex200_constituents"),
    "tphd": ("櫃買高殖利率", "tphd_constituents"),
    "tpcgi": ("櫃買公司治理", "tpcgi_constituents"),
}


def main():
    sets, dates = {}, set()
    for key, (name, path) in INDEXES.items():
        rows = get_json(f"{TPEX_OPENAPI}/{path}")
        codes = sorted({str(r.get("SecuritiesCompanyCode") or r.get("股票代號") or "").strip() for r in rows} - {""})
        if not codes:
            print(f"   {name} 沒有資料，略過")
            continue
        dates |= {str(r.get("Date") or r.get("資料日期") or "").strip() for r in rows}
        sets[key] = {"name": name, "codes": codes}
    if not sets:
        print("櫃買指數成分股讀取失敗，這次不更新。")
        return 3
    out_file = OUT / "indexes.json"
    if out_file.exists() and json.loads(out_file.read_text(encoding="utf-8")).get("sets") == sets:
        print(f"指數成分股沒有變動（{len(sets)} 個指數）。")
        return 0
    latest = max(d for d in dates if d)
    body = dict(date=roc_to_iso(latest), generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
                source="證券櫃檯買賣中心 OpenAPI 指數當日成分股", sets=sets)
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("完成：指數成分股 " + "、".join(f"{v['name']} {len(v['codes'])} 檔" for v in sets.values()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
