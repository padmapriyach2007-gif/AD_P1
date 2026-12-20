"""BloodLink AI — Smart Blood Bank & Emergency Donor Network (Streamlit App).

Worldwide deployment-ready Streamlit entrypoint supporting:
1. Optional BloodLink Express + PostgreSQL backend (via API_BASE_URL secret/env)
2. Real Google Places API (New), Routes API & Geocoding (via GOOGLE_MAPS_SERVER_API_KEY)
3. Automatic real OpenStreetMap Nominatim bounded fallback when Google key is unset
   — NO hardcoded city defaults, NO fabricated blood banks, NO fake stock counts.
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
    page_title="BloodLink AI — Smart Blood Bank & Emergency Donor Network",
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
# Brand Styling (White / Deep Red #D92332 / Dark Navy #17243A / Soft Grey)
# ---------------------------------------------------------------------------
def inject_styles() -> None:
    st.markdown(
        """
        <style>
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap');

        html, body, [class*="css"] {
            font-family: 'Inter', system-ui, -apple-system, sans-serif;
            color: #172337;
        }

        /* Elegant Blood Donation Gradient Backdrop */
        .stApp {
            background:
                radial-gradient(ellipse 68% 52% at 8% 8%, rgba(220, 20, 60, 0.08) 0%, transparent 60%),
                radial-gradient(ellipse 56% 46% at 92% 14%, rgba(255, 77, 109, 0.11) 0%, transparent 58%),
                radial-gradient(ellipse 62% 52% at 84% 88%, rgba(139, 0, 0, 0.065) 0%, transparent 60%),
                radial-gradient(ellipse 54% 44% at 14% 86%, rgba(255, 192, 203, 0.2) 0%, transparent 62%),
                linear-gradient(145deg, #FFF0F2 0%, #FFE0E5 42%, #FFF7F8 72%, #FFFFFF 100%) !important;
            background-attachment: fixed !important;
        }

        /* Ambient non-interactive floating cells & flowing waves */
        .bl-bg-layer {
            position: fixed;
            inset: 0;
            z-index: 0;
            pointer-events: none;
            overflow: hidden;
        }
        .bl-bg-aurora {
            position: absolute;
            inset: -12%;
            background:
                radial-gradient(circle at 24% 28%, rgba(255, 77, 109, 0.11), transparent 36%),
                radial-gradient(circle at 78% 66%, rgba(220, 20, 60, 0.09), transparent 38%),
                radial-gradient(circle at 52% 12%, rgba(139, 0, 0, 0.05), transparent 32%);
            filter: blur(30px);
            animation: bl-aurora-shift 20s ease-in-out infinite alternate;
        }
        .bl-bg-wave-top {
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 210px;
        }
        .bl-bg-wave-bot {
            position: absolute;
            bottom: 0;
            left: 0;
            width: 100%;
            height: 165px;
        }
        .bl-bg-float {
            position: absolute;
            will-change: transform;
        }
        .bl-f1 { width: 42px; top: 14%; left: 3%; animation: bl-float-a 12s ease-in-out infinite; }
        .bl-f2 { width: 64px; top: 22%; right: 4%; animation: bl-float-b 15s ease-in-out infinite; }
        .bl-f3 { width: 54px; bottom: 18%; left: 6%; animation: bl-float-b 17s ease-in-out infinite reverse; }
        .bl-f4 { width: 34px; bottom: 22%; right: 8%; animation: bl-float-a 13s ease-in-out infinite reverse; }
        .bl-f5 { width: 46px; top: 56%; left: 48%; opacity: 0.65; animation: bl-float-a 19s ease-in-out infinite; }

        @keyframes bl-aurora-shift {
            0% { transform: translate3d(-2%, -1%, 0) scale(1); }
            100% { transform: translate3d(2%, 2%, 0) scale(1.06); }
        }
        @keyframes bl-float-a {
            0%, 100% { transform: translateY(0px) rotate(0deg); }
            50% { transform: translateY(-13px) rotate(4deg); }
        }
        @keyframes bl-float-b {
            0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
            50% { transform: translate3d(9px, -11px, 0) scale(1.04); }
        }
        @media (prefers-reduced-motion: reduce) {
            .bl-bg-aurora, .bl-bg-float { animation: none !important; }
        }

        [data-testid="stHeader"] {
            background: rgba(255, 240, 242, 0.55) !important;
            backdrop-filter: blur(10px);
        }
        .block-container {
            position: relative;
            z-index: 2;
            padding-top: 1.25rem;
            padding-bottom: 5.5rem;
            max-width: 1320px;
        }

        /* Translucent Glass Top Header */
        .bl-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
            padding: 0.8rem 1.2rem;
            background: rgba(255, 255, 255, 0.84);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid rgba(220, 20, 60, 0.16);
            border-radius: 20px;
            box-shadow: 0 10px 28px rgba(139, 0, 0, 0.08), 0 2px 6px rgba(23, 35, 55, 0.04);
            margin-bottom: 1rem;
        }
        .bl-brand {
            display: flex;
            align-items: center;
            gap: 11px;
        }
        .bl-logo {
            width: 40px;
            height: 40px;
            border-radius: 13px;
            background: linear-gradient(145deg, #FF4D6D 0%, #DC143C 52%, #8B0000 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #FFFFFF;
            font-size: 1.2rem;
            box-shadow: 0 8px 18px rgba(220, 20, 60, 0.34);
        }
        .bl-title {
            font-family: 'Plus Jakarta Sans', sans-serif;
            font-size: 1.2rem;
            font-weight: 800;
            color: #172337;
            line-height: 1.1;
            margin: 0;
        }
        .bl-title span { color: #DC143C; }
        .bl-sub {
            font-size: 0.74rem;
            color: #566379;
            margin: 2px 0 0;
        }
        .bl-source-pill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            padding: 5px 12px;
            border-radius: 999px;
            font-size: 0.74rem;
            font-weight: 600;
            background: rgba(230, 247, 241, 0.92);
            color: #0D9468;
            border: 1px solid rgba(13, 148, 104, 0.24);
        }
        .bl-source-pill.osm {
            background: rgba(255, 240, 242, 0.92);
            color: #8B0000;
            border-color: rgba(220, 20, 60, 0.22);
        }

        /* Glass KPI Stat Cards */
        .bl-kpi {
            background: rgba(255, 255, 255, 0.82);
            backdrop-filter: blur(14px);
            -webkit-backdrop-filter: blur(14px);
            border: 1px solid rgba(220, 20, 60, 0.14);
            border-radius: 18px;
            padding: 0.95rem 1.05rem;
            box-shadow: 0 8px 22px rgba(139, 0, 0, 0.065), 0 2px 5px rgba(23, 35, 55, 0.03);
            height: 100%;
        }
        .bl-kpi-val {
            font-family: 'Plus Jakarta Sans', sans-serif;
            font-size: 1.48rem;
            font-weight: 800;
            color: #172337;
            line-height: 1.15;
        }
        .bl-kpi-val.red { color: #DC143C; }
        .bl-kpi-val.green { color: #0D9468; }
        .bl-kpi-label {
            font-size: 0.76rem;
            font-weight: 600;
            color: #566379;
            margin-top: 2px;
        }
        .bl-kpi-sub {
            font-size: 0.68rem;
            color: #78849A;
            margin-top: 2px;
        }

        /* Glass Facility Cards */
        .bl-card {
            background: rgba(255, 255, 255, 0.86);
            backdrop-filter: blur(14px);
            -webkit-backdrop-filter: blur(14px);
            border: 1px solid rgba(220, 20, 60, 0.14);
            border-radius: 18px;
            padding: 1rem 1.05rem;
            margin-bottom: 0.72rem;
            box-shadow: 0 8px 22px rgba(139, 0, 0, 0.06), 0 2px 4px rgba(23, 35, 55, 0.03);
            transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
        }
        .bl-card:hover {
            transform: translateY(-1px);
            border-color: rgba(220, 20, 60, 0.3);
            box-shadow: 0 12px 28px rgba(139, 0, 0, 0.1);
        }
        .bl-card.verified {
            border-color: rgba(13, 148, 104, 0.45);
            background: rgba(246, 254, 250, 0.92);
        }
        .bl-badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 999px;
            font-size: 0.68rem;
            font-weight: 700;
            margin-right: 5px;
            margin-bottom: 4px;
        }
        .bl-badge.blood { background: #FFEDF1; color: #DC143C; }
        .bl-badge.hospital { background: #E8F1FD; color: #1D6FE2; }
        .bl-badge.dist { background: #FFF2F4; color: #172337; }
        .bl-badge.verified { background: #E6F7F1; color: #0D9468; }
        .bl-badge.unavailable { background: #FEF5E7; color: #C87B0A; }
        .bl-badge.unreg { background: #F6F1F3; color: #566379; }
        .bl-card-title {
            font-family: 'Plus Jakarta Sans', sans-serif;
            font-size: 0.96rem;
            font-weight: 700;
            color: #172337;
            margin: 2px 0 4px;
        }
        .bl-card-meta {
            font-size: 0.79rem;
            color: #566379;
            line-height: 1.4;
        }
        .bl-dir-btn {
            display: inline-block;
            margin-top: 8px;
            padding: 5px 13px;
            border-radius: 999px;
            background: linear-gradient(135deg, #FF4D6D 0%, #DC143C 55%, #8B0000 100%);
            color: #FFFFFF !important;
            text-decoration: none !important;
            font-size: 0.75rem;
            font-weight: 600;
            box-shadow: 0 5px 14px rgba(220, 20, 60, 0.28);
        }
        .bl-dir-btn:hover { opacity: 0.92; }

        /* Signature Donor Hero */
        .bl-donor-hero {
            background: linear-gradient(135deg, #172337 0%, #5C1020 55%, #DC143C 100%);
            color: #FFFFFF;
            border-radius: 22px;
            padding: 1.5rem 1.7rem;
            margin-bottom: 1rem;
            box-shadow: 0 18px 38px rgba(139, 0, 0, 0.22);
        }
        .bl-donor-hero h2 {
            color: #FFFFFF;
            margin: 0.25rem 0 0.35rem;
            font-family: 'Plus Jakarta Sans', sans-serif;
        }
        .bl-donor-hero p {
            color: rgba(255, 255, 255, 0.86);
            margin: 0;
            font-size: 0.88rem;
        }

        /* Notice Banner */
        .bl-notice {
            background: rgba(255, 245, 231, 0.92);
            border: 1px solid rgba(200, 123, 10, 0.28);
            color: #7D4E08;
            border-radius: 14px;
            padding: 0.72rem 0.95rem;
            font-size: 0.8rem;
            margin: 0.5rem 0 0.85rem;
            box-shadow: 0 4px 14px rgba(139, 0, 0, 0.05);
        }

        /* Circular Elevated DONOR Button */
        .bl-donor-fab-preview {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            margin: 0.25rem 0 0.9rem;
        }
        .bl-donor-circle {
            width: 80px;
            height: 80px;
            border-radius: 50%;
            border: 4px solid #FFFFFF;
            background: linear-gradient(145deg, #FF4D6D 0%, #DC143C 48%, #8B0000 100%);
            box-shadow: 0 14px 30px rgba(220, 20, 60, 0.45), 0 5px 12px rgba(139, 0, 0, 0.28);
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            color: #FFFFFF;
            font-family: 'Plus Jakarta Sans', sans-serif;
            font-size: 0.62rem;
            font-weight: 800;
            letter-spacing: 0.1em;
        }
        .bl-donor-caption {
            font-size: 0.72rem;
            font-weight: 800;
            color: #DC143C;
            margin-top: 4px;
        }

        /* Glass Surfaces for Streamlit Forms, Expanders, Containers, Inputs */
        [data-testid="stForm"],
        [data-testid="stExpander"],
        [data-testid="stVerticalBlockBorderWrapper"] {
            background: rgba(255, 255, 255, 0.84) !important;
            backdrop-filter: blur(14px);
            -webkit-backdrop-filter: blur(14px);
            border: 1px solid rgba(220, 20, 60, 0.14) !important;
            border-radius: 18px !important;
            box-shadow: 0 8px 24px rgba(139, 0, 0, 0.06) !important;
        }
        [data-testid="stTextInput"] input,
        [data-testid="stNumberInput"] input,
        [data-testid="stTextArea"] textarea,
        [data-testid="stSelectbox"] div[data-baseweb="select"] > div {
            background: rgba(255, 255, 255, 0.94) !important;
            border-color: rgba(220, 20, 60, 0.18) !important;
            border-radius: 12px !important;
            color: #172337 !important;
        }
        [data-testid="stMetric"] {
            background: rgba(255, 255, 255, 0.84);
            border: 1px solid rgba(220, 20, 60, 0.14);
            border-radius: 16px;
            padding: 0.8rem 1rem;
            box-shadow: 0 6px 18px rgba(139, 0, 0, 0.06);
        }
        iframe[title*="streamlit_folium"] {
            border-radius: 18px !important;
            border: 1px solid rgba(220, 20, 60, 0.18) !important;
            box-shadow: 0 12px 30px rgba(139, 0, 0, 0.09) !important;
        }
        div.stButton > button[kind="primary"] {
            background: linear-gradient(135deg, #FF4D6D 0%, #DC143C 52%, #8B0000 100%) !important;
            border-color: #DC143C !important;
            color: #FFFFFF !important;
            border-radius: 999px !important;
            font-weight: 700 !important;
            box-shadow: 0 6px 16px rgba(220, 20, 60, 0.28) !important;
        }
        div.stButton > button[kind="primary"]:hover {
            opacity: 0.94;
            box-shadow: 0 10px 22px rgba(220, 20, 60, 0.36) !important;
        }
        div.stButton > button[kind="secondary"] {
            background: rgba(255, 255, 255, 0.86) !important;
            border: 1px solid rgba(220, 20, 60, 0.18) !important;
            color: #172337 !important;
            border-radius: 999px !important;
            font-weight: 600 !important;
            box-shadow: 0 3px 10px rgba(139, 0, 0, 0.05) !important;
        }
        div.stButton > button[kind="secondary"]:hover {
            border-color: #DC143C !important;
            color: #DC143C !important;
            background: rgba(255, 240, 242, 0.95) !important;
        }
        </style>

        <!-- Ambient Blood-Drop, RBC & Flowing Liquid Wave Layer -->
        <div class="bl-bg-layer" aria-hidden="true">
            <div class="bl-bg-aurora"></div>
            <svg class="bl-bg-wave-top" viewBox="0 0 1440 280" preserveAspectRatio="none" fill="none">
                <path d="M0,115 C240,190 470,18 780,88 C1080,158 1260,34 1440,76 L1440,0 L0,0 Z"
                      fill="url(#bl-st-w1)"/>
                <path d="M0,56 C320,132 580,6 890,66 C1170,122 1320,26 1440,48 L1440,0 L0,0 Z"
                      fill="url(#bl-st-w2)"/>
                <defs>
                    <linearGradient id="bl-st-w1" x1="0" y1="0" x2="1440" y2="180" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stop-color="#DC143C" stop-opacity="0.06"/>
                        <stop offset="52%" stop-color="#FF4D6D" stop-opacity="0.085"/>
                        <stop offset="100%" stop-color="#8B0000" stop-opacity="0.045"/>
                    </linearGradient>
                    <linearGradient id="bl-st-w2" x1="1440" y1="0" x2="0" y2="130" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stop-color="#DC143C" stop-opacity="0.05"/>
                        <stop offset="100%" stop-color="#FFE0E5" stop-opacity="0.22"/>
                    </linearGradient>
                </defs>
            </svg>
            <svg class="bl-bg-wave-bot" viewBox="0 0 1440 220" preserveAspectRatio="none" fill="none">
                <path d="M0,140 C260,64 520,196 820,124 C1100,56 1280,158 1440,112 L1440,220 L0,220 Z"
                      fill="url(#bl-st-w3)"/>
                <defs>
                    <linearGradient id="bl-st-w3" x1="0" y1="220" x2="1440" y2="70" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stop-color="#8B0000" stop-opacity="0.055"/>
                        <stop offset="55%" stop-color="#FF4D6D" stop-opacity="0.08"/>
                        <stop offset="100%" stop-color="#DC143C" stop-opacity="0.04"/>
                    </linearGradient>
                </defs>
            </svg>
            <svg class="bl-bg-float bl-f1" viewBox="0 0 48 60" fill="none">
                <path d="M24 3 C24 3 5 24 5 37 C5 47.5 13.5 56 24 56 C34.5 56 43 47.5 43 37 C43 24 24 3 24 3 Z"
                      fill="#DC143C" fill-opacity="0.075" stroke="#DC143C" stroke-opacity="0.15" stroke-width="1.5"/>
                <ellipse cx="17" cy="31" rx="3" ry="6" transform="rotate(24 17 31)" fill="#FFFFFF" fill-opacity="0.45"/>
            </svg>
            <svg class="bl-bg-float bl-f2" viewBox="0 0 64 64" fill="none">
                <circle cx="32" cy="32" r="25" fill="#FF4D6D" fill-opacity="0.08" stroke="#DC143C" stroke-opacity="0.14" stroke-width="1.5"/>
                <circle cx="32" cy="32" r="13" fill="#8B0000" fill-opacity="0.06"/>
                <circle cx="32" cy="32" r="7" fill="#FFFFFF" fill-opacity="0.3"/>
            </svg>
            <svg class="bl-bg-float bl-f3" viewBox="0 0 64 64" fill="none">
                <ellipse cx="32" cy="32" rx="25" ry="19" transform="rotate(-18 32 32)" fill="#DC143C" fill-opacity="0.065" stroke="#FF4D6D" stroke-opacity="0.16" stroke-width="1.5"/>
                <ellipse cx="32" cy="32" rx="12" ry="8" transform="rotate(-18 32 32)" fill="#8B0000" fill-opacity="0.05"/>
            </svg>
            <svg class="bl-bg-float bl-f4" viewBox="0 0 48 60" fill="none">
                <path d="M24 3 C24 3 6 24 6 37 C6 47 14 55 24 55 C34 55 42 47 42 37 C42 24 24 3 24 3 Z"
                      fill="#FF4D6D" fill-opacity="0.085" stroke="#8B0000" stroke-opacity="0.12" stroke-width="1.4"/>
            </svg>
            <svg class="bl-bg-float bl-f5" viewBox="0 0 64 64" fill="none">
                <circle cx="32" cy="32" r="21" fill="#8B0000" fill-opacity="0.05" stroke="#DC143C" stroke-opacity="0.12" stroke-width="1.4"/>
                <circle cx="32" cy="32" r="10" fill="#FF4D6D" fill-opacity="0.06"/>
            </svg>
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
        return f'<span class="bl-badge verified">✓ Verified stock{extra}</span>'
    if state == "unavailable":
        return '<span class="bl-badge unavailable">⚠ Inventory unavailable</span>'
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
        dur_html = f" · {html.escape(str(fac.get('durationText')))}" if fac.get("durationText") else ""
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
               Directions ↗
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
        '<span class="bl-badge blood">🩸 Blood Bank</span>'
        if fac["kind"] == "blood_bank"
        else '<span class="bl-badge blood">🩸 Donation Center</span>'
        if fac["kind"] == "donation_center"
        else '<span class="bl-badge hospital">🏥 Hospital</span>'
    )
    dur = f" · {html.escape(fac['durationText'])} drive" if fac.get("durationText") else ""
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
        f'<div>📞 <a href="tel:{html.escape(str(phone_val), quote=True)}">{html.escape(str(phone_val))}</a></div>'
        if phone_val
        else '<div style="color:#7F8EA3;">📞 Phone unavailable</div>'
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
                <div class="bl-logo">🩸</div>
                <div>
                    <p class="bl-title">BloodLink <span>AI</span></p>
                    <p class="bl-sub">Smart Blood Bank &amp; Emergency Donor Network</p>
                </div>
            </div>
            <div class="{pill_cls}">● {html.escape(active_source_label)}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    # Navigation bar featuring the prominent circular red DONOR button
    nav_cols = st.columns([1.2, 1.2, 1.4, 1.3, 1.1], vertical_alignment="center")
    with nav_cols[0]:
        if st.button("🗺️ Dashboard", key="nav_dashboard", use_container_width=True, type="primary" if st.session_state.active_page == "Dashboard" else "secondary"):
            st.session_state.active_page = "Dashboard"
            st.rerun()
    with nav_cols[1]:
        if st.button("🏥 Blood Banks", key="nav_banks", use_container_width=True, type="primary" if st.session_state.active_page == "Blood Banks" else "secondary"):
            st.session_state.active_page = "Blood Banks"
            st.rerun()
    with nav_cols[2]:
        st.markdown(
            """
            <div class="bl-donor-fab-preview">
                <div class="bl-donor-circle">
                    <span style="font-size:1.35rem;line-height:1;">❤️</span>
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
        label = f"🚨 Emergency ({active_req_count})" if active_req_count else "🚨 Emergency"
        if st.button(label, key="nav_emergency", use_container_width=True, type="primary" if st.session_state.active_page == "Emergency" else "secondary"):
            st.session_state.active_page = "Emergency"
            st.rerun()
    with nav_cols[4]:
        if st.button("⚙️ Status", key="nav_status", use_container_width=True, type="primary" if st.session_state.active_page == "Status" else "secondary"):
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
        search_clicked = st.button("🔍 Search", use_container_width=True, type="primary")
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
    verified_display = str(verified_count) if verified_count else "—"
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
            f'<div class="bl-notice">⚠️ No nearby registered blood banks have published verified '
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
                f"📍 **{st.session_state.location_label}** · Radius: **{st.session_state.effective_radius_km} km**"
                f"{exp_note} · Source: {st.session_state.data_source}"
            )

    with panel_col:
        st.markdown("#### Nearby Facilities")
        with st.expander("🚨 Request Blood Now", expanded=False):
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
            <span class="bl-badge blood">❤️ DONOR COMMAND CENTER</span>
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
            st.warning("Complete profile age (18–65), weight (≥50 kg), and health checks.")

        compat_reqs = [
            r
            for r in st.session_state.emergency_requests
            if r.get("status") == "Active" and dp["bloodGroup"] in COMPATIBLE_DONORS.get(r["bloodGroup"], [])
        ]
        st.markdown(f"#### Compatible Active Requests ({len(compat_reqs)})")
        if not compat_reqs:
            st.caption(f"No active requests matching {dp['bloodGroup']} right now.")
        for req in compat_reqs:
            st.warning(f"**{req['bloodGroup']} ({req['unitsNeeded']}u)** — {req['hospitalName']} · {req['contactPhone']}")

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
        This Streamlit app works immediately worldwide with real OpenStreetMap data, and
        automatically upgrades to **Google Places API (New)**, **Routes API**, and **PostgreSQL
        verified stock** when you add keys in Streamlit Cloud **Settings → Secrets**.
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
