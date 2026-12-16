"""方格子「888機器人」沙龍文章索引：每篇文章提到哪些個股，給個股頁連回原文。

方格子官方提供給程式讀取的 markdown 版本（https://vocus.cc/llms.txt「機器可讀表述」）：
  沙龍文章列表 https://vocus.cc/salon/stockin8.md?page=N
  單篇文章     https://vocus.cc/article/<id>.md
只保存標題、日期與提到的股票代號，不保存、不轉載文章內容。

辨識個股：內文「名稱（代號）」寫法裡的代號（要是真的有的股票）、標題裡出現的股票名稱，
以及文章頁的標籤（付費文章的 markdown 只有開頭，標籤是公開的，例如 #環球晶）。
日期取文章頁的 article:published_time（文章 id 的時間是建立草稿的時間，可能早好幾天）。

累積在 pipeline/vocus.json：{"posts": {id: [日期, 標題, [代號…]]}}
輸出 web/data/posts.json：{"by": {代號: [[id, 日期, 標題], …最多 12 篇]}, "latest": [[id, 日期, 標題, [代號…]], …20 篇]}

平常只讀前幾頁新文章；第一次回補：python pipeline/fetch_vocus.py --pages 80
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_market import OUT, SSL_CTX, TPE, UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
STORE = ROOT / "pipeline" / "vocus.json"
SALON = "stockin8"
BASE = "https://vocus.cc"
DELAY = 1.5  # 每次請求間隔（秒），對方格子客氣一點
CODE_RE = re.compile(r"[（(]\s*(\d{4}|00\d{2,4}[A-Z]?)\s*(?:[-－]?KY)?\s*[)）]")
STOP_NAMES = {"中華", "台灣", "大同", "全國", "國際", "第一", "中央", "新光"}  # 太常當一般詞用的簡稱，只認代號
_last = 0.0


def get_text(url: str) -> str:
    global _last
    wait = DELAY - (time.time() - _last)
    if wait > 0:
        time.sleep(wait)
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={**UA, "Accept": "text/markdown" if ".md" in url else "text/html"})
            with urllib.request.urlopen(req, timeout=60, context=SSL_CTX) as r:
                _last = time.time()
                return r.read().decode("utf-8", "ignore")
        except Exception as e:
            if attempt == 2:
                raise RuntimeError(f"下載失敗：{url}（{e}）") from e
            time.sleep(5 * (attempt + 1))
    return ""


def list_page(n: int) -> list[tuple[str, str]]:
    t = get_text(f"{BASE}/salon/{SALON}.md?page={n}")
    sec = t.split("## 近期內容", 1)[-1].split("## 分頁", 1)[0]
    return [(i, re.sub(r"\\(.)", r"\1", title).strip()) for title, i in
            re.findall(r"^- \[(.+)\]\(/article/([0-9a-f]{24})\)", sec, flags=re.M)]


def post_date(oid: str) -> str:
    return datetime.fromtimestamp(int(oid[:8], 16), TPE).strftime("%Y-%m-%d")


def stock_names() -> dict[str, str]:
    m = json.loads((OUT / "market.json").read_text(encoding="utf-8"))
    return {r[0]: r[1] for r in m["stocks"]}


def page_meta(oid: str) -> tuple[list[str], str]:
    """文章頁 HTML 裡的標籤與發佈時間（公開資訊）。id 的時間是建立草稿的時間，可能早好幾天。"""
    t = get_text(f"{BASE}/article/{oid}")
    m = re.search(r'"tags"\s*:\s*\[(.*?)\]', t)
    tags = re.findall(r'"title"\s*:\s*"([^"]+)"', m.group(1)) if m else []
    pub = re.search(r'article:published_time" content="([^"]+)"', t)
    d = post_date(oid)
    if pub:
        d = datetime.fromisoformat(pub.group(1).replace("Z", "+00:00")).astimezone(TPE).strftime("%Y-%m-%d")
    return tags, d


def find_codes(title: str, body: str, names: dict[str, str], by_name: list[tuple[str, str]],
               tags: list[str] = ()) -> list[str]:
    found: list[str] = []
    exact = {nm: c for nm, c in by_name}
    for tg in tags:
        c = tg if tg in names else exact.get(re.sub(r"[*＊]$", "", tg.strip()))
        if c and c not in found:
            found.append(c)
    for c in CODE_RE.findall(title + "\n" + body):
        if c in names and c not in found:
            found.append(c)
    t = title
    for nm, c in by_name:  # 名稱由長到短比對，比對到就挖掉，避免「中華電」又算成「中華」
        if nm in t:
            t = t.replace(nm, "　")
            if c not in found:
                found.insert(0, c)
    return found


def main():
    pages = 3
    if "--pages" in sys.argv:
        pages = int(sys.argv[sys.argv.index("--pages") + 1])
    store = json.loads(STORE.read_text(encoding="utf-8")) if STORE.exists() else {"posts": {}}
    posts: dict = store["posts"]
    names = stock_names()
    by_name = sorted(((re.sub(r"[*＊]$", "", n), c) for c, n in names.items()
                      if len(re.sub(r"[*＊]$", "", n)) >= 2 and n not in STOP_NAMES), key=lambda x: -len(x[0]))

    added = 0
    for n in range(1, pages + 1):
        items = list_page(n)
        if not items:
            break
        fresh = [(i, t) for i, t in items if i not in posts]
        for i, title in fresh:
            body = get_text(f"{BASE}/article/{i}.md")
            tags, d = page_meta(i)
            posts[i] = [d, title, find_codes(title, body, names, by_name, tags)]
            added += 1
        if not fresh and n >= 2 and "--pages" not in sys.argv:
            break  # 平常更新：連續兩頁都看過就停
        if n % 10 == 0:
            STORE.write_text(json.dumps(store, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
            print(f"…已讀到第 {n} 頁，共 {len(posts)} 篇")

    store["posts"] = dict(sorted(posts.items(), key=lambda kv: (kv[1][0], kv[0]), reverse=True))
    STORE.write_text(json.dumps(store, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    by: dict[str, list] = {}
    for i, (d, title, codes) in store["posts"].items():
        for c in codes:
            if len(by.setdefault(c, [])) < 12:
                by[c].append([i, d, title])
    latest = [[i, d, title, codes] for i, (d, title, codes) in list(store["posts"].items())[:20]]
    body = dict(generated_at=datetime.now(TPE).strftime("%Y-%m-%d %H:%M"), source="方格子 vocus「888機器人」沙龍",
                url=f"{BASE}/salon/{SALON}", by=by, latest=latest)
    out = OUT / "posts.json"
    old = json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    if old.get("by") == by and old.get("latest") == latest:
        print(f"方格子文章沒有新的（共 {len(posts)} 篇）。")
        return 0
    out.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"完成：新增 {added} 篇，共 {len(posts)} 篇，{len(by)} 檔個股有相關文章")
    return 0


if __name__ == "__main__":
    sys.exit(main())
