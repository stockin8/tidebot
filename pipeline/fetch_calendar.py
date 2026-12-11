"""台股休市日曆：證交所「市場開休市日期」，今年＋明年。

輸出 web/data/calendar.json，網站用來判斷頂部的「盤前／盤中／盤後／休市」燈號。
證交所清單裡「…開始交易日」「…最後交易日」是有交易的日子，其餘都是休市日
（含國定假日、春節前後只辦結算交割的日子）。週六、週日由網站自己判斷。
內容沒有變動時不會改寫檔案，避免產生沒有意義的提交。
"""
from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TWSE_RWD, get_json  # noqa: E402


def load_year(year: int) -> list[dict]:
    j = get_json(f"{TWSE_RWD}/holidaySchedule/holidaySchedule?date={year}0101&response=json", polite=True)
    out = []
    for d, name, _desc in j.get("data") or []:
        trading = "開始交易" in name or "最後交易" in name
        if not trading:
            out.append({"d": d, "name": name.split("，")[0].strip()})
    return out


def main():
    year = datetime.now(TPE).year
    closed = []
    for y in (year, year + 1):
        try:
            closed += load_year(y)
        except Exception as e:  # 明年的日曆通常年底才公布，抓不到不影響今年
            print(f"   {y} 年休市日期讀取失敗：{e}")
    if not closed:
        print("沒有讀到任何休市日期，保留原本的檔案。")
        return 0
    closed.sort(key=lambda x: x["d"])
    out_file = OUT / "calendar.json"
    body = {"closed": closed}
    if out_file.exists():
        old = json.loads(out_file.read_text(encoding="utf-8"))
        if old.get("closed") == closed:
            print(f"休市日曆沒有變動（{len(closed)} 天）。")
            return 0
    body["source"] = "臺灣證券交易所 市場開休市日期"
    body["generated_at"] = datetime.now(TPE).strftime("%Y-%m-%d %H:%M")
    out_file.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：休市日曆 {closed[0]['d']} ～ {closed[-1]['d']}，共 {len(closed)} 天")
    return 0


if __name__ == "__main__":
    sys.exit(main())
