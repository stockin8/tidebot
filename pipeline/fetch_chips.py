"""籌碼資料管線：個股法人動向、融資融券（近 20 個交易日）。

在 fetch_market.py 之後執行，沿用它產生的 market.json（資料日、個股名單、收盤價）
與 taiex.json（交易日清單）。每個交易日的原始籌碼存成 pipeline/chips/YYYYMMDD.json，
已存在的日子不會重抓；第一次執行會自動回補近 20 個交易日（約 100 次請求，約 5 分鐘）。

輸出 web/data/chips.json，供網站「籌碼」分區使用。

資料來源（皆為政府公開資料）：
- 上市個股法人：證交所 T86（股數）
- 上櫃個股法人：櫃買中心 三大法人買賣明細（股數）
- 上市個股資券：證交所 MI_MARGN selectType=ALL（張）
- 上櫃個股資券：櫃買中心 融資融券餘額（張）
- 上市三大法人金額：證交所 BFI82U（元）
- 借券賣出餘額：證交所 TWT93U、櫃買中心 信用額度總量管制餘額表（股）
- 可當沖標的：證交所 TWTB4U、櫃買中心 OpenAPI tpex_securities（只看最新一天）
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, TPE, TWSE_RWD, get_json, num  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DAYS_DIR = ROOT / "pipeline" / "chips"
TPEX_WWW = "https://www.tpex.org.tw/www/zh-tw"
WINDOW = 20  # 保留與計算的交易日數
FORCE = os.environ.get("FORCE") == "1"


# ---------- 單日原始資料 ----------
def fetch_inst(ymd: str) -> dict[str, list[int]]:
    """個股三大法人買賣超股數 {代號: [外資, 投信, 自營商]}；沒有資料回傳空 dict。"""
    out: dict[str, list[int]] = {}
    j = get_json(f"{TWSE_RWD}/fund/T86?date={ymd}&selectType=ALLBUT0999&response=json", polite=True)
    for r in j.get("data") or []:
        # 外資＝外陸資（不含外資自營商）＋外資自營商
        out[r[0].strip()] = [int(num(r[4]) + num(r[7])), int(num(r[10])), int(num(r[11]))]
    d = get_json(f"{TPEX_WWW}/insti/dailyTrade?type=Daily&sect=EW&date={ymd[:4]}/{ymd[4:6]}/{ymd[6:]}&response=json", polite=True)
    t = (d.get("tables") or [{}])[0]
    if str(d.get("date", "")) == ymd:
        for r in t.get("data") or []:
            # 欄位：外資(不含自營) 3 欄、外資自營 3 欄、外資合計 3 欄、投信 3 欄、自營(自行) 3 欄、自營(避險) 3 欄、自營合計 3 欄、三大法人合計
            out[r[0].strip()] = [int(num(r[10])), int(num(r[13])), int(num(r[22]))]
    return out


def fetch_margin(ymd: str):
    """個股融資融券餘額（張）與市場合計。

    回傳 ({代號: [融資餘額, 融資前日餘額, 融券餘額, 融券前日餘額, 融資限額]}, 市場合計) 或 (None, None)。"""
    out: dict[str, list[int]] = {}
    j = get_json(f"{TWSE_RWD}/marginTrading/MI_MARGN?date={ymd}&selectType=ALL&response=json", polite=True)
    tables = j.get("tables") or []
    if len(tables) < 2 or not tables[1].get("data"):
        return None, None
    for r in tables[1]["data"]:
        # 代號 名稱 | 融資：買進 賣出 現金償還 前日餘額 今日餘額 限額 | 融券：賣出 買進 現券償還 前日餘額 今日餘額 限額 | 資券互抵 註記
        out[r[0].strip()] = [int(num(r[6])), int(num(r[5])), int(num(r[12])), int(num(r[11])), int(num(r[7]))]
    rows = {r[0]: r for r in tables[0].get("data") or []}
    twse_amt = num(rows.get("融資金額(仟元)", [0] * 6)[5])
    twse_short = num(rows.get("融券(交易單位)", [0] * 6)[5])

    d = get_json(f"{TPEX_WWW}/margin/balance?date={ymd[:4]}/{ymd[4:6]}/{ymd[6:]}&response=json", polite=True)
    t = (d.get("tables") or [{}])[0]
    roc = f"{int(ymd[:4]) - 1911}/{ymd[4:6]}/{ymd[6:]}"
    if t.get("date") != roc or not t.get("data"):
        return None, None
    for r in t["data"]:
        # 代號 名稱 前資餘額 資買 資賣 現償 資餘額 資屬證金 資使用率 資限額 前券餘額 券賣 券買 券償 券餘額 …
        out[r[0].strip()] = [int(num(r[6])), int(num(r[2])), int(num(r[14])), int(num(r[10])), int(num(r[9]))]
    summ = {r[1]: r for r in t.get("summary") or []}
    tpex_amt = num(summ.get("融資金(仟元)", [0] * 7)[6])
    tpex_short = num(summ.get("合計(張)", [0] * 15)[14])
    total = dict(amt=round((twse_amt + tpex_amt) / 1e5, 1),  # 億元
                 twse_amt=round(twse_amt / 1e5, 1), short=int(twse_short + tpex_short))
    return out, total


def fetch_sbl(ymd: str) -> dict[str, list[int]]:
    """借券賣出餘額（張）{代號: [當日餘額, 前日餘額]}；上市、上櫃都沒公布時回傳空 dict。"""
    out: dict[str, list[int]] = {}
    j = get_json(f"{TWSE_RWD}/marginTrading/TWT93U?date={ymd}&response=json", polite=True)
    if j.get("date") == ymd:
        for r in j.get("data") or []:
            # 代號 名稱 | 融券 6 欄 | 次一營業日限額 | 借券：前日餘額 當日賣出 當日還券 當日調整 當日餘額 …
            out[r[0].strip()] = [round(num(r[12]) / 1000), round(num(r[8]) / 1000)]
    d = get_json(f"{TPEX_WWW}/margin/sbl?date={ymd[:4]}/{ymd[4:6]}/{ymd[6:]}&response=json", polite=True)
    t = (d.get("tables") or [{}])[0]
    if str(d.get("date", "")) == ymd:
        for r in t.get("data") or []:
            out[r[0].strip()] = [round(num(r[12]) / 1000), round(num(r[8]) / 1000)]
    return out


def fetch_daytrade(ymd: str) -> list[str]:
    """可以現股當沖的代號（上市＋上櫃）。櫃買只提供最新一天，日期對不上就只有上市。"""
    codes: list[str] = []
    j = get_json(f"{TWSE_RWD}/dayTrading/TWTB4U?date={ymd}&response=json", polite=True)
    tables = j.get("tables") or []
    if len(tables) > 1:
        codes += [r[0].strip() for r in tables[1].get("data") or []]
    roc = f"{int(ymd[:4]) - 1911}{ymd[4:]}"
    try:
        for r in get_json("https://www.tpex.org.tw/openapi/v1/tpex_securities"):
            if str(r.get("資料日期", "")).strip() == roc:
                codes.append(str(r["證券代號"]).strip())
    except Exception as e:  # noqa: BLE001
        print(f"   櫃買可當沖標的讀取失敗：{e}")
    return codes


def fetch_market_inst(ymd: str):
    """上市三大法人買賣超金額（億元）。"""
    j = get_json(f"{TWSE_RWD}/fund/BFI82U?type=day&dayDate={ymd}&response=json", polite=True)
    out = {"f": 0.0, "it": 0.0, "d": 0.0, "tot": 0.0}
    for name, _b, _s, net in j.get("data") or []:
        v = num(net) / 1e8
        if name.startswith("外資"):
            out["f"] += v
        elif name.startswith("投信"):
            out["it"] += v
        elif name.startswith("自營商"):
            out["d"] += v
        elif name.startswith("合計"):
            out["tot"] = v
    return {k: round(v, 2) for k, v in out.items()} if j.get("data") else None


def load_day(ymd: str, need_margin: bool) -> dict | None:
    """讀取或下載一天的籌碼；法人資料還沒公布就回傳 None。融資融券較晚公布，可以先缺。"""
    path = DAYS_DIR / f"{ymd}.json"
    day = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    changed = False
    if not day.get("inst"):
        inst = fetch_inst(ymd)
        if len(inst) < 1500:  # 上市約 1,000 檔＋上櫃約 800 檔；太少代表還沒公布齊
            print(f"   {ymd} 個股法人尚未齊全（{len(inst)} 檔）")
            return None
        mi = fetch_market_inst(ymd)
        if not mi:
            print(f"   {ymd} 上市法人金額尚未公布")
            return None
        day.update(inst=inst, market_inst=mi)
        changed = True
    if need_margin and not day.get("margin"):
        margin, total = fetch_margin(ymd)
        if margin and len(margin) >= 1800:
            day.update(margin=margin, market_margin=total)
            changed = True
        else:
            print(f"   {ymd} 融資融券尚未公布")
    if not day.get("sbl"):
        sbl = fetch_sbl(ymd)
        if len(sbl) >= 1500:
            day["sbl"] = sbl
            changed = True
        else:
            print(f"   {ymd} 借券賣出尚未公布")
    if changed:
        DAYS_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(day, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return day


# ---------- 彙總 ----------
def streak(values: list[int]) -> int:
    """從最新一天往回數連續買超（正）或賣超（負）的天數；最新一天為 0 則回傳 0。"""
    if not values or values[-1] == 0:
        return 0
    sign = 1 if values[-1] > 0 else -1
    n = 0
    for v in reversed(values):
        if v * sign > 0:
            n += 1
        else:
            break
    return n * sign


def main():
    market = json.loads((OUT / "market.json").read_text(encoding="utf-8"))
    data_date = market["date"]
    out_file = OUT / "chips.json"
    if out_file.exists() and not FORCE:
        old = json.loads(out_file.read_text(encoding="utf-8"))
        if old.get("date") == data_date and old.get("complete"):
            print("籌碼資料已是最新且完整，不需要更新。")
            return 0

    kline = json.loads((OUT / "taiex.json").read_text(encoding="utf-8"))
    days = [k["t"] for k in kline if k["t"] <= data_date][-WINDOW:]
    print(f"籌碼：{days[0]} ～ {days[-1]}，共 {len(days)} 個交易日")

    loaded: list[tuple[str, dict]] = []
    for i, d in enumerate(days):
        ymd = d.replace("-", "")
        day = load_day(ymd, need_margin=True)
        if day is None:
            if i == len(days) - 1:
                print("最新一天的法人資料還沒公布，這次不更新籌碼。")
                return 3
            continue
        loaded.append((d, day))

    latest_date, latest = loaded[-1]
    # 可當沖標的只看最新一天（櫃買不提供歷史）
    if not latest.get("dt"):
        dt = fetch_daytrade(latest_date.replace("-", ""))
        if len(dt) >= 1500:
            latest["dt"] = dt
            (DAYS_DIR / f"{latest_date.replace('-', '')}.json").write_text(
                json.dumps(latest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    dt_set = set(latest.get("dt") or [])
    sbl_days = [x for _, x in loaded if x.get("sbl")]
    # 融資融券：最新一天還沒公布時，用最近一個有資料的日子
    margin_days = [(d, x) for d, x in loaded if x.get("margin")]
    m_date, m_day = margin_days[-1] if margin_days else (None, {})
    margin_ok = m_date == latest_date

    fields = ["code", "name", "mkt", "ind", "close", "pct",
              "fs", "ts", "ds",            # 外資、投信、自營商連續買賣超天數（正＝連買）
              "f1", "t1", "d1",            # 當日買賣超（張）
              "f5", "t5", "f20", "t20",    # 近 5／20 日累計（張）
              "fa5", "ta5", "fa20", "ta20",  # 近 5／20 日累計金額（億元，估算＝張數 × 1000 × 最新收盤）
              "fbar", "tbar",              # 近 20 日每天買賣超（張），畫籌碼條碼用
              "mb", "mc", "sb", "sc",      # 融資餘額、融資增減、融券餘額、融券增減（張）
              "ssr", "mu",                 # 券資比（%）、融資使用率（%）
              "ms", "ss",                  # 融資、融券餘額連續增加（正）／減少（負）天數
              "sbl", "sblc", "sbls",       # 借券賣出餘額、今日增減（張）、連續增減天數
              "dt"]                        # 可現股當沖（1／0；不知道時為 null）
    rows = []
    for s in market["stocks"]:
        st = dict(zip(market["stocks_fields"], s))
        code = st["code"]
        series = [day["inst"].get(code, [0, 0, 0]) for _, day in loaded]
        f = [round(x[0] / 1000) for x in series]   # 股 → 張
        t = [round(x[1] / 1000) for x in series]
        dl = [round(x[2] / 1000) for x in series]
        px = st["close"] * 1000 / 1e8  # 每張金額（億元）
        mg = m_day.get("margin", {}).get(code) if m_day else None
        mb = mc = sb = sc = ssr = mu = None
        if mg:
            mb, mprev, sb, sprev, limit = mg
            mc, sc = mb - mprev, sb - sprev
            ssr = round(sb / mb * 100, 2) if mb else None
            mu = round(mb / limit * 100, 2) if limit else None
        mg_hist = [x["margin"][code] for x in (y for _, y in loaded if y.get("margin")) if code in x["margin"]]
        sb_hist = [x["sbl"][code] for x in sbl_days if code in x["sbl"]]
        sbl_now = sb_hist[-1] if sbl_days and code in sbl_days[-1]["sbl"] else None
        rows.append([
            code, st["name"], st["mkt"], st["ind"], st["close"], st["pct"],
            streak(f), streak(t), streak(dl),
            f[-1], t[-1], dl[-1],
            sum(f[-5:]), sum(t[-5:]), sum(f), sum(t),
            round(sum(f[-5:]) * px, 2), round(sum(t[-5:]) * px, 2), round(sum(f) * px, 2), round(sum(t) * px, 2),
            f, t,
            mb, mc, sb, sc, ssr, mu,
            streak([a[0] - a[1] for a in mg_hist]) if mg else None,
            streak([a[2] - a[3] for a in mg_hist]) if mg else None,
            sbl_now[0] if sbl_now else None, sbl_now[0] - sbl_now[1] if sbl_now else None,
            streak([a[0] - a[1] for a in sb_hist]) if sbl_now else None,
            (1 if code in dt_set else 0) if dt_set else None,
        ])

    chips = dict(
        date=data_date,
        complete=margin_ok and latest_date == data_date and len(loaded) == len(days),
        margin_date=m_date,
        generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"),
        days=[d for d, _ in loaded],
        market=dict(
            inst=[dict(t=d, **day["market_inst"]) for d, day in loaded],
            margin=[dict(t=d, **day["market_margin"]) for d, day in loaded if day.get("market_margin")],
        ),
        stocks_fields=fields,
        stocks=rows,
        notes="法人金額為估算（買賣超張數 × 最新收盤價）；上市法人總額為證交所公布值。",
    )
    out_file.write_text(json.dumps(chips, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # 只保留近 30 個交易日的原始檔，避免無限累積
    for p in sorted(DAYS_DIR.glob("*.json"))[:-30]:
        p.unlink()
    kb = out_file.stat().st_size / 1024
    print(f"完成：籌碼 {data_date}，{len(rows)} 檔、{len(loaded)} 個交易日、"
          f"融資融券 {m_date}{'' if margin_ok else '（最新一天尚未公布）'}，{kb:.0f} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
