/**
 * GET|POST /api/weather-history — the past 7 days of observed weather
 * (daily high, low, precipitation) for a location, for the app UI and
 * for Alex's explicit (server-side) tool `get_weather_history`.
 *
 * Sources: The Weather Company historical daily summary (v3) when
 * WEATHER_API_KEY is configured and authorized for it; otherwise the
 * Open-Meteo archive (keyless). The response names which source served.
 *
 * Location: ?lat=&lng= (or a JSON POST body), defaulting to The Venetian
 * on the Las Vegas Strip. Window: the 7 local days ending yesterday,
 * America/Los_Angeles.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DEFAULT_LAT = 36.12215; // The Venetian, Las Vegas Strip
const DEFAULT_LNG = -115.16981;
const VENUE_COORDS: Array<[string, number, number]> = [
  ["The Venetian", 36.12215, -115.16981],
  ["Caesars Forum", 36.11837, -115.16628],
  ["Caesars Palace", 36.11601, -115.17474],
  ["MGM Grand", 36.10228, -115.16579],
  ["Wynn", 36.12655, -115.16455],
  ["Encore", 36.12971, -115.16441],
  ["Allegiant Stadium", 36.09086, -115.18313],
];

function locationLabel(lat: number, lng: number): string {
  let best = "";
  let bestKm = Infinity;
  for (const [name, vlat, vlng] of VENUE_COORDS) {
    const dLat = (lat - vlat) * 111.32;
    const dLng = (lng - vlng) * 111.32 * Math.cos((vlat * Math.PI) / 180);
    const km = Math.hypot(dLat, dLng);
    if (km < bestKm) {
      bestKm = km;
      best = name;
    }
  }
  if (bestKm <= 1.2) return best;
  if (lat >= 35.9 && lat <= 36.35 && lng >= -115.35 && lng <= -114.95) return "Las Vegas, NV";
  return "Your location";
}

type DayHist = { date: string; hiF: number | null; loF: number | null; precipIn: number | null };

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Local (America/Los_Angeles) dates: yesterday back `count` days, ascending. */
function pastDays(count: number): string[] {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const out: string[] = [];
  const now = new Date();
  for (let i = count; i >= 1; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    out.push(fmt.format(d)); // YYYY-MM-DD in en-CA
  }
  return out;
}

async function twcHistory(key: string, lat: number, lng: number, days: string[]): Promise<DayHist[] | null> {
  try {
    const start = days[0].replace(/-/g, "");
    const end = days[days.length - 1].replace(/-/g, "");
    const params = new URLSearchParams({
      geocode: `${lat.toFixed(4)},${lng.toFixed(4)}`,
      format: "json",
      units: "e",
      language: "en-US",
      startDate: start,
      endDate: end,
      apiKey: key,
    });
    const res = await fetch(
      `https://api.weather.com/v3/wx/conditions/historical/dailysummary?${params.toString()}`,
      { headers: { "User-Agent": UA, Accept: "application/json" } },
    );
    if (!res.ok) return null;
    const d = (await res.json()) as Record<string, unknown>;
    const dates = ((d.validDateLocal ?? d.validDayLocal ?? []) as Array<string | null>).map((x) =>
      x ? String(x).slice(0, 10) : "",
    );
    const hi = (d.temperatureMax ?? []) as Array<number | null>;
    const lo = (d.temperatureMin ?? []) as Array<number | null>;
    const precip = ((d.precipitation24Hour ?? d.precip24Hour ?? d.precipitation ?? []) as Array<number | null>);
    const byDate = new Map<string, DayHist>();
    for (let i = 0; i < dates.length; i++) {
      if (!dates[i]) continue;
      byDate.set(dates[i], {
        date: dates[i],
        hiF: num(hi[i]),
        loF: num(lo[i]),
        precipIn: num(precip[i]),
      });
    }
    const out = days.map((dt) => byDate.get(dt)).filter((x): x is DayHist => Boolean(x && (x.hiF != null || x.loF != null)));
    return out.length >= 3 ? out : null;
  } catch {
    return null;
  }
}

async function openMeteoHistory(lat: number, lng: number, days: string[]): Promise<DayHist[] | null> {
  try {
    const params = new URLSearchParams({
      latitude: lat.toFixed(4),
      longitude: lng.toFixed(4),
      start_date: days[0],
      end_date: days[days.length - 1],
      daily: "temperature_2m_max,temperature_2m_min,precipitation_sum",
      temperature_unit: "fahrenheit",
      precipitation_unit: "inch",
      timezone: "America/Los_Angeles",
    });
    const res = await fetch(`https://archive-api.open-meteo.com/v1/archive?${params.toString()}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!res.ok) return null;
    const d = (await res.json()) as { daily?: Record<string, Array<number | string | null>> };
    const daily = d.daily ?? {};
    const times = (daily.time ?? []) as string[];
    const out: DayHist[] = times.map((t, i) => ({
      date: String(t),
      hiF: num((daily.temperature_2m_max ?? [])[i]),
      loF: num((daily.temperature_2m_min ?? [])[i]),
      precipIn: num((daily.precipitation_sum ?? [])[i]),
    }));
    return out.length ? out : null;
  } catch {
    return null;
  }
}

const handler = async (
  request: Request,
  context: { env: Record<string, unknown> },
): Promise<Response> => {
  const env = context?.env ?? {};
  const key = typeof env.WEATHER_API_KEY === "string" ? env.WEATHER_API_KEY : "";

  const url = new URL(request.url);
  let lat = Number(url.searchParams.get("lat"));
  let lng = Number(url.searchParams.get("lng"));
  if (request.method === "POST") {
    try {
      const body = (await request.json()) as Record<string, unknown>;
      if (typeof body.lat === "number") lat = body.lat;
      if (typeof body.lng === "number") lng = body.lng;
    } catch {
      /* no usable body; fall through to defaults */
    }
  }
  if (
    !Number.isFinite(lat) || !Number.isFinite(lng) ||
    lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)
  ) {
    lat = DEFAULT_LAT;
    lng = DEFAULT_LNG;
  }

  const days = pastDays(7);
  let source = "";
  let hist: DayHist[] | null = null;
  if (key) {
    hist = await twcHistory(key, lat, lng, days);
    if (hist) source = "The Weather Company";
  }
  if (!hist) {
    hist = await openMeteoHistory(lat, lng, days);
    if (hist) source = "Open-Meteo archive";
  }
  if (!hist) {
    return Response.json(
      { ok: false, location: locationLabel(lat, lng), days: [], fetchedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const totalPrecipIn =
    Math.round(hist.reduce((sum, d) => sum + (d.precipIn ?? 0), 0) * 100) / 100;

  return Response.json(
    {
      ok: true,
      location: locationLabel(lat, lng),
      source,
      days: hist,
      totalPrecipIn,
      fetchedAt: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=7200" } },
  );
};

export const GET = handler;
export const POST = handler;
