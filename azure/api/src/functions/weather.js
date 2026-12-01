/**
 * GET|POST /api/weather — Las Vegas weather from The Weather Company
 * (api.weather.com v3). Azure Functions (Node.js v4) port of the
 * SpaceFast functions/api/weather.ts — behavior and JSON shape preserved.
 *
 * Key: the app setting WEATHER_API_KEY. Without it the endpoint answers
 * { configured: false } and the UI hides its card. Location comes from
 * ?lat=&lng= or a JSON POST body, defaulting to The Venetian.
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

async function twc(path, key, lat, lng) {
  try {
    const params = new URLSearchParams({
      geocode: `${lat.toFixed(4)},${lng.toFixed(4)}`,
      format: "json",
      units: "e",
      language: "en-US",
      apiKey: key,
    });
    const res = await fetch(`https://api.weather.com${path}?${params.toString()}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const NWS_UA = "partnerships-concierge/1.0 (https://partnerships-concierge.space.fast; mdemop@mikedemo.com)";

/** Active NWS alert names for the spoken summary (fail-silent, short timeout). */
async function nwsAlertSummary(lat, lng) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(
      `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lng.toFixed(4)}`,
      { headers: { "User-Agent": NWS_UA, Accept: "application/geo+json" }, signal: ctrl.signal },
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.features ?? [])
      .map((f) => f.properties ?? {})
      .filter((p) => p.event)
      .map((p) => ({
        event: String(p.event),
        severity: String(p.severity ?? "Unknown"),
        expires: String(p.ends ?? p.expires ?? ""),
      }));
  } catch {
    return [];
  }
}

app.http("weather", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  handler: async (request) => {
    const key = process.env.WEATHER_API_KEY || "";
    if (!key) {
      return {
        jsonBody: { configured: false, ok: false, source: "The Weather Company" },
        headers: { "Cache-Control": "private, no-store" },
      };
    }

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

    const [cur, fc, alerts] = await Promise.all([
      twc("/v3/wx/observations/current", key, lat, lng),
      twc("/v3/wx/forecast/daily/5day", key, lat, lng),
      nwsAlertSummary(lat, lng),
    ]);
    if (!cur && !fc) {
      return {
        jsonBody: { configured: true, ok: false, source: "The Weather Company" },
        headers: { "Cache-Control": "private, no-store" },
      };
    }

    const current = cur
      ? {
          tempF: num(cur.temperature),
          feelsLikeF: num(cur.temperatureFeelsLike),
          phrase: String(cur.wxPhraseLong ?? cur.wxPhraseMedium ?? ""),
          humidity: num(cur.relativeHumidity),
          windMph: num(cur.windSpeed),
          windDir: String(cur.windDirectionCardinal ?? ""),
          uvIndex: num(cur.uvIndex),
          asOf: String(cur.validTimeLocal ?? cur.obsTimeLocal ?? ""),
        }
      : null;

    const days = [];
    if (fc) {
      const dp = (fc.daypart && fc.daypart[0]) || {};
      const phrases = dp.wxPhraseLong || [];
      const pops = dp.precipChance || [];
      const dows = fc.dayOfWeek || [];
      const dates = fc.validDateLocal || [];
      const narratives = fc.narrative || [];
      const calMax = fc.calendarDayTemperatureMax || [];
      const calMin = fc.calendarDayTemperatureMin || [];
      const tMax = fc.temperatureMax || [];
      const tMin = fc.temperatureMin || [];
      for (let i = 0; i < Math.min(5, dows.length); i++) {
        const popPair = [pops[2 * i], pops[2 * i + 1]].filter(
          (v) => typeof v === "number",
        );
        days.push({
          dow: dows[i] || "",
          date: dates[i] || "",
          hiF: calMax[i] ?? tMax[i] ?? null,
          loF: calMin[i] ?? tMin[i] ?? null,
          phrase: phrases[2 * i] ?? phrases[2 * i + 1] ?? "",
          precipChance: popPair.length ? Math.max(...popPair) : null,
          narrative: narratives[i] || "",
        });
      }
    }

    return {
      jsonBody: {
        configured: true,
        ok: Boolean(current || days.length),
        source: "The Weather Company",
        location: locationLabel(lat, lng),
        current,
        days,
        alerts,
        fetchedAt: new Date().toISOString(),
      },
      headers: { "Cache-Control": "public, max-age=600, stale-while-revalidate=1800" },
    };
  },
});
