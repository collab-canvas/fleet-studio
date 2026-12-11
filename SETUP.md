# FleetStudio setup guide

Everything below takes about 10 minutes. You need a computer or host that can run **Node.js 22.5 or newer**.

## 1. Install and start

```bash
npm install          # installs the only dependency (sharp)
npm start            # http://localhost:3000
```

Panel/host: set the startup file to `server.js` and the Node version to 22 or higher. All config lives in the `.env` file that sits next to `server.js`.
The first start creates a `data/` folder (database, templates, uploads, 3D models). Back that folder up; it is your site.

## 2. Basic `.env` values

| Key | What to put |
|---|---|
| `BASE_URL` | Your public address, no trailing slash, e.g. `https://fleetstudio.example.com`. For local testing leave `http://localhost:3000`. |
| `PORT` | Port to listen on (default 3000). |
| `TRUST_PROXY` | Set to `1` only if you run behind a reverse proxy you control (Nginx, Cloudflare Tunnel, a host panel). |
| `NODE_ENV` | `production` when live. |

Restart the app after every `.env` change.

## 3. Sign-in (Discord and Roblox)

Visitors can always use FleetStudio as guests. Sign-in lets them save and share.

**Discord**
1. Go to <https://discord.com/developers/applications> and create an application.
2. OAuth2 > Redirects > add `{BASE_URL}/auth/discord/callback`.
3. Copy the Client ID and Client Secret into `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.

**Roblox**
1. Go to <https://create.roblox.com/dashboard/credentials> and create an OAuth 2.0 app.
2. Redirect URL: `{BASE_URL}/auth/roblox/callback`. Scopes: `openid profile`.
3. Copy the Client ID and Secret into `ROBLOX_CLIENT_ID` and `ROBLOX_CLIENT_SECRET`.

**Make yourself admin:** put your Discord or Roblox user ID in `ADMIN_DISCORD_IDS` / `ADMIN_ROBLOX_IDS` (comma separated). You become admin the next time you sign in.

## 4. Auto-pull liveries from Google Drive

FleetStudio reads the **Custom Liveries** library on its own, for every vehicle in it, every 6 hours and once at startup. New vehicles are added automatically, changed templates become new versions, old versions are kept.

`TEMPLATE_DRIVE_FOLDER_ID` is already set to the library:

```
TEMPLATE_DRIVE_FOLDER_ID=189nYv-AOsjcROfpRF_Chx9ls0_-LsRG5
```

What you must add is a **Google API key** (Google will not let anyone list a folder without one):

1. Open <https://console.cloud.google.com/> and create (or pick) a project.
2. APIs & Services > Library > search **Google Drive API** > Enable.
3. APIs & Services > Credentials > Create credentials > **API key**.
4. Put it in `.env`: `GOOGLE_API_KEY=AIza...`
5. Restart, sign in as admin, open **Admin > Template sync > Check source access**, then **Sync now**.

How the folders are read: a folder that directly contains PNG files is one vehicle (its PNG names become the template sections: Left, Right, Front, Back, Top...). Its parent folder is the category. Sub-folders are walked up to 5 levels deep, and Drive shortcuts are followed.

**If the check says access refused (403/404):** the folder is not shared as "Anyone with the link", the ID is wrong, or the API key does not have the Drive API enabled. FleetStudio never scrapes pages or bypasses permissions. Fix the sharing (or copy the library into a Drive folder you own and put that folder's ID in `TEMPLATE_DRIVE_FOLDER_ID`).

**No Drive access at all?** Drop PNGs into `data/import-inbox/<Category>/<Vehicle>/<Section>.png`, or use Admin > Vehicles & templates > Manual template import.

Only vehicles that exist in the library are shown. FleetStudio contains no built-in or placeholder vehicles.

## 5. 3D models

3D works for any vehicle that has a real model. Two ways to add one:

1. **Automatic:** put a `.glb` file in the same Drive folder as the vehicle's PNGs. The next sync downloads it and links it to that vehicle.
2. **Manual:** Admin > Vehicles & templates > **Upload .glb** on the vehicle's row.

In the editor, open the **Live preview** tab > **3D view**. Each template section is wrapped onto the model material whose name matches it (a material called `Left`, `Right`, `Roof`, `Front`, `Back`, `Hood`, or the section name like `Left_1`). For a custom mapping, create `data/models/<vehicle-slug>.json`:

```json
{ "materials": { "left-1": "BodyLeftMaterial", "right-1": "BodyRightMaterial", "top-1": "RoofMaterial" } }
```

Rules: binary glTF (`.glb`) only, up to 80 MB (`SYNC_MAX_MODEL_MB`), with proper UV mapping. Use only models you have permission to use. FleetStudio ships none and never shows a stand-in car.

## 6. Themes and look

The sidebar's theme button switches between 10 themes (Midnight, Daylight, Ocean, Violet, Ember, Forest, Rose, AMOLED, Sunrise, Sky). The choice is remembered per browser. To add a theme: add one line to the list in `theme.js` and one block in `app.css`.

## 7. Going live checklist

- `NODE_ENV=production`, `BASE_URL` is your https address, `TRUST_PROXY=1` if behind a proxy.
- OAuth redirect URLs match `BASE_URL` exactly.
- `data/` is on persistent storage and backed up.
- Admin > Overview shows the database as healthy; Admin > Template sync shows a successful run.

## Vehicles appeared, then vanished after a refresh

Nearly always one of these two:

1. **The `data/` folder is not persistent (most common).** Everything (database, templates, 3D models) lives in `data/`. Free/ephemeral hosts (Render free, Heroku, many "app" hosts, containers without a volume) wipe it on every restart, redeploy or sleep, so the site comes back empty and re-imports from scratch. Check the server log after a restart: if you see `migration applied: 001_init.sql` and `seeded 39 built-in presets` **every time**, the database is brand new every time. Fix: attach a persistent disk/volume and point `DATA_DIR` at it (for example `DATA_DIR=/var/data`), then restart once and let the sync finish.
2. **A later sync run failed or returned less.** Open **Admin > Template sync** and read the newest run and its event log. Typical messages: Google Drive refused access (folder not shared as "Anyone with the link", Drive API not enabled for the key), or rate limit errors. FleetStudio never deletes vehicles because of a failed run, and it now also ignores a suspiciously small listing instead of hiding vehicles.

The startup log shows two plain lines: `Data folder: <path> (N active vehicles in the database)` and `Template source: Google Drive (...)` or `local inbox (Google Drive is OFF: GOOGLE_API_KEY is missing)`. After every sync you get one summary line like `Sync #3 SUCCESS: 12 vehicles | 40 new templates | 0 updated | ...`, with the names of new vehicles on the next line. Set `LOG_FORMAT=json` for machine-readable logs.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Log says "Local import inbox is empty" | `GOOGLE_API_KEY` is missing, so the sync fell back to the local inbox. Add the key and restart. |
| "Google Drive refused access" | Share the folder as "Anyone with the link", enable the Drive API for the key's project. |
| Sync works but no vehicles | The listing had no folder directly containing PNGs; check the folder structure in section 4. |
| Sign-in fails | The redirect URL in the Discord/Roblox app does not match `BASE_URL` exactly. |
| 3D tab says no model | The vehicle has no `.glb` yet (section 5). |
| 3D loads but design is not on it | The model's material names do not match the sections; add the `data/models/<slug>.json` map. |
| `node:sqlite` error on start | Node is older than 22.5. |
