// Flight map. All flights live in travel/flights.json:
//   airports: { "ATL": { "name", "lat", "lon" } }
//   flights:  [{ "from", "to", "year", "flight", "aircraft" }]
// Flights are listed from the first to the latest; the page shows the latest first.
// "year" is the year of departure in the local time of the departure airport.

const DATA_URL = new URL("../../travel/flights.json", import.meta.url);
// Coastlines: Natural Earth (public domain), packaged as TopoJSON by world-atlas.
const LAND_URLS = [
  "https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-50m.json",
  "https://unpkg.com/world-atlas@2.0.2/land-50m.json"
];

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const FAN_GAP = 5; // pixels between flights on the same route
const REVEAL_MS = 2400;
const LAP_MS = 4200;
const COLORS = {
  land: "#e2ddd0",
  coast: "rgba(114, 93, 47, 0.34)",
  grid: "rgba(18, 21, 18, 0.055)",
  route: "165, 139, 79",
  ink: "#121512",
  paper: "#f1efe9"
};

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ease = (t) => t * t * (3 - 2 * t);

// Patterson cylindrical projection: a wall-map look that can be panned around
// the world without an edge and does not stretch polar routes like Mercator.
const projectY = (lat) => {
  const p = lat * RAD;
  const p2 = p * p;
  const p4 = p2 * p2;
  return -p * (1.0148 + p4 * (0.23185 + p2 * (-0.14499 + p2 * 0.02406)));
};

const canvas = document.querySelector("[data-canvas]");
const context = canvas.getContext("2d");
const map = document.querySelector("[data-map]");
const card = document.querySelector("[data-card]");
const log = document.querySelector("[data-log]");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const stacked = window.matchMedia("(max-width: 860px)");

const view = { k: 200, x: 0, y: 0 }; // pixels per radian, and the centre
let width = 1;
let height = 1;
let dpr = 1;
let land = null;
let airports = new Map();
let flights = [];
let bounds = null;
let touched = false; // the visitor has moved the map
let hovered = null;
let pinned = null;
let pointer = null;
let revealStart = null;
let activeSince = 0;
let move = null;
let frame = 0;

const active = () => hovered ?? pinned;

/* ---------- Geometry ---------- */

// Points along the great circle, with longitudes that never jump by 360°.
function greatCircle(a, b) {
  const vector = ({ lat, lon }) => [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD)
  ];
  const u = vector(a);
  const v = vector(b);
  const angle = Math.acos(clamp(u[0] * v[0] + u[1] * v[1] + u[2] * v[2], -1, 1));
  const steps = Math.max(32, Math.ceil(angle / RAD));
  const points = [];
  let previous = a.lon * RAD;

  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const p = angle ? Math.sin((1 - t) * angle) / Math.sin(angle) : 1 - t;
    const q = angle ? Math.sin(t * angle) / Math.sin(angle) : t;
    const [x, y, z] = u.map((value, axis) => value * p + v[axis] * q);
    let lon = Math.atan2(y, x);
    lon += Math.round((previous - lon) / TAU) * TAU;
    previous = lon;
    points.push({ x: lon, y: projectY(Math.atan2(z, Math.hypot(x, y)) / RAD) });
  }
  return points;
}

// Choose where the world is cut so that as few routes as possible cross the
// cut and the rest sit close together (across the Pacific, if that is it).
function arrangeRoutes() {
  let best = null;
  for (let degrees = -180; degrees < 180; degrees += 5) {
    const cut = degrees * RAD;
    const shift = (x) => -Math.floor((x - cut) / TAU) * TAU;
    let crossings = 0;
    let low = Infinity;
    let high = -Infinity;
    for (const { path } of flights) {
      const offset = shift(path[0].x);
      let from = Infinity;
      let to = -Infinity;
      for (const point of path) {
        from = Math.min(from, point.x + offset);
        to = Math.max(to, point.x + offset);
      }
      if (from < cut || to > cut + TAU) crossings += 1;
      low = Math.min(low, from);
      high = Math.max(high, to);
    }
    const score = crossings * 100 + high - low;
    if (!best || score < best.score - 1e-9) best = { score, shift };
  }

  bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  for (const flight of flights) {
    const offset = best.shift(flight.path[0].x);
    flight.path = flight.path.map(({ x, y }) => ({ x: x + offset, y }));
    for (const { x, y } of flight.path) {
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.top = Math.min(bounds.top, y);
      bounds.bottom = Math.max(bounds.bottom, y);
    }
  }
  for (const airport of airports.values()) airport.x += best.shift(airport.x);
}

function prepare(data) {
  airports = new Map(
    Object.entries(data.airports).map(([code, airport]) => [
      code,
      { ...airport, code, x: airport.lon * RAD, y: projectY(airport.lat), flights: 0 }
    ])
  );

  const routes = new Map();
  flights = data.flights.map((flight, index) => {
    const from = airports.get(flight.from);
    const to = airports.get(flight.to);
    if (!from || !to) throw new Error(`Unknown airport in flight ${index + 1}`);
    from.flights += 1;
    to.flights += 1;

    // Both directions share one line shape, so that they can be fanned out.
    const [a, b] = flight.from < flight.to ? [from, to] : [to, from];
    const key = `${a.code}-${b.code}`;
    const item = { ...flight, index, origin: from, target: to, reversed: a !== from };
    item.path = greatCircle(a, b);
    if (!routes.has(key)) routes.set(key, []);
    item.lane = routes.get(key).push(item) - 1;
    item.route = routes.get(key);
    return item;
  });

  if (flights.length) arrangeRoutes();
}

// The line of a flight on screen, always from its origin to its destination.
function screenPath(flight) {
  const { path, lane, route, reversed } = flight;
  const points = path.map((point) => ({
    x: (point.x - view.x) * view.k + width / 2,
    y: (point.y - view.y) * view.k + height / 2
  }));
  const last = points.length - 1;
  const chord = Math.hypot(points[last].x - points[0].x, points[last].y - points[0].y);
  const gap = Math.min(FAN_GAP, (chord * 0.4) / route.length);
  const offset = (lane - (route.length - 1) / 2) * gap;

  const fanned = offset
    ? points.map((point, i) => {
        const before = points[Math.max(0, i - 1)];
        const after = points[Math.min(last, i + 1)];
        const length = Math.hypot(after.x - before.x, after.y - before.y) || 1;
        // Lanes run side by side and only join up near the airports.
        const rise = Math.sin((Math.PI * i) / last);
        const spread = offset * rise * (2 - rise);
        return {
          x: point.x - ((after.y - before.y) / length) * spread,
          y: point.y + ((after.x - before.x) / length) * spread
        };
      })
    : points;
  return reversed ? fanned.reverse() : fanned;
}

function decodeLand(topology) {
  const { scale, translate } = topology.transform;
  const arcs = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });

  const path = new Path2D();
  const addRing = (ring) => {
    const points = ring.flatMap((index, position) => {
      const arc = index < 0 ? [...arcs[~index]].reverse() : arcs[index];
      return position ? arc.slice(1) : arc;
    });
    // Antarctica would only be a wide bar along the lower edge.
    if (points.every(([, lat]) => lat < -60)) return;
    let previous = points[0][0];
    const unrolled = points.map(([lon, lat]) => {
      previous = lon + Math.round((previous - lon) / 360) * 360;
      return [previous, lat];
    });
    // Asia reaches over the date line: keep every piece centred on one world.
    const lons = unrolled.map(([lon]) => lon);
    const centre = (lons.reduce((a, b) => Math.min(a, b)) + lons.reduce((a, b) => Math.max(a, b))) / 2;
    const turn = Math.round(centre / 360) * 360;
    unrolled.forEach(([lon, lat], i) => {
      path[i ? "lineTo" : "moveTo"]((lon - turn) * RAD, projectY(lat));
    });
    path.closePath();
  };

  const visit = (geometry) => {
    if (geometry.type === "GeometryCollection") geometry.geometries.forEach(visit);
    else if (geometry.type === "Polygon") geometry.arcs.forEach(addRing);
    else if (geometry.type === "MultiPolygon") geometry.arcs.flat().forEach(addRing);
  };
  visit(topology.objects.land);
  return path;
}

/* ---------- View ---------- */

const limits = () => {
  const low = Math.max(width, 320) / TAU; // never more than one whole world
  return { low, high: low * 60 };
};

function settle() {
  const { low, high } = limits();
  view.k = clamp(view.k, low, high);
  const top = projectY(88) - 140 / view.k; // keeps polar routes off the title
  const bottom = projectY(-58);
  const half = height / 2 / view.k;
  view.y = bottom - top < half * 2
    ? (top + bottom) / 2
    : clamp(view.y, top + half, bottom - half);
}

// "room" is extra space to keep free at the bottom, for the docked card.
function viewFor(box, room = 0) {
  const small = stacked.matches;
  const pad = small
    ? { left: 30, right: 30, top: 112, bottom: 70 }
    : { left: 64, right: 64, top: clamp(height * 0.16, 70, 150), bottom: 84 };
  if (room) {
    pad.bottom = room;
    if (!small) pad.top = 190; // below the title
  }
  const { low, high } = limits();
  const k = clamp(
    Math.min(
      (width - pad.left - pad.right) / Math.max(box.right - box.left, 0.4),
      (height - pad.top - pad.bottom) / Math.max(box.bottom - box.top, 0.2)
    ),
    low,
    high
  );
  return {
    k,
    x: (box.left + box.right) / 2 + (pad.right - pad.left) / 2 / k,
    y: (box.top + box.bottom) / 2 + (pad.bottom - pad.top) / 2 / k
  };
}

const overview = () =>
  viewFor(
    bounds ?? { left: -Math.PI, right: Math.PI, top: projectY(80), bottom: projectY(-56) }
  );

function moveTo(target) {
  if (reducedMotion.matches) {
    Object.assign(view, target);
    settle();
  } else {
    // Take the short way round the world.
    const x = target.x + Math.round((view.x - target.x) / TAU) * TAU;
    move = { start: performance.now(), from: { ...view }, to: { ...target, x } };
  }
  requestRender();
}

function zoomAt(factor, x, y) {
  const { low, high } = limits();
  const k = clamp(view.k * factor, low, high);
  view.x += (x - width / 2) * (1 / view.k - 1 / k);
  view.y += (y - height / 2) * (1 / view.k - 1 / k);
  view.k = k;
  touched = true;
  move = null;
  settle();
  requestRender();
}

function resize() {
  const box = map.getBoundingClientRect();
  if (!box.width || !box.height) return;
  width = box.width;
  height = box.height;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  if (!touched) Object.assign(view, overview());
  settle();
  render(performance.now());
}

/* ---------- Drawing ---------- */

// Offsets, in pixels, at which the world is visible.
function copies() {
  const world = TAU * view.k;
  return [-2, -1, 0, 1, 2].map((turn) => turn * world);
}

function drawWorld() {
  const centre = width / 2 - view.x * view.k;
  const middle = height / 2 - view.y * view.k;
  for (const offset of copies()) {
    const reach = 1.6 * Math.PI * view.k; // continents reach past half a turn
    if (centre + offset - reach > width || centre + offset + reach < 0) continue;
    context.save();
    context.translate(centre + offset, middle);
    context.scale(view.k, view.k);
    context.lineWidth = 1 / view.k;

    context.strokeStyle = COLORS.grid;
    context.beginPath();
    for (let lon = -180; lon < 180; lon += 30) {
      context.moveTo(lon * RAD, projectY(90));
      context.lineTo(lon * RAD, projectY(-90));
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      context.moveTo(-Math.PI, projectY(lat));
      context.lineTo(Math.PI, projectY(lat));
    }
    context.stroke();

    if (land) {
      context.fillStyle = COLORS.land;
      context.fill(land, "evenodd");
      context.strokeStyle = COLORS.coast;
      context.lineWidth = 0.7 / view.k;
      context.stroke(land);
    }
    context.restore();
  }
}

function trace(points, share) {
  const end = (points.length - 1) * share;
  const whole = Math.floor(end);
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (let i = 1; i <= whole; i += 1) context.lineTo(points[i].x, points[i].y);
  if (whole < points.length - 1) {
    const tip = along(points, share);
    context.lineTo(tip.x, tip.y);
  }
  context.stroke();
}

function along(points, share) {
  const position = clamp(share, 0, 1) * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(position));
  const a = points[i];
  const b = points[i + 1];
  const t = position - i;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    angle: Math.atan2(b.y - a.y, b.x - a.x)
  };
}

function drawPlane({ x, y, angle }, size, color) {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.scale(size, size);
  context.beginPath();
  context.moveTo(1, 0);
  context.quadraticCurveTo(0.86, -0.13, 0.56, -0.13);
  context.lineTo(0.28, -0.13);
  context.lineTo(-0.16, -0.9);
  context.lineTo(-0.36, -0.9);
  context.lineTo(-0.12, -0.13);
  context.lineTo(-0.58, -0.11);
  context.lineTo(-0.8, -0.38);
  context.lineTo(-0.96, -0.38);
  context.lineTo(-0.84, 0);
  context.lineTo(-0.96, 0.38);
  context.lineTo(-0.8, 0.38);
  context.lineTo(-0.58, 0.11);
  context.lineTo(-0.12, 0.13);
  context.lineTo(-0.36, 0.9);
  context.lineTo(-0.16, 0.9);
  context.lineTo(0.28, 0.13);
  context.lineTo(0.56, 0.13);
  context.quadraticCurveTo(0.86, 0.13, 1, 0);
  context.closePath();
  context.lineWidth = 5 / size;
  context.lineJoin = "round";
  context.strokeStyle = COLORS.paper;
  context.stroke();
  context.fillStyle = color;
  context.fill();
  context.restore();
}

function drawFlights(now) {
  const current = active();
  const elapsed = revealStart === null ? Infinity : now - revealStart;
  const stagger = flights.length > 1 ? (REVEAL_MS * 0.6) / (flights.length - 1) : 0;
  const offsets = copies();
  context.lineCap = "round";
  context.lineJoin = "round";

  for (const flight of flights) {
    flight.points = screenPath(flight);
    if (flight === current) continue;
    const share = ease(clamp((elapsed - flight.index * stagger) / (REVEAL_MS * 0.4), 0, 1));
    if (!share) continue;
    context.strokeStyle = `rgba(${COLORS.route}, ${current ? 0.28 : 0.82})`;
    context.lineWidth = 1.25;
    for (const offset of offsets) {
      context.save();
      context.translate(offset, 0);
      trace(flight.points, share);
      context.restore();
    }
  }

  if (current) {
    const lap = reducedMotion.matches ? 0.5 : ((now - activeSince) % LAP_MS) / LAP_MS;
    const plane = along(current.points, ease(lap));
    for (const offset of offsets) {
      context.save();
      context.translate(offset, 0);
      context.strokeStyle = COLORS.paper;
      context.lineWidth = 5;
      trace(current.points, 1);
      context.strokeStyle = COLORS.ink;
      context.lineWidth = 1.8;
      trace(current.points, 1);
      drawPlane(plane, 11, COLORS.ink);
      context.restore();
    }
  }
}

function drawAirports() {
  const current = active();
  const chosen = current ? [current.origin, current.target] : [];
  const order = [...airports.values()]
    .filter((airport) => airport.flights)
    .sort((a, b) => chosen.includes(b) - chosen.includes(a) || b.flights - a.flights);
  const spots = [];

  for (const airport of order) {
    for (const offset of copies()) {
      const x = (airport.x - view.x) * view.k + width / 2 + offset;
      const y = (airport.y - view.y) * view.k + height / 2;
      if (x < -40 || x > width + 40 || y < -20 || y > height + 20) continue;
      spots.push({ airport, x, y, chosen: chosen.includes(airport) });
    }
  }

  for (const { x, y, chosen: strong } of [...spots].reverse()) {
    context.beginPath();
    context.arc(x, y, strong ? 4.2 : 3, 0, TAU);
    context.fillStyle = strong ? COLORS.ink : "#725d2f";
    context.fill();
    context.lineWidth = 1.5;
    context.strokeStyle = COLORS.paper;
    context.stroke();
  }

  // Codes are placed by importance; those without room appear on zooming in.
  const taken = spots.map(({ x, y }) => [x - 4, y - 4, x + 4, y + 4]);
  const own = spots.length;
  context.font = '600 11px "Helvetica Neue", Helvetica, Arial, sans-serif';
  context.textBaseline = "middle";
  context.lineJoin = "round";
  spots.forEach(({ airport, x, y, chosen: strong }, index) => {
    const w = context.measureText(airport.code).width;
    const places = [
      [x + 8, y],
      [x - 8 - w, y],
      [x - w / 2, y - 13],
      [x - w / 2, y + 13],
      [x + 6, y - 11],
      [x + 6, y + 11],
      [x - 6 - w, y - 11],
      [x - 6 - w, y + 11]
    ];
    const free = (dotsToo) =>
      places.find(([left, top]) =>
        taken.every(
          ([l, t, r, b], i) =>
            (i < own && (!dotsToo || i === index)) ||
            left + w + 2 < l || left - 2 > r || top + 7 < t || top - 7 > b
        ) && (x < 0 || x > width || (left > 4 && left + w < width - 4))
      );
    // The busiest airports may cover a dot, but never another code.
    const place = free(true) ?? (strong || index < 6 ? free(false) : null) ?? (strong ? places[0] : null);
    if (!place) return;
    const [left, top] = place;
    taken.push([left, top - 6, left + w, top + 6]);
    context.globalAlpha = current && !strong ? 0.45 : 1;
    context.lineWidth = 3.5;
    context.strokeStyle = COLORS.paper;
    context.strokeText(airport.code, left, top);
    context.fillStyle = COLORS.ink;
    context.fillText(airport.code, left, top);
    context.globalAlpha = 1;
  });
}

function placeCard() {
  const flight = active();
  card.hidden = !flight;
  if (!flight) return;

  // Next to the mouse; for a chosen flight, docked in the lower right corner.
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  let x = width - w - (stacked.matches ? 12 : 24);
  let y = height - h - (stacked.matches ? 12 : 24);
  if (hovered && pointer) {
    x = pointer.x + 20 + w > width - 12 ? pointer.x - 20 - w : pointer.x + 20;
    y = pointer.y + 20 + h > height - 12 ? pointer.y - 20 - h : pointer.y + 20;
  }
  card.style.transform = `translate(${Math.round(clamp(x, 12, Math.max(12, width - w - 12)))}px, ${Math.round(clamp(y, 12, Math.max(12, height - h - 12)))}px)`;
}

function render(now) {
  if (move) {
    const t = ease(clamp((now - move.start) / 900, 0, 1));
    view.k = move.from.k * (move.to.k / move.from.k) ** t;
    view.x = move.from.x + (move.to.x - move.from.x) * t;
    view.y = move.from.y + (move.to.y - move.from.y) * t;
    if (t === 1) move = null;
    settle();
  }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  drawWorld();
  drawFlights(now);
  drawAirports();
  placeCard();
  if (revealStart !== null && now - revealStart > REVEAL_MS) revealStart = null;
}

function requestRender() {
  if (frame) return;
  frame = requestAnimationFrame((now) => {
    frame = 0;
    render(now);
    const moving = move || revealStart !== null || (active() && !reducedMotion.matches);
    if (moving) requestRender();
  });
}

/* ---------- Choosing a flight ---------- */

function flightAt(x, y, reach) {
  const world = TAU * view.k;
  let best = null;
  let distance = reach;
  for (const flight of flights) {
    const points = flight.points;
    if (!points) continue;
    for (const offset of [-world, 0, world]) {
      for (let i = 1; i < points.length; i += 1) {
        const ax = points[i - 1].x + offset;
        const ay = points[i - 1].y;
        const dx = points[i].x + offset - ax;
        const dy = points[i].y - ay;
        const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
        if (d < distance) {
          distance = d;
          best = flight;
        }
      }
    }
  }
  return best;
}

let shown = null;

function refresh() {
  const flight = active();
  if (flight !== shown) {
    shown?.button.classList.remove("is-active");
    shown = flight;
    activeSince = performance.now();
    if (flight) {
      flight.button.classList.add("is-active");
      const fill = (name, text) => {
        card.querySelector(`[data-card-${name}]`).textContent = text;
      };
      fill("from", flight.from);
      fill("to", flight.to);
      fill("airports", `${flight.origin.name}\n${flight.target.name}`);
      fill("year", flight.year);
      fill("flight", flight.flight);
      fill("aircraft", flight.aircraft);
    }
  }
  for (const item of flights) {
    item.button.setAttribute("aria-pressed", String(item === pinned));
  }
  requestRender();
}

function pin(flight, fromList) {
  pinned = flight;
  if (flight && fromList) {
    const xs = flight.path.map((point) => point.x);
    const ys = flight.path.map((point) => point.y);
    touched = true;
    moveTo(
      viewFor({
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys)
      }, 224)
    );
    if (stacked.matches) {
      window.scrollTo({ top: 0, behavior: reducedMotion.matches ? "auto" : "smooth" });
    }
  } else if (fromList) {
    // Choosing the same flight again brings back the whole map.
    moveTo(overview());
    touched = false;
  } else if (flight && !stacked.matches) {
    flight.button.scrollIntoView({
      block: "center",
      behavior: reducedMotion.matches ? "auto" : "smooth"
    });
  }
  refresh();
}

function buildLog() {
  if (!flights.length) {
    const note = document.createElement("p");
    note.className = "log__note";
    note.textContent = "Flights will be added soon.";
    log.append(note);
    return;
  }

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const years = [...new Set(flights.map((flight) => flight.year))].sort((a, b) => b - a);
  for (const year of years) {
    const list = element("ol");
    for (const flight of flights.filter((item) => item.year === year).reverse()) {
      const button = element("button", "flight");
      button.type = "button";
      const route = element("span", "flight__route");
      route.append(flight.from, element("i", "", "→"), flight.to);
      button.append(
        route,
        element("span", "flight__details", `${flight.flight} · ${flight.aircraft}`)
      );
      button.addEventListener("click", () => {
        hovered = null;
        pin(pinned === flight ? null : flight, true);
      });
      flight.button = button;
      const item = element("li");
      item.append(button);
      list.append(item);
    }
    const group = element("section");
    group.append(element("h2", "", year), list);
    log.append(group);
  }
}

/* ---------- Input ---------- */

function bindInput() {
  const held = new Map();
  let travelled = 0;
  const position = (event) => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    if (!held.size) travelled = 0;
    held.set(event.pointerId, position(event));
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    const now = position(event);
    const before = held.get(event.pointerId);

    if (!before) {
      if (event.pointerType === "touch") return;
      pointer = now;
      hovered = flightAt(now.x, now.y, 9);
      canvas.classList.toggle("is-over-flight", Boolean(hovered));
      refresh();
      return;
    }

    const other = [...held].find(([id]) => id !== event.pointerId)?.[1];
    held.set(event.pointerId, now);
    travelled += Math.hypot(now.x - before.x, now.y - before.y);
    if (travelled < 5) return;

    hovered = null;
    canvas.classList.add("is-dragging");
    const share = other ? 0.5 : 1;
    view.x -= ((now.x - before.x) * share) / view.k;
    view.y -= ((now.y - before.y) * share) / view.k;
    touched = true;
    move = null;
    settle();
    if (other) {
      const spread = (point) => Math.hypot(point.x - other.x, point.y - other.y) || 1;
      zoomAt(spread(now) / spread(before), (now.x + other.x) / 2, (now.y + other.y) / 2);
    }
    refresh();
  });

  const release = (event) => {
    const last = held.get(event.pointerId);
    if (!last) return;
    held.delete(event.pointerId);
    canvas.classList.remove("is-dragging");
    if (event.type === "pointerup" && travelled < 5 && !held.size) {
      const touch = event.pointerType === "touch";
      const flight = flightAt(last.x, last.y, touch ? 18 : 9);
      pin(flight === pinned ? null : flight, false);
    }
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("pointerleave", () => {
    if (held.size) return;
    pointer = null;
    hovered = null;
    canvas.classList.remove("is-over-flight");
    refresh();
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      // On narrow screens the page itself scrolls; pinching still zooms.
      if (stacked.matches && !event.ctrlKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 18 : 1;
      const speed = event.ctrlKey ? 0.01 : 0.0016;
      const { x, y } = position(event);
      zoomAt(Math.exp(-clamp(event.deltaY * unit, -240, 240) * speed), x, y);
    },
    { passive: false }
  );

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    hovered = null;
    pin(null, false);
  });
}

/* ---------- Start ---------- */

async function loadLand() {
  for (const url of LAND_URLS) {
    try {
      const response = await fetch(url);
      if (!response.ok) continue;
      land = decodeLand(await response.json());
      requestRender();
      return;
    } catch {
      // Try the next address. Without coastlines the routes still show.
    }
  }
}

async function start() {
  const landReady = loadLand();
  try {
    const response = await fetch(DATA_URL);
    if (!response.ok) throw new Error(`flights.json: ${response.status}`);
    prepare(await response.json());
    buildLog();
  } catch (error) {
    console.error(error);
    flights = [];
    airports = new Map();
    const note = document.createElement("p");
    note.className = "log__note";
    note.textContent = "The flights could not be loaded. Please reload the page.";
    log.replaceChildren(note);
  }
  bindInput();
  new ResizeObserver(resize).observe(map);
  resize();

  // Draw the routes once the coastlines are there, but do not wait for long.
  if (flights.length && !reducedMotion.matches) {
    revealStart = Infinity;
    render(performance.now());
    await Promise.race([landReady, new Promise((resolve) => setTimeout(resolve, 2500))]);
    revealStart = performance.now();
    requestRender();
  }
}

start();
