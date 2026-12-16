"""把 pipeline/ohlc/ 的每日全市場行情，轉成每檔股票一個歷史檔 web/data/stocks/代號.json。

在發佈網站前執行（GitHub Actions 的「發佈網站」流程），產生的檔案只放進網站、不進版本庫。
本機開發時也可以手動執行一次：python pipeline/build_stocks.py
格式：{"t": [日期…], "o": [開…], "h": [高…], "l": [低…], "c": [收…], "v": [成交張數…],
       "ct": [有籌碼資料的日期…], "fi": [外資買賣超張數…], "it": [投信…], "mb": [融資餘額張數…],
       "an": [[發言日, 時間, 主旨, 符合條款, 說明], …最近 40 則重大訊息，新到舊]}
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
    chips = load_chip_days()
    ann = load_ann()
    for code, s in series.items():
        out = dict(s)
        if code in ann:
            out["an"] = ann[code]
        if chips:
            out["ct"] = [d for d, _ in chips]
            out["fi"] = [round(day["inst"][code][0] / 1000) if code in day.get("inst", {}) else None for _, day in chips]
            out["it"] = [round(day["inst"][code][1] / 1000) if code in day.get("inst", {}) else None for _, day in chips]
            out["mb"] = [day["margin"][code][0] if code in day.get("margin", {}) else None for _, day in chips]
        (DST / f"{code}.json").write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"完成：{len(series)} 檔個股歷史，{len(files)} 個交易日（{files[0].stem} ～ {files[-1].stem}）")
    build_tech(series)
    build_flow(series)
    return 0


def load_ann(limit: int = 40) -> dict[str, list]:
    """pipeline/ann/ 每月累積的重大訊息（fetch_events.py），依代號分組、新到舊。"""
    out: dict[str, list] = {}
    for p in sorted((ROOT / "pipeline" / "ann").glob("[0-9]" * 6 + ".json"), reverse=True):
        for d, t, code, title, clause, _fact, desc in json.loads(p.read_text(encoding="utf-8")):
            if len(out.setdefault(code, [])) < limit:
                out[code].append([d, t, title, clause, desc])
    for v in out.values():
        v.sort(key=lambda a: (a[0], a[1]), reverse=True)
    return out


def load_chip_days() -> list[tuple[str, dict]]:
    """pipeline/chips/ 裡每天的法人與融資原始資料（保留幾天就有幾天）。"""
    out = []
    for p in sorted((ROOT / "pipeline" / "chips").glob("[0-9]" * 8 + ".json")):
        day = json.loads(p.read_text(encoding="utf-8"))
        if day.get("inst"):
            out.append((f"{p.stem[:4]}-{p.stem[4:6]}-{p.stem[6:]}", day))
    return out


def rsi(closes: list[float], n: int = 14) -> float | None:
    """威爾德 RSI。"""
    if len(closes) <= n:
        return None
    gains = [max(closes[i] - closes[i - 1], 0) for i in range(1, len(closes))]
    losses = [max(closes[i - 1] - closes[i], 0) for i in range(1, len(closes))]
    ag, al = sum(gains[:n]) / n, sum(losses[:n]) / n
    for g, l in zip(gains[n:], losses[n:]):
        ag, al = (ag * (n - 1) + g) / n, (al * (n - 1) + l) / n
    return 100.0 if al == 0 else round(100 - 100 / (1 + ag / al), 2)


def kd(h: list, l: list, c: list, n: int = 9) -> list[tuple[float, float]]:
    """KD(9,3,3)：RSV＝(收−近 9 日最低)÷(近 9 日最高−最低)；K、D 以 1/3 平滑，起始 50。"""
    k = d = 50.0
    out = []
    for i in range(len(c)):
        lo, hi = min(l[max(0, i - n + 1):i + 1]), max(h[max(0, i - n + 1):i + 1])
        rsv = 50.0 if hi == lo else (c[i] - lo) / (hi - lo) * 100
        k = k * 2 / 3 + rsv / 3
        d = d * 2 / 3 + k / 3
        out.append((k, d))
    return out


def macd(c: list, fast: int = 12, slow: int = 26, sig: int = 9) -> list[float]:
    """回傳每天的 DIF − DEA（柱狀體）。EMA 以第一天收盤為起點。"""
    ef = es = c[0]
    dea = None
    out = []
    for x in c:
        ef += (x - ef) * 2 / (fast + 1)
        es += (x - es) * 2 / (slow + 1)
        dif = ef - es
        dea = dif if dea is None else dea + (dif - dea) * 2 / (sig + 1)
        out.append(dif - dea)
    return out


def cross_of(prev: float, now: float) -> int:
    """由負轉正＝黃金交叉 1；由正轉負＝死亡交叉 −1。"""
    if prev <= 0 < now:
        return 1
    if prev >= 0 > now:
        return -1
    return 0


TECH_FIELDS = ["rsi", "ma5", "ma20", "ma60", "cross", "v", "v5", "v20", "sh",
               "hl20", "k", "d", "kdx", "macdx", "align"]


def build_tech(series: dict):
    """選股用的技術面摘要 web/data/tech.json（同樣只在發佈時產生）。

    rsi＝RSI(14)；ma5／ma20／ma60＝均線；cross＝今天收盤由下往上突破 20 日均線；
    v＝今日成交張數、v5＝近 5 日合計、v20＝前 20 日平均；sh＝集保總股數（張，算周轉率與股本）；
    hl20＝收盤創 20 日新高 1／新低 −1；k、d＝KD 值；kdx、macdx＝今天黃金交叉 1／死亡交叉 −1；
    align＝均線多頭排列（5＞20＞60）1、空頭排列 −1。"""
    snaps = sorted((ROOT / "pipeline" / "holders").glob("[0-9]" * 8 + ".json"))
    shares = {}
    if snaps:
        for code, levels in json.loads(snaps[-1].read_text(encoding="utf-8"))["stocks"].items():
            shares[code] = round(levels[16][1] / 1000)  # 第 17 級＝合計股數
    out = {}
    latest = max(s["t"][-1] for s in series.values())
    for code, s in series.items():
        c, v, h, l = s["c"], s["v"], s["h"], s["l"]
        if len(c) < 2 or s["t"][-1] != latest:
            continue  # 今天沒有成交（停牌等）的不列入，避免拿舊資料選股
        ma = lambda k, end: sum(c[end - k:end]) / k if end >= k else None  # noqa: E731
        ma5, ma20, ma60, ma20y = ma(5, len(c)), ma(20, len(c)), ma(60, len(c)), ma(20, len(c) - 1)
        last20 = c[-20:]
        hl = 0
        if len(c) >= 20:
            hl = 1 if c[-1] >= max(last20) and c[-1] > max(c[-20:-1]) else -1 if c[-1] <= min(last20) and c[-1] < min(c[-20:-1]) else 0
        kds = kd(h, l, c)
        kdx = cross_of(kds[-2][0] - kds[-2][1], kds[-1][0] - kds[-1][1]) if len(c) >= 10 else 0
        mh = macd(c)
        macdx = cross_of(mh[-2], mh[-1]) if len(c) >= 35 else 0
        align = 0
        if ma5 and ma20 and ma60:
            align = 1 if ma5 > ma20 > ma60 else -1 if ma5 < ma20 < ma60 else 0
        r2 = lambda x: round(x, 2) if x is not None else None  # noqa: E731
        out[code] = [
            rsi(c), r2(ma5), r2(ma20), r2(ma60),
            int(bool(ma20 and ma20y and c[-1] > ma20 and c[-2] <= ma20y)),
            v[-1], sum(v[-5:]), round(sum(v[-21:-1]) / 20) if len(v) >= 21 else None,
            shares.get(code),
            hl, round(kds[-1][0], 1), round(kds[-1][1], 1), kdx, macdx, align,
        ]
    body = {"date": latest, "fields": TECH_FIELDS, "stocks": out}
    (DST.parent / "tech.json").write_text(json.dumps(body, separators=(",", ":")), encoding="utf-8")
    print(f"完成：技術面摘要 {len(out)} 檔")


FLOW_DAYS = 60
FLOW_SKIP = {"ETF", "存託憑證", "管理股票"}


def build_flow(series: dict):
    """產業資金流 web/data/flow.json（發佈時產生）。

    val：近 60 個交易日每個產業的成交值（億元，以收盤價 × 成交張數估算）；
    fi／it：近 20 個交易日外資、投信在每個產業的買賣超金額（億元，以當天收盤價估算）。
    產業分類用最新一天 market.json 的產業；ETF、存託憑證、管理股票不列入。"""
    market = json.loads((DST.parent / "market.json").read_text(encoding="utf-8"))
    f = market["stocks_fields"]
    ind_of = {r[f.index("code")]: r[f.index("ind")] for r in market["stocks"]}
    dates = sorted({t for s in series.values() for t in s["t"]})[-FLOW_DAYS:]
    di = {d: i for i, d in enumerate(dates)}
    inds: dict[str, dict] = {}
    close_on: dict[tuple[str, str], float] = {}
    for code, s in series.items():
        ind = ind_of.get(code)
        if not ind or ind in FLOW_SKIP:
            continue
        g = inds.setdefault(ind, {"val": [0.0] * len(dates), "n": 0})
        g["n"] += 1
        for t, c, v in zip(s["t"], s["c"], s["v"]):
            if t in di:
                g["val"][di[t]] += c * v * 1000 / 1e8
                close_on[(code, t)] = c
    chip_files = sorted((ROOT / "pipeline" / "chips").glob("[0-9]" * 8 + ".json"))
    cdates = [f"{p.stem[:4]}-{p.stem[4:6]}-{p.stem[6:]}" for p in chip_files]
    cdates = [d for d in cdates if d in di][-20:]
    for g in inds.values():
        g["fi"], g["it"] = [0.0] * len(cdates), [0.0] * len(cdates)
    for j, d in enumerate(cdates):
        day = json.loads((ROOT / "pipeline" / "chips" / f"{d.replace('-', '')}.json").read_text(encoding="utf-8"))
        for code, (fx, tx, _dx) in day.get("inst", {}).items():
            ind = ind_of.get(code)
            px = close_on.get((code, d))
            if ind in inds and px:
                inds[ind]["fi"][j] += fx * px / 1e8
                inds[ind]["it"][j] += tx * px / 1e8
    total = [sum(g["val"][i] for g in inds.values()) for i in range(len(dates))]
    rows = sorted(({"name": k, "n": g["n"], "val": [round(x, 2) for x in g["val"]],
                    "fi": [round(x, 2) for x in g["fi"]], "it": [round(x, 2) for x in g["it"]]}
                   for k, g in inds.items()), key=lambda r: -sum(r["val"][-20:]))
    body = {"dates": dates, "cdates": cdates, "total": [round(x, 2) for x in total], "inds": rows,
            "note": "成交值以收盤價 × 成交張數估算；法人金額以買賣超股數 × 當天收盤價估算。"}
    (DST.parent / "flow.json").write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：產業資金流 {len(rows)} 個產業、{len(dates)} 天成交值、{len(cdates)} 天法人")


if __name__ == "__main__":
    sys.exit(main())
