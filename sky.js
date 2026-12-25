import { tintBuildings } from './buildings.js?v=19';
// Real sun position, live Turku weather, and rain/snow falling over the 3D map.
const rad = d => d * Math.PI / 180, deg = r => r * 180 / Math.PI;

/** Sun azimuth (degrees clockwise from north) and altitude (degrees) for a time and place. */
export function sunPosition(date, lat, lon) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0;        // days since J2000
  const M = rad((357.5291 + 0.98560028 * d) % 360);                    // mean anomaly
  const C = rad(1.9148) * Math.sin(M) + rad(0.02) * Math.sin(2 * M) + rad(0.0003) * Math.sin(3 * M);
  const L = M + C + rad(102.9372) + Math.PI;                           // ecliptic longitude
  const e = rad(23.4397);
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ra = Math.atan2(Math.sin(L) * Math.cos(e), Math.cos(L));
  const lw = rad(-lon), phi = rad(lat);
  const H = rad(280.16 + 360.9856235 * d) - lw - ra;                   // hour angle
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  return { azimuth: (deg(az) + 180 + 360) % 360, altitude: deg(alt) };
}

const mix = (a, b, t) => {
  const pa = a.match(/\w\w/g).map(h => parseInt(h, 16)), pb = b.match(/\w\w/g).map(h => parseInt(h, 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 0 at night … 1 by day, from the real sun over Turku. */
export function sunDay() { return smooth(-6, 12, sunPosition(new Date(), 60.4518, 22.2666).altitude); }

/** Light, sky and building colours that follow the real sun, still in a dark theme. */
export function applySun(map, weather) {
  const sun = sunPosition(new Date(), 60.4518, 22.2666);
  const day = smooth(-6, 12, sun.altitude);          // 0 night … 1 day
  const golden = Math.max(0, 1 - Math.abs(sun.altitude - 2) / 8) * (sun.altitude > -6 ? 1 : 0);
  const cloudy = weather ? Math.min(1, (weather.cloud || 0) / 100) * .6 : 0;
  try {
    map.setLight({
      anchor: 'map',
      position: [1.4, sun.altitude > -4 ? sun.azimuth : 200, Math.min(48, Math.max(20, 90 - Math.max(sun.altitude, 8)))],
      color: golden > .3 ? mix('fff2dc', 'ffa065', golden * .5) : day > .5 ? '#fff4e2' : '#8da2ff',
      intensity: .18 + day * (.42 - cloudy * .2)
    });
  } catch {}
  tintBuildings(map, day, mix);
  try {
    const horizon = golden > .2 ? mix('173352', 'c2603a', golden * .8) : mix('10233d', '35608f', day);
    map.setSky({
      'sky-color': mix('050912', '1d3f6e', day * (1 - cloudy)), 'horizon-color': horizon,
      'fog-color': mix('05070d', '1a2232', day), 'sky-horizon-blend': .7, 'horizon-fog-blend': .85,
      'fog-ground-blend': weather?.kind === 'fog' ? .1 : .35, 'atmosphere-blend': 0
    });
  } catch {}
  return { sun, day };
}

// ---------- weather (Open-Meteo, free, no key) ----------
export async function fetchWeather() {
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=60.4518&longitude=22.2666'
    + '&current=temperature_2m,precipitation,rain,showers,snowfall,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover,is_day'
    + '&hourly=temperature_2m&past_hours=6&forecast_hours=1&timezone=Europe%2FHelsinki&wind_speed_unit=ms';
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status);
  const d = await r.json(), c = d.current;
  const code = c.weather_code;
  let kind = 'clear';
  if (c.snowfall > 0 || [71, 73, 75, 77, 85, 86].includes(code)) kind = 'snow';
  else if (c.rain > 0 || c.showers > 0 || (code >= 51 && code <= 67) || (code >= 80 && code <= 82)) kind = 'rain';
  else if (code >= 95) kind = 'storm';
  else if (code === 45 || code === 48) kind = 'fog';
  else if (c.cloud_cover > 70) kind = 'cloudy';
  const temps = d.hourly?.temperature_2m || [];
  const crossedZero = temps.some(t => t > 0) && temps.some(t => t <= 0);
  const icy = c.temperature_2m <= 1.5 && c.temperature_2m >= -4 && (crossedZero || kind === 'rain' || kind === 'snow');
  const intensity = Math.min(1, (c.precipitation || 0) / 2.5 + (kind === 'snow' ? .25 : kind === 'rain' ? .15 : 0));
  // How much slower you walk.
  let walkFactor = 1, note = '';
  if (kind === 'snow') { walkFactor = 1.15 + intensity * .1; note = 'Lunta'; }
  else if (kind === 'rain' || kind === 'storm') { walkFactor = 1.04; note = kind === 'storm' ? 'Ukkosta' : 'Sadetta'; }
  if (icy) { walkFactor = Math.max(walkFactor, 1.2); note = note ? note + ', liukasta' : 'Liukasta'; }
  return {
    temp: c.temperature_2m, kind, code, wind: c.wind_speed_10m, windDir: c.wind_direction_10m,
    cloud: c.cloud_cover, isDay: !!c.is_day, intensity, icy, walkFactor, note
  };
}

export function weatherLabel(w) {
  if (!w) return '';
  const names = { clear: 'Selkeää', cloudy: 'Pilvistä', rain: 'Sadetta', snow: 'Lumisadetta', fog: 'Sumua', storm: 'Ukkosta' };
  const t = `${w.temp > 0 ? '+' : ''}${Math.round(w.temp)}°`;
  const extra = w.walkFactor > 1.01 ? ` · kävely +${Math.round((w.walkFactor - 1) * 100)} %` : '';
  return `${t} ${w.icy && w.kind !== 'snow' ? 'Liukasta' : names[w.kind]}${extra}`;
}

// ---------- particles ----------
export function startPrecipitation(canvas, getWeather, getBearing) {
  const g = canvas.getContext('2d');
  let parts = [], W = 0, H = 0, last = 0, kind = '';
  const resize = () => {
    const dpr = Math.min(devicePixelRatio, 2);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  addEventListener('resize', resize); resize();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const spawn = (w, top) => ({
    x: Math.random() * (W + 200) - 100, y: top ? -10 - Math.random() * 40 : Math.random() * H,
    z: .4 + Math.random() * .8, s: w.kind === 'snow' ? 1 + Math.random() * 2.4 : 1, ph: Math.random() * 6.28
  });
  let idle = false;
  function frame(t) {
    const w = getWeather();
    const want = !w || reduce ? 0 : w.kind === 'snow' ? Math.round(70 + w.intensity * 220) : (w.kind === 'rain' || w.kind === 'storm') ? Math.round(80 + w.intensity * 260) : 0;
    // No rain or snow, or app in background: stop animating and check again in a few seconds (saves battery).
    if (!want || document.hidden) {
      if (!idle) { g.clearRect(0, 0, W, H); parts = []; kind = ''; idle = true; }
      setTimeout(() => requestAnimationFrame(frame), 3000);
      return;
    }
    idle = false;
    requestAnimationFrame(frame);
    if (w?.kind !== kind) { parts = []; kind = w?.kind; }
    while (parts.length < want) parts.push(spawn(w, false));
    if (parts.length > want) parts.length = want;
    const dt = Math.min(.05, (t - last) / 1000 || .016); last = t;
    g.clearRect(0, 0, W, H);
    if (!want) return;
    // Wind blows relative to how the map is rotated.
    const windAng = rad((w.windDir + 180) - getBearing());
    const wx = Math.sin(windAng) * Math.min(w.wind, 14) * 6;
    if (kind === 'snow') {
      g.fillStyle = 'rgba(235,245,255,.85)';
      for (const p of parts) {
        p.ph += dt * 1.5;
        p.y += (28 + 30 * p.z) * dt; p.x += (wx * .6 + Math.sin(p.ph) * 12) * dt * p.z;
        if (p.y > H + 10 || p.x < -120 || p.x > W + 120) Object.assign(p, spawn(w, true));
        g.globalAlpha = .35 + .5 * p.z;
        g.beginPath(); g.arc(p.x, p.y, p.s * p.z, 0, 6.283); g.fill();
      }
    } else {
      g.strokeStyle = 'rgba(170,205,255,.55)'; g.lineWidth = 1;
      g.beginPath();
      for (const p of parts) {
        const vy = 650 + 450 * p.z, vx = wx * 2;
        p.y += vy * dt; p.x += vx * dt;
        if (p.y > H + 20) Object.assign(p, spawn(w, true));
        const len = 10 + 14 * p.z;
        g.moveTo(p.x, p.y); g.lineTo(p.x - vx / vy * len, p.y - len);
      }
      g.globalAlpha = .9; g.stroke();
    }
    g.globalAlpha = 1;
  }
  requestAnimationFrame(frame);
}
