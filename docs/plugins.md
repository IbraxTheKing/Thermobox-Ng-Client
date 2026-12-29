# Plugins

The desktop apps (Windows, macOS, Linux: Tauri) take plugins: pages of their own in the
navigation, panels in the Overview and in the rooms, a look for the whole app, all through the
API of the client. The web client and the mobile apps have none.

They are off until the user turns them on (Préférences › Support des plugins, or the Plugins
page), on each device: off, nothing is read, started or asked to the server, and the navigation has
no Plugins entry. A device that already had plugins before this setting keeps them on.

The plugins of a **server** need its own package, PluginEngine, which an administrator installs or
removes from any client (Serveur › Plugins; features `plugin-engine` and `server-plugins`).

A plugin never reaches the network. Its code runs in a Web Worker started in a sandboxed iframe
(`sandbox="allow-scripts"`: an opaque origin, nothing of the app reachable) whose
Content-Security-Policy forbids every connection; the worker inherits it, and its first lines
take away `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, `Worker`… What
it shows is HTML it hands to the app, cleaned there (no script, no event attribute, no link out,
no image but its own); its CSS is cleaned too (no `url()` but its own images, no `@import`). It
has the `thermobox` object only, checked call by call against the permissions it declares and the
user accepted when installing it.

Code: `src/app/plugins/` (model, package, sandbox runtime, host, views, repositories),
`src/app/pages/plugins/` (the page Préférences › Plugins). Examples: `docs/plugins/examples/`.

## An archive: `.tbplugin`

A zip, `plugin.json` at its root (or in its only folder):

```
summary/
  plugin.json
  main.js        its code (run in the sandbox)
  theme.css      optional: CSS for the whole app (permission ui.theme)
  icon.svg       optional: its icon (PNG, JPEG, GIF, WebP or SVG)
  img/…          optional: its images, used as asset:img/… in its HTML and CSS
```

At most 10 MB unpacked, 500 files.

```json
{
  "id": "ax.ibr.example.summary",
  "name": "Résumé des salles",
  "version": "1.0.0",
  "description": "Les salles trop chaudes en tête de l'Aperçu…",
  "author": "ThermoBox",
  "homepage": "https://github.com/…",
  "minClient": "26.12.0",
  "main": "main.js",
  "theme": "theme.css",
  "icon": "icon.svg",
  "banner": "banner.png",
  "permissions": ["server.read", "ui.pages", "ui.panels"],
  "platforms": ["windows", "macos", "linux"],
  "categories": ["feature"]
}
```

- `banner`: what it looks like, a picture of the archive (PNG, JPEG, GIF, WebP; 16:5, 1200 × 375)
  above its card in Installés, Parcourir and before installing it. `plugin:pack` puts it beside the
  archive for the repositories (`banner` of the index, an `https://` URL).
- Verified (a check after its name): its `author` is `ThermoBox` and it comes from the official
  repository, so its archive was checked against the SHA-256 of that index. The same author from
  another repository or from an archive is not marked.
- `categories`: what it is, to filter the lists of Plugins (Installés, Parcourir): `theme`
  (Thèmes), `feature` (Fonctionnalités), `customization` (Personnalisation), `accessibility`
  (Accessibilité), one or more. Absent: a theme when it has a `theme` file or asks `ui.theme` only,
  else a feature.

- `platforms`: the systems it runs on, `windows`, `macos`, `linux`; absent: all three. A look made
  for one system (its window, its controls) names it: elsewhere it is shown « Windows uniquement »,
  cannot be installed, and is not started.
- `id`: lower case letters, digits, dots and dashes, 3 to 64 characters. An archive with the id of
  a plugin installed updates it (the user sees the permissions it adds).
- `version`: `major.minor.patch`. `minClient`: the oldest client it works with.

`npm run plugin:pack -- <folder> [output folder] [download base URL]` makes the archive (always the
same bytes for the same files) and prints its SHA-256 and its entry for an `index.json`.

## Permissions

| Permission | What it allows |
| --- | --- |
| `server.read` | `thermobox.server.get`: the API of the ThermoBox server (`/api/v2/…`), with the rights of the account |
| `server.write` | `post`, `put`, `patch`, `delete`: setpoints, rooms…, with the rights of the account |
| `account` | `thermobox.account.get()`: username, role, server |
| `ui.pages` | `thermobox.ui.page`: pages in the navigation |
| `ui.panels` | `thermobox.ui.panel`: panels in the Overview, the rooms, its settings |
| `ui.theme` | its `theme` file and `thermobox.ui.css`: CSS for the whole app |
| `ui.mode` | `thermobox.ui.mode`: Pro or Maison on this device, whatever the server's look |
| `ui.tabs` | `thermobox.ui.tabs`: the pages in tabs, as in a browser |
| `notifications` | `thermobox.notify`: notifications of the system |

A call without its permission is refused (and shown in Préférences › Plugins). Rendering in its own
views, toasts, its storage, navigating inside the app and `ui.context()` need none.

## The API

Everything returns a promise (the calls cross to the app).

```js
thermobox.plugin                      // { id, version, permissions }

// The ThermoBox server: a path of its API, relative to /api/v2 (no other host)
await thermobox.server.get('/hierarchy/tree');
await thermobox.server.get('/temperatures', { page: 0, size: 20 });   // query
await thermobox.server.post('/…', body);                            // server.write (POST, PUT, PATCH, DELETE)

// Views: a page in the navigation, or a panel in a place of the app
thermobox.ui.page({ id: 'temperatures', title: 'Températures', icon: 'pi-list' }, handlers);
thermobox.ui.panel({ id: 'too-warm', slot: 'dashboard', title: 'Salles trop chaudes' }, handlers);
//   slot: 'dashboard' (Overview), 'room' (a room, floor or building: view.context = { id, kind, name }),
//         'settings' (its card in Préférences › Plugins)
//   icon: a PrimeIcons class (pi-…)

const handlers = {
  open: async (view) => view.render('<p>…</p>'),     // shown: fill it
  close: (view) => {},                               // no longer shown
  actions: {                                         // its buttons, forms, fields
    refresh: async (view, event) => { /* event.values: the named fields of the view; event.data: the data-* */ },
  },
};
// view: { id, instance, context, show(components), render(html), close() }

thermobox.ui.css(':root { --md-primary: #1c6fb8; }');   // ui.theme: replaces its previous call
thermobox.ui.toast('Enregistré', 'info');               // 'info' | 'warn' | 'error'
thermobox.ui.navigate('/app/room/12');                  // pages of the app only
await thermobox.ui.context();                           // { route, theme, language, platform }

// ui.mode: the look of this device ('pro' | 'home'), null: the server's again
await thermobox.ui.mode.get();                          // { server: 'home', shown: 'pro', chosen: 'pro' }
await thermobox.ui.mode.set('pro');

// ui.tabs: a bar of tabs above the page (one plugin at a time). Ctrl/⌘+click or middle click on a
// link of the app opens it in a new tab (Shift: shown); Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+1…9;
// tabs dragged to reorder, a menu on each. Kept per server on the device when restore is true.
await thermobox.ui.tabs.enable({ restore: true, always: false, home: '/app/overview' });
await thermobox.ui.tabs.open('/app/room/12', true);     // true: in the background
await thermobox.ui.tabs.disable();
// A plugin stopped (turned off, removed, the account logged out): its mode and its tabs go with it.

await thermobox.storage.get('key');                     // its data on this device (JSON, 1 MB)
await thermobox.storage.set('key', value);
await thermobox.storage.remove('key');

await thermobox.account.get();                          // account: { username, role, server, serverName }
await thermobox.notify('Salle 101', 'Trop chaude');     // notifications

thermobox.on('app:route', ({ url }) => {});             // the page shown changed
thermobox.on('app:theme', ({ theme }) => {});           // 'light' | 'dark'

thermobox.client                                        // 'angular' here, 'native' in Thermobox-Client

// The routes of its own server plugin (the same id, ThermoBox 27.1): no permission needed, it
// reaches /api/v2/plugin-api/<its id>/… only
await thermobox.api.get('/now');
await thermobox.api.get('/history', { hours: 24 });     // query
await thermobox.api.post('/notes', { text: '…' });      // put, delete too
```

## Universal plugins: this client and the native client

A plugin that **adds a feature** works, unchanged, in this client and in the native client
(Thermobox-Client: WinUI 3, GTK 4, AppKit) when it:

- shows its views with **components** (`view.show(...)`), not HTML (`view.render` is this client's only);
- asks only for `server.read`, `server.write`, `account`, `ui.pages`, `ui.panels`, `notifications`
  (`ui.theme`, `ui.mode`, `ui.tabs` and a `theme` CSS are this client's look: Angular only);
- gives its page icons by the names below (`"cloud"`), not `pi-…`;
- navigates to the pages both clients have: `/app/overview`, `/app/rooms`, `/app/room/<id>`,
  `/app/measurements`, `/app/plugins`, `/app/plugin/<id>/<page>`, `/app/profile`,
  `/app/preferences`, `/app/about`, `/app/management`, `/app/server`.

`"clients": ["angular", "native"]` in plugin.json says it (absent: guessed from the above); the
list of plugins marks it « Angular et natif ». The same API (`thermobox.*`, asynchronous) runs in
both: in a Web Worker here, in an embedded QuickJS there, with the same checks.

### Components

`view.show(node)` or `view.show([node, …])`: plain objects `{ type, … }`, checked by both clients
the same way (`src/app/plugins/plugin-components.ts`; unknown properties are dropped, a mistake is
an error saying where). 2000 components, 12 levels, 500 rows, 5000 points at most.

| type | properties |
| --- | --- |
| `text` | `text`, `style` (`body`, `title`, `subtitle`, `caption`, `muted`, `mono`, `strong`), `tone`, `icon` |
| `row`, `column` | `children`, `gap` (`none`, `small`, `medium`, `large`), `align` (`start`, `center`, `end`, `stretch`), `wrap` (row) |
| `grid` | `children`, `columns` (1 to 4) |
| `card` | `children`, `title`, `subtitle`, `icon` |
| `stat` | `label`, `value` (number or text), `unit`, `icon`, `tone`, `hint`, `temperature: true` (°C given, shown in the user's unit) |
| `badge` | `text`, `tone`, `icon` |
| `notice` | `text`, `title`, `tone` |
| `table` | `columns: [{ key, label, align }]`, `rows: [{ key: value }]`, `empty` |
| `list` | `items: [{ title, subtitle, value, icon, action, data }]`, `empty` |
| `chart` | `kind` (`line`, `bar`), `series: [{ name, points: [{ x, y }], tone }]` (x: ISO date, number or label), `unit`, `height`, `temperature` |
| `button` | `label`, `action`, `style` (`primary`, `secondary`, `danger`, `text`), `icon`, `data`, `disabled` |
| `field` | `name`, `label`, `kind` (`text`, `number`, `select`, `switch`, `date`, `textarea`), `value`, `options: [{ value, label }]`, `placeholder`, `min`, `max`, `step`, `hint`, `change` (an action sent when it changes) |
| `form` | `children`, `action`, `submit` (its button) |
| `image` | `src` (an image of the archive), `alt`, `height` |
| `link` | `label`, `to` (a page of the app), `icon` |
| `divider`, `spacer` | `size` (spacer) |
| `progress` | `value` (0 to 1), `label`, `tone` |

`tone`: `neutral`, `info`, `good`, `warn`, `bad`. Icons: `home`, `building`, `layers`, `room`,
`thermometer`, `sun`, `moon`, `cloud`, `rain`, `snow`, `wind`, `drop`, `bolt`, `warning`, `info`,
`check`, `close`, `clock`, `calendar`, `chart`, `bell`, `user`, `users`, `settings`, `refresh`,
`plus`, `minus`, `edit`, `trash`, `search`, `star`, `heart`, `arrow-up`, `arrow-down`,
`arrow-right`, `external`, `download`, `upload`, `lock`, `key`, `server`, `box`, `list`, `table`,
`leaf`, `fire`.

A button, a list item with an `action`, a form or a field with `change` call
`handlers.actions[action](view, { action, values, data })`: `values` holds every field of the view
by its `name` (kept from one `show()` to the next while the view is open).

```js
thermobox.ui.page({ id: 'notes', title: 'Notes', icon: 'edit' }, {
  open: (view) => view.show([
    { type: 'card', title: 'Nouvelle note', children: [
      { type: 'form', action: 'add', submit: 'Ajouter', children: [{ type: 'field', name: 'text', label: 'Texte' }] },
    ] },
  ]),
  actions: { add: async (view, e) => { await thermobox.storage.set('last', e.values.text); thermobox.ui.toast('Ajoutée'); } },
});
```

The ids of the pages and panels of a plugin are one list: a page and a panel never share an id.

## Server plugins

A ThermoBox server (27.1) may run plugins of its own (wiki of the server: « Plugins serveur »).
Those with a client part send it to the clients: a plugin of this format, run like the others,
only while connected to that server and only once the user accepts them (Plugins › Du serveur).
Its archive comes from the server (`/api/v2/server-plugins/client`), its SHA-256 checked; the user
can turn each one off. Such a part calls its server plugin with `thermobox.api`.

### The HTML of a view

Rendered inside the app, with its styles: the classes of the app give the native look
(`tb-btn`, `tb-btn tb-tonal`, `tb-btn tb-flat`, `tb-input`, `tb-select`, `tb-field`, `tb-label`,
`tb-muted`, `tb-actions`, `tb-tag`…), `pi pi-…` its icons.

- `data-action="name"` on a button: its action on click; on a `<form>`: on submit.
- `data-change="name"` on a field: its action when it changes.
- `data-route="/app/…"` on a link: a page of the app. Other links do nothing.
- The values of every named field (`name="…"`) come with each action, in `event.values`
  (checkbox: `true`/`false`, number: a number); the other `data-*` of the element in `event.data`.
- Images: `src="asset:img/logo.png"` (a file of the archive) or `data:image/…`.
- Removed: `<script>`, `<style>`, `<iframe>`, `<svg>`, `<video>`, event attributes (`onclick`…),
  `href` other than `#`, `action`, `srcset`, `url()` other than its own images.

Escape what comes from the server before putting it in HTML (`docs/plugins/examples/summary/main.js`: `esc`).

## Repositories

Plugins (in the navigation of the desktop apps, and Préférences › Plugins) › Dépôts: the official repository and those the user adds, each the
`https://` URL of an `index.json`:

```json
{
  "name": "Dépôt officiel ThermoBox",
  "description": "…",
  "plugins": [
    {
      "id": "ax.ibr.example.summary",
      "name": "Résumé des salles",
      "version": "1.0.0",
      "description": "…",
      "author": "ThermoBox",
      "icon": "https://…/summary.png",
      "minClient": "26.12.0",
      "permissions": ["server.read", "ui.pages", "ui.panels"],
      "platforms": ["linux"],
      "categories": ["theme"],
      "download": "https://…/ax.ibr.example.summary-1.0.0.tbplugin",
      "sha256": "ca14daf5…"
    }
  ]
}
```

`icon`: an `https://` URL, shown in Plugins › Parcourir before installing. `plugin:pack` (and
`plugin:repo`) put the icon of the plugin beside its archive when it is a PNG, JPEG, GIF or WebP
(not an SVG: GitHub serves those as text, no image shows), and give its URL.

Installés and Parcourir are filtered by words, by category and to the plugins of this system;
« Actualiser » reads the repositories again (their plugins, the updates of those installed). A
repository unreadable then keeps showing what was read before, with the error.

The client downloads the archive (never the plugin) and refuses it unless its SHA-256 is the one
of the index and it holds the id and version announced. A newer version in the repository a plugin
came from is offered as an update.

`npm run plugin:repo -- <plugins folder> <output folder> <https:// URL of the output> [name]` packs
every plugin of a folder and writes the `index.json`.

The official repository is `IbraxTheKing/Thermobox-Plugins`, read at
`https://raw.githubusercontent.com/IbraxTheKing/Thermobox-Plugins/main/index.json`
(`OFFICIAL_REPOSITORY`, `src/app/plugins/plugin-repos.ts`).

## Without a repository

Préférences › Plugins › « Installer une archive… »: a `.tbplugin` picked on the computer. Same
checks, same confirmation, with a warning: only plugins whose author is known.
