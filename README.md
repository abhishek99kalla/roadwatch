# RoadWatch

Road damage reporting with photo + GPS, map clustering, repair priority ranking and an admin panel.
Stack: Node.js 22, Express, SQLite (single file), Sharp (server-side photo compression), Leaflet + OpenStreetMap.

## Modules
| Module | What it does |
|---|---|
| Dashboard | Totals, open reports, duplicate clusters, high-priority count, workflow bars, recent incidents |
| Report damage | Photo upload (compressed in the browser, re-compressed on the server, stored in the DB as a JPEG **< 1 MB**), GPS auto-capture with a draggable map pin as fallback, stored with the report |
| Map & clusters | Open reports within 60 m (`CLUSTER_RADIUS_M`) are grouped; pins show count and highest priority; popups show photos |
| Repair priority | Clusters ranked 0–100: severity 30%, traffic 20%, road importance 20%, vulnerable users 15%, evidence 15% |
| Admin panel | Password login; change status, maintenance priority, traffic, road importance, vulnerable-users flag; delete reports |

## Deploy to Render from GitHub
1. Push this project to a GitHub repository. Do not commit `.env` files, passwords, or `node_modules`.
2. In Render, choose **New → Blueprint**, connect GitHub, select the repository, and deploy the `render.yaml` Blueprint.
3. When prompted, provide a strong `ADMIN_PASSWORD` (at least 8 characters). Render generates `SESSION_SECRET` automatically.
4. Open the deployed URL and check `/api/health`. Then visit `/#admin` to sign in with the admin password.

The included Blueprint uses Render's free web service. Its local filesystem is temporary, so the SQLite database (reports, photos, and admin setup) can be lost when the service restarts or is redeployed. Use this free configuration for testing/demo data only, not for retaining real reports. For persistent production data, use a paid Render instance with a persistent disk mounted at `/var/data` and set `DATA_DIR=/var/data`, or migrate the app to a managed database.

To show sample data on a fresh database, set `SEED_DEMO=true` in the Render environment. Keep it false for real use. For local setup, no environment variables are required; the app creates its database and a private session key automatically. Forgot the locally configured admin password? Run `node reset-admin.js` and set it again in the Admin panel.

Upload the zip **without** `node_modules` (the host installs dependencies for its own OS). Requirements: Node.js 22, `npm ci` run on the server, start command `npm start`, a persistent folder for `data/` (or set `DATA_DIR`) if reports must survive restarts, and HTTPS (browsers block GPS on plain HTTP).

**Demo mode:** set `SEED_DEMO=true` and the app loads 19 sample reports (with placeholder photos) whenever its database is empty, so a demo always has data, even on hosts that reset storage. Remove them any time with the admin panel's Delete button or `npm run seed:clear`. A `render.yaml` is included for one-click Render deploys (New → Blueprint).

Local test: run `npm install && npm start`, then open http://localhost:3000 in any browser on this computer. On this Windows setup, you can double-click `start-roadwatch.bat`; it starts the Node server using the portable Node.js 22 runtime. To use VS Code Live Server, keep RoadWatch running on port 3000, then open `public/index.html` with Live Server; its localhost/127.0.0.1 API requests are allowed to reach the local backend. Do not use a `file://` URL. Camera and location permissions must be granted separately in each browser. If `better-sqlite3` reports a `node-gyp` build error, install Visual Studio Build Tools with the **Desktop development with C++** workload and retry. Demo data: `npm run seed` (`npm run seed:clear` removes it).
Docker: `docker compose up -d --build` (data kept in the `roadwatch-data` volume).

## Local AI detection
The AI detection screen runs the trained checkpoint at `models/best.pt` through Python and Ultralytics. The checkpoint is already present in this local project; `.gitignore` excludes it from source control, so copy the file separately when setting up another computer. Install the inference dependencies with `python -m pip install -r requirements-ai.txt`. Windows Application Control may block the PyTorch runtime; do not disable or bypass that policy. Ask the device administrator to review the matching Code Integrity event through the supported policy process.

The detector predicts RDD2022 damage classes and confidence. Severity is a rule-based suggestion, not a model prediction, and must be reviewed. GPS is read from the browser only after location permission is granted. To fill a readable road/area name, the server sends coordinates to OpenStreetMap's public Nominatim reverse-geocoding service; its use is cached and limited to at most one lookup per second. Review the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) before deployment and retain the displayed OpenStreetMap attribution. AI-detection reports are currently held in the browser session and are not submitted to the server report database.

## API summary
Public: `GET /api/dashboard`, `POST /api/reports` (multipart: photo, defect, road, lat, lng, accuracy, source, notes), `GET /api/reports/:id/photo`, `GET /api/map`, `GET /api/priority`
Admin (Bearer token from `POST /api/admin/login`): `GET /api/admin/reports`, `PATCH /api/admin/reports/:id`, `DELETE /api/admin/reports/:id`

## Notes
- Report submissions are rate-limited (20/hour/IP); login attempts 10 per 15 min/IP.
- Admin tokens last 8 hours. Single shared admin password; add per-user accounts later if needed.
