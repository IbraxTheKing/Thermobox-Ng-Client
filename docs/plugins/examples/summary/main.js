// Résumé des salles — exemple de plugin ThermoBox (docs/plugins.md).
// Il tourne isolé, sans accès à Internet : tout passe par `thermobox`.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const deg = (v) => (v == null ? '—' : `${v.toFixed(1)} °C`);

/** Les salles, avec leur température et leur consigne (GET /hierarchy/tree). */
async function rooms() {
  const tree = await thermobox.server.get('/hierarchy/tree');
  return tree.nodes.filter((n) => n.kind === 'ROOM' && n.accessible);
}

async function margin() {
  return (await thermobox.storage.get('margin')) ?? 0.5;
}

// ---- Aperçu : les salles au-dessus de leur consigne
thermobox.ui.panel({ id: 'too-warm', slot: 'dashboard', title: 'Salles trop chaudes' }, {
  open: (view) => renderWarm(view),
  actions: { refresh: (view) => renderWarm(view) },
});

async function renderWarm(view) {
  const m = await margin();
  const warm = (await rooms())
    .filter((r) => r.temperature != null && r.setpoint?.value != null && r.temperature > r.setpoint.value + m)
    .sort((a, b) => b.temperature - b.setpoint.value - (a.temperature - a.setpoint.value));
  view.render(`
    ${warm.length
      ? `<table><thead><tr><th>Salle</th><th>Température</th><th>Consigne</th></tr></thead><tbody>
          ${warm.map((r) => `<tr><td><a href="#" data-route="/app/room/${r.id}">${esc(r.name)}</a></td><td>${deg(r.temperature)}</td><td>${deg(r.setpoint.value)}</td></tr>`).join('')}
        </tbody></table>`
      : `<p class="tb-muted"><i class="pi pi-check"></i> Aucune salle au-dessus de sa consigne (+${m} °C).</p>`}
    <div class="tb-actions"><button type="button" class="tb-btn tb-flat" data-action="refresh"><i class="pi pi-refresh"></i>Actualiser</button></div>`);
}

// ---- Une page : toutes les températures, filtrables
thermobox.ui.page({ id: 'temperatures', title: 'Températures', icon: 'pi-list' }, {
  open: (view) => renderList(view, ''),
  actions: { filter: (view, e) => renderList(view, e.values.q ?? '') },
});

async function renderList(view, q) {
  const list = (await rooms())
    .filter((r) => !q || (r.name ?? '').toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.temperature ?? -99) - (a.temperature ?? -99));
  view.render(`
    <form data-action="filter" class="tb-field">
      <input class="tb-input" name="q" placeholder="Filtrer par nom" value="${esc(q)}">
    </form>
    <table><thead><tr><th>Salle</th><th>Température</th><th>Consigne</th></tr></thead><tbody>
      ${list.map((r) => `<tr><td><a href="#" data-route="/app/room/${r.id}">${esc(r.name)}</a></td><td>${deg(r.temperature)}</td><td>${deg(r.setpoint?.value)}</td></tr>`).join('')}
    </tbody></table>`);
}

// ---- Une salle : une note gardée sur cet appareil
thermobox.ui.panel({ id: 'note', slot: 'room', title: 'Note' }, {
  open: (view) => renderNote(view),
  actions: {
    save: async (view, e) => {
      await thermobox.storage.set(`note:${view.context.id}`, e.values.note ?? '');
      thermobox.ui.toast('Note enregistrée');
      renderNote(view);
    },
  },
});

async function renderNote(view) {
  const note = (await thermobox.storage.get(`note:${view.context.id}`)) ?? '';
  view.render(`
    <form data-action="save" class="tb-field">
      <textarea class="tb-input" name="note" rows="3" placeholder="Une note sur ${esc(view.context.name)}">${esc(note)}</textarea>
      <div class="tb-actions"><button type="submit" class="tb-btn tb-tonal"><i class="pi pi-save"></i>Enregistrer</button></div>
    </form>`);
}

// ---- Ses réglages (page Plugins)
thermobox.ui.panel({ id: 'settings', slot: 'settings', title: 'Réglages' }, {
  open: async (view) => {
    view.render(`<label class="tb-label">Marge au-dessus de la consigne (°C)
      <input class="tb-input" type="number" name="margin" min="0" max="5" step="0.1" value="${await margin()}" data-change="margin"></label>`);
  },
  actions: { margin: (view, e) => thermobox.storage.set('margin', e.values.margin ?? 0.5) },
});
