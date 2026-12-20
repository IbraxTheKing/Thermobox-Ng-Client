// Météo — plugin serveur ThermoBox (AGPL-3.0).
// Toutes les N minutes : la météo du site chez Open-Meteo (sans clé), gardée heure par heure dans
// sa table « hourly ». Ses routes donnent la météo actuelle, l'historique, et la comparaison avec
// une salle à ceux qui la voient.

const hourly = thermobox.db.table('hourly');
const setting = (k) => thermobox.settings.get(k);

/** Les codes météo de l'OMS (WMO) en mots et en icône (celles des deux clients). */
function sky(code) {
  if (code == null) return { text: 'Inconnu', icon: 'cloud' };
  if (code === 0) return { text: 'Ciel dégagé', icon: 'sun' };
  if (code <= 2) return { text: 'Éclaircies', icon: 'sun' };
  if (code === 3) return { text: 'Couvert', icon: 'cloud' };
  if (code === 45 || code === 48) return { text: 'Brouillard', icon: 'cloud' };
  if (code >= 51 && code <= 57) return { text: 'Bruine', icon: 'drop' };
  if (code >= 61 && code <= 67) return { text: 'Pluie', icon: 'rain' };
  if (code >= 71 && code <= 77) return { text: 'Neige', icon: 'snow' };
  if (code >= 80 && code <= 82) return { text: 'Averses', icon: 'rain' };
  if (code === 85 || code === 86) return { text: 'Averses de neige', icon: 'snow' };
  if (code >= 95) return { text: 'Orage', icon: 'bolt' };
  return { text: 'Variable', icon: 'cloud' };
}

let current = null;

function fetchWeather() {
  const lat = Number(setting('latitude'));
  const lon = Number(setting('longitude'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    thermobox.log.warn('Latitude ou longitude invalide : réglez-les dans la fiche du plugin');
    return;
  }
  const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
    '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' +
    '&hourly=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&past_days=1&forecast_days=1&timezone=UTC';
  const r = thermobox.http.get(url);
  if (!r.ok) {
    thermobox.log.warn('Open-Meteo a répondu ' + r.status);
    return;
  }
  const d = r.json();
  const c = d.current || {};
  current = {
    at: c.time ? c.time + ':00Z' : new Date().toISOString(),
    temperature: c.temperature_2m ?? null,
    humidity: c.relative_humidity_2m ?? null,
    wind: c.wind_speed_10m ?? null,
    code: c.weather_code ?? null,
  };
  // Les heures passées : ajoutées ou corrigées (jamais celles à venir, des prévisions)
  const h = d.hourly || {};
  const now = Date.now();
  let added = 0;
  (h.time || []).forEach((t, i) => {
    const at = t + ':00Z';
    if (Date.parse(at) > now) return;
    const row = { at, temperature: h.temperature_2m[i], humidity: h.relative_humidity_2m[i], wind: h.wind_speed_10m[i], code: h.weather_code[i] };
    const known = hourly.findOne({ at });
    if (known) hourly.update({ id: known.id }, row);
    else (hourly.insert(row), added++);
  });
  const keep = Math.max(2, Number(setting('keepDays')) || 400);
  hourly.delete({ at: { lt: new Date(now - keep * 86400e3) } });
  thermobox.log.info('Relevé : ' + (current.temperature ?? '?') + ' °C, ' + sky(current.code).text + (added ? ', ' + added + ' heure(s) ajoutée(s)' : ''));
}

const interval = Math.min(1440, Math.max(10, Number(setting('interval')) || 30));
thermobox.tasks.every(interval, 'releve', fetchWeather);

function now() {
  const last = current || hourly.findOne({}, { orderBy: '-at' });
  if (!last) return null;
  const s = sky(last.code);
  return Object.assign({}, last, { sky: s.text, icon: s.icon, place: setting('place') || null });
}

// GET /api/v2/plugin-api/ax.ibr.weather/now
thermobox.routes.get('/now', () => now() || thermobox.reply(404, { error: 'Pas encore de relevé' }));

// GET …/history?hours=48 : les heures relevées (7 jours par défaut, 400 au plus)
thermobox.routes.get('/history', (req) => {
  const hours = Math.min(400 * 24, Math.max(1, Number(req.query.hours) || 168));
  const from = new Date(Date.now() - hours * 3600e3);
  const rows = hourly.find({ at: { gte: from } }, { orderBy: 'at', limit: 1000 });
  return { place: setting('place') || null, hours: rows.map((r) => ({ at: r.at, temperature: r.temperature, humidity: r.humidity, wind: r.wind, code: r.code })) };
});

// GET …/room/12 : dehors et dedans, pour une salle que l'utilisateur voit
thermobox.routes.get('/room/:id', (req) => {
  const room = thermobox.rooms.get(req.params.id);
  if (!room) return thermobox.reply(404, { error: 'Salle inconnue' });
  const inside = thermobox.climate.current(room.id);
  const out = now();
  return {
    room: { id: room.id, name: room.name, kind: room.kind },
    inside: inside ? inside.average : null,
    setpoint: inside ? inside.setpoint : null,
    outside: out,
    difference: inside && inside.average != null && out && out.temperature != null ? Math.round((inside.average - out.temperature) * 10) / 10 : null,
  };
});

thermobox.onStop(() => thermobox.log.info('Arrêté'));
