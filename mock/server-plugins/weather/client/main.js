// Météo — partie client (Angular et natif : composants déclaratifs uniquement, view.show).
// Les données viennent du plugin serveur du même nom (thermobox.api).

const one = (v) => (v == null ? null : Math.round(v * 10) / 10);
// HH:MM à la main : QuickJS (client natif) n'a pas Intl
const time = (iso) => { const d = new Date(iso); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

function nowCard(w, extra) {
  if (!w) return { type: 'notice', tone: 'info', text: "Pas encore de relevé : le serveur interroge Open-Meteo toutes les quelques minutes." };
  return {
    type: 'column', gap: 'small', children: [
      { type: 'row', gap: 'medium', wrap: true, align: 'stretch', children: [
        { type: 'stat', label: w.place ? 'Dehors · ' + w.place : 'Dehors', value: one(w.temperature), temperature: true, icon: w.icon, hint: w.sky },
        { type: 'stat', label: 'Humidité', value: w.humidity == null ? null : Math.round(w.humidity), unit: '%', icon: 'drop' },
        { type: 'stat', label: 'Vent', value: w.wind == null ? null : Math.round(w.wind), unit: 'km/h', icon: 'wind' },
      ].concat(extra || []) },
      { type: 'text', style: 'caption', text: 'Relevé de ' + time(w.at) + ' · Open-Meteo' },
    ],
  };
}

async function showNow(view) {
  try {
    const w = await thermobox.api.get('/now').catch(() => null);
    await view.show([nowCard(w), { type: 'link', label: 'Courbes de la météo', to: '/app/plugin/ax.ibr.weather/meteo', icon: 'chart' }]);
  } catch (e) {
    await view.show({ type: 'notice', tone: 'bad', text: String(e.message || e) });
  }
}

async function showRoom(view) {
  const room = view.context;
  if (!room || room.id == null) return view.show({ type: 'text', style: 'muted', text: 'Aucune salle.' });
  try {
    const r = await thermobox.api.get('/room/' + room.id);
    const d = r.difference;
    const diff = d == null ? [] : [{ type: 'stat', label: 'Écart dedans / dehors', value: (d > 0 ? '+' : '') + d.toLocaleString(), unit: '°C', icon: 'thermometer', tone: Math.abs(d) > 15 ? 'warn' : 'neutral' }];
    await view.show(nowCard(r.outside, diff));
  } catch (e) {
    await view.show({ type: 'notice', tone: 'warn', text: String(e.message || e) });
  }
}

const PERIODS = [
  { value: '24', label: '24 heures' },
  { value: '168', label: '7 jours' },
  { value: '720', label: '30 jours' },
  { value: '8760', label: '1 an' },
];

async function showPage(view, hours) {
  const h = String(hours || (await thermobox.storage.get('hours')) || '168');
  try {
    const [w, hist] = await Promise.all([thermobox.api.get('/now').catch(() => null), thermobox.api.get('/history', { hours: h })]);
    const pts = (k) => hist.hours.map((x) => ({ x: x.at, y: x[k] }));
    const temps = hist.hours.map((x) => x.temperature).filter((v) => v != null);
    const avg = temps.length ? one(temps.reduce((a, b) => a + b, 0) / temps.length) : null;
    await view.show([
      { type: 'card', title: 'Maintenant', icon: w ? w.icon : 'cloud', children: [nowCard(w)] },
      { type: 'card', title: 'Température dehors', icon: 'chart', children: [
        { type: 'field', name: 'hours', label: 'Période', kind: 'select', value: h, options: PERIODS, change: 'period' },
        { type: 'chart', kind: 'line', temperature: true, height: 220, series: [{ name: 'Dehors', points: pts('temperature') }] },
        { type: 'row', gap: 'medium', wrap: true, children: [
          { type: 'stat', label: 'Minimum', value: temps.length ? Math.min(...temps) : null, temperature: true, icon: 'arrow-down' },
          { type: 'stat', label: 'Moyenne', value: avg, temperature: true, icon: 'thermometer' },
          { type: 'stat', label: 'Maximum', value: temps.length ? Math.max(...temps) : null, temperature: true, icon: 'arrow-up' },
        ] },
      ] },
      { type: 'card', title: 'Vent et humidité', icon: 'wind', children: [
        { type: 'chart', kind: 'line', height: 160, unit: 'km/h', series: [{ name: 'Vent', points: pts('wind'), tone: 'info' }] },
        { type: 'chart', kind: 'bar', height: 120, unit: '%', series: [{ name: 'Humidité', points: pts('humidity'), tone: 'good' }] },
      ] },
      { type: 'text', style: 'caption', text: hist.hours.length + ' heure(s) relevée(s) par le serveur' + (hist.place ? ' pour ' + hist.place : '') + '. Données : Open-Meteo.' },
    ]);
  } catch (e) {
    await view.show({ type: 'notice', tone: 'bad', title: 'Météo indisponible', text: String(e.message || e) });
  }
}

thermobox.ui.panel({ id: 'meteo-apercu', title: 'Météo', slot: 'dashboard' }, { open: showNow });
thermobox.ui.panel({ id: 'meteo-salle', title: 'Météo dehors', slot: 'room' }, { open: showRoom });
thermobox.ui.page({ id: 'meteo', title: 'Météo', icon: 'cloud' }, {
  open: (view) => showPage(view),
  actions: {
    period: async (view, a) => {
      await thermobox.storage.set('hours', a.values.hours);
      await showPage(view, a.values.hours);
    },
  },
});
