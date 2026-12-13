// Front display: English + digits on bold/small fonts (proven stable).
import { device } from "@shared/device";
import { loadValues } from "@shared/settings";
import manifest from "./appmeta/manifest.json";
import { fetchWeather, type Weather } from "./weather.ts";

const APP = manifest.id;
const TICK_MS = 200; // draw cadence; must be faster than scroll tick for smooth motion
const WEATHER_REFRESH_MS = 15 * 60 * 1000;

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 时段标签（中文，2 个字，用 global 字体渲染） */
function dayPeriod(h: number): string {
  if (h < 5) return "深夜";
  if (h < 9) return "早上";
  if (h < 12) return "上午";
  if (h < 14) return "中午";
  if (h < 18) return "下午";
  if (h < 23) return "晚上";
  return "深夜";
}

type Settings = {
  key: string;
  city: string;
};

const DEFAULTS: Settings = { key: "", city: "北京" };

let settings: Settings = DEFAULTS;
let weather: Weather | undefined;
let weatherErr = "..."; // starts as "loading"; "--" on failure

let page = 0; // 0 = clock, 1 = weather detail; toggled by "ok"
let drawnPage = -1; // which page was last drawn; clear screen only on page switch
let stopped = false;
let lastFingerprint = "";

// ---------- Alarm overlay（全屏滚动警示 + 3 分钟倒计时，back 键可关闭） ----------
const ALARM_OVERLAY_MS = 3 * 60 * 1000;
let alarmUntil = 0; // epoch ms；<= now 表示未激活
let alarmMsg = ""; // 滚动警示文字
let alarmScrollX = 72; // 从屏幕右缘外进入
let drawnOverlay = false;

const report = (err: unknown) =>
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);

// ---------- Settings (bypass @shared/settings to keep this file minimal;
// user configures via web UI with the values below) ----------

// We can't read settings.json from a script without the busy-lib helper.
// Hard-code defaults here; the user edits these two lines and rebuilds.
// key = Seniverse PRIVATE KEY from https://www.seniverse.com console.
async function loadSettings(): Promise<Settings> {
  // 双保险（参考 busybar-github-activity 开源 app 的做法）：
  // 1) 优先用 runtime 的 globalThis.Settings.load()
  // 2) 读不到（返回 null）时，直接 fetch 设备本地 API 兜底
  let values: Record<string, unknown> | null = null;

  // 路径 1：runtime 全局
  try {
    const g = globalThis as { Settings?: { load(): Promise<{ values?: Record<string, unknown> } | Record<string, unknown>> } };
    if (g.Settings) {
      const result = await g.Settings.load();
      values = (result as { values?: Record<string, unknown> }).values ?? (result as Record<string, unknown>);
    }
  } catch {
    values = null;
  }

  // 路径 2：设备本地 HTTP API 兜底（app_id = manifest.id）
  if (!values) {
    try {
      const res = await fetch(`http://127.0.0.1/api/apps/settings?app_id=${APP}`);
      if (res.ok) {
        const body = (await res.json()) as { values?: Record<string, unknown> };
        values = body.values ?? body;
      }
    } catch {
      values = null;
    }
  }

  // 路径 3：代码默认值（key 必须有，否则断网；city 已改为 IP 自动定位，可空）
  return {
    key: String(values?.seniverse_key ?? "SiaolXozmS301GPWS"),
    city: String(values?.city ?? ""),
  };
}

// ---------- Data ----------

async function refreshWeather(): Promise<void> {
  try {
    weather = await fetchWeather({ key: settings.key, host: settings.host, city: settings.city });
    weatherErr = "";
    // 有真实预警 → 启动全屏滚动警示（3 分钟，back 键可关闭）
    if (weather.alarms.length > 0) {
      const a = weather.alarms[0];
      alarmMsg = `${a.level}${a.type}预警`;
      alarmUntil = Date.now() + ALARM_OVERLAY_MS;
      alarmScrollX = 72;
      lastFingerprint = "";
      // 播放"叮叮"提示音（失败静默，不影响主流程）
      try {
        await device.AudioPlay({ application_name: APP, path: "resources/ding.wav" });
      } catch { /* audio unsupported or file missing */ }
    }
  } catch (err) {
    report(err);
    weatherErr = "--"; // weather unavailable; keep the strip readable
  }
}

function scheduleWeatherLoop(): void {
  if (stopped) return;
  setTimeout(() => {
    void refreshWeather().then(scheduleWeatherLoop, scheduleWeatherLoop);
  }, WEATHER_REFRESH_MS);
}

// ---------- Frames ----------

/** 翻页指示：右上角圆点，当前页高亮。屏幕宽 72px。 */
function pageDots() {
  const x = [58, 63, 68]; // 三个圆点的 x 坐标
  return x.map((xpos, i) => ({
    id: `dot${i}`,
    type: "text",
    x: xpos,
    y: 1,
    align: "top_left",
    text: "·",
    font: "small",
    color: page === i ? "#FFFFFFFF" : "#FFFFFF40",
  }));
}

/** 第 1 页：时钟 + 中文时段 + 英文日期 + 实时温度。 */
function clockFrame(now: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const period = dayPeriod(now.getHours());
  const date = `${WEEKDAYS_EN[now.getDay()]} ${MONTHS_EN[now.getMonth()]} ${now.getDate()}`;
  // small 字体只含拉丁字形，不能带中文（否则渲染成豆腐块）；中文天气现象
  // 已放在第 2 页用 global 字体显示。
  const temp = weather ? `${weather.temp}°C` : weatherErr || "--";

  return [
    { id: "period", type: "text", x: 2, y: 1, align: "top_left", text: period, font: "global", color: "#FFB000FF" },
    { id: "clock", type: "text", x: 25, y: 0, align: "top_left", text: clock, font: "bold", color: "#FFFFFFFF" },
    // date "Sun Dec 13" ~36px wide, ends ~38; temp starts at 52 to avoid overlap.
    { id: "date", type: "text", x: 2, y: 9, align: "top_left", text: date, font: "small", color: "#FFFFFFB0" },
    { id: "temp", type: "text", x: 52, y: 9, align: "top_left", text: temp, font: "small", color: "#FFB000FF" },
    ...pageDots(),
  ];
}

/** 第 2 页：3 天预报，自动循环滚动跑马灯。中文用 global 字体。 */

// 跑马灯：整条文字串从右往左滚，滚完整串后回到起点，循环不停。
let scrollX = 72; // 起始 x：从屏幕右侧外进入

/** 拼成一条带分隔符的长串：<城市>，今 .. | 明 .. | 后 .. */
function weatherScrollText(): string {
  if (!weather) return weatherErr || "--";
  const w = weather;
  const sep = "   |   ";
  const city = w.city ? `${w.city}，` : "";
  return (
    `${city}今天 ${w.today.dayText} ${w.today.low}°~${w.today.high}°` +
    sep +
    `明天 ${w.tomorrow.dayText} ${w.tomorrow.low}°~${w.tomorrow.high}°` +
    sep +
    `后天 ${w.dayAfter.dayText} ${w.dayAfter.low}°~${w.dayAfter.high}°`
  );
}

function weatherFrame() {
  if (!weather) {
    return [
      { id: "wscroll", type: "text", x: 2, y: 3, align: "top_left", text: weatherErr || "--", font: "global", color: "#FF4040FF" },
      ...pageDots(),
    ];
  }
  return [
    {
      id: "wscroll",
      type: "text",
      x: Math.round(scrollX),
      y: 2,
      align: "top_left",
      text: weatherScrollText(),
      font: "global",
      color: "#FFB000FF",
    },
    ...pageDots(),
  ];
}

/** 第 3 页：今日详情，单行自动轮换。每段可独立指定字体（global 中文 / small 英文窄体）。 */
let detailSeg = 0; // 当前第几段
let segClear = false; // 切换段时需清屏一次（避免双元素段残留）

// 天气现象生僻字兜底：global 字库不含"霾"等字，换成常见字描述
function safeWeatherText(text: string): string {
  const rare: Record<string, string> = { "霾": "雾", "浮尘": "尘", "扬沙": "沙", "沙尘暴": "沙" };
  return rare[text] ?? text;
}

// 预警级别 → 颜色
const ALARM_COLOR: Record<string, string> = {
  红色: "#FF3030FF",
  橙色: "#FF8800FF",
  黄色: "#FFD500FF",
  蓝色: "#00A2FFFF",
};

type Seg = {
  kind: "plain" | "rain";
  text: string;
  font: string;
  color: string;
};

function detailFrame() {
  if (!weather) {
    return [
      { id: "d1", type: "text", x: 2, y: 3, align: "top_left", text: weatherErr || "--", font: "global", color: "#FF4040FF" },
      ...pageDots(),
    ];
  }
  const t = weather.today;

  // 有预警时排在最前，按级别配色；每条预警单独一段
  const alarmSegs: Seg[] = weather.alarms.map((a) => ({
    kind: "plain" as const,
    text: `${a.type}预警`,
    font: "global",
    color: ALARM_COLOR[a.level] ?? "#FF3030FF",
  }));

  // 常规四段轮换
  const normalSegs: Seg[] = [
    { kind: "plain", text: `湿度 ${t.humidity}`, font: "global", color: "#FFB000FF" },
    { kind: "plain", text: `${t.windDir}风 ${t.windScale} 级`, font: "global", color: "#FFB000FF" },
    { kind: "rain", text: t.rainfall.toFixed(2), font: "small", color: "#FFFFFFFF" },
    { kind: "plain", text: safeWeatherText(weather.text), font: "global", color: "#FFFFFFFF" },
  ];

  const segs = [...alarmSegs, ...normalSegs];
  const cur = segs[detailSeg % segs.length];

  // 降水段特殊：标签 "降水"(global) + 数值(small) 并排
  if (cur.kind === "rain") {
    return [
      { id: "d1", type: "text", x: 2, y: 3, align: "top_left", text: "降水", font: "global", color: "#FFB000FF" },
      { id: "d2", type: "text", x: 24, y: 4, align: "top_left", text: `${cur.text} mm`, font: "small", color: "#FFFFFFFF" },
      ...pageDots(),
    ];
  }
  return [
    { id: "d1", type: "text", x: 2, y: 3, align: "top_left", text: cur.text, font: cur.font, color: cur.color },
    ...pageDots(),
  ];
}

/** 预警 overlay：上行白色滚动警示文字，下行左侧倒计时 + 右侧 "back" 提示。 */
function overlayFrame(now: Date) {
  const remainSec = Math.max(0, Math.ceil((alarmUntil - now.getTime()) / 1000));
  const mm = String(Math.floor(remainSec / 60)); // 分钟不补零
  const ss = String(remainSec % 60).padStart(2, "0");

  return [
    // 上行(y=1)：白色滚动警示文字，整宽从右往左滚
    {
      id: "alarmRoll",
      type: "text",
      x: Math.round(alarmScrollX),
      y: 1,
      align: "top_left",
      text: alarmMsg,
      font: "global",
      color: "#FFFFFFFF",
    },
    // 警示文字下方(y=9)：左侧倒计时 mm:ss（橙色）
    { id: "alarmCount", type: "text", x: 2, y: 9, align: "top_left", text: `${mm}:${ss}`, font: "small", color: "#FFB000FF" },
    // back 在倒计时上一行(y=8)、右侧(x=40)，显示 "<<< back"（暗色）
    { id: "alarmBack", type: "text", x: 40, y: 8, align: "top_left", text: "<<< back", font: "small", color: "#FFFFFF60" },
  ];
}

// ---------- Draw ----------

async function draw(now: Date): Promise<void> {
  if (stopped) return;

  // overlay 激活中 → 覆盖所有页；否则正常分页
  const overlayActive = alarmUntil > now.getTime();
  const elements = overlayActive
    ? overlayFrame(now)
    : page === 0 ? clockFrame(now) : page === 1 ? weatherFrame() : detailFrame();
  const fingerprint = elements.map((e) => `${e.id}:${e.text ?? ""}:${e.x ?? 0}:${page}:${overlayActive}`).join("|");
  if (fingerprint === lastFingerprint) return;
  lastFingerprint = fingerprint;

  try {
    // overlay 状态切换 / 翻页 / 分段切换时清屏，避免旧元素残留
    if (drawnOverlay !== overlayActive || drawnPage !== page || segClear) {
      await device.DisplayClear({ application_name: APP });
      drawnOverlay = overlayActive;
      drawnPage = page;
      segClear = false;
    }
    await device.DisplayDraw({ application_name: APP, priority: 80, elements });
  } catch (err) {
    report(err);
  }
}

// ---------- start 键反馈（按 start 播一声内置提示音） ----------
// 动态云端 TTS 被设备上传权限（/api/assets/upload 对 JS app 一律 403）封死，
// 暂时搁置。保留 start 键绑定，只播内置 beep.snd 作为"已触发"的听觉反馈。
let speaking = false;

async function speakCurrentPage(): Promise<void> {
  if (speaking) return;
  speaking = true;
  // 【临时探针】枚举 globalThis 上所有对象，找 gzip/zlib/decompress 相关 API。
  try {
    const g = globalThis as Record<string, unknown>;
    console.error(`[gz] globalThis keys=${Object.keys(g).join(",")}`);
    // 逐个检查常见压缩相关命名空间
    for (const name of ["zlib", "Zlib", "gzip", "Gzip", "decompress", "Decompress", "DecompressionStream", "CompressionStream", "Uint8Array", "ArrayBuffer"]) {
      const v = g[name];
      console.error(`[gz] ${name} type=${typeof v} ${v && typeof v === "object" ? "keys=" + Object.keys(v as object).join(",") : ""}`);
    }
  } catch (e) {
    console.error(`[gz] probe error=${String(e)}`);
  }
  try {
    await device.AudioPlay({ application_name: APP, stock_path: "beep.snd" });
  } catch { /* audio unsupported */ }
  setTimeout(() => { speaking = false; }, 3000);
}

// ---------- App ----------

async function main(): Promise<void> {
  settings = await loadSettings();
  console.log(`${APP}: booting, city=${settings.city}`);

  void refreshWeather().catch(report);
  scheduleWeatherLoop();

  const tick = () => {
    if (stopped) return;
    void draw(new Date()).catch(report);
  };
  const timer = setInterval(tick, TICK_MS);

  // 第 2 页跑马灯：每 50ms 左移 2px，滚出屏幕左侧后回到右侧，循环不停。
  // 整条串约 280px 宽，滚到 -300px 视为播完一轮。
  const SCROLL_PX_PER_TICK = 2;
  const SCROLL_TICK_MS = 50;
  const SCROLL_RESET_X = -300;
  const scrollTimer = setInterval(() => {
    if (stopped || page !== 1) return;
    scrollX -= SCROLL_PX_PER_TICK;
    if (scrollX < SCROLL_RESET_X) scrollX = 72;
  }, SCROLL_TICK_MS);

  // 第 3 页：每 3 秒轮换一段（湿度 → 风向 → 降水 → 天气现象），循环不停。
  // 切换段时置位 segClear，让 draw 清屏一次（避免双元素段切回单元素时残留旧元素）。
  const detailTimer = setInterval(() => {
    if (stopped || page !== 2) return;
    detailSeg += 1;
    segClear = true;
  }, 3000);

  // 预警 overlay：每 50ms 左移 1px，滚出左侧回 72 循环。仅 overlay 激活时滚动。
  const alarmScrollTimer = setInterval(() => {
    if (stopped || alarmUntil <= Date.now()) return;
    alarmScrollX -= 1;
    if (alarmScrollX < -80) alarmScrollX = 72;
  }, 50);

  // 页面总数（新增页面时在这里加，循环滚动）
  const NUM_PAGES = 3;
  const gotoPage = (p: number) => {
    page = ((p % NUM_PAGES) + NUM_PAGES) % NUM_PAGES; // 循环翻页，不设限
    if (page === 1) scrollX = 72; // 进入天气页时从右侧开始滚
    lastFingerprint = ""; // force redraw of the other page
  };

  const unbind = listen("input", (event) => {
    if (event.key === "back" && event.action === "short") {
      // overlay 激活时按 back → 关闭警示返回当前页（不是退出应用）
      if (alarmUntil > Date.now()) {
        alarmUntil = 0;
        lastFingerprint = ""; // 强制重绘回正常页
        return;
      }
      stopped = true;
      clearInterval(timer);
      clearInterval(scrollTimer);
      clearInterval(detailTimer);
      clearInterval(alarmScrollTimer);
      setTimeout(unbind, 0);
      return;
    }
    // ok 键：往下翻一页
    if (event.key === "ok" && event.action === "short") {
      gotoPage(page + 1);
      return;
    }
    // start 键：播一声内置 beep（TTS 暂搁置）
    if (event.key === "start" && event.action === "short") {
      void speakCurrentPage().catch(report);
      return;
    }
    // 旋钮连续滚动：delta = 1（顺时针）往后翻，-1（逆时针）往前翻，无冷却
    if (event.key === "encoder") {
      gotoPage(page + (event.delta ?? 1));
    }
  });

  tick();
}

main();
