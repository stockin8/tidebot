"""盤後市場資料管線（第一階段：大盤戰況）

資料來源（皆為官方免費公開資料）：
  - 臺灣證券交易所 OpenAPI / 網站資料（上市）
  - 證券櫃檯買賣中心 OpenAPI（上櫃）

輸出：
  web/data/market.json        當日大盤戰況（指數、成交值、漲跌分布、產業、排行、法人）
  web/data/taiex.json         加權指數日 K（約一年）與上市成交金額
  pipeline/cache/             已結束月份的歷史資料快取（不會再變動，避免重複請求）
  pipeline/history/           每日產業成交占比快照，用來算「占比變化」

用法：python pipeline/fetch_market.py
只用 Python 標準函式庫，不需要安裝任何套件。
"""
from __future__ import annotations

import json
import re
import os
import sys
import math
import ssl
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone, time as dtime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "data"
CACHE = ROOT / "pipeline" / "cache"
HIST = ROOT / "pipeline" / "history"
TPE = timezone(timedelta(hours=8))

UA = {"User-Agent": "Mozilla/5.0 (market-dashboard data pipeline)"}
POLITE_DELAY = 3.0  # 證交所網站有頻率限制，每次請求間隔 3 秒

TWSE_OPENAPI = "https://openapi.twse.com.tw/v1"
TPEX_OPENAPI = "https://www.tpex.org.tw/openapi/v1"
TWSE_RWD = "https://www.twse.com.tw/rwd/zh"

# 證交所官方產業別代碼（上市、上櫃共用）
INDUSTRY = {
    "01": "水泥工業", "02": "食品工業", "03": "塑膠工業", "04": "紡織纖維",
    "05": "電機機械", "06": "電器電纜", "08": "玻璃陶瓷", "09": "造紙工業",
    "10": "鋼鐵工業", "11": "橡膠工業", "12": "汽車工業", "14": "建材營造",
    "15": "航運業", "16": "觀光餐旅", "17": "金融保險", "18": "貿易百貨",
    "19": "綜合", "20": "其他", "21": "化學工業", "22": "生技醫療",
    "23": "油電燃氣", "24": "半導體", "25": "電腦及週邊", "26": "光電",
    "27": "通信網路", "28": "電子零組件", "29": "電子通路", "30": "資訊服務",
    "31": "其他電子", "32": "文化創意", "33": "農業科技", "34": "電子商務",
    "35": "綠能環保", "36": "數位雲端", "37": "運動休閒", "38": "居家生活",
    "80": "管理股票", "91": "存託憑證",
}

_last_request = 0.0

# Python 3.13 起預設啟用 VERIFY_X509_STRICT，證交所部分憑證鏈缺少 Subject Key Identifier
# 會被拒絕。這裡仍完整驗證憑證與主機名稱，只關閉這一項嚴格格式檢查。
SSL_CTX = ssl.create_default_context()
if hasattr(ssl, "VERIFY_X509_STRICT"):
    SSL_CTX.verify_flags &= ~ssl.VERIFY_X509_STRICT


def get_json(url: str, polite: bool = False):
    """下載 JSON；polite=True 時遵守證交所網站的請求間隔。"""
    global _last_request
    if polite:
        wait = POLITE_DELAY - (time.time() - _last_request)
        if wait > 0:
            time.sleep(wait)
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60, context=SSL_CTX) as r:
                data = json.loads(r.read().decode("utf-8"))
            _last_request = time.time()
            return data
        except Exception as e:  # 網路偶發錯誤時重試
            if attempt == 2:
                raise RuntimeError(f"下載失敗：{url}（{e}）") from e
            time.sleep(5 * (attempt + 1))


def num(s) -> float:
    """把 '1,234.5'、'+8.00 '、'--' 之類的字串轉成數字。"""
    if s is None:
        return 0.0
    s = str(s).replace(",", "").strip()
    if s in ("", "--", "---", "X", "除權息", "除息", "除權"):
        return 0.0
    try:
        return float(s)
    except ValueError:
        return 0.0


def roc_to_iso(s: str) -> str:
    """民國日期 '1151208' 或 '115/12/08' → '2026-12-08'。"""
    s = s.replace("/", "")
    y, m, d = int(s[:-4]) + 1911, int(s[-4:-2]), int(s[-2:])
    return f"{y:04d}-{m:02d}-{d:02d}"


# ---------- 漲跌停價計算（台股升降單位） ----------
def tick(price: float) -> float:
    if price < 10:
        return 0.01
    if price < 50:
        return 0.05
    if price < 100:
        return 0.1
    if price < 500:
        return 0.5
    if price < 1000:
        return 1.0
    return 5.0


def limit_prices(prev: float) -> tuple[float, float]:
    """依前一日收盤價算出漲停（向下取到升降單位）與跌停（向上取）。"""
    up_raw, dn_raw = prev * 1.1, prev * 0.9
    t_up, t_dn = tick(up_raw), tick(dn_raw)
    up = math.floor(round(up_raw / t_up, 6)) * t_up
    dn = math.ceil(round(dn_raw / t_dn, 6)) * t_dn
    return round(up, 2), round(dn, 2)


# ---------- 個股資料 ----------
# ETF 代號：00 開頭、4～6 碼、可能帶 A（主動）、B（債券）、L（槓桿）、R（反向）等字尾
# 不含 01 開頭的 REITs、02 開頭的 ETN
ETF_RE = re.compile(r"^00\d{2,4}[A-Z]?$")
ETF_IND = "ETF"


def load_stocks():
    """合併上市、上櫃普通股與 ETF 當日行情與產業別（ETF 的產業記為 ETF，kind＝etf）。"""
    basic_l = get_json(f"{TWSE_OPENAPI}/opendata/t187ap03_L")
    basic_o = get_json(f"{TPEX_OPENAPI}/mopsfin_t187ap03_O")
    ind_l = {b["公司代號"].strip(): b["產業別"].strip() for b in basic_l}
    ind_o = {b["SecuritiesCompanyCode"].strip(): b["SecuritiesIndustryCode"].strip() for b in basic_o}

    stocks = []
    for r in get_json(f"{TWSE_OPENAPI}/exchangeReport/STOCK_DAY_ALL"):
        code = r["Code"].strip()
        etf = code not in ind_l and bool(ETF_RE.match(code))
        if code not in ind_l and not etf:
            continue  # 只保留普通股與 ETF（排除權證、REITs、ETN 等）
        close, chg = num(r["ClosingPrice"]), num(r["Change"])
        stocks.append(dict(
            code=code, name=r["Name"].strip(), mkt="上市", ind=ETF_IND if etf else ind_l[code], kind="etf" if etf else "stock",
            close=close, chg=chg, value=num(r["TradeValue"]), vol=num(r["TradeVolume"]),
            date=roc_to_iso(r["Date"]),
        ))
    for r in get_json(f"{TPEX_OPENAPI}/tpex_mainboard_daily_close_quotes"):
        code = r["SecuritiesCompanyCode"].strip()
        etf = code not in ind_o and bool(ETF_RE.match(code))
        if code not in ind_o and not etf:
            continue
        close, chg = num(r["Close"]), num(r["Change"])
        stocks.append(dict(
            code=code, name=r["CompanyName"].strip(), mkt="上櫃", ind=ETF_IND if etf else ind_o[code], kind="etf" if etf else "stock",
            close=close, chg=chg, value=num(r["TransactionAmount"]), vol=num(r["TradingShares"]),
            date=roc_to_iso(r["Date"]),
        ))

    # 除權息當天，交易所的「漲跌」欄位是 0；改用除權息參考價計算漲跌與漲跌停
    ex_ref = {}
    for d in sorted({s["date"] for s in stocks}):
        ex_ref.update(load_exdiv(d))
    for s in stocks:
        ref = ex_ref.get(s["code"])
        if ref:
            s["chg"] = round(s["close"] - ref, 2) if s["close"] > 0 else 0.0
            s["exdiv"] = 1
        prev = ref or s["close"] - s["chg"]
        traded = s["close"] > 0 and s["vol"] > 0
        s["traded"] = traded
        s["pct"] = round(s["chg"] / prev * 100, 2) if traded and prev > 0 else 0.0
        s["limit"] = 0
        if traded and prev > 0 and s["kind"] == "stock":
            up, dn = limit_prices(prev)
            if s["close"] >= up - 1e-6:
                s["limit"] = 1
            elif s["close"] <= dn + 1e-6:
                s["limit"] = -1
    return stocks


def load_exdiv(iso: str) -> dict[str, float]:
    """當天除權息股票的參考價 {代號: 除權息參考價}（上市＋上櫃）。抓不到時回傳空 dict。"""
    ymd = iso.replace("-", "")
    out: dict[str, float] = {}
    try:
        j = get_json(f"{TWSE_RWD}/exRight/TWT49U?startDate={ymd}&endDate={ymd}&response=json", polite=True)
        for r in j.get("data") or []:
            if num(r[4]) > 0:
                out[r[1].strip()] = num(r[4])
        d = get_json(f"https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate={iso.replace('-', '/')}&endDate={iso.replace('-', '/')}&response=json", polite=True)
        for r in (d.get("tables") or [{}])[0].get("data") or []:
            if roc_to_iso(r[0].strip()) == iso and num(r[4]) > 0:
                out[r[1].strip()] = num(r[4])
    except Exception as e:  # 除權息表讀不到時，維持交易所原本的漲跌
        print(f"   除權息參考價讀取失敗：{e}")
    return out


# ---------- 大盤 ----------
def load_indices():
    taiex = None
    for r in get_json(f"{TWSE_OPENAPI}/exchangeReport/MI_INDEX"):
        if r.get("指數") == "發行量加權股價指數":
            sign = -1 if r["漲跌"].strip() == "-" else 1
            taiex = dict(close=num(r["收盤指數"]), chg=sign * num(r["漲跌點數"]),
                         pct=num(r["漲跌百分比"]), date=roc_to_iso(r["日期"]))
    hl = get_json(f"{TPEX_OPENAPI}/tpex_mainborad_highlight")[0]
    tpex_close, tpex_chg = num(hl["CloseIndex"]), num(hl["IndexChange"])
    tpex = dict(
        close=tpex_close, chg=tpex_chg,
        pct=round(tpex_chg / (tpex_close - tpex_chg) * 100, 2) if tpex_close else 0,
        value=num(hl["DailyTradingValue"]) * 1e6,  # 單位：百萬元
        up=int(num(hl["PriceRiseCompanyNumbers"])), down=int(num(hl["PriceDeclineCompanyNumbers"])),
        flat=int(num(hl["PriceFlatCompanyNumbers"])),
        limit_up=int(num(hl["LimitUpCompanyNumbers"])), limit_down=int(num(hl["LimitDownCompanyNumbers"])),
    )
    return taiex, tpex


def parse_count(s: str) -> tuple[int, int]:
    """'795(19)' → (795, 19)"""
    s = s.replace(",", "")
    if "(" in s:
        a, b = s.split("(")
        return int(a), int(b.rstrip(")"))
    return int(s), 0


def load_twse_breadth(ymd: str):
    """上市股票漲跌家數（官方統計，含漲跌停）與市場成交金額。"""
    ms = get_json(f"{TWSE_RWD}/afterTrading/MI_INDEX?date={ymd}&type=MS&response=json", polite=True)
    breadth, value = None, 0.0
    for t in ms.get("tables", []):
        title = t.get("title", "")
        if "漲跌證券數" in title:
            rows = {r[0][:2]: r for r in t["data"]}
            up, lu = parse_count(rows["上漲"][2])
            dn, ld = parse_count(rows["下跌"][2])
            flat = parse_count(rows["持平"][2])[0]
            breadth = dict(up=up, down=dn, flat=flat, limit_up=lu, limit_down=ld)
        if "大盤統計" in title:
            for r in t["data"]:
                if r[0].startswith("總計"):
                    value = num(r[1])
    return breadth, value


def load_institutional(ymd: str):
    """上市三大法人買賣金額。"""
    j = get_json(f"{TWSE_RWD}/fund/BFI82U?type=day&dayDate={ymd}&response=json", polite=True)
    out = {"foreign": 0.0, "trust": 0.0, "dealer": 0.0, "total": 0.0}
    for name, buy, sell, net in j.get("data", []):
        v = num(net)
        if name.startswith("外資"):
            out["foreign"] += v
        elif name.startswith("投信"):
            out["trust"] += v
        elif name.startswith("自營商"):
            out["dealer"] += v
        elif name.startswith("合計"):
            out["total"] = v
    return out


def load_stock_institutional(ymd: str) -> dict[str, dict]:
    """個股三大法人買賣超（股數），上市 T86＋上櫃 OpenAPI。回傳 {代號: {f, t, d, tot}}。"""
    out: dict[str, dict] = {}
    j = get_json(f"{TWSE_RWD}/fund/T86?date={ymd}&selectType=ALLBUT0999&response=json", polite=True)
    for r in j.get("data", []):
        code = r[0].strip()
        out[code] = dict(f=num(r[4]) + num(r[7]), t=num(r[10]), d=num(r[11]), tot=num(r[18]))
    for r in get_json(f"{TPEX_OPENAPI}/tpex_3insti_daily_trading"):
        k = {key.replace(" ", ""): v for key, v in r.items()}
        code = k.get("SecuritiesCompanyCode", "").strip()
        out[code] = dict(
            f=num(k.get("ForeignInvestorsIncludeMainlandAreaInvestors-Difference")),
            t=num(k.get("SecuritiesInvestmentTrustCompanies-Difference")),
            d=num(k.get("Dealers-Difference")),
            tot=num(k.get("TotalDifference")),
        )
    return out


def load_margin(ymd: str):
    """上市信用交易統計：融資金額（億）、融券張數。"""
    j = get_json(f"{TWSE_RWD}/marginTrading/MI_MARGN?date={ymd}&selectType=MS&response=json", polite=True)
    rows = {}
    for t in j.get("tables", []):
        for r in t.get("data") or []:
            rows[r[0]] = r
    fin = rows.get("融資金額(仟元)")
    short = rows.get("融券(交易單位)")
    lots = rows.get("融資(交易單位)")
    if not fin:
        return None
    return dict(
        margin_amt=round(num(fin[5]) / 1e5, 1), margin_chg=round((num(fin[5]) - num(fin[4])) / 1e5, 1),  # 億元
        margin_lots=int(num(lots[5])) if lots else None,
        short_lots=int(num(short[5])) if short else None,
        short_chg=int(num(short[5]) - num(short[4])) if short else None,
    )


# ---------- 加權指數日 K ----------
def month_starts(n: int, today: date):
    y, m = today.year, today.month
    for _ in range(n):
        yield date(y, m, 1)
        m -= 1
        if m == 0:
            y, m = y - 1, 12


def load_taiex_history(today: date, months: int = 25):
    CACHE.mkdir(parents=True, exist_ok=True)
    rows: dict[str, dict] = {}
    for ms in sorted(month_starts(months, today)):
        key = ms.strftime("%Y%m")
        f = CACHE / f"taiex_{key}.json"
        is_past = (ms.year, ms.month) < (today.year, today.month)
        if is_past and f.exists():
            month = json.loads(f.read_text(encoding="utf-8"))
        else:
            ymd = ms.strftime("%Y%m%d")
            ohlc = get_json(f"{TWSE_RWD}/TAIEX/MI_5MINS_HIST?date={ymd}&response=json", polite=True)
            vol = get_json(f"{TWSE_RWD}/afterTrading/FMTQIK?date={ymd}&response=json", polite=True)
            values = {roc_to_iso(r[0]): num(r[2]) for r in vol.get("data", [])}
            month = []
            for r in ohlc.get("data", []):
                d = roc_to_iso(r[0])
                month.append(dict(t=d, o=num(r[1]), h=num(r[2]), l=num(r[3]), c=num(r[4]),
                                  v=round(values.get(d, 0) / 1e8, 2)))  # 成交金額：億元
            if is_past and month:
                f.write_text(json.dumps(month, ensure_ascii=False), encoding="utf-8")
        for r in month:
            rows[r["t"]] = r
    return [rows[k] for k in sorted(rows)]


# ---------- 彙總 ----------
BUCKETS = [
    ("跌停", None), ("< -5%", None), ("-5 ~ -2%", None), ("-2 ~ 0%", None), ("平盤", None),
    ("0 ~ 2%", None), ("2 ~ 5%", None), ("> 5%", None), ("漲停", None),
]


def bucket_of(s) -> int:
    if s["limit"] == -1:
        return 0
    if s["limit"] == 1:
        return 8
    p = s["pct"]
    if p <= -5:
        return 1
    if p <= -2:
        return 2
    if p < 0:
        return 3
    if p == 0:
        return 4
    if p < 2:
        return 5
    if p < 5:
        return 6
    return 7


def summarize_industries(stocks, prev_shares: dict[str, float]):
    total = sum(s["value"] for s in stocks) or 1
    groups: dict[str, list] = {}
    for s in stocks:
        groups.setdefault(s["ind"], []).append(s)
    out = []
    for code, ss in groups.items():
        if code in ("80", "91") or code not in INDUSTRY:
            continue  # 管理股票、存託憑證不列入產業比較
        val = sum(s["value"] for s in ss)
        if val <= 0:
            continue
        wchg = sum(s["pct"] * s["value"] for s in ss) / val
        share = val / total * 100
        lead = max(ss, key=lambda s: s["pct"])
        top = sorted(ss, key=lambda s: -s["value"])[:8]
        out.append(dict(
            fi=round(sum(s["fi"] for s in ss), 2), it=round(sum(s["it"] for s in ss), 2),
            inst=round(sum(s["inst"] for s in ss), 2),
            code=code, name=INDUSTRY[code], value=round(val / 1e8, 2), pct=round(wchg, 2),
            share=round(share, 2),
            share_chg=round(share - prev_shares[code], 2) if code in prev_shares else None,
            up=sum(1 for s in ss if s["pct"] > 0), down=sum(1 for s in ss if s["pct"] < 0),
            flat=sum(1 for s in ss if s["pct"] == 0), n=len(ss),
            lead=dict(code=lead["code"], name=lead["name"], pct=lead["pct"]),
            top=[dict(code=s["code"], name=s["name"], pct=s["pct"], value=round(s["value"] / 1e8, 2)) for s in top],
        ))
    out.sort(key=lambda x: -x["value"])
    return out


def slim(s):
    return dict(code=s["code"], name=s["name"], mkt=s["mkt"], ind=INDUSTRY.get(s["ind"], "其他"),
                close=s["close"], chg=round(s["chg"], 2), pct=s["pct"],
                value=round(s["value"] / 1e8, 2), limit=s["limit"],
                fi=round(s["fi"], 2), it=round(s["it"], 2))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    HIST.mkdir(parents=True, exist_ok=True)
    now = datetime.now(TPE)

    print("1/5 下載上市、上櫃個股行情…")
    stocks = load_stocks()
    data_date = max(s["date"] for s in stocks)
    stocks = [s for s in stocks if s["date"] == data_date]
    traded_all = [s for s in stocks if s["traded"]]
    traded = [s for s in traded_all if s["kind"] == "stock"]  # 市場統計、產業、分布、排行只看普通股
    ymd = data_date.replace("-", "")

    print("2/5 下載指數與櫃買市場統計…")
    taiex, tpex = load_indices()

    print("3/5 下載漲跌家數、三大法人、個股法人、融資融券…")
    twse_breadth, twse_value = load_twse_breadth(ymd)
    inst = load_institutional(ymd)
    margin = load_margin(ymd)
    stock_inst = load_stock_institutional(ymd)
    for s in stocks:  # 法人買賣超金額＝股數 × 收盤價（估算，單位：億元）
        si = stock_inst.get(s["code"], {})
        s["fi"] = si.get("f", 0) * s["close"] / 1e8
        s["it"] = si.get("t", 0) * s["close"] / 1e8
        s["inst"] = si.get("tot", 0) * s["close"] / 1e8
    tpex_inst = {k: round(sum(s[k] for s in traded if s["mkt"] == "上櫃"), 2) for k in ("fi", "it", "inst")}

    print("4/5 下載加權指數歷史 K 線（已結束月份會讀快取）…")
    # K 線只保留到個股資料的同一天，避免指數比個股資料多一天而對不上
    kline = [k for k in load_taiex_history(date.fromisoformat(data_date)) if k["t"] <= data_date]

    # ---------- 完整性檢查：資料源還沒更新齊全就不發布 ----------
    n_twse = sum(1 for s in traded if s["mkt"] == "上市")
    n_tpex = sum(1 for s in traded if s["mkt"] == "上櫃")
    checks = {
        "上市個股行情": n_twse >= 800,
        "上櫃個股行情": n_tpex >= 600,
        "加權指數": bool(taiex) and taiex.get("date") == data_date,
        "上市漲跌家數": twse_breadth is not None,
        "三大法人": inst.get("total", 0) != 0,
        "個股法人": len(stock_inst) >= 1500,
        "融資融券": margin is not None,
        "K 線": bool(kline) and kline[-1]["t"] == data_date,
    }
    missing = [k for k, ok in checks.items() if not ok]
    core_missing = [k for k in missing if k not in OPTIONAL]
    print(f"   資料日 {data_date}｜上市 {n_twse} 檔、上櫃 {n_tpex} 檔｜缺少：{'、'.join(missing) or '無'}")

    old_file = OUT / "market.json"
    if old_file.exists():
        old = json.loads(old_file.read_text(encoding="utf-8"))
        if old.get("date") == data_date and old.get("complete", True) and not FORCE:
            print("已是最新且完整的資料，不需要更新。")
            return 0
        if old.get("date", "") > data_date:
            print(f"線上資料（{old.get('date')}）比這次抓到的（{data_date}）還新，略過。")
            return 0
    # 核心資料（個股行情、指數、法人、K 線）缺任何一項都不發布，就算允許部分資料也一樣：
    # 例如上櫃已更新、上市還沒更新時，資料日會跳到新的一天但整個上市市場是空的。
    if core_missing:
        print(f"核心資料尚未齊全（{'、'.join(core_missing)}），這次不發布（稍後的排程會再試）。")
        return 3
    # 只缺次要資料（融資融券、上市漲跌家數）：到了資料日隔天早上才允許先發布並在網站標示
    if missing and not (ALLOW_PARTIAL or partial_ok(now, data_date)):
        print(f"次要資料尚未公布（{'、'.join(missing)}），先不發布，等下一次排程。")
        return 3

    print("5/5 彙總產業與排行…")
    prev_files = sorted(p for p in HIST.glob("*.json") if p.stem < ymd)
    prev_shares = json.loads(prev_files[-1].read_text(encoding="utf-8")) if prev_files else {}
    industries = summarize_industries(traded, prev_shares)
    (HIST / f"{ymd}.json").write_text(
        json.dumps({i["code"]: i["share"] for i in industries}), encoding="utf-8")

    dist = [0] * len(BUCKETS)
    for s in traded:
        dist[bucket_of(s)] += 1

    market = dict(
        date=data_date,
        complete=not missing,
        missing=missing,
        generated_at=now.strftime("%Y-%m-%d %H:%M"),
        indices=dict(taiex=taiex, tpex=dict((k, tpex[k]) for k in ("close", "chg", "pct"))),
        turnover=dict(  # 單位：億元（上市為全市場總計，含 ETF、權證）
            twse=round(twse_value / 1e8, 1), tpex=round(tpex["value"] / 1e8, 1),
            total=round((twse_value + tpex["value"]) / 1e8, 1),
            prev_twse=kline[-2]["v"] if len(kline) > 1 else None,
        ),
        breadth=dict(
            twse=twse_breadth,
            tpex=dict((k, tpex[k]) for k in ("up", "down", "flat", "limit_up", "limit_down")),
            stocks=dict(  # 普通股（本站計算，用於分布圖）
                up=sum(1 for s in traded if s["pct"] > 0), down=sum(1 for s in traded if s["pct"] < 0),
                flat=sum(1 for s in traded if s["pct"] == 0), total=len(traded),
            ),
            dist=[dict(label=b[0], count=c) for b, c in zip(BUCKETS, dist)],
        ),
        institutional={k: round(v / 1e8, 2) for k, v in inst.items()},  # 億元（上市官方統計）
        institutional_tpex=tpex_inst,  # 億元（上櫃，依個股股數×收盤價估算）
        margin=margin,
        industries=industries,
        movers=dict(
            value=[slim(s) for s in sorted(traded, key=lambda s: -s["value"])[:20]],
            gainers=[slim(s) for s in sorted(traded, key=lambda s: (-s["pct"], -s["value"]))[:20]],
            losers=[slim(s) for s in sorted(traded, key=lambda s: (s["pct"], -s["value"]))[:20]],
            foreign_buy=[slim(s) for s in sorted(traded, key=lambda s: -s["fi"])[:20] if s["fi"] > 0],
            foreign_sell=[slim(s) for s in sorted(traded, key=lambda s: s["fi"])[:20] if s["fi"] < 0],
            trust_buy=[slim(s) for s in sorted(traded, key=lambda s: -s["it"])[:20] if s["it"] > 0],
            limit_up=[slim(s) for s in sorted((s for s in traded if s["limit"] == 1), key=lambda s: -s["value"])],
        ),
        # 全部普通股精簡清單：[代號, 名稱, 市場, 產業, 收盤, 漲跌幅%, 成交值(億), 漲跌停]
        # 供搜尋與產業下鑽使用
        # 普通股與 ETF 都在這份清單（etf＝1 為 ETF）；搜尋、持股、個股頁、選股用
        stocks_fields=["code", "name", "mkt", "ind", "close", "pct", "value", "limit", "fi", "it", "chg", "etf"],
        stocks=[[s["code"], s["name"], s["mkt"], ETF_IND if s["kind"] == "etf" else INDUSTRY.get(s["ind"], "其他"), s["close"], s["pct"],
                 round(s["value"] / 1e8, 3), s["limit"], round(s["fi"], 3), round(s["it"], 3), round(s["chg"], 2), int(s["kind"] == "etf")]
                for s in sorted(traded_all, key=lambda s: -s["value"])],
        sources=["臺灣證券交易所", "證券櫃檯買賣中心"],
    )
    (OUT / "market.json").write_text(json.dumps(market, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (OUT / "taiex.json").write_text(json.dumps(kline, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：{data_date} 盤後，普通股 {len(traded)} 檔、ETF {len(traded_all) - len(traded)} 檔、產業 {len(industries)} 個、K 線 {len(kline)} 根"
          + ("" if not missing else f"（部分資料缺少：{'、'.join(missing)}）"))
    return 0


# 次要資料：晚一點才公布、缺了也不影響主要畫面；其他檢查項目都是核心資料
OPTIONAL = {"融資融券", "上市漲跌家數"}
PARTIAL_AFTER_HOUR = 6  # 資料日隔天幾點以後，只缺次要資料也先發布


def partial_ok(now, data_date):
    """是否已經晚到可以接受只缺次要資料（資料日隔天早上 6 點以後）。

    用實際時間判斷，不依賴是哪一個排程觸發：GitHub 排程可能延遲好幾個小時。"""
    cutoff = datetime.combine(date.fromisoformat(data_date) + timedelta(days=1), dtime(PARTIAL_AFTER_HOUR), TPE)
    return now >= cutoff


# ALLOW_PARTIAL=1：手動執行時強制允許只缺次要資料就發布（核心資料缺漏仍不發布）；FORCE=1：同一天也重新產生
ALLOW_PARTIAL = os.environ.get("ALLOW_PARTIAL") == "1"
FORCE = os.environ.get("FORCE") == "1"

if __name__ == "__main__":
    sys.exit(main())
