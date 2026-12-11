# FleetStudio — Your fleet. Your design.

A free, Canva-style livery design platform for Roblox's *Emergency Response: Liberty County* (ER:LC). No subscriptions, no paid templates, no export limits, no payment code anywhere.

> FleetStudio is an independent community project. It is **not** affiliated with, endorsed by or sponsored by Roblox or Police Roleplay Community. ER:LC vehicle models and official templates belong to their owners.

## Requirements

- Node.js **22.5+** (uses the built-in `node:sqlite`)
- `sharp` (the only npm dependency: `npm install`)
- Internet access in the *browser* for Fabric.js / Three.js (loaded from cdnjs / jsDelivr; allowed by the CSP) and Google Fonts

## Quick start

```bash
npm install
cp .env.example .env      # fill in what you need
npm start                 # http://localhost:3000
npm test                  # backend test suite
```

On first run FleetStudio creates `data/` (SQLite DB, templates, uploads, 3D models), runs migrations and seeds 39 built-in editable presets (layout presets, not vehicles). It contains **no built-in or placeholder vehicles**: every vehicle comes from the Drive library, the import inbox, or an admin upload. **Full instructions: see [SETUP.md](SETUP.md).**

## Configuration (`.env`)

| Variable | Purpose |
|---|---|
| `BASE_URL` | Public URL. OAuth redirect URIs are `{BASE_URL}/auth/discord/callback` and `{BASE_URL}/auth/roblox/callback` |
| `TRUST_PROXY=1` | Only when behind a reverse proxy you control |
| `DISCORD_CLIENT_ID/SECRET` | Discord application (OAuth2, scope `identify`) |
| `ROBLOX_CLIENT_ID/SECRET` | Roblox OAuth 2.0 app (scopes `openid profile`) |
| `ADMIN_DISCORD_IDS`, `ADMIN_ROBLOX_IDS` | Comma-separated provider user IDs that become admins when they sign in |
| `TEMPLATE_DRIVE_FOLDER_ID` (defaults to the Custom Liveries library), `GOOGLE_API_KEY` | Drive auto-pull; the key is required (see SETUP.md) |
| `SYNC_INTERVAL_HOURS` (6), `SYNC_ON_START`, `SYNC_MAX_FILE_MB` | Sync engine |

All secrets come from the environment. Client secrets and provider access tokens never reach the browser; access tokens are used once to read the profile and then discarded.

## Authentication

Authorization-code flow with **PKCE (S256)**, single-use server-side `state` (10 min), HttpOnly + SameSite=Lax cookies (`Secure` on https), hashed session tokens, per-session CSRF token + Origin check on every state-changing request, session expiry and idle timeout. Guests get a real (limited) session. Linking is explicit from **Account**; a provider identity already attached to another account is refused — accounts are **never** merged by matching usernames. The last sign-in method cannot be disconnected. Guest projects can be moved into an account right after signing in.

## Template Sync Engine

`sync.js`, runs every six hours and from **Admin > Template sync > Sync now**. It lists vehicle folders and PNGs, compares file IDs / modified time / size / MD5 with the database, downloads only new or changed files, validates every PNG by content, records dimensions, infers the section (left/right/front/back/top/…) from filenames, stores a **new version** on change (old versions are kept), marks vanished templates/vehicles **removed** (never deleted), flags projects built on older versions, and logs every run and event. Failures are recorded as failures — an inaccessible source is never reported as a successful sync, and an empty/failed listing never marks anything removed.

### The official source — what you need to know

The official templates are linked from the ER:LC / Police Roleplay Community website as a Google Drive library. **This build could not inspect that site or those folders** (the build environment had no access to them), so no Drive folder ID is hard-coded and nothing has been verified against the real library. Two ways to feed the engine:

1. **Google Drive API** — set `TEMPLATE_DRIVE_FOLDER_ID` (the folder's ID or its full share URL; several folders can be comma-separated; Drive shortcuts are followed) and `GOOGLE_API_KEY` (Drive API enabled). This works **only if the folders are shared as "anyone with the link"**. Use **Admin > Check source access** to find out. If Google refuses (403/404) the sync fails honestly. FleetStudio does not scrape pages or bypass permissions. Subfolders are walked; a folder that directly contains PNGs is a vehicle, its parent folder is the category.
2. **Fallback — import inbox / admin upload** — drop files in `data/import-inbox/<Category>/<Vehicle>/<Section>.png` (synced like any source) or use **Admin > Vehicles & templates > Manual template import**. Manually imported vehicles wait for approval.

Adding a vehicle needs no redeploy: the editor reads vehicles, sections and dimensions from the database.

## 3D previews

3D is shown **only** for a vehicle that has a real model. A `.glb` in the vehicle's Drive folder is pulled automatically by the sync; admins can also upload one per vehicle. Models are stored in `data/models/`. FleetStudio never substitutes a generic car. See SETUP.md section 5 and `models-README.md` for material mapping.

## Export

Each section > one transparent PNG at the template's exact pixel size with its original filename, packaged as a ZIP (plus individual PNG downloads). FleetStudio **cannot** upload decals to Roblox: upload each PNG as a Decal, wait for approval, and enter the asset IDs in the ER:LC private-server livery editor.

## Project layout

Everything lives in the project root (no folders; `data/` is created at runtime).

```
config.js, server.js        env + paths, app entry          router.js, security.js, zip.js, logger.js   HTTP layer
db.js, migrate.js, 001_init.sql   node:sqlite + SQL migrations
auth-routes.js, oauth.js, sessions.js         OAuth, sessions, permissions
sources.js, sync.js, store.js, imaging.js, sections.js, models.js, templates-routes.js   template sync + versioned store
projects-routes.js          projects, autosave revisions, template-update
editor-routes.js, svg.js, assist.js           uploads, fonts, SVG sanitiser, export, assist
community-routes.js, seed-presets.js          presets, gallery, comments, reports, profiles
admin-routes.js             admin API (every route permission-checked server-side)
*.html, page-*.js, common.js, theme.js, app.css, editor.css, editor-core/panels/format/preview/export/main.js   browser UI
logo-*.svg/png              brand assets (hexagon mark + wordmarks)          models-registry.json, models-README.md   3D model registry
api.test.js, helpers.js     node --test suite
```

Static files are served from the root through a whitelist (`config.isPublicFile`): only pages, CSS, images and the browser scripts are reachable; server code, `.env`, and `data/` are never served.

## Notes on the HTTP layer

The build environment blocked npm installs, so the HTTP server is a small built-in Express-style router (`router.js`) rather than the `express` package, and the ZIP writer is in-house. The module boundaries are unchanged, so moving to Express is a mechanical swap if you prefer it.

## Security summary

Parameterised SQL everywhere; strict CSP and security headers; rate limiting (auth, uploads, exports, API); body-size limits; uploads are verified by magic bytes, decoded, size-capped and re-encoded (strips metadata and trailing payloads); SVGs go through an allow-list sanitiser; fonts are magic-byte checked; uploads are served with a sandboxing CSP; template and upload IDs are validated; permission checks (`admin.*`, `templates.manage`, `sync.run`, `community.moderate`, `users.manage`, `system.view`) run on the server.

## Changelog: motion and tools

- Motion layer (app.css, editor.css): page and tile entrance, staggered reveals, spring buttons, modal/toast pop, sidebar hover, drifting sign-in wall, editor panel and canvas transitions. All disabled under prefers-reduced-motion.
- New editor script `editor-tools.js`: Tools panel (eyedropper, swap fill/stroke, replace colour, grid + snap, align objects to each other, distribute, centre in template, mirror copy, repeat/array, rotate 90/15, select/lock/show all) and an Effects group in Properties (drop shadow, corner radius, dashed outline). Grid shortcut: G.
