# ZH‑Time‑Weather 中文时钟天气
> BUSY Bar 应用 | `app.jaychen.time‑zh` | v0.0.2 | 适配 API 27.12.0+

## 📖 简介
专为 **BUSY Bar（72×16 LED点阵屏）** 开发的中文时钟天气应用，运行于设备内置 JerryScript，**无需浏览器、Node.js**。在狭长小屏上提供中文时段时钟、日期、实时天气、三日预报、气象灾害预警能力，配套定制双状态像素图标，适配设备正反两面显示。

> **双数据源**：默认心知天气（直连）；可选和风天气（通过自建 gzip 解压代理）。设备三层（芯片/RTOS/JerryScript）无 gzip 解压能力，和风强制 gzip 响应，需代理中转解压。

![2026-12-13-15-51-23.avif](https://user73872.na.imgto.link/public/20261213/9f0ccda77fcd711bbcdded49-2026-12-13-15-51-23.avif)

## ✨ 核心功能
### 三页循环界面
1. **时钟页（常驻首页）**
中文时段（早上 / 下午 / 深夜）、时分秒时钟、日期、实时温度。
2. **预报页**
城市名 + 今天/明天/后天预报，**横向跑马灯滚动**展示。
3. **详情页**
湿度、风向风力、降水量、天气现象，每3秒自动轮换切换。

### 气象灾害预警 overlay
- 获取到气象预警时，全屏滚动白色警示文字：`<预警级别><灾害类型>预警`
- 附带3分钟自动倒计时，支持预警提示音；按下 `back` 按键可以手动提前关闭弹窗
- 预警优先级高于普通页面，发生灾害时强制弹出提醒

![2026-12-13-16-58-03.avif](https://user73872.na.imgto.link/public/20261213/fa84d862d6fee3bbe99452f9-2026-12-13-16-58-03.avif)

### 图标资源
- `icon_front_8x8.png`：正面8×8彩色像素图标（前台列表显示，带有中文元素）
- `icon_back_11x11.png`：背面11×11灰度像素图标（翻转朝墙显示，ZH标识）

### 按键交互
|按键|功能|
|---|---|
|ok（短按）|页面循环翻页|
|encoder旋钮|顺时针下一页、逆时针上一页|
|start（短按）|播放内置 beep 提示音|
|back（短按）|关闭预警弹窗；无弹窗则退出App|

## ⚙️ 配置项 `settings.json`
|字段|说明|默认值|
|---|---|---|
|`provider`|数据源选择：`seniverse`（心知天气）/ `qweather`（和风天气，走代理）|`seniverse`|
|`seniverse_key`|心知天气API密钥；**免费版不支持灾害预警，预警需要付费密钥**|空（用户必填）|
|`qweather_key`|和风天气API密钥（免费版支持灾害预警）|空|
|`qweather_api_url`|和风代理 URL，如 `https://api.example.com`（根据自己需求有端口就要加:端口号）|空|
|`city`|城市拼音名（两个数据源通用）；|空guangzhou|

> 数据刷新间隔：**15分钟** 更新一次天气信息。

![2026-12-13-15-55-10.avif](https://user73872.na.imgto.link/public/20261213/79066680b8872976661b26cc-2026-12-13-15-55-10.avif)

## 📦 部署安装
### 构建
```bash
npm run build
```
输出产物：`dist/app.jaychen.time‑zh.tgz`（约20.9KB）

### HTTP API 安装（推荐，规避busy-cli长度bug）
```bash
# 1.上传安装包
curl -X POST -H "Content‑Type: application/octet‑stream" \
  --data‑binary @dist/app.jaychen.time‑zh.tgz \
  [http://10.0.4.20/api/apps/stage](http://10.0.4.20/api/apps/stage)

# 2.使用返回的install_key执行安装
curl -X POST "[http://10.0.4.20/api/apps/install?install_key=](http://10.0.4.20/api/apps/install?install_key=)<返回数字>"

# 3.启动应用
curl -X POST "[http://10.0.4.20/api/apps/launch?app_id=app.jaychen.time](http://10.0.4.20/api/apps/launch?app_id=app.jaychen.time)‑zh"
```

> 设备默认Wi‑Fi地址：`10.0.4.20`

## 🔧 和风 gzip 中转搭建（可选）
设备三层（芯片/RTOS/JerryScript）无 gzip 解压能力，和风 API 强制返回 gzip 响应，需自建代理中转解压。代理脚本：[proxy/qweather_proxy.py](proxy/qweather_proxy.py)，仅依赖 Python 标准库，Python 3.9+ 兼容。

### 架构
```
设备 (JerryScript)
  → HTTPS 443 (你的域名，Nginx + SSL证书)
  → 127.0.0.1:18765 (Python 代理，纯转发+gzip解压)
  → pg3wt5nvev.re.qweatherapi.com (和风专属主机)
```

### 部署步骤
1. **部署代理脚本**
   ```bash
   # 上传 proxy/qweather_proxy.py 到服务器，修改 QWEATHER_HOST 为你的和风专属主机
   # 启动（后台运行）
   nohup python3 proxy/qweather_proxy.py > /var/log/qweather_proxy.log 2>&1 &
   ```

2. **Nginx 反向代理 + SSL证书（宝塔面板可直接使用网站->fx代理）**
   ```nginx
   server {
     listen 443 ssl;
     server_name api.example.com;

     ssl_certificate     /path/to/fullchain.pem;
     ssl_certificate_key /path/to/privkey.pem;

     location / {
       proxy_pass http://127.0.0.1:18765;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
     }
   }
   ```

3. **宝塔守护（计划任务）**
   在宝塔面板添加计划任务：每 5 分钟执行 `pgrep -f qweather_proxy.py || nohup python3 /path/to/qweather_proxy.py &`，确保代理进程常驻。

4. **App 配置**
   在 `settings.json` 中设置：
   ```json
   {
     "provider": "qweather",
     "qweather_key": "你的和风API密钥",
     "qweather_api_url": "https://api.example.com"
   }
   ```

> 代理职责纯粹：只转发请求 + 解压 gzip 响应。城市名→LocationID 解析由 App 端 JS 完成，无需代理参与。

## 📝 字体渲染说明
设备内置3套字体，有严格字符限制：
1. **global（中文）**：用于汉字（时段、城市、预警、天气），**不支持 `℃ % . mm` 符号，渲染会出现方框豆腐块**。
2. **bold**：仅拉丁数字，用于大字体时钟 `HH:MM:SS`。
3. **small**：拉丁字符，用于日期、温度、数值、翻页指示点。

> 生僻气象词兼容：霾、浮尘、扬沙、沙尘暴，内置函数自动降级映射为“雾”“尘”，避免方框乱码。

## ⚠️ 已知限制 & 搁置功能
1. **云端TTS语音朗读（搁置）**
固件安全策略限制JS应用无法上传音频资源，百度TTS拿到MP3后无法写入设备播放目录。保留函数钩子，未来固件开放权限即可启用；当前仅使用内置beep提示音。

2. **音频格式**
设备原生优先支持 `.snd`；打包的 `ding.wav` 预警提示音，固件不识别时自动静默，不会报错。

3. **日志输出**
`console.log` 不会写入设备日志；调试只可用 `console.error`。
获取日志命令：
```bash
curl -X POST [http://10.0.4.20/api/log_dump](http://10.0.4.20/api/log_dump)
curl [http://10.0.4.20/api/storage/read?path=/ext/log.txt](http://10.0.4.20/api/storage/read?path=/ext/log.txt)
```

4. **和风天气 gzip 限制（已通过代理解决）**
设备芯片STM32U5、RTOS固件、JerryScript三层**完全没有gzip解压能力**，和风强制返回gzip压缩响应，`Accept‑Encoding: identity` 请求头无法生效。v0.0.2 起通过自建 Python 代理中转解压解决，详见下文「和风 gzip 中转搭建」章节。

## 📁 项目目录结构
```
time‑zh/
├── src/
│   ├── main.ts              # 主逻辑：渲染循环、翻页、按键、预警弹窗
│   ├── weather.ts           # 双数据源：心知天气（直连）+ 和风天气（经代理）
│   ├── appmeta/
│   │   ├── manifest.json    # App元数据ID、版本、API版本、堆内存
│   │   ├── settings.json    # 用户配置
│   │   ├── icon_front_8x8.png
│   │   └── icon_back_11x11.png
│   └── sounds/
│       └── ding.wav         # 预警提示音
├── shared/
│   ├── device.ts            # BUSY Bar设备API封装
│   └── settings.ts         # 设置读取兼容（双路径兜底）
├── proxy/
│   └── qweather_proxy.py    # 和风gzip解压代理（纯转发，Python标准库）
└── dist/
    └── app.jaychen.time‑zh.tgz
```

> 设置读取兜底逻辑：优先调用运行时`globalThis.Settings.load()`；失败则调用设备本地http设置接口；最后回退内置默认配置。

## 📌版本记录
- **v0.0.2 | 2026‑12‑15**
新增和风天气双数据源支持（经自建 gzip 代理中转）；新增 `provider`/`qweather_key`/`qweather_api_url` 配置项；城市名拼音通用支持；App 端 JS 完成和风城市→LocationID 解析；附带 `proxy/qweather_proxy.py` 代理脚本。
- **v0.0.1 | 2026‑12‑13**
首版发布；三页中文界面、心知天气接入、IP定位、灾害预警Overlay、双像素图标；TTS语音因固件权限搁置；排除和风天气，解决gzip不兼容问题。

## 📎补充提示
1. 使用预警功能，**必须更换为心知付费版API Key，免费Key没有alarm预警接口权限**。
2. 设备时间必须准确，HTTPS证书校验依赖系统时间。
3. 可以访问设备内置文档：`[http://10.0.4.20/docs](http://10.0.4.20/docs)`、openapi.yaml 获取完整设备API参考。
