// 天气 client for the BUSY Bar.
// 支持两个数据源：心知天气（Seniverse）和 和风天气（QWeather）。
//
// 为什么有和风分支：和风免费额度更大、数据更全，但强制 gzip 压缩响应，
// 设备 fetch 不自动解压（globalThis 无 zlib/decompress API）。
// 解决方式：用户自建反代代理（见 proxy/qweather_proxy.py），代理负责
// 解压和风的 gzip 响应后明文转发给设备。设备只需填代理 URL。

/** 气象灾害预警（有则显示，无则为空） */
export type Alarm = {
  /** 预警类型，如 "雷电" / "暴雨" / "寒潮" */
  type: string;
  /** 预警级别，如 "黄色" / "橙色" / "红色" */
  level: string;
};

/** 实时天气 + 未来预报，用于双页显示。 */
export type Weather = {
  /** 返回的实际城市名，用于第 2 页显示 */
  city: string;
  /** 实时温度 °C */
  temp: number;
  /** 实时天气现象，如 "霾" / "多云" */
  text: string;
  /** 今天预报 */
  today: {
    dayText: string;
    high: number;
    low: number;
    humidity: number;
    windDir: string;
    windScale: number;
    rainfall: number;
  };
  /** 明天预报 */
  tomorrow: {
    dayText: string;
    high: number;
    low: number;
  };
  /** 后天预报 */
  dayAfter: {
    dayText: string;
    high: number;
    low: number;
  };
  /** 当前生效的气象灾害预警（无预警为空数组） */
  alarms: Alarm[];
  /** 抓取时间 */
  fetchedAt: number;
};

export class WeatherFetchError extends Error {
  constructor(public reason: { kind: string; status?: number; code?: string }) {
    super(JSON.stringify(reason));
  }
}

export type WeatherSettings = {
  provider: string; // "seniverse" | "qweather"
  seniverseKey: string;
  qweatherKey: string;
  qweatherApiUrl: string; // 代理 URL，如 http://192.168.1.100:8080
  city: string;
};

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new WeatherFetchError({ kind: "http", status: -1 }));
    }, ms);
    void fetch(url).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

// ---------- 心知天气 (Seniverse) ----------

const SENIVERSE_HOST = "https://api.seniverse.com";
const SENIVERSE_NOW = "/v3/weather/now.json";
const SENIVERSE_DAILY = "/v3/weather/daily.json";
const SENIVERSE_ALARM = "/v3/weather/alarm.json";

async function fetchSeniverse(s: WeatherSettings): Promise<Weather> {
  if (!s.seniverseKey) throw new WeatherFetchError({ kind: "no_key" });

  const loc = s.city ? encodeURIComponent(s.city) : "ip";
  const qs =
    `?key=${encodeURIComponent(s.seniverseKey)}` +
    `&location=${loc}` +
    `&language=zh-Hans&unit=c`;

  const [nowRes, dailyRes] = await Promise.all([
    fetchWithTimeout(`${SENIVERSE_HOST}${SENIVERSE_NOW}${qs}`, 8000),
    fetchWithTimeout(`${SENIVERSE_HOST}${SENIVERSE_DAILY}${qs}&start=0&days=3`, 8000),
  ]);

  if (!nowRes.ok) throw new WeatherFetchError({ kind: "http", status: nowRes.status });
  if (!dailyRes.ok) throw new WeatherFetchError({ kind: "http", status: dailyRes.status });

  const alarmPromise = fetchWithTimeout(`${SENIVERSE_HOST}${SENIVERSE_ALARM}${qs}`, 8000).catch(() => null);

  let nowBody: { results?: Array<{ location?: { name?: string }; now?: { temperature?: string; text?: string } }> };
  let dailyBody: { results?: Array<{ daily?: Array<{
    text_day?: string; high?: string; low?: string;
    humidity?: string; wind_direction?: string; wind_scale?: string; rainfall?: string;
  }> }> };

  try {
    nowBody = (await nowRes.json()) as typeof nowBody;
    dailyBody = (await dailyRes.json()) as typeof dailyBody;
  } catch {
    throw new WeatherFetchError({ kind: "api", code: "decode" });
  }

  const now = nowBody.results?.[0]?.now;
  const days = dailyBody.results?.[0]?.daily;
  if (!now?.temperature || !days?.[0]) {
    throw new WeatherFetchError({ kind: "api", code: "no_data" });
  }

  const today = days[0];
  const dayOf = (d: { text_day?: string; high?: string; low?: string } | undefined) => ({
    dayText: d?.text_day ?? "",
    high: Number(d?.high),
    low: Number(d?.low),
  });

  let alarms: Alarm[] = [];
  try {
    const alarmRes = await alarmPromise;
    if (alarmRes && alarmRes.ok) {
      const alarmBody = (await alarmRes.json()) as { results?: Array<{ alarms?: Array<{ type?: string; level?: string }> }> };
      alarms = (alarmBody.results?.[0]?.alarms ?? [])
        .map((a) => ({ type: a.type ?? "", level: a.level ?? "" }))
        .filter((a) => a.type);
    }
  } catch {
    alarms = [];
  }

  return {
    city: nowBody.results?.[0]?.location?.name ?? s.city ?? "",
    temp: Number(now.temperature),
    text: now.text ?? "",
    today: {
      dayText: today.text_day ?? "",
      high: Number(today.high),
      low: Number(today.low),
      humidity: Number(today.humidity),
      windDir: today.wind_direction ?? "",
      windScale: Number(today.wind_scale),
      rainfall: Number(today.rainfall),
    },
    tomorrow: dayOf(days[1]),
    dayAfter: dayOf(days[2]),
    alarms,
    fetchedAt: Date.now(),
  };
}

// ---------- 和风天气 (QWeather via proxy) ----------

/**
 * 和风分支：请求走用户自建代理（qweatherApiUrl），代理负责解压 gzip。
 * 设备发明文 HTTP 请求到代理，代理转发到和风专属主机并解压。
 *
 * location 参数：和风用 Location ID（如 101280101=广州）或经纬度。
 * 用户在 city 设置里填和风 Location ID（纯数字）。留空默认广州 101280101。
 */
async function fetchQWeather(s: WeatherSettings): Promise<Weather> {
  if (!s.qweatherKey) throw new WeatherFetchError({ kind: "no_key" });
  if (!s.qweatherApiUrl) throw new WeatherFetchError({ kind: "no_proxy" });

  const loc = s.city || "101280101"; // 留空默认广州
  const base = s.qweatherApiUrl.replace(/\/$/, "");
  const keyQs = `key=${encodeURIComponent(s.qweatherKey)}&location=${encodeURIComponent(loc)}`;

  const [nowRes, dailyRes] = await Promise.all([
    fetchWithTimeout(`${base}/v7/weather/now?${keyQs}`, 8000),
    fetchWithTimeout(`${base}/v7/weather/3d?${keyQs}`, 8000),
  ]);

  if (!nowRes.ok) throw new WeatherFetchError({ kind: "http", status: nowRes.status });
  if (!dailyRes.ok) throw new WeatherFetchError({ kind: "http", status: dailyRes.status });

  const alarmPromise = fetchWithTimeout(`${base}/v7/warning/now?${keyQs}`, 8000).catch(() => null);

  interface QNow { code?: string; now?: { temp?: string; text?: string; humidity?: string; windDir?: string; windScale?: string } }
  interface QDaily { code?: string; daily?: Array<{
    textDay?: string; tempMax?: string; tempMin?: string;
    humidity?: string; windDirDay?: string; windScaleDay?: string;
  }> }

  let nowBody: QNow;
  let dailyBody: QDaily;
  try {
    nowBody = (await nowRes.json()) as QNow;
    dailyBody = (await dailyRes.json()) as QDaily;
  } catch {
    throw new WeatherFetchError({ kind: "api", code: "decode" });
  }

  const now = nowBody.now;
  const days = dailyBody.daily;
  if (!now?.temp || !days?.[0]) {
    throw new WeatherFetchError({ kind: "api", code: "no_data" });
  }

  const today = days[0];
  const dayOf = (d: { textDay?: string; tempMax?: string; tempMin?: string } | undefined) => ({
    dayText: d?.textDay ?? "",
    high: Number(d?.tempMax),
    low: Number(d?.tempMin),
  });

  let alarms: Alarm[] = [];
  try {
    const alarmRes = await alarmPromise;
    if (alarmRes && alarmRes.ok) {
      const alarmBody = (await alarmRes.json()) as { warning?: Array<{ typeName?: string; level?: string }> };
      alarms = (alarmBody.warning ?? [])
        .map((a) => ({ type: a.typeName ?? "", level: a.level ?? "" }))
        .filter((a) => a.type);
    }
  } catch {
    alarms = [];
  }

  return {
    city: loc, // 和风不返回城市名，用 location ID
    temp: Number(now.temp),
    text: now.text ?? "",
    today: {
      dayText: today.textDay ?? "",
      high: Number(today.tempMax),
      low: Number(today.tempMin),
      humidity: Number(today.humidity),
      windDir: today.windDirDay ?? "",
      windScale: Number(today.windScaleDay),
      rainfall: 0, // 和风 daily 不含逐小时降水，留 0
    },
    tomorrow: dayOf(days[1]),
    dayAfter: dayOf(days[2]),
    alarms,
    fetchedAt: Date.now(),
  };
}

/** 一次性抓实时 + 预报，拼成一个 Weather 对象。 */
export async function fetchWeather(settings: WeatherSettings): Promise<Weather> {
  if (settings.provider === "qweather") {
    return fetchQWeather(settings);
  }
  return fetchSeniverse(settings);
}
