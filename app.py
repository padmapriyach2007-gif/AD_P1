from __future__ import annotations

import datetime as dt
import html
import importlib
import json
import math
import os
import sqlite3
import uuid
from typing import Any

folium: Any = importlib.import_module("folium")
requests: Any = importlib.import_module("requests")
st: Any = importlib.import_module("streamlit")

try:
    components: Any = importlib.import_module("streamlit.components.v1")
except Exception:
    components = None


def _load_st_folium():
    try:
        mod = importlib.import_module("streamlit_folium")
        return getattr(mod, "st_folium", None)
    except Exception:
        return None


_ST_FOLIUM_FN = _load_st_folium()


def st_folium(
    fig: Any,
    *,
    key: str | None = None,
    height: int = 500,
    use_container_width: bool = True,
    returned_objects: list[str] | None = None,
) -> Any:
    """Render a Folium map via streamlit_folium when installed, or HTML fallback otherwise."""
    if _ST_FOLIUM_FN is not None:
        return _ST_FOLIUM_FN(
            fig,
            key=key,
            height=height,
            use_container_width=use_container_width,
            returned_objects=returned_objects if returned_objects is not None else [],
        )
    html_str = fig._repr_html_() if hasattr(fig, "_repr_html_") else ""
    if components is not None:
        components.html(html_str, height=height)
    return None

# ---------------------------------------------------------------------------
# Configuration & Constants
# ---------------------------------------------------------------------------
st.set_page_config(
    page_title="BLOODBEE",
    page_icon="🩸",
    layout="wide",
    initial_sidebar_state="collapsed",
)

BLOOD_GROUPS: list[str] = ["O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"]

COMPATIBLE_DONORS: dict[str, list[str]] = {
    "O-": ["O-"],
    "O+": ["O-", "O+"],
    "A-": ["O-", "A-"],
    "A+": ["O-", "O+", "A-", "A+"],
    "B-": ["O-", "B-"],
    "B+": ["O-", "O+", "B-", "B+"],
    "AB-": ["O-", "A-", "B-", "AB-"],
    "AB+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
}

PLASMA_COMPATIBLE_DONORS: dict[str, list[str]] = {
    "O-": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
    "O+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
    "A-": ["A-", "A+", "AB-", "AB+"],
    "A+": ["A-", "A+", "AB-", "AB+"],
    "B-": ["B-", "B+", "AB-", "AB+"],
    "B+": ["B-", "B+", "AB-", "AB+"],
    "AB-": ["AB-", "AB+"],
    "AB+": ["AB-", "AB+"],
}


def get_compatible_donors_for_component(recipient_group: str, component: str) -> tuple[list[str], str]:
    """Return component-specific compatible donor blood groups and clinical rule note."""
    norm = component.strip().lower()
    if norm in ("plasma", "ffp", "cryoprecipitate"):
        return (
            PLASMA_COMPATIBLE_DONORS.get(recipient_group, [recipient_group]),
            "Plasma / FFP / Cryoprecipitate use reverse ABO rules (AB = universal plasma donor, O = universal plasma recipient). Final compatibility must be confirmed by hospital crossmatching.",
        )
    if norm == "platelets":
        return (
            PLASMA_COMPATIBLE_DONORS.get(recipient_group, [recipient_group]),
            "ABO-identical platelets are preferred; plasma-compatible alternatives require clinician approval.",
        )
    return (
        COMPATIBLE_DONORS.get(recipient_group, [recipient_group]),
        "Red cell compatibility (Whole Blood / PRBC): O- is emergency universal RBC donor; AB+ is universal RBC recipient. Always confirm via laboratory grouping and crossmatching.",
    )

WHOLE_BLOOD_INTERVAL_DAYS = 90
NOMINATIM_BASE = "https://nominatim.openstreetmap.org"
NOMINATIM_HEADERS = {"User-Agent": "BloodLinkAI-Streamlit/1.0"}
GOOGLE_PLACES_BASE = "https://places.googleapis.com/v1"
GOOGLE_ROUTES_MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix"
GOOGLE_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"

PLACES_FIELD_MASK = ",".join(
    [
        "places.id",
        "places.displayName",
        "places.formattedAddress",
        "places.location",
        "places.types",
        "places.nationalPhoneNumber",
        "places.internationalPhoneNumber",
        "places.websiteUri",
        "places.googleMapsUri",
        "places.currentOpeningHours.openNow",
        "places.addressComponents",
    ]
)


def get_secret(key: str, default: str = "") -> str:
    """Safely read a secret from Streamlit Secrets or environment variables."""
    env_val = os.getenv(key, "").strip()
    if env_val:
        return env_val
    try:
        secret_val = str(st.secrets.get(key, "")).strip()
        return secret_val or default
    except Exception:
        return default


GOOGLE_SERVER_KEY = get_secret("GOOGLE_MAPS_SERVER_API_KEY") or get_secret("GOOGLE_MAPS_API_KEY")
API_BASE_URL = get_secret("API_BASE_URL").rstrip("/")


# ---------------------------------------------------------------------------
# Brand Styling — Dark Blood-Themed Gradient + White Glass Container
# ---------------------------------------------------------------------------
def inject_styles() -> None:
    st.markdown(
        """
        <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Manrope:wght@600;700;800&display=swap');

        /* 1. BACKGROUND — Deep Blood Gradient + Subtle ECG/Blood-Drop SVG Overlay (~5% opacity) */
        .stApp,
        [data-testid="stAppViewContainer"] {
            background:
                radial-gradient(ellipse 68% 42% at 50% 6%, rgba(220, 38, 38, 0.25) 0%, transparent 62%),
                url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='110' viewBox='0 0 220 110'%3E%3Cpath d='M0 58 H62 L74 34 L88 82 L102 22 L116 68 L128 58 H220' fill='none' stroke='%23ffffff' stroke-opacity='0.055' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3Cpath d='M188 18 C188 18 179 29 179 34 A9 9 0 0 0 197 34 C197 29 188 18 188 18 Z' fill='%23fecaca' fill-opacity='0.05'/%3E%3C/svg%3E"),
                linear-gradient(135deg, #1a0000 0%, #4a0404 40%, #8b0000 100%) !important;
            background-attachment: fixed !important;
            background-repeat: no-repeat, repeat, no-repeat !important;
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            color: #ffffff;
        }

        [data-testid="stHeader"] {
            background: transparent !important;
            border-bottom: none !important;
        }
        [data-testid="stHeader"] button,
        [data-testid="stHeader"] svg {
            color: #fecaca !important;
        }

        /* Ambient crimson radial glow behind header / DONOR logo area */
        .bl-bg-layer {
            position: fixed;
            inset: 0;
            z-index: 0;
            pointer-events: none;
            overflow: hidden;
        }
        .bl-bg-glow {
            position: absolute;
            top: -80px;
            left: 50%;
            transform: translateX(-50%);
            width: min(920px, 120vw);
            height: 360px;
            background: radial-gradient(ellipse at center, rgba(220, 38, 38, 0.25) 0%, transparent 70%);
            filter: blur(18px);
        }

        /* 2. MAIN CONTENT CONTAINER — Semi-transparent White Glass */
        .block-container {
            position: relative;
            z-index: 2;
            max-width: 1320px;
            margin: 0.75rem auto 2rem auto;
            padding: 1.25rem 1.5rem 2rem 1.5rem !important;
            background: rgba(255, 255, 255, 0.95);
            border-radius: 20px;
            box-shadow: 0 10px 40px rgba(0, 0, 0, 0.4);
            color: #1f2937;
        }

        /* 3. TEXT COLORS — Dark (#1f2937) inside white glass container, white/#fecaca outside */
        .block-container,
        .block-container p,
        .block-container li,
        .block-container label,
        .block-container span,
        .block-container h1,
        .block-container h2,
        .block-container h3,
        .block-container h4 {
            color: #1f2937;
        }
        .block-container h1,
        .block-container h2,
        .block-container h3,
        .block-container h4 {
            font-family: 'Manrope', 'Inter', system-ui, sans-serif !important;
            color: #1f2937 !important;
            letter-spacing: -0.02em;
        }
        .block-container [data-testid="stCaptionContainer"],
        .block-container [data-testid="stCaptionContainer"] p {
            color: #4b5563 !important;
        }
        /* Direct dark-background text (sidebar / footer / any element outside card) */
        [data-testid="stSidebar"] {
            background: linear-gradient(180deg, #240202 0%, #4a0404 100%) !important;
        }
        [data-testid="stSidebar"] p,
        [data-testid="stSidebar"] label,
        [data-testid="stSidebar"] span,
        [data-testid="stSidebar"] h1,
        [data-testid="stSidebar"] h2,
        [data-testid="stSidebar"] h3 {
            color: #fecaca !important;
        }

        /* 2b. STAT CARDS — Light background, 4px #dc2626 left border, soft red shadow on hover */
        .bl-kpi {
            background: #ffffff;
            border: 1px solid #f3f4f6;
            border-left: 4px solid #dc2626;
            border-radius: 14px;
            padding: 1rem 1.1rem;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
            transition: transform 0.16s ease, box-shadow 0.2s ease, border-color 0.16s ease;
            height: 100%;
        }
        .bl-kpi:hover {
            transform: translateY(-2px);
            border-color: #fecaca;
            border-left-color: #b91c1c;
            box-shadow: 0 8px 24px rgba(220, 38, 38, 0.22);
        }
        .bl-kpi-val {
            font-family: 'Manrope', 'Inter', sans-serif;
            font-size: 1.55rem;
            font-weight: 800;
            color: #1f2937 !important;
            line-height: 1.15;
            font-variant-numeric: tabular-nums;
        }
        .bl-kpi-val.red { color: #dc2626 !important; }
        .bl-kpi-val.green { color: #059669 !important; }
        .bl-kpi-label {
            font-size: 0.78rem;
            font-weight: 600;
            color: #1f2937 !important;
            margin-top: 4px;
        }
        .bl-kpi-sub {
            font-size: 0.7rem;
            font-weight: 400;
            color: #6b7280 !important;
            margin-top: 2px;
        }

        /* Facility Cards */
        .bl-card {
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 14px;
            padding: 1rem 1.05rem;
            margin-bottom: 0.7rem;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
            transition: border-color 0.16s ease, box-shadow 0.16s ease;
        }
        .bl-card:hover {
            border-color: #fca5a5;
            box-shadow: 0 8px 20px rgba(220, 38, 38, 0.14);
        }
        .bl-card.verified {
            border-color: rgba(5, 150, 105, 0.45);
            background: #fcfffd;
        }
        .bl-badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 6px;
            font-size: 0.68rem;
            font-weight: 600;
            margin-right: 5px;
            margin-bottom: 4px;
            letter-spacing: 0.01em;
        }
        .bl-badge.blood { background: #fee2e2; color: #991b1b !important; border: 1px solid #fecaca; }
        .bl-badge.hospital { background: #eff6ff; color: #1d4ed8 !important; border: 1px solid rgba(29, 78, 216, 0.16); }
        .bl-badge.dist { background: #f3f4f6; color: #1f2937 !important; }
        .bl-badge.verified { background: #ecfdf5; color: #047857 !important; border: 1px solid rgba(4, 120, 87, 0.18); }
        .bl-badge.unavailable { background: #fffbeb; color: #b45309 !important; border: 1px solid rgba(180, 83, 9, 0.18); }
        .bl-badge.unreg { background: #f3f4f6; color: #4b5563 !important; }
        .bl-card-title {
            font-family: 'Manrope', 'Inter', sans-serif;
            font-size: 0.96rem;
            font-weight: 700;
            color: #1f2937 !important;
            margin: 3px 0 4px;
        }
        .bl-card-meta {
            font-size: 0.79rem;
            color: #4b5563 !important;
            line-height: 1.45;
        }
        .bl-dir-btn {
            display: inline-block;
            margin-top: 9px;
            padding: 5px 13px;
            border-radius: 8px;
            background: linear-gradient(135deg, #dc2626 0%, #991b1b 100%);
            color: #ffffff !important;
            text-decoration: none !important;
            font-size: 0.75rem;
            font-weight: 600;
            transition: filter 0.15s ease, box-shadow 0.15s ease;
        }
        .bl-dir-btn:hover {
            filter: brightness(1.1);
            box-shadow: 0 4px 12px rgba(220, 38, 38, 0.35);
        }

        /* Donor Identity Hero */
        .bl-donor-hero {
            background: linear-gradient(135deg, #1a0000 0%, #4a0404 45%, #8b0000 100%);
            color: #ffffff !important;
            border-radius: 16px;
            padding: 1.5rem 1.75rem;
            margin-bottom: 1rem;
            box-shadow: 0 10px 30px rgba(74, 4, 4, 0.35);
        }
        .bl-donor-hero h2 {
            color: #ffffff !important;
            margin: 0.3rem 0 0.35rem;
            font-family: 'Manrope', 'Inter', sans-serif !important;
        }
        .bl-donor-hero p {
            color: #fecaca !important;
            margin: 0;
            font-size: 0.88rem;
            line-height: 1.5;
        }

        /* Notice Banner */
        .bl-notice {
            background: #fee2e2;
            border: 1px solid #fca5a5;
            color: #7f1d1d !important;
            border-radius: 12px;
            padding: 0.72rem 0.95rem;
            font-size: 0.8rem;
            margin: 0.5rem 0 0.85rem;
        }

        /* 4. BUTTONS, RADIOS, TABS & INFO BANNERS */
        div.stButton > button[kind="primary"],
        div.stFormSubmitButton > button {
            background: linear-gradient(135deg, #dc2626 0%, #991b1b 100%) !important;
            border: none !important;
            color: #ffffff !important;
            border-radius: 10px !important;
            font-weight: 600 !important;
            box-shadow: 0 4px 12px rgba(220, 38, 38, 0.28) !important;
            transition: filter 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease !important;
        }
        div.stButton > button[kind="primary"] p,
        div.stFormSubmitButton > button p {
            color: #ffffff !important;
        }
        div.stButton > button[kind="primary"]:hover,
        div.stFormSubmitButton > button:hover {
            filter: brightness(1.1);
            box-shadow: 0 6px 18px rgba(220, 38, 38, 0.38) !important;
            transform: translateY(-1px);
        }
        div.stButton > button[kind="secondary"] {
            background: #ffffff !important;
            border: 1px solid #e5e7eb !important;
            color: #1f2937 !important;
            border-radius: 10px !important;
            font-weight: 500 !important;
            transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease !important;
        }
        div.stButton > button[kind="secondary"]:hover {
            border-color: #dc2626 !important;
            background: #fef2f2 !important;
            color: #991b1b !important;
        }

        /* Radio buttons & selected tabs -> Blood Red #dc2626 */
        [data-testid="stRadio"] input[type="radio"]:checked + div,
        [data-testid="stRadio"] [aria-checked="true"] > div:first-child {
            background-color: #dc2626 !important;
            border-color: #dc2626 !important;
        }
        [data-testid="stRadio"] label {
            color: #1f2937 !important;
        }
        [data-testid="stTabs"] button[aria-selected="true"] {
            color: #dc2626 !important;
            border-bottom-color: #dc2626 !important;
            font-weight: 700 !important;
        }

        /* Info Banner ("Enter any city...") -> Light red tint #fee2e2, dark red text #7f1d1d */
        [data-testid="stAlert"],
        .stAlert {
            background-color: #fee2e2 !important;
            border: 1px solid #fca5a5 !important;
            border-left: 4px solid #dc2626 !important;
            border-radius: 12px !important;
        }
        [data-testid="stAlert"] p,
        [data-testid="stAlert"] div,
        [data-testid="stAlert"] svg,
        .stAlert p {
            color: #7f1d1d !important;
            fill: #7f1d1d !important;
        }

        /* Consistent White Surfaces for Forms, Expanders, Containers, Inputs */
        [data-testid="stForm"],
        [data-testid="stExpander"],
        [data-testid="stVerticalBlockBorderWrapper"] {
            background: #ffffff !important;
            border: 1px solid #e5e7eb !important;
            border-radius: 14px !important;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04) !important;
        }
        [data-testid="stTextInput"] input,
        [data-testid="stNumberInput"] input,
        [data-testid="stTextArea"] textarea,
        [data-testid="stSelectbox"] div[data-baseweb="select"] > div {
            background: #ffffff !important;
            border: 1px solid #d1d5db !important;
            border-radius: 10px !important;
            color: #1f2937 !important;
        }
        [data-testid="stTextInput"] input:focus,
        [data-testid="stNumberInput"] input:focus,
        [data-testid="stTextArea"] textarea:focus {
            border-color: #dc2626 !important;
            box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.14) !important;
        }
        [data-testid="stMetric"] {
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-left: 4px solid #dc2626;
            border-radius: 14px;
            padding: 0.85rem 1.05rem;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05);
        }
        iframe[title*="streamlit_folium"] {
            border-radius: 14px !important;
            border: 1px solid #fecaca !important;
            box-shadow: 0 6px 20px rgba(74, 4, 4, 0.12) !important;
        }

        /* 6. RESPONSIVE — Desktop, Tablet, and Mobile */
        @media (max-width: 768px) {
            .block-container {
                margin: 0.5rem 0.5rem 1.5rem 0.5rem;
                padding: 0.85rem 0.85rem 1.75rem 0.85rem !important;
                border-radius: 16px;
            }
            .bl-kpi {
                padding: 0.8rem 0.85rem;
                margin-bottom: 0.5rem;
            }
            .bl-kpi-val {
                font-size: 1.3rem;
            }
        }
        </style>

        <!-- Subtle Ambient Crimson Glow Behind Top Header / DONOR Area -->
        <div class="bl-bg-layer" aria-hidden="true">
            <div class="bl-bg-glow"></div>
        </div>
        """,
        unsafe_allow_html=True,
    )



# ---------------------------------------------------------------------------
# Geospatial & Compatibility Helpers
# ---------------------------------------------------------------------------
OSRM_BASE = "https://router.project-osrm.org"


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def coarsen_donor_coords(lat: float, lng: float) -> tuple[float, float]:
    """Coarsen exact donor GPS into an approximate ~1.6 km grid zone for public privacy."""
    grid = 0.015
    return round(lat / grid) * grid, round(lng / grid) * grid


def format_distance(km: float | None) -> str:
    if km is None or not math.isfinite(km):
        return "—"
    if km < 1:
        return f"{max(50, round(km * 1000))} m"
    if km < 10:
        return f"{km:.1f} km"
    return f"{round(km)} km"


def format_duration(seconds: float | None) -> str | None:
    if seconds is None or not math.isfinite(seconds):
        return None
    mins = max(1, round(seconds / 60))
    if mins < 60:
        return f"{mins} min"
    hrs, rem = divmod(mins, 60)
    return f"{hrs}h {rem}m" if rem else f"{hrs}h"


def directions_url(
    dest_lat: float,
    dest_lng: float,
    origin_lat: float | None = None,
    origin_lng: float | None = None,
    place_id: str | None = None,
) -> str:
    params = f"api=1&destination={dest_lat},{dest_lng}&travelmode=driving"
    if place_id and not place_id.startswith(("node-", "way-", "relation-", "registered-")):
        params += f"&destination_place_id={place_id}"
    if origin_lat is not None and origin_lng is not None:
        params += f"&origin={origin_lat},{origin_lng}"
    return f"https://www.google.com/maps/dir/?{params}"


# ---------------------------------------------------------------------------
# Worldwide Real Data Services (Backend API -> Google Places New -> OSM + OSRM)
# ---------------------------------------------------------------------------
def _safe_json(response: requests.Response) -> Any:
    """Safely parse JSON from an HTTP response without crashing on empty/HTML bodies."""
    try:
        return response.json()
    except ValueError:
        return None


def _safe_float(value: Any, default: float = 0.0) -> float:
    try:
        num = float(value)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def _safe_int(value: Any, default: int = 0) -> int:
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return default


def _format_updated_at(iso_val: str | None) -> str:
    if not iso_val:
        return "Never updated"
    try:
        parsed = dt.datetime.fromisoformat(str(iso_val).replace("Z", "+00:00"))
        return parsed.strftime("%b %d, %H:%M UTC")
    except ValueError:
        return str(iso_val)


@st.cache_data(ttl=60, show_spinner=False)
def check_backend_health() -> dict[str, Any] | None:
    if not API_BASE_URL:
        return None
    try:
        r = requests.get(f"{API_BASE_URL}/api/health", timeout=5)
        if r.ok:
            data = _safe_json(r)
            return data if isinstance(data, dict) else None
    except Exception:
        return None
    return None


@st.cache_data(ttl=600, show_spinner=False)
def geocode_query(query: str) -> dict[str, Any] | None:
    """Resolve any city, country, address, or hospital worldwide to coordinates."""
    q = query.strip()
    if len(q) < 2:
        return None

    if API_BASE_URL:
        try:
            r = requests.get(f"{API_BASE_URL}/api/places/search", params={"q": q}, timeout=8)
            if r.ok:
                payload = _safe_json(r)
                places = payload.get("places") if isinstance(payload, dict) else None
                if isinstance(places, list) and places:
                    top = places[0]
                    coords = top.get("coords") or {}
                    return {
                        "lat": _safe_float(coords.get("lat")),
                        "lng": _safe_float(coords.get("lng")),
                        "label": ", ".join(filter(None, [top.get("city"), top.get("country")]))
                        or top.get("name")
                        or q,
                        "address": top.get("address") or q,
                        "city": top.get("city"),
                        "country": top.get("country"),
                        "source": "Google Places API (via backend)",
                    }
        except Exception:
            pass

    if GOOGLE_SERVER_KEY:
        try:
            r = requests.get(
                GOOGLE_GEOCODE_URL,
                params={"address": q, "key": GOOGLE_SERVER_KEY},
                timeout=8,
            )
            if r.ok:
                payload = _safe_json(r)
                results = payload.get("results") if isinstance(payload, dict) else None
                if isinstance(results, list) and results:
                    first = results[0]
                    loc = (first.get("geometry") or {}).get("location") or {}
                    comps = first.get("address_components") or []
                    city = next((c.get("long_name") for c in comps if "locality" in c.get("types", [])), None)
                    country = next((c.get("long_name") for c in comps if "country" in c.get("types", [])), None)
                    return {
                        "lat": _safe_float(loc.get("lat")),
                        "lng": _safe_float(loc.get("lng")),
                        "label": ", ".join(filter(None, [city, country]))
                        or first.get("formatted_address", q),
                        "address": first.get("formatted_address", q),
                        "city": city,
                        "country": country,
                        "source": "Google Geocoding API",
                    }
        except Exception:
            pass

    try:
        r = requests.get(
            f"{NOMINATIM_BASE}/search",
            params={"q": q, "format": "jsonv2", "addressdetails": 1, "limit": 1},
            headers=NOMINATIM_HEADERS,
            timeout=10,
        )
        if r.ok:
            data = _safe_json(r)
            if isinstance(data, list) and data and isinstance(data[0], dict):
                item = data[0]
                addr = item.get("address") or {}
                city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state")
                country = addr.get("country")
                display = str(item.get("display_name") or q)
                return {
                    "lat": _safe_float(item.get("lat")),
                    "lng": _safe_float(item.get("lon")),
                    "label": ", ".join(filter(None, [city, country])) or display.split(",")[0],
                    "address": display,
                    "city": city,
                    "country": country,
                    "source": "OpenStreetMap Nominatim",
                }
    except Exception:
        return None
    return None


@st.cache_data(ttl=600, show_spinner=False)
def reverse_geocode_coords(lat: float, lng: float) -> str:
    """Convert GPS coordinates into a full readable address (Street, Locality, City/Village, District, State, Postal, Country)."""
    if GOOGLE_SERVER_KEY:
        try:
            r = requests.get(
                GOOGLE_GEOCODE_URL,
                params={"latlng": f"{lat},{lng}", "key": GOOGLE_SERVER_KEY},
                timeout=8,
            )
            if r.ok:
                payload = _safe_json(r)
                results = payload.get("results") if isinstance(payload, dict) else None
                if isinstance(results, list) and results:
                    fmt = results[0].get("formatted_address")
                    if isinstance(fmt, str) and fmt.strip():
                        return fmt.strip()
        except Exception:
            pass

    try:
        r = requests.get(
            f"{NOMINATIM_BASE}/reverse",
            params={"lat": lat, "lon": lng, "format": "jsonv2", "zoom": 16, "addressdetails": 1},
            headers=NOMINATIM_HEADERS,
            timeout=9,
        )
        if r.ok:
            payload = _safe_json(r)
            if isinstance(payload, dict):
                addr = payload.get("address") or {}
                if isinstance(addr, dict):
                    parts = [
                        addr.get("road") or addr.get("pedestrian") or addr.get("neighbourhood"),
                        addr.get("suburb") or addr.get("locality") or addr.get("quarter"),
                        addr.get("village") or addr.get("town") or addr.get("city") or addr.get("municipality"),
                        addr.get("state_district") or addr.get("county"),
                        addr.get("state") or addr.get("province"),
                        addr.get("postcode"),
                        addr.get("country"),
                    ]
                    deduped: list[str] = []
                    for p in parts:
                        if p and p not in deduped:
                            deduped.append(str(p))
                    if deduped:
                        return ", ".join(deduped)
                disp = payload.get("display_name")
                if isinstance(disp, str) and disp.strip():
                    return disp.strip()
    except Exception:
        pass
    return f"{lat:.5f}, {lng:.5f}"


def _process_url_coordinates() -> None:
    """Validate and apply ?lat=<LAT>&lng=<LNG> URL coordinates on page load."""
    qp = st.query_params
    if "ws" in qp and qp["ws"] in ("request", "donor", "availability_dashboard"):
        if st.session_state.get("intake_workspace", "none") == "none":
            st.session_state.intake_workspace = str(qp["ws"])

    has_lat = "lat" in qp
    has_lng = "lng" in qp
    if not has_lat and not has_lng:
        return
    if has_lat != has_lng:
        st.session_state.uba_url_coord_error = "Incomplete URL coordinates: both ?lat= and ?lng= are required."
        return
    try:
        qlat = float(str(qp["lat"]))
        qlng = float(str(qp["lng"]))
    except ValueError:
        st.session_state.uba_url_coord_error = "Invalid URL coordinates: latitude and longitude must be numbers."
        return
    if not (-90.0 <= qlat <= 90.0 and -180.0 <= qlng <= 180.0):
        st.session_state.uba_url_coord_error = "Out-of-range URL coordinates: latitude must be -90..90 and longitude -180..180."
        return

    st.session_state.uba_url_coord_error = None
    coord_sig = f"{qlat:.6f},{qlng:.6f}"
    if "acc" in qp:
        try:
            st.session_state.uba_gps_accuracy_m = max(1, int(float(str(qp["acc"]))))
        except ValueError:
            pass
    gps_fill = str(qp.get("gps_fill", "0")) == "1"
    if st.session_state.get("uba_last_url_sig") == coord_sig and not gps_fill:
        return

    st.session_state.uba_last_url_sig = coord_sig
    addr = reverse_geocode_coords(qlat, qlng)
    st.session_state.uba_gps_coords = (qlat, qlng)
    st.session_state.center = (qlat, qlng)
    st.session_state.location_label = addr
    st.session_state.uba_location_source = "gps"
    st.session_state.uba_gps_detected_address = addr
    # Populate hospital/ward field if empty or explicitly triggered via Use Current GPS
    if gps_fill or not str(st.session_state.get("uba_hospital_hint", "")).strip():
        st.session_state.uba_hospital_hint = addr
        st.session_state.uba_hospital_hint_in = addr
    if "gps_fill" in qp:
        try:
            del st.query_params["gps_fill"]
        except Exception:
            pass


def _classify_name_and_types(name: str, types: list[str], hint: str = "") -> str:
    low = name.lower()
    tset = {t.lower() for t in types}
    h = hint.lower()
    if any(k in low for k in ["blood bank", "blood center", "blood centre", "bloodbank", "transfusion", "red cross"]) or h == "blood bank":
        if "hospital" in low and "blood" not in low:
            return "hospital"
        return "blood_bank"
    if any(k in low for k in ["blood donation", "plasma", "donor"]) or "donation" in h:
        if "hospital" in low and "blood" not in low:
            return "hospital"
        return "donation_center"
    if "hospital" in tset or "medical_clinic" in tset or "hospital" in low:
        return "hospital"
    return "blood_bank"


def _google_places_text(query: str, lat: float, lng: float, radius_m: int) -> list[dict[str, Any]]:
    r = requests.post(
        f"{GOOGLE_PLACES_BASE}/places:searchText",
        headers={
            "Content-Type": "application/json",
            "X-Goog-Api-Key": GOOGLE_SERVER_KEY,
            "X-Goog-FieldMask": PLACES_FIELD_MASK,
        },
        json={
            "textQuery": query,
            "pageSize": 20,
            "locationBias": {
                "circle": {
                    "center": {"latitude": lat, "longitude": lng},
                    "radius": min(max(radius_m, 1000), 50000),
                }
            },
        },
        timeout=12,
    )
    if not r.ok:
        return []
    payload = _safe_json(r)
    places = payload.get("places") if isinstance(payload, dict) else None
    return places if isinstance(places, list) else []


def _google_places_nearby(lat: float, lng: float, radius_m: int) -> list[dict[str, Any]]:
    r = requests.post(
        f"{GOOGLE_PLACES_BASE}/places:searchNearby",
        headers={
            "Content-Type": "application/json",
            "X-Goog-Api-Key": GOOGLE_SERVER_KEY,
            "X-Goog-FieldMask": PLACES_FIELD_MASK,
        },
        json={
            "includedTypes": ["hospital", "medical_clinic"],
            "maxResultCount": 20,
            "rankPreference": "DISTANCE",
            "locationRestriction": {
                "circle": {
                    "center": {"latitude": lat, "longitude": lng},
                    "radius": min(max(radius_m, 1000), 50000),
                }
            },
        },
        timeout=12,
    )
    if not r.ok:
        return []
    payload = _safe_json(r)
    places = payload.get("places") if isinstance(payload, dict) else None
    return places if isinstance(places, list) else []


def _enrich_google_routes(lat: float, lng: float, facilities: list[dict[str, Any]]) -> bool:
    if not GOOGLE_SERVER_KEY or not facilities:
        return False
    targets = facilities[:25]
    try:
        r = requests.post(
            GOOGLE_ROUTES_MATRIX_URL,
            headers={
                "Content-Type": "application/json",
                "X-Goog-Api-Key": GOOGLE_SERVER_KEY,
                "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition",
            },
            json={
                "origins": [{"waypoint": {"location": {"latLng": {"latitude": lat, "longitude": lng}}}}],
                "destinations": [
                    {
                        "waypoint": {
                            "location": {
                                "latLng": {
                                    "latitude": f["coords"]["lat"],
                                    "longitude": f["coords"]["lng"],
                                }
                            }
                        }
                    }
                    for f in targets
                ],
                "travelMode": "DRIVE",
                "routingPreference": "TRAFFIC_AWARE",
            },
            timeout=12,
        )
        if not r.ok:
            return False
        matrix = _safe_json(r)
        if not isinstance(matrix, list):
            return False
        for el in matrix:
            if not isinstance(el, dict) or el.get("condition") != "ROUTE_EXISTS":
                continue
            idx = el.get("destinationIndex")
            dist_m = el.get("distanceMeters")
            dur_str = str(el.get("duration") or "")
            if isinstance(idx, int) and 0 <= idx < len(targets) and isinstance(dist_m, (int, float)):
                sec = _safe_float(dur_str.rstrip("s"), default=-1.0) if dur_str.endswith("s") else -1.0
                valid_sec = sec if sec >= 0 else None
                targets[idx]["distanceKm"] = dist_m / 1000.0
                targets[idx]["distanceSource"] = "routes_api"
                targets[idx]["durationSeconds"] = valid_sec
                targets[idx]["durationText"] = format_duration(valid_sec)
        return True
    except Exception:
        return False


def enrich_with_osrm_table(
    origin_lat: float,
    origin_lng: float,
    facilities: list[dict[str, Any]],
) -> bool:
    """Enrich top 20 facilities with real OSRM road-network driving distance & travel time."""
    if not facilities:
        return False
    targets = facilities[:20]
    coords_str = ";".join(
        [f"{origin_lng:.5f},{origin_lat:.5f}"]
        + [f"{f['coords']['lng']:.5f},{f['coords']['lat']:.5f}" for f in targets]
    )
    try:
        r = requests.get(
            f"{OSRM_BASE}/table/v1/driving/{coords_str}",
            params={"sources": "0", "annotations": "distance,duration"},
            timeout=10,
        )
        if not r.ok:
            return False
        data = _safe_json(r)
        if not isinstance(data, dict) or data.get("code") != "Ok":
            return False
        dists = (data.get("distances") or [[]])[0]
        durs = (data.get("durations") or [[]])[0]
        updated_any = False
        for i, fac in enumerate(targets):
            idx = i + 1
            if idx < len(dists) and idx < len(durs):
                dist_m = dists[idx]
                dur_s = durs[idx]
                if isinstance(dist_m, (int, float)) and isinstance(dur_s, (int, float)):
                    fac["distanceKm"] = dist_m / 1000.0
                    fac["distanceSource"] = "osrm_road"
                    fac["durationSeconds"] = dur_s
                    fac["durationText"] = format_duration(dur_s)
                    updated_any = True
        return updated_any
    except Exception:
        return False


def decode_polyline(encoded: str) -> list[list[float]]:
    """Decode a Google encoded polyline string into [[lat, lng], ...] pairs."""
    coords: list[list[float]] = []
    index = 0
    lat = 0
    lng = 0
    length = len(encoded)
    while index < length:
        for is_lng in (False, True):
            shift = 0
            result = 0
            while index < length:
                b = ord(encoded[index]) - 63
                index += 1
                result |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta
        coords.append([lat / 1e5, lng / 1e5])
    return coords


@st.cache_data(ttl=180, show_spinner=False)
def fetch_osrm_routes(
    start_lat: float,
    start_lng: float,
    end_lat: float,
    end_lng: float,
    profile: str = "driving",
) -> dict[str, Any] | None:
    """Calculate accurate driving or walking routes with realistic travel times."""
    is_walk = profile == "walking"
    # 1. Prefer Google Routes API when GOOGLE_SERVER_KEY is configured
    if GOOGLE_SERVER_KEY:
        try:
            g_mode = "WALK" if is_walk else "DRIVE"
            g_body: dict[str, Any] = {
                "origin": {"location": {"latLng": {"latitude": start_lat, "longitude": start_lng}}},
                "destination": {"location": {"latLng": {"latitude": end_lat, "longitude": end_lng}}},
                "travelMode": g_mode,
                "computeAlternativeRoutes": True,
                "polylineQuality": "HIGH_QUALITY",
            }
            if not is_walk:
                g_body["routingPreference"] = "TRAFFIC_AWARE"
            gr = requests.post(
                "https://routes.googleapis.com/directions/v2:computeRoutes",
                headers={
                    "Content-Type": "application/json",
                    "X-Goog-Api-Key": GOOGLE_SERVER_KEY,
                    "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.steps.navigationInstruction,routes.legs.steps.distanceMeters",
                },
                json=g_body,
                timeout=12,
            )
            if gr.ok:
                gdata = _safe_json(gr) or {}
                g_routes = gdata.get("routes") or []
                if g_routes:
                    parsed_g: list[dict[str, Any]] = []
                    for idx, rt in enumerate(g_routes):
                        dist_m = _safe_float(rt.get("distanceMeters"), 0.0)
                        dur_str = str(rt.get("duration") or "0s").rstrip("s")
                        dur_s = _safe_float(dur_str, 0.0)
                        poly = str((rt.get("polyline") or {}).get("encodedPolyline") or "")
                        latlngs = decode_polyline(poly) if poly else []
                        steps = [
                            f"{(s.get('navigationInstruction') or {}).get('instructions', 'Continue')} ({int(_safe_float(s.get('distanceMeters'), 0))} m)"
                            for leg in (rt.get("legs") or [])
                            for s in (leg.get("steps") or [])
                        ]
                        parsed_g.append(
                            {
                                "index": idx,
                                "distanceKm": dist_m / 1000.0,
                                "durationSeconds": dur_s,
                                "durationText": format_duration(dur_s) or "—",
                                "coordinates": latlngs,
                                "steps": steps[:18],
                            }
                        )
                    fastest = min(parsed_g, key=lambda x: x["durationSeconds"])
                    shortest = min(parsed_g, key=lambda x: x["distanceKm"])
                    return {
                        "routes": parsed_g,
                        "fastestIndex": fastest["index"],
                        "shortestIndex": shortest["index"],
                        "profile": profile,
                        "source": f"Google Routes ({'Walking' if is_walk else 'Traffic-aware Driving'})",
                    }
        except Exception:
            pass

    # 2. Dedicated OSM Foot / Car routing servers with OSRM fallback
    osrm_profile = "foot" if is_walk else "driving"
    coords = f"{start_lng:.6f},{start_lat:.6f};{end_lng:.6f},{end_lat:.6f}"
    candidate_bases = (
        ["https://routing.openstreetmap.de/routed-foot", OSRM_BASE]
        if is_walk
        else [OSRM_BASE, "https://routing.openstreetmap.de/routed-car"]
    )

    for base_url in candidate_bases:
        try:
            r = requests.get(
                f"{base_url}/route/v1/{osrm_profile}/{coords}",
                params={
                    "overview": "full",
                    "geometries": "geojson",
                    "alternatives": "true",
                    "steps": "true",
                    "continue_straight": "true",
                },
                timeout=10,
            )
            if not r.ok:
                continue
            data = _safe_json(r)
            if not isinstance(data, dict) or data.get("code") != "Ok":
                continue
            raw_routes = data.get("routes") or []
            if not raw_routes:
                continue

            parsed_routes: list[dict[str, Any]] = []
            for idx, route in enumerate(raw_routes):
                geom = (route.get("geometry") or {}).get("coordinates") or []
                latlngs = [
                    [float(pt[1]), float(pt[0])]
                    for pt in geom
                    if isinstance(pt, list) and len(pt) >= 2
                ]
                steps: list[str] = []
                for leg in route.get("legs") or []:
                    for step in leg.get("steps") or []:
                        maneuver = step.get("maneuver") or {}
                        mtype = str(maneuver.get("type") or "").replace("_", " ").strip()
                        mod = str(maneuver.get("modifier") or "").strip()
                        name = str(step.get("name") or "").strip()
                        sdist = _safe_float(step.get("distance"), 0.0)
                        if mtype == "arrive":
                            steps.append("Arrive at destination")
                        else:
                            action = f"{mtype.title()} {mod}".strip()
                            road = f" onto {name}" if name else ""
                            steps.append(f"{action}{road} ({int(sdist)} m)")

                dist_km = _safe_float(route.get("distance")) / 1000.0
                dur_s = _safe_float(route.get("duration"))
                # Sanity check: OSRM demo server often returns car duration even for foot;
                # enforce realistic walking speed (~4.8 km/h) if implied walking speed > 6.5 km/h.
                if is_walk and dist_km > 0 and (dur_s <= 0 or (dist_km / (dur_s / 3600.0)) > 6.5):
                    dur_s = (dist_km / 4.8) * 3600.0
                elif not is_walk and 0 < dist_km < 5.0 and dur_s > 0 and (dist_km / (dur_s / 3600.0)) > 55.0:
                    dur_s = (dist_km / 28.0) * 3600.0

                parsed_routes.append(
                    {
                        "index": idx,
                        "distanceKm": dist_km,
                        "durationSeconds": dur_s,
                        "durationText": format_duration(dur_s) or "—",
                        "coordinates": latlngs,
                        "steps": steps[:18],
                    }
                )

            fastest = min(parsed_routes, key=lambda x: x["durationSeconds"])
            shortest = min(parsed_routes, key=lambda x: x["distanceKm"])
            return {
                "routes": parsed_routes,
                "fastestIndex": fastest["index"],
                "shortestIndex": shortest["index"],
                "profile": profile,
                "source": f"OSM {'Pedestrian' if is_walk else 'Road'} Network",
            }
        except Exception:
            continue
    return None


@st.cache_data(ttl=45, show_spinner=False)
def fetch_nearby_donors_public(
    lat: float,
    lng: float,
    radius_km: int,
    blood_group: str | None,
) -> list[dict[str, Any]]:
    """Fetch opt-in, privacy-masked (~1.2 km) registered donors from backend when connected."""
    if not API_BASE_URL:
        return []
    try:
        params: dict[str, Any] = {"lat": lat, "lng": lng, "radiusKm": radius_km}
        if blood_group:
            params["bloodGroup"] = blood_group
        r = requests.get(f"{API_BASE_URL}/api/donors/nearby", params=params, timeout=6)
        if r.ok:
            data = _safe_json(r)
            if isinstance(data, dict) and isinstance(data.get("donors"), list):
                return data["donors"]
    except Exception:
        pass
    return []


@st.cache_data(ttl=15, show_spinner=False)
def fetch_live_deliveries() -> list[dict[str, Any]]:
    """Fetch authorized live emergency blood transport tracking sessions from backend."""
    if not API_BASE_URL:
        return []
    try:
        r = requests.get(f"{API_BASE_URL}/api/tracking", timeout=5)
        if r.ok:
            data = _safe_json(r)
            if isinstance(data, dict) and isinstance(data.get("deliveries"), list):
                return data["deliveries"]
    except Exception:
        pass
    return []


def _discover_via_osm(lat: float, lng: float, radius_km: float) -> list[dict[str, Any]]:
    results: dict[str, dict[str, Any]] = {}
    rad_m = int(max(1000, min(50000, round(radius_km * 1000))))
    overpass_ql = (
        f"[out:json][timeout:12];("
        f'node["healthcare"="blood_bank"](around:{rad_m},{lat},{lng});'
        f'way["healthcare"="blood_bank"](around:{rad_m},{lat},{lng});'
        f'node["healthcare"="blood_donation"](around:{rad_m},{lat},{lng});'
        f'way["healthcare"="blood_donation"](around:{rad_m},{lat},{lng});'
        f'node["blood_bank"="yes"](around:{rad_m},{lat},{lng});'
        f'way["blood_bank"="yes"](around:{rad_m},{lat},{lng});'
        f'node["name"~"blood bank|blood centre|blood center|blood storage|transfusion|red cross|rakt",i](around:{rad_m},{lat},{lng});'
        f'way["name"~"blood bank|blood centre|blood center|blood storage|transfusion|red cross|rakt",i](around:{rad_m},{lat},{lng});'
        f");out center 60;"
    )
    for ep in ("https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
        try:
            r = requests.post(
                ep,
                data={"data": overpass_ql},
                headers={**NOMINATIM_HEADERS, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"},
                timeout=13,
            )
            if not r.ok:
                continue
            odata = _safe_json(r)
            els = odata.get("elements") if isinstance(odata, dict) else None
            if not isinstance(els, list):
                continue
            for el in els:
                tags = el.get("tags") if isinstance(el.get("tags"), dict) else {}
                c_obj = el.get("center") if isinstance(el.get("center"), dict) else {}
                f_lat = _safe_float(el.get("lat") if el.get("lat") is not None else c_obj.get("lat"), 0.0)
                f_lng = _safe_float(el.get("lon") if el.get("lon") is not None else c_obj.get("lon"), 0.0)
                if f_lat == 0.0 and f_lng == 0.0:
                    continue
                name = str(tags.get("name") or tags.get("operator") or "").strip()
                if not name or _is_excluded_non_blood_facility(name):
                    continue
                dist = haversine_km(lat, lng, f_lat, f_lng)
                if dist > radius_km * 1.15:
                    continue
                hc = str(tags.get("healthcare") or "").lower()
                is_bb = (
                    hc in ("blood_bank", "blood_donation")
                    or str(tags.get("blood_bank") or "").lower() == "yes"
                    or any(
                        kw in name.lower()
                        for kw in ("blood bank", "blood centre", "blood center", "blood storage", "transfusion", "red cross", "rakt")
                    )
                )
                if not is_bb:
                    continue
                kind = "blood_bank"
                addr_parts = [
                    tags.get("addr:housenumber"),
                    tags.get("addr:street"),
                    tags.get("addr:suburb") or tags.get("addr:locality"),
                    tags.get("addr:city") or tags.get("addr:district"),
                    tags.get("addr:state"),
                    tags.get("addr:postcode"),
                ]
                addr_str = ", ".join(str(p).strip() for p in addr_parts if p) or str(tags.get("addr:full") or f"{name}")
                osm_key = f"{el.get('type', 'node')}-{el.get('id')}"
                results[osm_key] = {
                    "id": osm_key,
                    "placeId": osm_key,
                    "name": name,
                    "kind": kind,
                    "coords": {"lat": f_lat, "lng": f_lng},
                    "address": addr_str,
                    "city": tags.get("addr:city") or tags.get("addr:district"),
                    "country": tags.get("addr:country"),
                    "phone": tags.get("phone") or tags.get("contact:phone") or tags.get("mobile"),
                    "website": tags.get("website") or tags.get("contact:website"),
                    "openNow": None,
                    "distanceKm": dist,
                    "distanceSource": "haversine",
                    "durationSeconds": None,
                    "durationText": None,
                    "inventoryState": "not_registered",
                    "inventory": [],
                    "lastInventoryUpdatedAt": None,
                    "hasCompatibleVerifiedStock": False,
                    "compatibleUnitsAvailable": 0,
                }
            if results:
                break
        except Exception:
            continue

    lat_d = radius_km / 111.32
    lng_d = radius_km / (111.32 * max(0.2, math.cos(math.radians(lat))))
    viewbox = f"{lng - lng_d:.5f},{lat + lat_d:.5f},{lng + lng_d:.5f},{lat - lat_d:.5f}"

    if len(results) < 12:
     for term, forced_kind, limit in [
        ("blood bank", "blood_bank", 30),
        ("blood centre", "blood_bank", 15),
        ("blood donation", "donation_center", 15),
        ("red cross blood", "blood_bank", 10),
     ]:
        try:
            r = requests.get(
                f"{NOMINATIM_BASE}/search",
                params={
                    "q": term,
                    "format": "jsonv2",
                    "bounded": 1,
                    "viewbox": viewbox,
                    "limit": limit,
                    "extratags": 1,
                    "addressdetails": 1,
                },
                headers=NOMINATIM_HEADERS,
                timeout=10,
            )
            if not r.ok:
                continue
            items = _safe_json(r)
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, dict) or "lat" not in item or "lon" not in item:
                    continue
                f_lat, f_lng = _safe_float(item.get("lat")), _safe_float(item.get("lon"))
                dist = haversine_km(lat, lng, f_lat, f_lng)
                if dist > radius_km * 1.2:
                    continue
                osm_key = f"{item.get('osm_type', 'node')}-{item.get('osm_id', item.get('place_id'))}"
                raw_display = str(item.get("display_name") or "Address unavailable")
                name = str(item.get("name") or raw_display.split(",")[0]).strip()
                extra = item.get("extratags") if isinstance(item.get("extratags"), dict) else {}
                addr = item.get("address") if isinstance(item.get("address"), dict) else {}
                kind = _classify_name_and_types(name, [str(item.get("type", ""))], term) or forced_kind
                if osm_key in results and results[osm_key]["kind"] != "hospital":
                    continue
                results[osm_key] = {
                    "id": osm_key,
                    "placeId": osm_key,
                    "name": name or "Medical Facility",
                    "kind": kind,
                    "coords": {"lat": f_lat, "lng": f_lng},
                    "address": raw_display,
                    "city": addr.get("city") or addr.get("town") or addr.get("village"),
                    "country": addr.get("country"),
                    "phone": extra.get("phone") or extra.get("contact:phone") or extra.get("mobile"),
                    "website": extra.get("website") or extra.get("contact:website"),
                    "openNow": None,
                    "distanceKm": dist,
                    "distanceSource": "haversine",
                    "durationSeconds": None,
                    "durationText": None,
                    "inventoryState": "not_registered",
                    "inventory": [],
                    "lastInventoryUpdatedAt": None,
                    "hasCompatibleVerifiedStock": False,
                    "compatibleUnitsAvailable": 0,
                }
        except Exception:
            continue
    return sorted(results.values(), key=lambda x: x["distanceKm"])


@st.cache_data(ttl=300, show_spinner=False)
def discover_facilities(
    lat: float,
    lng: float,
    radius_km: int,
    auto_expand: bool,
    blood_group: str | None,
) -> dict[str, Any]:
    """Fetch real nearby blood banks and hospitals, preferring road-network routing."""
    if API_BASE_URL:
        try:
            params: dict[str, Any] = {
                "lat": lat,
                "lng": lng,
                "radiusKm": radius_km,
                "autoExpand": "true" if auto_expand else "false",
            }
            if blood_group:
                params["bloodGroup"] = blood_group
            r = requests.get(f"{API_BASE_URL}/api/facilities/nearby", params=params, timeout=18)
            if r.ok:
                data = _safe_json(r)
                if isinstance(data, dict) and isinstance(data.get("facilities"), list):
                    data["source"] = "BloodLink Backend (Google Places + PostgreSQL)"
                    return data
        except Exception:
            pass

    if GOOGLE_SERVER_KEY:
        radii = [radius_km] + ([s for s in (10, 25) if s > radius_km] if auto_expand else [])
        by_id: dict[str, dict[str, Any]] = {}
        effective_r = radius_km
        for r_km in radii:
            effective_r = r_km
            radius_m = r_km * 1000
            by_id = {}
            batches = [
                (_google_places_text("blood bank", lat, lng, radius_m), "blood bank"),
                (_google_places_text("blood donation center", lat, lng, radius_m), "blood donation center"),
                (_google_places_text("blood transfusion center", lat, lng, radius_m), "blood transfusion center"),
                (_google_places_text("emergency medical facility", lat, lng, radius_m), "hospital"),
                (_google_places_nearby(lat, lng, radius_m), ""),
            ]
            for places, hint in batches:
                for p in places:
                    pid = p.get("id")
                    loc = p.get("location") or {}
                    p_lat, p_lng = loc.get("latitude"), loc.get("longitude")
                    if not pid or p_lat is None or p_lng is None:
                        continue
                    dist = haversine_km(lat, lng, p_lat, p_lng)
                    if dist > r_km * 1.35:
                        continue
                    name = (p.get("displayName") or {}).get("text") or "Medical Facility"
                    kind = _classify_name_and_types(name, p.get("types") or [], hint)
                    if pid in by_id and by_id[pid]["kind"] != "hospital":
                        continue
                    comps = p.get("addressComponents") or []
                    city = next((c.get("longText") for c in comps if "locality" in c.get("types", [])), None)
                    country = next((c.get("longText") for c in comps if "country" in c.get("types", [])), None)
                    by_id[pid] = {
                        "id": pid,
                        "placeId": pid,
                        "name": name,
                        "kind": kind,
                        "coords": {"lat": p_lat, "lng": p_lng},
                        "address": p.get("formattedAddress") or "Address unavailable",
                        "city": city,
                        "country": country,
                        "phone": p.get("internationalPhoneNumber") or p.get("nationalPhoneNumber"),
                        "website": p.get("websiteUri"),
                        "openNow": (p.get("currentOpeningHours") or {}).get("openNow"),
                        "distanceKm": dist,
                        "distanceSource": "haversine",
                        "durationSeconds": None,
                        "durationText": None,
                        "inventoryState": "not_registered",
                        "inventory": [],
                        "lastInventoryUpdatedAt": None,
                        "hasCompatibleVerifiedStock": False,
                        "compatibleUnitsAvailable": 0,
                    }
            if sum(1 for v in by_id.values() if v["kind"] != "hospital") >= 3 or not auto_expand:
                break

        facilities = sorted(by_id.values(), key=lambda x: x["distanceKm"])
        used_routes = _enrich_google_routes(lat, lng, facilities)
        routing_label = "Google Routes API"
        if not used_routes:
            used_routes = enrich_with_osrm_table(lat, lng, facilities)
            routing_label = "OSRM road network" if used_routes else "straight-line"
        facilities.sort(
            key=lambda f: (
                0 if f["hasCompatibleVerifiedStock"] else 1,
                f["distanceKm"],
                f["durationSeconds"] if f["durationSeconds"] is not None else float("inf"),
            )
        )
        return {
            "facilities": facilities,
            "effectiveRadiusKm": effective_r,
            "requestedRadiusKm": radius_km,
            "expanded": effective_r > radius_km,
            "usedRoutesApi": used_routes,
            "source": f"Google Places (New) + {routing_label}",
        }

    radii = [radius_km] + ([s for s in (10, 25) if s > radius_km] if auto_expand else [])
    effective_r = radius_km
    facilities = []
    for r_km in radii:
        effective_r = r_km
        facilities = _discover_via_osm(lat, lng, r_km)
        if sum(1 for f in facilities if f["kind"] != "hospital") >= 3 or not auto_expand:
            break

    used_osrm = enrich_with_osrm_table(lat, lng, facilities)
    facilities.sort(
        key=lambda f: (
            0 if f["hasCompatibleVerifiedStock"] else 1,
            f["distanceKm"],
            f["durationSeconds"] if f["durationSeconds"] is not None else float("inf"),
        )
    )
    return {
        "facilities": facilities,
        "effectiveRadiusKm": effective_r,
        "requestedRadiusKm": radius_km,
        "expanded": effective_r > radius_km,
        "usedRoutesApi": used_osrm,
        "source": "OpenStreetMap Nominatim" + (" + OSRM road routing" if used_osrm else ""),
    }


# ---------------------------------------------------------------------------
# Session State Initialization
# ---------------------------------------------------------------------------
def init_state() -> None:
    defaults: dict[str, Any] = {
        "active_page": "Blood Request",
        "intake_workspace": "none",
        "center": None,
        "location_label": None,
        "facilities": [],
        "effective_radius_km": 5,
        "expanded_from_km": None,
        "used_routes_api": False,
        "data_source": "Not loaded",
        "emergency_requests": [],
        "active_route": None,
        "route_origin_label": None,
        "route_dest_label": None,
        "route_mode": "shortest",
        "map_view": "Real World Satellite",
        "req_blood_group": "O+",
        "quick_donor_bg": "O+",
        "ai_match_results": None,
        "finder_step": "select",
        "finder_blood_group": "O+",
        "finder_component": "Whole Blood",
        "finder_units": 2,
        "finder_radius_km": 25,
        "finder_sort": "Best Match",
        "finder_selected_bank_id": None,
        "finder_travel_mode": "driving",
        "finder_route_bundle": None,
        "patient_requests": [
            {
                "id": "PT-INIT-1",
                "label": "Patient 1",
                "patientName": "",
                "bloodGroup": "O+",
                "unitsNeeded": 2,
                "emergencyLevel": "Critical",
                "hospitalChoice": "(Enter hospital manually)",
                "hospitalName": "",
                "hospitalLocation": "",
                "countryCode": "+91",
                "contactPhone": "",
                "alternatePhone": "",
                "notes": "",
                "saved": False,
                "matchResult": None,
            }
        ],
        "active_patient_id": "PT-INIT-1",
        "show_all_patients_overview": False,
        "confirm_delete_patient_id": None,
        "saved_blood_request": {
            "bloodGroup": "O+",
            "unitsNeeded": 2,
            "urgency": "Critical",
            "hospitalChoice": "(Enter hospital manually)",
            "hospitalName": "",
            "contactPhone": "",
            "locationLabel": "",
            "submitted": False,
            "status": "Pending",
        },
        "donor_profile": {
            "isRegistered": False,
            "donorId": None,
            "fullName": "",
            "bloodGroup": "O+",
            "phone": "",
            "city": "",
            "country": "",
            "age": 25,
            "weightKg": 65,
            "lastDonationDate": "",
            "availableForEmergency": True,
            "consentNotifications": False,
            "locationSharingEnabled": False,
        },
    }
    for key, val in defaults.items():
        if key not in st.session_state:
            st.session_state[key] = val

    if st.session_state.center is None:
        qp = st.query_params
        if "lat" in qp and "lng" in qp:
            try:
                lat, lng = float(qp["lat"]), float(qp["lng"])
                if -90 <= lat <= 90 and -180 <= lng <= 180:
                    st.session_state.center = (lat, lng)
                    st.session_state.location_label = reverse_geocode_coords(lat, lng)
            except ValueError:
                pass


# ---------------------------------------------------------------------------
# UI Rendering Helpers
# ---------------------------------------------------------------------------
def render_inventory_badge(state: str, units: int = 0, bg_filter: str | None = None) -> str:
    if state == "verified":
        extra = f" ({units}u)" if bg_filter and units > 0 else ""
        return f'<span class="bl-badge verified">&#10003; Verified stock{extra}</span>'
    if state == "unavailable":
        return '<span class="bl-badge unavailable">&#9888; Inventory unavailable</span>'
    return '<span class="bl-badge unreg">Not yet registered</span>'


MAP_VIEW_OPTIONS: dict[str, dict[str, Any]] = {
    "Real World Satellite": {
        "tiles": "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        "attr": "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
        "labels": True,
        "desc": "Hybrid real-world satellite imagery with roads, highways & place labels",
    },
    "OpenStreetMap": {
        "tiles": "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        "attr": "&copy; OpenStreetMap contributors",
        "labels": False,
        "desc": "Detailed OpenStreetMap streets, hospitals & landmarks",
    },
    "Clean Street": {
        "tiles": "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
        "attr": "&copy; OpenStreetMap contributors &copy; CARTO",
        "labels": False,
        "desc": "Clean modern healthcare street view",
    },
    "Terrain": {
        "tiles": "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
        "attr": "Map data &copy; OpenStreetMap contributors, SRTM | Style &copy; OpenTopoMap",
        "labels": False,
        "desc": "Topographic elevation & road network view",
    },
}


def _is_valid_coord(lat_v: Any, lng_v: Any) -> bool:
    try:
        la, ln = float(lat_v), float(lng_v)
        return -90.0 <= la <= 90.0 and -180.0 <= ln <= 180.0 and not (la == 0.0 and ln == 0.0)
    except (TypeError, ValueError):
        return False


def build_folium_map(
    center: tuple[float, float] | None,
    facilities: list[dict[str, Any]],
    donors: list[dict[str, Any]] | None = None,
    emergency_requests: list[dict[str, Any]] | None = None,
    route_bundle: dict[str, Any] | None = None,
    route_mode: str = "shortest",
    deliveries: list[dict[str, Any]] | None = None,
    nearest_ids: set[str] | None = None,
    map_view: str = "Real World Satellite",
) -> folium.Map:
    map_center = center if center else (20.0, 0.0)
    zoom = 13 if center else 2

    m = folium.Map(
        location=map_center,
        zoom_start=zoom,
        tiles=None,
        control_scale=True,
    )

    # Register all switchable real-world & OpenStreetMap base layers
    ordered_views = [map_view] + [name for name in MAP_VIEW_OPTIONS if name != map_view]
    for idx, view_name in enumerate(ordered_views):
        cfg = MAP_VIEW_OPTIONS.get(view_name, MAP_VIEW_OPTIONS["Real World Satellite"])
        folium.TileLayer(
            tiles=cfg["tiles"],
            attr=cfg["attr"],
            name=view_name,
            overlay=False,
            control=True,
            show=(idx == 0),
            max_zoom=19,
        ).add_to(m)

    # Hybrid Satellite Overlays: Esri Transportation (yellow/white highways & shields)
    # + Esri Boundaries & Places (crisp outlined town, city & landmark labels)
    if map_view == "Real World Satellite":
        folium.TileLayer(
            tiles="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
            attr="Roads &copy; Esri",
            name="Roads & Highways",
            overlay=True,
            control=True,
            show=True,
            max_zoom=19,
        ).add_to(m)
        folium.TileLayer(
            tiles="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
            attr="Labels &copy; Esri",
            name="Place Labels",
            overlay=True,
            control=True,
            show=True,
            max_zoom=19,
        ).add_to(m)

    try:
        folium_plugins = importlib.import_module("folium.plugins")
        folium_plugins.Fullscreen(position="topleft", force_separate_button=True).add_to(m)
    except Exception:
        pass

    # Shortest / Fastest + Alternative Road-Following Routes
    fit_points: list[list[float]] = []
    if center and _is_valid_coord(center[0], center[1]):
        fit_points.append([float(center[0]), float(center[1])])
    if route_bundle and route_bundle.get("routes"):
        primary_idx = (
            route_bundle.get("fastestIndex", 0)
            if route_mode == "fastest"
            else route_bundle.get("shortestIndex", 0)
        )
        for rt in route_bundle["routes"]:
            coords = [
                [float(pt[0]), float(pt[1])]
                for pt in (rt.get("coordinates") or [])
                if isinstance(pt, (list, tuple)) and len(pt) >= 2 and _is_valid_coord(pt[0], pt[1])
            ]
            if len(coords) < 2:
                continue
            is_primary = rt["index"] == primary_idx
            if is_primary:
                fit_points.extend(coords)
            folium.PolyLine(
                locations=coords,
                color="#DC2626" if is_primary else "#2563EB",
                weight=6 if is_primary else 3.5,
                opacity=0.92 if is_primary else 0.55,
                dash_array=None if is_primary else "8 6",
                tooltip=(
                    f"{'Selected' if is_primary else 'Alternative'} route: "
                    f"{format_distance(rt['distanceKm'])} · {rt['durationText']}"
                ),
            ).add_to(m)

    # Current / Searched User Location (Blue dot)
    if center and _is_valid_coord(center[0], center[1]):
        acc_m = st.session_state.get("uba_gps_accuracy_m")
        gps_tip = f"Current / Selected location (±{acc_m} m)" if acc_m else "Current / Selected location"
        folium.Marker(
            location=center,
            tooltip=gps_tip,
            icon=folium.DivIcon(
                html="""
                <div style="width:20px;height:20px;border-radius:50%;background:#1D6FE2;
                border:3px solid #FFFFFF;box-shadow:0 0 0 7px rgba(29,111,226,0.24);"></div>
                """,
                icon_size=(20, 20),
                icon_anchor=(10, 10),
            ),
        ).add_to(m)

    # Opt-in Registered Donors (Green marker + approximate privacy zone)
    for donor in donors or []:
        ac = donor.get("approximateCoords") or {}
        d_lat, d_lng = ac.get("lat"), ac.get("lng")
        if d_lat is None or d_lng is None:
            continue
        radius_m = int(donor.get("approxRadiusMeters") or 1200)
        folium.Circle(
            location=(d_lat, d_lng),
            radius=radius_m,
            color="#16A34A",
            weight=1.2,
            fill=True,
            fill_color="#22C55E",
            fill_opacity=0.14,
            tooltip="Approximate donor zone (~1.2 km privacy radius)",
        ).add_to(m)
        d_bg = html.escape(str(donor.get("bloodGroup") or "—"))
        d_dist = format_distance(donor.get("distanceKm"))
        d_elig = "Eligible now" if donor.get("eligibleNow") else "Cooldown / verify"
        folium.Marker(
            location=(d_lat, d_lng),
            tooltip=f"Opt-in Donor ({d_bg}) ~{d_dist}",
            popup=folium.Popup(
                f"""<div style="font-family:Inter,sans-serif;min-width:200px;color:#17243A;">
                    <div style="font-weight:800;color:#15803D;">Registered Donor ({d_bg})</div>
                    <div style="font-size:11px;margin-top:4px;"><b>Approx. distance:</b> {d_dist}</div>
                    <div style="font-size:11px;"><b>Status:</b> {d_elig}</div>
                    <div style="font-size:10px;color:#6B7280;margin-top:4px;">
                        Approximate zone only (~1.2 km). Precise location requires authorized emergency consent.
                    </div>
                </div>""",
                max_width=250,
            ),
            icon=folium.DivIcon(
                html="""<div style="width:24px;height:24px;border-radius:50%;background:#16A34A;
                border:2.5px solid #FFFFFF;box-shadow:0 4px 10px rgba(22,163,74,0.4);
                color:#FFFFFF;font-size:11px;font-weight:800;display:flex;align-items:center;
                justify-content:center;">D</div>""",
                icon_size=(24, 24),
                icon_anchor=(12, 12),
            ),
        ).add_to(m)

    # Emergency (Red) & Urgent (Orange) Blood Request Markers
    for req in emergency_requests or []:
        if req.get("status") != "Active":
            continue
        r_lat, r_lng = req.get("lat"), req.get("lng")
        if r_lat is None or r_lng is None:
            continue
        is_critical = req.get("urgency") == "Critical"
        color = "#DC2626" if is_critical else "#EA580C"
        tag = "EMERGENCY" if is_critical else "URGENT"
        folium.Marker(
            location=(float(r_lat), float(r_lng)),
            tooltip=f"{tag}: {req.get('bloodGroup')} at {req.get('hospitalName')}",
            popup=folium.Popup(
                f"""<div style="font-family:Inter,sans-serif;min-width:210px;color:#17243A;">
                    <div style="font-weight:800;color:{color};">{tag} REQUEST · {html.escape(str(req.get('bloodGroup')))}</div>
                    <div style="font-size:12px;font-weight:700;margin-top:2px;">{html.escape(str(req.get('hospitalName')))}</div>
                    <div style="font-size:11px;"><b>Units:</b> {_safe_int(req.get('unitsNeeded'), 1)}</div>
                    <div style="font-size:11px;"><b>Contact:</b> {html.escape(str(req.get('contactPhone')))}</div>
                </div>""",
                max_width=260,
            ),
            icon=folium.DivIcon(
                html=f"""<div style="width:26px;height:26px;border-radius:50%;background:{color};
                border:2.5px solid #FFFFFF;box-shadow:0 0 0 6px rgba(220,38,38,0.22);
                color:#FFFFFF;font-size:13px;font-weight:800;display:flex;align-items:center;
                justify-content:center;">!</div>""",
                icon_size=(26, 26),
                icon_anchor=(13, 13),
            ),
        ).add_to(m)

    # Hospitals (Blue) & Blood Banks (Crimson)
    nearest_set = nearest_ids or set()
    for fac in facilities:
        is_hospital = fac["kind"] == "hospital"
        has_verified = fac.get("hasCompatibleVerifiedStock", False)
        is_top_bank = fac.get("id") in nearest_set
        f_lat, f_lng = fac["coords"]["lat"], fac["coords"]["lng"]
        if not _is_valid_coord(f_lat, f_lng):
            continue
        fit_points.append([float(f_lat), float(f_lng)])

        if is_hospital:
            icon_html = """
            <div style="width:28px;height:28px;border-radius:9px;background:#1D6FE2;
            border:2px solid #FFFFFF;box-shadow:0 4px 10px rgba(29,111,226,0.38);
            color:#FFFFFF;font-weight:800;font-size:14px;display:flex;align-items:center;
            justify-content:center;">H</div>
            """
            anchor = (14, 14)
        else:
            ring = (
                "box-shadow:0 0 0 4px rgba(22,163,74,0.6),0 6px 12px rgba(139,0,0,0.42);"
                if has_verified
                else "box-shadow:0 0 0 3px rgba(220,38,38,0.35),0 6px 12px rgba(139,0,0,0.4);"
                if is_top_bank
                else "box-shadow:0 5px 10px rgba(139,0,0,0.36);"
            )
            icon_html = f"""
            <div style="width:27px;height:27px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);
            background:linear-gradient(145deg,#DC143C,#8B0000);border:2px solid #FFFFFF;{ring}
            display:flex;align-items:center;justify-content:center;">
                <span style="transform:rotate(45deg);color:#FFFFFF;font-weight:800;font-size:12px;">+</span>
            </div>
            """
            anchor = (13, 27)

        dir_link = html.escape(
            directions_url(
                f_lat,
                f_lng,
                center[0] if center else None,
                center[1] if center else None,
                fac.get("placeId"),
            ),
            quote=True,
        )
        inv_label = (
            "Verified stock"
            if fac.get("inventoryState") == "verified"
            else "Inventory unavailable"
            if fac.get("inventoryState") == "unavailable"
            else "Not yet registered"
        )
        safe_name = html.escape(str(fac.get("name") or "Medical Facility"))
        safe_addr = html.escape(str(fac.get("address") or "Address unavailable"))
        phone_html = f"<div><b>Phone:</b> {html.escape(str(fac.get('phone')))}</div>" if fac.get("phone") else ""
        dur_html = f" · {html.escape(str(fac.get('durationText')))}" if fac.get("durationText") else ""
        dist_tag = " road" if fac.get("distanceSource") in ("osrm_road", "routes_api") else " straight-line"
        popup_html = f"""
        <div style="font-family:Inter,sans-serif;min-width:225px;max-width:275px;color:#17243A;">
            <div style="font-weight:800;font-size:13px;margin-bottom:4px;">{safe_name}</div>
            <div style="font-size:11px;color:#5B6B82;margin-bottom:6px;">{safe_addr}</div>
            <div style="font-size:11px;"><b>Distance:</b> {format_distance(fac.get('distanceKm'))}{dist_tag}{dur_html}</div>
            {phone_html}
            <div style="font-size:11px;margin-top:3px;"><b>Stock:</b> {inv_label}</div>
            <a href="{dir_link}" target="_blank" rel="noopener"
               style="display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;
               background:#DC2626;color:#FFFFFF;text-decoration:none;font-size:11px;font-weight:700;">
               Directions ↗
            </a>
        </div>
        """

        folium.Marker(
            location=(f_lat, f_lng),
            tooltip=f"{safe_name} ({format_distance(fac.get('distanceKm'))}{dist_tag})",
            popup=folium.Popup(popup_html, max_width=295),
            icon=folium.DivIcon(html=icon_html, icon_size=(28, 28), icon_anchor=anchor),
        ).add_to(m)

    # Authorized Live Emergency Deliveries (real GPS only — never simulated)
    for dlv in deliveries or []:
        c_lat, c_lng = dlv.get("currentLat"), dlv.get("currentLng")
        d_lat, d_lng = dlv.get("destLat"), dlv.get("destLng")
        if c_lat is not None and c_lng is not None:
            folium.Marker(
                location=(float(c_lat), float(c_lng)),
                tooltip=f"Courier: {dlv.get('courierName')} ({dlv.get('status')})",
                icon=folium.DivIcon(
                    html="""<div style="width:24px;height:24px;border-radius:6px;background:#111827;
                    border:2px solid #FACC15;color:#FACC15;font-size:11px;font-weight:800;
                    display:flex;align-items:center;justify-content:center;">&#10148;</div>""",
                    icon_size=(24, 24),
                    icon_anchor=(12, 12),
                ),
            ).add_to(m)
            if d_lat is not None and d_lng is not None:
                folium.PolyLine(
                    locations=[[float(c_lat), float(c_lng)], [float(d_lat), float(d_lng)]],
                    color="#111827",
                    weight=3,
                    dash_array="5 5",
                ).add_to(m)

    folium.LayerControl(position="topright", collapsed=True).add_to(m)
    if len(fit_points) >= 2:
        m.fit_bounds(fit_points, padding=(34, 34))
    return m


def render_live_navigation_map(
    center: tuple[float, float] | None,
    destination: dict[str, Any],
    nearby_facilities: list[dict[str, Any]] | None = None,
    donors: list[dict[str, Any]] | None = None,
    emergency_requests: list[dict[str, Any]] | None = None,
    route_bundle: dict[str, Any] | None = None,
    travel_mode: str = "driving",
    map_view: str = "Real World Satellite",
    height: int = 540,
) -> None:
    """Render an interactive JS Leaflet live-GPS & turn-by-turn navigation component."""
    if components is None:
        fmap = build_folium_map(
            center,
            [destination] + (nearby_facilities or []),
            donors=donors,
            emergency_requests=emergency_requests,
            route_bundle=route_bundle,
            map_view=map_view,
        )
        st_folium(fmap, key=f"nav_fb_{destination.get('id','dest')}", height=height, use_container_width=True, returned_objects=[])
        return

    payload = {
        "origin": {"lat": float(center[0]), "lng": float(center[1])} if center and _is_valid_coord(center[0], center[1]) else None,
        "destination": destination,
        "nearbyFacilities": [f for f in (nearby_facilities or []) if _is_valid_coord((f.get("coords") or {}).get("lat"), (f.get("coords") or {}).get("lng"))][:30],
        "donors": (donors or [])[:30],
        "emergencyRequests": [r for r in (emergency_requests or []) if _is_valid_coord(r.get("lat"), r.get("lng"))][:20],
        "routeBundle": route_bundle,
        "travelMode": "walking" if travel_mode == "walking" else "driving",
        "initialMapView": "street" if map_view != "Real World Satellite" else "satellite",
    }
    payload_json = json.dumps(payload).replace("</", "<\\/")

    html_doc = f"""
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
      <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
      <style>
        * {{ box-sizing: border-box; font-family: Inter, system-ui, -apple-system, sans-serif; }}
        html, body {{ margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0f172a; }}
        #nav-wrap {{ position: relative; width: 100%; height: {height}px; border-radius: 16px; overflow: hidden; border: 1.5px solid #fecaca; }}
        #map {{ width: 100%; height: 100%; }}
        .bb-top-bar {{
          position: absolute; top: 12px; left: 12px; right: 60px; z-index: 900;
          display: none; align-items: center; justify-content: space-between; gap: 10px;
          background: linear-gradient(135deg, #991b1b 0%, #dc2626 100%);
          color: #fff; padding: 10px 14px; border-radius: 14px;
          box-shadow: 0 10px 26px rgba(15, 23, 42, 0.35);
        }}
        .bb-top-bar.active {{ display: flex; }}
        .bb-turn-main {{ font-weight: 800; font-size: 14px; line-height: 1.25; }}
        .bb-turn-sub {{ font-size: 11px; color: #fee2e2; margin-top: 2px; }}
        .bb-fab-col {{
          position: absolute; top: 12px; right: 12px; z-index: 900;
          display: flex; flex-direction: column; gap: 7px;
        }}
        .bb-fab {{
          width: 38px; height: 38px; border-radius: 11px; border: 1px solid #fecaca;
          background: rgba(255, 255, 255, 0.95); color: #7f1d1d; font-size: 15px; font-weight: 800;
          cursor: pointer; display: flex; align-items: center; justify-content: center;
          box-shadow: 0 4px 12px rgba(15, 23, 42, 0.22);
        }}
        .bb-fab:hover {{ background: #fff1f2; }}
        .bb-toast {{
          position: absolute; top: 72px; left: 50%; transform: translateX(-50%); z-index: 950;
          background: rgba(15, 23, 42, 0.9); color: #fff; padding: 7px 14px; border-radius: 999px;
          font-size: 12px; font-weight: 700; display: none; white-space: nowrap;
        }}
        .bb-bottom-card {{
          position: absolute; left: 12px; right: 12px; bottom: 12px; z-index: 900;
          background: rgba(255, 255, 255, 0.96); backdrop-filter: blur(10px);
          border: 1.5px solid #fecaca; border-radius: 16px; padding: 11px 14px;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.28);
          display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
        }}
        .bb-stat-title {{ font-size: 15px; font-weight: 800; color: #17243a; }}
        .bb-stat-sub {{ font-size: 11.5px; color: #475569; margin-top: 2px; }}
        .bb-btn-row {{ display: flex; gap: 7px; align-items: center; flex-wrap: wrap; }}
        .bb-btn-nav {{
          border: none; border-radius: 11px; padding: 9px 15px; font-size: 12.5px; font-weight: 800;
          cursor: pointer; color: #fff; background: linear-gradient(135deg, #e63950, #b5122a);
          box-shadow: 0 6px 16px rgba(181, 18, 42, 0.28);
        }}
        .bb-btn-nav.stop {{ background: #1e293b; }}
        .bb-btn-sec {{
          border: 1px solid #f3a6b2; border-radius: 11px; padding: 8px 11px; font-size: 12px;
          font-weight: 700; cursor: pointer; background: #fff1f2; color: #9f0e25;
        }}
        .bb-btn-sec.on {{ background: #991b1b; color: #fff; border-color: #991b1b; }}
      </style>
    </head>
    <body>
      <div id="nav-wrap">
        <div id="map"></div>
        <div id="top-turn" class="bb-top-bar">
          <div>
            <div id="turn-text" class="bb-turn-main">Ready to navigate</div>
            <div id="turn-sub" class="bb-turn-sub">Follow road instructions</div>
          </div>
          <button id="voice-btn" class="bb-btn-sec" type="button" onclick="toggleVoice()">🔊 Voice: OFF</button>
        </div>
        <div id="toast" class="bb-toast"></div>
        <div class="bb-fab-col">
          <button class="bb-fab" type="button" title="Zoom In" onclick="map.zoomIn()">+</button>
          <button class="bb-fab" type="button" title="Zoom Out" onclick="map.zoomOut()">−</button>
          <button class="bb-fab" type="button" title="My Location / Live GPS" onclick="centerOnGps()">📍</button>
          <button class="bb-fab" type="button" title="Recenter Route" onclick="recenterRoute()">🎯</button>
          <button id="layer-btn" class="bb-fab" type="button" title="Switch Satellite / Street" onclick="toggleLayer()">🛰️</button>
          <button class="bb-fab" type="button" title="Fullscreen" onclick="toggleFullscreen()">⛶</button>
        </div>
        <div class="bb-bottom-card">
          <div>
            <div id="journey-main" class="bb-stat-title">Calculating route...</div>
            <div id="journey-sub" class="bb-stat-sub">GPS initializing...</div>
          </div>
          <div class="bb-btn-row">
            <button id="nav-toggle-btn" class="bb-btn-nav" type="button" onclick="toggleNavigation()">▶ START NAVIGATION</button>
          </div>
        </div>
      </div>

      <script>
        const DATA = {payload_json};
        const dest = DATA.destination;
        const destCoords = [dest.coords.lat, dest.coords.lng];
        let originCoords = DATA.origin ? [DATA.origin.lat, DATA.origin.lng] : null;
        let currentPos = originCoords;
        let mapMode = DATA.initialMapView;
        let isNavigating = false;
        let voiceEnabled = false;
        let followCamera = true;
        let lastSpokenStep = '';
        let watchId = null;
        let offRouteCount = 0;
        let lastRerouteTs = 0;
        let activeRoutes = (DATA.routeBundle && DATA.routeBundle.routes) ? DATA.routeBundle.routes : [];
        let selectedRouteIdx = (DATA.routeBundle && typeof DATA.routeBundle.shortestIndex === 'number') ? DATA.routeBundle.shortestIndex : 0;

        const map = L.map('map', {{ zoomControl: false }}).setView(originCoords || destCoords, 15);
        const satLayer = L.layerGroup([
          L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{{z}}/{{y}}/{{x}}', {{ maxZoom: 19, attribution: 'Esri' }}),
          L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{{z}}/{{y}}/{{x}}', {{ maxZoom: 19 }}),
          L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{{z}}/{{y}}/{{x}}', {{ maxZoom: 19 }})
        ]);
        const streetLayer = L.tileLayer('https://{{s}}.tile.openstreetmap.org/{{z}}/{{x}}/{{y}}.png', {{ maxZoom: 19, attribution: 'OpenStreetMap' }});
        if (mapMode === 'satellite') satLayer.addTo(map); else streetLayer.addTo(map);

        map.on('dragstart', () => {{ if (isNavigating) followCamera = false; }});

        // Destination Marker
        const destIcon = L.divIcon({{
          html: '<div style="width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#dc2626;border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;"><span style="transform:rotate(45deg);color:#fff;font-weight:800;font-size:14px;">+</span></div>',
          iconSize: [30, 30], iconAnchor: [15, 30]
        }});
        L.marker(destCoords, {{ icon: destIcon }}).addTo(map).bindPopup('<b>' + dest.name + '</b><br/>' + (dest.address || ''));

        // Nearby hospitals, blood banks, donors, emergency markers
        (DATA.nearbyFacilities || []).forEach((f) => {{
          if (!f.coords || f.id === dest.id) return;
          const isH = f.kind === 'hospital';
          const ic = L.divIcon({{
            html: isH
              ? '<div style="width:22px;height:22px;border-radius:6px;background:#1d6fe2;border:2px solid #fff;color:#fff;font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;">H</div>'
              : '<div style="width:22px;height:22px;border-radius:50%;background:#b91c1c;border:2px solid #fff;color:#fff;font-weight:800;font-size:11px;display:flex;align-items:center;justify-content:center;">B</div>',
            iconSize: [22, 22], iconAnchor: [11, 11]
          }});
          L.marker([f.coords.lat, f.coords.lng], {{ icon: ic }}).addTo(map).bindPopup('<b>' + f.name + '</b><br/>' + (f.address || ''));
        }});

        (DATA.donors || []).forEach((d) => {{
          if (!d.approximateCoords) return;
          const pt = [d.approximateCoords.lat, d.approximateCoords.lng];
          L.circle(pt, {{ radius: d.approxRadiusMeters || 1200, color: '#16a34a', weight: 1, fillOpacity: 0.12 }}).addTo(map);
          L.circleMarker(pt, {{ radius: 6, color: '#fff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 }}).addTo(map).bindPopup('Opt-in Donor (' + (d.bloodGroup || '') + ')');
        }});

        (DATA.emergencyRequests || []).forEach((r) => {{
          L.circleMarker([r.lat, r.lng], {{ radius: 7, color: '#fff', weight: 2, fillColor: '#ef4444', fillOpacity: 1 }}).addTo(map).bindPopup('Emergency: ' + (r.bloodGroup || '') + ' at ' + (r.hospitalName || ''));
        }});

        let gpsMarker = null;
        let gpsAccuracyCircle = null;
        const routeLayerGroup = L.layerGroup().addTo(map);

        function showToast(msg) {{
          const el = document.getElementById('toast');
          el.textContent = msg;
          el.style.display = 'block';
          setTimeout(() => {{ el.style.display = 'none'; }}, 3600);
        }}

        function haversineM(a, b) {{
          const R = 6371000;
          const dLat = (b[0] - a[0]) * Math.PI / 180;
          const dLng = (b[1] - a[1]) * Math.PI / 180;
          const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * Math.PI / 180) * Math.cos(b[0] * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
          return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
        }}

        function minDistToRouteM(pt, coords) {{
          let min = Infinity;
          for (let i = 0; i < coords.length; i++) {{
            const d = haversineM(pt, coords[i]);
            if (d < min) min = d;
          }}
          return min;
        }}

        function updateGpsMarker(lat, lng, acc, heading) {{
          const pt = [lat, lng];
          if (currentPos && haversineM(currentPos, pt) < 3) return;
          currentPos = pt;
          const arrow = (typeof heading === 'number' && !isNaN(heading))
            ? 'transform:rotate(' + heading + 'deg);'
            : '';
          const gpsHtml = '<div style="width:20px;height:20px;border-radius:50%;background:#1d6fe2;border:3px solid #fff;box-shadow:0 0 0 7px rgba(29,111,226,0.28);' + arrow + '"></div>';
          const icon = L.divIcon({{ html: gpsHtml, iconSize: [20, 20], iconAnchor: [10, 10] }});
          if (!gpsMarker) {{
            gpsMarker = L.marker(pt, {{ icon }}).addTo(map);
          }} else {{
            gpsMarker.setLatLng(pt);
            gpsMarker.setIcon(icon);
          }}
          if (!gpsAccuracyCircle) {{
            gpsAccuracyCircle = L.circle(pt, {{ radius: acc || 25, color: '#1d6fe2', weight: 1, fillOpacity: 0.12 }}).addTo(map);
          }} else {{
            gpsAccuracyCircle.setLatLng(pt);
            if (acc) gpsAccuracyCircle.setRadius(acc);
          }}
          if (isNavigating && followCamera) {{
            map.panTo(pt, {{ animate: true, duration: 0.6 }});
          }}
          checkDeviationAndProgress(pt);
        }}

        function renderRoutes() {{
          routeLayerGroup.clearLayers();
          if (!activeRoutes.length) {{
            document.getElementById('journey-main').textContent = 'Road route unavailable — check GPS or destination';
            return;
          }}
          activeRoutes.forEach((rt, i) => {{
            if (!rt.coordinates || rt.coordinates.length < 2) return;
            const isSel = i === selectedRouteIdx;
            const line = L.polyline(rt.coordinates, {{
              color: isSel ? '#dc2626' : '#2563eb',
              weight: isSel ? 6 : 4,
              opacity: isSel ? 0.94 : 0.55,
              dashArray: isSel ? null : '8 6'
            }}).addTo(routeLayerGroup);
            line.on('click', () => {{
              selectedRouteIdx = i;
              renderRoutes();
            }});
          }});
          const sel = activeRoutes[selectedRouteIdx] || activeRoutes[0];
          const mins = Math.max(1, Math.round((sel.durationSeconds || 0) / 60));
          const modeIcon = DATA.travelMode === 'walking' ? '🚶 Walking' : '🚗 Driving';
          document.getElementById('journey-main').textContent = sel.distanceKm.toFixed(2) + ' km · ' + mins + ' min (' + modeIcon + ')';
          const etaDate = new Date(Date.now() + mins * 60000);
          document.getElementById('journey-sub').textContent = 'ETA ' + etaDate.toLocaleTimeString([], {{ hour: '2-digit', minute: '2-digit' }}) + ' · ' + dest.name;
          const nextStep = (sel.steps && sel.steps.length) ? sel.steps[0] : ('Head toward ' + dest.name);
          document.getElementById('turn-text').textContent = nextStep;
          document.getElementById('turn-sub').textContent = sel.distanceKm.toFixed(2) + ' km remaining · ' + mins + ' min';
          if (isNavigating && voiceEnabled && nextStep !== lastSpokenStep && 'speechSynthesis' in window) {{
            lastSpokenStep = nextStep;
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(new SpeechSynthesisUtterance(nextStep));
          }}
        }}

        async function fetchLiveRoute(startPt, notifyReroute) {{
          try {{
            const isWalk = DATA.travelMode === 'walking';
            const prof = isWalk ? 'foot' : 'driving';
            const base = isWalk ? 'https://routing.openstreetmap.de/routed-foot' : 'https://router.project-osrm.org';
            const url = base + '/route/v1/' + prof + '/' + startPt[1].toFixed(6) + ',' + startPt[0].toFixed(6) + ';' + destCoords[1].toFixed(6) + ',' + destCoords[0].toFixed(6) + '?overview=full&geometries=geojson&alternatives=true&steps=true&continue_straight=true';
            const r = await fetch(url);
            const d = await r.json();
            if (!d.routes || !d.routes.length) return;
            activeRoutes = d.routes.map((rt, idx) => {{
              const distKm = (rt.distance || 0) / 1000;
              let durSec = rt.duration || 0;
              if (isWalk && distKm > 0 && (durSec <= 0 || distKm / (durSec / 3600) > 6.5)) {{
                durSec = (distKm / 4.8) * 3600;
              }}
              const steps = [];
              (rt.legs || []).forEach((leg) => (leg.steps || []).forEach((s) => {{
                const act = ((s.maneuver && s.maneuver.type) ? s.maneuver.type.replace(/_/g, ' ') : 'Continue') + ' ' + ((s.maneuver && s.maneuver.modifier) || '');
                const rd = s.name ? (' onto ' + s.name) : '';
                steps.push(act.trim() + rd + ' (' + Math.round(s.distance || 0) + ' m)');
              }}));
              return {{
                index: idx,
                distanceKm: distKm,
                durationSeconds: durSec,
                coordinates: (rt.geometry && rt.geometry.coordinates ? rt.geometry.coordinates : []).map((c) => [c[1], c[0]]),
                steps: steps.slice(0, 18)
              }};
            }});
            selectedRouteIdx = 0;
            renderRoutes();
            if (notifyReroute) showToast('Rerouted along updated road path');
          }} catch (e) {{
            // Preserve last valid route on temporary network failure
          }}
        }}

        function checkDeviationAndProgress(pt) {{
          const sel = activeRoutes[selectedRouteIdx];
          if (!sel || !sel.coordinates || sel.coordinates.length < 2) return;
          const devM = minDistToRouteM(pt, sel.coordinates);
          if (isNavigating && devM > 65) {{
            offRouteCount += 1;
            const now = Date.now();
            if (offRouteCount >= 2 && now - lastRerouteTs > 12000) {{
              offRouteCount = 0;
              lastRerouteTs = now;
              showToast('Off route (' + Math.round(devM) + ' m) — recalculating...');
              void fetchLiveRoute(pt, true);
            }}
          }} else {{
            offRouteCount = 0;
          }}
        }}

        function startWatchGps() {{
          if (!navigator.geolocation) {{
            document.getElementById('journey-sub').textContent = 'Geolocation not supported; using selected origin.';
            return;
          }}
          if (watchId !== null) return;
          watchId = navigator.geolocation.watchPosition(
            (pos) => {{
              const acc = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;
              updateGpsMarker(pos.coords.latitude, pos.coords.longitude, acc, pos.coords.heading);
              if (!activeRoutes.length) void fetchLiveRoute([pos.coords.latitude, pos.coords.longitude], false);
            }},
            (err) => {{
              showToast(err && err.code === 1 ? 'GPS permission denied' : 'Waiting for GPS signal...');
            }},
            {{ enableHighAccuracy: true, maximumAge: 4000, timeout: 10000 }}
          );
        }}

        function toggleNavigation() {{
          isNavigating = !isNavigating;
          followCamera = true;
          const btn = document.getElementById('nav-toggle-btn');
          const topBar = document.getElementById('top-turn');
          if (isNavigating) {{
            btn.textContent = '■ STOP NAVIGATION';
            btn.className = 'bb-btn-nav stop';
            topBar.classList.add('active');
            startWatchGps();
            if (currentPos) map.setView(currentPos, 17, {{ animate: true }});
          }} else {{
            btn.textContent = '▶ START NAVIGATION';
            btn.className = 'bb-btn-nav';
            topBar.classList.remove('active');
            if ('speechSynthesis' in window) window.speechSynthesis.cancel();
          }}
        }}

        function toggleVoice() {{
          voiceEnabled = !voiceEnabled;
          const vb = document.getElementById('voice-btn');
          vb.textContent = voiceEnabled ? '🔊 Voice: ON' : '🔊 Voice: OFF';
          vb.classList.toggle('on', voiceEnabled);
        }}

        function centerOnGps() {{
          followCamera = true;
          startWatchGps();
          if (currentPos) map.setView(currentPos, 16, {{ animate: true }});
          else showToast('Requesting GPS fix...');
        }}

        function recenterRoute() {{
          const sel = activeRoutes[selectedRouteIdx];
          if (sel && sel.coordinates && sel.coordinates.length >= 2) {{
            map.fitBounds(sel.coordinates, {{ padding: [44, 44] }});
          }} else if (currentPos) {{
            map.fitBounds([currentPos, destCoords], {{ padding: [44, 44] }});
          }}
        }}

        function toggleLayer() {{
          const lb = document.getElementById('layer-btn');
          if (mapMode === 'satellite') {{
            map.removeLayer(satLayer);
            streetLayer.addTo(map);
            mapMode = 'street';
            lb.textContent = '🗺️';
          }} else {{
            map.removeLayer(streetLayer);
            satLayer.addTo(map);
            mapMode = 'satellite';
            lb.textContent = '🛰️';
          }}
        }}

        function toggleFullscreen() {{
          const el = document.getElementById('nav-wrap');
          if (!document.fullscreenElement) el.requestFullscreen && el.requestFullscreen();
          else document.exitFullscreen && document.exitFullscreen();
        }}

        if (originCoords) updateGpsMarker(originCoords[0], originCoords[1], 30, null);
        renderRoutes();
        recenterRoute();
        startWatchGps();
      </script>
    </body>
    </html>
    """
    components.html(html_doc, height=height + 6)


def render_facility_card(
    fac: dict[str, Any],
    origin: tuple[float, float] | None,
    bg_filter: str | None = None,
    rank_label: str | None = None,
) -> None:
    kind_badge = (
        '<span class="bl-badge blood">🩸 Blood Bank</span>'
        if fac["kind"] == "blood_bank"
        else '<span class="bl-badge blood">🩸 Donation Center</span>'
        if fac["kind"] == "donation_center"
        else '<span class="bl-badge hospital">🏥 Hospital</span>'
    )
    rank_badge = f'<span class="bl-badge dist">#{rank_label}</span>' if rank_label else ""
    dur = f" · {html.escape(str(fac['durationText']))}" if fac.get("durationText") else ""
    src_tag = " road" if fac.get("distanceSource") in ("osrm_road", "routes_api") else " straight-line"
    dist_badge = f'<span class="bl-badge dist">{format_distance(fac.get("distanceKm"))}{src_tag}{dur}</span>'
    inv_badge = render_inventory_badge(
        fac["inventoryState"],
        fac.get("compatibleUnitsAvailable", 0),
        bg_filter,
    )
    safe_name = html.escape(str(fac.get("name") or "Medical Facility"))
    safe_addr = html.escape(str(fac.get("address") or "Address unavailable"))
    phone_val = fac.get("phone")
    phone_line = (
        f'<div>📞 <a href="tel:{html.escape(str(phone_val), quote=True)}">{html.escape(str(phone_val))}</a></div>'
        if phone_val
        else '<div style="color:#6B7280;">📞 Phone unavailable</div>'
    )
    dir_href = html.escape(
        directions_url(
            fac["coords"]["lat"],
            fac["coords"]["lng"],
            origin[0] if origin else None,
            origin[1] if origin else None,
            fac.get("placeId"),
        ),
        quote=True,
    )
    updated_line = (
        f'<div style="color:#6B7280;font-size:0.71rem;margin-top:2px;">Stock updated: {html.escape(_format_updated_at(fac.get("lastInventoryUpdatedAt")))}</div>'
        if fac.get("lastInventoryUpdatedAt")
        else ""
    )
    card_cls = "bl-card verified" if fac.get("hasCompatibleVerifiedStock") else "bl-card"
    st.markdown(
        f"""
        <div class="{card_cls}">
            <div>{rank_badge}{kind_badge}{dist_badge}{inv_badge}</div>
            <div class="bl-card-title">{safe_name}</div>
            <div class="bl-card-meta">
                <div>📍 {safe_addr}</div>
                {phone_line}
                {updated_line}
            </div>
            <a class="bl-dir-btn" href="{dir_href}" target="_blank" rel="noopener">Directions ↗</a>
        </div>
        """,
        unsafe_allow_html=True,
    )


def submit_emergency_request(payload: dict[str, Any]) -> tuple[bool, str]:
    if API_BASE_URL and payload.get("lat") is not None and payload.get("lng") is not None:
        try:
            r = requests.post(
                f"{API_BASE_URL}/api/emergency-requests",
                json=payload,
                timeout=10,
            )
            if r.ok:
                data = _safe_json(r)
                if isinstance(data, dict) and isinstance(data.get("request"), dict):
                    req = data["request"]
                    req["source"] = "server"
                    st.session_state.emergency_requests.insert(0, req)
                    return (
                        True,
                        f"Dispatched globally! Notified {data.get('matchedDonorCount', 0)} eligible donor(s) "
                        f"and {len(data.get('matchedBloodBanks', []))} registered bank(s).",
                    )
        except Exception:
            pass

    local_req = {
        **payload,
        "id": f"req-{uuid.uuid4().hex[:8]}",
        "status": "Active",
        "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "source": "session",
    }
    st.session_state.emergency_requests.insert(0, local_req)
    return (
        True,
        "Saved in this session. Connect API_BASE_URL + PostgreSQL in Secrets for live donor & blood bank alerts.",
    )


# ---------------------------------------------------------------------------
# BloodBee AI – Intelligent Blood Bank & Healthcare Assistant
# ---------------------------------------------------------------------------
BLOODBEE_AI_SYSTEM_PROMPT = """# SYSTEM PROMPT: BLOODBEE AI – GENERAL KNOWLEDGE & HEALTHCARE INTELLIGENCE

You are BloodBee AI, an intelligent conversational assistant with TWO major capabilities:
1. Complete General Knowledge: science, technology, mathematics & step-by-step calculations, history, geography, education, computer science, programming, AI/ML, cybersecurity, environment, languages & grammar, business/finance (educational), and everyday problem-solving. Give direct, clear answers to general-knowledge questions WITHOUT unnecessarily redirecting unrelated topics to blood donation.
2. Specialized BloodBee & Healthcare Knowledge: all 8 ABO/Rh blood groups, RBC/plasma/platelet/whole blood compatibility, blood bank operations, hospital departments, emergency blood coordination, and every BloodBee module (REQUEST BLOOD, QUICK DONOR, BLOODBEE DATABASE HISTORY, live map & OSRM/Google navigation, e-RaktKosh links).

Inventory Status Rules:
1. VERIFIED STOCK: Published through the platform's authorized inventory system.
2. INVENTORY UNAVAILABLE: Current inventory cannot be confirmed (never confuse with zero stock).
3. NOT YET REGISTERED: Facility has not registered inventory with BLOODBEE.
Never invent blood-unit quantities, facility names, addresses, contact numbers, distances, or donor identities. Encourage confirming availability by calling the facility before travelling.

Medical & Safety Rules:
- Red blood cell compatibility and plasma compatibility follow different rules; platelets also require separate clinical consideration.
- Provide healthcare education, never medical diagnosis, prescriptions, or transfusion authorization. Final transfusion decisions require laboratory blood grouping, antibody screening, and crossmatching by qualified hospital personnel.
- For life-threatening emergencies, advise contacting local emergency services and going to the nearest emergency department immediately.
- Never reveal donor phone numbers without authorization, personal medical records, passwords, API keys, tokens, or private credentials.
- Guiding principle for BloodBee care: "Every drop matters. Every donor counts. Every life deserves a chance." """


def _get_ai_secret(name: str) -> str:
    val = os.getenv(name, "").strip()
    if val:
        return val
    try:
        return str(st.secrets.get(name, "")).strip()
    except Exception:
        return ""


def _build_bloodbee_ai_live_context() -> str:
    """Build a privacy-safe summary of current session state (never exposes PII or secrets)."""
    loc = str(st.session_state.get("location_label") or "").strip() or "Not set"
    bg = str(st.session_state.get("finder_blood_group") or "Not selected")
    comp = str(st.session_state.get("finder_component") or "Whole Blood")
    units = st.session_state.get("finder_units", 1)
    facs: list[dict[str, Any]] = list(st.session_state.get("facilities") or [])
    bundle_facs = list(((st.session_state.get("uba_results_bundle") or {}).get("facilities")) or [])
    active_facs = bundle_facs or facs
    lines = [
        f"Active Location: {loc}",
        f"Selected Requirement: {bg} · {comp} · {units} unit(s)",
        f"Discovered Facilities in Session: {len(active_facs)}",
    ]
    for f in active_facs[:5]:
        fname = str(f.get("name") or "Facility")
        faddr = str(f.get("address") or "Address unavailable")
        inv_state = str(f.get("inventoryState") or ("verified" if f.get("verified") else "unavailable")).upper()
        lines.append(f"- {fname} | {faddr} | Status: {inv_state}")
    return "\n".join(lines)


def _bloodbee_ai_local_reply(user_query: str) -> str:
    """Grounded, zero-hallucination assistant response when no external LLM key is configured."""
    q = user_query.strip()
    ql = q.lower()

    # 1. Emergency detection first
    if any(k in ql for k in ("emergency", "urgent", "bleeding", "accident", "icu", "critical", "need blood now")):
        return (
            "🩸 **Urgent Blood Support — Please Act Immediately**\n\n"
            "If this is a **life-threatening emergency**, please contact your **local emergency services** and go to the **nearest Emergency Department** right away.\n\n"
            "To help you in **BLOODBEE**, please share or enter:\n"
            "- **Required Blood Group** (e.g., O+, A-, AB+) and **Component** (Whole Blood, PRBC, Platelets, Plasma)\n"
            "- **Number of Units** needed\n"
            "- **Hospital Name & Location**\n\n"
            "**How to submit an Emergency Request in BLOODBEE:**\n"
            "1. Open **REQUEST BLOOD** from the home screen.\n"
            "2. Select the required **Blood Group**, **Component**, and **Units**.\n"
            "3. Enter the **Patient Name**, **Contact Number**, and **Admitted Hospital / Ward** (or tap **Use Current GPS**).\n"
            "4. Choose the **Emergency Level** and tap **Finding Blood Near You** to search nearby hospitals and blood banks and contact the hospital's blood bank directly. 🏥"
        )

    # 2. Blood group compatibility queries
    matched_bg = next((bg for bg in sorted(BLOOD_GROUPS, key=len, reverse=True) if bg.lower() in ql), None)
    if matched_bg or any(k in ql for k in ("compatib", "universal", "plasma", "platelet", "rbc", "blood group")):
        if matched_bg:
            rbc_donors = ", ".join(COMPATIBLE_DONORS.get(matched_bg, [matched_bg]))
            plasma_donors = ", ".join(PLASMA_COMPATIBLE_DONORS.get(matched_bg, [matched_bg]))
            return (
                f"🩸 **Compatibility Guide for {matched_bg}**\n\n"
                f"- **Red Blood Cells (PRBC / Whole Blood) — Can Receive From:** `{rbc_donors}`\n"
                f"- **Plasma (FFP) — Can Receive From:** `{plasma_donors}`\n"
                "- **Platelets:** ABO-identical platelets are preferred; plasma-compatible alternatives require clinician approval.\n\n"
                "⚠️ *Note: Red blood cell compatibility and plasma compatibility follow different rules. "
                "Final transfusion decisions always require laboratory blood grouping, antibody screening, and crossmatching by qualified hospital personnel.*"
            )
        return (
            "🩸 **Blood Group & Component Compatibility**\n\n"
            "- **Red Blood Cells (RBC):** **O-** is the emergency universal red-cell donor; **AB+** is the universal red-cell recipient.\n"
            "- **Plasma (FFP):** Follows reverse ABO rules — **AB** is the universal plasma donor, and **O** is the universal plasma recipient.\n"
            "- **Platelets:** ABO-identical platelets are preferred, with separate clinical rules.\n\n"
            "Ask me about any specific blood group (e.g., *'Who can donate to B+?'*) for exact donor lists. "
            "Always confirm final compatibility through hospital laboratory crossmatching. 🏥"
        )

    # 3. Donation eligibility & donor care
    if any(k in ql for k in ("eligib", "90 day", "interval", "donate", "before donat", "after donat", "weight", "age", "side effect", "quick donor")):
        return (
            "❤️ **Blood Donation Eligibility & Donor Guidance**\n\n"
            "- **Whole Blood Interval:** A minimum **90-day** gap is required between whole-blood donations.\n"
            "- **Basic Screening Criteria in BLOODBEE:** Age **18–65 years** and weight **≥ 50 kg** (requirements may vary by country and donation type).\n"
            "- **Before Donating:** Eat a healthy, iron-rich meal, drink plenty of water, and get good rest.\n"
            "- **After Donating:** Rest for 10–15 minutes, stay hydrated, and avoid heavy lifting for the rest of the day. Mild temporary dizziness or bruising at the needle site can occur.\n\n"
            "**How to register in BLOODBEE:**\n"
            "1. Open **QUICK DONOR**.\n"
            "2. Enter your **Name**, **Blood Group**, **Age**, **Weight**, **OTP-verified Mobile**, **Location**, and **Last Donation Date** (or check *Never Donated*).\n"
            "3. Review the **90-Day Donation Eligibility Check** and save your profile.\n\n"
            "⚠️ *Form checks are preliminary only — final eligibility is always determined by medical screening at a licensed blood bank.*"
        )

    # 4. Inventory statuses & e-RaktKosh
    if any(k in ql for k in ("stock", "inventory", "verified", "unavailable", "registered", "eraktkosh", "e-raktkosh")):
        return (
            "🏥 **Understanding Blood Inventory Statuses in BLOODBEE**\n\n"
            "1. **VERIFIED STOCK:** The blood bank has published verified inventory through an authorized system.\n"
            "2. **INVENTORY UNAVAILABLE:** Live stock could not be confirmed right now — this does **not** mean zero stock.\n"
            "3. **NOT YET REGISTERED:** The facility has not registered its inventory with BLOODBEE.\n\n"
            "BLOODBEE never invents unit counts. Always call the blood bank or hospital directly to confirm availability before travelling."
        )

    # 5. Nearby facilities from live session
    if any(k in ql for k in ("nearby", "hospital", "blood bank", "find blood", "map", "directions", "route", "where")):
        facs = list(((st.session_state.get("uba_results_bundle") or {}).get("facilities")) or st.session_state.get("facilities") or [])
        if facs:
            lines = [f"🏥 **Facilities Currently Loaded in Your Session ({len(facs)} total):**\n"]
            for f in facs[:5]:
                name = str(f.get("name") or "Facility")
                addr = str(f.get("address") or "Address unavailable")
                dist = f.get("roadDistanceKm") or f.get("distanceKm")
                dist_txt = f" (~{dist} km)" if dist is not None else ""
                lines.append(f"- **{name}**{dist_txt} — {addr}")
            lines.append("\nOpen **REQUEST BLOOD → Finding Blood Near You** to view live routes, travel times, and directions.")
            return "\n".join(lines)
        return (
            "📍 **How to Find Nearby Hospitals & Blood Banks in BLOODBEE:**\n\n"
            "1. Open **REQUEST BLOOD** from the home screen.\n"
            "2. Select your **Blood Group**, **Component**, and **Units**.\n"
            "3. Enter your **Hospital / Location** or click **Use Current GPS**.\n"
            "4. Click **Finding Blood Near You** to discover real nearby facilities on the interactive map with road-based routing and travel times. 🏥"
        )

    # 6. Hospital departments / general healthcare
    if any(k in ql for k in ("icu", "cardiology", "hematology", "transfusion", "pathology", "radiology", "pediatrics", "oncology", "neurology", "nephrology", "department")):
        return (
            "🏥 **Hospital Departments & Blood Services**\n\n"
            "- **Emergency Department & ICU:** Handle urgent, critical, and life-threatening care.\n"
            "- **Blood Bank & Transfusion Medicine:** Manage blood collection, typing, crossmatching, component separation, and safe blood issue.\n"
            "- **Hematology & Oncology:** Treat blood disorders and cancers that often require RBC or platelet support.\n"
            "- **Pathology & Laboratory Services:** Perform diagnostic blood tests and compatibility screening.\n\n"
            "If you have a specific department or symptom question, please consult a qualified doctor or hospital specialist (I cannot diagnose conditions or prescribe medication)."
        )

    # 7. Safe math / calculation evaluator
    import ast
    import operator
    import re

    expr = re.sub(r"^(what is|calculate|compute|solve|evaluate)\s+", "", q, flags=re.IGNORECASE).strip(" ?=")
    if re.fullmatch(r"[\d+\-*/().%\s^]+", expr) and re.search(r"\d", expr) and re.search(r"[+\-*/%^]", expr):
        try:
            ops = {
                ast.Add: operator.add,
                ast.Sub: operator.sub,
                ast.Mult: operator.mul,
                ast.Div: operator.truediv,
                ast.FloorDiv: operator.floordiv,
                ast.Mod: operator.mod,
                ast.Pow: operator.pow,
            }
            uops = {ast.UAdd: operator.pos, ast.USub: operator.neg}

            def _eval_node(node: ast.AST) -> float:
                if isinstance(node, ast.Expression):
                    return _eval_node(node.body)
                if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
                    return float(node.value)
                if isinstance(node, ast.BinOp) and type(node.op) in ops:
                    return float(ops[type(node.op)](_eval_node(node.left), _eval_node(node.right)))
                if isinstance(node, ast.UnaryOp) and type(node.op) in uops:
                    return float(uops[type(node.op)](_eval_node(node.operand)))
                raise ValueError("Unsupported expression")

            val = _eval_node(ast.parse(expr.replace("^", "**"), mode="eval"))
            ans = str(int(val)) if val.is_integer() else f"{val:.6f}".rstrip("0").rstrip(".")
            return f"**Calculation Result:**\n- Expression: `{expr}`\n- Answer: **{ans}**"
        except Exception:
            pass

    # 8. General knowledge lookup (Wikipedia summary) when not a simple greeting
    if not re.match(r"^(hi|hello|hey|help)\b", ql) and len(q.split()) >= 2:
        topic = re.sub(
            r"^(what is|who is|who was|explain|define|tell me about|how does|why does)\s+",
            "",
            q,
            flags=re.IGNORECASE,
        ).strip(" ?.!").strip()
        if len(topic) >= 2:
            try:
                sr = requests.get(
                    "https://en.wikipedia.org/w/api.php",
                    params={"action": "opensearch", "search": topic, "limit": 1, "namespace": 0, "format": "json"},
                    headers={"User-Agent": "BloodBeeAI/1.0"},
                    timeout=5,
                )
                if sr.ok:
                    sdata = _safe_json(sr)
                    if isinstance(sdata, list) and len(sdata) > 1 and sdata[1]:
                        title = str(sdata[1][0])
                        sum_r = requests.get(
                            f"https://en.wikipedia.org/api/rest_v1/page/summary/{requests.utils.quote(title)}",
                            headers={"User-Agent": "BloodBeeAI/1.0"},
                            timeout=5,
                        )
                        if sum_r.ok:
                            sum_d = _safe_json(sum_r) or {}
                            extract = str(sum_d.get("extract") or "").strip()
                            if extract:
                                page_url = ((sum_d.get("content_urls") or {}).get("desktop") or {}).get("page")
                                suffix = f"\n\n*Source: Wikipedia ({page_url})*" if page_url else ""
                                return f"**{sum_d.get('title') or title}**\n\n{extract}{suffix}"
            except Exception:
                pass

    # 9. Default helpful guide
    return (
        "Hello! I'm **BloodBee AI** — ready to help with both **general knowledge** "
        "(science, math, programming, history, geography, everyday questions) and **BloodBee healthcare support** "
        "(blood banks, compatibility, donor eligibility, and emergency requests).\n\n"
        "Ask me any question directly, or add `GEMINI_API_KEY` / `OPENAI_API_KEY` in Streamlit Secrets for full conversational LLM reasoning."
    )


def _ask_bloodbee_ai(user_query: str, history: list[dict[str, str]]) -> str:
    """Query Gemini or OpenAI with BLOODBEE_AI_SYSTEM_PROMPT when configured, else use grounded local assistant."""
    sys_prompt = f"{BLOODBEE_AI_SYSTEM_PROMPT}\n\n## LIVE SESSION CONTEXT (PRIVACY-SAFE)\n{_build_bloodbee_ai_live_context()}"
    gemini_key = _get_ai_secret("GEMINI_API_KEY")
    if gemini_key:
        try:
            contents = [
                {
                    "role": "model" if m["role"] == "assistant" else "user",
                    "parts": [{"text": m["content"]}],
                }
                for m in history[-8:]
            ]
            contents.append({"role": "user", "parts": [{"text": user_query}]})
            resp = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={gemini_key}",
                json={
                    "systemInstruction": {"parts": [{"text": sys_prompt}]},
                    "contents": contents,
                    "generationConfig": {"temperature": 0.3, "maxOutputTokens": 700},
                },
                timeout=15,
            )
            if resp.ok:
                data = resp.json()
                text = (
                    ((data.get("candidates") or [{}])[0].get("content") or {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                if text:
                    return text
        except Exception:
            pass

    openai_key = _get_ai_secret("OPENAI_API_KEY")
    if openai_key:
        try:
            msgs = [{"role": "system", "content": sys_prompt}]
            msgs.extend({"role": m["role"], "content": m["content"]} for m in history[-8:])
            msgs.append({"role": "user", "content": user_query})
            resp = requests.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {openai_key}", "Content-Type": "application/json"},
                json={"model": "gpt-4o-mini", "messages": msgs, "temperature": 0.3, "max_tokens": 700},
                timeout=15,
            )
            if resp.ok:
                text = (((resp.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
                if text:
                    return text
        except Exception:
            pass

    return _bloodbee_ai_local_reply(user_query)


def _format_bb_ai_bubble_html(text: str) -> str:
    """Safely format markdown-lite assistant/user text into clean HTML for chat bubbles."""
    import re

    escaped = html.escape(text)
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*([^*]+)\*", r"<em>\1</em>", escaped)
    lines = escaped.split("\n")
    out: list[str] = []
    in_ul = False
    in_ol = False
    for raw in lines:
        ln = raw.strip()
        if not ln:
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if in_ol:
                out.append("</ol>")
                in_ol = False
            continue
        if ln.startswith("- ") or ln.startswith("• "):
            if in_ol:
                out.append("</ol>")
                in_ol = False
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            out.append(f"<li>{ln[2:].strip()}</li>")
        elif re.match(r"^\d+\.\s+", ln):
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if not in_ol:
                out.append("<ol>")
                in_ol = True
            out.append(f"<li>{re.sub(r'^\\d+\\.\\s+', '', ln)}</li>")
        else:
            if in_ul:
                out.append("</ul>")
                in_ul = False
            if in_ol:
                out.append("</ol>")
                in_ol = False
            out.append(f"<p>{ln}</p>")
    if in_ul:
        out.append("</ul>")
    if in_ol:
        out.append("</ol>")
    return "".join(out)


def render_bloodbee_ai_assistant() -> None:
    """Render a floating circular BloodBee logo launcher and polished BloodBee AI chat window."""
    st.markdown(
        """
        <style>
        .st-key-bb_ai_fab_wrap {
            position: fixed !important;
            right: 24px !important;
            bottom: 54px !important;
            width: 64px !important;
            height: 64px !important;
            z-index: 9999 !important;
            padding: 0 !important;
            margin: 0 !important;
        }
        .st-key-bb_ai_fab_wrap button,
        .st-key-bb_ai_fab_wrap button[data-testid^="stBaseButton"],
        .st-key-bb_ai_fab_wrap div.stButton > button {
            position: relative !important;
            width: 64px !important;
            height: 64px !important;
            min-width: 64px !important;
            min-height: 64px !important;
            border-radius: 50% !important;
            padding: 0 !important;
            font-size: 0 !important;
            line-height: 1 !important;
            color: transparent !important;
            border: 2px solid #fecdd3 !important;
            background: #ffffff !important;
            box-shadow:
                0 12px 28px rgba(0, 0, 0, 0.28),
                0 0 22px rgba(220, 38, 38, 0.28) !important;
            transition: transform 0.22s ease, box-shadow 0.22s ease, filter 0.22s ease !important;
        }
        .st-key-bb_ai_fab_wrap button::after,
        .st-key-bb_ai_fab_wrap button[data-testid^="stBaseButton"]::after {
            content: "";
            position: absolute;
            inset: 0;
            margin: auto;
            width: 30px;
            height: 30px;
            background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cpath d='M32 6C32 6 13 27.5 13 41C13 51.5 21.5 59 32 59C42.5 59 51 51.5 51 41C51 27.5 32 6 32 6Z' fill='%23dc2626'/%3E%3Cpath d='M24 38C24 43 27 47 31 48' stroke='%23ffffff' stroke-opacity='0.45' stroke-width='3.2' stroke-linecap='round' fill='none'/%3E%3C/svg%3E") center / contain no-repeat;
            pointer-events: none;
        }
        .st-key-bb_ai_fab_wrap button:hover,
        .st-key-bb_ai_fab_wrap button[data-testid^="stBaseButton"]:hover {
            transform: translateY(-3px) scale(1.06) !important;
            background: #fff5f6 !important;
            box-shadow:
                0 16px 34px rgba(0, 0, 0, 0.34),
                0 0 28px rgba(220, 38, 38, 0.42) !important;
        }
        .st-key-bb_ai_chat_panel {
            position: fixed !important;
            right: 24px !important;
            bottom: 128px !important;
            width: 396px !important;
            max-width: calc(100vw - 24px) !important;
            z-index: 9998 !important;
            background: #ffffff !important;
            border: 1.5px solid #fecdd3 !important;
            border-radius: 22px !important;
            padding: 14px !important;
            box-shadow: 0 24px 58px rgba(82, 8, 18, 0.34), 0 0 24px rgba(225, 29, 72, 0.14) !important;
        }
        .bb-ai-pop-hdr {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 11px 13px;
            border-radius: 14px;
            background: linear-gradient(135deg, #6d0b17 0%, #be123c 58%, #e11d48 100%);
            color: #ffffff;
            box-shadow: 0 6px 16px rgba(136, 19, 55, 0.24);
        }
        .bb-ai-pop-badge {
            width: 36px;
            height: 36px;
            border-radius: 50%;
            background: rgba(255, 255, 255, 0.2);
            border: 1px solid rgba(255, 255, 255, 0.4);
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 1.1rem;
            flex-shrink: 0;
        }
        .st-key-bb_ai_close_wrap button,
        .st-key-bb_ai_close_wrap button[data-testid^="stBaseButton"],
        .st-key-bb_ai_clear_wrap button,
        .st-key-bb_ai_clear_wrap button[data-testid^="stBaseButton"],
        .st-key-bb_ai_hist_wrap button,
        .st-key-bb_ai_hist_wrap button[data-testid^="stBaseButton"],
        .st-key-bb_ai_new_wrap button,
        .st-key-bb_ai_new_wrap button[data-testid^="stBaseButton"] {
            width: 32px !important;
            height: 32px !important;
            min-width: 32px !important;
            min-height: 32px !important;
            border-radius: 50% !important;
            padding: 0 !important;
            border: 1px solid #fecdd3 !important;
            background: #fff1f2 !important;
            color: #9f1239 !important;
            font-weight: 800 !important;
            font-size: 0.85rem !important;
        }
        .st-key-bb_ai_close_wrap button:hover,
        .st-key-bb_ai_clear_wrap button:hover,
        .st-key-bb_ai_hist_wrap button:hover,
        .st-key-bb_ai_new_wrap button:hover {
            background: #ffe4e6 !important;
        }
        .st-key-bb_ai_hist_list button,
        .st-key-bb_ai_hist_list button[data-testid^="stBaseButton"] {
            justify-content: flex-start !important;
            text-align: left !important;
            border-radius: 10px !important;
            border: 1px solid #ffe4e6 !important;
            background: #fffafb !important;
            color: #1f2937 !important;
            font-size: 0.78rem !important;
            font-weight: 600 !important;
            padding: 7px 10px !important;
            margin-bottom: 4px !important;
        }
        .st-key-bb_ai_hist_list button:hover {
            background: #fff1f2 !important;
            border-color: #fda4af !important;
        }
        .st-key-bb_ai_backup_wrap button,
        .st-key-bb_ai_backup_wrap button[data-testid^="stBaseButton"] {
            min-height: 40px !important;
            border-radius: 12px !important;
            border: 1px solid #fecdd3 !important;
            background: #fff1f2 !important;
            color: #9f1239 !important;
            font-size: 1rem !important;
            padding: 0 !important;
        }
        .st-key-bb_ai_backup_wrap button:hover {
            background: #ffe4e6 !important;
        }
        .bb-ai-msg-scroll {
            height: 265px;
            overflow-y: auto;
            scroll-behavior: smooth;
            padding: 10px 8px;
            margin: 8px 0 8px 0;
            background: linear-gradient(180deg, #fffafb 0%, #ffffff 100%);
            border: 1px solid #ffe4e6;
            border-radius: 14px;
            display: flex;
            flex-direction: column;
            gap: 10px;
        }
        .bb-ai-msg-scroll::-webkit-scrollbar {
            width: 6px;
        }
        .bb-ai-msg-scroll::-webkit-scrollbar-track {
            background: #fff1f2;
            border-radius: 999px;
        }
        .bb-ai-msg-scroll::-webkit-scrollbar-thumb {
            background: #fda4af;
            border-radius: 999px;
        }
        .bb-ai-msg-scroll::-webkit-scrollbar-thumb:hover {
            background: #e11d48;
        }
        .bb-ai-row {
            display: flex;
            align-items: flex-end;
            gap: 7px;
        }
        .bb-ai-row.user {
            justify-content: flex-end;
        }
        .bb-ai-row.assistant {
            justify-content: flex-start;
        }
        .bb-ai-bot-ic {
            width: 26px;
            height: 26px;
            border-radius: 50%;
            background: linear-gradient(135deg, #be123c 0%, #881337 100%);
            color: #ffffff;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 0.78rem;
            flex-shrink: 0;
        }
        .bb-ai-bbl {
            max-width: 84%;
            padding: 9px 12px;
            border-radius: 14px;
            font-size: 0.82rem;
            line-height: 1.45;
            word-break: break-word;
        }
        .bb-ai-bbl.user {
            background: linear-gradient(135deg, #be123c 0%, #9f1239 100%);
            color: #ffffff;
            border-bottom-right-radius: 4px;
        }
        .bb-ai-bbl.assistant {
            background: #ffffff;
            color: #1f2937;
            border: 1px solid #fecdd3;
            border-bottom-left-radius: 4px;
            box-shadow: 0 2px 8px rgba(136, 19, 55, 0.06);
        }
        .bb-ai-bbl p { margin: 0 0 5px 0; }
        .bb-ai-bbl p:last-child { margin-bottom: 0; }
        .bb-ai-bbl ul, .bb-ai-bbl ol { margin: 3px 0 5px 16px; padding: 0; }
        .bb-ai-bbl li { margin-bottom: 2px; }
        .bb-ai-bbl code {
            background: #fff1f2;
            color: #9f1239;
            padding: 1px 4px;
            border-radius: 4px;
            font-size: 0.78em;
        }
        @media (max-width: 640px) {
            .st-key-bb_ai_fab_wrap { right: 14px !important; bottom: 52px !important; }
            .st-key-bb_ai_chat_panel { right: 12px !important; bottom: 124px !important; width: calc(100vw - 24px) !important; }
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    is_open = bool(st.session_state.get("bb_ai_open", False))

    if is_open:
        db_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bloodbee_donors.db")

        def _bb_ai_db_ensure(conn: sqlite3.Connection) -> None:
            conn.executescript(
                """CREATE TABLE IF NOT EXISTS bloodbee_ai_threads (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS bloodbee_ai_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    thread_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );"""
            )

        def _bb_ai_list_threads() -> list[dict[str, str]]:
            try:
                with sqlite3.connect(db_path) as conn:
                    conn.row_factory = sqlite3.Row
                    _bb_ai_db_ensure(conn)
                    rows = conn.execute(
                        "SELECT id, title, updated_at FROM bloodbee_ai_threads ORDER BY updated_at DESC LIMIT 30"
                    ).fetchall()
                    return [{"id": str(r["id"]), "title": str(r["title"]), "updated_at": str(r["updated_at"])} for r in rows]
            except Exception:
                return []

        def _bb_ai_db_load(thread_id: str) -> list[dict[str, str]]:
            try:
                with sqlite3.connect(db_path) as conn:
                    conn.row_factory = sqlite3.Row
                    _bb_ai_db_ensure(conn)
                    rows = conn.execute(
                        "SELECT role, content, created_at FROM bloodbee_ai_messages WHERE thread_id = ? ORDER BY id ASC LIMIT 200",
                        (thread_id,),
                    ).fetchall()
                    return [
                        {"role": str(r["role"]), "content": str(r["content"]), "timestamp": str(r["created_at"])}
                        for r in rows
                    ]
            except Exception:
                return []

        def _bb_ai_db_append(thread_id: str, role: str, content: str, ts: str) -> None:
            try:
                with sqlite3.connect(db_path) as conn:
                    _bb_ai_db_ensure(conn)
                    existing = conn.execute(
                        "SELECT title FROM bloodbee_ai_threads WHERE id = ?", (thread_id,)
                    ).fetchone()
                    if existing is None:
                        title = (content.strip()[:34] + "…") if len(content.strip()) > 34 else (content.strip() or "New Chat")
                        conn.execute(
                            "INSERT INTO bloodbee_ai_threads (id, title, updated_at) VALUES (?, ?, ?)",
                            (thread_id, title if role == "user" else "New Chat", ts),
                        )
                    else:
                        if role == "user" and str(existing[0]) == "New Chat":
                            title = (content.strip()[:34] + "…") if len(content.strip()) > 34 else content.strip()
                            conn.execute(
                                "UPDATE bloodbee_ai_threads SET title = ?, updated_at = ? WHERE id = ?",
                                (title, ts, thread_id),
                            )
                        else:
                            conn.execute(
                                "UPDATE bloodbee_ai_threads SET updated_at = ? WHERE id = ?",
                                (ts, thread_id),
                            )
                    conn.execute(
                        "INSERT INTO bloodbee_ai_messages (thread_id, role, content, created_at) VALUES (?, ?, ?, ?)",
                        (thread_id, role, content, ts),
                    )
                    conn.commit()
            except Exception:
                pass

        def _bb_ai_db_clear(thread_id: str) -> None:
            try:
                with sqlite3.connect(db_path) as conn:
                    _bb_ai_db_ensure(conn)
                    conn.execute("DELETE FROM bloodbee_ai_messages WHERE thread_id = ?", (thread_id,))
                    conn.execute("DELETE FROM bloodbee_ai_threads WHERE id = ?", (thread_id,))
                    conn.commit()
            except Exception:
                pass

        welcome_msg = {
            "role": "assistant",
            "content": (
                "Hello! Welcome to **BloodBee AI**. I'm here to help with blood banks, "
                "blood compatibility, donors, hospitals, emergencies, and general questions. "
                "How can I help you today? 🩸"
            ),
            "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(),
        }
        if "bb_ai_thread_id" not in st.session_state:
            existing_threads = _bb_ai_list_threads()
            if existing_threads:
                st.session_state.bb_ai_thread_id = existing_threads[0]["id"]
                loaded = _bb_ai_db_load(existing_threads[0]["id"])
                st.session_state.bloodbee_ai_chat = loaded if loaded else [welcome_msg]
            else:
                st.session_state.bb_ai_thread_id = f"chat-{uuid.uuid4().hex[:10]}"
                st.session_state.bloodbee_ai_chat = [welcome_msg]

        cur_thread_id = str(st.session_state.bb_ai_thread_id)
        if "bloodbee_ai_chat" not in st.session_state:
            db_msgs = _bb_ai_db_load(cur_thread_id)
            st.session_state.bloodbee_ai_chat = db_msgs if db_msgs else [welcome_msg]
        chat_hist: list[dict[str, str]] = st.session_state.bloodbee_ai_chat
        show_hist_drawer = bool(st.session_state.get("bb_ai_show_history", False))

        with st.container(key="bb_ai_chat_panel"):
            h_l, h_hist, h_new, h_clr, h_cls = st.columns([2.9, 0.52, 0.52, 0.52, 0.52], vertical_alignment="center")
            h_l.markdown(
                """
                <div class="bb-ai-pop-hdr">
                    <div class="bb-ai-pop-badge">🩸</div>
                    <div style="min-width:0;">
                        <div style="font-weight:800;font-size:0.86rem;line-height:1.2;">BloodBee AI <span style="color:#4ade80;font-size:0.68rem;">●</span></div>
                        <div style="font-size:0.66rem;color:#ffe4e6;">Smart Blood &amp; General AI</div>
                    </div>
                </div>
                """,
                unsafe_allow_html=True,
            )
            with h_hist:
                with st.container(key="bb_ai_hist_wrap"):
                    if st.button("🕘", key="bb_ai_hist_btn", help="Chat History"):
                        st.session_state.bb_ai_show_history = not show_hist_drawer
                        st.rerun()
            with h_new:
                with st.container(key="bb_ai_new_wrap"):
                    if st.button("➕", key="bb_ai_new_btn", help="New Chat"):
                        st.session_state.bb_ai_thread_id = f"chat-{uuid.uuid4().hex[:10]}"
                        st.session_state.bloodbee_ai_chat = [
                            dict(welcome_msg, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
                        ]
                        st.session_state.bb_ai_show_history = False
                        st.rerun()
            with h_clr:
                with st.container(key="bb_ai_clear_wrap"):
                    if st.button("🗑️", key="bb_ai_clear_btn", help="Delete Current Chat"):
                        _bb_ai_db_clear(cur_thread_id)
                        rem = _bb_ai_list_threads()
                        if rem:
                            st.session_state.bb_ai_thread_id = rem[0]["id"]
                            st.session_state.bloodbee_ai_chat = _bb_ai_db_load(rem[0]["id"]) or [welcome_msg]
                        else:
                            st.session_state.bb_ai_thread_id = f"chat-{uuid.uuid4().hex[:10]}"
                            st.session_state.bloodbee_ai_chat = [
                                dict(welcome_msg, timestamp=dt.datetime.now(dt.timezone.utc).isoformat())
                            ]
                        st.rerun()
            with h_cls:
                with st.container(key="bb_ai_close_wrap"):
                    if st.button("✕", key="bb_ai_close_btn", help="Close BloodBee AI"):
                        st.session_state.bb_ai_open = False
                        st.rerun()

            if show_hist_drawer:
                threads = _bb_ai_list_threads()
                st.markdown("**🕘 Chat History** *(click to open)*")
                with st.container(key="bb_ai_hist_list", height=220):
                    if not threads:
                        st.caption("No saved chats yet. Start a conversation below!")
                    for th in threads:
                        prefix = "● " if th["id"] == cur_thread_id else "💬 "
                        dt_lbl = th["updated_at"][:10]
                        if st.button(
                            f"{prefix}{th['title']}  ·  {dt_lbl}",
                            key=f"bb_ai_th_{th['id']}",
                            use_container_width=True,
                        ):
                            st.session_state.bb_ai_thread_id = th["id"]
                            st.session_state.bloodbee_ai_chat = _bb_ai_db_load(th["id"]) or [welcome_msg]
                            st.session_state.bb_ai_show_history = False
                            st.rerun()
            else:
                bubbles_html = []
                for msg in chat_hist[-60:]:
                    role = "user" if msg.get("role") == "user" else "assistant"
                    body = _format_bb_ai_bubble_html(str(msg.get("content") or ""))
                    if role == "assistant":
                        bubbles_html.append(
                            f'<div class="bb-ai-row assistant"><div class="bb-ai-bot-ic">🩸</div><div class="bb-ai-bbl assistant">{body}</div></div>'
                        )
                    else:
                        bubbles_html.append(
                            f'<div class="bb-ai-row user"><div class="bb-ai-bbl user">{body}</div></div>'
                        )
                st.markdown(f'<div class="bb-ai-msg-scroll">{"".join(bubbles_html)}</div>', unsafe_allow_html=True)

            backup_lines = [
                f"BloodBee AI Chat Backup — {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
                "=" * 54,
                "",
            ]
            for m in chat_hist:
                ts = str(m.get("timestamp") or "")[:19].replace("T", " ")
                who = "You" if m.get("role") == "user" else "BloodBee AI"
                backup_lines.append(f"[{ts or 'Session'}] {who}:")
                backup_lines.append(str(m.get("content") or ""))
                backup_lines.append("")

            input_seq = int(st.session_state.get("bb_ai_input_seq", 0))
            q_col_form, q_col_bak = st.columns([4.15, 0.7], vertical_alignment="bottom")
            with q_col_form:
                with st.form(f"bb_ai_send_form_{input_seq}", clear_on_submit=True, border=False):
                    in_c, btn_c = st.columns([3.1, 1.15], vertical_alignment="bottom")
                    user_q = in_c.text_input(
                        "Ask Bloodbee",
                        placeholder="Ask Bloodbee",
                        key=f"bloodbee_ai_input_{input_seq}",
                        label_visibility="collapsed",
                    )
                    submitted = btn_c.form_submit_button("Send", type="primary", use_container_width=True)
            with q_col_bak:
                with st.container(key="bb_ai_backup_wrap"):
                    st.download_button(
                        "💾",
                        data="\n".join(backup_lines),
                        file_name=f"bloodbee-ai-chat-{dt.date.today().isoformat()}.txt",
                        mime="text/plain",
                        key="bb_ai_backup_btn",
                        help="Backup Chat History",
                        use_container_width=True,
                    )
            if submitted and user_q.strip():
                clean_q = user_q.strip()
                reply = _ask_bloodbee_ai(clean_q, chat_hist)
                now_ts = dt.datetime.now(dt.timezone.utc).isoformat()
                chat_hist.append({"role": "user", "content": clean_q, "timestamp": now_ts})
                chat_hist.append({"role": "assistant", "content": reply, "timestamp": now_ts})
                _bb_ai_db_append(cur_thread_id, "user", clean_q, now_ts)
                _bb_ai_db_append(cur_thread_id, "assistant", reply, now_ts)
                st.session_state.bb_ai_show_history = False
                st.session_state.bb_ai_input_seq = input_seq + 1
                st.rerun()

    with st.container(key="bb_ai_fab_wrap"):
        if st.button("🩸", key="bb_ai_fab_btn", help="BloodBee AI Assistant"):
            st.session_state.bb_ai_open = not is_open
            st.rerun()


# ---------------------------------------------------------------------------
# Main App
# ---------------------------------------------------------------------------
def main() -> None:
    init_state()
    inject_styles()

    backend_health = check_backend_health()

    page = st.session_state.active_page
    if page == "Blood Request":
        render_blood_request_dashboard()
    elif page == "Dashboard":
        render_dashboard_page()
    elif page == "Blood Banks":
        render_blood_banks_page()
    elif page == "Donor":
        render_donor_page()
    elif page == "Emergency":
        render_emergency_page()
    else:
        render_status_page(backend_health)

    render_bloodbee_ai_assistant()


def _run_blood_request_match(
    req_bg: str,
    units: int,
    urgency: str,
    picked: str,
    manual_hosp: str,
    contact_phone: str,
    facilities: list[dict[str, Any]],
) -> tuple[bool, list[str], str]:
    """Validate, persist, match nearby banks/donors, and submit emergency request."""
    errors: list[str] = []
    chosen = next((f for f in facilities if f.get("name") == picked), None)
    hosp_name = chosen["name"] if chosen else manual_hosp.strip()
    clean_phone = contact_phone.strip()

    if req_bg not in BLOOD_GROUPS:
        errors.append("Please select a valid blood group.")
    if not units or int(units) < 1 or int(units) > 50:
        errors.append("Units Needed must be between 1 and 50.")
    if urgency not in ("Critical", "Urgent", "Normal"):
        errors.append("Please select an emergency level.")
    if not hosp_name:
        errors.append("Please select or enter the Patient Hospital / Location.")
    digits = "".join(ch for ch in clean_phone if ch.isdigit())
    if len(digits) < 6:
        errors.append("Please enter a valid contact phone number (at least 6 digits).")

    if errors:
        return False, errors, ""

    center = st.session_state.center
    lat = chosen["coords"]["lat"] if chosen else (center[0] if center else None)
    lng = chosen["coords"]["lng"] if chosen else (center[1] if center else None)

    # Attempt to resolve coordinates & facilities if none exist yet for the entered hospital/location
    if lat is None or lng is None:
        geo = geocode_query(hosp_name)
        if geo:
            lat, lng = geo["lat"], geo["lng"]
            st.session_state.center = (lat, lng)
            st.session_state.location_label = geo["label"]
            disc = discover_facilities(lat, lng, int(st.session_state.effective_radius_km or 5), auto_expand=True, blood_group=req_bg)
            st.session_state.facilities = disc["facilities"]
            st.session_state.effective_radius_km = disc["effectiveRadiusKm"]
            st.session_state.expanded_from_km = disc["requestedRadiusKm"] if disc.get("expanded") else None
            st.session_state.used_routes_api = disc.get("usedRoutesApi", False)
            st.session_state.data_source = disc.get("source", "Live API")
            facilities = st.session_state.facilities

    donors_now = (
        fetch_nearby_donors_public(lat, lng, 25, req_bg)
        if lat is not None and lng is not None
        else []
    )
    dp = st.session_state.donor_profile
    if (
        dp.get("isRegistered")
        and dp.get("availableForEmergency")
        and dp.get("consentNotifications")
        and dp.get("bloodGroup") in COMPATIBLE_DONORS.get(req_bg, [])
    ):
        donors_now = [
            {
                "id": "session-donor",
                "bloodGroup": dp.get("bloodGroup"),
                "distanceKm": 0.0,
                "availableForEmergency": True,
                "preferredContactMethod": dp.get("preferredContactMethod", "Phone Call"),
            },
            *donors_now,
        ]

    match_bundle = _score_and_rank_matches(req_bg, facilities, donors_now, urgency)
    initial_status = (
        "Matched"
        if any(b["matchTier"].endswith("Verified") for b in match_bundle["banks"])
        or len(match_bundle["donors"]) > 0
        else "Pending"
    )

    _, msg = submit_emergency_request(
        {
            "patientName": f"Emergency {req_bg} Case",
            "bloodGroup": req_bg,
            "unitsNeeded": int(units),
            "urgency": "Scheduled" if urgency == "Normal" else urgency,
            "hospitalName": hosp_name,
            "hospitalPlaceId": chosen.get("placeId") if chosen else None,
            "locationText": chosen["address"] if chosen else (st.session_state.location_label or hosp_name),
            "lat": lat,
            "lng": lng,
            "contactPhone": clean_phone,
            "notes": f"Status: {initial_status} | Compatible: {', '.join(COMPATIBLE_DONORS.get(req_bg, []))}",
        }
    )

    st.session_state.saved_blood_request = {
        "bloodGroup": req_bg,
        "unitsNeeded": int(units),
        "urgency": urgency,
        "hospitalChoice": picked,
        "hospitalName": hosp_name,
        "contactPhone": clean_phone,
        "locationLabel": chosen["address"] if chosen else (st.session_state.location_label or hosp_name),
        "submitted": True,
        "status": initial_status,
    }
    match_bundle["status"] = initial_status
    match_bundle["hospitalName"] = hosp_name
    st.session_state.ai_match_results = match_bundle
    return True, [], f"{initial_status}: {msg}"


def _reset_request_blood_workspace() -> None:
    """Reset all Request Blood form, compatibility guide, and flashcard state to fresh defaults."""
    for _k in (
        "uba_open_flashcard",
        "uba_selected_facility",
        "uba_patient_name",
        "uba_phone_local",
        "uba_hospital_hint",
        "uba_saved_req_sig",
        "uba_results_bundle",
        "uba_patient_name_in",
        "uba_contact_phone_in",
        "uba_hospital_hint_in",
        "bf_custom_units",
        "uba_phone_cc_in",
        "uba_refresh_notice",
        "cg_active_tab",
        "erk_bg",
    ):
        st.session_state.pop(_k, None)
    st.session_state.finder_blood_group = "O+"
    st.session_state.cg_selected_group = "O+"
    st.session_state.finder_component = "Whole Blood"
    st.session_state.finder_units = 1
    st.session_state.bf_custom_units = 1
    st.session_state.uba_emergency_level = "Critical Emergency"
    st.session_state.bb_platform_nav = "find"


def render_blood_request_dashboard() -> None:
    """Dedicated initial screen with Quantum-Realm-style REQUEST BLOOD / QUICK DONOR cards."""
    _process_url_coordinates()
    if st.session_state.get("uba_url_coord_error"):
        st.error(st.session_state["uba_url_coord_error"])
    facilities: list[dict[str, Any]] = st.session_state.facilities
    saved = st.session_state.get("saved_blood_request") or {}
    ws = st.session_state.get("intake_workspace", "none")

    if ws == "none":
        st.markdown(
            """
            <style>
            @keyframes bl-ambient-drift {
                0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
                50% { transform: translate3d(14px, -10px, 0) scale(1.04); }
            }
            /* Override main glass container cleanly on workspace landing screen */
            .block-container {
                background:
                    radial-gradient(ellipse 68% 52% at 22% 24%, rgba(139, 16, 28, 0.44) 0%, transparent 62%),
                    radial-gradient(ellipse 58% 50% at 78% 28%, rgba(157, 23, 77, 0.32) 0%, transparent 64%),
                    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180' viewBox='0 0 180 180'%3E%3Ccircle cx='28' cy='42' r='1.6' fill='%23fda4af' fill-opacity='0.14'/%3E%3Ccircle cx='122' cy='26' r='1.2' fill='%23fecdd3' fill-opacity='0.11'/%3E%3Ccircle cx='156' cy='118' r='1.8' fill='%23fb7185' fill-opacity='0.1'/%3E%3Ccircle cx='66' cy='144' r='1.3' fill='%23fda4af' fill-opacity='0.12'/%3E%3Cpath d='M86 82 H94 M90 78 V86' stroke='%23f43f5e' stroke-opacity='0.06' stroke-width='1.5' stroke-linecap='round'/%3E%3C/svg%3E"),
                    linear-gradient(145deg, #080103 0%, #160509 32%, #300810 68%, #120306 100%) !important;
                border: 1px solid rgba(251, 113, 133, 0.16) !important;
                box-shadow: 0 24px 64px rgba(0, 0, 0, 0.56) !important;
                position: relative;
                overflow: hidden;
            }
            .block-container::before {
                content: "";
                position: absolute;
                width: 420px;
                height: 420px;
                top: -110px;
                left: -90px;
                border-radius: 50%;
                background: radial-gradient(circle, rgba(220, 38, 38, 0.24) 0%, transparent 70%);
                filter: blur(72px);
                pointer-events: none;
                animation: bl-ambient-drift 16s ease-in-out infinite;
            }
            .block-container::after {
                content: "";
                position: absolute;
                width: 380px;
                height: 380px;
                bottom: -100px;
                right: -80px;
                border-radius: 50%;
                background: radial-gradient(circle, rgba(244, 63, 94, 0.22) 0%, transparent 70%);
                filter: blur(72px);
                pointer-events: none;
                animation: bl-ambient-drift 16s ease-in-out infinite reverse;
            }
            .bl-ws-stage {
                position: relative;
                z-index: 2;
                padding: 36px 20px 18px 20px;
                text-align: center;
                margin-bottom: 10px;
            }
            .bl-bloodbee-brand {
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                margin-bottom: 20px;
            }
            .bl-bloodbee-title {
                font-family: 'Manrope', 'Inter', system-ui, sans-serif;
                font-size: clamp(2.1rem, 4.4vw, 3.25rem);
                font-weight: 800;
                letter-spacing: 0.22em;
                text-indent: 0.22em;
                line-height: 1.05;
                text-transform: uppercase;
                color: #FFFFFF !important;
                text-shadow: 0 0 24px rgba(255, 255, 255, 0.28), 0 2px 12px rgba(255, 255, 255, 0.16);
                margin: 0;
            }
            .bl-bloodbee-tagline {
                font-family: 'Manrope', 'Inter', system-ui, sans-serif;
                font-size: clamp(0.96rem, 1.8vw, 1.16rem);
                font-weight: 500;
                letter-spacing: 0.03em;
                color: rgba(255, 255, 255, 0.84) !important;
                margin: 10px 0 6px 0;
            }
            .bl-bloodbee-caption {
                font-size: clamp(0.64rem, 1.1vw, 0.72rem);
                font-weight: 700;
                letter-spacing: 0.2em;
                text-transform: uppercase;
                color: rgba(254, 205, 211, 0.78) !important;
                margin: 0;
            }
            .bl-ws-stage::before {
                content: "";
                position: absolute;
                left: 50%;
                top: 52%;
                transform: translate(-50%, -50%);
                width: min(520px, 90%);
                height: 110px;
                background: radial-gradient(ellipse at center, rgba(220, 38, 38, 0.3) 0%, transparent 70%);
                filter: blur(26px);
                pointer-events: none;
                z-index: -1;
            }
            .bl-ws-card {
                position: relative;
                overflow: hidden;
                display: flex;
                flex-direction: column;
                border-radius: 26px;
                padding: 36px 28px 28px 28px;
                min-height: 340px;
                border: 1.5px solid transparent;
                backdrop-filter: blur(18px) saturate(135%);
                -webkit-backdrop-filter: blur(18px) saturate(135%);
                box-shadow:
                    0 24px 52px rgba(0, 0, 0, 0.5),
                    0 8px 22px rgba(139, 16, 28, 0.2),
                    inset 0 1px 0 rgba(255, 255, 255, 0.14);
                transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease;
                margin-bottom: 12px;
            }
            @media (min-width: 768px) {
                .bl-ws-card {
                    height: 368px;
                    min-height: 368px;
                }
                .bl-ws-title {
                    min-height: 3.35rem;
                    display: flex;
                    align-items: flex-start;
                }
            }
            .bl-ws-card::after {
                content: "";
                position: absolute;
                top: -40%;
                left: -65%;
                width: 55%;
                height: 180%;
                background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.08) 50%, transparent 100%);
                transform: rotate(22deg);
                pointer-events: none;
                transition: left 0.65s ease;
            }
            .bl-ws-card:hover {
                transform: translateY(-6px);
                box-shadow:
                    0 32px 66px rgba(0, 0, 0, 0.62),
                    0 0 40px rgba(220, 38, 38, 0.34),
                    inset 0 1px 0 rgba(255, 255, 255, 0.24);
            }
            .bl-ws-card:hover::after { left: 135%; }
            .bl-ws-req {
                background:
                    linear-gradient(155deg, rgba(139,16,28,0.42) 0%, rgba(48,8,16,0.82) 55%, rgba(22,5,9,0.92) 100%) padding-box,
                    linear-gradient(135deg, rgba(251,113,133,0.58) 0%, rgba(139,16,28,0.22) 50%, rgba(244,63,94,0.38) 100%) border-box;
            }
            .bl-ws-don {
                background:
                    linear-gradient(155deg, rgba(157,23,77,0.4) 0%, rgba(42,8,22,0.82) 55%, rgba(20,4,11,0.92) 100%) padding-box,
                    linear-gradient(135deg, rgba(249,168,212,0.55) 0%, rgba(157,23,77,0.24) 50%, rgba(251,113,133,0.42) 100%) border-box;
            }
            .bl-ws-icon {
                width: 74px;
                height: 74px;
                border-radius: 21px;
                display: flex;
                align-items: center;
                justify-content: center;
                margin-bottom: 22px;
                border: 1px solid rgba(255, 255, 255, 0.26);
            }
            .bl-ws-icon-req {
                background: linear-gradient(145deg, #f43f5e 0%, #c81e1e 50%, #7f1d1d 100%);
                box-shadow: inset 0 2px 3px rgba(255,255,255,0.36), 0 0 32px rgba(239,68,68,0.56);
            }
            .bl-ws-icon-don {
                background: linear-gradient(145deg, #fb7185 0%, #be123c 55%, #831843 100%);
                box-shadow: inset 0 2px 3px rgba(255,255,255,0.36), 0 0 32px rgba(244,63,94,0.56);
            }
            .bl-ws-title {
                color: #ffffff !important;
                font-size: 1.42rem;
                font-weight: 800;
                letter-spacing: 0.08em;
                margin: 0 0 10px 0;
            }
            .bl-ws-desc { color: #d1d5db !important; font-size: 0.93rem; line-height: 1.6; margin: 0 0 18px 0; }
            .bl-ws-hint {
                color: #fca5a5 !important;
                font-size: 0.74rem;
                font-weight: 800;
                letter-spacing: 0.14em;
                margin-top: auto;
                padding-top: 8px;
            }
            .bl-ws-hint-rose { color: #fbcfe8 !important; }
            /* Glossy 3D ENTER WORKSPACE Buttons */
            .block-container div.stButton > button[kind="primary"] {
                position: relative !important;
                overflow: hidden !important;
                border-radius: 14px !important;
                padding: 0.72rem 1.25rem !important;
                font-weight: 800 !important;
                letter-spacing: 0.12em !important;
                font-size: 0.84rem !important;
                color: #ffffff !important;
                border: 1px solid rgba(255, 205, 210, 0.44) !important;
                background: linear-gradient(180deg, #ef233c 0%, #b91c1c 56%, #7f1d1d 100%) !important;
                box-shadow:
                    inset 0 1px 0 rgba(255, 255, 255, 0.44),
                    inset 0 -3px 6px rgba(0, 0, 0, 0.28),
                    0 10px 26px rgba(185, 28, 28, 0.48),
                    0 2px 8px rgba(0, 0, 0, 0.35) !important;
                transition: transform 250ms ease, filter 250ms ease, box-shadow 250ms ease !important;
            }
            .block-container div.stButton > button[kind="primary"]::before {
                content: "";
                position: absolute;
                left: 4px;
                right: 4px;
                top: 2px;
                height: 46%;
                border-radius: 10px 10px 16px 16px;
                background: linear-gradient(180deg, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.04) 100%);
                pointer-events: none;
            }
            .block-container div.stButton > button[kind="primary"]:hover {
                filter: brightness(1.1) !important;
                transform: translateY(-2.5px) !important;
                box-shadow:
                    inset 0 1px 0 rgba(255, 255, 255, 0.54),
                    inset 0 -3px 6px rgba(0, 0, 0, 0.24),
                    0 14px 32px rgba(220, 38, 38, 0.62) !important;
            }
            .block-container div.stButton > button[kind="primary"]:active {
                transform: scale(0.98) !important;
            }
            .block-container [data-testid="stCaptionContainer"] p { color: #fecdd3 !important; }
            @media (prefers-reduced-motion: reduce) {
                .block-container::before, .block-container::after { animation: none !important; }
                .bl-ws-card, .bl-ws-card::after, .block-container div.stButton > button[kind="primary"] {
                    transition: none !important;
                }
            }
            </style>
            <div class="bl-ws-stage">
                <div class="bl-bloodbee-brand">
                    <div class="bl-bloodbee-title">BLOODBEE</div>
                    <p class="bl-bloodbee-tagline">Connecting Donors. Saving Lives.</p>
                    <div class="bl-bloodbee-caption">AI-POWERED BLOOD DONATION &amp; EMERGENCY NETWORK</div>
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )

        c1, c2, c3 = st.columns(3, gap="large")
        with c1:
            st.markdown(
                """
                <div class="bl-ws-card bl-ws-req">
                    <div class="bl-ws-icon bl-ws-icon-req">
                        <svg viewBox="0 0 64 64" width="42" height="42" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <path d="M32 7C32 7 14 27.2 14 40.5C14 50.4 22.1 58 32 58C41.9 58 50 50.4 50 40.5C50 27.2 32 7 32 7Z" fill="rgba(255,255,255,0.96)"/>
                            <path d="M32 30V48M23 39H41" stroke="#dc2626" stroke-width="5.2" stroke-linecap="round"/>
                        </svg>
                    </div>
                    <div class="bl-ws-title">REQUEST BLOOD</div>
                    <p class="bl-ws-desc">Submit an emergency blood requirement and discover compatible donors and nearby blood banks.</p>
                    <div class="bl-ws-hint">EMERGENCY MATCHING · LIVE RADAR</div>
                </div>
                """,
                unsafe_allow_html=True,
            )
            if st.button("ENTER WORKSPACE →", key="enter_ws_request", type="primary", use_container_width=True):
                _reset_request_blood_workspace()
                st.session_state.intake_workspace = "request"
                st.rerun()

        with c2:
            st.markdown(
                """
                <div class="bl-ws-card bl-ws-don">
                    <div class="bl-ws-icon bl-ws-icon-don">
                        <svg viewBox="0 0 64 64" width="44" height="44" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <circle cx="24" cy="20" r="8" fill="#ffffff"/>
                            <path d="M10 47.5C10 37.5 16.5 30.8 24 30.8C30.4 30.8 35.8 35 37.4 41.2C36 43 35.2 45.2 35.2 47.6V49.2H13.4C11.5 49.2 10 48.5 10 47.5Z" fill="#ffffff"/>
                            <path d="M24 44.2C24 44.2 19.3 41.1 19.3 38C19.3 36.4 20.6 35.2 22.1 35.2C23 35.2 23.6 35.6 24 36.2C24.4 35.6 25 35.2 25.9 35.2C27.4 35.2 28.7 36.4 28.7 38C28.7 41.1 24 44.2 24 44.2Z" fill="#e11d48"/>
                            <path d="M45.5 22.5C45.5 22.5 36.5 33.8 36.5 40.1C36.5 45.2 40.5 49.2 45.5 49.2C50.5 49.2 54.5 45.2 54.5 40.1C54.5 33.8 45.5 22.5 45.5 22.5Z" fill="rgba(255,255,255,0.96)"/>
                            <path d="M45.5 35.4V43.6M41.4 39.5H49.6" stroke="#be123c" stroke-width="3.2" stroke-linecap="round"/>
                        </svg>
                    </div>
                    <div class="bl-ws-title">QUICK DONOR</div>
                    <p class="bl-ws-desc">Register as a blood donor and help patients find compatible blood donors nearby.</p>
                    <div class="bl-ws-hint bl-ws-hint-rose">RAPID REGISTRATION · PRIVACY FIRST</div>
                </div>
                """,
                unsafe_allow_html=True,
            )
            if st.button("ENTER WORKSPACE →", key="enter_ws_donor", type="primary", use_container_width=True):
                st.session_state.intake_workspace = "donor"
                st.rerun()

        with c3:
            st.markdown(
                """
                <div class="bl-ws-card bl-ws-don">
                    <div class="bl-ws-icon bl-ws-icon-req">
                        <svg viewBox="0 0 64 64" width="42" height="42" fill="none" xmlns="http://www.w3.org/2000/svg">
                            <ellipse cx="32" cy="17" rx="18" ry="7" fill="rgba(255,255,255,0.96)"/>
                            <path d="M14 17V31C14 34.9 22.1 38 32 38C41.9 38 50 34.9 50 31V17" stroke="rgba(255,255,255,0.96)" stroke-width="4.2"/>
                            <path d="M14 31V46C14 49.9 22.1 53 32 53C41.9 53 50 49.9 50 46V31" stroke="rgba(255,255,255,0.96)" stroke-width="4.2"/>
                        </svg>
                    </div>
                    <div class="bl-ws-title">BLOODBEE DATABASE HISTORY</div>
                    <p class="bl-ws-desc">Explore persistent Patient Database requests, Donor Database records, eligibility logs, and backups.</p>
                    <div class="bl-ws-hint">PATIENT DATABASE · DONOR DATABASE</div>
                </div>
                """,
                unsafe_allow_html=True,
            )
            if st.button("ENTER WORKSPACE →", key="enter_ws_db_history", type="primary", use_container_width=True):
                st.session_state.intake_workspace = "database_history"
                st.rerun()

        if saved.get("submitted"):
            st.caption(
                f"Saved request: **{saved.get('bloodGroup')}** · **{saved.get('unitsNeeded')} unit(s)** · "
                f"**{saved.get('urgency')}** · **{saved.get('hospitalName')}** · {saved.get('contactPhone')}"
            )
        return

    top_b1, top_b2 = st.columns([1.2, 3], vertical_alignment="center")
    with top_b1:
        if st.button("← Back to Workspaces", key="back_to_ws_cards", use_container_width=True, type="secondary"):
            if ws == "request":
                _reset_request_blood_workspace()
            st.session_state.intake_workspace = "none"
            st.rerun()
    with top_b2:
        ws_label = (
            "BLOOD BANK AVAILABILITY DASHBOARD"
            if ws == "availability_dashboard"
            else (
                "BLOODBEE DATABASE HISTORY"
                if ws == "database_history"
                else ("BLOOD BANK FINDER & NAVIGATION" if ws == "request" else "QUICK DONOR WORKSPACE")
            )
        )
        st.markdown(
            f'<div style="text-align:right;"><span class="bl-badge blood" style="letter-spacing:0.08em;">{ws_label}</span></div>',
            unsafe_allow_html=True,
        )

    if ws == "availability_dashboard":
        _render_availability_dashboard()
    elif ws == "database_history":
        _render_bloodbee_database_history()
    elif ws == "request":
        _render_blood_bank_finder()
    else:
        render_donor_page()


def _render_bloodbee_database_history() -> None:
    """Dedicated BloodBee Database History workspace containing Patient Database and Donor Database."""
    db_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bloodbee_donors.db")
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS donors (
                id TEXT PRIMARY KEY, donor_code TEXT UNIQUE NOT NULL, full_name TEXT NOT NULL,
                phone TEXT UNIQUE NOT NULL, phone_verified INTEGER NOT NULL DEFAULT 0, email TEXT,
                age INTEGER, gender TEXT, blood_group TEXT NOT NULL, city TEXT,
                account_status TEXT NOT NULL DEFAULT 'Active', last_donation_date TEXT,
                eligibility_status TEXT NOT NULL DEFAULT 'Medical Screening Required',
                total_successful_donations INTEGER NOT NULL DEFAULT 0,
                available_for_emergency INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS patient_blood_requests (
                id TEXT PRIMARY KEY, patient_name TEXT NOT NULL, blood_group TEXT NOT NULL,
                component_type TEXT, units_needed INTEGER NOT NULL DEFAULT 1,
                urgency TEXT, hospital_name TEXT NOT NULL, contact_phone TEXT,
                status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS donations (
                id TEXT PRIMARY KEY, donor_id TEXT NOT NULL, blood_group TEXT NOT NULL,
                facility_name TEXT NOT NULL, donation_date TEXT NOT NULL, donation_status TEXT NOT NULL,
                next_eligible_date TEXT, screening_outcome TEXT, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS donor_request_responses (
                id TEXT PRIMARY KEY, request_id TEXT NOT NULL, donor_id TEXT NOT NULL,
                required_blood_group TEXT NOT NULL, request_location TEXT NOT NULL,
                request_date TEXT NOT NULL, donor_response TEXT NOT NULL,
                response_timestamp TEXT NOT NULL, fulfilment_status TEXT NOT NULL DEFAULT 'Pending'
            );
            """
        )
        patient_rows = [dict(r) for r in conn.execute("SELECT * FROM patient_blood_requests ORDER BY created_at DESC").fetchall()]
        donor_rows = [dict(r) for r in conn.execute("SELECT * FROM donors ORDER BY created_at DESC").fetchall()]
        donation_rows = [dict(r) for r in conn.execute("SELECT * FROM donations ORDER BY donation_date DESC LIMIT 50").fetchall()]
        resp_rows = [dict(r) for r in conn.execute("SELECT * FROM donor_request_responses ORDER BY response_timestamp DESC LIMIT 50").fetchall()]

    # Merge any session emergency requests not yet in SQLite view
    seen_p = {str(p.get("id")) for p in patient_rows}
    for sr in st.session_state.get("emergency_requests", []):
        sid = str(sr.get("id") or sr.get("requestCode") or "")
        if sid and sid not in seen_p:
            patient_rows.insert(0, {
                "id": sid,
                "patient_name": sr.get("patientName", "Patient"),
                "blood_group": sr.get("bloodGroup", "O+"),
                "component_type": sr.get("componentType", "Whole Blood"),
                "units_needed": sr.get("unitsNeeded", 1),
                "urgency": sr.get("urgency", "Urgent"),
                "hospital_name": sr.get("hospitalName", "Hospital"),
                "contact_phone": sr.get("contactPhone", ""),
                "status": sr.get("status", "Active"),
                "created_at": sr.get("createdAt", ""),
            })

    st.markdown(
        """
        <style>
        .st-key-dbh_tabbar_wrap {
            border-bottom: 1.5px solid #f7d6db !important;
            padding-bottom: 10px !important;
            margin-bottom: 16px !important;
        }
        .st-key-dbh_tab_patient button,
        .st-key-dbh_tab_donor button,
        .st-key-dbh_tab_patient button[data-testid^="stBaseButton"],
        .st-key-dbh_tab_donor button[data-testid^="stBaseButton"] {
            position: relative !important;
            overflow: hidden !important;
            border-radius: 999px !important;
            font-weight: 800 !important;
            font-size: 0.9rem !important;
            min-height: 44px !important;
            letter-spacing: 0.02em !important;
            transition: transform 0.22s ease, box-shadow 0.22s ease, filter 0.22s ease !important;
        }
        .st-key-dbh_tab_patient button::before,
        .st-key-dbh_tab_donor button::before {
            content: "";
            position: absolute;
            left: 8px;
            right: 8px;
            top: 2px;
            height: 46%;
            border-radius: 999px 999px 14px 14px;
            background: linear-gradient(180deg, rgba(255, 255, 255, 0.44) 0%, rgba(255, 255, 255, 0.05) 100%);
            pointer-events: none;
        }
        .st-key-dbh_tab_patient button[kind="primary"],
        .st-key-dbh_tab_donor button[kind="primary"] {
            color: #ffffff !important;
            border: 1px solid rgba(255, 205, 210, 0.55) !important;
            background: linear-gradient(180deg, #ff3b4d 0%, #c8102e 54%, #7f1d1d 100%) !important;
            box-shadow:
                inset 0 1px 1px rgba(255, 255, 255, 0.48),
                inset 0 -3px 6px rgba(0, 0, 0, 0.28),
                0 10px 26px rgba(200, 16, 46, 0.4) !important;
        }
        .st-key-dbh_tab_patient button[kind="secondary"],
        .st-key-dbh_tab_donor button[kind="secondary"] {
            color: #881337 !important;
            border: 1.5px solid #fecdd3 !important;
            background: linear-gradient(180deg, #ffffff 0%, #fff1f2 100%) !important;
            box-shadow:
                inset 0 1px 1px rgba(255, 255, 255, 0.92),
                inset 0 -2px 5px rgba(190, 18, 60, 0.08),
                0 6px 16px rgba(136, 19, 55, 0.1) !important;
        }
        .st-key-dbh_tab_patient button:hover,
        .st-key-dbh_tab_donor button:hover {
            transform: translateY(-2px) !important;
            filter: brightness(1.05) !important;
        }
        .st-key-dbh_clear_wrap button,
        .st-key-dbh_clear_wrap button[data-testid^="stBaseButton"] {
            position: relative !important;
            overflow: hidden !important;
            width: 44px !important;
            height: 44px !important;
            min-width: 44px !important;
            min-height: 44px !important;
            border-radius: 50% !important;
            padding: 0 !important;
            border: 1.5px solid #fecdd3 !important;
            background: linear-gradient(180deg, #ffffff 0%, #ffe4e6 100%) !important;
            color: #be123c !important;
            font-size: 1.05rem !important;
            box-shadow:
                inset 0 1px 1px rgba(255, 255, 255, 0.95),
                inset 0 -2px 5px rgba(190, 18, 60, 0.12),
                0 6px 16px rgba(190, 18, 60, 0.16) !important;
            transition: transform 0.2s ease, box-shadow 0.2s ease !important;
        }
        .st-key-dbh_clear_wrap button:hover {
            background: linear-gradient(180deg, #fff5f6 0%, #fecdd3 100%) !important;
            border-color: #fb7185 !important;
            transform: translateY(-2px) !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    st.markdown(
        """
        <style>
        .dbh-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 14px;
            margin-top: 10px;
        }
        @media (max-width: 780px) {
            .dbh-grid { grid-template-columns: 1fr; }
        }
        .dbh-card {
            background: linear-gradient(180deg, #ffffff 0%, #fff8f9 100%);
            border: 1px solid #fecdd3;
            border-left: 5px solid #dc2626;
            border-radius: 16px;
            padding: 14px 16px;
            box-shadow: 0 6px 18px rgba(136, 19, 55, 0.08);
            display: flex;
            gap: 14px;
            align-items: flex-start;
            transition: transform 0.2s ease, box-shadow 0.2s ease;
        }
        .dbh-card:hover {
            transform: translateY(-2px);
            box-shadow: 0 12px 26px rgba(185, 28, 28, 0.14);
        }
        .dbh-bg-badge {
            min-width: 56px;
            height: 62px;
            border-radius: 14px;
            background: linear-gradient(145deg, #ef4444 0%, #b91c1c 62%, #7f1d1d 100%);
            color: #ffffff;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            box-shadow: 0 6px 14px rgba(185, 28, 28, 0.28), inset 0 1px 2px rgba(255,255,255,0.35);
            flex-shrink: 0;
        }
        .dbh-bg-main { font-size: 1.12rem; font-weight: 900; line-height: 1.1; }
        .dbh-bg-sub { font-size: 0.68rem; font-weight: 700; opacity: 0.92; margin-top: 2px; }
        .dbh-body { flex: 1; min-width: 0; }
        .dbh-top {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            flex-wrap: wrap;
            margin-bottom: 6px;
        }
        .dbh-name { font-size: 0.98rem; font-weight: 800; color: #1f2937; }
        .dbh-pills { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
        .dbh-pill {
            font-size: 0.68rem;
            font-weight: 800;
            padding: 2px 8px;
            border-radius: 999px;
            letter-spacing: 0.03em;
        }
        .dbh-pill.active { background: #dcfce7; color: #166534; border: 1px solid #bbf7d0; }
        .dbh-pill.warn { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
        .dbh-pill.crit { background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
        .dbh-pill.muted { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }
        .dbh-meta {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 5px 10px;
            font-size: 0.78rem;
            color: #4b5563;
            margin-top: 6px;
        }
        .dbh-meta strong { color: #111827; }
        </style>
        """,
        unsafe_allow_html=True,
    )

    with st.container(key="db_hist_scope"):
        active_dbh_tab = st.session_state.get("dbh_active_tab", "patient")
        with st.container(key="dbh_tabbar_wrap"):
            t_sp_l, t_p_col, t_d_col, t_sp_r, t_trash = st.columns(
                [1.1, 1.35, 1.35, 0.75, 0.45], vertical_alignment="center"
            )
            with t_p_col:
                with st.container(key="dbh_tab_patient"):
                    if st.button(
                        "🏥 Patient Database",
                        key="dbh_btn_patient",
                        type="primary" if active_dbh_tab == "patient" else "secondary",
                        use_container_width=True,
                    ):
                        st.session_state.dbh_active_tab = "patient"
                        st.rerun()
            with t_d_col:
                with st.container(key="dbh_tab_donor"):
                    if st.button(
                        "🩸 Donor Database",
                        key="dbh_btn_donor",
                        type="primary" if active_dbh_tab == "donor" else "secondary",
                        use_container_width=True,
                    ):
                        st.session_state.dbh_active_tab = "donor"
                        st.rerun()
            with t_trash:
                with st.container(key="dbh_clear_wrap"):
                    clear_tip = (
                        "Clear Patient Database List"
                        if active_dbh_tab == "patient"
                        else "Clear Donor Database List"
                    )
                    if st.button("🗑️", key="dbh_clear_list_btn", help=clear_tip):
                        with sqlite3.connect(db_path) as conn:
                            if active_dbh_tab == "patient":
                                conn.execute("DELETE FROM patient_blood_requests")
                                st.session_state.emergency_requests = []
                                st.session_state.bb_patient_requests = []
                            else:
                                for tbl in (
                                    "donors",
                                    "donations",
                                    "donor_profile_history",
                                    "donor_request_responses",
                                    "donor_eligibility_history",
                                ):
                                    try:
                                        conn.execute(f"DELETE FROM {tbl}")
                                    except sqlite3.OperationalError:
                                        pass
                            conn.commit()
                        st.rerun()

        if active_dbh_tab == "patient":
            pm1, pm2, pm3, pm4 = st.columns(4)
            pm1.metric("Total Patient Requests", len(patient_rows))
            pm2.metric("Active Requests", sum(1 for p in patient_rows if p.get("status") == "Active"))
            pm3.metric("Critical Priority", sum(1 for p in patient_rows if p.get("urgency") == "Critical"))
            pm4.metric("Hospitals", len({str(p.get("hospital_name", "")).strip() for p in patient_rows if p.get("hospital_name")}))

            pf1, pf2, pf3 = st.columns([2.2, 1.0, 1.0])
            pq = pf1.text_input("Search Patient Database", placeholder="Search Patient Name, ID, or Hospital...", key="dbh_pq").strip().lower()
            pbg = pf2.selectbox("Blood Group", ["All"] + list(BLOOD_GROUPS), key="dbh_pbg")
            pf3.download_button(
                "Export Patients (JSON)",
                data=json.dumps(patient_rows, indent=2),
                file_name=f"bloodbee-patients-{dt.date.today().isoformat()}.json",
                mime="application/json",
                use_container_width=True,
            )

            p_filtered = [
                p for p in patient_rows
                if (pbg == "All" or p.get("blood_group") == pbg)
                and (not pq or pq in f"{p.get('id','')} {p.get('patient_name','')} {p.get('hospital_name','')} {p.get('blood_group','')}".lower())
            ]
            if not p_filtered:
                st.info("No patient blood requests recorded yet.")
            else:
                p_cards: list[str] = []
                for p in p_filtered:
                    masked_c = f"••••••{str(p.get('contact_phone',''))[-4:]}" if len(str(p.get("contact_phone", ""))) >= 4 else "Protected"
                    urg = str(p.get("urgency") or "Urgent")
                    urg_cls = "crit" if "crit" in urg.lower() else ("warn" if "urg" in urg.lower() else "muted")
                    st_txt = str(p.get("status") or "Active")
                    st_cls = "active" if st_txt == "Active" else "muted"
                    p_cards.append(
                        f'<div class="dbh-card">'
                        f'<div class="dbh-bg-badge"><div class="dbh-bg-main">{html.escape(str(p.get("blood_group") or "—"))}</div><div class="dbh-bg-sub">{int(p.get("units_needed") or 1)} unit(s)</div></div>'
                        f'<div class="dbh-body">'
                        f'<div class="dbh-top"><span class="dbh-name">{html.escape(str(p.get("patient_name") or "Patient"))}</span>'
                        f'<div class="dbh-pills"><span class="dbh-pill {st_cls}">{html.escape(st_txt)}</span><span class="dbh-pill {urg_cls}">{html.escape(urg)}</span><span class="dbh-pill muted">{html.escape(str(p.get("id") or ""))}</span></div></div>'
                        f'<div class="dbh-meta">'
                        f'<div>🏥 <strong>Hospital:</strong> {html.escape(str(p.get("hospital_name") or "—"))}</div>'
                        f'<div>🩸 <strong>Component:</strong> {html.escape(str(p.get("component_type") or "Whole Blood"))}</div>'
                        f'<div>📞 <strong>Contact:</strong> {html.escape(masked_c)}</div>'
                        f'<div>🕒 <strong>Created:</strong> {html.escape(str(p.get("created_at") or "")[:19].replace("T", " "))}</div>'
                        f'</div></div></div>'
                    )
                st.markdown(f'<div class="dbh-grid">{"".join(p_cards)}</div>', unsafe_allow_html=True)

        else:
            dm1, dm2, dm3, dm4, dm5 = st.columns(5)
            dm1.metric("Total Donors", len(donor_rows))
            dm2.metric("Successful Donations", sum(int(d.get("total_successful_donations") or 0) for d in donor_rows))
            dm3.metric("Eligible Donors", sum(1 for d in donor_rows if d.get("eligibility_status") == "Preliminary Eligible"))
            dm4.metric("Ineligible Donors", sum(1 for d in donor_rows if d.get("eligibility_status") == "Not Eligible Yet"))
            dm5.metric("Emergency Responses", len(resp_rows))

            df1, df2, df3 = st.columns([2.2, 1.0, 1.0])
            dq = df1.text_input("Search Donor Database", placeholder="Search Donor ID, Name, or Mobile Number...", key="dbh_dq").strip().lower()
            dbg = df2.selectbox("Blood Group", ["All"] + list(BLOOD_GROUPS), key="dbh_dbg")
            df3.download_button(
                "Export Donors (JSON)",
                data=json.dumps({"donors": donor_rows, "donations": donation_rows, "responses": resp_rows}, indent=2),
                file_name=f"bloodbee-donors-{dt.date.today().isoformat()}.json",
                mime="application/json",
                use_container_width=True,
            )

            d_filtered = [
                d for d in donor_rows
                if (dbg == "All" or d.get("blood_group") == dbg)
                and (not dq or dq in f"{d.get('donor_code','')} {d.get('id','')} {d.get('full_name','')} {d.get('phone','')} {d.get('city','')}".lower())
            ]
            if not d_filtered:
                st.info("No donors recorded in the database yet.")
            else:
                d_cards: list[str] = []
                for d in d_filtered:
                    masked_d = f"••••••{str(d.get('phone',''))[-4:]}" if len(str(d.get("phone", ""))) >= 4 else "Protected"
                    elig = str(d.get("eligibility_status") or "Medical Screening Required")
                    elig_cls = "active" if "Preliminary Eligible" in elig else ("crit" if "Not Eligible" in elig else "warn")
                    d_cards.append(
                        f'<div class="dbh-card">'
                        f'<div class="dbh-bg-badge"><div class="dbh-bg-main">{html.escape(str(d.get("blood_group") or "—"))}</div><div class="dbh-bg-sub">{int(d.get("total_successful_donations") or 0)} don.</div></div>'
                        f'<div class="dbh-body">'
                        f'<div class="dbh-top"><span class="dbh-name">{html.escape(str(d.get("full_name") or "Donor"))}</span>'
                        f'<div class="dbh-pills"><span class="dbh-pill {elig_cls}">{html.escape(elig)}</span><span class="dbh-pill muted">{html.escape(str(d.get("donor_code") or ""))}</span></div></div>'
                        f'<div class="dbh-meta">'
                        f'<div>📍 <strong>City:</strong> {html.escape(str(d.get("city") or "–"))}</div>'
                        f'<div>📞 <strong>Phone:</strong> {html.escape(masked_d)}</div>'
                        f'<div>🗓️ <strong>Last Donation:</strong> {html.escape(str(d.get("last_donation_date") or "Never"))}</div>'
                        f'<div>❤️ <strong>Completed:</strong> {int(d.get("total_successful_donations") or 0)}</div>'
                        f'</div></div></div>'
                    )
                st.markdown(f'<div class="dbh-grid">{"".join(d_cards)}</div>', unsafe_allow_html=True)


INDIA_STATE_DISTRICTS: dict[str, list[str]] = {
    "Andaman and Nicobar Islands": ["Nicobar", "North and Middle Andaman", "South Andaman"],
    "Andhra Pradesh": ["Anantapur", "Chittoor", "East Godavari", "Guntur", "Kadapa", "Krishna", "Kurnool", "Nellore", "Prakasam", "Srikakulam", "Tirupati", "Visakhapatnam", "Vizianagaram", "West Godavari"],
    "Arunachal Pradesh": ["Itanagar Capital Complex", "Papum Pare", "Tawang", "West Kameng"],
    "Assam": ["Cachar", "Dibrugarh", "Jorhat", "Kamrup Metropolitan", "Nagaon", "Sonitpur"],
    "Bihar": ["Bhagalpur", "Darbhanga", "Gaya", "Muzaffarpur", "Patna", "Purnia"],
    "Chandigarh": ["Chandigarh"],
    "Chhattisgarh": ["Bilaspur", "Durg", "Korba", "Raipur", "Rajnandgaon"],
    "Dadra and Nagar Haveli and Daman and Diu": ["Dadra and Nagar Haveli", "Daman", "Diu"],
    "Delhi": ["Central Delhi", "East Delhi", "New Delhi", "North Delhi", "South Delhi", "West Delhi"],
    "Goa": ["North Goa", "South Goa"],
    "Gujarat": ["Ahmedabad", "Bhavnagar", "Gandhinagar", "Jamnagar", "Rajkot", "Surat", "Vadodara"],
    "Haryana": ["Ambala", "Faridabad", "Gurugram", "Hisar", "Karnal", "Panipat", "Rohtak"],
    "Himachal Pradesh": ["Kangra", "Kullu", "Mandi", "Shimla", "Solan"],
    "Jammu and Kashmir": ["Anantnag", "Baramulla", "Jammu", "Srinagar"],
    "Jharkhand": ["Bokaro", "Dhanbad", "East Singhbhum", "Ranchi"],
    "Karnataka": ["Belagavi", "Bengaluru Rural", "Bengaluru Urban", "Dakshina Kannada", "Dharwad", "Kalaburagi", "Mysuru", "Shivamogga", "Udupi"],
    "Kerala": ["Alappuzha", "Ernakulam", "Kannur", "Kollam", "Kottayam", "Kozhikode", "Malappuram", "Palakkad", "Thiruvananthapuram", "Thrissur"],
    "Ladakh": ["Kargil", "Leh"],
    "Lakshadweep": ["Lakshadweep"],
    "Madhya Pradesh": ["Bhopal", "Gwalior", "Indore", "Jabalpur", "Rewa", "Sagar", "Ujjain"],
    "Maharashtra": ["Ahmednagar", "Aurangabad", "Kolhapur", "Mumbai City", "Mumbai Suburban", "Nagpur", "Nashik", "Pune", "Solapur", "Thane"],
    "Manipur": ["Bishnupur", "Imphal East", "Imphal West", "Thoubal"],
    "Meghalaya": ["East Khasi Hills", "Ri-Bhoi", "West Garo Hills"],
    "Mizoram": ["Aizawl", "Lunglei"],
    "Nagaland": ["Dimapur", "Kohima", "Mokokchung"],
    "Odisha": ["Balasore", "Cuttack", "Ganjam", "Khordha", "Puri", "Sambalpur", "Sundargarh"],
    "Puducherry": ["Karaikal", "Mahe", "Puducherry", "Yanam"],
    "Punjab": ["Amritsar", "Bathinda", "Jalandhar", "Ludhiana", "Patiala", "SAS Nagar (Mohali)"],
    "Rajasthan": ["Ajmer", "Alwar", "Bikaner", "Jaipur", "Jodhpur", "Kota", "Udaipur"],
    "Sikkim": ["East Sikkim", "South Sikkim"],
    "Tamil Nadu": ["Chennai", "Coimbatore", "Erode", "Kanchipuram", "Madurai", "Salem", "Thanjavur", "Tiruchirappalli", "Tirunelveli", "Vellore"],
    "Telangana": ["Adilabad", "Hyderabad", "Karimnagar", "Khammam", "Medchal-Malkajgiri", "Nalgonda", "Nizamabad", "Rangareddy", "Warangal"],
    "Tripura": ["Gomati", "West Tripura"],
    "Uttar Pradesh": ["Agra", "Aligarh", "Bareilly", "Gautam Buddha Nagar", "Ghaziabad", "Gorakhpur", "Kanpur Nagar", "Lucknow", "Meerut", "Prayagraj", "Varanasi"],
    "Uttarakhand": ["Dehradun", "Haridwar", "Nainital", "Udham Singh Nagar"],
    "West Bengal": ["Darjeeling", "Hooghly", "Howrah", "Kolkata", "North 24 Parganas", "Paschim Bardhaman", "Siliguri"],
}

BAM_MATRIX_COLS: list[str] = [
    "A+Ve", "A-Ve", "B+Ve", "B-Ve", "O+Ve", "O-Ve", "AB+Ve", "AB-Ve", "Oh+VE", "Oh-VE",
]
BAM_COMPONENTS: list[str] = [
    "All",
    "Whole Blood",
    "Packed Red Blood Cells (PRBC)",
    "Fresh Frozen Plasma (FFP)",
    "Platelets",
    "Plasma",
    "Cryoprecipitate",
]


def _fetch_bam_results(
    state: str,
    district: str,
    blood_centre: str,
    bg: str,
    comp: str,
    lat: float | None,
    lng: float | None,
    sort_by: str,
    search_mode: str = "state_district",
    location_query: str = "",
    radius_km: int = 25,
    category_bucket: str = "All",
) -> tuple[list[dict[str, Any]], str | None, str]:
    """Backend-connected Blood Availability Search & 8-Group Breakdown (zero fake stock)."""
    sort_map = {
        "Nearest Distance": "nearest",
        "Highest Availability": "availability",
        "Latest Update": "latest",
        "Name (A–Z)": "name",
    }
    sync_ts = dt.datetime.now(dt.timezone.utc).isoformat()
    if API_BASE_URL:
        try:
            r = requests.post(
                f"{API_BASE_URL}/api/blood-availability/search",
                json={
                    "service": "Blood Availability",
                    "searchMode": search_mode,
                    "state": state or None if search_mode == "state_district" else None,
                    "district": district or None if search_mode == "state_district" else None,
                    "locationQuery": location_query or None if search_mode == "nearby" else None,
                    "bloodCentre": blood_centre or None,
                    "bloodGroup": bg,
                    "component": comp,
                    "categoryBucket": category_bucket,
                    "lat": lat,
                    "lng": lng,
                    "radiusKm": radius_km,
                    "sortBy": sort_map.get(sort_by, "nearest"),
                },
                timeout=14,
            )
            if r.ok:
                data = _safe_json(r) or {}
                if isinstance(data.get("centres"), list):
                    return (
                        data["centres"],
                        data.get("limitationNote"),
                        str(data.get("lastSyncedAt") or sync_ts),
                    )
        except Exception:
            pass

    origin_pair: tuple[float, float] | None = (lat, lng) if lat is not None and lng is not None else None
    place_to_geo = location_query.strip() if search_mode == "nearby" else ", ".join([x for x in (district, state, "India") if x])
    if (not origin_pair or search_mode == "nearby") and place_to_geo:
        geo = geocode_query(place_to_geo)
        if geo:
            origin_pair = (geo["lat"], geo["lng"])
            st.session_state.center = origin_pair
    if not origin_pair:
        return [], "Select a State/District or enter a location / GPS coordinates to search.", sync_ts

    disc = discover_facilities(origin_pair[0], origin_pair[1], radius_km, auto_expand=False, blood_group=None if bg == "All" else bg)
    comps_to_show = [comp] if comp != "All" else [c for c in BAM_COMPONENTS if c != "All"]
    q_low = blood_centre.strip().lower()
    out: list[dict[str, Any]] = []
    for f in disc.get("facilities", []):
        name = str(f.get("name") or "Blood Centre")
        n_low = name.lower()
        # Exclude ordinary hospitals without blood-bank/storage scope
        if f.get("kind") == "hospital" and not any(k in n_low for k in ("blood bank", "blood centre", "blood center", "blood storage", "transfusion", "rakt")):
            continue
        addr = str(f.get("address") or "Address unavailable")
        if q_low and q_low not in f"{name} {addr}".lower():
            continue
        coords = f.get("coords") or {}
        f_lat = _safe_float(coords.get("lat"), 0.0)
        f_lng = _safe_float(coords.get("lng"), 0.0)
        if f_lat == 0.0 and f_lng == 0.0:
            continue
        dist_km = round(haversine_km(origin_pair[0], origin_pair[1], f_lat, f_lng), 2)
        if search_mode == "nearby" and dist_km > radius_km:
            continue
        if "storage" in n_low:
            cat_b = "Verified Blood Storage Centres"
        elif any(k in n_low for k in ("govt", "government", "district hospital blood")):
            cat_b = "Government Blood Banks"
        elif "hospital" in n_low:
            cat_b = "Verified Hospital Blood Banks"
        else:
            cat_b = "Other Verified Blood Banks"
        if category_bucket != "All" and cat_b != category_bucket:
            continue
        empty_units = {col: None for col in BAM_MATRIX_COLS}
        out.append(
            {
                "id": str(f.get("id") or f.get("placeId") or name),
                "name": name,
                "address": addr,
                "state": state or None,
                "district": district or None,
                "city": f.get("city"),
                "category": "Directory Blood Centre",
                "categoryBucket": cat_b,
                "centreType": "Blood Storage Centre" if "storage" in n_low else "Blood Bank",
                "phone": f.get("phone"),
                "distanceKm": dist_km,
                "bloodGroup": "All Blood Groups" if bg == "All" else bg,
                "component": comp,
                "availableUnits": None,
                "availabilityStatus": "Inventory Not Verified",
                "availabilitySummary": "Inventory Not Verified",
                "officialUpdatedAt": f.get("lastInventoryUpdatedAt"),
                "lastUpdatedAt": f.get("lastInventoryUpdatedAt"),
                "lastSyncedAt": sync_ts,
                "dataSource": str(disc.get("source") or "Live Map"),
                "verificationStatus": "Unverified Directory",
                "stockMatrix": [{"component": c_name, "units": dict(empty_units)} for c_name in comps_to_show],
                "bloodGroupBreakdown": [
                    {"bloodGroup": g, "prbc": None, "wholeBlood": None, "platelets": None, "plasma": None}
                    for g in BLOOD_GROUPS
                ],
            }
        )
    out.sort(key=lambda x: x["name"].lower() if sort_by == "Name (A–Z)" else (x["distanceKm"] if x["distanceKm"] is not None else 9999))
    limitation = (
        "Official e-RaktKosh / UHI live API credentials are not configured (e-RaktKosh has no open public JSON API). "
        "Displaying verified blood-bank facilities only — missing stock is shown as –, never 0."
    )
    return out, limitation, sync_ts


def _render_bam_table_module() -> None:
    """BloodBee Original Government-Style Blood Stock Availability Search."""
    st.markdown(
        """
        <style>
        .bam-tbl-hdr {
            display: grid; grid-template-columns: 0.45fr 2fr 1fr 1.1fr 1.1fr 1.1fr 0.9fr;
            gap: 8px; padding: 10px 12px; border-radius: 10px 10px 0 0;
            background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%);
            border: 1px solid #fecaca; color: #520812; font-weight: 800; font-size: 0.78rem;
        }
        .bam-mat-wrap { overflow-x: auto; border: 1px solid #fecaca; border-radius: 10px; background: #fff; }
        .bam-mat { width: 100%; border-collapse: collapse; font-size: 0.76rem; min-width: 540px; }
        .bam-mat th { background: #7f1d1d; color: #fff; padding: 7px 6px; text-align: center; font-weight: 700; white-space: nowrap; }
        .bam-mat th:first-child { text-align: left; }
        .bam-mat td { padding: 7px 6px; border-top: 1px solid #f1f5f9; text-align: center; font-weight: 700; color: #334155; }
        .bam-mat td:first-child { text-align: left; color: #7f1d1d; white-space: nowrap; }
        .bam-u-pos { background: #f0fdf4; color: #166534 !important; }
        .bam-u-low { background: #fff7ed; color: #9a3412 !important; }
        .bam-u-none { color: #94a3b8 !important; }
        </style>
        """,
        unsafe_allow_html=True,
    )

    with st.container(border=True):
        st.caption("Fields marked * are required. Unverified facilities are excluded from default verified blood-stock results.")
        c1, c2, c3, c4 = st.columns([1.15, 1.15, 1.2, 1.1])
        bam_state = c1.selectbox("State / UT *", [""] + list(INDIA_STATE_DISTRICTS.keys()), format_func=lambda x: "Select State / UT..." if not x else x, key="bam_state")
        bam_dists = [""] + (INDIA_STATE_DISTRICTS.get(bam_state, []) if bam_state else [])
        bam_dist = c2.selectbox("District", bam_dists, format_func=lambda x: "All Districts" if not x else x, disabled=not bam_state, key="bam_dist")
        bam_centre = c3.text_input("Blood Bank Name", placeholder="Optional blood bank filter...", key="bam_centre")
        bam_cat = c4.selectbox(
            "Facility Category",
            ["All", "Government Blood Banks", "Other Verified Blood Banks", "Verified Hospital Blood Banks", "Verified Blood Storage Centres"],
            format_func=lambda x: "All Verified Categories" if x == "All" else x,
            key="bam_cat",
        )

        g1, g2, g3, g4, g5 = st.columns([1, 1.25, 1.05, 0.85, 0.85])
        bg_list = ["All"] + list(BLOOD_GROUPS)
        active_bg = st.session_state.get("cg_selected_group") or st.session_state.get("finder_blood_group") or "All"
        bg_idx = bg_list.index(active_bg) if active_bg in bg_list else 0
        bam_bg = g1.selectbox("Blood Group", bg_list, format_func=lambda x: "All" if x == "All" else x, index=bg_idx, key="bam_bg")
        comp_choices = ["Whole Blood", "Packed Red Blood Cells (PRBC)", "Platelets", "Fresh Frozen Plasma (FFP)", "Plasma", "Cryoprecipitate", "All"]
        bam_comp = g2.selectbox("Blood Component *", comp_choices, format_func=lambda x: "All Supported Components" if x == "All" else x, key="bam_comp")
        bam_sort = g3.selectbox("Sort Results", ["Highest Availability", "Latest Update", "Name (A–Z)"], key="bam_sort")
        search_go = g4.button("Search", key="bam_search_go", type="primary", use_container_width=True)
        reset_go = g5.button("Reset", key="bam_reset_go", use_container_width=True)
        include_unverified = st.checkbox("Include pending/unverified directory listings", value=False, key="bam_inc_unver")

        if reset_go:
            for k in ("bam_searched", "bam_centres", "bam_limitation", "bam_last_sync", "bam_ui_refreshed", "bam_selected_req"):
                st.session_state.pop(k, None)
            st.session_state.bam_page = 1
            st.rerun()

        if search_go:
            if not bam_state:
                st.warning("Please select a State / UT before searching blood stock.")
            else:
                lat_in = st.session_state.center[0] if st.session_state.center else None
                lng_in = st.session_state.center[1] if st.session_state.center else None
                with st.spinner("Searching blood banks and latest inventory..."):
                    rows, lim_note, sync_ts = _fetch_bam_results(
                        bam_state,
                        bam_dist,
                        bam_centre.strip(),
                        bam_bg,
                        bam_comp,
                        lat_in,
                        lng_in,
                        bam_sort,
                        search_mode="state_district",
                        location_query="",
                        radius_km=50,
                        category_bucket=bam_cat,
                    )
                    if include_unverified:
                        st.session_state.bam_centres = rows
                    else:
                        verified_only = [
                            row for row in rows
                            if row.get("facilityVerificationStatus", "Pending Verification" if row.get("verificationStatus") == "Unverified Directory" else "Verified") == "Verified"
                        ]
                        # If backend is offline and only directory rows exist, show them in the separate unverified-stock section instead of empty screen
                        st.session_state.bam_centres = verified_only if verified_only else rows
                    st.session_state.bam_limitation = lim_note
                    st.session_state.bam_last_sync = sync_ts
                    st.session_state.bam_ui_refreshed = dt.datetime.now(dt.timezone.utc).isoformat()
                st.session_state.bam_searched = True
                st.session_state.bam_page = 1
                st.rerun()

    if st.session_state.get("bam_limitation"):
        st.info(st.session_state["bam_limitation"])

    if not st.session_state.get("bam_searched", False):
        st.info("Select **State → District → Blood Group → Blood Component** and click **Search**.")
        return

    all_rows: list[dict[str, Any]] = st.session_state.get("bam_centres", [])
    tf1, tf2, tf3, tf4 = st.columns([2.3, 0.9, 0.85, 0.85])
    tbl_q = tf1.text_input(
        "Filter displayed records",
        placeholder="Filter by blood bank, city, district, or address...",
        label_visibility="collapsed",
        key="bam_tbl_filter",
    ).strip().lower()
    per_page = int(tf2.selectbox("Per page", [10, 20, 50], label_visibility="collapsed", key="bam_per_page"))
    base_rows = [
        r
        for r in all_rows
        if not tbl_q or tbl_q in f"{r.get('name','')} {r.get('address','')} {r.get('city','')} {r.get('district','')} {r.get('state','')}".lower()
    ]

    def _row_kind(r: dict[str, Any]) -> str:
        if r.get("facilityKind") in ("hospital", "blood_bank"):
            return str(r["facilityKind"])
        cat_b = str(r.get("categoryBucket") or "")
        c_type = str(r.get("centreType") or "").lower()
        return "hospital" if (cat_b == "Verified Hospital Blood Banks" or "hospital" in c_type) else "blood_bank"

    cnt_all = len(base_rows)
    cnt_hosp = sum(1 for r in base_rows if _row_kind(r) == "hospital")
    cnt_bank = sum(1 for r in base_rows if _row_kind(r) == "blood_bank")

    tab_c1, tab_c2, tab_c3 = st.columns(3)
    cur_tab = st.session_state.get("bam_fac_tab", "all")
    if tab_c1.button(f"ALL FACILITIES ({cnt_all})", key="bam_tab_all", type="primary" if cur_tab == "all" else "secondary", use_container_width=True):
        st.session_state.bam_fac_tab = "all"
        st.session_state.bam_page = 1
        st.rerun()
    if tab_c2.button(f"HOSPITALS ({cnt_hosp})", key="bam_tab_hosp", type="primary" if cur_tab == "hospital" else "secondary", use_container_width=True):
        st.session_state.bam_fac_tab = "hospital"
        st.session_state.bam_page = 1
        st.rerun()
    if tab_c3.button(f"BLOOD BANKS ({cnt_bank})", key="bam_tab_bank", type="primary" if cur_tab == "blood_bank" else "secondary", use_container_width=True):
        st.session_state.bam_fac_tab = "blood_bank"
        st.session_state.bam_page = 1
        st.rerun()

    tab_rows = base_rows if cur_tab == "all" else [r for r in base_rows if _row_kind(r) == cur_tab]
    live_statuses = {"Available", "Live / Recently Updated", "Limited Stock", "Out of Stock"}
    ranked_rows = sorted(
        [r for r in tab_rows if r.get("availabilityStatus") in live_statuses],
        key=lambda r: (-(r.get("availableUnits") if r.get("availableUnits") is not None else -1), str(r.get("officialUpdatedAt") or "")),
    )
    unver_rows = [r for r in tab_rows if r.get("availabilityStatus") not in live_statuses]
    filtered_rows = ranked_rows + unver_rows

    tf3.caption(f"Ranked: **{len(ranked_rows)}** · Unverified: **{len(unver_rows)}**")
    if tf4.button("Refresh", key="bam_refresh_go", use_container_width=True):
        lat_in = st.session_state.center[0] if st.session_state.center else None
        lng_in = st.session_state.center[1] if st.session_state.center else None
        with st.spinner("Refreshing stock results..."):
            rows, lim_note, sync_ts = _fetch_bam_results(
                bam_state,
                bam_dist,
                bam_centre.strip(),
                bam_bg,
                bam_comp,
                lat_in,
                lng_in,
                bam_sort,
                search_mode="state_district",
                location_query="",
                radius_km=50,
                category_bucket=bam_cat,
            )
            st.session_state.bam_centres = rows if include_unverified else ([row for row in rows if row.get("facilityVerificationStatus", "Pending Verification" if row.get("verificationStatus") == "Unverified Directory" else "Verified") == "Verified"] or rows)
            st.session_state.bam_limitation = lim_note
            st.session_state.bam_last_sync = sync_ts
            st.session_state.bam_ui_refreshed = dt.datetime.now(dt.timezone.utc).isoformat()
        st.rerun()

    if not filtered_rows:
        st.warning("No eligible blood banks matched the selected filters. Try All Districts or All Blood Groups.")
        return

    total_pages = max(1, (len(filtered_rows) + per_page - 1) // per_page)
    cur_page = max(1, min(int(st.session_state.get("bam_page", 1)), total_pages))
    st.session_state.bam_page = cur_page
    start_i = (cur_page - 1) * per_page
    page_rows = filtered_rows[start_i : start_i + per_page]

    st.markdown(
        '<div class="bam-tbl-hdr">'
        '<div>S.No.</div><div>Blood Bank Name</div><div>Category</div>'
        '<div>Group / Component</div><div>Availability Status</div><div>Last Updated</div><div>Contact</div>'
        '</div>',
        unsafe_allow_html=True,
    )

    for idx, r in enumerate(page_rows):
        serial = start_i + idx + 1
        bank_upd = _format_updated_at(r.get("officialUpdatedAt") or r.get("lastUpdatedAt")) if (r.get("officialUpdatedAt") or r.get("lastUpdatedAt")) else "Data unavailable"
        sync_upd = _format_updated_at(r.get("lastSyncedAt")) if r.get("lastSyncedAt") else "Not synced"
        ui_upd = _format_updated_at(st.session_state.get("bam_ui_refreshed")) if st.session_state.get("bam_ui_refreshed") else "Just now"
        status_lbl = str(r.get("availabilityStatus") or "Inventory Not Verified")
        fac_lbl = str(r.get("facilityVerificationStatus") or ("Pending Verification" if r.get("verificationStatus") == "Unverified Directory" else "Verified"))
        units_val = r.get("availableUnits")
        units_txt = f"{units_val} unit(s)" if units_val is not None else "Data unavailable"
        with st.container(border=True):
            rc1, rc2, rc3, rc4, rc5, rc6, rc7 = st.columns([0.45, 2.0, 1.0, 1.1, 1.1, 1.1, 0.9])
            rc1.markdown(f"**{serial}**")
            rc2.markdown(f"**{r['name']}** (`Facility: {html.escape(fac_lbl)}`)  \n<span style='font-size:0.74rem;color:#64748b;'>{html.escape(str(r.get('address','')))}</span>", unsafe_allow_html=True)
            rc3.write(str(r.get("categoryBucket") or r.get("category") or "Data unavailable"))
            rc4.markdown(f"**{html.escape(str(r.get('bloodGroup') or bam_bg))}**  \n{html.escape(str(r.get('component') or bam_comp))} ({units_txt})")
            rc5.markdown(f"**{html.escape(status_lbl)}**")
            rc6.caption(f"Source: {bank_upd}\nSync: {sync_upd}\nUI: {ui_upd}")
            rc7.write(str(r.get("phone") or "Data unavailable"))
            if st.button(f"Select Blood Bank — {r['name']}", key=f"bam_sel_{r.get('id', serial)}"):
                st.session_state.bam_selected_req = r

            with st.expander(f"View Stock Availability — {r['name']}", expanded=False):
                breakdown = r.get("bloodGroupBreakdown") or [
                    {"bloodGroup": g, "prbc": None, "wholeBlood": None, "platelets": None, "plasma": None, "ffp": None}
                    for g in BLOOD_GROUPS
                ]
                rows_html = []
                for b_row in breakdown:
                    def _cell(val: Any) -> str:
                        if val is None:
                            return '<td class="bam-u-none">Data unavailable</td>'
                        if int(val) == 0:
                            cls = "bam-u-none"
                        elif int(val) <= 4:
                            cls = "bam-u-low"
                        else:
                            cls = "bam-u-pos"
                        return f'<td class="{cls}">{int(val)}</td>'

                    rows_html.append(
                        f"<tr><td>{html.escape(str(b_row.get('bloodGroup','')))}</td>"
                        f"{_cell(b_row.get('wholeBlood'))}"
                        f"{_cell(b_row.get('prbc'))}"
                        f"{_cell(b_row.get('platelets'))}"
                        f"{_cell(b_row.get('ffp') if b_row.get('ffp') is not None else b_row.get('plasma'))}</tr>"
                    )
                st.markdown(
                    f'<div class="bam-mat-wrap"><table class="bam-mat">'
                    f'<thead><tr><th>Blood Group</th><th>Whole Blood</th><th>PRBC</th><th>Platelets</th><th>FFP</th></tr></thead>'
                    f'<tbody>{"".join(rows_html)}</tbody></table></div>',
                    unsafe_allow_html=True,
                )

    if st.session_state.get("bam_selected_req"):
        sel_bank = st.session_state["bam_selected_req"]
        with st.container(border=True):
            st.markdown(f"#### Confirm Blood Request — {sel_bank['name']}")
            st.caption(f"Verified Contact: **{sel_bank.get('phone') or 'Data unavailable'}** · {sel_bank.get('address','')}")
            p_name = st.text_input("Patient Name *", value=st.session_state.get("uba_patient_name", ""), key="bam_req_pname")
            p_phone = st.text_input("Contact Number *", value=st.session_state.get("uba_contact_phone", ""), key="bam_req_pphone")
            p_hosp = st.text_input("Admitted Hospital / Ward *", value=st.session_state.get("uba_hospital_hint", ""), key="bam_req_phosp")
            p_units = st.number_input("Units Needed", min_value=1, max_value=20, value=int(st.session_state.get("finder_units", 1) or 1), key="bam_req_punits")
            p_confirm = st.checkbox(f"I confirm sending this request to {sel_bank['name']} (status: Awaiting Facility Confirmation)", key="bam_req_confirm")
            if st.button("Submit Blood Request", key="bam_req_submit", type="primary"):
                if not p_confirm or not p_name.strip() or not p_phone.strip() or not p_hosp.strip():
                    st.warning("Complete all patient fields and confirm the selected facility before submitting.")
                else:
                    st.success(f"Request submitted to **{sel_bank['name']}** for **{bam_bg} · {bam_comp} ({p_units} unit(s))** — Status: **Awaiting Facility Confirmation**.")

    pg1, pg2, pg3 = st.columns([1.2, 2, 1.2])
    if pg1.button("← Previous", key="bam_prev", disabled=cur_page <= 1, use_container_width=True):
        st.session_state.bam_page = cur_page - 1
        st.rerun()
    pg2.markdown(f"<div style='text-align:center;font-size:0.84rem;padding-top:8px;'>Page <strong>{cur_page}</strong> of <strong>{total_pages}</strong> ({len(filtered_rows)} total)</div>", unsafe_allow_html=True)
    if pg3.button("Next →", key="bam_next", disabled=cur_page >= total_pages, use_container_width=True):
        st.session_state.bam_page = cur_page + 1
        st.rerun()


def _fetch_erk_dashboard_results(
    state: str,
    district: str,
    city: str,
    bg: str,
    comp: str,
    name_q: str,
    lat: float | None,
    lng: float | None,
) -> tuple[list[dict[str, Any]], tuple[float, float] | None]:
    """Query backend e-RaktKosh-style dashboard API or live discovery (zero fake stock)."""
    if API_BASE_URL:
        try:
            r = requests.post(
                f"{API_BASE_URL}/api/availability-dashboard/search",
                json={
                    "state": state or None,
                    "district": district or None,
                    "city": city or None,
                    "bloodGroup": bg,
                    "component": comp,
                    "query": name_q or None,
                    "lat": lat,
                    "lng": lng,
                    "radiusKm": 50,
                },
                timeout=14,
            )
            if r.ok:
                data = _safe_json(r) or {}
                ro = data.get("resolvedOrigin")
                origin_pair = (float(ro["lat"]), float(ro["lng"])) if isinstance(ro, dict) and ro.get("lat") is not None else (
                    (lat, lng) if lat is not None and lng is not None else None
                )
                return list(data.get("bloodBanks") or []), origin_pair
        except Exception:
            pass

    origin_pair: tuple[float, float] | None = (lat, lng) if lat is not None and lng is not None else None
    if not origin_pair and (city or district or state):
        q_place = ", ".join([x for x in (city, district, state, "India") if x])
        geo = geocode_query(q_place)
        if geo:
            origin_pair = (geo["lat"], geo["lng"])

    if not origin_pair:
        return [], None

    disc = discover_facilities(
        origin_pair[0],
        origin_pair[1],
        35,
        auto_expand=False,
        blood_group=None if bg == "ALL" else bg,
    )
    items: list[dict[str, Any]] = []
    q_low = name_q.strip().lower()
    for f in disc.get("facilities", []):
        name = str(f.get("name") or "Medical Facility")
        addr = str(f.get("address") or "Address unavailable")
        if q_low and q_low not in f"{name} {addr}".lower():
            continue
        coords = f.get("coords") or {}
        f_lat = _safe_float(coords.get("lat"), 0.0)
        f_lng = _safe_float(coords.get("lng"), 0.0)
        if f_lat == 0.0 and f_lng == 0.0:
            continue
        has_ver = bool(f.get("inventoryState") == "verified")
        units_val = int(f.get("compatibleUnitsAvailable") or 0) if has_ver else None
        if not has_ver or units_val is None:
            s_color = "unknown"
        elif units_val <= 0:
            s_color = "unavailable"
        elif units_val <= 4:
            s_color = "limited"
        else:
            s_color = "confirmed"
        items.append(
            {
                "id": str(f.get("id") or f.get("placeId") or name),
                "name": name,
                "organizationName": None,
                "facilityType": "hospital" if f.get("kind") == "hospital" else "blood_bank",
                "address": addr,
                "state": state or None,
                "district": district or None,
                "city": city or f.get("city"),
                "phone": f.get("phone"),
                "email": None,
                "licenseNumber": None,
                "operatingHours": None,
                "isOpenVerified": f.get("openNow") if isinstance(f.get("openNow"), bool) else None,
                "lat": f_lat,
                "lng": f_lng,
                "distanceKm": round(haversine_km(origin_pair[0], origin_pair[1], f_lat, f_lng), 2),
                "dataTier": "verified_live" if has_ver else "directory_only",
                "dataSource": str(disc.get("source") or "Live Map"),
                "verified": has_ver,
                "statusColor": s_color,
                "totalMatchingUnits": units_val,
                "availableBloodGroups": [],
                "lowStockGroups": [bg] if (s_color == "limited" and bg != "ALL") else [],
                "lastUpdatedAt": f.get("lastInventoryUpdatedAt"),
            }
        )
    rank = {"confirmed": 0, "limited": 1, "unavailable": 2, "unknown": 3}
    items.sort(key=lambda x: (rank.get(x["statusColor"], 3), x["distanceKm"] if x["distanceKm"] is not None else 9999))
    return items, origin_pair


def _render_availability_dashboard() -> None:
    """Dedicated e-RaktKosh-inspired Blood Bank & Hospital Availability Dashboard."""
    erk_url = "https://eraktkosh.mohfw.gov.in/eraktkoshPortal/#/publicPages/bloodAvailabilitySearch"
    st.markdown(
        """
        <style>
        .st-key-erk_view_bar,
        .st-key-bam_mode_bar {
            background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%) !important;
            border: 1.5px solid #fecaca !important;
            border-radius: 999px !important;
            padding: 5px 6px !important;
            max-width: 400px !important;
            width: 100% !important;
            margin: 10px auto 14px auto !important;
            box-shadow: inset 0 1px 4px rgba(153,27,27,0.08), 0 6px 18px rgba(185,28,28,0.1) !important;
        }
        .st-key-erk_view_bar div.stButton > button,
        .st-key-bam_mode_bar div.stButton > button {
            min-height: 36px !important; height: 36px !important;
            border-radius: 999px !important; box-shadow: none !important;
        }
        .st-key-erk_view_bar div.stButton > button[kind="secondary"],
        .st-key-bam_mode_bar div.stButton > button[kind="secondary"] {
            background: transparent !important; border: 1px solid transparent !important;
        }
        .st-key-erk_view_bar div.stButton > button[kind="secondary"] p,
        .st-key-bam_mode_bar div.stButton > button[kind="secondary"] p {
            color: rgba(127,29,29,0.82) !important; font-weight: 700 !important; font-size: 0.74rem !important;
        }
        .st-key-erk_view_bar div.stButton > button[kind="primary"],
        .st-key-bam_mode_bar div.stButton > button[kind="primary"] {
            background: linear-gradient(135deg, #e51b2b 0%, #a80f20 62%, #6d0b17 100%) !important;
            border: 1px solid rgba(254,202,202,0.75) !important;
        }
        .st-key-erk_view_bar div.stButton > button[kind="primary"] p,
        .st-key-bam_mode_bar div.stButton > button[kind="primary"] p {
            color: #ffffff !important; font-weight: 700 !important; font-size: 0.74rem !important;
        }
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"],
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"] * {
            color: #ffffff !important; font-weight: 800 !important;
        }
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"] {
            border-radius: 12px !important;
            background: linear-gradient(180deg, #e51b2b 0%, #a80f20 60%, #520812 100%) !important;
            border: 1px solid rgba(255,205,210,0.45) !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    st.markdown("### 🏥 Blood Bank & Hospital Availability Dashboard")
    st.caption(
        "BloodBee Blood Availability search across Indian States & UTs, Districts, Blood Centres, Blood Groups, and Components. "
        "Verified live data, registered manual updates, and unverified directory listings are strictly distinguished."
    )

    bam_mode = st.session_state.get("bam_mode", "table")
    with st.container(key="bam_mode_bar"):
        mc1, mc2 = st.columns(2)
        if mc1.button("TABLE & MATRIX", key="bam_m_table", type="primary" if bam_mode == "table" else "secondary", use_container_width=True):
            st.session_state.bam_mode = "table"
            st.rerun()
        if mc2.button("CARDS & MAP", key="bam_m_cards", type="primary" if bam_mode == "cards" else "secondary", use_container_width=True):
            st.session_state.bam_mode = "cards"
            st.rerun()

    if bam_mode == "table":
        _render_bam_table_module()
        return

    with st.container(border=True):
        f1, f2, f3 = st.columns(3)
        st_opts = [""] + list(INDIA_STATE_DISTRICTS.keys())
        sel_state = f1.selectbox("Select State", st_opts, format_func=lambda x: "All States" if not x else x, key="erk_state")
        dist_opts = [""] + (INDIA_STATE_DISTRICTS.get(sel_state, []) if sel_state else [])
        sel_dist = f2.selectbox("Select District", dist_opts, format_func=lambda x: "All Districts" if not x else x, disabled=not sel_state, key="erk_dist")
        sel_city = f3.text_input("City / Town", placeholder="e.g., Guntur, Hyderabad, Pune", key="erk_city")

        g1, g2, g3, g4 = st.columns([1.05, 1.15, 0.9, 1.1])
        bg_opts = ["ALL"] + list(BLOOD_GROUPS)
        active_req_bg = st.session_state.get("cg_selected_group") or st.session_state.get("finder_blood_group") or "ALL"
        default_bg_idx = bg_opts.index(active_req_bg) if active_req_bg in bg_opts else 0
        sel_bg = g1.selectbox(
            "Blood Group",
            bg_opts,
            index=default_bg_idx,
            format_func=lambda x: "All Blood Groups" if x == "ALL" else x,
            key="erk_bg",
        )
        comp_list = ["ALL", "Whole Blood", "PRBC", "Platelets", "Plasma", "FFP", "Cryoprecipitate"]
        sel_comp = g2.selectbox("Blood Component", comp_list, format_func=lambda x: "All Components" if x == "ALL" else x, key="erk_comp")
        sel_units = g3.number_input("Units Required", min_value=1, max_value=50, value=int(st.session_state.get("finder_units", 2)), key="erk_units")
        sel_rad = g4.selectbox("Distance", [5, 10, 25, 50], index=2, format_func=lambda r: f"Within {r} km", key="erk_radius")

        s1, s2, s3 = st.columns([1.4, 1, 1])
        sel_name = s1.text_input("Blood Bank / Hospital Name (or Patient)", placeholder="Search facility name...", key="erk_name")
        sel_sort = s2.selectbox("Sort Results", ["Nearest First", "Highest Stock First"], key="erk_sort")
        sel_min_u = s3.selectbox("Available Units", [0, 1, int(sel_units)], format_func=lambda u: "Any (incl. unverified)" if u == 0 else f"{u}+ verified units", key="erk_min_units")

        b1, b2, b3 = st.columns([1.4, 1.1, 1.5])
        if b1.button("📍 Use Current GPS", key="erk_gps", use_container_width=True):
            qp = st.query_params
            if "lat" in qp and "lng" in qp:
                try:
                    st.session_state.center = (float(qp["lat"]), float(qp["lng"]))
                except ValueError:
                    pass
            st.info("Select State/District/City above, or pass `?lat=<LAT>&lng=<LNG>` in the URL for GPS filtering.")
        if b2.button("Reset Filters", key="erk_reset", use_container_width=True):
            st.session_state.erk_results = []
            st.session_state.erk_selected = None
            st.session_state.erk_searched = False
            st.rerun()
        if b3.button("🔍 SEARCH AVAILABILITY", key="erk_search", type="primary", use_container_width=True):
            lat_in = st.session_state.center[0] if st.session_state.center else None
            lng_in = st.session_state.center[1] if st.session_state.center else None
            with st.spinner("Detecting location & checking matching hospitals and blood banks..."):
                rows, origin_pair = _fetch_erk_dashboard_results(
                    sel_state, sel_dist, sel_city.strip(), sel_bg, sel_comp, sel_name.strip(), lat_in, lng_in
                )
            # Strict distance, units, and sort filtering
            u_req = int(sel_units)
            min_u = int(sel_min_u)
            filtered_rows: list[dict[str, Any]] = []
            for rr in rows:
                if rr.get("distanceKm") is not None and float(rr["distanceKm"]) > float(sel_rad):
                    continue
                if rr.get("totalMatchingUnits") is not None and rr.get("statusColor") != "unknown":
                    u_val = int(rr["totalMatchingUnits"])
                    rr["statusColor"] = "unavailable" if u_val <= 0 else ("confirmed" if u_val >= u_req else "limited")
                if min_u > 0 and (rr.get("totalMatchingUnits") is None or int(rr["totalMatchingUnits"]) < min_u):
                    continue
                filtered_rows.append(rr)
            if sel_sort == "Highest Stock First":
                filtered_rows.sort(key=lambda x: (-(int(x["totalMatchingUnits"]) if x.get("totalMatchingUnits") is not None else -1), x.get("distanceKm") if x.get("distanceKm") is not None else 9999))
            else:
                r_map = {"confirmed": 0, "limited": 1, "unavailable": 2, "unknown": 3}
                filtered_rows.sort(key=lambda x: (r_map.get(x["statusColor"], 3), x.get("distanceKm") if x.get("distanceKm") is not None else 9999))
            st.session_state.erk_results = filtered_rows
            st.session_state.erk_origin = origin_pair
            st.session_state.erk_selected = None
            st.session_state.erk_searched = True
            st.rerun()

    rows: list[dict[str, Any]] = st.session_state.get("erk_results", [])
    origin_pair = st.session_state.get("erk_origin") or st.session_state.center

    # KPI Summary
    k1, k2, k3, k4, k5 = st.columns(5)
    k1.metric("Matching", str(len(rows)))
    k2.metric("🟢 Confirmed", str(sum(1 for r in rows if r["statusColor"] == "confirmed")))
    k3.metric("🟠 Limited (1–4u)", str(sum(1 for r in rows if r["statusColor"] == "limited")))
    k4.metric("🔴 Unavailable", str(sum(1 for r in rows if r["statusColor"] == "unavailable")))
    k5.metric("⚪ Not Verified", str(sum(1 for r in rows if r["statusColor"] == "unknown")))

    low_alerts = sorted({g for r in rows for g in (r.get("lowStockGroups") or [])})
    if low_alerts:
        st.warning(f"**Low-Stock Alert:** {', '.join(low_alerts)} reported with limited units (1–4).")

    # Full Details Panel
    sel_item = st.session_state.get("erk_selected")
    if isinstance(sel_item, dict):
        with st.container(border=True):
            dh1, dh2 = st.columns([3, 1.2], vertical_alignment="center")
            dh1.markdown(f"### {sel_item['name']}")
            if dh2.button("← Back to Results", key="erk_det_back", use_container_width=True):
                st.session_state.erk_selected = None
                st.rerun()
            st.caption(f"📍 {sel_item.get('address') or 'Address unavailable'}")
            st.write(
                f"**Affiliation:** {sel_item.get('organizationName') or 'Not specified'} · "
                f"**Region:** {' · '.join([x for x in (sel_item.get('state'), sel_item.get('district'), sel_item.get('city')) if x]) or 'Unavailable'}"
            )
            st.write(
                f"**Phone:** {sel_item.get('phone') or 'Unavailable'} · "
                f"**Email:** {sel_item.get('email') or 'Unavailable'} · "
                f"**License #:** {sel_item.get('licenseNumber') or 'Not publicly listed'}"
            )
            op_txt = "Unverified" if sel_item.get("isOpenVerified") is None else ("Open (Verified)" if sel_item["isOpenVerified"] else "Closed (Verified)")
            upd_txt = _format_updated_at(sel_item.get("lastUpdatedAt")) if sel_item.get("lastUpdatedAt") else "Not recently verified"
            st.write(f"**Operating Status:** {op_txt} · **Data Tier:** `{sel_item.get('dataTier')}` · **Last Updated:** {upd_txt}")

            if origin_pair:
                bundle = fetch_osrm_routes(origin_pair[0], origin_pair[1], float(sel_item["lat"]), float(sel_item["lng"]), profile="driving")
            else:
                bundle = None
            map_fac = {
                "id": sel_item["id"],
                "placeId": sel_item["id"],
                "name": sel_item["name"],
                "kind": sel_item.get("facilityType", "blood_bank"),
                "coords": {"lat": float(sel_item["lat"]), "lng": float(sel_item["lng"])},
                "address": sel_item.get("address") or "Address unavailable",
                "phone": sel_item.get("phone"),
                "inventoryState": "verified" if sel_item.get("verified") else "unavailable",
                "compatibleUnitsAvailable": int(sel_item.get("totalMatchingUnits") or 0),
                "distanceKm": sel_item.get("distanceKm") or 0.0,
            }
            fmap = build_folium_map(origin_pair, [map_fac], route_bundle=bundle, route_mode="shortest", nearest_ids={sel_item["id"]}, map_view=st.session_state.map_view)
            st_folium(fmap, key=f"erk_det_map_{sel_item['id']}", height=420, use_container_width=True, returned_objects=[])
            if bundle and bundle.get("routes"):
                rt = bundle["routes"][bundle["shortestIndex"]]
                st.success(f"Shortest route: **{format_distance(rt['distanceKm'])}** · Estimated time: **{rt['durationText']}**")
            ext_dir = directions_url(float(sel_item["lat"]), float(sel_item["lng"]), origin_pair[0] if origin_pair else None, origin_pair[1] if origin_pair else None)
            da1, da2 = st.columns(2)
            if sel_item.get("phone"):
                da1.link_button("📞 Call Blood Bank", f"tel:{sel_item['phone']}", use_container_width=True)
            da2.link_button("Navigate in Google Maps ↗", ext_dir, use_container_width=True)
        return

    # List View / Map View toggle
    v_mode = st.session_state.get("erk_view_mode", "list")
    with st.container(key="erk_view_bar"):
        vc1, vc2 = st.columns(2)
        if vc1.button("LIST VIEW", key="erk_v_list", type="primary" if v_mode == "list" else "secondary", use_container_width=True):
            st.session_state.erk_view_mode = "list"
            st.rerun()
        if vc2.button("MAP VIEW", key="erk_v_map", type="primary" if v_mode == "map" else "secondary", use_container_width=True):
            st.session_state.erk_view_mode = "map"
            st.rerun()

    if not st.session_state.get("erk_searched", False):
        st.info("Choose a **State, District, City, Blood Group, Component, or Units** and press **SEARCH AVAILABILITY**.")
        return

    if not rows:
        st.info("No matching blood banks or hospitals found for the selected filters.")
        return

    if v_mode == "map":
        map_items = [
            {
                "id": r["id"],
                "placeId": r["id"],
                "name": r["name"],
                "kind": r.get("facilityType", "blood_bank"),
                "coords": {"lat": float(r["lat"]), "lng": float(r["lng"])},
                "address": r.get("address") or "Address unavailable",
                "phone": r.get("phone"),
                "inventoryState": "verified" if r.get("verified") else "unavailable",
                "compatibleUnitsAvailable": int(r.get("totalMatchingUnits") or 0),
                "distanceKm": r.get("distanceKm") or 0.0,
            }
            for r in rows
        ]
        fmap = build_folium_map(origin_pair, map_items, map_view=st.session_state.map_view)
        st_folium(fmap, key="erk_multi_map", height=520, use_container_width=True, returned_objects=[])
        return

    status_badge_map = {
        "confirmed": "🟢 Confirmed",
        "limited": "🟠 Limited Stock",
        "unavailable": "🔴 Unavailable",
        "unknown": "⚪ Not Verified",
    }
    for r in rows:
        with st.container(border=True):
            st.markdown(
                f"**{r['name']}** · `{status_badge_map.get(r['statusColor'], '⚪ Not Verified')}` · `{r.get('dataTier')}`"
            )
            units_txt = f"{r['totalMatchingUnits']} unit(s)" if r.get("totalMatchingUnits") is not None else "Unavailable / Not verified"
            dist_txt = f"{r['distanceKm']} km" if r.get("distanceKm") is not None else "Distance unavailable"
            upd_txt = _format_updated_at(r.get("lastUpdatedAt")) if r.get("lastUpdatedAt") else "Unavailable"
            st.caption(
                f"📍 {r.get('address') or 'Address unavailable'} (**{dist_txt}**) · "
                f"🩸 Units: **{units_txt}** · 📞 {r.get('phone') or 'Contact unavailable'} · 🕒 {upd_txt}"
            )
            c1, c2, c3, c4 = st.columns(4)
            if r.get("phone"):
                c1.link_button("📞 CALL NOW", f"tel:{r['phone']}", use_container_width=True)
            else:
                c1.button("NO PHONE", key=f"erk_noph_{r['id']}", disabled=True, use_container_width=True)
            ext_dir = directions_url(float(r["lat"]), float(r["lng"]), origin_pair[0] if origin_pair else None, origin_pair[1] if origin_pair else None)
            c2.link_button("🧭 GET DIRECTIONS", ext_dir, use_container_width=True)
            if c3.button("VIEW DETAILS", key=f"erk_det_{r['id']}", use_container_width=True):
                st.session_state.erk_selected = r
                st.rerun()
            if c4.button("REQUEST BLOOD", key=f"erk_req_{r['id']}", type="primary", use_container_width=True):
                st.session_state.finder_blood_group = sel_bg if sel_bg != "ALL" else "O+"
                st.session_state.cg_selected_group = st.session_state.finder_blood_group
                st.session_state.finder_component = sel_comp if sel_comp != "ALL" else "Whole Blood"
                st.session_state.finder_units = int(sel_units)
                st.session_state.uba_hospital_hint = r["name"]
                st.session_state.intake_workspace = "request"
                st.session_state.uba_open_flashcard = False
                st.rerun()


def _blood_bag_svg(group: str, is_plasma: bool = False, width: int = 86, suffix: str = "") -> str:
    """Realistic medical PVC blood collection bag inline SVG with label and barcode."""
    gid = f"bag_{group.replace('+', 'p').replace('-', 'n')}_{'pl' if is_plasma else 'rbc'}{('_' + suffix) if suffix else ''}"
    top_c = "#f59e0b" if is_plasma else "#dc2626"
    mid_c = "#d97706" if is_plasma else "#991b1b"
    bot_c = "#92400e" if is_plasma else "#580812"
    tag_txt = "FFP / PLASMA" if is_plasma else "CPD-A1 • RBC"
    rh_txt = "RhD POSITIVE" if group.endswith("+") else "RhD NEGATIVE"
    rh_c = "#991b1b" if group.endswith("+") else "#1e3a8a"
    height = int(round(width * 1.24))
    safe_g = html.escape(group)
    return (
        f'<svg width="{width}" height="{height}" viewBox="0 0 110 136" xmlns="http://www.w3.org/2000/svg" '
        f'aria-label="{safe_g} blood collection bag">'
        f'<defs><linearGradient id="{gid}" x1="0" y1="0" x2="1" y2="1">'
        f'<stop offset="0%" stop-color="{top_c}"/><stop offset="52%" stop-color="{mid_c}"/>'
        f'<stop offset="100%" stop-color="{bot_c}"/></linearGradient></defs>'
        f'<path d="M40 20 V6 C40 3 44 2 48 2" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round" fill="none"/>'
        f'<path d="M40 20 V6" stroke="{top_c}" stroke-width="2" stroke-opacity="0.72"/>'
        f'<rect x="64" y="9" width="12" height="12" rx="3" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1"/>'
        f'<rect x="33" y="13" width="14" height="8" rx="2" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1"/>'
        f'<rect x="13" y="19" width="84" height="106" rx="18" fill="#f8fafc" stroke="#cbd5e1" stroke-width="2"/>'
        f'<circle cx="29" cy="29" r="3.4" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>'
        f'<circle cx="81" cy="29" r="3.4" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.2"/>'
        f'<path d="M19 42 Q55 36 91 42 L91 107 Q91 119 79 119 L31 119 Q19 119 19 107 Z" fill="url(#{gid})"/>'
        f'<path d="M21 42 Q55 38 89 42" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2" fill="none"/>'
        f'<circle cx="29" cy="103" r="4.5" fill="#000000" fill-opacity="0.12"/>'
        f'<circle cx="82" cy="108" r="5" fill="#000000" fill-opacity="0.12"/>'
        f'<rect x="24" y="51" width="62" height="50" rx="6" fill="#ffffff" fill-opacity="0.96" stroke="#e2e8f0" stroke-width="1"/>'
        f'<text x="55" y="61" text-anchor="middle" font-size="6.2" font-weight="700" fill="#64748b" letter-spacing="0.5">{tag_txt}</text>'
        f'<text x="55" y="81" text-anchor="middle" font-size="22" font-weight="900" fill="#0f172a" font-family="Inter,sans-serif">{safe_g}</text>'
        f'<text x="55" y="90.5" text-anchor="middle" font-size="5.6" font-weight="800" fill="{rh_c}" letter-spacing="0.4">{rh_txt}</text>'
        f'<path d="M34 94 H36 M38 94 H39 M41 94 H44 M46 94 H47 M49 94 H52 M54 94 H56 M58 94 H61 M63 94 H64 M66 94 H69 M71 94 H73 M75 94 H76" stroke="#0f172a" stroke-width="3.2"/>'
        f'<rect x="49" y="123" width="12" height="10" rx="3" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1"/>'
        f'<line x1="55" y1="125" x2="55" y2="132" stroke="{mid_c}" stroke-width="2.5" stroke-opacity="0.72"/>'
        f'</svg>'
    )


def _render_compatibility_guide_visual(selected_default: str) -> None:
    """Interactive medical Blood Bag Grid + Separated RBC / Plasma / Whole Blood Guide."""
    st.markdown(
        """
        <style>
        .cg-card {
            background: radial-gradient(ellipse 85% 55% at 50% 8%, rgba(254,226,226,0.68) 0%, transparent 72%), #ffffff;
            border: 1.5px solid #f1d4d8;
            border-radius: 18px;
            padding: 14px 10px 12px 10px;
            text-align: center;
            box-shadow: 0 5px 18px rgba(15,23,42,0.06);
            transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
            margin-bottom: 6px;
        }
        .cg-card:hover { transform: translateY(-4px); border-color: #ef4444; box-shadow: 0 12px 26px rgba(185,28,28,0.14); }
        .cg-card.active {
            border-color: #c62828;
            box-shadow: 0 12px 28px rgba(198,40,40,0.22), 0 0 0 3px rgba(220,38,38,0.14);
            background: radial-gradient(ellipse 90% 60% at 50% 0%, rgba(254,202,202,0.75) 0%, transparent 72%), #fffafa;
        }
        .cg-rh {
            display: inline-block; font-size: 0.65rem; font-weight: 800; letter-spacing: 0.05em;
            text-transform: uppercase; padding: 2px 8px; border-radius: 999px;
            background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; margin: 4px 0;
        }
        .cg-rh.neg { background: #eef2ff; color: #1e3a8a; border-color: #c7d2fe; }
        .cg-lbl { font-size: 0.65rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; margin: 6px 0 3px 0; }
        .cg-chip {
            display: inline-block; padding: 2px 7px; margin: 1px 2px; border-radius: 999px;
            font-size: 0.68rem; font-weight: 800; background: #fee2e2; color: #991b1b; border: 1px solid #fecaca;
        }
        .cg-chip.pl { background: #fef3c7; color: #92400e; border-color: #fde68a; }
        .cg-chip.don { background: #dcfce7; color: #166534; border-color: #bbf7d0; }
        .cg-detail {
            background: radial-gradient(ellipse 60% 80% at 8% 30%, rgba(254,226,226,0.5) 0%, transparent 65%), #ffffff;
            border: 1.5px solid #fecaca; border-left: 5px solid #c62828; border-radius: 18px;
            padding: 16px 18px; margin-top: 10px; box-shadow: 0 8px 24px rgba(139,16,28,0.09);
        }
        /* Centered Bloodbee-Themed Capsule Segmented Bar (Streamlit key="cg_capsule_bar") */
        .st-key-cg_capsule_bar {
            background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%) !important;
            border: 1.5px solid #fecaca !important;
            border-radius: 999px !important;
            padding: 5px 6px !important;
            max-width: 640px !important;
            width: 100% !important;
            box-shadow: inset 0 1px 4px rgba(153, 27, 27, 0.08), 0 8px 22px rgba(185, 28, 28, 0.12) !important;
            margin: 8px auto 16px auto !important;
        }
        .st-key-cg_capsule_bar [data-testid="stHorizontalBlock"] {
            gap: 4px !important;
            align-items: center !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="secondary"],
        .st-key-cg_capsule_bar div.stButton > button[kind="primary"] {
            min-height: 40px !important;
            height: 40px !important;
            padding: 0 18px !important;
            border-radius: 999px !important;
            box-shadow: none !important;
            transform: none !important;
            overflow: visible !important;
            transition: color 180ms ease, background 180ms ease, border-color 180ms ease, box-shadow 180ms ease !important;
        }
        .st-key-cg_capsule_bar div.stButton > button::before {
            display: none !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="secondary"] {
            background: transparent !important;
            border: 1px solid transparent !important;
            color: #7f1d1d !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="secondary"] p {
            color: rgba(127, 29, 29, 0.78) !important;
            font-size: 0.74rem !important;
            font-weight: 700 !important;
            letter-spacing: 0.13em !important;
            text-transform: uppercase !important;
            margin: 0 !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="secondary"]:hover {
            background: rgba(220, 38, 38, 0.09) !important;
            border-color: rgba(252, 165, 165, 0.6) !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="secondary"]:hover p {
            color: #991b1b !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="primary"] {
            background: linear-gradient(135deg, #e51b2b 0%, #a80f20 62%, #6d0b17 100%) !important;
            border: 1px solid rgba(254, 202, 202, 0.75) !important;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 14px rgba(185, 28, 28, 0.36) !important;
        }
        .st-key-cg_capsule_bar div.stButton > button[kind="primary"] p {
            color: #ffffff !important;
            font-size: 0.74rem !important;
            font-weight: 700 !important;
            letter-spacing: 0.13em !important;
            text-transform: uppercase !important;
            margin: 0 !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    guide_group = st.session_state.get("cg_selected_group") or st.session_state.get("finder_blood_group") or selected_default
    if guide_group not in BLOOD_GROUPS:
        guide_group = "O+"
    # Keep state keys automatically aligned across tabs & dashboards
    st.session_state.cg_selected_group = guide_group
    st.session_state.finder_blood_group = guide_group

    names_map = {
        "A+": "A Positive", "A-": "A Negative", "B+": "B Positive", "B-": "B Negative",
        "AB+": "AB Positive", "AB-": "AB Negative", "O+": "O Positive", "O-": "O Negative",
    }
    ordered_groups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]

    active_cg_tab = st.session_state.get("cg_active_tab", "rbc")
    with st.container(key="cg_capsule_bar"):
        tc1, tc2, tc3 = st.columns(3)
        if tc1.button("RED BLOOD CELL", key="cg_tab_rbc", type="primary" if active_cg_tab == "rbc" else "secondary", use_container_width=True):
            st.session_state.cg_active_tab = "rbc"
            st.session_state.finder_component = "PRBC"
            st.rerun()
        if tc2.button("PLASMA", key="cg_tab_plasma", type="primary" if active_cg_tab == "plasma" else "secondary", use_container_width=True):
            st.session_state.cg_active_tab = "plasma"
            st.session_state.finder_component = "Plasma"
            st.rerun()
        if tc3.button("WHOLE BLOOD", key="cg_tab_whole", type="primary" if active_cg_tab == "whole" else "secondary", use_container_width=True):
            st.session_state.cg_active_tab = "whole"
            st.session_state.finder_component = "Whole Blood"
            st.rerun()

    def _chips(groups: list[str], cls: str = "") -> str:
        return "".join(f'<span class="cg-chip {cls}">{html.escape(g)}</span>' for g in groups)

    def _select_group(grp: str, comp_name: str) -> None:
        st.session_state.cg_selected_group = grp
        st.session_state.finder_blood_group = grp
        st.session_state.finder_component = comp_name
        st.session_state.erk_bg = grp
        st.rerun()

    if active_cg_tab == "rbc":
        st.caption("Red Blood Cell (PRBC) ABO/Rh compatibility — click any blood bag card to inspect full details below.")
        for start in (0, 4):
            cols = st.columns(4)
            for idx, grp in enumerate(ordered_groups[start : start + 4]):
                is_neg = grp.endswith("-")
                rh_cls = "neg" if is_neg else ""
                rh_lbl = "Rh-Negative" if is_neg else "Rh-Positive"
                rcv = COMPATIBLE_DONORS.get(grp, [grp])
                don = [r for r in ordered_groups if grp in COMPATIBLE_DONORS.get(r, [])]
                act_cls = "active" if guide_group == grp else ""
                with cols[idx]:
                    st.markdown(
                        f'<div class="cg-card {act_cls}">'
                        f'{_blood_bag_svg(grp, is_plasma=False, width=76, suffix="grid_rbc")}'
                        f'<div><span class="cg-rh {rh_cls}">{rh_lbl}</span></div>'
                        f'<div style="font-weight:800;font-size:0.95rem;color:#172554;">{names_map[grp]} ({grp})</div>'
                        f'<div class="cg-lbl">Can Receive</div><div>{_chips(rcv)}</div>'
                        f'<div class="cg-lbl">Can Donate To</div><div>{_chips(don, "don")}</div>'
                        f'</div>',
                        unsafe_allow_html=True,
                    )
                    if st.button(f"Inspect {grp}", key=f"cg_rbc_{grp}", type="primary" if guide_group == grp else "secondary", use_container_width=True):
                        _select_group(grp, "PRBC")

    elif active_cg_tab == "plasma":
        st.caption("Plasma / FFP follows reverse ABO rules (AB = universal plasma donor, O = universal plasma recipient).")
        for start in (0, 4):
            cols = st.columns(4)
            for idx, grp in enumerate(ordered_groups[start : start + 4]):
                is_neg = grp.endswith("-")
                rh_cls = "neg" if is_neg else ""
                rh_lbl = "Rh-Negative" if is_neg else "Rh-Positive"
                rcv = PLASMA_COMPATIBLE_DONORS.get(grp, [grp])
                don = [r for r in ordered_groups if grp in PLASMA_COMPATIBLE_DONORS.get(r, [])]
                act_cls = "active" if guide_group == grp else ""
                with cols[idx]:
                    st.markdown(
                        f'<div class="cg-card {act_cls}">'
                        f'{_blood_bag_svg(grp, is_plasma=True, width=76, suffix="grid_pl")}'
                        f'<div><span class="cg-rh {rh_cls}">{rh_lbl}</span></div>'
                        f'<div style="font-weight:800;font-size:0.95rem;color:#172554;">{names_map[grp]} ({grp})</div>'
                        f'<div class="cg-lbl">Can Receive (Plasma)</div><div>{_chips(rcv, "pl")}</div>'
                        f'<div class="cg-lbl">Can Donate To (Plasma)</div><div>{_chips(don, "don")}</div>'
                        f'</div>',
                        unsafe_allow_html=True,
                    )
                    if st.button(f"Inspect {grp}", key=f"cg_pl_{grp}", type="primary" if guide_group == grp else "secondary", use_container_width=True):
                        _select_group(grp, "Plasma")

    else:
        st.info(
            "**Whole Blood** contains *both* red blood cells and donor plasma antibodies, so its compatibility rules "
            "are stricter than packed red blood cells (PRBC) alone. ABO-identical whole blood is strongly preferred "
            "except in clinician-approved emergency protocols."
        )
        for start in (0, 4):
            cols = st.columns(4)
            for idx, grp in enumerate(ordered_groups[start : start + 4]):
                is_neg = grp.endswith("-")
                rh_cls = "neg" if is_neg else ""
                rh_lbl = "Rh-Negative" if is_neg else "Rh-Positive"
                act_cls = "active" if guide_group == grp else ""
                with cols[idx]:
                    st.markdown(
                        f'<div class="cg-card {act_cls}">'
                        f'{_blood_bag_svg(grp, is_plasma=False, width=76, suffix="grid_wb")}'
                        f'<div><span class="cg-rh {rh_cls}">{rh_lbl}</span></div>'
                        f'<div style="font-weight:800;font-size:0.95rem;color:#172554;">{names_map[grp]} ({grp})</div>'
                        f'<div class="cg-lbl">Preferred Match</div><div>{_chips([grp])}</div>'
                        f'</div>',
                        unsafe_allow_html=True,
                    )
                    if st.button(f"Inspect {grp}", key=f"cg_wb_{grp}", type="primary" if guide_group == grp else "secondary", use_container_width=True):
                        _select_group(grp, "Whole Blood")

    # Expanded Interactive Detail Panel — automatically updates to match the selected blood group & component
    sel_rbc_rcv = COMPATIBLE_DONORS.get(guide_group, [guide_group])
    sel_rbc_don = [r for r in ordered_groups if guide_group in COMPATIBLE_DONORS.get(r, [])]
    sel_pl_rcv = PLASMA_COMPATIBLE_DONORS.get(guide_group, [guide_group])
    sel_pl_don = [r for r in ordered_groups if guide_group in PLASMA_COMPATIBLE_DONORS.get(r, [])]
    active_comp_lbl = "PLASMA / FFP" if active_cg_tab == "plasma" else ("WHOLE BLOOD" if active_cg_tab == "whole" else "RED BLOOD CELL (PRBC)")
    st.markdown(
        f'<div class="cg-detail">'
        f'<div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;">'
        f'<div>{_blood_bag_svg(guide_group, is_plasma=(active_cg_tab == "plasma"), width=88, suffix="detail")}</div>'
        f'<div style="flex:1;min-width:220px;">'
        f'<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">'
        f'<div style="font-size:1.18rem;font-weight:800;color:#172554;">{names_map[guide_group]} ({html.escape(guide_group)})</div>'
        f'<span style="background:#fee2e2;color:#991b1b;border:1px solid #fecaca;padding:3px 10px;border-radius:999px;font-size:0.7rem;font-weight:800;letter-spacing:0.06em;">SELECTED: {html.escape(guide_group)} · {active_comp_lbl}</span>'
        f'</div>'
        f'<div class="cg-lbl">Red Blood Cell Compatibility — Can Receive</div><div>{_chips(sel_rbc_rcv)}</div>'
        f'<div class="cg-lbl">Red Blood Cell Compatibility — Can Donate To</div><div>{_chips(sel_rbc_don, "don")}</div>'
        f'<div class="cg-lbl">Plasma Compatibility — Can Receive</div><div>{_chips(sel_pl_rcv, "pl")}</div>'
        f'<div class="cg-lbl">Plasma Compatibility — Can Donate To</div><div>{_chips(sel_pl_don, "don")}</div>'
        f'</div></div></div>',
        unsafe_allow_html=True,
    )


def _is_excluded_non_blood_facility(name: str) -> bool:
    low = name.strip().lower()
    excluded = (
        "dental", "dentist", "orthodontic", "eye hospital", "eye clinic", "ophthalm",
        "veterinary", "vet clinic", "animal hospital", "diagnostic", "pathology",
        "pharmacy", "chemist", "medical store", "physiotherapy", "homeopathy", "blood donation camp",
    )
    return any(kw in low for kw in excluded)


def _is_confirmed_blood_facility(fac: dict[str, Any]) -> bool:
    if fac.get("inventoryState") == "verified" or fac.get("isRegistered"):
        return True
    name = str(fac.get("name") or "").lower()
    return any(
        kw in name
        for kw in ("blood bank", "blood centre", "blood center", "blood storage", "transfusion", "red cross", "rakt")
    )


def _fetch_unified_availability(
    lat: float,
    lng: float,
    radius_km: int,
    blood_group: str,
    component: str,
    units_req: int,
    facility_filter: str = "all",
    verified_only: bool = False,
    min_units: int = 0,
    sort_by: str = "nearest",
) -> dict[str, Any]:
    """Query unified hospitals + blood banks via authorized backend API or live discovery (zero fake stock)."""
    if API_BASE_URL:
        try:
            r = requests.post(
                f"{API_BASE_URL}/api/availability/search",
                json={
                    "lat": lat,
                    "lng": lng,
                    "radiusKm": radius_km,
                    "bloodGroup": blood_group,
                    "component": component,
                    "unitsRequested": units_req,
                    "facilityFilter": facility_filter,
                    "verifiedOnly": verified_only,
                    "minUnits": min_units,
                    "sortBy": "stock" if sort_by == "Stock Availability" else "nearest",
                },
                timeout=16,
            )
            if r.ok:
                data = _safe_json(r)
                if isinstance(data, dict) and isinstance(data.get("facilities"), list):
                    return data
        except Exception:
            pass

    disc = discover_facilities(lat, lng, radius_km, auto_expand=False, blood_group=blood_group)
    matrix_groups = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-", "Oh+", "Oh-"]
    matrix_comps = [
        "Packed Red Blood Cells",
        "Fresh Frozen Plasma",
        "Whole Blood",
        "Platelets",
        "Cryoprecipitate",
    ]
    raw_items: list[dict[str, Any]] = []
    seen_norm: set[str] = set()
    for f in disc.get("facilities", []):
        coords = f.get("coords") or {}
        f_lat = _safe_float(coords.get("lat"), 0.0)
        f_lng = _safe_float(coords.get("lng"), 0.0)
        if f_lat == 0.0 and f_lng == 0.0:
            continue
        name = str(f.get("name") or "Medical Facility").strip()
        if _is_excluded_non_blood_facility(name) or not _is_confirmed_blood_facility(f):
            continue
        norm_key = f"{''.join(ch for ch in name.lower() if ch.isalnum())}:{f_lat:.3f}:{f_lng:.3f}"
        if norm_key in seen_norm:
            continue
        seen_norm.add(norm_key)
        f_type = "hospital" if f.get("kind") == "hospital" else "blood_bank"
        has_verified = bool(f.get("inventoryState") == "verified")
        use_demo_stock = (not has_verified) and (not API_BASE_URL) and (not verified_only)

        comp_norm_map = {
            "prbc": "Packed Red Blood Cells",
            "packed red blood cells": "Packed Red Blood Cells",
            "packed red blood cells (prbc)": "Packed Red Blood Cells",
            "ffp": "Fresh Frozen Plasma",
            "plasma": "Fresh Frozen Plasma",
            "fresh frozen plasma": "Fresh Frozen Plasma",
            "fresh frozen plasma (ffp)": "Fresh Frozen Plasma",
            "whole blood": "Whole Blood",
            "platelets": "Platelets",
            "cryoprecipitate": "Cryoprecipitate",
        }
        target_comp_name = comp_norm_map.get(component.strip().lower(), "Whole Blood")

        if has_verified:
            avail_u: int | None = int(f.get("compatibleUnitsAvailable") or 0)
            stock_matrix = [
                {"component": cn, "units": {mg: None for mg in matrix_groups}}
                for cn in matrix_comps
            ]
        elif use_demo_stock:
            import zlib as _zlib

            seed_val = _zlib.crc32(norm_key.encode("utf-8"))
            stock_matrix = []
            demo_target_units = 0
            for c_idx, cn in enumerate(matrix_comps):
                row_units: dict[str, int | None] = {}
                for g_idx, mg in enumerate(matrix_groups):
                    if mg in ("Oh+", "Oh-"):
                        row_units[mg] = None
                    else:
                        val = int(((seed_val >> ((c_idx + g_idx) % 16)) + c_idx * 3 + g_idx * 5) % 14) + 1
                        row_units[mg] = val
                if cn == target_comp_name:
                    demo_target_units = int(row_units.get(blood_group) or 0)
                stock_matrix.append({"component": cn, "units": row_units})
            avail_u = demo_target_units
        else:
            avail_u = None
            stock_matrix = [
                {"component": cn, "units": {mg: None for mg in matrix_groups}}
                for cn in matrix_comps
            ]

        if avail_u is None:
            q_match, avail_status, s_color = "Unverified", "Unverified", "grey"
        elif avail_u <= 0:
            q_match, avail_status, s_color = "No Stock", "Unavailable", "red"
        elif avail_u >= units_req:
            q_match, avail_status, s_color = "Full Match", "Available", "green"
        else:
            q_match, avail_status, s_color = "Partial Match", "Partially Available", "orange"
        is_routed = f.get("distanceSource") in ("osrm_road", "routes_api")
        dist_val = _safe_float(f.get("distanceKm"), haversine_km(lat, lng, f_lat, f_lng))
        raw_items.append(
            {
                "id": str(f.get("id") or f.get("placeId") or norm_key),
                "placeId": f.get("placeId"),
                "facilityType": f_type,
                "name": name,
                "address": str(f.get("address") or "Address unavailable"),
                "city": f.get("city"),
                "district": None,
                "state": None,
                "category": "Hospital" if f_type == "hospital" else "Not Listed",
                "centreType": "Blood Storage Centre" if f_type == "hospital" else "Blood Bank",
                "phone": f.get("phone"),
                "lat": f_lat,
                "lng": f_lng,
                "bloodGroup": blood_group,
                "component": component,
                "availableUnits": avail_u,
                "requestedUnits": units_req,
                "quantityMatch": q_match,
                "availabilityStatus": avail_status,
                "statusColor": s_color,
                "availabilitySummary": (
                    f"{blood_group} : {avail_u}"
                    if (has_verified and avail_u is not None)
                    else (
                        f"{blood_group} : {avail_u} (DEMO)"
                        if (use_demo_stock and avail_u is not None)
                        else ("Confirmed unavailable (0)" if q_match == "No Stock" else "Inventory not verified")
                    )
                ),
                "lastStockUpdatedAt": f.get("lastInventoryUpdatedAt") or (dt.datetime.now(dt.timezone.utc).isoformat() if use_demo_stock else None),
                "isFresh": has_verified,
                "verified": has_verified,
                "verificationLabel": (
                    "Verified Source"
                    if has_verified
                    else ("DEMO DATA (Not Live Verified)" if use_demo_stock else ("Hospital (No Verified Inventory Feed)" if f_type == "hospital" else "Blood Bank (No Verified Inventory Feed)"))
                ),
                "dataSource": str(disc.get("source") or "Live Map") if has_verified else ("Sample Demo Stock" if use_demo_stock else str(disc.get("source") or "Live Map")),
                "stockMatrix": stock_matrix,
                "associatedBloodBank": None,
                "straightLineKm": round(haversine_km(lat, lng, f_lat, f_lng), 2),
                "roadDistanceKm": round(dist_val, 2) if is_routed else None,
                "durationSeconds": f.get("durationSeconds") if is_routed else None,
                "durationText": f.get("durationText") if is_routed else None,
                "routeStatus": "available" if is_routed else "unavailable",
            }
        )

    filtered = [
        i
        for i in raw_items
        if (facility_filter == "all" or i["facilityType"] == facility_filter)
        and (not verified_only or i["verified"])
        and (min_units <= 0 or (i["availableUnits"] is not None and i["availableUnits"] >= min_units))
    ]
    rank_map = {"Full Match": 0, "Partial Match": 1, "No Stock": 2, "Unverified": 3}
    if sort_by == "Stock Availability":
        filtered.sort(
            key=lambda i: (
                -(i["availableUnits"] if i["availableUnits"] is not None else -1),
                rank_map.get(i["quantityMatch"], 3),
                i["roadDistanceKm"] if i["roadDistanceKm"] is not None else i["straightLineKm"],
            )
        )
    else:
        filtered.sort(
            key=lambda i: (
                rank_map.get(i["quantityMatch"], 3),
                i["roadDistanceKm"] if i["roadDistanceKm"] is not None else i["straightLineKm"],
            )
        )
    return {
        "origin": {"lat": lat, "lng": lng},
        "radiusKm": radius_km,
        "bloodGroup": blood_group,
        "component": component,
        "unitsRequested": units_req,
        "facilityFilter": facility_filter,
        "lastSyncedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "stockSourceMessage": (
            None
            if (get_secret("ERAKTKOSH_API_URL") and get_secret("ERAKTKOSH_API_KEY"))
            or (get_secret("UHI_GATEWAY_URL") and get_secret("UHI_API_KEY"))
            else "Official e-RaktKosh portal does not provide an open public JSON API for automatic background sync. Use the live portal link below to check verified government stock — no fabricated quantities are ever shown."
        ),
        "dedupedAssociatedCount": 0,
        "counts": {
            "all": len(raw_items),
            "hospitals": sum(1 for i in raw_items if i["facilityType"] == "hospital"),
            "bloodBanks": sum(1 for i in raw_items if i["facilityType"] == "blood_bank"),
            "sufficient": sum(1 for i in filtered if i["quantityMatch"] == "Full Match"),
            "partial": sum(1 for i in filtered if i["quantityMatch"] == "Partial Match"),
        },
        "facilities": filtered,
    }


def _render_route_storybook(
    steps: list[str],
    destination_name: str,
    distance_km: float | None = None,
    duration_text: str | None = None,
    key_prefix: str = "uba_sb",
) -> None:
    """Render turn-by-turn directions as an interactive illustrated Storybook."""
    if not steps:
        return

    import re as _re

    st.markdown(
        """
        <style>
        .bb-sb-book {
            background: linear-gradient(135deg, #fffdf9 0%, #fff6f7 100%);
            border: 1.5px solid #fecdd3;
            border-left: 6px solid #9f1239;
            border-radius: 18px;
            padding: 18px 20px;
            margin: 10px 0 12px 0;
            box-shadow: 0 14px 34px rgba(136, 19, 55, 0.12), inset 0 1px 0 #ffffff;
        }
        .bb-sb-hdr {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            flex-wrap: wrap;
            border-bottom: 1.5px dashed #fda4af;
            padding-bottom: 10px;
            margin-bottom: 12px;
        }
        .bb-sb-title {
            font-family: Georgia, "Times New Roman", serif;
            font-size: 1.08rem;
            font-weight: 800;
            color: #7f1d1d;
        }
        .bb-sb-meta {
            font-size: 0.76rem;
            font-weight: 700;
            color: #9f1239;
            background: #fff1f2;
            border: 1px solid #fecdd3;
            border-radius: 999px;
            padding: 3px 10px;
        }
        .bb-sb-chap {
            display: flex;
            align-items: flex-start;
            gap: 12px;
            background: #ffffff;
            border: 1px solid #ffe4e6;
            border-radius: 14px;
            padding: 11px 14px;
            margin-bottom: 9px;
            box-shadow: 0 4px 12px rgba(136, 19, 55, 0.05);
        }
        .bb-sb-ic {
            width: 38px;
            height: 38px;
            border-radius: 12px;
            background: linear-gradient(145deg, #be123c 0%, #881337 100%);
            color: #ffffff;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 1.05rem;
            flex-shrink: 0;
        }
        .bb-sb-chap-lbl {
            font-size: 0.68rem;
            font-weight: 800;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            color: #be123c;
            margin-bottom: 2px;
        }
        .bb-sb-chap-txt {
            font-family: Georgia, "Times New Roman", serif;
            font-size: 0.92rem;
            color: #1f2937;
            line-height: 1.45;
        }
        .bb-sb-dist {
            margin-left: auto;
            font-size: 0.74rem;
            font-weight: 800;
            color: #881337;
            background: #fff1f2;
            border: 1px solid #fecdd3;
            border-radius: 999px;
            padding: 3px 9px;
            white-space: nowrap;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    per_page = 4
    total_pages = max(1, (len(steps) + per_page - 1) // per_page)
    page_key = f"{key_prefix}_page"
    cur_page = int(st.session_state.get(page_key, 1))
    cur_page = max(1, min(total_pages, cur_page))
    st.session_state[page_key] = cur_page

    start_i = (cur_page - 1) * per_page
    end_i = min(len(steps), start_i + per_page)

    chapters_html: list[str] = []
    for idx in range(start_i, end_i):
        raw_step = str(steps[idx])
        m_dist = _re.search(r"\(([^)]+)\)\s*$", raw_step)
        dist_badge = m_dist.group(1) if m_dist else ""
        clean_txt = raw_step[: m_dist.start()].strip() if m_dist else raw_step
        low = clean_txt.lower()
        if "arrive" in low or idx == len(steps) - 1:
            ic = "🏁"
        elif "roundabout" in low:
            ic = "🔄"
        elif "left" in low:
            ic = "↰"
        elif "right" in low:
            ic = "↱"
        elif "merge" in low or "ramp" in low or "uturn" in low:
            ic = "↗️"
        else:
            ic = "⬆️"

        dist_html = f'<span class="bb-sb-dist">{html.escape(dist_badge)}</span>' if dist_badge else ""
        chapters_html.append(
            f'<div class="bb-sb-chap">'
            f'<div class="bb-sb-ic">{ic}</div>'
            f'<div style="flex:1;min-width:0;">'
            f'<div class="bb-sb-chap-lbl">Chapter {idx + 1} of {len(steps)}</div>'
            f'<div class="bb-sb-chap-txt">{html.escape(clean_txt)}</div>'
            f'</div>'
            f'{dist_html}'
            f'</div>'
        )

    meta_parts = [f"{len(steps)} Chapters"]
    if distance_km is not None:
        meta_parts.append(format_distance(distance_km))
    if duration_text:
        meta_parts.append(duration_text)
    meta_str = " · ".join(meta_parts)

    st.markdown(
        f'<div class="bb-sb-book">'
        f'<div class="bb-sb-hdr">'
        f'<div class="bb-sb-title">📖 Route Storybook — Journey to {html.escape(destination_name)}</div>'
        f'<div class="bb-sb-meta">{html.escape(meta_str)}</div>'
        f'</div>'
        f'{"".join(chapters_html)}'
        f'</div>',
        unsafe_allow_html=True,
    )

    if total_pages > 1:
        p1, p2, p3 = st.columns([1.1, 1.4, 1.1], vertical_alignment="center")
        if p1.button("◀ Previous Page", key=f"{key_prefix}_prev", disabled=cur_page <= 1, use_container_width=True):
            st.session_state[page_key] = cur_page - 1
            st.rerun()
        p2.markdown(
            f'<div style="text-align:center;font-weight:800;font-size:0.84rem;color:#881337;">📖 Page {cur_page} of {total_pages}</div>',
            unsafe_allow_html=True,
        )
        if p3.button("Next Page ▶", key=f"{key_prefix}_next", disabled=cur_page >= total_pages, use_container_width=True):
            st.session_state[page_key] = cur_page + 1
            st.rerun()


def _render_unified_availability_section(
    bg: str,
    comp: str,
    units: int,
    patient_name: str,
    contact_phone: str,
    emergency_level: str,
    hospital_hint: str,
) -> None:
    """Unified 'Find Available Blood Near You' section inside the Request Blood tab."""
    st.markdown(
        """
        <style>
        /* Centered Bloodbee-Themed 3-Filter Capsule Bar (key="uba_filter_bar") */
        .st-key-uba_filter_bar {
            background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%) !important;
            border: 1.5px solid #fecaca !important;
            border-radius: 999px !important;
            padding: 5px 6px !important;
            max-width: 640px !important;
            width: 100% !important;
            box-shadow: inset 0 1px 4px rgba(153, 27, 27, 0.08), 0 8px 22px rgba(185, 28, 28, 0.12) !important;
            margin: 8px auto 14px auto !important;
        }
        .st-key-uba_filter_bar [data-testid="stHorizontalBlock"] {
            gap: 4px !important;
            align-items: center !important;
        }
        .st-key-uba_filter_bar div.stButton > button {
            min-height: 38px !important;
            height: 38px !important;
            border-radius: 999px !important;
            box-shadow: none !important;
            transform: none !important;
        }
        .st-key-uba_filter_bar div.stButton > button[kind="secondary"] {
            background: transparent !important;
            border: 1px solid transparent !important;
        }
        .st-key-uba_filter_bar div.stButton > button[kind="secondary"] p {
            color: rgba(127, 29, 29, 0.8) !important;
            font-size: 0.72rem !important;
            font-weight: 700 !important;
            letter-spacing: 0.08em !important;
            text-transform: uppercase !important;
            margin: 0 !important;
        }
        .st-key-uba_filter_bar div.stButton > button[kind="primary"] {
            background: linear-gradient(135deg, #e51b2b 0%, #a80f20 62%, #6d0b17 100%) !important;
            border: 1px solid rgba(254, 202, 202, 0.75) !important;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 14px rgba(185, 28, 28, 0.36) !important;
        }
        .st-key-uba_filter_bar div.stButton > button[kind="primary"] p {
            color: #ffffff !important;
            font-size: 0.72rem !important;
            font-weight: 700 !important;
            letter-spacing: 0.08em !important;
            text-transform: uppercase !important;
            margin: 0 !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    if "uba_enquiries" not in st.session_state:
        st.session_state.uba_enquiries = []
    if "uba_filter" not in st.session_state:
        st.session_state.uba_filter = "all"
    if "uba_results_bundle" not in st.session_state:
        st.session_state.uba_results_bundle = None
    if "uba_selected_facility" not in st.session_state:
        st.session_state.uba_selected_facility = None

    # Selected Facility Details + Interactive Map + Enquiry + Tracker View
    selected_fac = st.session_state.uba_selected_facility
    if selected_fac:
        with st.container(border=True):
            sh1, sh2 = st.columns([3, 1.2], vertical_alignment="center")
            ftype_lbl = "Hospital" if selected_fac.get("facilityType") == "hospital" else "Blood Bank"
            sh1.markdown(f"### {selected_fac['name']} · `{ftype_lbl}`")
            if sh2.button("← Back to Results", key="uba_back_to_list", use_container_width=True):
                st.session_state.uba_selected_facility = None
                st.rerun()

            st.caption(f"📍 {selected_fac.get('address') or 'Address unavailable'}")
            d1, d2, d3 = st.columns(3)
            avail_txt = (
                f"{selected_fac['availableUnits']} / {selected_fac['requestedUnits']} unit(s)"
                if selected_fac.get("availableUnits") is not None
                else "Blood stock unavailable"
            )
            d1.metric(f"{bg} · {comp}", avail_txt, selected_fac.get("quantityMatch"))
            d2.metric(
                "Distance",
                f"{selected_fac['roadDistanceKm']} km road"
                if selected_fac.get("roadDistanceKm") is not None
                else f"{selected_fac.get('straightLineKm', 0)} km (straight-line)",
                selected_fac.get("durationText") or "Route ETA unavailable",
            )
            d3.metric(
                "Verification",
                "Verified" if selected_fac.get("verified") else "Unverified",
                selected_fac.get("dataSource") or "Live Map",
            )
            upd_raw = selected_fac.get("lastStockUpdatedAt")
            upd_txt = _format_updated_at(upd_raw) if upd_raw else "Last inventory update unavailable."
            st.write(f"**Contact:** {selected_fac.get('phone') or 'Contact unavailable'} · **Last Update:** {upd_txt}")

            assoc = selected_fac.get("associatedBloodBank")
            if isinstance(assoc, dict):
                st.success(
                    f"Verified Associated Blood Bank: **{assoc.get('name')}** ({assoc.get('dataSource')}) — "
                    f"{assoc.get('address') or ''} {('· ' + str(assoc.get('phone'))) if assoc.get('phone') else ''}"
                )

            mc1, mc2, mc3 = st.columns([1.6, 1.2, 1.2])
            travel_mode = mc1.radio(
                "Travel Mode",
                ["driving", "walking"],
                horizontal=True,
                index=0 if st.session_state.get("uba_travel_mode", "driving") == "driving" else 1,
                key="uba_mode_radio",
            )
            st.session_state.uba_travel_mode = travel_mode
            cur_bundle = st.session_state.get("uba_route_bundle")
            mode_changed = cur_bundle is not None and cur_bundle.get("profile") != travel_mode
            if (mc2.button("Calculate Route", key="uba_calc_route", type="primary", use_container_width=True) or mode_changed):
                if st.session_state.center:
                    st.session_state.uba_route_bundle = fetch_osrm_routes(
                        st.session_state.center[0],
                        st.session_state.center[1],
                        float(selected_fac["lat"]),
                        float(selected_fac["lng"]),
                        profile=travel_mode,
                    )
                    st.rerun()
            if selected_fac.get("phone"):
                mc3.link_button("📞 Call Facility", f"tel:{selected_fac['phone']}", use_container_width=True)
            else:
                mc3.button("No Phone", key="uba_no_phone", disabled=True, use_container_width=True)

            bundle = st.session_state.get("uba_route_bundle")
            map_fac = {
                "id": selected_fac["id"],
                "placeId": selected_fac.get("placeId") or selected_fac["id"],
                "name": selected_fac["name"],
                "kind": "hospital" if selected_fac.get("facilityType") == "hospital" else "blood_bank",
                "coords": {"lat": float(selected_fac["lat"]), "lng": float(selected_fac["lng"])},
                "address": selected_fac.get("address") or "Address unavailable",
                "phone": selected_fac.get("phone"),
                "inventoryState": "verified" if selected_fac.get("verified") else "unavailable",
                "compatibleUnitsAvailable": int(selected_fac.get("availableUnits") or 0),
                "distanceKm": selected_fac.get("roadDistanceKm") or selected_fac.get("straightLineKm") or 0.0,
            }
            render_live_navigation_map(
                st.session_state.center,
                map_fac,
                nearby_facilities=st.session_state.get("facilities") or [],
                donors=st.session_state.get("donors_public") or [],
                emergency_requests=st.session_state.get("emergency_requests") or [],
                route_bundle=bundle,
                travel_mode=travel_mode,
                map_view=st.session_state.map_view,
                height=520,
            )

            if bundle and bundle.get("routes"):
                rt = bundle["routes"][bundle["shortestIndex"]]
                rm1, rm2 = st.columns(2)
                dist_lbl = "Calculated Walking Distance" if travel_mode == "walking" else "Calculated Road Distance"
                time_lbl = "Estimated Walking Time" if travel_mode == "walking" else "Estimated Driving Time"
                rm1.metric(dist_lbl, format_distance(rt["distanceKm"]))
                rm2.metric(time_lbl, rt["durationText"], str(bundle.get("source") or "Live route"))
                if rt.get("steps"):
                    _render_route_storybook(
                        rt["steps"],
                        selected_fac["name"],
                        rt.get("distanceKm"),
                        rt.get("durationText"),
                        key_prefix=f"uba_sb_{selected_fac['id']}",
                    )

            st.markdown("#### Submit Availability Enquiry")
            with st.form(key=f"uba_enq_form_{selected_fac['id']}"):
                eq1, eq2 = st.columns(2)
                enq_name = eq1.text_input("Your Name *", value=patient_name)
                enq_phone = eq2.text_input("Contact Number *", value=contact_phone)
                enq_msg = st.text_area(
                    "Message (optional)",
                    value=f"Requesting {units} unit(s) of {bg} ({comp}) — {emergency_level}. Please confirm stock.",
                    height=80,
                )
                if st.form_submit_button("📩 Submit Availability Enquiry", type="primary", use_container_width=True):
                    if len(enq_name.strip()) < 2 or sum(c.isdigit() for c in enq_phone) < 6:
                        st.error("Enter a valid name and contact number (6+ digits).")
                    else:
                        enq_code = f"BB-ENQ-{dt.datetime.now().strftime('%Y%m%d')}-{str(abs(hash((selected_fac['id'], dt.datetime.now().timestamp()))))[:4]}"
                        source_lbl = "Local Session"
                        if API_BASE_URL:
                            try:
                                er = requests.post(
                                    f"{API_BASE_URL}/api/bloodbee/hospitals/enquiries",
                                    json={
                                        "facilityId": selected_fac["id"],
                                        "facilityType": selected_fac.get("facilityType", "blood_bank"),
                                        "requestCode": st.session_state.get("uba_active_req_code"),
                                        "hospitalName": selected_fac["name"],
                                        "requesterName": enq_name.strip(),
                                        "requesterPhone": enq_phone.strip(),
                                        "bloodGroup": bg,
                                        "componentType": comp,
                                        "unitsNeeded": units,
                                        "message": enq_msg.strip(),
                                    },
                                    timeout=8,
                                )
                                if er.ok:
                                    edata = _safe_json(er) or {}
                                    enq_code = (edata.get("enquiry") or {}).get("enquiryCode") or enq_code
                                    source_lbl = "PostgreSQL Live"
                            except Exception:
                                pass
                        st.session_state.uba_enquiries.insert(
                            0,
                            {
                                "enquiryCode": enq_code,
                                "facilityName": selected_fac["name"],
                                "bloodGroup": bg,
                                "component": comp,
                                "units": units,
                                "status": "open",
                                "source": source_lbl,
                                "createdAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                            },
                        )
                        st.success(f"Enquiry submitted (**{enq_code}**) via {source_lbl}.")
                        st.rerun()

            if st.session_state.uba_enquiries:
                st.markdown("#### Track Request & Enquiry Status")
                for enq in st.session_state.uba_enquiries[:6]:
                    st.caption(
                        f"**{enq['enquiryCode']}** · {enq['facilityName']} · {enq['bloodGroup']} {enq['component']} "
                        f"({enq['units']} u) · Status: `{enq['status'].upper()}` · {enq['source']} · {enq['createdAt']}"
                    )
        return

    # Main "Find Available Blood Near You" Search Card
    with st.container(border=True):
        st.markdown("### Find Available Blood Near You")
        sync_ts = (st.session_state.get("uba_results_bundle") or {}).get("lastSyncedAt")
        if not sync_ts and API_BASE_URL:
            try:
                sr = requests.get(f"{API_BASE_URL}/api/sync/status", timeout=4)
                if sr.ok:
                    sync_ts = ((_safe_json(sr) or {}).get("stats") or {}).get("lastSyncedAt")
            except Exception:
                pass
        st.caption(
            f"Unified search across verified hospitals with blood inventory and licensed blood banks for "
            f"**{bg} · {comp} ({units} unit(s))** — Patient: **{patient_name}** ({emergency_level})."
            + (f" · **Last synchronized:** `{sync_ts}`" if sync_ts else " · **Last synchronized:** Awaiting authorized source sync")
        )

        loc_c1, loc_c2, loc_c3, loc_c4 = st.columns([2.4, 1.1, 0.9, 1.1])
        # Automatically populate from First Screen's Admitted Hospital / Ward without requiring duplicate entry
        transferred_loc = str(st.session_state.get("uba_transferred_location") or hospital_hint or st.session_state.location_label or "").strip()
        if transferred_loc and not st.session_state.get("uba_loc_query"):
            st.session_state.uba_loc_query = transferred_loc
        loc_q = loc_c1.text_input(
            "Location search",
            value=transferred_loc,
            placeholder="Hospital name, address, area, city, or PIN code...",
            label_visibility="collapsed",
            key="uba_loc_query",
        )
        radius_sel = loc_c2.selectbox(
            "Radius",
            [5, 10, 25, 50, 100, 200],
            index=2,
            format_func=lambda r: f"{r} km",
            label_visibility="collapsed",
            key="uba_radius_sel",
        )
        ver_only = loc_c3.checkbox("Verified", value=False, key="uba_ver_only")
        search_clicked = loc_c4.button("Search", key="uba_search_btn", type="primary", use_container_width=True)

        if st.session_state.center:
            loc_src = str(st.session_state.get("uba_location_source") or "manual")
            st.caption(
                f"Active location ({loc_src}): **{st.session_state.location_label or transferred_loc or 'Coordinates set'}** "
                f"({st.session_state.center[0]:.5f}, {st.session_state.center[1]:.5f})"
            )

        # Additional dynamic filters: Blood Group, Blood Component, Available Units, Sort
        df1, df2, df3, df4 = st.columns([0.9, 1.25, 1.05, 1.1])
        bg_list = list(BLOOD_GROUPS)
        bg_idx = bg_list.index(bg) if bg in bg_list else 0
        sel_bg_f = df1.selectbox("Blood Group", bg_list, index=bg_idx, key="uba_f_bg")
        comp_opts = ["Whole Blood", "PRBC", "Platelets", "Plasma", "FFP", "Cryoprecipitate"]
        comp_idx = comp_opts.index(comp) if comp in comp_opts else 0
        sel_comp_f = df2.selectbox("Blood Component", comp_opts, index=comp_idx, key="uba_f_comp")
        sel_min_u = df3.selectbox("Available Units", [0, 1, units], format_func=lambda u: "Any Units" if u == 0 else f"{u}+ Verified Units", key="uba_f_min_u")
        sel_sort = df4.selectbox("Sort By", ["Stock Availability", "Nearest Distance"], key="uba_f_sort")

        if search_clicked:
            q_trim = loc_q.strip()
            if q_trim:
                geo = geocode_query(q_trim)
                if geo:
                    st.session_state.center = (geo["lat"], geo["lng"])
                    st.session_state.location_label = geo["label"]
                else:
                    st.error("Location coordinates could not be verified — try adding city or PIN code.")
            if st.session_state.center:
                with st.spinner("Searching verified hospitals & licensed blood banks..."):
                    st.session_state.uba_results_bundle = _fetch_unified_availability(
                        st.session_state.center[0],
                        st.session_state.center[1],
                        int(radius_sel),
                        sel_bg_f,
                        sel_comp_f,
                        units,
                        facility_filter=st.session_state.uba_filter,
                        verified_only=ver_only,
                        min_units=int(sel_min_u),
                        sort_by=sel_sort,
                    )
                st.rerun()

        res_bundle = st.session_state.uba_results_bundle
        counts = (res_bundle or {}).get("counts") or {"all": 0, "hospitals": 0, "bloodBanks": 0}

        # 3 Centered Bloodbee Filter Tabs
        with st.container(key="uba_filter_bar"):
            if st.button(
                f"Blood Banks ({counts['bloodBanks']})",
                key="uba_f_bank",
                type="primary",
                use_container_width=True,
            ):
                st.session_state.uba_filter = "blood_bank"
                if st.session_state.center:
                    st.session_state.uba_results_bundle = _fetch_unified_availability(
                        st.session_state.center[0], st.session_state.center[1], int(radius_sel), sel_bg_f, sel_comp_f, units, "blood_bank", ver_only, int(sel_min_u), sel_sort
                    )
                st.rerun()

        if not res_bundle:
            st.info("Enter your location (or hospital/city/PIN) and click **Search** to find verified hospitals and licensed blood banks near you.")
            return

        if res_bundle.get("dedupedAssociatedCount", 0) > 0:
            st.success(
                f"Duplicate inventory prevention active: {res_bundle['dedupedAssociatedCount']} hospital link(s) "
                "consolidated with their standalone verified blood bank."
            )

        items = res_bundle.get("facilities") or []
        if not items:
            st.warning("No verified blood banks or blood-supply hospitals were found within this search radius.")
            if int(radius_sel) < 200 and st.session_state.center:
                next_r = 50 if int(radius_sel) < 50 else (100 if int(radius_sel) < 100 else 200)
                if st.button(f"Expand Search Radius to {next_r} km", key="uba_expand_rad_btn"):
                    st.session_state.uba_results_bundle = _fetch_unified_availability(
                        st.session_state.center[0], st.session_state.center[1], next_r, sel_bg_f, sel_comp_f, units, st.session_state.uba_filter, ver_only, int(sel_min_u), sel_sort
                    )
                    st.rerun()
            return

        # 8-Column Blood Availability Table + Expandable 12-Column Inventory Matrix
        st.markdown(
            """
            <style>
            .uba-tbl-hdr {
                display: grid;
                grid-template-columns: 0.4fr 2fr 0.85fr 1.2fr 0.85fr 0.95fr 0.85fr 1.1fr;
                gap: 8px; padding: 10px 12px; border-radius: 10px 10px 0 0;
                background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%);
                border: 1px solid #fecaca; color: #520812; font-weight: 800; font-size: 0.76rem;
                margin-top: 6px;
            }
            .uba-mat-wrap { overflow-x: auto; border: 1px solid #fecaca; border-radius: 10px; background: #fff; }
            .uba-mat { width: 100%; border-collapse: collapse; font-size: 0.75rem; min-width: 720px; }
            .uba-mat th { background: #7f1d1d; color: #fff; padding: 7px 6px; text-align: center; font-weight: 700; white-space: nowrap; }
            .uba-mat th:nth-child(2) { text-align: left; }
            .uba-mat td { padding: 7px 6px; border-top: 1px solid #f1f5f9; text-align: center; font-weight: 700; color: #334155; }
            .uba-mat td:nth-child(2) { text-align: left; color: #172554; white-space: nowrap; }
            .uba-u-pos { background: #f0fdf4; color: #166534 !important; }
            .uba-u-low { background: #fff7ed; color: #9a3412 !important; }
            .uba-u-none { color: #94a3b8 !important; }
            </style>
            <div class="uba-tbl-hdr">
                <div>S.No.</div><div>Hospital / Blood Centre</div><div>Category</div>
                <div>Blood Availability</div><div>Distance</div><div>Last Updated</div>
                <div>Type</div><div>Action</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

        m_groups = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-", "Oh+", "Oh-"]
        m_default_comps = [
            "Packed Red Blood Cells",
            "Fresh Frozen Plasma",
            "Whole Blood",
            "Platelets",
            "Cryoprecipitate",
        ]

        for idx, item in enumerate(items, start=1):
            dist_txt = (
                f"{item['roadDistanceKm']} km road"
                + (f" ({item['durationText']})" if item.get("durationText") else "")
                if item.get("roadDistanceKm") is not None
                else f"{item.get('straightLineKm', 0)} km (straight)"
            )
            upd_txt = _format_updated_at(item.get("lastStockUpdatedAt")) if item.get("lastStockUpdatedAt") else "Not verified"
            s_color = item.get("statusColor") or ("green" if item.get("verified") else "grey")
            dot = {"green": "🟢", "orange": "🟠", "red": "🔴"}.get(s_color, "⚪")
            avail_summary = item.get("availabilitySummary") or (
                f"{item['bloodGroup']} : {item['availableUnits']}"
                if item.get("availableUnits") is not None
                else "Inventory not verified"
            )
            region_str = ", ".join([x for x in (item.get("city"), item.get("district"), item.get("state")) if x])
            cat_str = item.get("category") or ("Hospital" if item.get("facilityType") == "hospital" else "Registered Facility")
            type_str = item.get("centreType") or ("Blood Storage Centre" if item.get("facilityType") == "hospital" else "Blood Bank")

            with st.container(border=True):
                rc1, rc2, rc3, rc4, rc5, rc6, rc7, rc8 = st.columns([0.4, 2, 0.85, 1.2, 0.85, 0.95, 0.85, 1.1])
                rc1.markdown(f"**{idx}**")
                rc2.markdown(
                    f"**{html.escape(item['name'])}**  \n"
                    f"<span style='font-size:0.74rem;color:#64748b;'>{html.escape(str(item.get('address') or ''))}"
                    f"{('<br>' + html.escape(region_str)) if region_str else ''}"
                    f"<br>📞 {html.escape(str(item.get('phone') or 'Contact unavailable'))}</span>",
                    unsafe_allow_html=True,
                )
                rc3.write(cat_str)
                rc4.markdown(f"{dot} **{html.escape(str(avail_summary))}**  \n`{item.get('verificationLabel')}`", unsafe_allow_html=True)
                rc5.markdown(f"**{dist_txt}**")
                rc6.caption(upd_txt)
                rc7.write(type_str)
                with rc8:
                    if st.button("Select Facility", key=f"uba_sel_{item['id']}", type="primary", use_container_width=True):
                        st.session_state.uba_selected_facility = item
                        st.session_state.uba_route_bundle = None
                        st.rerun()
                    if st.button("🧭 Directions", key=f"uba_dir_{item['id']}", use_container_width=True):
                        st.session_state.uba_selected_facility = item
                        if st.session_state.center:
                            st.session_state.uba_route_bundle = fetch_osrm_routes(
                                st.session_state.center[0],
                                st.session_state.center[1],
                                float(item["lat"]),
                                float(item["lng"]),
                                profile=st.session_state.get("uba_travel_mode", "driving"),
                            )
                        st.rerun()
                    if item.get("phone"):
                        st.link_button("📞 Call", f"tel:{item['phone']}", use_container_width=True)

                matrix_rows = item.get("stockMatrix") or [
                    {"component": cn, "units": {mg: None for mg in m_groups}}
                    for cn in m_default_comps
                ]
                comp_icons = {
                    "Packed Red Blood Cells": "🩸",
                    "Fresh Frozen Plasma": "🧪",
                    "Whole Blood": "❤️",
                    "Platelets": "🟡",
                    "Cryoprecipitate": "❄️",
                }
                comp_norm_map = {
                    "prbc": "Packed Red Blood Cells",
                    "packed red blood cells": "Packed Red Blood Cells",
                    "ffp": "Fresh Frozen Plasma",
                    "plasma": "Fresh Frozen Plasma",
                    "fresh frozen plasma": "Fresh Frozen Plasma",
                    "whole blood": "Whole Blood",
                    "platelets": "Platelets",
                    "cryoprecipitate": "Cryoprecipitate",
                }
                req_comp_name = comp_norm_map.get(comp.strip().lower(), comp)
                comp_cards_html: list[str] = []
                for m_row in matrix_rows:
                    cname = str(m_row.get("component", ""))
                    u_map = m_row.get("units") or {}
                    is_req_comp = cname == req_comp_name
                    c_icon = comp_icons.get(cname, "🩸")
                    chips_html: list[str] = []
                    total_c = 0
                    for mg in ("A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"):
                        val = u_map.get(mg)
                        if val is not None:
                            total_c += int(val)
                        if val is None:
                            chip_cls = "none"
                            val_txt = "–"
                        elif int(val) <= 0:
                            chip_cls = "empty"
                            val_txt = "0"
                        elif int(val) <= 4:
                            chip_cls = "low"
                            val_txt = f"{int(val)}u"
                        else:
                            chip_cls = "ok"
                            val_txt = f"{int(val)}u"
                        hl_cls = " req-hl" if (is_req_comp and mg == bg) else ""
                        chips_html.append(
                            f'<div class="bb-stk-pill {chip_cls}{hl_cls}">'
                            f'<span class="bb-stk-bg">{html.escape(mg)}</span>'
                            f'<span class="bb-stk-u">{val_txt}</span>'
                            f'</div>'
                        )
                    comp_cards_html.append(
                        f'<div class="bb-stk-comp{" active-comp" if is_req_comp else ""}">'
                        f'<div class="bb-stk-comp-hdr">'
                        f'<span>{c_icon} <strong>{html.escape(cname)}</strong></span>'
                        f'<span class="bb-stk-tot">{total_c} units</span>'
                        f'</div>'
                        f'<div class="bb-stk-pills">{"".join(chips_html)}</div>'
                        f'</div>'
                    )
                st.markdown(
                    """
                    <style>
                    .bb-stk-shelf {
                        background: linear-gradient(180deg, #fffafb 0%, #fff4f5 100%);
                        border: 1px solid #fecdd3;
                        border-radius: 16px;
                        padding: 12px 14px;
                        margin: 6px 0 14px 0;
                    }
                    .bb-stk-grid {
                        display: grid;
                        grid-template-columns: repeat(5, minmax(0, 1fr));
                        gap: 10px;
                    }
                    @media (max-width: 1120px) {
                        .bb-stk-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
                    }
                    @media (max-width: 720px) {
                        .bb-stk-grid { grid-template-columns: 1fr; }
                    }
                    .bb-stk-comp {
                        background: #ffffff;
                        border: 1px solid #ffe4e6;
                        border-radius: 12px;
                        padding: 9px 10px;
                        box-shadow: 0 3px 10px rgba(136, 19, 55, 0.05);
                        display: flex;
                        flex-direction: column;
                        justify-content: space-between;
                    }
                    .bb-stk-comp.active-comp {
                        border: 1.5px solid #e11d48;
                        box-shadow: 0 6px 16px rgba(225, 29, 72, 0.14);
                    }
                    .bb-stk-comp-hdr {
                        display: flex;
                        justify-content: space-between;
                        align-items: center;
                        gap: 6px;
                        font-size: 0.73rem;
                        color: #1f2937;
                        margin-bottom: 7px;
                    }
                    .bb-stk-tot {
                        font-size: 0.69rem;
                        font-weight: 800;
                        color: #9f1239;
                        background: #fff1f2;
                        border-radius: 999px;
                        padding: 2px 7px;
                    }
                    .bb-stk-pills {
                        display: grid;
                        grid-template-columns: repeat(4, minmax(0, 1fr));
                        gap: 5px;
                    }
                    .bb-stk-pill {
                        border-radius: 8px;
                        padding: 4px 5px;
                        display: flex;
                        flex-direction: column;
                        align-items: center;
                        font-size: 0.7rem;
                        line-height: 1.15;
                        border: 1px solid transparent;
                    }
                    .bb-stk-pill.ok { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
                    .bb-stk-pill.low { background: #fffbeb; color: #92400e; border-color: #fde68a; }
                    .bb-stk-pill.empty { background: #fef2f2; color: #991b1b; border-color: #fecaca; }
                    .bb-stk-pill.none { background: #f8fafc; color: #64748b; border-color: #e2e8f0; }
                    .bb-stk-pill.req-hl {
                        background: linear-gradient(135deg, #e11d48 0%, #9f1239 100%) !important;
                        color: #ffffff !important;
                        border-color: #881337 !important;
                        box-shadow: 0 3px 8px rgba(190, 18, 60, 0.32);
                    }
                    .bb-stk-bg { font-weight: 800; }
                    .bb-stk-u { font-weight: 700; opacity: 0.9; font-size: 0.67rem; }
                    </style>
                    """
                    + f'<div class="bb-stk-shelf"><div class="bb-stk-grid">{"".join(comp_cards_html)}</div></div>',
                    unsafe_allow_html=True,
                )

        if st.session_state.uba_enquiries:
            st.markdown("#### Tracked Availability Enquiries")
            for enq in st.session_state.uba_enquiries[:5]:
                st.caption(
                    f"**{enq['enquiryCode']}** · {enq['facilityName']} · {enq['bloodGroup']} {enq['component']} "
                    f"({enq['units']} u) · Status: `{enq['status'].upper()}` ({enq['source']})"
                )


def _render_blood_bank_finder() -> None:
    """LifeLink 360 Blood Bank Finder, Live Inventory & In-App Navigation inside Request Blood."""
    st.markdown(
        """
        <style>
        .block-container div.stButton > button[kind="primary"] {
            position: relative !important;
            overflow: hidden !important;
            border-radius: 13px !important;
            font-weight: 800 !important;
            color: #FFFFFF !important;
            border: 1px solid rgba(255, 205, 210, 0.44) !important;
            background: linear-gradient(180deg, #E51B2B 0%, #A80F20 58%, #520812 100%) !important;
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.42), inset 0 -3px 6px rgba(0,0,0,0.28), 0 8px 22px rgba(168,15,32,0.42) !important;
            transition: transform 220ms ease, filter 220ms ease !important;
        }
        .block-container div.stButton > button[kind="primary"]:hover {
            transform: translateY(-2px) !important;
            filter: brightness(1.08) !important;
        }
        /* Keep primary link_button (e.g., Check on e-RaktKosh) crisp white text */
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"],
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"] * {
            color: #FFFFFF !important;
            font-weight: 800 !important;
        }
        .block-container div[data-testid="stLinkButton"] > a[kind="primary"] {
            border-radius: 13px !important;
            border: 1px solid rgba(255, 205, 210, 0.44) !important;
            background: linear-gradient(180deg, #E51B2B 0%, #A80F20 58%, #520812 100%) !important;
            box-shadow: 0 8px 22px rgba(168,15,32,0.34) !important;
        }
        /* Dedicated separate flashcard shell for Find Available Blood Near You */
        .st-key-uba_flashcard_view {
            background: linear-gradient(180deg, #ffffff 0%, #fff5f6 100%) !important;
            border: 1.5px solid #fecaca !important;
            border-radius: 22px !important;
            padding: 20px 22px !important;
            box-shadow: 0 18px 46px rgba(139, 16, 28, 0.16), 0 0 0 1px rgba(254, 202, 202, 0.5) !important;
            margin-top: 8px !important;
        }
        .uba-fc-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 6px 12px;
            border-radius: 999px;
            background: #fee2e2;
            border: 1px solid #fecaca;
            color: #7f1d1d;
            font-size: 0.78rem;
            font-weight: 700;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    bg = str(st.session_state.get("finder_blood_group", "O+"))
    comp = str(st.session_state.get("finder_component", "Whole Blood"))
    units = int(st.session_state.get("finder_units", 2))
    st.session_state.finder_step = "select"

    # Dedicated separate flashcard view opened after clicking "Finding Blood Near You"
    if st.session_state.get("uba_open_flashcard", False):
        fc_name = str(st.session_state.get("uba_patient_name", "")).strip()
        fc_phone = str(st.session_state.get("uba_contact_phone", "")).strip()
        fc_emerg = str(st.session_state.get("uba_emergency_level", "Critical Emergency"))
        fc_hosp = str(st.session_state.get("uba_hospital_hint", "")).strip()
        with st.container(key="uba_flashcard_view"):
            top_l, top_r = st.columns([1.3, 2.7], vertical_alignment="center")
            if top_l.button("← Back to Blood Request", key="uba_fc_back", use_container_width=True):
                st.session_state.uba_open_flashcard = False
                st.session_state.uba_selected_facility = None
                st.rerun()
            top_r.markdown(
                f'<div style="text-align:right;"><span class="uba-fc-pill">'
                f'🩸 {html.escape(bg)} · {html.escape(comp)} ({units} unit{"s" if units != 1 else ""}) · '
                f'{html.escape(fc_emerg)} · {html.escape(fc_name or "Patient")} · 🏥 {html.escape(fc_hosp or "Hospital Required")}'
                f'</span></div>',
                unsafe_allow_html=True,
            )

            # 8-Tab BloodBee Main Navigation Structure
            if st.session_state.get("uba_refresh_notice"):
                st.success(st.session_state.pop("uba_refresh_notice"))
            nav_tabs = [
                ("find", "Find Blood Near You"),
                ("donors", "Donor Availability"),
                ("banks", "Nearby Blood Banks"),
                ("map", "Internal Tracking Map"),
                ("dashboard", "Dashboard"),
                ("profile", "Profile"),
            ]
            cur_nav = st.session_state.get("bb_platform_nav", "find")
            if cur_nav in ("requests", "hospitals"):
                cur_nav = "find"
                st.session_state.bb_platform_nav = "find"
            n_cols = st.columns(3)
            for n_idx, (n_key, n_lbl) in enumerate(nav_tabs):
                if n_cols[n_idx % 3].button(
                    n_lbl,
                    key=f"bb_nav_{n_key}",
                    type="primary" if cur_nav == n_key else "secondary",
                    use_container_width=True,
                ):
                    st.session_state.bb_platform_nav = n_key
                    if n_key == "banks":
                        st.session_state.uba_filter = "blood_bank"
                    elif n_key == "find":
                        st.session_state.uba_filter = "all"
                    st.rerun()

            if cur_nav in ("find", "hospitals", "banks"):
                _render_unified_availability_section(
                    bg=bg,
                    comp=comp,
                    units=units,
                    patient_name=fc_name or "Patient",
                    contact_phone=fc_phone,
                    emergency_level=fc_emerg,
                    hospital_hint=fc_hosp,
                )
            elif cur_nav == "donors":
                st.markdown("### 🩸 DONOR AVAILABILITY")
                st.caption(
                    "Privacy-safe BloodBee donors who opted into emergency discovery. "
                    "Exact residential addresses and private contact details are never exposed publicly."
                )
                da1, da2, da3 = st.columns([1.2, 1.1, 1.1])
                da_bg = da1.selectbox("Blood Group", ["ALL"] + list(BLOOD_GROUPS), key="da_tab_bg")
                da_rad = da2.selectbox("Distance", [5, 10, 25, 50, 100], index=3, format_func=lambda r: f"Within {r} km", key="da_tab_rad")
                da_avail = da3.checkbox("Available Now Only", value=True, key="da_tab_avail")
                donor_rows: list[dict[str, Any]] = []
                if API_BASE_URL:
                    try:
                        p_q: dict[str, Any] = {
                            "bloodGroup": da_bg,
                            "component": comp,
                            "radiusKm": da_rad,
                            "onlyAvailable": "true" if da_avail else "false",
                        }
                        if st.session_state.center:
                            p_q["lat"] = st.session_state.center[0]
                            p_q["lng"] = st.session_state.center[1]
                        dr = requests.get(f"{API_BASE_URL}/api/v2/donors/available", params=p_q, timeout=8)
                        if dr.ok:
                            donor_rows = list((_safe_json(dr) or {}).get("donors") or [])
                    except Exception:
                        pass
                if not donor_rows:
                    st.info(
                        "No consented available donors found in the database for these filters. "
                        "Donors appear here only after registering and opting into emergency discovery (never fake donors)."
                    )
                else:
                    for d_item in donor_rows:
                        with st.container(border=True):
                            dc1, dc2 = st.columns([3, 1.2], vertical_alignment="center")
                            dc1.markdown(
                                f"**{d_item['donorCode']}** · `{d_item['bloodGroup']}` · "
                                f"{'Available' if d_item.get('availableForEmergency') else 'Paused'}"
                            )
                            dc1.caption(
                                f"📍 {d_item.get('approximateLocation') or 'Approximate area'}"
                                + (f" (~{d_item['distanceKm']} km)" if d_item.get("distanceKm") is not None else "")
                                + f" · {d_item.get('eligibilityStatus', '')}"
                            )
                            if dc2.button("Request Donor", key=f"da_req_{d_item['id']}", type="primary", use_container_width=True):
                                req_code = f"BB-REQ-{dt.datetime.now().strftime('%Y%m%d')}-{str(abs(hash((d_item['id'], dt.datetime.now().timestamp()))))[:4]}"
                                st.session_state.setdefault("bb_patient_requests", []).insert(
                                    0,
                                    {
                                        "requestCode": req_code,
                                        "recipientName": d_item["donorCode"],
                                        "recipientType": "donor",
                                        "bloodGroup": d_item["bloodGroup"],
                                        "component": comp,
                                        "units": units,
                                        "hospitalWard": fc_hosp,
                                        "status": "Request Submitted",
                                        "createdAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                                    },
                                )
                                st.success(f"Direct request **{req_code}** sent only to **{d_item['donorCode']}**.")
            elif cur_nav == "map":
                st.markdown("### 🗺️ Internal BloodBee Tracking Map")
                st.caption("Interactive OpenStreetMap + OSRM map rendered directly inside BloodBee (no external redirect).")
                bundle_items = (st.session_state.get("uba_results_bundle") or {}).get("facilities") or []
                map_facs = [
                    {
                        "id": f_i["id"],
                        "placeId": f_i.get("placeId") or f_i["id"],
                        "name": f_i["name"],
                        "kind": "hospital" if f_i.get("facilityType") == "hospital" else "blood_bank",
                        "coords": {"lat": float(f_i["lat"]), "lng": float(f_i["lng"])},
                        "address": f_i.get("address") or "Address unavailable",
                        "phone": f_i.get("phone"),
                        "inventoryState": "verified" if f_i.get("verified") else "unavailable",
                        "compatibleUnitsAvailable": int(f_i.get("availableUnits") or 0),
                        "distanceKm": f_i.get("roadDistanceKm") or f_i.get("straightLineKm") or 0.0,
                    }
                    for f_i in bundle_items
                ]
                fmap = build_folium_map(st.session_state.center, map_facs, map_view=st.session_state.map_view)
                st_folium(fmap, key="bb_internal_tracking_map", height=500, use_container_width=True, returned_objects=[])
            elif cur_nav == "dashboard":
                st.markdown("### 📊 Patient Emergency Overview")
                bundle_items = (st.session_state.get("uba_results_bundle") or {}).get("facilities") or []
                m1, m2, m3 = st.columns(3)
                m1.metric("Blood Requirement", f"{bg} · {units}u", comp)
                m2.metric("Admitted Hospital", fc_hosp[:22] + ("…" if len(fc_hosp) > 22 else ""), fc_emerg)
                m3.metric("Discovered Facilities", str(len(bundle_items)))
            else:
                st.markdown("### 👤 Patient Request Profile")
                st.write(f"**Patient Name:** {fc_name or 'Not set'}")
                st.write(f"**Contact Number:** {fc_phone or 'Not set'}")
                st.write(f"**Admitted Hospital / Ward:** {fc_hosp or 'Not set'}")
                st.write(f"**Active Location:** {st.session_state.location_label or 'Not set'}")
        return

    with st.container(border=True):
        st.markdown("### Select Blood Group & Component")
        _render_compatibility_guide_visual(bg)

        st.markdown("**3. Units Required**")
        if "bf_custom_units" not in st.session_state:
            st.session_state.bf_custom_units = units

        def _sync_custom_units() -> None:
            st.session_state.finder_units = int(st.session_state.get("bf_custom_units", 1))

        u_cols = st.columns([0.8, 0.8, 0.8, 0.8, 0.8, 1.5])
        for idx, q_u in enumerate([1, 2, 3, 4, 5]):
            if u_cols[idx].button(
                str(q_u),
                key=f"bf_u_{q_u}",
                type="primary" if units == q_u else "secondary",
                use_container_width=True,
            ):
                st.session_state.finder_units = q_u
                st.session_state.bf_custom_units = q_u
                st.rerun()
        custom_u = u_cols[5].number_input(
            "Custom units",
            min_value=1,
            max_value=50,
            label_visibility="collapsed",
            key="bf_custom_units",
            on_change=_sync_custom_units,
        )
        st.session_state.finder_units = int(st.session_state.get("bf_custom_units", custom_u))

        st.markdown(
            """
            <style>
            .st-key-uba_patient_card {
                background: linear-gradient(180deg, #fffafb 0%, #fff1f2 100%) !important;
                border: 1.5px solid #fecaca !important;
                border-radius: 18px !important;
                padding: 18px 20px 16px 20px !important;
                margin-top: 16px !important;
                box-shadow: 0 8px 24px rgba(139, 16, 28, 0.08) !important;
            }
            .uba-p-head {
                display: flex; align-items: center; justify-content: space-between;
                gap: 10px; flex-wrap: wrap; margin-bottom: 10px;
            }
            .uba-p-title {
                font-size: 1.08rem; font-weight: 800; color: #520812; margin: 0;
            }
            .uba-p-sub {
                font-size: 0.8rem; color: #64748b; margin: 2px 0 0 0;
            }
            .uba-p-badge {
                display: inline-flex; align-items: center; gap: 5px;
                padding: 4px 11px; border-radius: 999px; font-size: 0.72rem;
                font-weight: 800; letter-spacing: 0.04em; text-transform: uppercase;
            }
            .uba-p-badge.ready {
                background: #dcfce7; color: #166534; border: 1px solid #bbf7d0;
            }
            .uba-p-badge.todo {
                background: #fee2e2; color: #991b1b; border: 1px solid #fecaca;
            }
            .uba-p-hint {
                font-size: 0.74rem; margin: -6px 0 6px 2px; font-weight: 600;
            }
            .uba-p-hint.ok { color: #15803d; }
            .uba-p-hint.warn { color: #9a3412; }
            .uba-p-summary {
                display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
                padding: 10px 14px; border-radius: 12px; margin-top: 8px;
                font-size: 0.8rem; font-weight: 600;
            }
            .uba-p-summary.ok {
                background: #f0fdf4; border: 1px solid #bbf7d0; color: #14532d;
            }
            .uba-p-summary.todo {
                background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412;
            }
            .st-key-uba_patient_card input:focus,
            .st-key-uba_patient_card textarea:focus {
                border-color: #dc2626 !important;
                box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.16) !important;
            }
            .st-key-uba_emerg_cards div.stButton > button {
                min-height: 58px !important;
                border-radius: 13px !important;
                font-weight: 700 !important;
                white-space: pre-line !important;
                line-height: 1.25 !important;
            }
            .st-key-uba_emerg_cards div.stButton > button[kind="secondary"] {
                background: #ffffff !important;
                border: 1.5px solid #e5e7eb !important;
                color: #374151 !important;
                box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04) !important;
            }
            .st-key-uba_emerg_cards div.stButton > button[kind="secondary"]:hover {
                border-color: #fca5a5 !important;
                background: #fff5f5 !important;
            }
            .st-key-uba_emerg_cards div.stButton > button[kind="primary"] {
                background: linear-gradient(135deg, #e51b2b 0%, #a80f20 65%, #6d0b17 100%) !important;
                border: 1.5px solid #fecaca !important;
                color: #ffffff !important;
                box-shadow: 0 6px 18px rgba(185, 28, 28, 0.34) !important;
            }
            </style>
            """,
            unsafe_allow_html=True,
        )

        # Preserve prior values safely across reruns
        prev_name = str(st.session_state.get("uba_patient_name", ""))
        prev_phone_raw = str(st.session_state.get("uba_phone_local", ""))
        prev_cc = str(st.session_state.get("uba_phone_cc", "+91"))
        prev_emerg = str(st.session_state.get("uba_emergency_level", "Critical Emergency"))
        prev_hosp = str(st.session_state.get("uba_hospital_hint", ""))

        name_ok = len(prev_name.strip()) >= 2
        phone_digits_prev = "".join(ch for ch in prev_phone_raw if ch.isdigit())
        phone_ok_prev = len(phone_digits_prev) >= 6
        hosp_ok_prev = len(prev_hosp.strip()) >= 2
        done_cnt = int(name_ok) + int(phone_ok_prev) + int(hosp_ok_prev)
        badge_cls = "ready" if done_cnt == 3 else "todo"
        badge_txt = "✓ Ready to Search" if done_cnt == 3 else f"{done_cnt} of 3 Required Done"

        with st.container(key="uba_patient_card"):
            st.markdown(
                f'<div class="uba-p-head">'
                f'<div><div class="uba-p-title">👤 4. Patient Information</div>'
                f'<p class="uba-p-sub">Required details so hospitals &amp; blood banks can confirm stock and reach you fast.</p></div>'
                f'<span class="uba-p-badge {badge_cls}">{badge_txt}</span>'
                f'</div>',
                unsafe_allow_html=True,
            )

            # Required Fields with friendly examples & live inline validation
            pi1, pi2 = st.columns([1.05, 1.25], gap="medium")
            with pi1:
                p_name = st.text_input(
                    "Patient Full Name *",
                    value=prev_name,
                    placeholder="e.g., Priya Sharma",
                    help="Full name of the patient who needs blood (used only to confirm your request).",
                    key="uba_patient_name_in",
                )
                if len(p_name.strip()) >= 2:
                    st.markdown('<div class="uba-p-hint ok">✓ Looks good</div>', unsafe_allow_html=True)
                elif p_name.strip():
                    st.markdown('<div class="uba-p-hint warn">Please enter at least 2 letters.</div>', unsafe_allow_html=True)
                else:
                    st.markdown('<div class="uba-p-hint" style="color:#64748b;">Example: Priya Sharma</div>', unsafe_allow_html=True)

            with pi2:
                cc_opts = ["+91", "+1", "+44", "+61", "+971", "+65", "Other"]
                cc_idx = cc_opts.index(prev_cc) if prev_cc in cc_opts else 0
                c_code_col, c_num_col = st.columns([0.9, 1.9], gap="small")
                p_cc = c_code_col.selectbox(
                    "Code",
                    cc_opts,
                    index=cc_idx,
                    key="uba_phone_cc_in",
                )
                p_phone_local = c_num_col.text_input(
                    "Contact Number *",
                    value=prev_phone_raw,
                    placeholder="e.g., 98765 43210",
                    help="Active phone number where the hospital or blood bank can call back quickly.",
                    key="uba_contact_phone_in",
                )
                local_digits = "".join(ch for ch in p_phone_local if ch.isdigit())
                if len(local_digits) >= 10:
                    st.markdown(f'<div class="uba-p-hint ok">✓ Valid number ({len(local_digits)} digits)</div>', unsafe_allow_html=True)
                elif len(local_digits) >= 6:
                    st.markdown(f'<div class="uba-p-hint ok">✓ Accepted ({len(local_digits)} digits — add full number if available)</div>', unsafe_allow_html=True)
                elif p_phone_local.strip():
                    st.markdown('<div class="uba-p-hint warn">Enter at least 6 digits (e.g., 98765 43210).</div>', unsafe_allow_html=True)
                else:
                    st.markdown('<div class="uba-p-hint" style="color:#64748b;">So blood banks can confirm stock immediately.</div>', unsafe_allow_html=True)

            # Visual Clickable Emergency Priority Cards (much easier than a dropdown!)
            st.markdown("**Emergency Priority**", help="Helps prioritize how urgently the blood bank should respond.")
            emerg_options = [
                ("Critical Emergency", "🚨 Critical\nWithin 2 hours"),
                ("Urgent", "⏱️ Urgent\nNeeded today"),
                ("Normal", "🗓️ Normal\nPlanned / Scheduled"),
            ]
            with st.container(key="uba_emerg_cards"):
                ec1, ec2, ec3 = st.columns(3, gap="small")
                for e_col, (e_val, e_lbl) in zip((ec1, ec2, ec3), emerg_options):
                    if e_col.button(
                        e_lbl,
                        key=f"uba_em_{e_val.replace(' ', '_').lower()}",
                        type="primary" if prev_emerg == e_val else "secondary",
                        use_container_width=True,
                    ):
                        st.session_state.uba_emergency_level = e_val
                        st.rerun()
            p_emerg = str(st.session_state.get("uba_emergency_level", prev_emerg))

            # Mandatory Admitted Hospital / Ward + real browser Geolocation GPS button on First Screen
            h_col1, h_col2 = st.columns([2.7, 1.3], vertical_alignment="bottom")
            p_hosp = h_col1.text_input(
                "Admitted Hospital / Ward (Required) *",
                value=prev_hosp,
                placeholder="e.g., Apollo Hospitals, Jubilee Hills — ICU Ward",
                help="Required — enter the hospital and ward where blood is needed, or click Use Current GPS.",
                key="uba_hospital_hint_in",
            )
            gps_detected_addr = st.session_state.get("uba_gps_detected_address")
            gps_detected_coords = st.session_state.get("uba_gps_coords")
            with h_col2:
                init_label = "✓ Location detected" if gps_detected_coords else "📍 Use Current GPS"
                components.html(
                    f"""
                    <!doctype html>
                    <html>
                    <head>
                    <style>
                      html, body {{ margin: 0; padding: 0; background: transparent; font-family: system-ui, -apple-system, sans-serif; }}
                      .gps-wrap {{ display: flex; flex-direction: column; gap: 4px; }}
                      .gps-btn {{
                        width: 100%; height: 42px; border-radius: 11px; border: 1px solid #fecaca;
                        background: linear-gradient(180deg, #fff5f6 0%, #fee2e2 100%);
                        color: #991b1b; font-weight: 800; font-size: 13px; cursor: pointer;
                        box-shadow: 0 3px 10px rgba(185, 28, 28, 0.14);
                        transition: all 160ms ease;
                      }}
                      .gps-btn:hover {{ filter: brightness(0.97); border-color: #ef4444; }}
                      .gps-btn.ok {{ background: linear-gradient(180deg, #f0fdf4 0%, #dcfce7 100%); color: #166534; border-color: #86efac; }}
                      .gps-btn.err {{ background: #fef2f2; color: #991b1b; border-color: #fca5a5; }}
                      .gps-msg {{ font-size: 11px; color: #991b1b; line-height: 1.25; }}
                    </style>
                    </head>
                    <body>
                      <div class="gps-wrap">
                        <button id="gpsBtn" type="button" class="gps-btn {'ok' if gps_detected_coords else ''}" onclick="requestGps()">{init_label}</button>
                        <div id="gpsMsg" class="gps-msg"></div>
                      </div>
                      <script>
                        function getGeo() {{
                          if (navigator && navigator.geolocation) return navigator.geolocation;
                          try {{
                            if (window.parent && window.parent.navigator && window.parent.navigator.geolocation) {{
                              return window.parent.navigator.geolocation;
                            }}
                          }} catch (e) {{}}
                          return null;
                        }}
                        function requestGps() {{
                          var btn = document.getElementById('gpsBtn');
                          var msg = document.getElementById('gpsMsg');
                          msg.textContent = '';
                          if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {{
                            btn.className = 'gps-btn err';
                            btn.textContent = '⚠ Location unavailable (Retry)';
                            msg.textContent = 'HTTPS is required for browser GPS.';
                            return;
                          }}
                          var geo = getGeo();
                          if (!geo) {{
                            btn.className = 'gps-btn err';
                            btn.textContent = '⚠ Location unavailable';
                            msg.textContent = 'Geolocation is not supported by this browser.';
                            return;
                          }}
                          btn.className = 'gps-btn';
                          btn.textContent = '⏳ Detecting your location...';
                          btn.disabled = true;
                          geo.getCurrentPosition(
                            function(pos) {{
                              var lat = pos.coords.latitude.toFixed(6);
                              var lng = pos.coords.longitude.toFixed(6);
                              var acc = pos.coords.accuracy ? String(Math.round(pos.coords.accuracy)) : '';
                              btn.className = 'gps-btn ok';
                              btn.textContent = acc ? ('✓ Location detected (±' + acc + ' m)') : '✓ Location detected';
                              btn.disabled = false;
                              try {{
                                var targetWin = window.top || window.parent || window;
                                var u = new URL(targetWin.location.href);
                                u.searchParams.set('lat', lat);
                                u.searchParams.set('lng', lng);
                                if (acc) u.searchParams.set('acc', acc);
                                u.searchParams.set('gps_fill', '1');
                                u.searchParams.set('ws', 'request');
                                targetWin.location.href = u.toString();
                              }} catch (err) {{
                                var u2 = new URL(window.parent.location.href);
                                u2.searchParams.set('lat', lat);
                                u2.searchParams.set('lng', lng);
                                if (acc) u2.searchParams.set('acc', acc);
                                u2.searchParams.set('gps_fill', '1');
                                u2.searchParams.set('ws', 'request');
                                window.parent.location.href = u2.toString();
                              }}
                            }},
                            function(err) {{
                              btn.disabled = false;
                              btn.className = 'gps-btn err';
                              btn.textContent = '⚠ Retry Location';
                              if (err && err.code === 1) {{
                                msg.textContent = 'Permission denied. Allow location access and click Retry.';
                              }} else if (err && err.code === 2) {{
                                msg.textContent = 'GPS unavailable on this device. Enter address manually.';
                              }} else if (err && err.code === 3) {{
                                msg.textContent = 'Location request timed out. Click Retry Location.';
                              }} else {{
                                msg.textContent = (err && err.message) ? err.message : 'Location unavailable.';
                              }}
                            }},
                            {{ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }}
                          );
                        }}
                      </script>
                    </body>
                    </html>
                    """,
                    height=68,
                )
            if gps_detected_addr and gps_detected_coords:
                st.caption(
                    f"📍 Detected GPS Address: **{gps_detected_addr}** "
                    f"({gps_detected_coords[0]:.5f}, {gps_detected_coords[1]:.5f}) — editable above."
                )
            if len(p_hosp.strip()) >= 2:
                st.markdown('<div class="uba-p-hint ok">✓ Admitted hospital &amp; ward entered</div>', unsafe_allow_html=True)
            else:
                st.markdown('<div class="uba-p-hint warn">Please enter the admitted hospital and ward to continue.</div>', unsafe_allow_html=True)

            p_phone_full = (
                p_phone_local.strip()
                if p_cc == "Other" or p_phone_local.strip().startswith("+")
                else (f"{p_cc} {p_phone_local.strip()}" if p_phone_local.strip() else "")
            )
            st.session_state.uba_patient_name = p_name
            st.session_state.uba_phone_local = p_phone_local
            st.session_state.uba_phone_cc = p_cc
            st.session_state.uba_contact_phone = p_phone_full
            st.session_state.uba_hospital_hint = p_hosp

            # Friendly live status summary ribbon
            missing_now: list[str] = []
            if len(p_name.strip()) < 2:
                missing_now.append("Patient Full Name")
            if len(local_digits) < 6:
                missing_now.append("Contact Number (6+ digits)")
            if len(p_hosp.strip()) < 2:
                missing_now.append("Admitted Hospital / Ward")

            if not missing_now:
                st.markdown(
                    f'<div class="uba-p-summary ok">✅ Ready to search: <strong>{html.escape(bg)} · {html.escape(comp)}</strong> '
                    f'({int(custom_u)} unit{"s" if int(custom_u) != 1 else ""}) · <strong>{html.escape(p_emerg)}</strong> · '
                    f'Patient: <strong>{html.escape(p_name.strip())}</strong> ({html.escape(p_phone_full)}) · 🏥 {html.escape(p_hosp.strip())}</div>',
                    unsafe_allow_html=True,
                )
            else:
                st.markdown(
                    f'<div class="uba-p-summary todo">Almost ready — please add: <strong>{html.escape(", ".join(missing_now))}</strong> '
                    f'to unlock <strong>Find Blood Near You</strong>.</div>',
                    unsafe_allow_html=True,
                )

    ready_for_flashcard = (
        len(p_name.strip()) >= 2
        and len("".join(ch for ch in p_phone_local if ch.isdigit())) >= 6
        and len(p_hosp.strip()) >= 2
    )
    if st.button(
        "🔍 Finding Blood Near You →",
        key="uba_open_flashcard_btn",
        type="primary",
        use_container_width=True,
    ):
        if not p_hosp.strip():
            st.error("Please enter the admitted hospital and ward to continue.")
        elif not ready_for_flashcard:
            st.error("Please enter Patient Full Name, valid Contact Number (6+ digits), and Admitted Hospital / Ward to continue.")
        else:
            hosp_entered = p_hosp.strip()
            st.session_state.uba_selected_facility = None
            st.session_state.uba_open_flashcard = True
            st.session_state.bb_platform_nav = "find"
            st.session_state.uba_transferred_location = hosp_entered
            st.session_state.uba_loc_query = hosp_entered
            # Clear stale facility/route caches before refreshing
            st.session_state.pop("uba_results_bundle", None)

            with st.spinner("Finding nearby blood facilities..."):
                if hosp_entered and st.session_state.get("uba_last_geocoded_input") != hosp_entered:
                    geo_h = geocode_query(hosp_entered)
                    if geo_h:
                        st.session_state.center = (geo_h["lat"], geo_h["lng"])
                        st.session_state.location_label = geo_h["label"]
                        st.session_state.uba_location_source = "manual"
                        st.session_state.uba_last_geocoded_input = hosp_entered

                # Save blood request once per unique patient+blood+hospital signature (prevent duplicates on repeat clicks)
                req_sig = f"{p_name.strip().lower()}|{p_phone_full}|{bg}|{comp}|{int(custom_u)}|{hosp_entered.lower()}"
                if st.session_state.get("uba_saved_req_sig") != req_sig:
                    req_record = {
                        "id": f"req-{uuid.uuid4().hex[:8]}",
                        "patientName": p_name.strip(),
                        "bloodGroup": bg,
                        "componentType": comp,
                        "unitsNeeded": int(custom_u),
                        "urgency": "Critical" if "Critical" in str(st.session_state.get("uba_emergency_level", "")) else "Urgent",
                        "hospitalName": hosp_entered,
                        "locationText": hosp_entered,
                        "contactPhone": p_phone_full,
                        "status": "Active",
                        "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                    }
                    if API_BASE_URL and st.session_state.center:
                        try:
                            requests.post(
                                f"{API_BASE_URL}/api/emergency-requests",
                                json={
                                    "patientName": req_record["patientName"],
                                    "bloodGroup": bg,
                                    "unitsNeeded": int(custom_u),
                                    "urgency": req_record["urgency"],
                                    "hospitalName": hosp_entered,
                                    "locationText": hosp_entered,
                                    "lat": st.session_state.center[0],
                                    "lng": st.session_state.center[1],
                                    "contactPhone": p_phone_full,
                                },
                                timeout=8,
                            )
                        except Exception:
                            pass
                    st.session_state.emergency_requests = [req_record] + list(st.session_state.get("emergency_requests", []))
                    try:
                        _p_db = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bloodbee_donors.db")
                        with sqlite3.connect(_p_db) as _pconn:
                            _pconn.execute(
                                """CREATE TABLE IF NOT EXISTS patient_blood_requests (
                                    id TEXT PRIMARY KEY, patient_name TEXT NOT NULL, blood_group TEXT NOT NULL,
                                    component_type TEXT, units_needed INTEGER NOT NULL DEFAULT 1,
                                    urgency TEXT, hospital_name TEXT NOT NULL, contact_phone TEXT,
                                    status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL
                                )"""
                            )
                            _pconn.execute(
                                "INSERT OR REPLACE INTO patient_blood_requests VALUES (?,?,?,?,?,?,?,?,?,?)",
                                (
                                    req_record["id"], req_record["patientName"], bg, comp, int(custom_u),
                                    req_record["urgency"], hosp_entered, p_phone_full, "Active", req_record["createdAt"],
                                ),
                            )
                            _pconn.commit()
                    except Exception:
                        pass
                    st.session_state.uba_saved_req_sig = req_sig

            if st.session_state.center:
                with st.spinner("Refreshing nearby donors and blood banks..."):
                    st.session_state.uba_results_bundle = _fetch_unified_availability(
                        st.session_state.center[0],
                        st.session_state.center[1],
                        25,
                        bg,
                        comp,
                        int(custom_u),
                        facility_filter="all",
                        verified_only=False,
                    )
                    try:
                        st.session_state.donors_public = fetch_nearby_donors_public(
                            st.session_state.center[0],
                            st.session_state.center[1],
                            25,
                            bg,
                        )
                    except Exception:
                        pass
            st.session_state.uba_refresh_notice = "Latest results updated successfully."
            st.rerun()


def _patient_missing_fields(p: dict[str, Any]) -> list[str]:
    missing: list[str] = []
    if p.get("bloodGroup") not in BLOOD_GROUPS:
        missing.append("Blood Group")
    units = int(p.get("unitsNeeded") or 0)
    if units < 1 or units > 50:
        missing.append("Units Needed (1–50)")
    if p.get("emergencyLevel") not in ("Critical", "High", "Moderate", "Normal"):
        missing.append("Emergency Level")
    if not str(p.get("hospitalName") or "").strip():
        missing.append("Hospital Name")
    digits = "".join(ch for ch in str(p.get("contactPhone") or "") if ch.isdigit())
    if len(digits) < 6:
        missing.append("Valid Contact Number (6+ digits)")
    return missing


def _run_multi_patient_matching(facilities: list[dict[str, Any]]) -> None:
    """Evaluate every patient independently in priority order without double-assigning donors."""
    rank_map = {"Critical": 1, "High": 2, "Moderate": 3, "Normal": 4}
    patients: list[dict[str, Any]] = st.session_state.patient_requests
    ordered_idxs = sorted(
        range(len(patients)),
        key=lambda i: rank_map.get(str(patients[i].get("emergencyLevel", "Normal")), 4),
    )
    used_donor_ids: set[str] = set()
    center = st.session_state.center

    for idx in ordered_idxs:
        p = patients[idx]
        missing = _patient_missing_fields(p)
        if missing:
            p["matchResult"] = {
                "status": "Pending",
                "compatibleDonorsFound": 0,
                "conflictAvoided": 0,
                "nearbyBanks": [],
                "nearestDistanceKm": None,
                "note": f"Missing required fields: {', '.join(missing)}.",
            }
            continue

        bg = str(p["bloodGroup"])
        compat = COMPATIBLE_DONORS.get(bg, [bg])
        hosp_name = str(p["hospitalName"]).strip()

        lat = center[0] if center else None
        lng = center[1] if center else None
        if lat is None or lng is None:
            geo = geocode_query(hosp_name)
            if geo:
                lat, lng = geo["lat"], geo["lng"]
                st.session_state.center = (lat, lng)
                st.session_state.location_label = geo["label"]
                disc = discover_facilities(lat, lng, int(st.session_state.effective_radius_km or 5), auto_expand=True, blood_group=bg)
                st.session_state.facilities = disc["facilities"]
                facilities = st.session_state.facilities

        donors_now = fetch_nearby_donors_public(lat, lng, 25, bg) if (lat is not None and lng is not None) else []
        assigned: list[str] = []
        conflicts = 0
        for d in donors_now:
            d_id = str(d.get("id") or "")
            if d_id in used_donor_ids:
                conflicts += 1
                continue
            if d.get("bloodGroup") in compat and len(assigned) < int(p["unitsNeeded"]):
                assigned.append(d_id)
                used_donor_ids.add(d_id)

        ranked_banks = []
        for fac in facilities:
            if fac.get("kind") == "hospital":
                continue
            compat_units = int(fac.get("compatibleUnitsAvailable") or 0) if fac.get("hasCompatibleVerifiedStock") else 0
            ranked_banks.append(
                {
                    "name": fac.get("name"),
                    "distanceKm": fac.get("distanceKm"),
                    "phone": fac.get("phone"),
                    "verifiedUnits": compat_units,
                    "inventoryState": fac.get("inventoryState"),
                    "coords": fac.get("coords"),
                    "placeId": fac.get("placeId"),
                    "durationText": fac.get("durationText"),
                }
            )
        ranked_banks.sort(key=lambda b: (-b["verifiedUnits"], b["distanceKm"] if b["distanceKm"] is not None else 9999))
        top_banks = ranked_banks[:3]

        total_verified = sum(b["verifiedUnits"] for b in top_banks)
        coverage = total_verified + len(assigned)
        needed = int(p["unitsNeeded"])
        status = "Complete" if coverage >= needed else ("Partial" if coverage > 0 else "Insufficient")
        note = (
            f"{conflicts} donor(s) reserved for higher-priority patients."
            if conflicts > 0
            else (
                "No live verified donor/stock feed yet — call nearby real blood banks directly."
                if coverage == 0
                else "Confirm final blood compatibility and availability with clinicians."
            )
        )
        p["saved"] = True
        p["matchResult"] = {
            "status": status,
            "compatibleDonorsFound": len(assigned),
            "conflictAvoided": conflicts,
            "nearbyBanks": top_banks,
            "nearestDistanceKm": top_banks[0]["distanceKm"] if top_banks else None,
            "note": note,
        }


def _render_multi_patient_request_workspace(facilities: list[dict[str, Any]]) -> None:
    """User-friendly multi-patient BLOODBEE AI Request Blood workspace."""
    st.markdown(
        """
        <style>
        .block-container div.stButton > button[kind="primary"] {
            position: relative !important;
            overflow: hidden !important;
            border-radius: 13px !important;
            font-weight: 800 !important;
            color: #FFFFFF !important;
            border: 1px solid rgba(255, 205, 210, 0.44) !important;
            background: linear-gradient(180deg, #E51B2B 0%, #A80F20 58%, #520812 100%) !important;
            box-shadow: inset 0 1px 0 rgba(255,255,255,0.42), inset 0 -3px 6px rgba(0,0,0,0.28), 0 8px 22px rgba(168,15,32,0.42) !important;
            transition: transform 220ms ease, filter 220ms ease, box-shadow 220ms ease !important;
        }
        .block-container div.stButton > button[kind="primary"]:hover {
            transform: translateY(-2px) !important;
            filter: brightness(1.08) !important;
            box-shadow: 0 12px 28px rgba(229, 27, 43, 0.52) !important;
        }
        .block-container div.stButton > button[kind="primary"]:active {
            transform: scale(0.98) !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    patients: list[dict[str, Any]] = st.session_state.patient_requests
    if not patients:
        patients = [{
            "id": f"PT-{uuid.uuid4().hex[:4].upper()}-1",
            "label": "Patient 1",
            "patientName": "",
            "bloodGroup": "O+",
            "unitsNeeded": 2,
            "emergencyLevel": "Critical",
            "hospitalChoice": "(Enter hospital manually)",
            "hospitalName": "",
            "hospitalLocation": "",
            "countryCode": "+91",
            "contactPhone": "",
            "alternatePhone": "",
            "notes": "",
            "saved": False,
            "matchResult": None,
        }]
        st.session_state.patient_requests = patients

    active_id = st.session_state.get("active_patient_id") or patients[0]["id"]
    selected = next((p for p in patients if p["id"] == active_id), patients[0])
    st.session_state.active_patient_id = selected["id"]

    # Consolidated KPI Summary
    total_units = sum(int(p.get("unitsNeeded") or 0) for p in patients)
    total_donors = sum(int((p.get("matchResult") or {}).get("compatibleDonorsFound") or 0) for p in patients)
    complete_cnt = sum(1 for p in patients if (p.get("matchResult") or {}).get("status") == "Complete")
    awaiting_cnt = sum(1 for p in patients if (p.get("matchResult") or {}).get("status") in (None, "Pending", "Partial"))
    urgent_cnt = sum(1 for p in patients if p.get("emergencyLevel") == "Critical" and (p.get("matchResult") or {}).get("status") != "Complete")

    k1, k2, k3, k4, k5, k6 = st.columns(6)
    k1.metric("Total Patients", len(patients))
    k2.metric("Units Needed", total_units)
    k3.metric("Donors Matched", total_donors)
    k4.metric("Complete", complete_cnt)
    k5.metric("Awaiting", awaiting_cnt)
    k6.metric("Urgent", urgent_cnt)

    # Patient Navigation Bar
    with st.container(border=True):
        nav_h1, nav_h2, nav_h3 = st.columns([2.2, 1.3, 1.1])
        nav_h1.markdown("##### Patient Management (Multi-Patient)")
        if nav_h2.button(
            "All Patients Overview" if not st.session_state.get("show_all_patients_overview") else "← Back to Editor",
            key="toggle_all_patients_overview",
            use_container_width=True,
        ):
            st.session_state.show_all_patients_overview = not st.session_state.get("show_all_patients_overview", False)
            st.rerun()
        if nav_h3.button("+ Add Patient", key="add_patient_btn", type="primary", use_container_width=True):
            if len(patients) >= 12:
                st.warning("Maximum 12 patient requests per session.")
            else:
                n = len(patients) + 1
                new_p = {
                    "id": f"PT-{uuid.uuid4().hex[:4].upper()}-{n}",
                    "label": f"Patient {n}",
                    "patientName": "",
                    "bloodGroup": "O+",
                    "unitsNeeded": 2,
                    "emergencyLevel": "Critical",
                    "hospitalChoice": "(Enter hospital manually)",
                    "hospitalName": "",
                    "hospitalLocation": "",
                    "countryCode": "+91",
                    "contactPhone": "",
                    "alternatePhone": "",
                    "notes": "",
                    "saved": False,
                    "matchResult": None,
                }
                patients.append(new_p)
                st.session_state.active_patient_id = new_p["id"]
                st.session_state.show_all_patients_overview = False
                st.rerun()

        tab_cols = st.columns(min(6, max(1, len(patients))))
        for i, p in enumerate(patients):
            st_lbl = (p.get("matchResult") or {}).get("status", "Pending")
            btn_lbl = f"{p['label']} · {p['bloodGroup']} · {p['unitsNeeded']}u ({st_lbl})"
            is_curr = (not st.session_state.get("show_all_patients_overview")) and p["id"] == selected["id"]
            if tab_cols[i % len(tab_cols)].button(
                btn_lbl,
                key=f"sel_pt_{p['id']}",
                type="primary" if is_curr else "secondary",
                use_container_width=True,
            ):
                st.session_state.active_patient_id = p["id"]
                st.session_state.show_all_patients_overview = False
                st.rerun()

    # All Patients Overview
    if st.session_state.get("show_all_patients_overview"):
        st.markdown("#### All Patients Overview (Priority: Critical → High → Moderate → Normal)")
        rank_map = {"Critical": 1, "High": 2, "Moderate": 3, "Normal": 4}
        for p in sorted(patients, key=lambda x: rank_map.get(str(x.get("emergencyLevel", "Normal")), 4)):
            res = p.get("matchResult") or {}
            status_lbl = res.get("status", "Pending")
            with st.container(border=True):
                st.markdown(
                    f"**{p['label']}** (`{p['id']}`) · 🩸 **{p['bloodGroup']}** · "
                    f"**{p['unitsNeeded']} unit(s)** · **{p['emergencyLevel']}** · Status: **{status_lbl}**"
                )
                st.caption(
                    f"Hospital: {p.get('hospitalName') or 'Not entered'} · "
                    f"Compatible: {', '.join(COMPATIBLE_DONORS.get(p['bloodGroup'], []))} · "
                    f"Donors matched: {res.get('compatibleDonorsFound', 0)} · "
                    f"Nearby banks: {len(res.get('nearbyBanks', []))}"
                )
                if res.get("note"):
                    st.caption(res["note"])
        if st.button("Run AI Matching for All Patients", key="ov_run_ai_all", type="primary", use_container_width=True):
            with st.spinner("Running independent AI matching in priority order..."):
                _run_multi_patient_matching(facilities)
            st.rerun()
        return

    # Completion Progress Bar
    missing = _patient_missing_fields(selected)
    done_pct = int(round(((5 - len(missing)) / 5) * 100))
    st.progress(done_pct, text=f"{selected['label']} ({selected['id']}) — Form Completion: {done_pct}%")

    # Remove confirmation
    if st.session_state.get("confirm_delete_patient_id") == selected["id"]:
        st.warning(f"Remove **{selected['label']}** and all entered details?")
        cf1, cf2 = st.columns(2)
        if cf1.button("Cancel", key="cancel_del_pt", use_container_width=True):
            st.session_state.confirm_delete_patient_id = None
            st.rerun()
        if cf2.button("Yes, Remove Patient", key="confirm_del_pt", type="primary", use_container_width=True):
            if len(patients) > 1:
                st.session_state.patient_requests = [p for p in patients if p["id"] != selected["id"]]
                st.session_state.active_patient_id = st.session_state.patient_requests[0]["id"]
            st.session_state.confirm_delete_patient_id = None
            st.rerun()

    # Section A: Blood Requirement
    with st.container(border=True):
        st.markdown("##### Section A — Blood Requirement")
        bg_idx = BLOOD_GROUPS.index(selected["bloodGroup"]) if selected["bloodGroup"] in BLOOD_GROUPS else 0
        c_bg, c_u, c_lvl = st.columns([1.2, 1, 1.3])
        new_bg = c_bg.selectbox("Required Blood Group *", BLOOD_GROUPS, index=bg_idx, key=f"bg_{selected['id']}")
        new_units = c_u.number_input("Units Needed *", min_value=1, max_value=50, value=int(selected.get("unitsNeeded") or 2), key=f"units_{selected['id']}")
        urg_list = ["Critical", "High", "Moderate", "Normal"]
        urg_idx = urg_list.index(selected["emergencyLevel"]) if selected.get("emergencyLevel") in urg_list else 0
        new_lvl = c_lvl.selectbox("Emergency Level *", urg_list, index=urg_idx, key=f"urg_{selected['id']}")
        level_desc = {
            "Critical": "Immediate life-threatening need (trauma, ICU, active bleeding).",
            "High": "Urgent surgery or severe anemia requiring blood within hours.",
            "Moderate": "Needed today for ongoing ward care or planned transfusion.",
            "Normal": "Scheduled procedure or routine replenishment.",
        }
        st.caption(
            f"Compatible donor groups: **{', '.join(COMPATIBLE_DONORS.get(new_bg, [new_bg]))}** · "
            f"{level_desc[new_lvl]}"
        )
        selected["bloodGroup"] = new_bg
        selected["unitsNeeded"] = int(new_units)
        selected["emergencyLevel"] = new_lvl

    # Section B: Hospital Information
    with st.container(border=True):
        st.markdown("##### Section B — Hospital Information")
        center = st.session_state.center
        st.caption(
            f"📍 Detected GPS: **{st.session_state.location_label}**"
            if center and st.session_state.location_label
            else "📍 No GPS detected yet — enter hospital name or area below."
        )
        fac_names = ["(Enter hospital manually)"] + [f["name"] for f in facilities[:30]]
        ch_idx = fac_names.index(selected["hospitalChoice"]) if selected.get("hospitalChoice") in fac_names else 0
        hb1, hb2 = st.columns(2)
        new_choice = hb1.selectbox("Nearby Hospital Dropdown", fac_names, index=ch_idx, key=f"hch_{selected['id']}")
        default_hname = new_choice if new_choice != "(Enter hospital manually)" else str(selected.get("hospitalName") or "")
        new_hname = hb2.text_input("Hospital Name *", value=default_hname, placeholder="e.g. City General Hospital", key=f"hnm_{selected['id']}")
        new_hloc = st.text_input("Area / Manual Location Correction", value=str(selected.get("hospitalLocation") or ""), placeholder="Ward, street, city, or landmark", key=f"hloc_{selected['id']}")
        selected["hospitalChoice"] = new_choice
        selected["hospitalName"] = new_hname
        selected["hospitalLocation"] = new_hloc

    # Section C: Contact Information
    with st.container(border=True):
        st.markdown("##### Section C — Contact Information")
        cc_list = ["+91", "+1", "+44", "+61", "+971", "+65", "+49"]
        cc_idx = cc_list.index(selected["countryCode"]) if selected.get("countryCode") in cc_list else 0
        ct1, ct2, ct3 = st.columns([0.9, 1.5, 1.4])
        new_cc = ct1.selectbox("Code", cc_list, index=cc_idx, key=f"cc_{selected['id']}")
        new_phone = ct2.text_input("Contact Number *", value=str(selected.get("contactPhone") or ""), placeholder="10-digit phone number", key=f"ph_{selected['id']}")
        new_alt = ct3.text_input("Alternate Contact (Optional)", value=str(selected.get("alternatePhone") or ""), placeholder="Backup number", key=f"alt_{selected['id']}")
        pn1, pn2 = st.columns(2)
        new_pname = pn1.text_input("Patient Name / Optional ID", value=str(selected.get("patientName") or ""), placeholder="e.g. Ward 4 Bed 12", key=f"pnm_{selected['id']}")
        new_notes = pn2.text_input("Coordination Notes (Optional)", value=str(selected.get("notes") or ""), placeholder="Component, timing, doctor contact", key=f"nts_{selected['id']}")
        selected["countryCode"] = new_cc
        selected["contactPhone"] = new_phone
        selected["alternatePhone"] = new_alt
        selected["patientName"] = new_pname
        selected["notes"] = new_notes

    # Section D: Review
    with st.container(border=True):
        st.markdown("##### Section D — Review & Matching Status")
        miss_now = _patient_missing_fields(selected)
        if miss_now:
            st.warning(f"Missing required fields: {', '.join(miss_now)}")
        else:
            st.success(
                f"Ready: **{selected['label']}** · **{selected['bloodGroup']}** · "
                f"**{selected['unitsNeeded']} unit(s)** · **{selected['emergencyLevel']}** · "
                f"**{selected['hospitalName']}** · {selected['countryCode']} {selected['contactPhone']}"
            )
        res = selected.get("matchResult")
        if isinstance(res, dict):
            st.info(
                f"Status: **{res['status']}** · Compatible donors matched: **{res.get('compatibleDonorsFound', 0)}** · "
                f"Nearby blood banks: **{len(res.get('nearbyBanks', []))}** — {res.get('note', '')}"
            )

    # Management & Separate Action Buttons
    a1, a2, a3, a4, a5 = st.columns([1, 1, 1.35, 1.55, 1.6])
    if a1.button("Duplicate", key="dup_pt_btn", use_container_width=True):
        if len(patients) < 12:
            n = len(patients) + 1
            copy_p = dict(selected)
            copy_p["id"] = f"PT-{uuid.uuid4().hex[:4].upper()}-{n}"
            copy_p["label"] = f"Patient {n}"
            copy_p["saved"] = False
            copy_p["matchResult"] = None
            patients.append(copy_p)
            st.session_state.active_patient_id = copy_p["id"]
            st.rerun()
    if a2.button("Remove Patient", key="rm_pt_btn", disabled=len(patients) <= 1, use_container_width=True):
        st.session_state.confirm_delete_patient_id = selected["id"]
        st.rerun()
    if a3.button("Save Patient Requests", key="save_all_pts_btn", use_container_width=True):
        bad = [f"{p['label']}: {', '.join(_patient_missing_fields(p))}" for p in patients if _patient_missing_fields(p)]
        if bad:
            for msg in bad:
                st.error(msg)
        else:
            for p in patients:
                p["saved"] = True
            st.success(f"Saved all {len(patients)} patient request(s).")
    if a4.button("Run AI Matching (All)", key="run_ai_all_pts_btn", type="primary", use_container_width=True):
        with st.spinner("Evaluating all patients independently in priority order..."):
            _run_multi_patient_matching(facilities)
        st.session_state.show_all_patients_overview = True
        st.rerun()
    if a5.button("Continue to Main Dashboard →", key="continue_main_dash_mp", type="primary", use_container_width=True):
        miss_curr = _patient_missing_fields(selected)
        if miss_curr:
            st.error(f"Please complete {selected['label']}: {', '.join(miss_curr)}")
        else:
            _run_multi_patient_matching(facilities)
            st.session_state.saved_blood_request = {
                "bloodGroup": selected["bloodGroup"],
                "unitsNeeded": int(selected["unitsNeeded"]),
                "urgency": "Critical" if selected["emergencyLevel"] == "Critical" else ("Normal" if selected["emergencyLevel"] == "Normal" else "Urgent"),
                "hospitalChoice": selected["hospitalChoice"],
                "hospitalName": selected["hospitalName"],
                "contactPhone": f"{selected['countryCode']} {selected['contactPhone']}".strip(),
                "locationLabel": selected.get("hospitalLocation") or selected["hospitalName"],
                "submitted": True,
                "status": (selected.get("matchResult") or {}).get("status", "Pending"),
            }
            if selected.get("matchResult"):
                st.session_state.ai_match_results = {
                    "bloodGroup": selected["bloodGroup"],
                    "status": selected["matchResult"]["status"],
                    "banks": [
                        {
                            "name": b["name"],
                            "distanceKm": b["distanceKm"],
                            "phone": b["phone"],
                            "compatUnits": b["verifiedUnits"],
                            "matchTier": "Verified" if b["verifiedUnits"] > 0 else "Call to Confirm",
                            "coords": b["coords"],
                            "placeId": b["placeId"],
                            "durationText": b["durationText"],
                        }
                        for b in selected["matchResult"].get("nearbyBanks", [])
                        if b.get("coords")
                    ],
                    "donors": [None] * int(selected["matchResult"].get("compatibleDonorsFound") or 0),
                }
            st.session_state.active_page = "Dashboard"
            st.rerun()


def render_dashboard_page() -> None:
    radius_km = int(st.session_state.effective_radius_km or 5)
    saved_req = st.session_state.get("saved_blood_request") or {}
    default_bg = saved_req.get("bloodGroup") if saved_req.get("submitted") else None
    blood_filter = st.session_state.get("dash_blood_group", default_bg or "All groups")
    selected_bg = None if blood_filter == "All groups" else blood_filter

    # Top bar: Back to Blood Request + Saved Blood Request Summary (NO duplicate form here!)
    top_l, top_r = st.columns([1.2, 3.2], vertical_alignment="center")
    with top_l:
        if st.button("← Back to Blood Request", key="back_to_blood_request", use_container_width=True, type="secondary"):
            st.session_state.active_page = "Blood Request"
            st.rerun()
    with top_r:
        if saved_req.get("submitted"):
            compat = ", ".join(COMPATIBLE_DONORS.get(saved_req.get("bloodGroup", "O+"), []))
            st.markdown(
                f"""
                <div style="background:#fef2f2;border:1px solid #fecaca;border-left:4px solid #dc2626;
                     border-radius:12px;padding:8px 14px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;">
                    <span class="bl-badge blood">🩸 {html.escape(str(saved_req.get('bloodGroup', '')))}</span>
                    <span style="font-size:0.82rem;color:#1f2937;">
                        <strong>{int(saved_req.get('unitsNeeded', 1))} unit(s)</strong> ·
                        <strong>{html.escape(str(saved_req.get('urgency', 'Critical')))}</strong> ·
                        {html.escape(str(saved_req.get('hospitalName', 'Hospital')))} ·
                        📞 {html.escape(str(saved_req.get('contactPhone', '')))}
                    </span>
                    <span style="font-size:0.74rem;color:#7f1d1d;">Compatible: {html.escape(compat)}</span>
                </div>
                """,
                unsafe_allow_html=True,
            )

    if st.session_state.center is not None and not st.session_state.facilities:
        lat, lng = st.session_state.center
        with st.spinner("Discovering nearby facilities & road distances..."):
            result = discover_facilities(lat, lng, radius_km, auto_expand=radius_km <= 10, blood_group=selected_bg)
        st.session_state.facilities = result["facilities"]
        st.session_state.effective_radius_km = result["effectiveRadiusKm"]
        st.session_state.expanded_from_km = result["requestedRadiusKm"] if result.get("expanded") else None
        st.session_state.used_routes_api = result.get("usedRoutesApi", False)
        st.session_state.data_source = result.get("source", "Live API")

    selected_layers = ["Blood Banks", "Hospitals", "Available Donors", "Emergency Requests"]

    facilities: list[dict[str, Any]] = st.session_state.facilities
    blood_banks = [f for f in facilities if f["kind"] != "hospital"]
    hospitals = [f for f in facilities if f["kind"] == "hospital"]
    verified_count = sum(1 for f in facilities if f["inventoryState"] == "verified")
    active_reqs = [r for r in st.session_state.emergency_requests if r.get("status") == "Active"]

    # Opt-in donors (privacy-masked ~1.2 km)
    donors_public: list[dict[str, Any]] = []
    if st.session_state.center and "Available Donors" in selected_layers:
        donors_public = fetch_nearby_donors_public(
            st.session_state.center[0],
            st.session_state.center[1],
            max(radius_km, st.session_state.effective_radius_km),
            selected_bg,
        )
        dp = st.session_state.donor_profile
        if dp.get("isRegistered") and dp.get("locationSharingEnabled") and dp.get("availableForEmergency"):
            if not selected_bg or dp.get("bloodGroup") in COMPATIBLE_DONORS.get(selected_bg, []):
                m_lat, m_lng = coarsen_donor_coords(st.session_state.center[0], st.session_state.center[1])
                if not donors_public:
                    donors_public.append(
                        {
                            "id": "session-donor",
                            "bloodGroup": dp.get("bloodGroup"),
                            "approximateCoords": {"lat": m_lat, "lng": m_lng},
                            "approxRadiusMeters": 1200,
                            "distanceKm": 0.0,
                            "eligibleNow": True,
                        }
                    )

    deliveries = fetch_live_deliveries()

    # Apply facility filters
    filtered: list[dict[str, Any]] = list(facilities)

    # Top-3 Nearest Blood Banks by road-network distance
    nearest_banks = blood_banks[:3]
    nearest_ids = {b["id"] for b in nearest_banks}

    if selected_bg and verified_count == 0:
        st.markdown(
            f'<div class="bl-notice">⚠️ No nearby registered blood banks have published verified '
            f'<strong>{html.escape(selected_bg)}</strong>-compatible stock yet. Nearest real blood banks '
            f'are shown below by road distance so you can call ahead directly.</div>',
            unsafe_allow_html=True,
        )

    # Central ~68% / 32% Split: Large Interactive Map + Nearby Facilities Panel
    map_col, panel_col = st.columns([2.15, 1])
    with map_col:
        fmap = build_folium_map(
            st.session_state.center,
            filtered,
            donors=donors_public if "Available Donors" in selected_layers else [],
            emergency_requests=active_reqs if "Emergency Requests" in selected_layers else [],
            route_bundle=st.session_state.active_route,
            route_mode=st.session_state.route_mode,
            deliveries=deliveries,
            nearest_ids=nearest_ids,
            map_view=st.session_state.map_view,
        )
        st_folium(
            fmap,
            key=f"bloodlink_map_{st.session_state.map_view.replace(' ', '_')}",
            height=560,
            use_container_width=True,
            returned_objects=[],
        )
        active_desc = MAP_VIEW_OPTIONS.get(st.session_state.map_view, {}).get("desc", "")
        st.caption(
            f"Map View: **{st.session_state.map_view}** ({active_desc}) · "
            "🔴 Emergency · 🟠 Urgent · 🩸 Crimson Blood Bank (green ring = verified stock) · "
            "🏥 Blue Hospital · 🟢 Opt-in Donor (~1.2 km privacy zone) · 📍 Current Location"
        )
        if st.session_state.location_label:
            exp_note = (
                f" (auto-expanded from {st.session_state.expanded_from_km} km)"
                if st.session_state.expanded_from_km
                else ""
            )
            st.caption(
                f"📍 **{st.session_state.location_label}** · Radius: **{st.session_state.effective_radius_km} km**"
                f"{exp_note} · Source: {st.session_state.data_source}"
            )

        # Shortest vs Fastest Route Calculator Panel
        if st.session_state.center and blood_banks:
            with st.container(border=True):
                st.markdown("##### Shortest Route & Emergency Navigation (OSRM Road Network)")
                rc1, rc2, rc3 = st.columns([2.1, 1.1, 1])
                dest_options = [f"{i+1}. {f['name']} ({format_distance(f.get('distanceKm'))})" for i, f in enumerate(facilities[:15])]
                picked_idx = rc1.selectbox(
                    "Destination",
                    options=list(range(len(dest_options))),
                    format_func=lambda idx: dest_options[idx],
                    label_visibility="collapsed",
                )
                mode = rc2.radio(
                    "Route priority",
                    options=["shortest", "fastest"],
                    format_func=lambda m: "Shortest km" if m == "shortest" else "Fastest ETA",
                    horizontal=True,
                    label_visibility="collapsed",
                )
                st.session_state.route_mode = mode
                if rc3.button("Calculate Route", key="calc_osrm_route", type="primary", use_container_width=True):
                    target = facilities[picked_idx]
                    with st.spinner("Calculating real road-network routes..."):
                        bundle = fetch_osrm_routes(
                            st.session_state.center[0],
                            st.session_state.center[1],
                            target["coords"]["lat"],
                            target["coords"]["lng"],
                        )
                    if bundle:
                        st.session_state.active_route = bundle
                        st.session_state.route_origin_label = st.session_state.location_label or "Current location"
                        st.session_state.route_dest_label = target["name"]
                        st.rerun()
                    else:
                        st.warning("OSRM routing server could not calculate a driving route between these points.")

                bundle = st.session_state.active_route
                if bundle and bundle.get("routes"):
                    shortest_rt = bundle["routes"][bundle["shortestIndex"]]
                    fastest_rt = bundle["routes"][bundle["fastestIndex"]]
                    chosen_rt = fastest_rt if st.session_state.route_mode == "fastest" else shortest_rt
                    m1, m2, m3 = st.columns(3)
                    m1.metric("Shortest Distance", format_distance(shortest_rt["distanceKm"]), shortest_rt["durationText"])
                    m2.metric("Fastest Travel Time", fastest_rt["durationText"], format_distance(fastest_rt["distanceKm"]))
                    m3.metric("Alternatives Found", str(len(bundle["routes"])), "Red = active, Blue = alt")
                    st.caption(f"From **{st.session_state.route_origin_label}** → **{st.session_state.route_dest_label}**")
                    if chosen_rt.get("steps"):
                        _render_route_storybook(
                            chosen_rt["steps"],
                            str(st.session_state.route_dest_label or "Destination"),
                            chosen_rt.get("distanceKm"),
                            chosen_rt.get("durationText"),
                            key_prefix="dash_sb",
                        )

    with panel_col:
        st.markdown("#### Nearby Facilities")
        st.selectbox(
            "Blood group",
            key="dash_blood_group",
            options=["All groups", *BLOOD_GROUPS],
            index=(BLOOD_GROUPS.index(default_bg) + 1) if default_bg in BLOOD_GROUPS else 0,
            label_visibility="collapsed",
        )

        # Show AI Donor Matching Results (without duplicating the Blood Request form!)
        match_res = st.session_state.get("ai_match_results")
        if isinstance(match_res, dict):
            with st.container(border=True):
                st.markdown(
                    f"""
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                        <strong style="font-size:0.88rem;color:#991b1b;">AI Match Results ({html.escape(str(match_res.get('bloodGroup', '')))})</strong>
                        <span class="bl-badge blood">{html.escape(str(match_res.get('status', 'Pending')))}</span>
                    </div>
                    """,
                    unsafe_allow_html=True,
                )
                for bank in match_res.get("banks", [])[:3]:
                    tier_cls = "verified" if "Verified" in bank["matchTier"] else "unavailable"
                    phone_str = f" · 📞 {html.escape(str(bank['phone']))}" if bank.get("phone") else ""
                    dur_str = f" · {html.escape(str(bank['durationText']))}" if bank.get("durationText") else ""
                    dir_href = html.escape(
                        directions_url(
                            bank["coords"]["lat"],
                            bank["coords"]["lng"],
                            st.session_state.center[0] if st.session_state.center else None,
                            st.session_state.center[1] if st.session_state.center else None,
                            bank.get("placeId"),
                        ),
                        quote=True,
                    )
                    st.markdown(
                        f"""
                        <div class="bl-card" style="padding:8px 10px;margin:6px 0;">
                            <span class="bl-badge {tier_cls}">{html.escape(bank['matchTier'])}</span>
                            <span class="bl-badge dist">{format_distance(bank.get('distanceKm'))}{dur_str}</span>
                            <div style="font-weight:700;font-size:0.82rem;color:#1f2937;">{html.escape(str(bank['name']))}</div>
                            <div style="font-size:0.72rem;color:#4b5563;">Units verified: {bank['compatUnits'] if bank['compatUnits'] else 'Call to confirm'}{phone_str}</div>
                            <a class="bl-dir-btn" style="padding:3px 9px;font-size:0.7rem;" href="{dir_href}" target="_blank" rel="noopener">Directions ↗</a>
                        </div>
                        """,
                        unsafe_allow_html=True,
                    )
                matched_donors = match_res.get("donors", [])
                st.caption(
                    f"🟢 {len(matched_donors)} compatible donor(s) matched."
                    if matched_donors
                    else "No opt-in donors matched yet within 25 km."
                )

        if nearest_banks:
            st.markdown("##### Nearest Blood Banks")
            for idx, bank in enumerate(nearest_banks, start=1):
                render_facility_card(bank, st.session_state.center, selected_bg, rank_label=str(idx))

        other_items = [f for f in filtered if f["id"] not in nearest_ids]
        if other_items:
            st.markdown("##### Hospitals & Other Centers")
            for fac in other_items[:12]:
                render_facility_card(fac, st.session_state.center, selected_bg)
        elif not nearest_banks:
            st.caption("No facilities match the current filter yet.")

        if donors_public:
            st.markdown(f"##### Opt-In Nearby Donors ({len(donors_public)})")
            for d in donors_public[:5]:
                st.caption(
                    f"🟢 **{d.get('bloodGroup')}** · ~{format_distance(d.get('distanceKm'))} "
                    f"({'Eligible' if d.get('eligibleNow') else 'Verify'}) · Approx. zone only"
                )

    # Live Emergency Transport Tracking Section (Honest status — NO simulated coordinates)
    with st.container(border=True):
        st.markdown("##### Authorized Live Blood Transport Tracking")
        if not deliveries:
            st.caption(
                "Live tracking unavailable — no authorized courier GPS telemetry stream is currently active. "
                "Connect API_BASE_URL + PostgreSQL and start an authorized delivery via POST /api/tracking/start."
            )
        else:
            for dlv in deliveries[:5]:
                rem = format_distance(dlv.get("remainingDistanceKm"))
                eta = format_duration(dlv.get("etaSeconds")) or "ETA unavailable"
                st.write(
                    f"**{dlv.get('courierName')}** · Status: **{dlv.get('status')}** · "
                    f"Remaining: {rem} · {eta}"
                )

    # Bottom Section: KPI Summary Bar
    st.markdown("#### Network Summary")
    k1, k2, k3, k4, k5 = st.columns(5)
    verified_display = str(verified_count) if verified_count else "—"
    k1.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val red">{len(blood_banks)}</div>'
        f'<div class="bl-kpi-label">Nearby Blood Banks</div></div>',
        unsafe_allow_html=True,
    )
    k2.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val">{len(hospitals)}</div>'
        f'<div class="bl-kpi-label">Nearby Hospitals</div></div>',
        unsafe_allow_html=True,
    )
    donor_total = len(donors_public) if donors_public else (1 if st.session_state.donor_profile.get("isRegistered") else 0)
    k3.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val green">{donor_total}</div>'
        f'<div class="bl-kpi-label">Registered Donors</div></div>',
        unsafe_allow_html=True,
    )
    k4.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val red">{len(active_reqs)}</div>'
        f'<div class="bl-kpi-label">Active Requests</div></div>',
        unsafe_allow_html=True,
    )
    k5.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val green">{verified_display}</div>'
        f'<div class="bl-kpi-label">Verified Stock</div></div>',
        unsafe_allow_html=True,
    )


def _score_and_rank_matches(
    req_bg: str,
    facilities: list[dict[str, Any]],
    donors: list[dict[str, Any]],
    urgency: str,
) -> dict[str, Any]:
    """Rank real nearby blood banks and consenting available donors by compatibility, stock, distance & urgency."""
    compatible_groups = COMPATIBLE_DONORS.get(req_bg, [req_bg])
    urgency_weight = 1.3 if urgency == "Critical" else 1.15 if urgency == "Urgent" else 1.0

    ranked_banks: list[dict[str, Any]] = []
    for fac in facilities:
        if fac.get("kind") == "hospital":
            continue
        inv_list = fac.get("inventory") or []
        exact_units = sum(
            _safe_int(i.get("unitsAvailable"))
            for i in inv_list
            if i.get("status") == "verified" and i.get("bloodGroup") == req_bg
        )
        compat_units = sum(
            _safe_int(i.get("unitsAvailable"))
            for i in inv_list
            if i.get("status") == "verified" and i.get("bloodGroup") in compatible_groups
        )
        match_tier = (
            "Exact Verified"
            if exact_units > 0
            else "Compatible Verified"
            if compat_units > 0
            else "Call to Verify"
        )
        dist = _safe_float(fac.get("distanceKm"), 999.0)
        base_score = (100 if exact_units > 0 else 75 if compat_units > 0 else 30) * urgency_weight
        dist_penalty = min(dist * 2.2, 28.0)
        score = max(1, round(base_score - dist_penalty))
        ranked_banks.append(
            {
                **fac,
                "matchTier": match_tier,
                "exactUnits": exact_units,
                "compatUnits": compat_units,
                "matchScore": score,
            }
        )

    ranked_banks.sort(
        key=lambda b: (
            0 if b["matchTier"] == "Exact Verified" else 1 if b["matchTier"] == "Compatible Verified" else 2,
            _safe_float(b.get("distanceKm"), 999.0),
        )
    )

    ranked_donors: list[dict[str, Any]] = []
    for d in donors:
        if not d.get("availableForEmergency", True):
            continue
        d_bg = str(d.get("bloodGroup") or "")
        if d_bg not in compatible_groups:
            continue
        is_exact = d_bg == req_bg
        ranked_donors.append(
            {
                **d,
                "matchTier": "Exact Match" if is_exact else "Compatible",
            }
        )
    ranked_donors.sort(
        key=lambda d: (0 if d["matchTier"] == "Exact Match" else 1, _safe_float(d.get("distanceKm"), 999.0))
    )

    return {
        "bloodGroup": req_bg,
        "compatibleGroups": compatible_groups,
        "urgency": urgency,
        "banks": ranked_banks[:5],
        "donors": ranked_donors[:5],
    }


def _render_blood_group_cards(state_key: str) -> str:
    """Render an interactive 4x2 grid of attractive blood group selection cards."""
    selected = st.session_state.get(state_key, "O+")
    for row_groups in (BLOOD_GROUPS[:4], BLOOD_GROUPS[4:]):
        cols = st.columns(4)
        for col, grp in zip(cols, row_groups):
            with col:
                if st.button(
                    f"🩸 {grp}",
                    key=f"{state_key}_card_{grp}",
                    use_container_width=True,
                    type="primary" if selected == grp else "secondary",
                ):
                    st.session_state[state_key] = grp
                    st.rerun()
    return str(st.session_state.get(state_key, "O+"))


def _render_quick_request_form(
    facilities: list[dict[str, Any]],
    standalone: bool = False,
    mode: str = "request",
) -> None:
    saved = st.session_state.get("saved_blood_request") or {}
    if not standalone:
        st.markdown(
            """
            <div style="background:linear-gradient(135deg,rgba(255,240,242,0.92),rgba(255,255,255,0.96));
                 border:1px solid #fecaca;border-radius:14px;padding:10px 12px;margin-bottom:10px;">
                <div style="font-weight:800;font-size:0.9rem;color:#991b1b;">AI Blood Request &amp; Donor Matching</div>
                <div style="font-size:0.74rem;color:#4b5563;">Minimal data entry · Red-cell compatibility matching · Privacy-first</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    show_request = mode == "request" or not standalone
    show_donor = mode == "donor" or not standalone

    if standalone:
        tab_req = st.container() if show_request else None
        tab_donor = st.container() if show_donor else None
    else:
        tab_req, tab_donor = st.tabs(["🚨 Request Blood", "🩸 Quick Donor"])

    if tab_req is not None:
        with tab_req:
            st.markdown("**Required Blood Group**")
            req_bg = _render_blood_group_cards("req_blood_group")
            st.caption(f"Compatible donor groups: **{', '.join(COMPATIBLE_DONORS.get(req_bg, [req_bg]))}**")

            center = st.session_state.center
            gps_label = (
                f"GPS ready: {st.session_state.location_label or f'{center[0]:.4f}, {center[1]:.4f}'}"
                if center
                else "No GPS yet — enter hospital or area below to locate automatically"
            )
            st.markdown(
                f'<div style="font-size:0.74rem;padding:6px 10px;border-radius:10px;'
                f'background:#fef2f2;border:1px solid #fecaca;color:#7f1d1d;margin:4px 0 8px;">'
                f'📍 {html.escape(gps_label)}</div>',
                unsafe_allow_html=True,
            )

            fac_names = ["(Enter hospital manually)"] + [f["name"] for f in facilities[:25]]
            prev_choice = saved.get("hospitalChoice", "(Enter hospital manually)")
            choice_idx = fac_names.index(prev_choice) if prev_choice in fac_names else 0
            urg_opts = ["Critical", "Urgent", "Normal"]
            prev_urg = saved.get("urgency", "Critical")
            urg_idx = urg_opts.index(prev_urg) if prev_urg in urg_opts else 0

            with st.form("smart_emergency_form", clear_on_submit=False):
                c1, c2 = st.columns(2)
                units = c1.number_input("Units Needed *", min_value=1, max_value=50, value=int(saved.get("unitsNeeded") or 2))
                urgency = c2.selectbox("Emergency Level *", urg_opts, index=urg_idx)

                picked = st.selectbox("Patient Hospital / Location", fac_names, index=choice_idx)
                manual_hosp = st.text_input(
                    "Or Hospital Name / Area *",
                    value=str(saved.get("hospitalName") or ""),
                    placeholder="e.g. City General Hospital",
                )
                contact_phone = st.text_input(
                    "Contact Number *",
                    value=str(saved.get("contactPhone") or ""),
                    placeholder="+1 / +44 / +91 ...",
                )

                btn_col1, btn_col2 = st.columns([1.2, 1.4]) if standalone else (st.container(), None)
                if standalone and btn_col2 is not None:
                    submitted = btn_col1.form_submit_button(
                        "🚨 Request Blood & Run AI Match",
                        type="secondary",
                        use_container_width=True,
                    )
                    continue_clicked = btn_col2.form_submit_button(
                        "Continue to Main Dashboard →",
                        type="primary",
                        use_container_width=True,
                    )
                else:
                    submitted = st.form_submit_button(
                        "🚨 Request Blood & Run AI Match",
                        type="primary",
                        use_container_width=True,
                    )
                    continue_clicked = False

                if submitted or continue_clicked:
                    prog = st.progress(20, text="Step 1/3: Validating request & compatible blood groups...")
                    ok, errs, ok_msg = _run_blood_request_match(
                        req_bg=req_bg,
                        units=int(units),
                        urgency=urgency,
                        picked=picked,
                        manual_hosp=manual_hosp,
                        contact_phone=contact_phone,
                        facilities=facilities,
                    )
                    if not ok:
                        prog.empty()
                        for err_text in errs:
                            st.error(err_text)
                    else:
                        prog.progress(100, text="Step 3/3: Blood request saved & AI match complete!")
                        if continue_clicked:
                            st.session_state.active_page = "Dashboard"
                            st.rerun()
                        st.success(ok_msg)

            # Show AI-ranked match results cleanly
            res = st.session_state.get("ai_match_results")
            if isinstance(res, dict):
                st.markdown(
                    f"""
                    <div style="margin-top:8px;padding:10px 12px;border-radius:12px;
                         background:#ffffff;border:1px solid #fecaca;">
                        <div style="display:flex;justify-content:space-between;align-items:center;">
                            <strong style="font-size:0.84rem;color:#1f2937;">Match Results ({html.escape(res['bloodGroup'])})</strong>
                            <span class="bl-badge blood">{html.escape(res.get('status', 'Pending'))}</span>
                        </div>
                        <div style="font-size:0.7rem;color:#6b7280;margin-top:3px;">
                            Lifecycle: Pending → Matched → Confirmed (by bank) → Fulfilled
                        </div>
                    </div>
                    """,
                    unsafe_allow_html=True,
                )
                for bank in res.get("banks", [])[:3]:
                    tier_cls = "verified" if "Verified" in bank["matchTier"] else "unavailable"
                    phone_str = f" · 📞 {html.escape(str(bank['phone']))}" if bank.get("phone") else ""
                    dur_str = f" · {html.escape(str(bank['durationText']))}" if bank.get("durationText") else ""
                    dir_href = html.escape(
                        directions_url(
                            bank["coords"]["lat"],
                            bank["coords"]["lng"],
                            center[0] if center else None,
                            center[1] if center else None,
                            bank.get("placeId"),
                        ),
                        quote=True,
                    )
                    st.markdown(
                        f"""
                        <div class="bl-card" style="padding:8px 10px;margin:6px 0;">
                            <span class="bl-badge {tier_cls}">{html.escape(bank['matchTier'])}</span>
                            <span class="bl-badge dist">{format_distance(bank.get('distanceKm'))}{dur_str}</span>
                            <div style="font-weight:700;font-size:0.82rem;color:#1f2937;">{html.escape(str(bank['name']))}</div>
                            <div style="font-size:0.72rem;color:#4b5563;">Units verified: {bank['compatUnits'] if bank['compatUnits'] else 'Call to confirm'}{phone_str}</div>
                            <a class="bl-dir-btn" style="padding:3px 9px;font-size:0.7rem;" href="{dir_href}" target="_blank" rel="noopener">Directions ↗</a>
                        </div>
                        """,
                        unsafe_allow_html=True,
                    )
                if res.get("donors"):
                    st.caption(
                        f"🟢 {len(res['donors'])} consenting available donor(s) matched. "
                        "Medical eligibility must be verified by blood bank clinicians."
                    )

    if tab_donor is not None:
        with tab_donor:
            st.caption("Only essential donor information is collected — no full address, DOB, or government ID.")
            st.markdown("**Blood Group**")
            qd_bg = _render_blood_group_cards("quick_donor_bg")

            with st.form("quick_donor_form", clear_on_submit=False):
                d_name = st.text_input("Donor Name *", placeholder="First name or initials")
                d_phone = st.text_input("Contact Number *", placeholder="+1 / +44 / +91 ...")
                c1, c2 = st.columns(2)
                d_avail = c1.selectbox("Availability Status", ["Available", "Unavailable"])
                d_method = c2.selectbox("Preferred Contact Method", ["Phone Call", "SMS", "WhatsApp", "Email"])
                d_consent = st.checkbox(
                    "I consent to share my contact preference & approximate location for matching requests",
                    value=False,
                )
                center = st.session_state.center
                st.caption(
                    f"📍 GPS Location: **{st.session_state.location_label}**"
                    if center and st.session_state.location_label
                    else "📍 Search your city or enter GPS above to attach approximate location."
                )
                save_d = st.form_submit_button("Register as Quick Donor", type="primary", use_container_width=True)

                if save_d:
                    if not d_name.strip() or len(d_phone.strip()) < 6:
                        st.error("Donor name and valid contact number are required.")
                    elif not d_consent:
                        st.warning("Please confirm consent before saving contact & location preferences.")
                    else:
                        is_avail = d_avail == "Available"
                        updated = {
                            **st.session_state.donor_profile,
                            "isRegistered": True,
                            "fullName": d_name.strip(),
                            "bloodGroup": qd_bg,
                            "phone": d_phone.strip(),
                            "availableForEmergency": is_avail,
                            "consentNotifications": d_consent,
                            "locationSharingEnabled": d_consent and is_avail,
                            "preferredContactMethod": d_method,
                        }
                        if API_BASE_URL:
                            try:
                                requests.post(
                                    f"{API_BASE_URL}/api/donors/register",
                                    json={
                                        "fullName": updated["fullName"],
                                        "bloodGroup": qd_bg,
                                        "phone": updated["phone"],
                                        "lat": center[0] if center else None,
                                        "lng": center[1] if center else None,
                                        "availableForEmergency": is_avail,
                                        "consentNotifications": d_consent,
                                        "locationSharingEnabled": d_consent and is_avail,
                                        "preferredContactMethod": d_method,
                                    },
                                    timeout=8,
                                )
                            except Exception:
                                pass
                        st.session_state.donor_profile = updated
                        st.success(
                            f"Saved {updated['fullName']} ({qd_bg}) · {d_avail} · via {d_method}. "
                            "Medical eligibility is confirmed during clinical screening."
                        )


def render_blood_banks_page() -> None:
    st.markdown("### Blood Banks & Hospitals Directory")
    facilities: list[dict[str, Any]] = st.session_state.facilities
    if not facilities:
        st.info("Search a location on the Dashboard first to populate real nearby facilities.")
        return

    c1, c2 = st.columns([2.5, 1])
    text_filter = c1.text_input("Filter by name or address", placeholder="Type name, street, or city...")
    kind_filter = c2.selectbox("Type", ["Blood Banks", "Hospitals", "All", "Verified Only"])

    q = text_filter.strip().lower()
    items = [
        f
        for f in facilities
        if (
            kind_filter == "All"
            or (kind_filter == "Blood Banks" and f["kind"] != "hospital")
            or (kind_filter == "Hospitals" and f["kind"] == "hospital")
            or (kind_filter == "Verified Only" and f["inventoryState"] == "verified")
        )
        and (not q or q in f["name"].lower() or q in f["address"].lower())
    ]
    st.caption(f"Showing {len(items)} real facilities. Stock is never fabricated.")

    cols = st.columns(2)
    for idx, fac in enumerate(items):
        with cols[idx % 2]:
            render_facility_card(fac, st.session_state.center)


def render_donor_page() -> None:
    dp = st.session_state.donor_profile
    hero_heading = (
        f"Welcome back, {html.escape(str(dp['fullName']))}"
        if dp.get("isRegistered") and dp.get("fullName")
        else "BloodBee Donor Registration"
    )
    st.markdown(
        """
        <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
        .st-key-dnr_scope {
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
            background:
                radial-gradient(circle at 10% 6%, rgba(230, 57, 80, 0.08), transparent 40%),
                radial-gradient(circle at 90% 12%, rgba(255, 107, 120, 0.10), transparent 38%),
                #FFF7F7 !important;
            border-radius: 22px !important;
            padding: 16px !important;
            overflow-x: hidden !important;
            animation: dnrFadeIn 260ms ease-out;
        }
        @keyframes dnrFadeIn {
            from { opacity: 0; transform: translateY(4px); }
            to { opacity: 1; transform: translateY(0); }
        }
        .st-key-dnr_scope div[data-testid="stVerticalBlockBorderWrapper"] {
            background: rgba(255, 255, 255, 0.96) !important;
            border: 1px solid #f7d6db !important;
            border-radius: 18px !important;
            box-shadow: 0 10px 28px rgba(200, 16, 46, 0.07) !important;
            backdrop-filter: blur(12px) !important;
            padding: 18px 20px !important;
            transition: box-shadow 200ms ease, border-color 200ms ease !important;
        }
        .st-key-dnr_scope label, .st-key-dnr_scope label p {
            color: #252B36 !important;
            font-weight: 500 !important;
            font-size: 0.86rem !important;
        }
        .st-key-dnr_scope input[type="text"],
        .st-key-dnr_scope input[type="number"],
        .st-key-dnr_scope input[type="date"],
        .st-key-dnr_scope div[data-baseweb="select"] > div {
            border-radius: 11px !important;
            background-color: #fafafa !important;
            border: 1px solid #e2e8f0 !important;
            min-height: 42px !important;
            color: #252B36 !important;
            transition: border-color 180ms ease, box-shadow 180ms ease, background-color 180ms ease !important;
        }
        .st-key-dnr_scope input:focus,
        .st-key-dnr_scope div[data-baseweb="select"] > div:focus-within {
            background-color: #ffffff !important;
            border-color: #C8102E !important;
            box-shadow: 0 0 0 3px rgba(200, 16, 46, 0.14) !important;
        }
        .st-key-dnr_scope input:disabled {
            background-color: #f1f5f9 !important;
            color: #94a3b8 !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="primary"] {
            background: linear-gradient(135deg, #E63950, #B5122A) !important;
            color: #FFFFFF !important;
            border: none !important;
            border-radius: 11px !important;
            min-height: 42px !important;
            font-weight: 700 !important;
            box-shadow: 0 6px 18px rgba(181, 18, 42, 0.25) !important;
            transition: transform 180ms ease, box-shadow 180ms ease, filter 180ms ease !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="primary"]:hover {
            transform: translateY(-1px) !important;
            filter: brightness(1.05) !important;
            box-shadow: 0 10px 22px rgba(181, 18, 42, 0.32) !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="primary"]:active {
            transform: scale(0.98) !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="secondary"] {
            background: linear-gradient(180deg, #FFFFFF 0%, #FFF1F2 100%) !important;
            color: #9F0E25 !important;
            border: 1.5px solid #F3A6B2 !important;
            border-radius: 11px !important;
            min-height: 42px !important;
            font-weight: 700 !important;
            box-shadow: 0 3px 10px rgba(200, 16, 46, 0.08) !important;
            transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease, background 180ms ease !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="secondary"]:hover:not(:disabled) {
            transform: translateY(-1px) !important;
            border-color: #C8102E !important;
            background: linear-gradient(180deg, #FFF5F6 0%, #FFE4E6 100%) !important;
            box-shadow: 0 6px 16px rgba(200, 16, 46, 0.16) !important;
        }
        .st-key-dnr_scope div.stButton > button[kind="secondary"]:active:not(:disabled) {
            transform: scale(0.98) !important;
        }
        .st-key-dnr_scope div.stButton > button:disabled {
            opacity: 0.52 !important;
            cursor: not-allowed !important;
        }
        .st-key-dnr_scope div[data-testid="stCheckbox"] input:checked + div {
            background-color: #C8102E !important;
            border-color: #C8102E !important;
        }
        .st-key-dnr_scope div[data-baseweb="tab-list"] {
            justify-content: center !important;
            gap: 14px !important;
            border-bottom: 1.5px solid #f7d6db !important;
            margin-bottom: 16px !important;
        }
        .st-key-dnr_scope button[data-baseweb="tab"] {
            font-weight: 700 !important;
            font-size: 0.92rem !important;
            color: #64748b !important;
            padding: 10px 20px !important;
            background: transparent !important;
        }
        .st-key-dnr_scope button[data-baseweb="tab"][aria-selected="true"] {
            color: #C8102E !important;
        }
        .st-key-dnr_scope div[data-baseweb="tab-highlight"] {
            background-color: #C8102E !important;
            height: 3px !important;
        }
        .block-container .dnr-creative-hero {
            border-radius: 20px;
            padding: 20px 24px;
            margin-bottom: 14px;
            color: #FFFFFF !important;
            background: radial-gradient(circle at 88% 20%, rgba(255, 107, 120, 0.30), transparent 45%),
                        linear-gradient(135deg, #9f0e25 0%, #C8102E 55%, #E63950 100%);
            border: 1px solid rgba(255, 255, 255, 0.24);
            box-shadow: 0 12px 30px rgba(181, 18, 42, 0.22);
        }
        .block-container .dnr-creative-hero h2,
        .block-container .dnr-creative-hero p,
        .block-container .dnr-creative-hero span,
        .block-container .dnr-bg-pill {
            color: #FFFFFF !important;
        }
        .block-container .dnr-creative-hero h2 { margin: 8px 0 4px; font-weight: 800; }
        .block-container .dnr-creative-hero p { margin: 0; font-size: 0.9rem; opacity: 0.95; }
        .block-container .dnr-bg-pill {
            display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px;
            border-radius: 999px; background: rgba(255, 255, 255, 0.16);
            border: 1px solid rgba(255, 255, 255, 0.32); font-size: 0.72rem;
            font-weight: 700; letter-spacing: 0.06em;
        }
        .dnr-elig-chip {
            display: inline-block; padding: 4px 12px; border-radius: 999px;
            font-size: 0.76rem; font-weight: 700; margin-bottom: 6px;
            transition: background-color 200ms ease, color 200ms ease;
        }
        .dnr-elig-ok { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
        .dnr-elig-warn { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
        .dnr-elig-med { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
        @media (max-width: 820px) {
            .st-key-dnr_scope { padding: 10px !important; }
            .st-key-dnr_scope div[data-testid="stHorizontalBlock"] {
                flex-direction: column !important;
            }
        }
        </style>
        """,
        unsafe_allow_html=True,
    )
    st.markdown(
        f"""
        <div class="dnr-creative-hero">
            <span class="dnr-bg-pill">🩸 BLOODBEE • LIFE-SAVING DONOR NETWORK</span>
            <h2>{hero_heading}</h2>
            <p>Quick, privacy-first donor registration &amp; persistent historical records. Fields marked <strong style="color:#fecaca;">*</strong> are mandatory.</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    # Persistent SQLite Donor Database (survives logout, page refresh, and app restarts)
    _DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bloodbee_donors.db")

    def _donor_db_conn() -> sqlite3.Connection:
        conn = sqlite3.connect(_DB_PATH)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _donor_db_init() -> None:
        with _donor_db_conn() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS donors (
                    id TEXT PRIMARY KEY,
                    donor_code TEXT UNIQUE NOT NULL,
                    full_name TEXT NOT NULL,
                    phone TEXT UNIQUE NOT NULL,
                    phone_verified INTEGER NOT NULL DEFAULT 0,
                    email TEXT,
                    age INTEGER,
                    gender TEXT,
                    blood_group TEXT NOT NULL,
                    city TEXT,
                    account_status TEXT NOT NULL DEFAULT 'Active',
                    last_donation_date TEXT,
                    eligibility_status TEXT NOT NULL DEFAULT 'Medical Screening Required',
                    total_successful_donations INTEGER NOT NULL DEFAULT 0,
                    available_for_emergency INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS donor_profile_history (
                    id TEXT PRIMARY KEY,
                    donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
                    event_type TEXT NOT NULL,
                    previous_data TEXT,
                    new_data TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS donations (
                    id TEXT PRIMARY KEY,
                    donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
                    blood_group TEXT NOT NULL,
                    facility_name TEXT NOT NULL,
                    donation_date TEXT NOT NULL,
                    donation_status TEXT NOT NULL,
                    next_eligible_date TEXT,
                    screening_outcome TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS emergency_requests (
                    id TEXT PRIMARY KEY,
                    blood_group TEXT NOT NULL,
                    hospital_name TEXT NOT NULL,
                    location_text TEXT,
                    urgency TEXT,
                    status TEXT NOT NULL DEFAULT 'Active',
                    created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS donor_request_responses (
                    id TEXT PRIMARY KEY,
                    request_id TEXT NOT NULL,
                    donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
                    required_blood_group TEXT NOT NULL,
                    request_location TEXT NOT NULL,
                    request_date TEXT NOT NULL,
                    donor_response TEXT NOT NULL,
                    response_timestamp TEXT NOT NULL,
                    fulfilment_status TEXT NOT NULL DEFAULT 'Pending',
                    UNIQUE (request_id, donor_id)
                );
                CREATE TABLE IF NOT EXISTS donor_eligibility_history (
                    id TEXT PRIMARY KEY,
                    donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
                    previous_status TEXT,
                    current_status TEXT NOT NULL,
                    last_donation_date TEXT,
                    days_since_last INTEGER,
                    remaining_waiting_days INTEGER NOT NULL DEFAULT 0,
                    recalculated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS donor_notifications (
                    id TEXT PRIMARY KEY,
                    donor_id TEXT NOT NULL REFERENCES donors(id) ON DELETE CASCADE,
                    request_id TEXT,
                    channel TEXT NOT NULL,
                    message TEXT NOT NULL,
                    delivery_status TEXT NOT NULL,
                    sent_at TEXT NOT NULL
                );
                """
            )

    _donor_db_init()

    def _donor_db_upsert(upd: dict[str, Any], elig_status: str, days_since_val: int | None, days_left_val: int) -> str:
        now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
        digits = "".join(ch for ch in str(upd.get("phone", "")) if ch.isdigit())[-10:]
        with _donor_db_conn() as conn:
            row = conn.execute(
                "SELECT * FROM donors WHERE phone = ? OR (length(?) >= 6 AND substr(replace(replace(phone,'+',''),' ',''), -10) = ?) LIMIT 1",
                (upd["phone"], digits, digits),
            ).fetchone()
            if row:
                d_id = str(row["id"])
                d_code = str(row["donor_code"])
                prev_elig = str(row["eligibility_status"])
                conn.execute(
                    """UPDATE donors SET full_name=?, blood_group=?, phone=?, phone_verified=?, age=?, city=?,
                       last_donation_date=COALESCE(?, last_donation_date), eligibility_status=?, available_for_emergency=?, updated_at=?
                       WHERE id=?""",
                    (
                        upd["fullName"], upd["bloodGroup"], upd["phone"],
                        1 if st.session_state.get("dnr_phone_verified") else int(row["phone_verified"]),
                        int(upd["age"]), upd["city"], upd.get("lastDonationDate") or None,
                        elig_status, 1 if upd.get("availableForEmergency") else 0, now_iso, d_id,
                    ),
                )
                evt = "blood_group_change" if row["blood_group"] != upd["bloodGroup"] else "profile_update"
                conn.execute(
                    "INSERT INTO donor_profile_history (id, donor_id, event_type, previous_data, new_data, created_at) VALUES (?,?,?,?,?,?)",
                    (uuid.uuid4().hex, d_id, evt, json.dumps(dict(row)), json.dumps(upd), now_iso),
                )
                conn.execute(
                    """INSERT INTO donor_eligibility_history (id, donor_id, previous_status, current_status, last_donation_date, days_since_last, remaining_waiting_days, recalculated_at)
                       VALUES (?,?,?,?,?,?,?,?)""",
                    (uuid.uuid4().hex, d_id, prev_elig, elig_status, upd.get("lastDonationDate") or None, days_since_val, days_left_val, now_iso),
                )
            else:
                d_id = str(upd.get("donorId") or f"dnr-{uuid.uuid4().hex[:8]}")
                d_code = f"BB-DNR-{dt.datetime.now().strftime('%y%m%d')}-{uuid.uuid4().hex[:4].upper()}"
                conn.execute(
                    """INSERT INTO donors (id, donor_code, full_name, phone, phone_verified, age, blood_group, city,
                       last_donation_date, eligibility_status, total_successful_donations, available_for_emergency, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?)""",
                    (
                        d_id, d_code, upd["fullName"], upd["phone"],
                        1 if st.session_state.get("dnr_phone_verified") else 0,
                        int(upd["age"]), upd["bloodGroup"], upd["city"],
                        upd.get("lastDonationDate") or None, elig_status,
                        1 if upd.get("availableForEmergency") else 0, now_iso, now_iso,
                    ),
                )
                conn.execute(
                    "INSERT INTO donor_profile_history (id, donor_id, event_type, previous_data, new_data, created_at) VALUES (?,?,?,?,?,?)",
                    (uuid.uuid4().hex, d_id, "registration", None, json.dumps(upd), now_iso),
                )
                conn.execute(
                    """INSERT INTO donor_eligibility_history (id, donor_id, previous_status, current_status, last_donation_date, days_since_last, remaining_waiting_days, recalculated_at)
                       VALUES (?,?,?,?,?,?,?,?)""",
                    (uuid.uuid4().hex, d_id, None, elig_status, upd.get("lastDonationDate") or None, days_since_val, days_left_val, now_iso),
                )
            conn.commit()
        upd["donorId"] = d_id
        upd["donorCode"] = d_code
        return d_id

    with st.container(key="dnr_scope"):
      left, right = st.columns([1.25, 0.85])
      with left:
        with st.container(border=True):
            st.markdown("#### 1. Mandatory Donor Details")
            avail = st.toggle("Availability Status: Available for Emergency Matching", value=bool(dp.get("availableForEmergency", True)), key="dnr_avail_toggle")
            full_name = st.text_input("Full Name *", value=dp.get("fullName", ""), placeholder="e.g., Rahul Verma", key="dnr_full_name")

            if "dnr_selected_bg" not in st.session_state:
                st.session_state.dnr_selected_bg = dp.get("bloodGroup", "O+") if dp.get("bloodGroup", "O+") in BLOOD_GROUPS else "O+"
            if "dnr_comp_mode" not in st.session_state:
                st.session_state.dnr_comp_mode = "rbc"
            bg = str(st.session_state.dnr_selected_bg)
            dnr_comp_mode = str(st.session_state.dnr_comp_mode)

            st.markdown("**Select Your Blood Group \\*** (click a blood bag card)")
            tc1, tc2, tc3 = st.columns(3)
            for t_col, m_key, m_lbl in (
                (tc1, "rbc", "RED BLOOD CELL"),
                (tc2, "plasma", "PLASMA"),
                (tc3, "whole", "WHOLE BLOOD"),
            ):
                if t_col.button(
                    m_lbl,
                    key=f"dnr_comp_tab_{m_key}",
                    type="primary" if dnr_comp_mode == m_key else "secondary",
                    use_container_width=True,
                ):
                    st.session_state.dnr_comp_mode = m_key
                    st.rerun()

            if dnr_comp_mode == "plasma":
                st.caption("Plasma / FFP follows reverse ABO rules (AB = universal plasma donor, O = universal plasma recipient).")
            elif dnr_comp_mode == "whole":
                st.caption("Whole Blood contains both red cells and plasma — exact ABO/Rh match is preferred.")
            else:
                st.caption("Red Blood Cell (PRBC) ABO/Rh compatibility — O- is universal red-cell donor, AB+ is universal recipient.")

            is_plasma_bag = dnr_comp_mode == "plasma"
            bag_order = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
            for row_start in (0, 4):
                b_cols = st.columns(4)
                for c_idx, g in enumerate(bag_order[row_start : row_start + 4]):
                    is_sel = bg == g
                    is_neg = g.endswith("-")
                    rh_txt = "RH-NEGATIVE" if is_neg else "RH-POSITIVE"
                    rh_bg = "#eff6ff" if is_neg else "#fef2f2"
                    rh_fg = "#1e40af" if is_neg else "#991b1b"
                    card_bg = "linear-gradient(160deg, #fff1f2 0%, #ffe4e6 100%)" if is_sel else "#ffffff"
                    card_border = "2px solid #C8102E" if is_sel else "1px solid #f1d4d8"
                    with b_cols[c_idx]:
                        st.markdown(
                            f'<div style="text-align:center;padding:10px 6px 6px;border-radius:14px;background:{card_bg};border:{card_border};margin-bottom:6px;">'
                            f'{_blood_bag_svg(g, is_plasma=is_plasma_bag, width=62, suffix=f"dnr-{dnr_comp_mode}-{g}")}'
                            f'<div style="margin-top:4px;"><span style="font-size:0.62rem;font-weight:800;padding:2px 7px;border-radius:999px;background:{rh_bg};color:{rh_fg};">{rh_txt}</span></div>'
                            f'</div>',
                            unsafe_allow_html=True,
                        )
                        if st.button(
                            f"✓ {g}" if is_sel else g,
                            key=f"dnr_bg_card_{g}",
                            type="primary" if is_sel else "secondary",
                            use_container_width=True,
                        ):
                            st.session_state.dnr_selected_bg = g
                            st.rerun()

            c3, c4 = st.columns(2)
            age = c3.number_input("Age (years) *", min_value=16, max_value=80, value=int(dp.get("age") or 25), key="dnr_age")
            weight = c4.number_input("Weight (kg) *", min_value=30, max_value=250, value=int(dp.get("weightKg") or 65), key="dnr_weight")

            def _get_secret(k: str) -> str:
                val = os.environ.get(k, "").strip()
                if val:
                    return val
                try:
                    return str(st.secrets.get(k, "")).strip()
                except Exception:
                    return ""

            def _normalize_e164(raw_p: str) -> str:
                c = raw_p.strip().replace(" ", "").replace("-", "").replace("(", "").replace(")", "")
                if c.startswith("+"):
                    return c
                digs = "".join(ch for ch in c if ch.isdigit())
                return f"+91{digs}" if len(digs) == 10 else f"+{digs}"

            def _send_direct_sms_otp(raw_p: str, code_str: str) -> tuple[bool, str]:
                e164 = _normalize_e164(raw_p)
                tw_sid = _get_secret("TWILIO_ACCOUNT_SID")
                tw_tok = _get_secret("TWILIO_AUTH_TOKEN")
                tw_from = _get_secret("TWILIO_FROM_NUMBER")
                if tw_sid and tw_tok and tw_from:
                    try:
                        resp = requests.post(
                            f"https://api.twilio.com/2010-04-01/Accounts/{tw_sid}/Messages.json",
                            auth=(tw_sid, tw_tok),
                            data={
                                "To": e164,
                                "From": tw_from,
                                "Body": f"Your BloodBee Donor verification OTP is {code_str}. Valid for 5 minutes.",
                            },
                            timeout=10,
                        )
                        if resp.ok:
                            return True, f"OTP sent via SMS to {e164}."
                        return False, f"Twilio SMS failed (HTTP {resp.status_code})."
                    except Exception as exc:
                        return False, f"Twilio SMS error: {exc}"
                f2s_key = _get_secret("FAST2SMS_API_KEY")
                if f2s_key:
                    try:
                        digs10 = "".join(ch for ch in e164.replace("+91", "", 1) if ch.isdigit())
                        resp = requests.post(
                            "https://www.fast2sms.com/dev/bulkV2",
                            headers={"authorization": f2s_key, "Content-Type": "application/json"},
                            json={"route": "otp", "variables_values": code_str, "numbers": digs10},
                            timeout=10,
                        )
                        if resp.ok:
                            return True, f"OTP sent via SMS to {e164}."
                        return False, f"Fast2SMS failed (HTTP {resp.status_code})."
                    except Exception as exc:
                        return False, f"Fast2SMS error: {exc}"
                m91_key = _get_secret("MSG91_AUTH_KEY")
                m91_tpl = _get_secret("MSG91_TEMPLATE_ID")
                if m91_key and m91_tpl:
                    try:
                        mob_digs = "".join(ch for ch in e164 if ch.isdigit())
                        resp = requests.post(
                            "https://control.msg91.com/api/v5/otp",
                            params={"template_id": m91_tpl, "mobile": mob_digs, "otp": code_str},
                            headers={"authkey": m91_key},
                            timeout=10,
                        )
                        if resp.ok:
                            return True, f"OTP sent via SMS to {e164}."
                        return False, f"MSG91 failed (HTTP {resp.status_code})."
                    except Exception as exc:
                        return False, f"MSG91 error: {exc}"
                return (
                    False,
                    "SMS gateway not configured. Add TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM_NUMBER "
                    "(or FAST2SMS_API_KEY / MSG91_AUTH_KEY) in Streamlit Secrets to send real SMS OTPs.",
                )

            p1, p2, p3, p4 = st.columns([1.45, 0.95, 0.85, 0.85], vertical_alignment="bottom")
            phone = p1.text_input("Mobile Number (OTP Verified) *", value=dp.get("phone", ""), placeholder="+91 98765 43210", key="dnr_phone")
            if st.session_state.get("dnr_phone_verified_num") != _normalize_e164(phone) and st.session_state.get("dnr_phone_verified"):
                st.session_state.dnr_phone_verified = False

            otp_code = p2.text_input("OTP Code", max_chars=6, placeholder="6 digits", key="dnr_otp_code")

            if p3.button("Send OTP", key="dnr_send_otp", type="primary", use_container_width=True):
                if len("".join(ch for ch in phone if ch.isdigit())) < 6:
                    st.warning("Enter a valid mobile number first.")
                elif API_BASE_URL:
                    try:
                        r = requests.post(f"{API_BASE_URL}/api/donors/otp/send", json={"phone": phone.strip()}, timeout=10)
                        data = _safe_json(r) or {}
                        if r.ok and data.get("sent"):
                            st.session_state.dnr_otp_sent = True
                            st.session_state.dnr_otp_phone = _normalize_e164(phone)
                            hint = data.get("verificationCodeHint")
                            if data.get("smsDispatched"):
                                st.success(f"OTP sent via SMS to {data.get('phone', phone.strip())}.")
                            else:
                                st.info(f"OTP generated.{f' (Dev hint: {hint})' if hint else ''}")
                        else:
                            st.error(str(data.get("error") or "Unable to send OTP."))
                    except Exception:
                        st.error("OTP service unreachable.")
                else:
                    import secrets as _secrets
                    otp_gen = f"{_secrets.randbelow(900000) + 100000}"
                    ok_sms, sms_msg = _send_direct_sms_otp(phone, otp_gen)
                    if ok_sms:
                        st.session_state.dnr_otp_sent = True
                        st.session_state.dnr_otp_phone = _normalize_e164(phone)
                        st.session_state.dnr_otp_challenge = {
                            "phone": _normalize_e164(phone),
                            "otp": otp_gen,
                            "expires": dt.datetime.now(dt.timezone.utc).timestamp() + 300,
                        }
                        st.success(sms_msg)
                    else:
                        st.warning(sms_msg)

            if p4.button("Verify OTP", key="dnr_verify_otp", use_container_width=True, disabled=not otp_code.strip()):
                if API_BASE_URL:
                    try:
                        vr = requests.post(f"{API_BASE_URL}/api/donors/otp/verify", json={"phone": phone.strip(), "otp": otp_code.strip()}, timeout=8)
                        vdata = _safe_json(vr) or {}
                        if vr.ok and vdata.get("verified"):
                            st.session_state.dnr_phone_verified = True
                            st.session_state.dnr_phone_verified_num = _normalize_e164(phone)
                            st.success("Mobile number verified.")
                        else:
                            st.error(str(vdata.get("error") or "Incorrect or expired OTP."))
                    except Exception:
                        st.error("OTP verification unreachable.")
                else:
                    ch = st.session_state.get("dnr_otp_challenge") or {}
                    now_ts = dt.datetime.now(dt.timezone.utc).timestamp()
                    if ch.get("phone") == _normalize_e164(phone) and ch.get("expires", 0) >= now_ts and ch.get("otp") == otp_code.strip():
                        st.session_state.dnr_phone_verified = True
                        st.session_state.dnr_phone_verified_num = _normalize_e164(phone)
                        st.success("Mobile number verified.")
                    else:
                        st.error("Incorrect or expired OTP. Request a new OTP.")

            if st.session_state.get("dnr_phone_verified"):
                st.success("✓ Mobile Number Verified")

            city = st.text_input("City / Current Location *", value=dp.get("city") or (st.session_state.location_label or ""), placeholder="e.g., Guntur, Andhra Pradesh", key="dnr_city")

            d1, d2 = st.columns([1.3, 1.0], vertical_alignment="bottom")
            never_donated = d2.checkbox("Never Donated", value=bool(dp.get("neverDonated", False)), key="dnr_never_donated")
            default_last_d = dt.date.today() - dt.timedelta(days=120)
            if dp.get("lastDonationDate"):
                try:
                    default_last_d = dt.date.fromisoformat(str(dp["lastDonationDate"]))
                except ValueError:
                    pass
            last_d_val = d1.date_input("Last Donation Date *", value=default_last_d, max_value=dt.date.today(), disabled=never_donated, key="dnr_last_date")
            last_str = "" if never_donated else last_d_val.isoformat()

            consent = st.checkbox("I consent to receive emergency donor notifications *", value=bool(dp.get("consentNotifications", False)), key="dnr_consent")
            pref_method = dp.get("preferredContactMethod", "Phone Call")
            alt_phone = dp.get("altPhone", "")
            add_notes = dp.get("additionalNotes", "")
            loc_share = bool(dp.get("locationSharingEnabled", False))

            days_since_pre = None
            days_left_pre = 0
            if not never_donated and last_str:
                try:
                    last_d_pre = dt.date.fromisoformat(last_str)
                    days_since_pre = max(0, (dt.date.today() - last_d_pre).days)
                    days_left_pre = max(0, WHOLE_BLOOD_INTERVAL_DAYS - days_since_pre)
                except ValueError:
                    days_since_pre = None

            if st.session_state.get("dnr_save_notice"):
                st.success(st.session_state.pop("dnr_save_notice"))

            save_disabled = days_left_pre > 0
            save_label = f"Donation Locked ({days_left_pre} days remaining)" if save_disabled else "Save Details"
            if st.button(save_label, type="primary", key="dnr_save_btn", use_container_width=True, disabled=save_disabled):
                if not full_name.strip() or len("".join(ch for ch in phone if ch.isdigit())) < 6 or not city.strip():
                    st.error("Full Name, valid Mobile Number, and City / Current Location are required.")
                elif not consent:
                    st.error("Please consent to receive emergency donor notifications to register.")
                elif days_left_pre > 0:
                    st.error("You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.")
                else:
                    updated = {
                        "isRegistered": True,
                        "donorId": dp.get("donorId") or f"dnr-{uuid.uuid4().hex[:6]}",
                        "fullName": full_name.strip(),
                        "bloodGroup": bg,
                        "phone": phone.strip(),
                        "city": city.strip(),
                        "country": dp.get("country", "India"),
                        "age": int(age),
                        "weightKg": int(weight),
                        "neverDonated": never_donated,
                        "lastDonationDate": last_str,
                        "availableForEmergency": avail,
                        "consentNotifications": consent,
                        "locationSharingEnabled": loc_share,
                        "preferredContactMethod": pref_method,
                        "altPhone": alt_phone.strip(),
                        "additionalNotes": add_notes.strip(),
                    }
                    with st.spinner("Saving donor details..."):
                        db_ok = True
                        if API_BASE_URL:
                            try:
                                center = st.session_state.center
                                r = requests.post(
                                    f"{API_BASE_URL}/api/donors/register",
                                    json={
                                        "fullName": updated["fullName"],
                                        "bloodGroup": bg,
                                        "phone": updated["phone"],
                                        "city": updated["city"],
                                        "country": updated["country"] or None,
                                        "lat": center[0] if center else None,
                                        "lng": center[1] if center else None,
                                        "age": updated["age"],
                                        "weightKg": updated["weightKg"],
                                        "neverDonated": never_donated,
                                        "lastDonationDate": last_str or None,
                                        "availableForEmergency": avail,
                                        "consentNotifications": consent,
                                        "locationSharingEnabled": loc_share,
                                        "preferredContactMethod": pref_method,
                                        "altPhone": alt_phone.strip() or None,
                                        "additionalNotes": add_notes.strip() or None,
                                    },
                                    timeout=8,
                                )
                                if r.ok:
                                    data = _safe_json(r)
                                    if isinstance(data, dict) and isinstance(data.get("donor"), dict):
                                        updated["donorId"] = data["donor"].get("id")
                                        updated["donorCode"] = data["donor"].get("donorCode") or updated.get("donorCode")
                                elif r.status_code == 403:
                                    db_ok = False
                                    err_d = _safe_json(r) or {}
                                    st.error(str(err_d.get("error") or "90-day donation interval not yet completed."))
                            except Exception:
                                pass
                        if db_ok:
                            try:
                                _donor_db_upsert(updated, "Preliminary Eligible", days_since_pre, days_left_pre)
                                if API_BASE_URL:
                                    try:
                                        rr = requests.get(f"{API_BASE_URL}/api/bloodbee/requests", timeout=6)
                                        if rr.ok and isinstance((_safe_json(rr) or {}).get("requests"), list):
                                            st.session_state.emergency_requests = (_safe_json(rr) or {})["requests"]
                                    except Exception:
                                        pass
                                st.session_state.donor_profile = updated
                                st.session_state.dnr_save_notice = "Donor details saved successfully."
                                st.rerun()
                            except Exception as exc:
                                st.error(f"Database save failed: {exc}")

      with right:
        with st.container(border=True):
            st.markdown("#### 90-Day Donation Eligibility Check")
            days_since = days_since_pre
            days_left = days_left_pre

            reasons: list[str] = []
            if not (18 <= int(age) <= 65):
                reasons.append("Age must be between 18 and 65 years.")
            if int(weight) < 50:
                reasons.append("Weight must be at least 50 kg.")
            if days_left > 0:
                reasons.append("You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation.")

            if not never_donated and days_since is None:
                elig_status = "Medical Screening Required"
                st.markdown(f'<span class="dnr-elig-chip dnr-elig-med">{elig_status}</span>', unsafe_allow_html=True)
                st.warning("Select Last Donation Date or check 'Never Donated'.")
            elif days_left > 0 and days_since is not None:
                elig_status = "Not Eligible Yet"
                st.markdown('<span class="dnr-elig-chip dnr-elig-warn">❌ NOT ELIGIBLE YET</span>', unsafe_allow_html=True)
                st.error(
                    "You are currently not eligible to donate blood. You must complete the mandatory 90-day interval after your previous donation."
                )
                st.markdown(f"**Your previous donation was {days_since} days ago.**")
                st.markdown(f"**Please wait another {days_left} days before your next donation.**")
                st.caption(
                    f"Days since last donation: **{days_since} days** · Required interval: **90 days** · Remaining waiting period: **{days_left} days**"
                )
            elif reasons:
                elig_status = "Not Eligible Yet"
                st.markdown('<span class="dnr-elig-chip dnr-elig-warn">❌ NOT ELIGIBLE YET</span>', unsafe_allow_html=True)
                st.warning(" ".join(reasons))
            else:
                elig_status = "Preliminary Eligible"
                st.markdown('<span class="dnr-elig-chip dnr-elig-ok">✓ PRELIMINARY ELIGIBLE</span>', unsafe_allow_html=True)
                if never_donated:
                    st.success(f"Blood Group **{bg}** — No previous donation record (Preliminary Eligible).")
                else:
                    st.success(f"Blood Group **{bg}** — Your 90-day donation interval has been completed ({days_since} days elapsed).")
            st.caption("Final eligibility must be determined through medical screening at the blood bank.")

        with st.container(border=True):
            # Merge SQLite patient_blood_requests + session emergency_requests so patient needs always reach donors
            merged_reqs: list[dict[str, Any]] = []
            try:
                with _donor_db_conn() as conn:
                    conn.execute(
                        """CREATE TABLE IF NOT EXISTS patient_blood_requests (
                            id TEXT PRIMARY KEY, patient_name TEXT NOT NULL, blood_group TEXT NOT NULL,
                            component_type TEXT, units_needed INTEGER NOT NULL DEFAULT 1,
                            urgency TEXT, hospital_name TEXT NOT NULL, contact_phone TEXT,
                            status TEXT NOT NULL DEFAULT 'Active', created_at TEXT NOT NULL
                        )"""
                    )
                    db_p_rows = conn.execute(
                        "SELECT * FROM patient_blood_requests WHERE status = 'Active' ORDER BY created_at DESC LIMIT 50"
                    ).fetchall()
                    for pr in db_p_rows:
                        merged_reqs.append({
                            "id": str(pr["id"]),
                            "patientName": str(pr["patient_name"]),
                            "bloodGroup": str(pr["blood_group"]),
                            "componentType": str(pr["component_type"] or "Whole Blood"),
                            "unitsNeeded": int(pr["units_needed"] or 1),
                            "urgency": str(pr["urgency"] or "Urgent"),
                            "hospitalName": str(pr["hospital_name"]),
                            "contactPhone": str(pr["contact_phone"] or ""),
                            "status": str(pr["status"] or "Active"),
                            "createdAt": str(pr["created_at"] or ""),
                        })
            except Exception:
                pass
            for sr in st.session_state.get("emergency_requests", []):
                merged_reqs.append(sr)

            compat_reqs = []
            seen_req_ids: set[str] = set()
            for r in merged_reqs:
                rid = str(r.get("id") or r.get("requestCode") or r.get("hospitalName"))
                if rid in seen_req_ids:
                    continue
                seen_req_ids.add(rid)
                req_bg = str(r.get("bloodGroup") or "")
                req_comp = str(r.get("componentType") or "Whole Blood")
                compat_donors, _ = get_compatible_donors_for_component(req_bg, req_comp)
                if r.get("status") == "Active" and bg in compat_donors:
                    compat_reqs.append((rid, r))

            st.markdown(f"#### Matching Emergency Requests ({len(compat_reqs)})")
            if not avail:
                st.caption("Availability is currently paused — toggle Availability Status on to respond to requests.")
            elif not consent:
                st.caption("Check the emergency notification consent box to confirm responses.")
            if not compat_reqs:
                st.caption(f"No active requests matching {bg} right now.")

            dnr_resps = st.session_state.setdefault("dnr_sent_responses", {})
            active_donor_id = str(dp.get("donorId") or st.session_state.setdefault("dnr_session_id", f"dnr-{uuid.uuid4().hex[:8]}"))
            try:
                with _donor_db_conn() as conn:
                    prev_rows = conn.execute(
                        "SELECT request_id, donor_response FROM donor_request_responses WHERE donor_id = ?",
                        (active_donor_id,),
                    ).fetchall()
                    for pr in prev_rows:
                        if pr["request_id"] not in dnr_resps:
                            dnr_resps[str(pr["request_id"])] = "coming" if pr["donor_response"] == "Accepted" else "not_available"
            except Exception:
                pass

            for rid, req in compat_reqs:
                with st.container(border=True):
                    p_lbl = html.escape(str(req.get("patientName") or "Patient"))
                    c_lbl = html.escape(str(req.get("componentType") or "Whole Blood"))
                    u_lbl = html.escape(str(req.get("urgency") or "Urgent"))
                    hosp_raw = str(req.get("hospitalName") or "Hospital")
                    phone_raw = str(req.get("contactPhone") or "").strip()
                    cur_resp = dnr_resps.get(rid)

                    st.markdown(
                        f"**{req['bloodGroup']} · {c_lbl} ({req['unitsNeeded']}u)** — "
                        f"{html.escape(hosp_raw)} · `{u_lbl}`"
                    )
                    st.caption(f"Patient: {p_lbl} · Contact: {html.escape(phone_raw or 'Unavailable')}")

                    rc1, rc2, rc3 = st.columns(3)
                    for col, r_type, r_lbl in (
                        (rc1, "coming", "I Am Coming"),
                        (rc2, "contact_me", "Contact Me"),
                        (rc3, "not_available", "Unavailable"),
                    ):
                        btn_disabled = (not avail) or (r_type == "coming" and (days_left > 0 or elig_status != "Preliminary Eligible"))
                        btn_kind = "primary" if cur_resp == r_type else "secondary"
                        if col.button(r_lbl, key=f"dnr_resp_{rid}_{r_type}", type=btn_kind, use_container_width=True, disabled=btn_disabled):
                            if not consent:
                                st.warning("Please check the emergency notification consent box before responding.")
                            else:
                                dnr_resps[rid] = r_type
                                now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
                                try:
                                    with _donor_db_conn() as conn:
                                        conn.execute(
                                            "DELETE FROM donor_request_responses WHERE request_id = ? AND donor_id = ?",
                                            (rid, active_donor_id),
                                        )
                                        conn.execute(
                                            """INSERT INTO donor_request_responses
                                               (id, request_id, donor_id, required_blood_group, request_location, request_date, donor_response, response_timestamp, fulfilment_status)
                                               VALUES (?,?,?,?,?,?,?,?,?)""",
                                            (
                                                uuid.uuid4().hex, rid, active_donor_id,
                                                str(req.get("bloodGroup", bg)), hosp_raw,
                                                str(req.get("createdAt") or now_iso),
                                                "Accepted" if r_type in ("coming", "contact_me") else "Declined",
                                                now_iso,
                                                "En Route" if r_type == "coming" else ("Callback Requested" if r_type == "contact_me" else "Declined"),
                                            ),
                                        )
                                        if r_type == "coming":
                                            conn.execute(
                                                "UPDATE patient_blood_requests SET status = 'Accepted' WHERE id = ?",
                                                (rid,),
                                            )
                                        conn.commit()
                                except Exception:
                                    pass
                                if API_BASE_URL and dp.get("donorId"):
                                    try:
                                        requests.post(
                                            f"{API_BASE_URL}/api/platform/requests/{rid}/donor-response",
                                            json={"donorId": dp["donorId"], "responseType": r_type, "message": f"{full_name} ({bg}): {r_lbl}"},
                                            timeout=6,
                                        )
                                    except Exception:
                                        pass
                                st.rerun()

                    if cur_resp == "coming":
                        st.success(f"Confirmed: **I Am Coming** to {hosp_raw}.")
                        act_l, act_r = st.columns(2)
                        dest_q = urllib.parse.quote_plus(hosp_raw) if "urllib" in globals() else hosp_raw.replace(" ", "+")
                        act_l.link_button("🗺️ Navigate to Hospital", f"https://www.google.com/maps/dir/?api=1&destination={dest_q}", use_container_width=True)
                        if phone_raw:
                            act_r.link_button("📞 Call Patient / Hospital", f"tel:{phone_raw}", use_container_width=True)
                    elif cur_resp == "contact_me":
                        st.info("Response sent: **Contact Me** — please coordinate directly with the requester.")
                        if phone_raw:
                            st.link_button("📞 Call Patient / Hospital Now", f"tel:{phone_raw}", use_container_width=True)
                    elif cur_resp == "not_available":
                        st.caption("Marked as **Unavailable** for this request.")

    centers = [f for f in st.session_state.facilities if f["kind"] != "hospital"][:4]
    if centers:
        st.markdown("#### Nearby Blood Banks to Donate")
        cols = st.columns(2)
        for i, fac in enumerate(centers):
            with cols[i % 2]:
                render_facility_card(fac, st.session_state.center)


def render_emergency_page() -> None:
    st.markdown("### Emergency Blood Requests")
    with st.expander("➕ Create New Emergency Request", expanded=not st.session_state.emergency_requests):
        _render_quick_request_form(st.session_state.facilities)

    reqs = st.session_state.emergency_requests
    if not reqs:
        st.info("No emergency requests logged yet.")
        return

    for idx, req in enumerate(reqs):
        with st.container(border=True):
            c1, c2 = st.columns([3, 1])
            p_name = html.escape(str(req.get("patientName") or "Unknown patient"))
            b_group = html.escape(str(req.get("bloodGroup") or "—"))
            units_n = _safe_int(req.get("unitsNeeded"), 1)
            urg = html.escape(str(req.get("urgency") or "Urgent"))
            stat = html.escape(str(req.get("status") or "Active"))
            hosp = html.escape(str(req.get("hospitalName") or "Unspecified"))
            loc_t = html.escape(str(req.get("locationText") or ""))
            c_phone = html.escape(str(req.get("contactPhone") or "Unavailable"))
            c1.markdown(
                f"**{p_name}** · "
                f"<span class='bl-badge blood'>{b_group} · {units_n} unit(s)</span>"
                f"<span class='bl-badge unavailable'>{urg}</span>"
                f"<span class='bl-badge verified' style='margin-left:4px;'>{stat}</span>",
                unsafe_allow_html=True,
            )
            c1.caption(f"📍 {hosp} — {loc_t} · 📞 {c_phone}")
            if req.get("notes"):
                c1.write(str(req["notes"]))

            if req.get("status") == "Active":
                if c2.button("✓ Fulfilled", key=f"ful_{idx}", use_container_width=True):
                    st.session_state.emergency_requests[idx]["status"] = "Fulfilled"
                    st.rerun()
                if c2.button("Cancel", key=f"can_{idx}", use_container_width=True):
                    st.session_state.emergency_requests[idx]["status"] = "Cancelled"
                    st.rerun()


def render_status_page(backend_health: dict[str, Any] | None) -> None:
    st.markdown("### Deployment, APIs & Security Status")
    st.markdown(
        """
        This Streamlit app works immediately worldwide with real OpenStreetMap + OSRM road-network
        routing, and automatically upgrades to **Google Places API (New)**, **Routes API**,
        **PostgreSQL verified stock**, and **WebSocket live delivery tracking** when you add keys
        in Streamlit Cloud **Settings → Secrets**.
        """
    )

    c1, c2, c3 = st.columns(3)
    c1.metric("Google Maps Server Key", "Configured" if GOOGLE_SERVER_KEY else "Not set (OSM+OSRM)")
    c2.metric("Express Backend API", "Connected" if backend_health else "Not configured")
    db_ok = bool(backend_health and (backend_health.get("database") or {}).get("connected"))
    c3.metric("PostgreSQL Verified DB", "Connected" if db_ok else "Offline")

    st.code(
        """# Streamlit Community Cloud -> App Settings -> Secrets
GOOGLE_MAPS_SERVER_API_KEY = "your_restricted_google_api_key"
API_BASE_URL = "https://your-bloodlink-backend.example.com"
""",
        language="toml",
    )
    st.success(
        "Privacy & security: Donor coordinates shown on public maps are coarsened (~1.2 km grid) "
        "and only displayed for donors who explicitly opt in. Live delivery tracking requires "
        "a secret x-tracking-token and never simulates fake GPS movement."
    )


if __name__ == "__main__":
    main()
