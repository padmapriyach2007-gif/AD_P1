"""BloodLink AI â€” Smart Blood Bank & Emergency Donor Network (Streamlit App).

Worldwide deployment-ready Streamlit entrypoint supporting:
1. Optional BloodLink Express + PostgreSQL backend (via API_BASE_URL secret/env)
2. Real Google Places API (New), Routes API & Geocoding (via GOOGLE_MAPS_SERVER_API_KEY)
3. Automatic real OpenStreetMap Nominatim bounded fallback when Google key is unset
   â€” NO hardcoded city defaults, NO fabricated blood banks, NO fake stock counts.
"""

from __future__ import annotations

import datetime as dt
import html
import math
import os
import uuid
from typing import Any

import folium
import requests
import streamlit as st
from streamlit_folium import st_folium

# ---------------------------------------------------------------------------
# Configuration & Constants
# ---------------------------------------------------------------------------
st.set_page_config(
    page_title="BloodLink AI â€” Smart Blood Bank & Emergency Donor Network",
    page_icon="ðŸ©¸",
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
            margin: 1.5rem auto 2.5rem auto;
            padding: 1.75rem 2rem 2.75rem 2rem !important;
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

        /* Header Bar */
        .bl-header {
            position: relative;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
            padding: 0.9rem 1.25rem;
            background:
                radial-gradient(ellipse 60% 120% at 50% 0%, rgba(220, 38, 38, 0.14) 0%, transparent 70%),
                #ffffff;
            border: 1px solid #fecaca;
            border-radius: 14px;
            box-shadow: 0 4px 18px rgba(220, 38, 38, 0.12);
            margin-bottom: 1rem;
        }
        .bl-brand {
            display: flex;
            align-items: center;
            gap: 12px;
        }
        .bl-logo {
            width: 38px;
            height: 38px;
            border-radius: 10px;
            background: linear-gradient(135deg, #dc2626 0%, #991b1b 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #ffffff !important;
            font-size: 1.1rem;
            box-shadow: 0 4px 12px rgba(220, 38, 38, 0.35);
        }
        .bl-title {
            font-family: 'Manrope', 'Inter', sans-serif;
            font-size: 1.18rem;
            font-weight: 800;
            color: #1f2937 !important;
            line-height: 1.15;
            margin: 0;
            letter-spacing: -0.02em;
        }
        .bl-title span { color: #dc2626 !important; }
        .bl-sub {
            font-size: 0.74rem;
            font-weight: 500;
            color: #4b5563 !important;
            margin: 2px 0 0;
        }
        .bl-source-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 12px;
            border-radius: 999px;
            font-size: 0.73rem;
            font-weight: 600;
            background: #ecfdf5;
            color: #047857 !important;
            border: 1px solid rgba(4, 120, 87, 0.22);
        }
        .bl-source-pill.osm {
            background: #fef2f2;
            color: #991b1b !important;
            border-color: #fecaca;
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

        /* 5. DONOR CIRCULAR LOGO — Soft Crimson Glow + Heartbeat Pulse Animation */
        .bl-donor-fab-preview {
            position: relative;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            margin: 0.15rem 0 0.65rem;
        }
        .bl-donor-fab-preview::before {
            content: "";
            position: absolute;
            width: 112px;
            height: 112px;
            border-radius: 50%;
            background: radial-gradient(circle, rgba(220, 38, 38, 0.25) 0%, transparent 70%);
            pointer-events: none;
        }
        .bl-donor-circle {
            position: relative;
            z-index: 1;
            width: 72px;
            height: 72px;
            border-radius: 50%;
            border: 3px solid #ffffff;
            background: linear-gradient(135deg, #dc2626 0%, #991b1b 100%);
            box-shadow: 0 8px 22px rgba(220, 38, 38, 0.38), 0 0 0 5px rgba(220, 38, 38, 0.14);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            color: #ffffff !important;
            font-family: 'Manrope', 'Inter', sans-serif;
            font-size: 0.58rem;
            font-weight: 800;
            letter-spacing: 0.12em;
            animation: bl-heartbeat 1.5s ease-in-out infinite;
        }
        .bl-donor-circle span {
            color: #ffffff !important;
        }
        .bl-donor-caption {
            font-size: 0.72rem;
            font-weight: 700;
            color: #dc2626 !important;
            margin-top: 4px;
        }

        @keyframes bl-heartbeat {
            0%, 100% { transform: scale(1); }
            50% { transform: scale(1.06); }
        }
        @media (prefers-reduced-motion: reduce) {
            .bl-donor-circle { animation: none !important; }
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
                padding: 1rem 0.9rem 2rem 0.9rem !important;
                border-radius: 16px;
            }
            .bl-header {
                padding: 0.75rem 0.9rem;
            }
            .bl-donor-circle {
                width: 62px;
                height: 62px;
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
def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def format_distance(km: float | None) -> str:
    if km is None or not math.isfinite(km):
        return "â€”"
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
# Worldwide Real Data Services (Backend API -> Google Places New -> OSM)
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

    # 1. BloodLink Express Backend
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

    # 2. Direct Google Geocoding API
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
                    city = next(
                        (c.get("long_name") for c in comps if "locality" in c.get("types", [])),
                        None,
                    )
                    country = next(
                        (c.get("long_name") for c in comps if "country" in c.get("types", [])),
                        None,
                    )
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

    # 3. OpenStreetMap Nominatim (real worldwide geocoding, no key required)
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
    """Resolve lat/lng to human-readable City, Country."""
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
                    comps = results[0].get("address_components") or []
                    city = next(
                        (c.get("long_name") for c in comps if "locality" in c.get("types", [])),
                        None,
                    )
                    country = next(
                        (c.get("long_name") for c in comps if "country" in c.get("types", [])),
                        None,
                    )
                    label = ", ".join(filter(None, [city, country]))
                    if label:
                        return label
        except Exception:
            pass

    try:
        r = requests.get(
            f"{NOMINATIM_BASE}/reverse",
            params={"lat": lat, "lon": lng, "format": "jsonv2", "zoom": 12},
            headers=NOMINATIM_HEADERS,
            timeout=8,
        )
        if r.ok:
            payload = _safe_json(r)
            addr = payload.get("address") if isinstance(payload, dict) else {}
            if isinstance(addr, dict):
                city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state")
                country = addr.get("country")
                label = ", ".join(filter(None, [city, country]))
                if label:
                    return label
    except Exception:
        pass
    return f"{lat:.4f}, {lng:.4f}"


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
    """Enrich top 25 facilities with real Google Routes API driving distance & ETA."""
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


def _discover_via_osm(lat: float, lng: float, radius_km: float) -> list[dict[str, Any]]:
    """Real worldwide OpenStreetMap Nominatim bounded search fallback."""
    lat_d = radius_km / 111.32
    lng_d = radius_km / (111.32 * max(0.2, math.cos(math.radians(lat))))
    viewbox = f"{lng - lng_d:.5f},{lat + lat_d:.5f},{lng + lng_d:.5f},{lat - lat_d:.5f}"

    results: dict[str, dict[str, Any]] = {}
    for term, forced_kind, limit in [
        ("blood bank", "blood_bank", 30),
        ("blood donation", "donation_center", 12),
        ("hospital", "hospital", 25),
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
    """Fetch real nearby blood banks and hospitals using best available live source."""
    # 1. BloodLink Express + PostgreSQL Backend (includes verified inventory!)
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

    # 2. Direct Google Places API (New) + Routes API
    if GOOGLE_SERVER_KEY:
        radii = [radius_km]
        if auto_expand:
            for step in (10, 25):
                if step > radius_km:
                    radii.append(step)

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
            blood_banks_found = sum(1 for v in by_id.values() if v["kind"] != "hospital")
            if blood_banks_found >= 3 or not auto_expand:
                break

        facilities = sorted(by_id.values(), key=lambda x: x["distanceKm"])
        used_routes = _enrich_google_routes(lat, lng, facilities)
        facilities.sort(
            key=lambda f: (
                0 if f["hasCompatibleVerifiedStock"] else 1,
                f["durationSeconds"] if f["durationSeconds"] is not None else float("inf"),
                f["distanceKm"],
            )
        )
        return {
            "facilities": facilities,
            "effectiveRadiusKm": effective_r,
            "requestedRadiusKm": radius_km,
            "expanded": effective_r > radius_km,
            "usedRoutesApi": used_routes,
            "source": "Google Places API (New)" + (" + Routes API" if used_routes else ""),
        }

    # 3. Live OpenStreetMap Nominatim fallback (real facilities, zero fake stock)
    radii = [radius_km]
    if auto_expand:
        for step in (10, 25):
            if step > radius_km:
                radii.append(step)

    effective_r = radius_km
    facilities = []
    for r_km in radii:
        effective_r = r_km
        facilities = _discover_via_osm(lat, lng, r_km)
        if sum(1 for f in facilities if f["kind"] != "hospital") >= 3 or not auto_expand:
            break

    return {
        "facilities": facilities,
        "effectiveRadiusKm": effective_r,
        "requestedRadiusKm": radius_km,
        "expanded": effective_r > radius_km,
        "usedRoutesApi": False,
        "source": "OpenStreetMap Nominatim (live fallback)",
    }


# ---------------------------------------------------------------------------
# Session State Initialization
# ---------------------------------------------------------------------------
def init_state() -> None:
    defaults: dict[str, Any] = {
        "active_page": "Dashboard",
        "center": None,
        "location_label": None,
        "location_source": None,
        "facilities": [],
        "effective_radius_km": 5,
        "expanded_from_km": None,
        "used_routes_api": False,
        "data_source": "Not loaded",
        "emergency_requests": [],
        "donations": [],
        "donor_profile": {
            "isRegistered": False,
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
        },
    }
    for key, val in defaults.items():
        if key not in st.session_state:
            st.session_state[key] = val

    # Support optional ?lat=...&lng=... URL params (e.g. from mobile GPS links)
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
        return f'<span class="bl-badge verified">âœ“ Verified stock{extra}</span>'
    if state == "unavailable":
        return '<span class="bl-badge unavailable">âš  Inventory unavailable</span>'
    return '<span class="bl-badge unreg">Not yet registered</span>'


def build_folium_map(
    center: tuple[float, float] | None,
    facilities: list[dict[str, Any]],
) -> folium.Map:
    map_center = center if center else (20.0, 0.0)
    zoom = 13 if center else 2

    m = folium.Map(
        location=map_center,
        zoom_start=zoom,
        tiles="CartoDB positron",
        control_scale=True,
    )

    if center:
        folium.Marker(
            location=center,
            tooltip="Selected location",
            icon=folium.DivIcon(
                html="""
                <div style="width:20px;height:20px;border-radius:50%;background:#1D6FE2;
                border:3px solid #FFFFFF;box-shadow:0 0 0 6px rgba(29,111,226,0.22);"></div>
                """,
                icon_size=(20, 20),
                icon_anchor=(10, 10),
            ),
        ).add_to(m)

    for fac in facilities:
        is_hospital = fac["kind"] == "hospital"
        has_verified = fac.get("hasCompatibleVerifiedStock", False)
        f_lat, f_lng = fac["coords"]["lat"], fac["coords"]["lng"]

        if is_hospital:
            icon_html = """
            <div style="width:28px;height:28px;border-radius:9px;background:#1D6FE2;
            border:2px solid #FFFFFF;box-shadow:0 4px 10px rgba(29,111,226,0.38);
            color:#FFFFFF;font-weight:800;font-size:14px;display:flex;align-items:center;
            justify-content:center;">H</div>
            """
            anchor = (14, 14)
        else:
            ring = "box-shadow:0 0 0 4px rgba(13,148,104,0.55),0 6px 12px rgba(217,35,50,0.4);" if has_verified else "box-shadow:0 5px 10px rgba(217,35,50,0.36);"
            icon_html = f"""
            <div style="width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);
            background:linear-gradient(145deg,#F03545,#A81421);border:2px solid #FFFFFF;{ring}
            display:flex;align-items:center;justify-content:center;">
                <span style="transform:rotate(45deg);color:#FFFFFF;font-weight:800;font-size:12px;">+</span>
            </div>
            """
            anchor = (13, 26)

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
        phone_html = (
            f"<div><b>Phone:</b> {html.escape(str(fac.get('phone')))}</div>" if fac.get("phone") else ""
        )
        dur_html = f" Â· {html.escape(str(fac.get('durationText')))}" if fac.get("durationText") else ""
        popup_html = f"""
        <div style="font-family:Inter,sans-serif;min-width:220px;max-width:270px;color:#17243A;">
            <div style="font-weight:800;font-size:13px;margin-bottom:4px;">{safe_name}</div>
            <div style="font-size:11px;color:#5B6B82;margin-bottom:6px;">{safe_addr}</div>
            <div style="font-size:11px;"><b>Distance:</b> {format_distance(fac.get('distanceKm'))}{dur_html}</div>
            {phone_html}
            <div style="font-size:11px;margin-top:3px;"><b>Stock:</b> {inv_label}</div>
            <a href="{dir_link}" target="_blank" rel="noopener"
               style="display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;
               background:#D92332;color:#FFFFFF;text-decoration:none;font-size:11px;font-weight:700;">
               Directions â†—
            </a>
        </div>
        """

        folium.Marker(
            location=(f_lat, f_lng),
            tooltip=f"{safe_name} ({format_distance(fac.get('distanceKm'))})",
            popup=folium.Popup(popup_html, max_width=290),
            icon=folium.DivIcon(html=icon_html, icon_size=(28, 28), icon_anchor=anchor),
        ).add_to(m)

    return m


def render_facility_card(
    fac: dict[str, Any],
    origin: tuple[float, float] | None,
    bg_filter: str | None = None,
) -> None:
    kind_badge = (
        '<span class="bl-badge blood">ðŸ©¸ Blood Bank</span>'
        if fac["kind"] == "blood_bank"
        else '<span class="bl-badge blood">ðŸ©¸ Donation Center</span>'
        if fac["kind"] == "donation_center"
        else '<span class="bl-badge hospital">ðŸ¥ Hospital</span>'
    )
    dur = f" Â· {html.escape(fac['durationText'])} drive" if fac.get("durationText") else ""
    drive_tag = " drive" if fac.get("distanceSource") == "routes_api" else " away"
    dist_badge = f'<span class="bl-badge dist">{format_distance(fac["distanceKm"])}{drive_tag}{dur}</span>'
    inv_badge = render_inventory_badge(
        fac["inventoryState"],
        fac.get("compatibleUnitsAvailable", 0),
        bg_filter,
    )
    safe_name = html.escape(str(fac.get("name") or "Medical Facility"))
    safe_addr = html.escape(str(fac.get("address") or "Address unavailable"))
    phone_val = fac.get("phone")
    phone_line = (
        f'<div>ðŸ“ž <a href="tel:{html.escape(str(phone_val), quote=True)}">{html.escape(str(phone_val))}</a></div>'
        if phone_val
        else '<div style="color:#7F8EA3;">ðŸ“ž Phone unavailable</div>'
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
        f'<div style="color:#7F8EA3;font-size:0.71rem;margin-top:2px;">Stock updated: {html.escape(_format_updated_at(fac.get("lastInventoryUpdatedAt")))}</div>'
        if fac.get("lastInventoryUpdatedAt")
        else ""
    )
    card_cls = "bl-card verified" if fac.get("hasCompatibleVerifiedStock") else "bl-card"
    st.markdown(
        f"""
        <div class="{card_cls}">
            <div>{kind_badge}{dist_badge}{inv_badge}</div>
            <div class="bl-card-title">{safe_name}</div>
            <div class="bl-card-meta">
                <div>ðŸ“ {safe_addr}</div>
                {phone_line}
                {updated_line}
            </div>
            <a class="bl-dir-btn" href="{dir_href}" target="_blank" rel="noopener">Directions â†—</a>
        </div>
        """,
        unsafe_allow_html=True,
    )


def submit_emergency_request(payload: dict[str, Any]) -> tuple[bool, str]:
    """Send emergency request to Express/PostgreSQL backend when available, else store in session."""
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
# Main App
# ---------------------------------------------------------------------------
def main() -> None:
    init_state()
    inject_styles()

    backend_health = check_backend_health()
    active_source_label = (
        "Google Places + PostgreSQL"
        if backend_health and backend_health.get("googleMapsServerKeyConfigured")
        else "Google Places API (New)"
        if GOOGLE_SERVER_KEY
        else "OpenStreetMap Live (no key)"
    )
    pill_cls = "bl-source-pill" if ("Google" in active_source_label) else "bl-source-pill osm"

    st.markdown(
        f"""
        <div class="bl-header">
            <div class="bl-brand">
                <div class="bl-logo">ðŸ©¸</div>
                <div>
                    <p class="bl-title">BloodLink <span>AI</span></p>
                    <p class="bl-sub">Smart Blood Bank &amp; Emergency Donor Network</p>
                </div>
            </div>
            <div class="{pill_cls}">â— {html.escape(active_source_label)}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    # Navigation bar featuring the prominent circular red DONOR button
    nav_cols = st.columns([1.2, 1.2, 1.4, 1.3, 1.1], vertical_alignment="center")
    with nav_cols[0]:
        if st.button("ðŸ—ºï¸ Dashboard", key="nav_dashboard", use_container_width=True, type="primary" if st.session_state.active_page == "Dashboard" else "secondary"):
            st.session_state.active_page = "Dashboard"
            st.rerun()
    with nav_cols[1]:
        if st.button("ðŸ¥ Blood Banks", key="nav_banks", use_container_width=True, type="primary" if st.session_state.active_page == "Blood Banks" else "secondary"):
            st.session_state.active_page = "Blood Banks"
            st.rerun()
    with nav_cols[2]:
        st.markdown(
            """
            <div class="bl-donor-fab-preview">
                <div class="bl-donor-circle">
                    <span style="font-size:1.35rem;line-height:1;">â¤ï¸</span>
                    <span>DONOR</span>
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
        if st.button("Open Donor", key="fab_donor_btn", use_container_width=True, type="primary" if st.session_state.active_page == "Donor" else "secondary"):
            st.session_state.active_page = "Donor"
            st.rerun()
    with nav_cols[3]:
        active_req_count = sum(1 for r in st.session_state.emergency_requests if r.get("status") == "Active")
        label = f"ðŸš¨ Emergency ({active_req_count})" if active_req_count else "ðŸš¨ Emergency"
        if st.button(label, key="nav_emergency", use_container_width=True, type="primary" if st.session_state.active_page == "Emergency" else "secondary"):
            st.session_state.active_page = "Emergency"
            st.rerun()
    with nav_cols[4]:
        if st.button("âš™ï¸ Status", key="nav_status", use_container_width=True, type="primary" if st.session_state.active_page == "Status" else "secondary"):
            st.session_state.active_page = "Status"
            st.rerun()

    page = st.session_state.active_page
    if page == "Dashboard":
        render_dashboard_page()
    elif page == "Blood Banks":
        render_blood_banks_page()
    elif page == "Donor":
        render_donor_page()
    elif page == "Emergency":
        render_emergency_page()
    else:
        render_status_page(backend_health)


def render_dashboard_page() -> None:
    st.markdown("#### Worldwide Location Search & Emergency Dispatch")

    s_col1, s_col2, s_col3, s_col4 = st.columns([3.4, 1.15, 1.15, 1.35])
    with s_col1:
        query = st.text_input(
            "Search",
            placeholder="Search any city, country, hospital, or address worldwide...",
            label_visibility="collapsed",
        )
    with s_col2:
        radius_km = st.selectbox(
            "Radius",
            options=[5, 10, 25, 50, 100],
            index=0,
            format_func=lambda r: f"Radius: {r} km",
            label_visibility="collapsed",
        )
    with s_col3:
        search_clicked = st.button("ðŸ” Search", use_container_width=True, type="primary")
    with s_col4:
        blood_filter = st.selectbox(
            "Blood group",
            options=["All groups", *BLOOD_GROUPS],
            index=0,
            label_visibility="collapsed",
        )

    selected_bg = None if blood_filter == "All groups" else blood_filter

    with st.expander("Or enter exact GPS coordinates manually", expanded=False):
        c1, c2, c3 = st.columns([1.2, 1.2, 1])
        lat_in = c1.number_input("Latitude", min_value=-90.0, max_value=90.0, value=0.0, format="%.5f")
        lng_in = c2.number_input("Longitude", min_value=-180.0, max_value=180.0, value=0.0, format="%.5f")
        if c3.button("Use Coordinates", use_container_width=True):
            st.session_state.center = (lat_in, lng_in)
            st.session_state.location_label = reverse_geocode_coords(lat_in, lng_in)
            st.rerun()

    if search_clicked and query.strip():
        with st.spinner("Locating place worldwide..."):
            geo = geocode_query(query)
        if not geo:
            st.error(f'Could not find "{query.strip()}". Try adding a city or country name.')
        else:
            st.session_state.center = (geo["lat"], geo["lng"])
            st.session_state.location_label = geo["label"]
            with st.spinner(f"Discovering blood banks & hospitals near {geo['label']}..."):
                result = discover_facilities(
                    geo["lat"], geo["lng"], radius_km, auto_expand=radius_km <= 10, blood_group=selected_bg
                )
            st.session_state.facilities = result["facilities"]
            st.session_state.effective_radius_km = result["effectiveRadiusKm"]
            st.session_state.expanded_from_km = result["requestedRadiusKm"] if result.get("expanded") else None
            st.session_state.used_routes_api = result.get("usedRoutesApi", False)
            st.session_state.data_source = result.get("source", "Live API")
    elif st.session_state.center is not None and search_clicked:
        lat, lng = st.session_state.center
        with st.spinner("Refreshing nearby facilities..."):
            result = discover_facilities(lat, lng, radius_km, auto_expand=radius_km <= 10, blood_group=selected_bg)
        st.session_state.facilities = result["facilities"]
        st.session_state.effective_radius_km = result["effectiveRadiusKm"]
        st.session_state.expanded_from_km = result["requestedRadiusKm"] if result.get("expanded") else None
        st.session_state.used_routes_api = result.get("usedRoutesApi", False)
        st.session_state.data_source = result.get("source", "Live API")

    facilities: list[dict[str, Any]] = st.session_state.facilities
    blood_banks = [f for f in facilities if f["kind"] != "hospital"]
    hospitals = [f for f in facilities if f["kind"] == "hospital"]
    verified_count = sum(1 for f in facilities if f["inventoryState"] == "verified")
    active_reqs = sum(1 for r in st.session_state.emergency_requests if r.get("status") == "Active")

    # KPI Row
    k1, k2, k3, k4 = st.columns(4)
    verified_display = str(verified_count) if verified_count else "â€”"
    verified_sub = "Live DB connected" if verified_count else "No live feed yet"
    donor_count = 1 if st.session_state.donor_profile.get("isRegistered") else 0
    donor_sub = "Active profile" if donor_count else "Join in Donor tab"

    k1.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val red">{len(blood_banks)}</div>'
        f'<div class="bl-kpi-label">Nearby Blood Banks</div>'
        f'<div class="bl-kpi-sub">+{len(hospitals)} hospitals mapped</div></div>',
        unsafe_allow_html=True,
    )
    k2.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val">{active_reqs}</div>'
        f'<div class="bl-kpi-label">Active Requests</div>'
        f'<div class="bl-kpi-sub">Emergency dispatch</div></div>',
        unsafe_allow_html=True,
    )
    k3.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val green">{verified_display}</div>'
        f'<div class="bl-kpi-label">Verified Stock Feeds</div>'
        f'<div class="bl-kpi-sub">{verified_sub}</div></div>',
        unsafe_allow_html=True,
    )
    k4.markdown(
        f'<div class="bl-kpi"><div class="bl-kpi-val">{donor_count}</div>'
        f'<div class="bl-kpi-label">Registered Donor</div>'
        f'<div class="bl-kpi-sub">{donor_sub}</div></div>',
        unsafe_allow_html=True,
    )

    if selected_bg and verified_count == 0:
        st.markdown(
            f'<div class="bl-notice">âš ï¸ No nearby registered blood banks have published verified '
            f'<strong>{html.escape(selected_bg)}</strong>-compatible stock yet. Real nearby blood banks '
            f'are shown below so you can call them directly.</div>',
            unsafe_allow_html=True,
        )

    if st.session_state.center is None:
        st.info(
            "Enter any city, country, hospital, or address in the search bar above (or expand GPS coordinates) "
            "to load real nearby blood banks and hospitals. No city is hardcoded."
        )

    category = st.radio(
        "Show on map",
        options=["All Facilities", "Blood Banks", "Hospitals", "Verified Stock Only"],
        horizontal=True,
        label_visibility="collapsed",
    )
    filtered = [
        f
        for f in facilities
        if (
            category == "All Facilities"
            or (category == "Blood Banks" and f["kind"] != "hospital")
            or (category == "Hospitals" and f["kind"] == "hospital")
            or (category == "Verified Stock Only" and f["inventoryState"] == "verified")
        )
    ]

    map_col, panel_col = st.columns([1.65, 1])
    with map_col:
        fmap = build_folium_map(st.session_state.center, filtered)
        st_folium(fmap, height=520, use_container_width=True, returned_objects=[])
        if st.session_state.location_label:
            exp_note = (
                f" (auto-expanded from {st.session_state.expanded_from_km} km)"
                if st.session_state.expanded_from_km
                else ""
            )
            st.caption(
                f"ðŸ“ **{st.session_state.location_label}** Â· Radius: **{st.session_state.effective_radius_km} km**"
                f"{exp_note} Â· Source: {st.session_state.data_source}"
            )

    with panel_col:
        st.markdown("#### Nearby Facilities")
        with st.expander("ðŸš¨ Request Blood Now", expanded=False):
            _render_quick_request_form(facilities)

        if not filtered:
            st.caption("No facilities match the current filter yet.")
        else:
            for fac in filtered[:18]:
                render_facility_card(fac, st.session_state.center, selected_bg)


def _render_quick_request_form(facilities: list[dict[str, Any]]) -> None:
    with st.form("quick_emergency_form", clear_on_submit=True):
        bg = st.selectbox("Required Blood Group", BLOOD_GROUPS, index=0)
        c1, c2 = st.columns(2)
        patient = c1.text_input("Patient Name / Case ID *")
        phone = c2.text_input("Contact Phone *")
        c3, c4 = st.columns(2)
        units = c3.number_input("Units Needed", min_value=1, max_value=50, value=2)
        urgency = c4.selectbox("Urgency", ["Critical", "Urgent", "Scheduled"])
        fac_names = ["(Enter manually)"] + [f["name"] for f in facilities[:25]]
        picked = st.selectbox("Nearby Hospital / Blood Bank", fac_names)
        manual_hosp = st.text_input("Or Hospital Name")
        notes = st.text_area("Notes (component, ward)", height=68)
        submitted = st.form_submit_button("Send Emergency Request", type="primary", use_container_width=True)

        if submitted:
            chosen = next((f for f in facilities if f["name"] == picked), None)
            hosp_name = chosen["name"] if chosen else manual_hosp.strip()
            if not patient.strip() or not phone.strip() or not hosp_name:
                st.error("Patient name, contact phone, and hospital name are required.")
            else:
                center = st.session_state.center
                lat = chosen["coords"]["lat"] if chosen else (center[0] if center else None)
                lng = chosen["coords"]["lng"] if chosen else (center[1] if center else None)
                _, msg = submit_emergency_request(
                    {
                        "patientName": patient.strip(),
                        "bloodGroup": bg,
                        "unitsNeeded": int(units),
                        "urgency": urgency,
                        "hospitalName": hosp_name,
                        "hospitalPlaceId": chosen.get("placeId") if chosen else None,
                        "locationText": chosen["address"] if chosen else (st.session_state.location_label or hosp_name),
                        "lat": lat,
                        "lng": lng,
                        "contactPhone": phone.strip(),
                        "notes": notes.strip(),
                    }
                )
                st.success(msg)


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
        else "Become a BloodLink AI Donor"
    )
    st.markdown(
        f"""
        <div class="bl-donor-hero">
            <span class="bl-badge blood">â¤ï¸ DONOR COMMAND CENTER</span>
            <h2>{hero_heading}</h2>
            <p>Register your blood group, consent to emergency alerts, verify whole-blood eligibility, and view real nearby donation centers.</p>
        </div>
        """,
        unsafe_allow_html=True,
    )

    left, right = st.columns([1.2, 0.8])
    with left:
        with st.form("donor_profile_form"):
            st.markdown("#### Donor Profile & Consent")
            current_bg = dp.get("bloodGroup", "O+")
            bg_index = BLOOD_GROUPS.index(current_bg) if current_bg in BLOOD_GROUPS else 0
            bg = st.selectbox("Your Blood Group", BLOOD_GROUPS, index=bg_index)
            c1, c2 = st.columns(2)
            full_name = c1.text_input("Full Name *", value=dp["fullName"])
            phone = c2.text_input("Phone Number *", value=dp["phone"])
            c3, c4 = st.columns(2)
            city = c3.text_input("City", value=dp["city"] or (st.session_state.location_label or ""))
            country = c4.text_input("Country", value=dp["country"])
            c5, c6 = st.columns(2)
            age = c5.number_input("Age (years)", min_value=16, max_value=80, value=int(dp["age"] or 25))
            weight = c6.number_input("Weight (kg)", min_value=30, max_value=250, value=int(dp["weightKg"] or 65))
            last_str = st.text_input("Last Donation Date (YYYY-MM-DD, optional)", value=dp["lastDonationDate"])
            avail = st.checkbox("Available for emergency matching", value=bool(dp["availableForEmergency"]))
            consent = st.checkbox("I consent to receive emergency blood notifications", value=bool(dp["consentNotifications"]))

            if st.form_submit_button("Save Donor Profile", type="primary"):
                if not full_name.strip() or not phone.strip():
                    st.error("Name and phone number are required.")
                else:
                    updated = {
                        "isRegistered": True,
                        "fullName": full_name.strip(),
                        "bloodGroup": bg,
                        "phone": phone.strip(),
                        "city": city.strip(),
                        "country": country.strip(),
                        "age": int(age),
                        "weightKg": int(weight),
                        "lastDonationDate": last_str.strip(),
                        "availableForEmergency": avail,
                        "consentNotifications": consent,
                    }
                    st.session_state.donor_profile = updated
                    if API_BASE_URL:
                        try:
                            center = st.session_state.center
                            requests.post(
                                f"{API_BASE_URL}/api/donors/register",
                                json={
                                    "fullName": updated["fullName"],
                                    "bloodGroup": bg,
                                    "phone": updated["phone"],
                                    "city": updated["city"] or None,
                                    "country": updated["country"] or None,
                                    "lat": center[0] if center else None,
                                    "lng": center[1] if center else None,
                                    "age": updated["age"],
                                    "weightKg": updated["weightKg"],
                                    "lastDonationDate": updated["lastDonationDate"] or None,
                                    "availableForEmergency": avail,
                                    "consentNotifications": consent,
                                },
                                timeout=8,
                            )
                        except Exception:
                            pass
                    st.success(f"Donor profile saved ({bg}).")

    with right:
        st.markdown("#### Quick Eligibility Check")
        healthy = st.checkbox("Feeling healthy and well-rested today", value=True)
        no_fever = st.checkbox("No fever, cold, or antibiotics (14 days)", value=True)
        no_tattoo = st.checkbox("No tattoo/piercing/surgery (6 months)", value=True)

        days_left = 0
        if dp["lastDonationDate"]:
            try:
                last_d = dt.date.fromisoformat(dp["lastDonationDate"])
                next_d = last_d + dt.timedelta(days=WHOLE_BLOOD_INTERVAL_DAYS)
                days_left = max(0, (next_d - dt.date.today()).days)
            except ValueError:
                days_left = 0

        eligible = 18 <= int(dp["age"]) <= 65 and int(dp["weightKg"]) >= 50 and healthy and no_fever and no_tattoo and days_left == 0
        if eligible:
            st.success("You appear eligible to donate! Final screening happens at the blood bank.")
        elif days_left > 0:
            st.warning(f"Recovery cooldown active: ~{days_left} day(s) remaining.")
        else:
            st.warning("Complete profile age (18â€“65), weight (â‰¥50 kg), and health checks.")

        compat_reqs = [
            r
            for r in st.session_state.emergency_requests
            if r.get("status") == "Active" and dp["bloodGroup"] in COMPATIBLE_DONORS.get(r["bloodGroup"], [])
        ]
        st.markdown(f"#### Compatible Active Requests ({len(compat_reqs)})")
        if not compat_reqs:
            st.caption(f"No active requests matching {dp['bloodGroup']} right now.")
        for req in compat_reqs:
            st.warning(f"**{req['bloodGroup']} ({req['unitsNeeded']}u)** â€” {req['hospitalName']} Â· {req['contactPhone']}")

    centers = [f for f in st.session_state.facilities if f["kind"] != "hospital"][:4]
    if centers:
        st.markdown("#### Nearby Blood Banks to Donate")
        cols = st.columns(2)
        for i, fac in enumerate(centers):
            with cols[i % 2]:
                render_facility_card(fac, st.session_state.center)


def render_emergency_page() -> None:
    st.markdown("### Emergency Blood Requests")
    with st.expander("âž• Create New Emergency Request", expanded=not st.session_state.emergency_requests):
        _render_quick_request_form(st.session_state.facilities)

    reqs = st.session_state.emergency_requests
    if not reqs:
        st.info("No emergency requests logged yet.")
        return

    for idx, req in enumerate(reqs):
        with st.container(border=True):
            c1, c2 = st.columns([3, 1])
            p_name = html.escape(str(req.get("patientName") or "Unknown patient"))
            b_group = html.escape(str(req.get("bloodGroup") or "â€”"))
            units_n = _safe_int(req.get("unitsNeeded"), 1)
            urg = html.escape(str(req.get("urgency") or "Urgent"))
            stat = html.escape(str(req.get("status") or "Active"))
            hosp = html.escape(str(req.get("hospitalName") or "Unspecified"))
            loc_t = html.escape(str(req.get("locationText") or ""))
            c_phone = html.escape(str(req.get("contactPhone") or "Unavailable"))
            c1.markdown(
                f"**{p_name}** Â· "
                f"<span class='bl-badge blood'>{b_group} Â· {units_n} unit(s)</span>"
                f"<span class='bl-badge unavailable'>{urg}</span>"
                f"<span class='bl-badge verified' style='margin-left:4px;'>{stat}</span>",
                unsafe_allow_html=True,
            )
            c1.caption(f"ðŸ“ {hosp} â€” {loc_t} Â· ðŸ“ž {c_phone}")
            if req.get("notes"):
                c1.write(str(req["notes"]))

            if req.get("status") == "Active":
                if c2.button("âœ“ Fulfilled", key=f"ful_{idx}", use_container_width=True):
                    st.session_state.emergency_requests[idx]["status"] = "Fulfilled"
                    st.rerun()
                if c2.button("Cancel", key=f"can_{idx}", use_container_width=True):
                    st.session_state.emergency_requests[idx]["status"] = "Cancelled"
                    st.rerun()


def render_status_page(backend_health: dict[str, Any] | None) -> None:
    st.markdown("### Deployment, APIs & Security Status")
    st.markdown(
        """
        This Streamlit app works immediately worldwide with real OpenStreetMap data, and
        automatically upgrades to **Google Places API (New)**, **Routes API**, and **PostgreSQL
        verified stock** when you add keys in Streamlit Cloud **Settings â†’ Secrets**.
        """
    )

    c1, c2, c3 = st.columns(3)
    c1.metric("Google Maps Server Key", "Configured" if GOOGLE_SERVER_KEY else "Not set (OSM active)")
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
        "Security note: API keys are read from server-side secrets/env vars only and never exposed "
        "in client JavaScript. Google Places responses are cached briefly in memory only."
    )


if __name__ == "__main__":
    main()
