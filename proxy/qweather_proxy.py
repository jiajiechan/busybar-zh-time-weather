#!/usr/bin/env python3
"""
和风天气 gzip 解压代理（纯转发版）。

架构：
  设备 → https://api.jay.tg (443/8765, Nginx+SSL) → 127.0.0.1:18765 (本脚本) → 和风

职责：只转发请求 + 解压和风 gzip 响应。城市名→LocationID 解析由 app 端 JS 完成。
依赖：仅 Python 标准库。
"""

import gzip
import json
import sys
import urllib.request
from http.server import HTTPServer, BaseHTTPRequestHandler

# ===== 配置 =====
QWEATHER_HOST = "pg3wt5nvev.re.qweatherapi.com"  # ← 你的和风专属主机
LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = 18765
# ================

UPSTREAM = f"https://{QWEATHER_HOST}"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = f"{UPSTREAM}{self.path}"
        try:
            req = urllib.request.Request(url, headers={"Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                body = resp.read()
                if resp.headers.get("Content-Encoding", "").lower() == "gzip":
                    body = gzip.decompress(body)
                data = json.loads(body)
                payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
        except Exception as e:
            err = json.dumps({"error": str(e)}, ensure_ascii=False).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(err)))
            self.end_headers()
            self.wfile.write(err)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[proxy] {self.path}\n")


if __name__ == "__main__":
    print(f"和风代理监听 http://{LISTEN_HOST}:{LISTEN_PORT} → {UPSTREAM}")
    HTTPServer((LISTEN_HOST, LISTEN_PORT), Handler).serve_forever()
