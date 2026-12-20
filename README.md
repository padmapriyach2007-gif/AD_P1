# BloodLink AI — Worldwide Smart Blood Bank & Emergency Donor Network

A full-stack, globally accessible healthcare emergency coordination platform powered by **Google Maps Platform**, **Google Places API (New)**, **Google Routes API**, **Node.js / Express**, **PostgreSQL**, and **Socket.IO**.

No hardcoded cities, no fabricated blood banks, and no dummy inventory counts.

## Architecture

- **Frontend (`src/`)**: React 19, TypeScript, Vite, `@googlemaps/js-api-loader`, `socket.io-client`, Lucide Icons.
  - Real Google Maps JavaScript API with custom red blood-drop markers (green verified-stock highlight ring), blue hospital markers, and pulsing blue GPS user location marker.
  - Automatic browser geolocation detection with current city/country reverse geocoding (never defaults to a hardcoded city).
  - Worldwide autocomplete search (blood banks, hospitals, cities, countries, addresses).
  - Nearby Blood Banks side panel with smart ranking: **verified compatible stock → driving travel time (Routes API) → distance**.
  - 3-tier honest inventory badges: `Verified stock`, `Inventory unavailable`, `Not yet registered`.
  - Elevated circular **DONOR** FAB and floating rounded bottom navigation bar.
  - Mobile bottom sheet for facility details.
- **Backend (`server/`)**: Node.js, Express 5, TypeScript, PostgreSQL (`pg`), Socket.IO, Helmet, CORS, Zod, `express-rate-limit`.
  - Server-side Google Maps proxy keeping `GOOGLE_MAPS_SERVER_API_KEY` completely secret.
  - Auto-expanding radius search: `5 km` → `10 km` → `25 km` (manual up to `100 km`).
  - Deduplication by Google `place_id`.
  - Google Routes API (`computeRouteMatrix`) for driving distance and ETA.
  - Blood bank registration with `scrypt`-hashed API keys for authorized inventory publishing and emergency responses.
  - Real-time Socket.IO dispatch (`emergency:created`, `emergency:updated`, `emergency:response`, `inventory:updated`, `donor:notification`, `bloodbank:alert`).

## Environment Variables & Setup

### 1. Frontend (`.env`)
Copy `.env.example` to `.env`:
```env
VITE_GOOGLE_MAPS_API_KEY=your_browser_restricted_maps_js_key
VITE_GOOGLE_MAP_ID=
VITE_API_BASE_URL=http://localhost:4000
```

### 2. Backend (`server/.env`)
Copy `server/.env.example` to `server/.env`:
```env
PORT=4000
CORS_ORIGIN=http://localhost:5173
DATABASE_URL=postgres://user:password@localhost:5432/bloodlink
DATABASE_SSL=false
GOOGLE_MAPS_SERVER_API_KEY=your_server_restricted_google_api_key
```

### 3. Google Cloud Console Security Checklist
- **Browser key (`VITE_GOOGLE_MAPS_API_KEY`)**: restrict by **HTTP referrers** (`http://localhost:5173/*`, `https://your-domain.com/*`) and enable **Maps JavaScript API** only.
- **Server key (`GOOGLE_MAPS_SERVER_API_KEY`)**: restrict by **Server IP** and enable **Places API (New)**, **Routes API**, and **Geocoding API**.
- Configure **Google Cloud Billing budget alerts** before production use.
- **Attribution & storage compliance**: native Google Maps attribution remains visible; Google Places responses are cached briefly in memory only (never permanently archived in PostgreSQL — only `google_place_id` references are stored on registered blood banks and requests).

## Running Locally

```bash
# 1. Start PostgreSQL and run migrations
cd server
npm install
npm run db:migrate
npm run dev

# 2. In a second terminal, start the frontend
cd ..
npm install
npm run dev
```

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Status of server key, PostgreSQL, and Socket.IO |
| `GET` | `/api/facilities/nearby` | Google Places (New) discovery + verified DB inventory + Routes API ETA + smart sort |
| `GET` | `/api/places/autocomplete` | Worldwide place, hospital, and blood bank suggestions |
| `GET` | `/api/places/details/:placeId` | Single facility/place details & coordinates |
| `GET` | `/api/places/search` | Worldwide text search |
| `GET` | `/api/places/reverse-geocode` | Current city & country resolution |
| `GET` | `/api/blood-banks` | List registered BloodLink blood banks |
| `POST` | `/api/blood-banks/register` | Register blood bank & issue hashed secret API key |
| `GET` | `/api/blood-banks/:id/inventory` | Fetch verified inventory & timestamps |
| `PUT` | `/api/blood-banks/:id/inventory` | Authorized stock update (`x-blood-bank-key`) + live Socket.IO broadcast |
| `POST` | `/api/donors/register` | Register donor with explicit alert consent |
| `GET` | `/api/emergency-requests` | List active/past emergency requests & live responses |
| `POST` | `/api/emergency-requests` | Create request, match nearby registered banks & eligible consenting donors, emit Socket.IO alerts |
| `PATCH` | `/api/emergency-requests/:id/status` | Update status (`Active` / `Fulfilled` / `Cancelled`) |
| `POST` | `/api/emergency-requests/:id/respond` | Authorized blood bank or donor response |

## Deploying on Streamlit Community Cloud

The repository includes a ready-to-deploy [app.py](app.py), [requirements.txt](requirements.txt), and [.streamlit/config.toml](.streamlit/config.toml).

1. Open [share.streamlit.io](https://share.streamlit.io) and connect `padmapriyach2007-gif/AD_P1`.
2. Set **Branch** to `main` and **Main file path** to `app.py`.
3. *(Optional)* In **App Settings → Secrets**, paste the keys from [.streamlit/secrets.toml.example](.streamlit/secrets.toml.example):
   - `GOOGLE_MAPS_SERVER_API_KEY` — enables **Google Places API (New)**, **Routes API**, and **Geocoding API**.
   - `API_BASE_URL` — connects to your deployed Express + PostgreSQL backend for verified live stock and real-time donor matching.
   - Without secrets configured, `app.py` still discovers real blood banks and hospitals worldwide via live OpenStreetMap Nominatim (never showing fake stock).
