"""把 pipeline/ohlc/ 的每日全市場行情，轉成每檔股票一個歷史檔 web/data/stocks/代號.json。

在發佈網站前執行（GitHub Actions 的「發佈網站」流程），產生的檔案只放進網站、不進版本庫。
本機開發時也可以手動執行一次：python pipeline/build_stocks.py
格式：{"t": [日期…], "o": [開…], "h": [高…], "l": [低…], "c": [收…], "v": [成交張數…]}
"""
from __future__ import annotations

import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "pipeline" / "ohlc"
DST = ROOT / "web" / "data" / "stocks"


def main():
    files = sorted(SRC.glob("[0-9]" * 8 + ".json"))
    if not files:
        print("沒有每日行情檔，略過。")
        return 0
    series: dict[str, dict[str, list]] = {}
    for p in files:
        day = f"{p.stem[:4]}-{p.stem[4:6]}-{p.stem[6:]}"
        for code, (o, h, l, c, v) in json.loads(p.read_text(encoding="utf-8")).items():
            s = series.setdefault(code, {"t": [], "o": [], "h": [], "l": [], "c": [], "v": []})
            s["t"].append(day); s["o"].append(o); s["h"].append(h); s["l"].append(l); s["c"].append(c); s["v"].append(v)
    if DST.exists():
        shutil.rmtree(DST)
    DST.mkdir(parents=True)
    for code, s in series.items():
        (DST / f"{code}.json").write_text(json.dumps(s, separators=(",", ":")), encoding="utf-8")
    print(f"完成：{len(series)} 檔個股歷史，{len(files)} 個交易日（{files[0].stem} ～ {files[-1].stem}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
