/**
 * GET|POST /api/weather-history — past 7 days of observed weather
 * (daily high, low, precipitation). Azure Functions (Node.js v4) port
 * of the SpaceFast functions/api/weather-history.ts.
 *
 * Sources: The Weather Company historical daily summary (v3) when
 * WEATHER_API_KEY is set and authorized; otherwise the Open-Meteo
 * archive (keyless). Window: 7 local days ending yesterday,
 * America/Los_Angeles.
 */
const { app } = require("@azure/functions");

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const DEFAULT_LAT = 36.12215;
const DEFAULT_LNG = -115.16981;
const VENUE_COORDS = [
  ["The Venetian", 36.12215, -115.16981],
  ["Caesars Forum", 36.11837, -115.16628],
  ["Caesars Palace", 36.11601, -115.17474],
  ["MGM Grand", 36.10228, -115.16579],
  ["Wynn", 36.12655, -115.16455],
  ["Encore", 36.12971, -115.16441],
  ["Allegiant Stadium", 36.09086, -115.18313],
];

function locationLabel(lat, lng) {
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

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function pastDays(count) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const out = [];
  const now = new Date();
  for (let i = count; i >= 1; i--) {
    out.push(fmt.format(new Date(now.getTime() - i * 86400000)));
  }
  return out;
}

async function twcHistory(key, lat, lng, days) {
  try {
    const params = new URLSearchParams({
      geocode: `${lat.toFixed(4)},${lng.toFixed(4)}`,
      format: "json",
      units: "e",
      language: "en-US",
      startDate: days[0].replace(/-/g, ""),
      endDate: days[days.length - 1].replace(/-/g, ""),
      apiKey: key,
    });
    const res = await fetch(
      `https://api.weather.com/v3/wx/conditions/historical/dailysummary?${params.toString()}`,
      { headers: { "User-Agent": UA, Accept: "application/json" } },
    );
    if (!res.ok) return null;
    const d = await res.json();
    const dates = (d.validDateLocal ?? d.validDayLocal ?? []).map((x) => (x ? String(x).slice(0, 10) : ""));
    const hi = d.temperatureMax ?? [];
    const lo = d.temperatureMin ?? [];
    const precip = d.precipitation24Hour ?? d.precip24Hour ?? d.precipitation ?? [];
    const byDate = new Map();
    for (let i = 0; i < dates.length; i++) {
      if (!dates[i]) continue;
      byDate.set(dates[i], { date: dates[i], hiF: num(hi[i]), loF: num(lo[i]), precipIn: num(precip[i]) });
    }
    const out = days.map((dt) => byDate.get(dt)).filter((x) => x && (x.hiF != null || x.loF != null));
    return out.length >= 3 ? out : null;
  } catch {
    return null;
  }
}

async function openMeteoHistory(lat, lng, days) {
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
    const d = await res.json();
    const daily = d.daily ?? {};
    const times = daily.time ?? [];
    const out = times.map((t, i) => ({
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

app.http("weather-history", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "weather-history",
  handler: async (request) => {
    const key = process.env.WEATHER_API_KEY || "";

    let lat = Number(request.query.get("lat"));
    let lng = Number(request.query.get("lng"));
    if (request.method === "POST") {
      try {
        const body = await request.json();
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
    let hist = null;
    if (key) {
      hist = await twcHistory(key, lat, lng, days);
      if (hist) source = "The Weather Company";
    }
    if (!hist) {
      hist = await openMeteoHistory(lat, lng, days);
      if (hist) source = "Open-Meteo archive";
    }
    if (!hist) {
      return {
        jsonBody: { ok: false, location: locationLabel(lat, lng), days: [], fetchedAt: new Date().toISOString() },
        headers: { "Cache-Control": "private, no-store" },
      };
    }

    const totalPrecipIn = Math.round(hist.reduce((sum, d) => sum + (d.precipIn ?? 0), 0) * 100) / 100;

    return {
      jsonBody: {
        ok: true,
        location: locationLabel(lat, lng),
        source,
        days: hist,
        totalPrecipIn,
        fetchedAt: new Date().toISOString(),
      },
      headers: { "Cache-Control": "public, max-age=3600, stale-while-revalidate=7200" },
    };
  },
});
