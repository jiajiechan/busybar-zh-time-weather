#!/usr/bin/env python3
"""
和风天气 gzip 解压代理（本地运行）。

问题：和风专属主机（*.re.qweatherapi.com）强制 gzip 压缩响应，
BUSY Bar 设备的 JS 运行时没有解压能力（无 zlib/DecompressionStream），
直接 fetch 和风会拿到压缩二进制，res.json() 解析失败。

这个代理跑在你的电脑（局域网内），负责：
1. 接收设备发来的明文 HTTP 请求（路径 = 和风 API 路径，如 /v7/weather/now）
2. 转发到和风专属主机，自动解压 gzip 响应
3. 把明文 JSON 返回给设备（设备可直接 res.json()）

用法：
  1. 把 QWEATHER_HOST 改成你的和风专属主机（如 pg3wt5nvev.re.qweatherapi.com）
  2. python3 qweather_proxy.py
  3. 设备设置页「和风代理 API URL」填 http://<你的电脑IP>:8765

依赖：仅 Python 标准库，无需 pip install。
"""

import gzip
import json
import sys
import urllib.request
from http.server import HTTPServer, BaseHTTPRequestHandler

# ===== 配置 =====
QWEATHER_HOST = "pg3wt5nvev.re.qweatherapi.com"  # ← 改成你的专属主机
LISTEN_PORT = 8765
# ================

UPSTREAM = f"https://{QWEATHER_HOST}"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = f"{UPSTREAM}{self.path}"
        try:
            req = urllib.request.Request(url, headers={"Accept-Encoding": "identity"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                body = resp.read()
                # 和风无视 Accept-Encoding: identity 仍返回 gzip，这里兜底解压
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
        # 简化日志，只打请求行
        sys.stderr.write(f"[proxy] {self.path}\n")


if __name__ == "__main__":
    print(f"和风代理监听 http://0.0.0.0:{LISTEN_PORT} → {UPSTREAM}")
    print("设备设置页「和风代理 API URL」填 http://<本机IP>:" + str(LISTEN_PORT))
    HTTPServer(("0.0.0.0", LISTEN_PORT), Handler).serve_forever()
