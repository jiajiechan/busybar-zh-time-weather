// 心知天气 (Seniverse) client for the BUSY Bar.
// Docs: https://seniverse.apifox.cn/
//
// 为什么用心知而非和风：和风专属主机 (*.re.qweatherapi.com) 强制 gzip 压缩响应，
// 设备 fetch 不自动解压，且 globalThis 无 zlib/decompress API（已探针确认），
// 导致 res.json() 拿到压缩二进制解析失败。心知不压缩响应，设备可直接解析。
// 心知 api.seniverse.com 使用 DigiCert 证书链，设备 TLS 信任。

const API_HOST = "https://api.seniverse.com";
const NOW_PATH = "/v3/weather/now.json";
const DAILY_PATH = "/v3/weather/daily.json";
const ALARM_PATH = "/v3/weather/alarm.json";

/** 气象灾害预警（有则显示，无则为空） */
export type Alarm = {
  /** 预警类型，如 "雷电" / "暴雨" / "寒潮" */
  type: string;
  /** 预警级别，如 "黄色" / "橙色" / "红色" */
  level: string;
};

/** 实时天气 + 未来预报，用于双页显示。 */
export type Weather = {
  /** 心知返回的实际城市名（如 "广州市"），用于第 2 页显示 */
  city: string;
  /** 实时温度 °C */
  temp: number;
  /** 实时天气现象，如 "霾" / "多云" */
  text: string;
  /** 今天预报：白天天气、最高/最低温、湿度、风向风力、降水 */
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

type Settings = { key: string; city: string };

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

/** 一次性抓实时 + 预报，拼成一个 Weather 对象。 */
export async function fetchWeather(settings: Settings): Promise<Weather> {
  if (!settings.key) throw new WeatherFetchError({ kind: "no_key" });

  // 城市优先级：后台设置了 city 就用它；没设置（空串）则用 IP 自动定位。
  const loc = settings.city ? encodeURIComponent(settings.city) : "ip";
  const qs =
    `?key=${encodeURIComponent(settings.key)}` +
    `&location=${loc}` +
    `&language=zh-Hans&unit=c`;

  // 主流程：实时 + 预报并发
  const [nowRes, dailyRes] = await Promise.all([
    fetchWithTimeout(`${API_HOST}${NOW_PATH}${qs}`, 8000),
    fetchWithTimeout(`${API_HOST}${DAILY_PATH}${qs}&start=0&days=3`, 8000),
  ]);

  if (!nowRes.ok) throw new WeatherFetchError({ kind: "http", status: nowRes.status });
  if (!dailyRes.ok) throw new WeatherFetchError({ kind: "http", status: dailyRes.status });

  // 预警：独立异步请求、独立容错。接口再慢/再挂都不阻塞主流程，结果缺失时按"无预警"处理。
  const alarmPromise = fetchWithTimeout(`${API_HOST}${ALARM_PATH}${qs}`, 8000).catch(() => null);

  // results[0].location.name = 心知解析出的实际城市（IP 定位时尤其有用）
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
  const tomorrow = days[1];
  const dayAfter = days[2];

  const dayOf = (d: { text_day?: string; high?: string; low?: string } | undefined) => ({
    dayText: d?.text_day ?? "",
    high: Number(d?.high),
    low: Number(d?.low),
  });

  // 预警：等待独立请求结果（此时它已与主解析并行跑了一会）。任何异常都视为"无预警"。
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
    city: nowBody.results?.[0]?.location?.name ?? settings.city ?? "",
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
    tomorrow: dayOf(tomorrow),
    dayAfter: dayOf(dayAfter),
    alarms,
    fetchedAt: Date.now(),
  };
}
