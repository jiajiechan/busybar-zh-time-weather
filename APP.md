# ZH-Time-Weather — 中文时钟天气 BUSY Bar 应用

> `app.jaychen.time-zh` · v0.0.1 · 适配 BUSY Bar API 27.12.0+ · 2026-12-13

在 72×16 像素的 BUSY Bar 小屏幕上展示中文时钟、日期、实时天气与三天预报的 JS 应用。固件内 JerryScript 运行时执行，无 Node/浏览器依赖。

---

## 功能总览

| 页面 | 内容 | 交互 |
|---|---|---|
| **第 1 页 · 时钟** | 中文时段（早上/下午/深夜）、`HH:MM:SS`、英文日期、实时温度 | 常驻 |
| **第 2 页 · 预报** | 「城市名 + 今天/明天/后天」滚动跑马灯，自动从右往左循环 | 短按 `ok` 或拧旋钮翻页 |
| **第 3 页 · 详情** | 湿度 / 风向风力 / 降水量 / 天气现象，每 3 秒自动轮换 | 短按 `ok` 或拧旋钮翻页 |

**附加能力：**
- 气象灾害预警 overlay（全屏滚动白字 + 3 分钟倒计时 + 报警音，按 `back` 提前关闭）
- 自定义像素图标（8×8 彩色正面 / 11×11 灰度背面）
- `start` 键触发内置 beep 提示音（动态 TTS 已搁置，见"已知限制"）

---

## 按键映射

| 按键 | 动作 |
|---|---|
| `ok`（短按） | 翻到下一页（三页循环） |
| `encoder`（旋钮） | 顺时针下一页 / 逆时针上一页 |
| `start`（短按） | 播一声内置 `beep.snd` |
| `back`（短按） | 关闭预警 overlay；无 overlay 时退出应用 |

---

## 项目结构

```
time-zh/
├── src/
│   ├── main.ts              主程序：draw 循环、三页布局、输入处理、预警 overlay、start 键
│   ├── weather.ts            心知天气 client（now / daily / alarm）
│   ├── appmeta/
│   │   ├── manifest.json    id/name/version/api_version/heap_size_kib
│   │   ├── settings.json     用户可配置项（seniverse_key、city）
│   │   ├── icon_front_8x8.png   正面图标（8×8 彩色像素）
│   │   └── icon_back_11x11.png  背面图标（11×11 灰度 ZH 字样）
│   └── sounds/
│       └── ding.wav          预警提示音（打包进 resources/）
├── shared/
│   ├── device.ts             BUSY Bar API 客户端实例
│   └── settings.ts           @shared/settings 读取助手
└── dist/
    └── app.jaychen.time-zh.tgz   构建产物（20.9 KB）
```

---

## 数据源

### 天气：心知天气（Seniverse）

- 接口：`https://api.seniverse.com/v3/weather/{now,daily,alarm}.json`
- 选心知而非和风天气（QWeather）的原因：**和风专属主机强制 gzip 压缩响应，设备芯片/固件/JS 运行时三层均无解压能力**（详见"已知限制"第 5 节）。心知不压缩响应，DigiCert 证书链设备信任。
- 刷新频率：15 分钟一次（`WEATHER_REFRESH_MS = 15 * 60 * 1000`）
- 城市优先级：后台设置了 `city` 就用它；留空则用 `location=ip` 自动定位
- 第 2 页跑马灯前缀使用心知返回的实际城市名（`results[0].location.name`，如"广州市"）

### 设置读取（双路径兜底）

1. 优先读运行时 `globalThis.Settings.load()`（部分固件不实现，返回 null）
2. 失败则 fetch 设备本地 API `http://127.0.0.1/api/apps/settings?app_id=app.jaychen.time-zh`
3. 最后回退代码默认值

---

## 字体与渲染规则

设备仅有三种字体，约束较强：

| 字体 | 用途 | 限制 |
|---|---|---|
| `global` | 中文（时段、天气现象、城市名、预警文字） | 仅含常用汉字 + 数字；不含 `%`、`mm`、`℃`、`.`，渲染为豆腐块 |
| `bold` | 时钟 `HH:MM:SS` | 仅拉丁数字 |
| `small` | 日期、温度、湿度数字、降水数值、翻页圆点 | 仅拉丁字符 |

**生僻字兜底**：`global` 字库不含"霾""浮尘""扬沙""沙尘暴"，代码里 `safeWeatherText()` 把这些映射成"雾""尘"。

---

## 部署流程

```bash
# 1. 构建
npm run build

# 2. 上传到设备（设备 IP 见下）
curl -X POST -H "Content-Type: application/octet-stream" \
  --data-binary @dist/app.jaychen.time-zh.tgz \
  http://10.0.4.20/api/apps/stage
# → 返回 {"install_key": <数字>}

# 3. 安装
curl -X POST "http://10.0.4.20/api/apps/install?install_key=<数字>"

# 4. 启动
curl -X POST "http://10.0.4.20/api/apps/launch?app_id=app.jaychen.time-zh"
```

> 设备默认 IP：`http://10.0.4.20`（Wi-Fi 连接）。`busy-cli app install --addr <host>` 也可用，但该 CLI 的 stage 上传在当前固件下偶发 `UND_ERR_RES_CONTENT_LENGTH_MISMATCH`，手动 curl 更稳。

---

## 预警 overlay 逻辑

- 触发：`fetchWeather` 返回 `alarms.length > 0` 时
- 展示：全屏白色滚动警示文字（`<级别><类型>预警`）+ 3 分钟倒计时 + `<<< back` 提示
- 提示音：尝试播放 `resources/ding.wav`（设备若不识别 .wav 会静默降级）
- 关闭：按 `back` 键提前关闭；倒计时结束自动消失

---

## 已知限制与搁置项

### 1. 动态云端 TTS（语音朗读）— 已搁置

曾尝试按 `start` 键触发百度翻译 TTS 合成中文 mp3 并播放，链路在"设备内上传音频"一步被固件拦死：

| 尝试路径 | 结果 |
|---|---|
| Google Translate TTS | 设备网络不可达（被墙） |
| 百度翻译 TTS 合成 | ✅ 免 key 可达，返回 mp3 |
| 设备内下载 mp3（`arrayBuffer()`） | ✅ 成功（63 KB） |
| 设备内上传到播放目录 | ❌ **一律 403**（`/api/assets/upload` 对 JS app 进程拒绝） |

`device.AssetsUpload` 方法存在但调用返回 403；裸 `fetch` 带 `X-API-Token` 头也被运行时剥离或设备 HTTP 层拒绝。这是固件安全策略，非代码问题。

**当前实现**：`start` 键仅播放内置 `beep.snd` 作为听觉反馈。`speakCurrentPage()` 函数保留为钩子，未来若固件开放 app 写资源目录权限，只需替换函数体即可重启动态 TTS。

### 2. 声音格式

设备官方支持 `.snd`（Sun/NeXT），不保证支持 `.mp3`/`.wav`。项目内 `ding.wav` 会被打入 `resources/`，固件若不识别则静默。

### 3. 日志

- JS `console.log` **不进设备日志缓冲区**
- 只有 `console.error` 会被捕获到 `/ext/log.txt`
- 拉日志：`curl -X POST http://<ip>/api/log_dump` → `curl http://<ip>/api/storage/read?path=/ext/log.txt`

### 4. 字体豆腐块

凡 `%`、`mm`、`℃`、`.` 等符号必须用 `small` 字体渲染；`global` 字体渲染这些会变成方框。

### 5. 和风天气（QWeather）gzip 不可用 — 已排除

曾尝试从心知迁移到和风（免费额度更大、数据更全、含预警），被 gzip 压缩链封死，三层全链路均无解压能力：

| 层 | gzip 能力 | 证据 |
|---|---|---|
| 芯片硬件 STM32U5 | ❌ 无 | ST 数据手册仅列 AES/PKA/HASH/TRNG/OTFDec，全系列无压缩解压引擎 |
| 固件 RTOS | ❌ 无 | 设备日志只有 `TlsCrypto GetCertificate/SignMessage`（TLS 硬件加密），无 zlib |
| JerryScript 运行时 | ❌ 无 | 探针枚举 `globalThis`：`zlib/gzip/decompress/DecompressionStream` 全部 `undefined` |

和风服务器无视 `Accept-Encoding: identity` 请求头，**强制返回 `content-encoding: gzip`**，客户端无法绕开。设备内 `res.json()` 拿到压缩二进制，解析失败，温度显示 `--`。

和风官方 gzip 文档（https://dev.qweather.com/docs/best-practices/gzip/）只列 C#/Dart/Go/Java/Python/Ruby 六种运行时方案，**全部依赖运行时自带 gzip 库**，无 JavaScript/JerryScript 方案，也无"关闭 gzip"的控制台开关。

**结论**：和风在这台设备上物理上不可用，与 key、接口版本、证书无关。回退到心知（不压缩响应、DigiCert 证书、已验证跑通）是当前最优解。

---

## 用户配置项（settings.json）

| 字段 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `seniverse_key` | string | 空（用户必填） | 心知天气 API key。**免费版 key 不含预警权限**，需付费版才能显示气象灾害预警 |
| `city` | string | `guangzhou` | 城市拼音名。**留空则用 IP 自动定位** |

---

## 设备访问

- 设备 IP：`10.0.4.20`
- 管理员密码：见设备 App 内「设备设置 → API 访问密码」（用于 `X-API-Token` 头鉴权，可换成长 token）
- 完整 API 规范：`curl http://10.0.4.20/openapi.yaml`（3843 行）
- 文档页面：`http://10.0.4.20/docs`

---

## 版本历史

| 版本 | 日期 | 变更 |
|---|---|---|
| 0.0.1 | 2026-12-13 | 首版：三页布局、心知天气、城市兜底、预警 overlay、自定义像素图标、start 键 beep。动态 TTS 因上传 403 搁置；和风天气因强制 gzip 设备无解压能力排除，回退心知 |
