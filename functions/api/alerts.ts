/**
 * GET|POST /api/alerts — active severe-weather alerts for a location,
 * for the app UI and for Alex's explicit (server-side) tool
 * `get_weather_alerts`.
 *
 * Sources, merged and de-duplicated by event name:
 * - National Weather Service (api.weather.gov) — keyless and
 *   authoritative for US watches and warnings (incl. Flood Watch).
 * - The Weather Company alerts headlines (api.weather.com v3) when
 *   WEATHER_API_KEY is configured.
 *
 * Location: ?lat=&lng= (or a JSON POST body), defaulting to The Venetian
 * on the Las Vegas Strip.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const NWS_UA = "partnerships-concierge/1.0 (https://partnerships-concierge.space.fast; mdemop@mikedemo.com)";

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

type AlertOut = {
  event: string;
  severity: string;
  headline: string;
  description: string;
  instruction: string;
  onset: string;
  expires: string;
  source: string;
};

const SEV_RANK: Record<string, number> = { Extreme: 0, Severe: 1, Moderate: 2, Minor: 3, Unknown: 4 };

function trimText(v: unknown, max: number): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

async function nwsAlerts(lat: number, lng: number): Promise<AlertOut[]> {
  try {
    const res = await fetch(
      `https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lng.toFixed(4)}`,
      { headers: { "User-Agent": NWS_UA, Accept: "application/geo+json" } },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: Array<{ properties?: Record<string, unknown> }> };
    const out: AlertOut[] = [];
    for (const f of data.features ?? []) {
      const p = f.properties ?? {};
      if (!p.event) continue;
      out.push({
        event: String(p.event),
        severity: String(p.severity ?? "Unknown"),
        headline: trimText(p.headline, 300),
        description: trimText(p.description, 700),
        instruction: trimText(p.instruction, 400),
        onset: String(p.onset ?? p.effective ?? ""),
        expires: String(p.ends ?? p.expires ?? ""),
        source: "National Weather Service",
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function twcAlerts(key: string, lat: number, lng: number): Promise<AlertOut[]> {
  try {
    const params = new URLSearchParams({
      geocode: `${lat.toFixed(4)},${lng.toFixed(4)}`,
      format: "json",
      language: "en-US",
      apiKey: key,
    });
    const res = await fetch(`https://api.weather.com/v3/alerts/headlines?${params.toString()}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { alerts?: Array<Record<string, unknown>> };
    const out: AlertOut[] = [];
    for (const a of data.alerts ?? []) {
      const event = String(a.eventDescription ?? a.product ?? "");
      if (!event) continue;
      out.push({
        event,
        severity: String(a.severity ?? "Unknown"),
        headline: trimText(a.headlineText, 300),
        description: "",
        instruction: "",
        onset: "",
        expires: "",
        source: "The Weather Company",
      });
    }
    return out;
  } catch {
    return [];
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

  const [nws, twc] = await Promise.all([
    nwsAlerts(lat, lng),
    key ? twcAlerts(key, lat, lng) : Promise.resolve([] as AlertOut[]),
  ]);

  const seen = new Set<string>();
  const alerts: AlertOut[] = [];
  for (const a of [...nws, ...twc]) {
    const k = a.event.toLowerCase().replace(/[^a-z]+/g, " ").trim();
    if (seen.has(k)) continue;
    seen.add(k);
    alerts.push(a);
  }
  alerts.sort(
    (x, y) =>
      (SEV_RANK[x.severity] ?? 5) - (SEV_RANK[y.severity] ?? 5) ||
      String(x.onset).localeCompare(String(y.onset)),
  );

  return Response.json(
    {
      ok: true,
      location: locationLabel(lat, lng),
      alerts,
      fetchedAt: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "public, max-age=300, stale-while-revalidate=900" } },
  );
};

export const GET = handler;
export const POST = handler;
