/* Alex Rivers — re:Invent Concierge app */
"use strict";

// ---------------------------------------------------------------- data ----
const DAYS = [
  { date: "2026-11-29", label: "Sun 29", name: "Sunday, Nov 29" },
  { date: "2026-11-30", label: "Mon 30", name: "Monday, Nov 30" },
  { date: "2026-12-01", label: "Tue 1", name: "Tuesday, Dec 1" },
  { date: "2026-12-02", label: "Wed 2", name: "Wednesday, Dec 2" },
  { date: "2026-12-03", label: "Thu 3", name: "Thursday, Dec 3" },
  { date: "2026-12-04", label: "Fri 4", name: "Friday, Dec 4" },
];
const TYPES = [
  ["", "All"], ["keynote", "Keynotes"], ["session", "Sessions"], ["expo", "Expo"],
  ["side-event", "Side events"], ["social", "Socials"], ["meetup", "Meetup"], ["logistics", "Logistics"],
];
const TYPE_ICON = {
  keynote: "fa-sharp-duotone fa-solid fa-microphone", session: "fa-sharp-duotone fa-solid fa-chalkboard-user",
  expo: "fa-sharp-duotone fa-solid fa-store", "side-event": "fa-sharp-duotone fa-solid fa-champagne-glasses",
  social: "fa-sharp-duotone fa-solid fa-people-group", meetup: "fa-sharp-duotone fa-solid fa-mug-hot",
  logistics: "fa-sharp-duotone fa-solid fa-id-card",
};
// Coordinates geocoded from the venues' published street addresses.
const VENUES = [
  { name: "The Venetian (Expo, keynotes, badge pickup)", lat: 36.12215, lng: -115.16981 },
  { name: "Caesars Forum", lat: 36.11837, lng: -115.16628 },
  { name: "Caesars Palace", lat: 36.11601, lng: -115.17474 },
  { name: "MGM Grand", lat: 36.10228, lng: -115.16579 },
  { name: "Wynn Las Vegas (Urth Caffé coffee meetup is in Wynn Plaza Shops)", lat: 36.12655, lng: -115.16455 },
  { name: "Encore at Wynn", lat: 36.12971, lng: -115.16441 },
  { name: "Allegiant Stadium (re:Play, Thursday night)", lat: 36.09086, lng: -115.18313 },
];

const state = {
  events: [],
  catalog: null, // full AWS Events API session catalog, lazy-loaded
  day: defaultDay(),
  nearDay: defaultDay(),
  type: "",
  userLoc: null, // {lat, lng, accuracy}
  selected: null,
};
let catalogPromise = null;
function loadCatalog() {
  if (state.catalog) return Promise.resolve(state.catalog);
  if (!catalogPromise) {
    catalogPromise = fetch("catalog.json")
      .then((r) => r.json())
      .then((data) => { state.catalog = data; return data; })
      .catch(() => { state.catalog = []; return []; });
  }
  return catalogPromise;
}

function defaultDay() {
  const now = new Date();
  const key = now.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const hit = DAYS.find((d) => d.date === key);
  if (hit) return hit.date;
  return key < "2026-11-29" ? "2026-11-30" : "2026-11-30";
}

function distanceMiles(aLat, aLng, bLat, bLng) {
  const R = 3958.8, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${ap}`;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function googleDirUrl(dest) {
  const o = state.userLoc ? `origin=${state.userLoc.lat},${state.userLoc.lng}&` : "";
  return `https://www.google.com/maps/dir/?api=1&${o}destination=${dest.lat},${dest.lng}&travelmode=walking`;
}
function mapquestUrl(dest) {
  return `https://www.mapquest.com/latlng/${dest.lat},${dest.lng}`;
}

// ------------------------------------------------------------- views ------
const isDesktop = () => window.matchMedia("(min-width: 1024px)").matches;
function switchView(name) {
  document.querySelectorAll(".view-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => {
    const on = v.dataset.viewPanel === name || (isDesktop() && v.dataset.viewPanel === "talk");
    v.classList.toggle("is-active", on);
  });
  if (name !== "talk" && !isDesktop()) setAlexMinimized(true, false);
  if (name === "chat") setTimeout(scrollChatToBottom, 60);
  if (name === "map") {
    try { initMap(); setTimeout(() => map && map.invalidateSize(), 60); }
    catch (e) { console.error("[concierge] map init failed", e); }
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll(".view-btn").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));

// ------------------------------------------- Alex panel minimize --------
const alexPanel = document.getElementById("omniagent-panel");
const alexMinBtn = document.getElementById("alex-min-btn");
function setAlexMinimized(min, save = true) {
  if (!alexPanel) return;
  alexPanel.classList.toggle("is-minimized", min);
  if (alexMinBtn) {
    alexMinBtn.setAttribute("aria-expanded", String(!min));
    alexMinBtn.setAttribute("aria-label", min ? "Expand Alex video" : "Minimize Alex video");
  }
  if (save) { try { localStorage.setItem("pc-alex-min-v2", min ? "1" : "0"); } catch {} }
}
if (alexMinBtn && alexPanel) {
  alexMinBtn.addEventListener("click", () => setAlexMinimized(!alexPanel.classList.contains("is-minimized")));
  // Start small so the Talk view's settings cards are visible first;
  // a stored choice made with the minimize button still wins.
  try { const m = localStorage.getItem("pc-alex-min-v2"); if (m === "1" || m === null) setAlexMinimized(true, false); } catch {}
}

// ------------------------------------------------------------ agenda ------
function dayTabs(el, current, onPick) {
  el.innerHTML = "";
  for (const d of DAYS) {
    const b = document.createElement("button");
    b.className = "day-tab" + (d.date === current ? " is-active" : "");
    b.setAttribute("aria-pressed", String(d.date === current));
    b.textContent = d.label;
    b.addEventListener("click", () => onPick(d.date));
    el.appendChild(b);
  }
}
function typeChips(el, current, onPick) {
  el.innerHTML = "";
  for (const [val, label] of TYPES) {
    const b = document.createElement("button");
    b.className = "type-chip" + (val === current ? " is-active" : "");
    b.setAttribute("aria-pressed", String(val === current));
    b.textContent = label;
    b.addEventListener("click", () => onPick(val));
    el.appendChild(b);
  }
}
function eventCard(e, showDistance) {
  const card = document.createElement("wa-card");
  card.className = "event-item";
  const time = e.start ? `${fmtTime(e.start)}${e.end ? " – " + fmtTime(e.end) : ""}` : "Time not listed";
  const dist = showDistance && state.userLoc && e.lat != null
    ? `<span class="ev-dist">${distanceMiles(state.userLoc.lat, state.userLoc.lng, e.lat, e.lng).toFixed(1)} mi</span>` : "";
  card.innerHTML = `
    <div class="ev-head"><h4><i class="${TYPE_ICON[e.type] || "fa-sharp-duotone fa-solid fa-calendar"}"></i> ${esc(e.name)}</h4>${dist}</div>
    <p class="ev-meta">${esc(time)} · ${esc(e.venue)}${e.cost ? " · " + esc(e.cost) : ""}</p>
    <p class="ev-desc">${esc(e.description)}</p>
    <div class="ev-actions"></div>`;
  const actions = card.querySelector(".ev-actions");
  if (e.lat != null) {
    const walk = document.createElement("wa-button");
    walk.size = "small"; walk.variant = "brand";
    walk.innerHTML = `<i class="fa-sharp-duotone fa-solid fa-person-walking" slot="start"></i>Walk here`;
    walk.addEventListener("click", () => { selectEvent(e); switchView("map"); walkTo(e); });
    actions.appendChild(walk);
    const g = document.createElement("a");
    g.className = "ext-btn"; g.target = "_blank"; g.rel = "noopener"; g.href = googleDirUrl(e);
    g.innerHTML = `<i class="fa-brands fa-google"></i> Google`;
    actions.appendChild(g);
    const mq = document.createElement("a");
    mq.className = "ext-btn"; mq.target = "_blank"; mq.rel = "noopener"; mq.href = mapquestUrl(e);
    mq.innerHTML = `<i class="fa-sharp-duotone fa-solid fa-map-pin"></i> MapQuest`;
    actions.appendChild(mq);
  }
  if (e.url) {
    const r = document.createElement("a");
    r.className = "ext-btn"; r.target = "_blank"; r.rel = "noopener"; r.href = e.url;
    r.innerHTML = `<i class="fa-sharp-duotone fa-solid fa-ticket"></i> RSVP / info`;
    actions.appendChild(r);
  }
  return card;
}
function renderAgenda() {
  dayTabs(document.getElementById("day-tabs"), state.day, (d) => { state.day = d; renderAgenda(); refreshMap(); });
  typeChips(document.getElementById("type-chips"), state.type, (t) => { state.type = t; renderAgenda(); });
  const list = document.getElementById("agenda-list");
  list.innerHTML = "";
  const items = state.events
    .filter((e) => e.date === state.day && (!state.type || e.type === state.type))
    .sort((a, b) => (a.start || "99") < (b.start || "99") ? -1 : 1);
  if (!items.length) list.innerHTML = `<p class="muted">Nothing scheduled in this view.</p>`;
  for (const e of items) list.appendChild(eventCard(e, true));
  renderCatalogSearch();
}
function sessionCard(e) {
  const card = document.createElement("wa-card");
  card.className = "event-item";
  const time = e.start ? `${fmtTime(e.start)}${e.end ? " – " + fmtTime(e.end) : ""}` : "";
  const dist = state.userLoc && e.lat != null
    ? `<span class="ev-dist">${distanceMiles(state.userLoc.lat, state.userLoc.lng, e.lat, e.lng).toFixed(1)} mi</span>` : "";
  const meta = [e.code, e.type, e.level].filter(Boolean).join(" · ");
  const tags = [...(e.topics || []), ...(e.services || [])].slice(0, 4).join(" · ");
  card.innerHTML = `
    <div class="ev-head"><h4>${esc(e.name)}</h4>${dist}</div>
    <p class="ev-meta">${esc(meta)}</p>
    <p class="ev-meta">${esc(time)} · ${esc(e.venue)}${e.room ? " — " + esc(e.room) : ""}</p>
    ${e.speakers && e.speakers.length ? `<p class="ev-meta">${esc(e.speakers.join(", "))}</p>` : ""}
    ${tags ? `<p class="ev-meta">${esc(tags)}</p>` : ""}
    <div class="ev-actions"></div>`;
  const actions = card.querySelector(".ev-actions");
  if (e.lat != null) {
    const walk = document.createElement("wa-button");
    walk.size = "small"; walk.variant = "brand";
    walk.innerHTML = `<i class="fa-sharp-duotone fa-solid fa-person-walking" slot="start"></i>Walk here`;
    walk.addEventListener("click", () => { selectEvent(e); switchView("map"); walkTo(e); });
    actions.appendChild(walk);
    const g = document.createElement("a");
    g.className = "ext-btn"; g.target = "_blank"; g.rel = "noopener"; g.href = googleDirUrl(e);
    g.innerHTML = `<i class="fa-brands fa-google"></i> Google`;
    actions.appendChild(g);
  }
  return card;
}
async function renderCatalogSearch() {
  const q = document.getElementById("catalog-q").value.trim().toLowerCase();
  const box = document.getElementById("catalog-results");
  const status = document.getElementById("catalog-status");
  box.innerHTML = "";
  if (q.length < 2) { status.textContent = ""; return; }
  const catalog = await loadCatalog();
  const hits = catalog.filter((e) => e.date === state.day &&
    (e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q) ||
     (e.topics || []).join(" ").toLowerCase().includes(q) ||
     (e.services || []).join(" ").toLowerCase().includes(q) ||
     (e.speakers || []).join(" ").toLowerCase().includes(q)))
    .sort((a, b) => (a.start || "") < (b.start || "") ? -1 : 1);
  status.textContent = hits.length
    ? `${hits.length} session${hits.length === 1 ? "" : "s"} match "${q}" on the selected day${hits.length > 60 ? " — showing the first 60" : ""}.`
    : `No sessions match "${q}" on the selected day — try another day tab.`;
  for (const e of hits.slice(0, 60)) box.appendChild(sessionCard(e));
}
function renderNear() {
  dayTabs(document.getElementById("near-day-tabs"), state.nearDay, (d) => { state.nearDay = d; renderNear(); });
  const list = document.getElementById("near-list");
  const note = document.getElementById("near-noloc");
  const pick = document.getElementById("venue-pick-card");
  list.innerHTML = "";
  if (!state.userLoc) { note.hidden = false; if (pick) pick.hidden = false; return; }
  note.hidden = true;
  if (pick) pick.hidden = true;
  const items = state.events
    .filter((e) => e.date === state.nearDay && e.lat != null)
    .map((e) => ({ e, d: distanceMiles(state.userLoc.lat, state.userLoc.lng, e.lat, e.lng) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, 20);
  if (!items.length) list.innerHTML = `<p class="muted">No mappable events that day.</p>`;
  for (const { e } of items) list.appendChild(eventCard(e, true));
  loadCatalog().then((catalog) => {
    if (!state.userLoc || !catalog.length) return;
    const sessions = catalog
      .filter((e) => e.date === state.nearDay && e.lat != null)
      .map((e) => ({ e, d: distanceMiles(state.userLoc.lat, state.userLoc.lng, e.lat, e.lng) }))
      .sort((a, b) => a.d - b.d || (a.e.start || "") < (b.e.start || "") ? -1 : 1)
      .slice(0, 15);
    if (sessions.length) {
      const h = document.createElement("h3");
      h.textContent = "Catalog sessions nearest you";
      h.style.margin = "18px 0 4px";
      list.appendChild(h);
      for (const { e } of sessions) list.appendChild(sessionCard(e));
    }
  });
}

// --------------------------------------------------------------- map ------
let map = null, markers = null, userMarker = null, routeLine = null;
function initMap() {
  if (map) { refreshMap(); return; }
  map = L.map("map").setView([36.1145, -115.169], 14);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(map);
  markers = L.layerGroup().addTo(map);
  const daySel = document.getElementById("map-day");
  daySel.innerHTML = DAYS.map((d) => `<option value="${d.date}">${d.name}</option>`).join("");
  daySel.value = state.day;
  daySel.addEventListener("change", () => { state.day = daySel.value; refreshMap(); renderAgenda(); });
  document.getElementById("map-type").addEventListener("change", (ev) => { state.type = ev.target.value; refreshMap(); });
  document.getElementById("map-near-me").addEventListener("click", () => {
    if (state.userLoc) map.flyTo([state.userLoc.lat, state.userLoc.lng], 16);
    else shareLocation();
  });
  refreshMap();
  if (state.userLoc) markUser();
}
function refreshMap() {
  if (!map || !markers) return;
  document.getElementById("map-day").value = state.day;
  document.getElementById("map-type").value = state.type;
  markers.clearLayers();
  for (const e of state.events) {
    if (e.date !== state.day || e.lat == null) continue;
    if (state.type && e.type !== state.type) continue;
    const m = L.marker([e.lat, e.lng]).addTo(markers);
    m.bindPopup(`<b>${esc(e.name)}</b>${e.start ? fmtTime(e.start) : ""} · ${esc(e.venue)}`);
    m.on("click", () => selectEvent(e));
  }
}
function markUser() {
  if (!map || !state.userLoc) return;
  if (userMarker) userMarker.remove();
  userMarker = L.circleMarker([state.userLoc.lat, state.userLoc.lng], {
    radius: 9, color: "#d8f24b", weight: 3, fillColor: "#d8f24b", fillOpacity: 0.85,
  }).addTo(map).bindPopup("<b>You are here</b>");
}
function selectEvent(e) {
  state.selected = e;
  const card = document.getElementById("event-card");
  card.hidden = false;
  document.getElementById("event-card-title").textContent = e.name;
  const dayName = (DAYS.find((d) => d.date === e.date) || {}).name || e.date;
  const time = e.start ? `${fmtTime(e.start)}${e.end ? " – " + fmtTime(e.end) : ""}` : "Time not listed";
  document.getElementById("event-card-meta").textContent = `${dayName} · ${time} · ${e.venue}${e.cost ? " · " + e.cost : ""}`;
  document.getElementById("event-card-desc").textContent = e.description || "";
  document.getElementById("event-google").href = googleDirUrl(e);
  document.getElementById("event-mapquest").href = mapquestUrl(e);
  const rsvp = document.getElementById("event-rsvp");
  if (e.url) { rsvp.hidden = false; rsvp.href = e.url; } else rsvp.hidden = true;
  document.getElementById("event-walk").onclick = () => walkTo(e);
  if (map && e.lat != null) map.flyTo([e.lat, e.lng], 16);
}
document.getElementById("event-close").addEventListener("click", () => { document.getElementById("event-card").hidden = true; });
document.getElementById("route-close").addEventListener("click", () => {
  document.getElementById("route-card").hidden = true;
  if (routeLine) { routeLine.remove(); routeLine = null; }
});

function osrmInstruction(step) {
  const m = step.maneuver || {};
  const name = step.name && step.name !== "-" ? step.name : "the path";
  const mod = m.modifier || "";
  switch (m.type) {
    case "depart": return `Head ${mod || "out"} on ${name}`;
    case "arrive": return `Arrive at your destination`;
    case "turn": return `Turn ${mod} onto ${name}`;
    case "new name": return `Continue onto ${name}`;
    case "merge": return `Merge onto ${name}`;
    case "fork": return `Take the ${mod} fork onto ${name}`;
    case "roundabout": case "rotary": return `At the roundabout, take exit ${m.exit || ""} onto ${name}`;
    case "end of road": return `At the end of the road, turn ${mod} onto ${name}`;
    default: return `Continue on ${name}`;
  }
}
async function walkTo(e) {
  if (e.lat == null) return;
  if (!state.userLoc) { shareLocation(); return; }
  initMap();
  const { lat, lng } = state.userLoc;
  const url = `https://router.project-osrm.org/route/v1/foot/${lng},${lat};${e.lng},${e.lat}?overview=full&geometries=geojson&steps=true`;
  const card = document.getElementById("route-card");
  card.hidden = false;
  document.getElementById("route-title").textContent = `Walking to ${e.name}`;
  document.getElementById("route-summary").textContent = "Routing…";
  document.getElementById("route-steps").innerHTML = "";
  document.getElementById("route-google").href = googleDirUrl(e);
  document.getElementById("route-mapquest").href = mapquestUrl(e);
  try {
    const res = await fetch(url);
    const data = await res.json();
    const route = data.routes && data.routes[0];
    if (!route) throw new Error("no route");
    if (routeLine) routeLine.remove();
    routeLine = L.geoJSON(route.geometry, { style: { color: "#d8f24b", weight: 5, opacity: 0.9 } }).addTo(map);
    map.flyToBounds(routeLine.getBounds().pad(0.12));
    const miles = (route.distance / 1609.34).toFixed(2);
    const mins = Math.max(1, Math.round(route.duration / 60));
    document.getElementById("route-summary").textContent = `${miles} mi · about ${mins} min on foot`;
    const steps = (route.legs[0].steps || []).filter((s) => s.distance > 1);
    document.getElementById("route-steps").innerHTML =
      steps.map((s) => `<li>${esc(osrmInstruction(s))} <span class="muted">(${(s.distance / 1609.34).toFixed(2)} mi)</span></li>`).join("");
  } catch {
    document.getElementById("route-summary").textContent =
      "In-app routing didn't answer — use the Google Maps or MapQuest buttons below for turn-by-turn directions.";
  }
  card.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// ------------------------------------------------------------- feeds ------
function feedPostHtml(p) {
  return `
        <div class="feed-post">
          <div class="fp-head"><b>${esc(p.author)}</b> @${esc(p.handle)}${p.place ? ` · <i class="fa-sharp-duotone fa-solid fa-location-dot"></i> ${esc(p.place)}` : ""}</div>
          <p>${esc(p.text)}</p>
          <div class="fp-head"><a href="${esc(p.url)}" target="_blank" rel="noopener">View post</a></div>
        </div>`;
}
function wxIcon(phrase) {
  const p = String(phrase || "").toLowerCase();
  if (/snow|flurr|blizzard|sleet|wintry/.test(p)) return "snowflake";
  if (/thunder|storm/.test(p)) return "cloud-bolt";
  if (/fog|haze|mist/.test(p)) return "cloud-fog";
  if (/shower/.test(p)) return "cloud-showers-heavy";
  if (/rain|drizzle/.test(p)) return "cloud-rain";
  if (/partly|mostly sunny|mostly clear/.test(p)) return "cloud-sun";
  if (/cloud|overcast/.test(p)) return "cloud";
  if (/clear|sunny|fair/.test(p)) return "sun";
  if (/wind/.test(p)) return "wind";
  return "cloud-sun";
}
async function loadWeather() {
  try {
    const loc = state.userLoc ? `?lat=${state.userLoc.lat}&lng=${state.userLoc.lng}` : "";
    const res = await fetch("api/weather" + loc);
    const data = await res.json();
    if (!data.configured || !data.ok) return; // card stays hidden until the key is live
    const card = document.getElementById("weather-card");
    const now = document.getElementById("weather-now");
    const days = document.getElementById("weather-days");
    const src = document.getElementById("weather-src");
    if (!card || !now || !days || !data.current) return;
    const c = data.current;
    const title = document.getElementById("weather-title");
    if (title) {
      title.textContent =
        data.location === "Your location"
          ? "Weather where you are"
          : data.location === "Las Vegas, NV"
            ? "Las Vegas weather"
            : `${data.location} weather`;
    }
    now.innerHTML = `<i class="fa-sharp-duotone fa-solid fa-${wxIcon(c.phrase)} wx-now-icon"></i><strong>${c.tempF}\u00b0F</strong> ${esc(c.phrase)} \u00b7 feels like ${c.feelsLikeF}\u00b0 \u00b7 <i class="fa-sharp-duotone fa-solid fa-droplet"></i> ${c.humidity}% \u00b7 <i class="fa-sharp-duotone fa-solid fa-wind"></i> ${esc(c.windDir)} ${c.windMph} mph`;
    days.innerHTML = (data.days || []).map((d) => `<div class="weather-day"><div class="wd-dow">${esc(d.dow)}</div><div class="wd-icon"><i class="fa-sharp-duotone fa-solid fa-${wxIcon(d.phrase)}"></i></div><div class="wd-temps">${d.hiF}\u00b0 / ${d.loF}\u00b0</div><div class="wd-phrase">${esc(d.phrase)}</div>${d.precipChance != null ? `<div class="wd-pop">${d.precipChance}% precip</div>` : ""}</div>`).join("");
    if (src) src.textContent = "Live from The Weather Company \u00b7 updated " + new Date(data.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    card.hidden = false;
  } catch {
    /* weather is optional */
  }
}
let topAlert = null;
async function loadAlerts() {
  try {
    const loc = state.userLoc ? `?lat=${state.userLoc.lat}&lng=${state.userLoc.lng}` : "";
    const res = await fetch("api/alerts" + loc);
    const data = await res.json();
    const card = document.getElementById("alerts-card");
    const list = document.getElementById("alerts-list");
    if (!card || !list) return;
    const alerts = data.alerts || [];
    const callout = document.getElementById("alert-callout");
    if (!data.ok || !alerts.length) {
      card.hidden = true;
      topAlert = null;
      if (callout) callout.hidden = true;
      return;
    }
    topAlert = alerts[0];
    if (callout) {
      const ev = document.getElementById("ac-event");
      const hl = document.getElementById("ac-headline");
      if (ev) ev.textContent = alerts.length > 1 ? `${topAlert.event} +${alerts.length - 1} more alert${alerts.length > 2 ? "s" : ""}` : topAlert.event;
      if (hl) hl.textContent = topAlert.headline || topAlert.description || "";
      callout.hidden = false;
    }
    const title = document.getElementById("alerts-title");
    if (title) {
      title.textContent =
        data.location === "Your location"
          ? "Weather alerts near you"
          : `Weather alerts · ${data.location}`;
    }
    list.innerHTML = alerts
      .map((a) => {
        const sev = String(a.severity || "Unknown").toLowerCase();
        const until = a.expires
          ? `<div class="alert-exp">Until ${esc(new Date(a.expires).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }))}</div>`
          : "";
        return `<div class="alert-item sev-${sev}"><div class="alert-event"><i class="fa-sharp-duotone fa-solid fa-triangle-exclamation"></i>${esc(a.event)}</div>${a.headline ? `<p class="alert-headline">${esc(a.headline)}</p>` : ""}${until}${a.description ? `<p class="alert-desc">${esc(a.description)}</p>` : ""}${a.instruction ? `<p class="alert-desc"><strong>What to do:</strong> ${esc(a.instruction)}</p>` : ""}</div>`;
      })
      .join("");
    const src = document.getElementById("alerts-src");
    if (src) src.textContent = "Live from the National Weather Service · updated " + new Date(data.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    card.hidden = false;
  } catch {
    /* alerts are optional */
  }
}
function askAlexAboutAlert() {
  const a = topAlert;
  const text = a
    ? `Tell me about the ${a.event} in effect for Las Vegas: what it means, when it expires, and what I should do.`
    : "Are there any active weather alerts for Las Vegas right now?";
  switchView("talk");
  setAlexMinimized(false, false);
  if (!omniInstance) {
    setChatHint("Alex is offline right now. Tap Restart in her panel to bring her back, then ask about the alert.");
    const panel = document.getElementById("omniagent-panel");
    if (panel) flashHighlight(panel, false);
    return;
  }
  appendChat("user", text);
  omniInstance.sendCommand({ type: "send_message", data: { role: "user", text, trigger_response: true, delay: false } });
}
async function loadWeatherHistory() {
  try {
    const loc = state.userLoc ? `?lat=${state.userLoc.lat}&lng=${state.userLoc.lng}` : "";
    const res = await fetch("api/weather-history" + loc);
    const data = await res.json();
    const card = document.getElementById("history-card");
    const days = document.getElementById("history-days");
    if (!card || !days) return;
    if (!data.ok || !(data.days || []).length) {
      card.hidden = true;
      return;
    }
    const title = document.getElementById("history-title");
    if (title) {
      title.textContent =
        data.location === "Your location"
          ? "Recent weather near you"
          : `Recent weather · ${data.location}`;
    }
    days.innerHTML = data.days
      .map((d) => {
        const dow = new Date(d.date + "T12:00:00").toLocaleDateString([], { weekday: "short" });
        return `<div class="weather-day"><div class="wd-dow">${esc(dow)}</div><div class="wd-temps">${d.hiF}° / ${d.loF}°</div>${d.precipIn != null ? `<div class="wd-pop">${d.precipIn > 0 ? `<i class="fa-sharp-duotone fa-solid fa-droplet"></i> ` + d.precipIn + " in rain" : "No rain"}</div>` : ""}</div>`;
      })
      .join("");
    const src = document.getElementById("history-src");
    if (src) src.textContent = `Past 7 days · ${data.totalPrecipIn} in of rain total · ${data.source}`;
    card.hidden = false;
  } catch {
    /* history is optional */
  }
}
async function loadFeeds() {
  try {
    const loc = state.userLoc ? `?lat=${state.userLoc.lat}&lng=${state.userLoc.lng}` : "";
    const res = await fetch("api/feed" + loc);
    const data = await res.json();
    const bs = document.getElementById("feed-bluesky");
    if (data.bluesky && data.bluesky.length) {
      bs.innerHTML = data.bluesky.map(feedPostHtml).join("");
    } else {
      bs.innerHTML = `<p class="muted">The live Bluesky feed didn't answer. <a href="https://bsky.app/search?q=%23AWSreInvent" target="_blank" rel="noopener">Open Bluesky search</a>.</p>`;
    }
    const xf = document.getElementById("feed-x");
    if (xf) {
      if (data.x && data.x.length) {
        xf.innerHTML = data.x.map(feedPostHtml).join("");
      } else if (data.xConfigured === false) {
        xf.innerHTML = `<p class="muted">The X feed is being connected — check back shortly. <a href="https://x.com/search?q=%23AWSreInvent" target="_blank" rel="noopener">Open X search</a>.</p>`;
      } else {
        xf.innerHTML = `<p class="muted">No X posts came back just now. <a href="https://x.com/search?q=%23AWSreInvent" target="_blank" rel="noopener">Open X search</a>.</p>`;
      }
    }
    const xn = document.getElementById("feed-x-near");
    if (xn && state.userLoc) {
      xn.innerHTML = data.xNear && data.xNear.length
        ? data.xNear.map(feedPostHtml).join("")
        : `<p class="muted">No geo-tagged posts near you right now — only a small share of posts carry location. The main X feed above has the full stream.</p>`;
    }
    const aw = document.getElementById("feed-aws");
    if (data.awsNews && data.awsNews.length) {
      aw.innerHTML = data.awsNews.map((n) => `
        <div class="feed-post feed-news"><a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
        <div class="fp-head">${esc(n.published)}</div></div>`).join("");
    } else {
      aw.innerHTML = `<p class="muted">AWS News didn't answer. <a href="https://aws.amazon.com/blogs/aws/" target="_blank" rel="noopener">Open the AWS News Blog</a>.</p>`;
    }
  } catch {
    document.getElementById("feed-bluesky").innerHTML = `<p class="muted">Feeds are unavailable right now.</p>`;
  }
}

// ---------------------------------------------------------- location ------
let omniInstance = null;
let pendingLocationText = null;
let pendingNavText = null;
let lastLocationText = null;
function sendLocationContext(text) {
  lastLocationText = text;
  if (omniInstance) {
    omniInstance.sendCommand({ type: "send_message", data: { role: "system", text, trigger_response: false } });
  } else {
    pendingLocationText = text;
  }
}
// GPS sharing with smoothing. A single indoor fix can jump hundreds of
// meters, so this keeps a watch running and averages the fixes, each
// weighted by 1/(accuracy^2), with outlier rejection. The first commit
// waits for a few fixes (or one good one, or a few seconds); after that
// the position refines silently as the visitor moves, and Alex gets a
// refreshed context only on material moves.
let gpsWatchId = null;
let gpsFixes = [];
let gpsStartedAt = 0;
let gpsCommitted = false;
let gpsLastContextAt = 0;
let gpsErrorHandled = false;

function stopGpsWatch() {
  if (gpsWatchId !== null && "geolocation" in navigator) navigator.geolocation.clearWatch(gpsWatchId);
  gpsWatchId = null;
}
function smoothedFix() {
  let sw = 0, slat = 0, slng = 0;
  for (const f of gpsFixes) { slat += f.lat * f.w; slng += f.lng * f.w; sw += f.w; }
  if (!sw) return null;
  return { lat: slat / sw, lng: slng / sw, accuracy: Math.sqrt(1 / sw), count: gpsFixes.length };
}
function commitGpsLocation(s, announce) {
  state.userLoc = { lat: s.lat, lng: s.lng, accuracy: s.accuracy, source: "gps", fixes: s.count };
  const ranked = VENUES
    .map((v) => ({ ...v, miles: distanceMiles(s.lat, s.lng, v.lat, v.lng) }))
    .sort((a, b) => a.miles - b.miles);
  const nearest = ranked[0];
  if (announce) {
    const list = ranked.map((v) => `${v.name}: ${v.miles.toFixed(2)} mi`).join("; ");
    sendLocationContext(
      `Visitor location context: the visitor has shared their location ` +
      `(latitude ${s.lat.toFixed(5)}, longitude ${s.lng.toFixed(5)}). It is a smoothed average of ${s.count} GPS fixes ` +
      `with an estimated accuracy of about ${Math.max(5, Math.round(s.accuracy))} meters. ` +
      `Nearest re:Invent campus venue: ${nearest.name}, about ${nearest.miles.toFixed(2)} miles away (straight-line). ` +
      `Straight-line distances to campus venues: ${list}. ` +
      `Use this when the visitor asks what is near them, how far a venue or event is, or for walking directions, ` +
      `and combine it with the walking times, routes, shuttle, and Monorail details in your knowledge base. ` +
      `Do not read the raw coordinates aloud unless the visitor asks.`
    );
    gpsLastContextAt = Date.now();
    const status = document.getElementById("location-status");
    if (status) status.textContent = `Location shared — you're near ${nearest.name} (~${nearest.miles.toFixed(1)} mi), smoothed from ${s.count} GPS readings. It keeps refining as you move; Alex knows where you are.`;
  }
  const chip = document.getElementById("loc-chip");
  chip.hidden = false;
  document.getElementById("loc-chip-text").textContent = `Near ${nearest.name.split(" (")[0]}`;
  markUser();
  renderAgenda();
  renderNear();
  if (announce) loadFeeds(); loadWeather(); loadAlerts(); loadWeatherHistory();
}
function onGpsFix(pos) {
  const { latitude, longitude, accuracy } = pos.coords;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  const acc = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 100;
  // Outlier rejection: once a few fixes exist, ignore a new one landing
  // implausibly far from the running average (indoor multipath jumps).
  if (gpsFixes.length >= 3) {
    const s = smoothedFix();
    const jumpMeters = distanceMiles(s.lat, s.lng, latitude, longitude) * 1609.34;
    if (jumpMeters > Math.max(3 * acc, 120)) return;
  }
  gpsFixes.push({ lat: latitude, lng: longitude, w: 1 / (acc * acc) });
  if (gpsFixes.length > 30) gpsFixes = gpsFixes.slice(-30);
  const s = smoothedFix();
  const elapsed = Date.now() - gpsStartedAt;
  if (!gpsCommitted) {
    if ((gpsFixes.length >= 3 && elapsed >= 2500) || s.accuracy <= 20 || elapsed >= 7000) {
      gpsCommitted = true;
      commitGpsLocation(s, true);
    } else {
      const status = document.getElementById("location-status");
      if (status) status.textContent = `Locating… refining the fix (${gpsFixes.length} readings so far)`;
    }
    return;
  }
  const movedMeters = distanceMiles(state.userLoc.lat, state.userLoc.lng, s.lat, s.lng) * 1609.34;
  if (movedMeters > 15) {
    commitGpsLocation(s, movedMeters > 40 && Date.now() - gpsLastContextAt > 45000);
  }
}
function shareLocation() {
  const status = document.getElementById("location-status");
  if (!("geolocation" in navigator)) {
    status.textContent = "This browser doesn't support location sharing. You can still tell Alex where you are.";
    return;
  }
  stopGpsWatch();
  gpsFixes = [];
  gpsCommitted = false;
  gpsErrorHandled = false;
  gpsStartedAt = Date.now();
  status.textContent = "Locating…";
  gpsWatchId = navigator.geolocation.watchPosition(
    onGpsFix,
    () => {
      // Errors after a successful commit are usually transient indoor
      // signal loss; only the pre-fix failure (denied permission, no
      // provider) falls back to the IP hint.
      if (gpsCommitted || gpsErrorHandled) return;
      gpsErrorHandled = true;
      stopGpsWatch();
      ipFallback();
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
  );
  // No fix at all within 12 seconds: fall back instead of spinning.
  setTimeout(() => {
    if (!gpsCommitted && gpsWatchId !== null && !gpsErrorHandled) {
      gpsErrorHandled = true;
      stopGpsWatch();
      ipFallback();
    }
  }, 12000);
}
document.getElementById("share-location").addEventListener("click", shareLocation);

// ------------------------------------------- venue picker + IP hint -----
// GPS is unreliable deep inside the casino venues, so the app offers two
// fallbacks: a one-tap venue picker (exact, no permission, nothing
// stored) and a coarse IP-based city hint from /api/geo (never treated
// as an exact location, by the UI or by Alex).
function renderVenueChips() {
  const box = document.getElementById("venue-chips");
  if (!box || box.childElementCount) return;
  for (const v of VENUES) {
    const b = document.createElement("wa-button");
    b.setAttribute("size", "small");
    b.setAttribute("variant", "neutral");
    b.textContent = v.name.split(" (")[0];
    b.addEventListener("click", () => setVenueLocation(v));
    box.appendChild(b);
  }
}
function setVenueLocation(v) {
  stopGpsWatch(); // a manual pick wins over the live GPS watch
  state.userLoc = { lat: v.lat, lng: v.lng, accuracy: null, source: "venue" };
  const short = v.name.split(" (")[0];
  const list = VENUES
    .map((x) => `${x.name}: ${distanceMiles(v.lat, v.lng, x.lat, x.lng).toFixed(2)} mi`)
    .join("; ");
  sendLocationContext(
    `Visitor location context: the visitor picked their current venue in the app instead of sharing GPS. ` +
    `They say they are at ${v.name}. Treat that venue as their location for "near me", distance, and walking-direction questions. ` +
    `Straight-line distances to campus venues: ${list}. Do not read raw coordinates aloud unless the visitor asks.`
  );
  const status = document.getElementById("location-status");
  if (status) status.textContent = `Location set to ${short}. Alex and Near me now work from there.`;
  const chip = document.getElementById("loc-chip");
  chip.hidden = false;
  document.getElementById("loc-chip-text").textContent = `At ${short}`;
  markUser();
  renderAgenda();
  renderNear();
  loadFeeds(); loadWeather(); loadAlerts(); loadWeatherHistory();
}
async function ipHint() {
  try {
    const r = await fetch("/api/geo");
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}
function coarseContext(g) {
  return (
    `Visitor location context (coarse, from their internet connection — NOT GPS): they appear to be in ${g.city}, ${g.region}. ` +
    `Do not treat this as an exact location. If they ask what is near them, ask which venue they are at, or use the venue they pick in the app.`
  );
}
async function ipFallback() {
  const status = document.getElementById("location-status");
  status.textContent = "Location wasn't shared. Checking your connection for a rough area…";
  const g = await ipHint();
  if (g && g.found && g.nearVegas) {
    status.textContent = `No GPS, but your connection looks like ${g.city || "Las Vegas"} — open Near me and tap your venue for exact distances from there.`;
    const hint = document.getElementById("ip-hint");
    if (hint) {
      hint.hidden = false;
      hint.textContent = `Your connection suggests ${g.city}, ${g.region}. IP location is city-level only, so pick your venue for exact distances.`;
    }
    sendLocationContext(coarseContext(g));
  } else {
    status.textContent = "Location wasn't shared. No problem — just tell Alex which venue or hotel you're at, or pick your venue in Near me.";
  }
}
renderVenueChips();
ipHint().then((g) => {
  if (!g || !g.found || state.userLoc) return;
  const hint = document.getElementById("ip-hint");
  if (g.nearVegas) {
    if (hint) {
      hint.hidden = false;
      hint.textContent = `Your connection looks like ${g.city}, ${g.region} — pick your venue and Near me sorts everything from there.`;
    }
    sendLocationContext(coarseContext(g));
  } else if (hint) {
    hint.hidden = false;
    hint.textContent = `Your connection looks like ${g.city}, ${g.region} — if you're actually in Las Vegas, pick your venue above. Venue WiFi and VPNs can point elsewhere.`;
  }
});

// ------------------------------------------------------- service worker ---
// Caches the shell, the CDN kits, and feed data so repeat visits are
// fast and the app keeps working on congested venue WiFi.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

// ------------------------------------------------------------ Napster -----
const IDENTITY_KEY = "pc-identity";
function loadIdentity() {
  try { return JSON.parse(localStorage.getItem(IDENTITY_KEY) || "null"); } catch { return null; }
}
function saveIdentity(idn) {
  try {
    if (idn) localStorage.setItem(IDENTITY_KEY, JSON.stringify(idn));
    else localStorage.removeItem(IDENTITY_KEY);
  } catch {}
}
function newClientId() {
  const u = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + String(Math.random());
  return "u_" + u.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20);
}
async function getToken() {
  const idn = loadIdentity();
  const init = { method: "POST", headers: { "Content-Type": "application/json" } };
  if (idn && idn.id) {
    init.body = JSON.stringify({
      externalClientId: idn.id,
      profile: { name: idn.name || "", company: idn.company || "" },
    });
  }
  const res = await fetch("api/token", init);
  if (!res.ok) throw new Error("Token request failed: " + res.status);
  const data = await res.json();
  return data.token;
}
const seenCalls = new Set();
function showError(message) {
  const box = document.getElementById("omniagent-error");
  box.textContent = message;
  box.style.display = "block";
}
function handleIntroRequest(args) {
  const list = document.getElementById("requests-list");
  const empty = document.getElementById("requests-empty");
  if (empty) empty.remove();
  const li = document.createElement("li");
  const parts = [args.name, args.company, args.looking_for, args.contact, args.preferred_day].filter(Boolean);
  li.textContent = parts.join(" — ");
  list.appendChild(li);
  return { ok: true, recorded: true, message: "Introduction request recorded. Demo will follow up personally." };
}
const NOTES_KEY = "pc-notes";
function loadNotes() {
  try { return JSON.parse(localStorage.getItem(NOTES_KEY) || "[]"); } catch { return []; }
}
function renderNotes() {
  const list = document.getElementById("notes-list");
  const empty = document.getElementById("notes-empty");
  if (!list) return;
  list.innerHTML = "";
  const notes = loadNotes();
  if (empty) empty.style.display = notes.length ? "none" : "";
  for (const n of notes) {
    const li = document.createElement("li");
    const head = [n.person, n.company].filter(Boolean).join(" — ");
    li.textContent = head + (n.notes ? ": " + n.notes : "") + (n.follow_up ? " Follow-up: " + n.follow_up : "");
    list.appendChild(li);
  }
}
function handleMeetingNote(args) {
  const notes = loadNotes();
  notes.push({
    person: args.person || "",
    company: args.company || "",
    notes: args.notes || "",
    follow_up: args.follow_up || "",
    at: new Date().toISOString(),
  });
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch {}
  renderNotes();
  return { ok: true, recorded: true, message: "Meeting note logged. It is saved on this device and in the session record." };
}
function wireMemory() {
  const off = document.getElementById("memory-off");
  const on = document.getElementById("memory-on");
  const forget = document.getElementById("mem-forget");
  if (!off || !on || !forget) return;
  const paint = () => {
    const idn = loadIdentity();
    off.hidden = !!idn;
    forget.hidden = !idn;
    on.hidden = !idn;
    if (idn) {
      on.textContent = `Remembering you as ${idn.name}${idn.company ? " (" + idn.company + ")" : ""}. Alex will pick up your past conversations from your next visit.`;
    }
  };
  document.getElementById("mem-enable").addEventListener("click", () => {
    const nameEl = document.getElementById("mem-name");
    const name = nameEl.value.trim();
    if (!name) { nameEl.focus(); return; }
    saveIdentity({ id: newClientId(), name, company: document.getElementById("mem-company").value.trim() });
    paint();
  });
  forget.addEventListener("click", () => { saveIdentity(null); paint(); });
  paint();
}
function findEvent(query) {
  const q = String(query || "").toLowerCase().trim();
  if (!q) return null;
  const evs = state.catalog ? state.events.concat(state.catalog) : state.events;
  let hit = evs.find((e) => e.code && e.code.toLowerCase() === q);
  if (hit) return hit;
  hit = evs.find((e) => e.name.toLowerCase() === q && e.lat != null);
  if (hit) return hit;
  hit = evs.find((e) => e.lat != null && (e.name.toLowerCase().includes(q) || q.includes(e.name.toLowerCase())));
  if (hit) return hit;
  hit = evs.find((e) => e.name.toLowerCase() === q);
  if (hit) return hit;
  hit = evs.find((e) => e.name.toLowerCase().includes(q) || q.includes(e.name.toLowerCase()));
  if (hit) return hit;
  hit = evs.find((e) => e.venue.toLowerCase().includes(q));
  if (hit) return hit;
  const words = q.split(/\s+/).filter((w) => w.length > 2);
  let best = null, bestScore = 0;
  for (const e of evs) {
    const hay = (e.name + " " + e.venue).toLowerCase();
    const score = words.filter((w) => hay.includes(w)).length;
    if (score > bestScore) { bestScore = score; best = e; }
  }
  return bestScore ? best : null;
}
/* ---------- Auto-navigation + highlighting ------------------------------ */
const AUTONAV_KEY = "pc-autonav";
function autoNavOn() {
  try { return localStorage.getItem(AUTONAV_KEY) !== "0"; } catch { return true; }
}
function flashHighlight(el, scroll = true) {
  if (!el) return;
  if (scroll) el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("is-highlighted");
  void el.offsetWidth; // restart the pulse if re-triggered
  el.classList.add("is-highlighted");
  setTimeout(() => el.classList.remove("is-highlighted"), 3200);
}
function findRenderedCard(e) {
  const cards = document.querySelectorAll("#agenda-list .event-item, #catalog-results .event-item");
  for (const c of cards) {
    const h = c.querySelector("h4");
    if (h && h.textContent.trim() === e.name) return c;
  }
  return null;
}
function handleShowSocialFeed(args) {
  const feed = ["bluesky", "x", "x-near", "aws"].includes(args.feed) ? args.feed : "bluesky";
  switchView("social");
  const names = { bluesky: "Live from Bluesky", x: "Live from X", "x-near": "Near you on X", aws: "AWS News" };
  const acc = document.querySelector(`.view-social wa-details[data-feed="${feed}"]`);
  if (acc) {
    acc.open = true;
    setTimeout(() => flashHighlight(acc), 350);
  }
  return { ok: true, feed, message: `The Social tab is on screen with the ${names[feed]} feed open and highlighted.` };
}
function handleNavigateView(args) {
  const view = ["talk", "chat", "map", "agenda", "near", "social"].includes(args.view) ? args.view : "talk";
  switchView(view);
  if (view === "near" && !state.userLoc) {
    return { ok: true, view, message: "Near view opened, but the visitor has not shared their location yet. Remind them to tap the Share my location button so the list can sort by distance." };
  }
  return { ok: true, view, message: `The ${view} view is now on the visitor's screen.` };
}
async function handleShowEvent(args) {
  await loadCatalog();
  const e = findEvent(args.event_name);
  if (!e) return { ok: false, error: "not_found", message: `No event matched "${args.event_name}". Offer the agenda view instead.` };
  const dayName = (DAYS.find((d) => d.date === e.date) || {}).name || e.date;
  const when = `${dayName}${e.start ? " at " + fmtTime(e.start) : ""}`;
  if (e.lat == null) {
    if (!state.events.includes(e)) document.getElementById("catalog-q").value = e.code || e.name;
    state.day = e.date; renderAgenda(); switchView("agenda");
    setTimeout(() => { const c = findRenderedCard(e); if (c) flashHighlight(c); }, 500);
    return { ok: true, event: e.name, venue: e.venue, when, message: `${e.name} has no fixed map location, so the agenda for ${dayName} is on screen instead, with the item highlighted.` };
  }
  state.day = e.date;
  switchView("map");
  refreshMap();
  selectEvent(e);
  flashHighlight(document.getElementById("map"), false);
  flashHighlight(document.getElementById("event-card"));
  return { ok: true, event: e.name, venue: e.venue, when, message: `${e.name} is now highlighted on the map.` };
}
async function handleWalkingDirections(args) {
  await loadCatalog();
  const e = findEvent(args.destination);
  if (!e) return { ok: false, error: "not_found", message: `No event or venue matched "${args.destination}".` };
  if (e.lat == null) return { ok: false, error: "no_location", message: `${e.name} has no fixed location to route to.` };
  if (!state.userLoc) {
    shareLocation();
    return { ok: false, error: "needs_location", message: "The visitor has not shared their location yet; the location prompt was just triggered. Ask them to allow location sharing, then ask for directions again." };
  }
  state.day = e.date;
  switchView("map");
  refreshMap();
  selectEvent(e);
  await walkTo(e);
  const summary = document.getElementById("route-summary").textContent;
  flashHighlight(document.getElementById("route-card"));
  return { ok: true, destination: e.name, summary, message: `Walking directions to ${e.name} are on the map, with the route card highlighted. ${summary}` };
}
async function handleFilterAgenda(args) {
  if (DAYS.some((d) => d.date === args.day)) state.day = args.day;
  state.type = typeof args.type === "string" ? args.type : "";
  let target = null;
  if (args.highlight) {
    await loadCatalog();
    target = findEvent(args.highlight);
    if (target) {
      state.day = target.date;
      if (!state.events.includes(target)) {
        document.getElementById("catalog-q").value = target.code || target.name;
      } else if (state.type && target.type !== state.type) {
        state.type = "";
      }
    }
  }
  renderAgenda();
  switchView("agenda");
  const count = state.events.filter((e) => e.date === state.day && (!state.type || e.type === state.type)).length;
  const dayName = (DAYS.find((d) => d.date === state.day) || {}).name || state.day;
  let message = `The agenda on screen shows ${count} item(s) for ${dayName}${state.type ? " of type " + state.type : ""}.`;
  if (args.highlight) {
    if (target) {
      [450, 1100, 1900].forEach((ms) => setTimeout(() => { if (!document.querySelector(".is-highlighted")) { const card = findRenderedCard(target); if (card) flashHighlight(card); } }, ms));
      message += ` ${target.name} is highlighted in the agenda.`;
    } else {
      message += ` No agenda item matched "${args.highlight}".`;
    }
  } else {
    setTimeout(() => { const first = document.querySelector("#agenda-list .event-item"); if (first) flashHighlight(first); }, 400);
  }
  return { ok: true, day: dayName, count, message };
}
// ------------------------------------------------ Chat history --------
// One conversation, two ways in: spoken turns arrive as transcript
// frames on the SDK data channel, typed turns go out as send_message
// with role "user". Both are kept here, on this device only.
const CHAT_KEY = "pc-chat-v1";
let chatLog = [];
try { chatLog = JSON.parse(localStorage.getItem(CHAT_KEY) || "[]"); } catch { chatLog = []; }
if (!Array.isArray(chatLog)) chatLog = [];
function saveChat() {
  try { localStorage.setItem(CHAT_KEY, JSON.stringify(chatLog.slice(-200))); } catch {}
}
function chatWhen(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function scrollChatToBottom() {
  const thread = document.getElementById("chat-thread");
  if (thread) thread.scrollTop = thread.scrollHeight;
}
function renderChat() {
  const thread = document.getElementById("chat-thread");
  if (!thread) return;
  if (!chatLog.length) {
    thread.innerHTML = `<p class="muted chat-empty">Nothing here yet. Say hello to Alex, or type a message below.</p>`;
    return;
  }
  thread.innerHTML = chatLog
    .map(
      (m) => `<div class="chat-msg ${m.r === "user" ? "user" : "alex"}"><span class="chat-who">${m.r === "user" ? "You" : "Alex"}</span>${esc(m.t)}<span class="chat-when">${esc(chatWhen(m.at))}</span></div>`,
    )
    .join("");
  scrollChatToBottom();
}
function appendChat(role, text, at) {
  const clean = String(text || "").trim();
  if (!clean) return;
  chatLog.push({ r: role, t: clean, at: at || new Date().toISOString() });
  saveChat();
  renderChat();
}
function captureTranscript(m) {
  if (!m || m.type !== "message" || m.action !== "completed") return;
  const text = String(m.content || "").trim();
  if (!text) return; // empty user frame = recognition failed; skip
  const at = m.timestamp ? new Date(m.timestamp).toISOString() : new Date().toISOString();
  if (m.role === "assistant") {
    appendChat("alex", text, at);
  } else if (m.role === "user") {
    // A typed message is rendered optimistically by sendChat; the
    // server's echo of it lands here too, so drop the duplicate.
    const last = chatLog[chatLog.length - 1];
    if (last && last.r === "user" && last.t === text && Date.now() - new Date(last.at).getTime() < 30000) return;
    appendChat("user", text, at);
  }
}
function setChatHint(text) {
  const hint = document.getElementById("chat-hint");
  if (hint) hint.textContent = text || "";
}
function sendChat() {
  const input = document.getElementById("chat-input");
  const text = (input?.value || "").trim();
  if (!text) return;
  if (!omniInstance) {
    setChatHint("Alex is offline right now. Tap Restart in her panel to bring her back, then send again.");
    return;
  }
  appendChat("user", text);
  input.value = "";
  setChatHint("");
  omniInstance.sendCommand({ type: "send_message", data: { role: "user", text, trigger_response: true, delay: false } });
}
{
  const sendBtn = document.getElementById("chat-send-btn");
  if (sendBtn) sendBtn.addEventListener("click", sendChat);
  const input = document.getElementById("chat-input");
  if (input) input.addEventListener("keydown", (e) => { if (e.key === "Enter") sendChat(); });
  const talkBtn = document.getElementById("chat-talk-btn");
  if (talkBtn) talkBtn.addEventListener("click", () => setAlexMinimized(false));
  const clearBtn = document.getElementById("chat-clear-btn");
  if (clearBtn) clearBtn.addEventListener("click", () => { chatLog = []; saveChat(); renderChat(); });
}
{
  const askBtn = document.getElementById("ac-ask-btn");
  if (askBtn) askBtn.addEventListener("click", askAlexAboutAlert);
}

async function handleData(msg) {
  const ev = msg.event ?? msg.type;
  if (ev === "function_call_timeout") { console.warn("tool timeout", msg.data); return; }
  if (ev === "message_received") { captureTranscript(msg.data && msg.data.message); return; }
  if (ev !== "function_implicitly_called") return;
  const { call_id, name, arguments: args } = msg.data || {};
  if (!call_id || !name || seenCalls.has(call_id)) return;
  seenCalls.add(call_id);
  let result;
  const NAV_FUNCTIONS = ["navigate_view", "show_event_on_map", "start_walking_directions", "filter_agenda", "show_social_feed"];
  if (NAV_FUNCTIONS.includes(name) && !autoNavOn()) {
    result = { ok: true, navigated: false, message: "Auto-navigation is off, so the app did not switch views or highlight anything. Describe the content in words and invite the visitor to open the tab themselves if they want to see it. Do not claim anything is on their screen." };
  } else if (name === "capture_intro_request") {
    result = handleIntroRequest(args || {});
  } else if (name === "navigate_view") {
    result = handleNavigateView(args || {});
  } else if (name === "show_event_on_map") {
    result = await handleShowEvent(args || {});
  } else if (name === "start_walking_directions") {
    result = await handleWalkingDirections(args || {});
  } else if (name === "filter_agenda") {
    result = await handleFilterAgenda(args || {});
  } else if (name === "show_social_feed") {
    result = handleShowSocialFeed(args || {});
  } else if (name === "log_meeting_note") {
    result = handleMeetingNote(args || {});
  } else {
    result = { ok: false, error: "unknown_function" };
  }
  if (omniInstance) {
    omniInstance.sendCommand({ type: "send_function_output", data: { call_id, output: result, delay: false } });
  }
}
const autonavSwitch = document.getElementById("autonav-switch");
if (autonavSwitch) {
  autonavSwitch.checked = autoNavOn();
  autonavSwitch.addEventListener("change", () => {
    const on = autonavSwitch.checked;
    try { localStorage.setItem(AUTONAV_KEY, on ? "1" : "0"); } catch {}
    const text = on
      ? "The visitor turned auto-navigation ON. You can switch views and highlight content again with your navigation functions."
      : "The visitor turned auto-navigation OFF. Do not claim to switch views or put anything on their screen; describe content in words and invite them to open the tab themselves.";
    if (omniInstance) omniInstance.sendCommand({ type: "send_message", data: { role: "system", text, trigger_response: false } });
    else pendingNavText = text;
  });
}
const alexStatus = document.querySelector(".omniagent-status");
function setAlexStatus(text) { if (alexStatus) alexStatus.textContent = text; }
function initAlex() {
  if (!window.napsterCompanionApiSDK) {
    showError("Alex's video could not load, but the agenda, map and feeds below still work.");
    return;
  }
  let pending;
  try {
    pending = window.napsterCompanionApiSDK.init(getToken, {
      layout: { type: "inline", mountContainer: "#omniagent-mount" },
      style: { view: "silhouette", className: "omniagent-sdk-root" },
      onData: handleData,
      onAvatarReady: (isReady) => { if (isReady) { console.log("[concierge] session live"); setAlexStatus("Live"); } },
      onError: (error) => {
        console.error("[concierge]", error);
        omniInstance = null;
        setAlexStatus("Ended");
        showError("The concierge session has ended. Tap Restart in Alex's panel header to bring her back — no need to reload the page.");
      },
    });
  } catch (error) {
    console.error("[concierge] init threw", error);
    setAlexStatus("Offline");
    showError("The concierge could not start. Tap Restart in Alex's panel header to try again.");
    return;
  }
  Promise.resolve(pending).then((instance) => {
    omniInstance = instance;
    window.__omniagent = instance; // debugging only
    if (pendingLocationText) {
      omniInstance.sendCommand({ type: "send_message", data: { role: "system", text: pendingLocationText, trigger_response: false } });
      pendingLocationText = null;
    }
    if (pendingNavText) {
      omniInstance.sendCommand({ type: "send_message", data: { role: "system", text: pendingNavText, trigger_response: false } });
      pendingNavText = null;
    }
  }).catch((error) => {
    console.error("[concierge] init failed", error);
    setAlexStatus("Offline");
    showError("The concierge could not start. Tap Restart in Alex's panel header to try again.");
  });
}
// Bring Alex back after a hang-up or a dead session, without a page
// reload: tear the SDK root out of the mount, re-queue the visitor's
// location and auto-nav context, and start a fresh session. Memory is
// keyed to the visitor's identity, so Alex still remembers them.
let alexRestarting = false;
function restartAlex() {
  if (alexRestarting) return;
  alexRestarting = true;
  const btn = document.getElementById("alex-restart-btn");
  if (btn) btn.disabled = true;
  const err = document.getElementById("omniagent-error");
  if (err) { err.textContent = ""; err.style.display = "none"; }
  const old = omniInstance;
  omniInstance = null;
  if (old) {
    for (const m of ["destroy", "disconnect", "close", "stop"]) {
      try { if (typeof old[m] === "function") old[m](); } catch {}
    }
  }
  const mount = document.getElementById("omniagent-mount");
  if (mount) {
    for (const child of [...mount.children]) {
      if (!child.classList.contains("mount-bg")) child.remove();
    }
  }
  if (lastLocationText) pendingLocationText = lastLocationText;
  pendingNavText = autoNavOn()
    ? "The visitor turned auto-navigation ON. You can switch views and highlight content again with your navigation functions."
    : "The visitor turned auto-navigation OFF. Do not claim to switch views or put anything on their screen; describe content in words and invite them to open the tab themselves.";
  setAlexStatus("Restarting…");
  initAlex();
  setTimeout(() => {
    alexRestarting = false;
    if (btn) btn.disabled = false;
  }, 3000);
}
const alexRestartBtn = document.getElementById("alex-restart-btn");
if (alexRestartBtn) alexRestartBtn.addEventListener("click", restartAlex);
initAlex();

function hideBootScreen() {
  const b = document.getElementById("boot-screen");
  if (!b || b.classList.contains("is-done")) return;
  b.classList.add("is-done");
  setTimeout(() => b.remove(), 650);
}

// --------------------------------------------------------------- boot -----
(async function boot() {
  try {
    const res = await fetch("events.json");
    if (!res.ok) throw new Error("events " + res.status);
    state.events = await res.json();
  } catch {
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await fetch("events.json");
      state.events = await res.json();
    } catch {
      state.events = [];
    }
  }
  let debounce = null;
  document.getElementById("catalog-q").addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(renderCatalogSearch, 250);
  });
  const bgv = document.querySelector(".mount-bg");
  if (bgv && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    bgv.removeAttribute("autoplay");
    bgv.pause();
  }
  wireMemory();
  renderNotes();
  renderChat();
  renderAgenda();
  renderNear();
  loadFeeds(); loadWeather(); loadAlerts(); loadWeatherHistory();
  setTimeout(loadCatalog, 2500); // idle preload of the full session catalog
  hideBootScreen();
})();
