"""個股事件：重大訊息、法說會、股東會、股利公告（上市＋上櫃），每天盤後更新。

重大訊息的開放資料每次只給前一個發言日，所以每天累積到 pipeline/ann/年月.json：
  [發言日, 發言時間, 代號, 主旨, 符合條款, 事實發生日, 說明（截斷）]
法說會就在重大訊息裡（符合條款「第12款」），從說明欄解析日期、時間、地點。

輸出 web/data/events.json（給「持股近期事件」用，只留近期與未來）：
- calls：{代號: [[日期, 時間, 地點, 摘要], …]}  法說會
- meetings：{代號: [[日期, 常會／臨時會, 地點], …]}  股東會
- divs：{代號: [董事會決議日, 現金股利, 股票股利, 進度, 所屬期間]}  上市公司最近的股利決議
- ann：[[發言日, 時間, 代號, 主旨, 類別], …]  上市、上櫃各自最新一個發言日的全部重大訊息；
  類別由主旨關鍵字判斷（見 HEADLINE_RULES），空字串＝例行公告（法說會、子公司取得資產、背書保證等），
  市場總覽「重訊頭條」只挑有類別的
個股頁的重大訊息列表由 build_stocks.py 從 pipeline/ann/ 產生。

資料來源（政府資料開放授權條款第 1 版，須標示來源）：
證交所 OpenAPI 上市公司每日重大訊息 t187ap04_L、股東會公告 t187ap38_L、股利分派 t187ap45_L；
櫃買中心 OpenAPI 上櫃公司每日重大訊息 mopsfin_t187ap04_O、股東會 t187ap41_O。
第一次使用可加 --mops，從公開資訊觀測站法說會一覽表回補本月與下個月的場次（只在本機手動執行）。
"""
from __future__ import annotations

import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE, TPEX_OPENAPI, TWSE_OPENAPI, UA, get_json  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
ANN_DIR = ROOT / "pipeline" / "ann"
CALLS_FILE = ANN_DIR / "calls.json"  # 法說會場次（重大訊息解析＋第一次回補），key = 代號|日期
STOCK_RE = re.compile(r"^(\d{4}|00\d{2,4}[A-Z]?)$")
DESC_MAX = 800
KEEP_PAST = 14  # 已經過去幾天內的事件還留在時間軸上


def roc(s: str) -> str | None:
    """'1151215'、'115/12/15' → '2026-12-15'；空值或格式不對 → None。"""
    s = re.sub(r"\D", "", str(s or ""))
    if len(s) < 6:
        return None
    try:
        y, m, d = int(s[:-4]) + 1911, int(s[-4:-2]), int(s[-2:])
        return datetime(y, m, d).strftime("%Y-%m-%d")
    except ValueError:
        return None


def hhmm(s: str) -> str:
    """'92101' → '09:21'。"""
    s = re.sub(r"\D", "", str(s or "")).zfill(6)
    return f"{s[:2]}:{s[2:4]}"


def clean(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", str(s or "")).replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"[ \t　]+", " ", s).strip()


def pick(r: dict, *keys: str) -> str:
    """欄位名稱偶爾帶空白（例如「主旨 」），容錯取值。"""
    for k in keys:
        for kk in (k, k + " ", " " + k):
            if kk in r:
                return str(r[kk])
    return ""


def parse_call(desc: str, fact: str | None):
    """從第 12 款說明解析法說會日期、時間、地點、摘要。"""
    m = re.search(r"法人說明會之日期[:：]\s*(\d{2,3}/\d{1,2}/\d{1,2})", desc)
    d = None
    if m:  # 115/1/5 這種沒補零的也要能讀
        y, mo, da = m.group(1).split("/")
        d = roc(f"{int(y):03d}{int(mo):02d}{int(da):02d}")
    d = d or fact
    t = re.search(r"法人說明會之時間[:：]\s*([^\n]+)", desc)
    tm = ""
    if t:
        nums = re.findall(r"\d+", t.group(1))
        if nums:
            h = int(nums[0]) + (12 if "下午" in t.group(1) and int(nums[0]) < 12 else 0)
            tm = f"{h:02d}:{int(nums[1]) if len(nums) > 1 else 0:02d}"
    p = re.search(r"法人說明會之地點[:：]\s*([^\n]+)", desc)
    n = re.search(r"法人說明會擇要訊息[:：]\s*([^\n]+)", desc)
    return d, tm, (p.group(1).strip() if p else ""), (n.group(1).strip() if n else "")


# 重訊頭條：依主旨關鍵字分類，由上往下比對，先中先算。法說會另外在持股事件裡，不當頭條。
HEADLINE_SKIP = re.compile(r"法人說明會|法說會|說明會|集中交易市場.{0,6}(公布注意|有異常)|背書保證|資金貸與|衍生性金融商品|捐贈|股務代理|永續長|公司治理主管|發言人|薪資報酬|認股基準日|異議期間|最後過戶日")
HEADLINE_RULES = [
    ("交易異動", r"暫停交易|停止買賣|恢復交易|終止上市|終止櫃檯買賣|下市"),
    ("突發事件", r"駭客|資安|網路攻擊|火災|爆炸|停工|停產|災害|事故"),
    ("澄清報導", r"澄清"),
    ("財報更正", r"重編|重新核閱|財務報告.{0,4}更正|更正.{0,12}財務報告"),
    ("營運數字", r"自結|營收|損益|盈餘(?!分配)|獲利"),
    ("併購合作", r"合併(?!財務|自結|營收|報表|損益)|併購|收購|股份轉換|股份交換|換股|策略聯盟|合資|作為受讓.{0,24}對價"),
    ("股利", r"股利|配息|除權|除息|盈餘分配"),
    ("庫藏股", r"庫藏股"),
    ("籌資", r"私募|現金增資|增資發行|轉換公司債|公司債|減資"),
    ("人事", r"(總經理|董事長|執行長|財務長|營運長).{0,8}(異動|辭任|委任|解任|新任)|全面改選"),
    ("訴訟裁罰", r"訴訟|判決|裁罰|罰鍰|違反"),
]
HEADLINE_RULES = [(cat, re.compile(rx)) for cat, rx in HEADLINE_RULES]


def headline_cat(title: str) -> str:
    if HEADLINE_SKIP.search(title):
        return ""
    sub = bool(re.search(r"^.{0,8}代(重要)?(子|孫)公司|^.{0,6}金控代|^代", title.lstrip("(（")))
    for cat, rx in HEADLINE_RULES:
        if rx.search(title):
            if sub and cat in ("人事", "籌資", "營運數字", "股利"):  # 子公司的例行人事、籌資不當頭條
                return ""
            return cat
    return ""


def load_json(p: Path, default):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else default


def save_json(p: Path, body):
    p.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def collect_ann() -> list[list]:
    rows = []
    for r in get_json(f"{TWSE_OPENAPI}/opendata/t187ap04_L"):
        rows.append((pick(r, "公司代號"), r))
    for r in get_json(f"{TPEX_OPENAPI}/mopsfin_t187ap04_O"):
        rows.append((pick(r, "SecuritiesCompanyCode", "公司代號"), r))
    out = []
    for code, r in rows:
        code = code.strip()
        d = roc(pick(r, "發言日期"))
        if not STOCK_RE.match(code) or not d:
            continue
        desc = clean(pick(r, "說明"))
        out.append([d, hhmm(pick(r, "發言時間")), code, clean(pick(r, "主旨")).replace("\n", ""),
                    pick(r, "符合條款").strip(), roc(pick(r, "事實發生日")), desc[:DESC_MAX]])
    return out


def merge_ann(new: list[list]) -> int:
    """依月份累積，同一則（日期＋時間＋代號＋主旨）不重複。回傳新增幾則。"""
    ANN_DIR.mkdir(parents=True, exist_ok=True)
    added = 0
    by_month: dict[str, list] = {}
    for a in new:
        by_month.setdefault(a[0][:7].replace("-", ""), []).append(a)
    for ym, items in by_month.items():
        p = ANN_DIR / f"{ym}.json"
        old = load_json(p, [])
        seen = {(a[0], a[1], a[2], a[3]) for a in old}
        for a in items:
            if (a[0], a[1], a[2], a[3]) not in seen:
                old.append(a); seen.add((a[0], a[1], a[2], a[3])); added += 1
        old.sort(key=lambda a: (a[0], a[1]), reverse=True)
        save_json(p, old)
    return added


def mops_calls(today: datetime) -> list[list]:
    """公開資訊觀測站法說會一覽表（本月、下個月；上市＋上櫃）。只在第一次回補時用。"""
    out = []
    months = [(today.year, today.month)]
    nxt = (today.replace(day=1) + timedelta(days=32))
    months.append((nxt.year, nxt.month))
    for typek in ("sii", "otc"):
        for y, m in months:
            body = urllib.parse.urlencode(dict(encodeURIComponent=1, step=1, firstin=1, off=1, TYPEK=typek,
                                               year=y - 1911, month=m, co_id="")).encode()
            req = urllib.request.Request("https://mopsov.twse.com.tw/mops/web/ajax_t100sb02_1", data=body, headers=UA)
            with urllib.request.urlopen(req, timeout=60, context=SSL_CTX) as r:
                t = r.read().decode("utf-8", "ignore")
            for row in re.findall(r"<tr[^>]*>(.*?)</tr>", t, flags=re.S):
                cells = [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", c))).strip()
                         for c in re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)]
                if len(cells) >= 6 and STOCK_RE.match(cells[0]):
                    d = roc(cells[2].split("至")[0].strip())
                    if d:
                        out.append([cells[0], d, cells[3][:5], cells[4], cells[5]])
            time.sleep(3)
    return out


def main():
    use_mops = "--mops" in sys.argv
    now = datetime.now(TPE)
    today = now.strftime("%Y-%m-%d")
    since = (now - timedelta(days=KEEP_PAST)).strftime("%Y-%m-%d")

    new = collect_ann()
    added = merge_ann(new)

    # 法說會：重大訊息第 12 款解析 ＋（第一次）觀測站一覽表
    calls = load_json(CALLS_FILE, {})
    for a in new:
        if a[4].replace(" ", "") in ("第12款", "12"):
            d, tm, place, note = parse_call(a[6], a[5])
            if d:
                calls[f"{a[2]}|{d}"] = [a[2], d, tm, place, note]
    if use_mops:
        for c in mops_calls(now):
            calls.setdefault(f"{c[0]}|{c[1]}", c)
    calls = {k: v for k, v in calls.items() if v[1] >= (now - timedelta(days=60)).strftime("%Y-%m-%d")}
    save_json(CALLS_FILE, dict(sorted(calls.items())))
    calls_out: dict[str, list] = {}
    for code, d, tm, place, note in calls.values():
        if d >= since:
            calls_out.setdefault(code, []).append([d, tm, place, note])
    for v in calls_out.values():
        v.sort()

    # 股東會
    meetings: dict[str, list] = {}
    for r in get_json(f"{TWSE_OPENAPI}/opendata/t187ap38_L"):
        code, d = pick(r, "公司代號").strip(), roc(pick(r, "股東常(臨時)會日期-日期"))
        if STOCK_RE.match(code) and d and d >= since:
            meetings.setdefault(code, []).append([d, pick(r, "股東常(臨時)會日期-常或臨時").strip(), ""])
    for r in get_json(f"{TPEX_OPENAPI}/t187ap41_O"):
        code, d = pick(r, "公司代號").strip(), roc(pick(r, "開會日期"))
        if STOCK_RE.match(code) and d and d >= since:
            meetings.setdefault(code, []).append([d, pick(r, "股東常(臨時)會").strip(), clean(pick(r, "開會地點"))])
    for k, v in meetings.items():
        meetings[k] = sorted({tuple(x[:2]): x for x in v}.values())

    # 股利決議（上市；上櫃的開放資料停在 2021，改用除權息預告）
    divs: dict[str, list] = {}
    since_div = (now - timedelta(days=120)).strftime("%Y-%m-%d")
    for r in get_json(f"{TWSE_OPENAPI}/opendata/t187ap45_L"):
        code, d = pick(r, "公司代號").strip(), roc(pick(r, "董事會（擬議）股利分派日"))
        if not STOCK_RE.match(code) or not d or d < since_div:
            continue
        def f(k):
            try:
                return float(pick(r, k) or 0)
            except ValueError:
                return 0.0
        cash = f("股東配發-盈餘分配之現金股利(元/股)") + f("股東配發-法定盈餘公積發放之現金(元/股)") + f("股東配發-資本公積發放之現金(元/股)")
        stock = f("股東配發-盈餘轉增資配股(元/股)") + f("股東配發-法定盈餘公積轉增資配股(元/股)") + f("股東配發-資本公積轉增資配股(元/股)")
        if (cash or stock) and (code not in divs or d > divs[code][0]):  # 不配息的決議不列
            divs[code] = [d, round(cash, 4), round(stock, 4), pick(r, "決議（擬議）進度").strip(), pick(r, "股利所屬期間").strip()]

    last_day = max((a[0] for a in new), default=None)
    ann_recent = sorted(([a[0], a[1], a[2], a[3], headline_cat(a[3])] for a in new), reverse=True)  # 上市、上櫃各自最新的一個發言日

    body = dict(date=last_day, generated_at=now.strftime("%Y-%m-%d %H:%M"),
                source="臺灣證券交易所、證券櫃檯買賣中心 OpenAPI（重大訊息、股東會、股利分派），政府資料開放授權條款第 1 版",
                calls=calls_out, meetings=meetings, divs=divs, ann=ann_recent)
    out_file = OUT / "events.json"
    old = load_json(out_file, {})
    if {k: v for k, v in old.items() if k != "generated_at"} == {k: v for k, v in body.items() if k != "generated_at"}:
        print(f"個股事件沒有變動（重大訊息新增 {added} 則）。")
        return 0
    save_json(out_file, body)
    print(f"完成：重大訊息新增 {added} 則（{last_day}）、法說會 {sum(map(len, calls_out.values()))} 場、"
          f"股東會 {sum(map(len, meetings.values()))} 場、股利決議 {len(divs)} 檔")
    return 0


if __name__ == "__main__":
    sys.exit(main())
