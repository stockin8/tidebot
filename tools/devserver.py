"""本機預覽用的小伺服器：跟 python -m http.server 一樣，但叫瀏覽器不要快取，
改完程式重新整理就一定是最新版（正式網站另有版本號機制，不受影響）。

用法：python tools/devserver.py [埠號，預設 8765]
"""
import functools
import http.server
import sys
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(NoCacheHandler, directory=str(WEB))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as httpd:
        print(f"TideBot 本機預覽：http://localhost:{port}")
        httpd.serve_forever()
