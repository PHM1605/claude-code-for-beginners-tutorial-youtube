"""FastAPI app exposing current weather for a city via Nominatim + OpenWeather."""

import os

import requests
from fastapi import FastAPI, HTTPException

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
OPENWEATHER_URL = "https://api.openweathermap.org/data/2.5/weather"

app = FastAPI(title="Weather API")


def geocode(city: str) -> tuple[float, float, str]:
    response = requests.get(
        NOMINATIM_URL,
        params={"q": city, "format": "json", "limit": 1},
        headers={"User-Agent": "weather-api-script/1.0"},
        timeout=10,
    )
    response.raise_for_status()
    results = response.json()
    if not results:
        raise ValueError(f"Could not find location: {city}")

    result = results[0]
    return float(result["lat"]), float(result["lon"]), result["display_name"]


def get_weather(lat: float, lon: float, api_key: str) -> dict:
    response = requests.get(
        OPENWEATHER_URL,
        params={
            "lat": lat,
            "lon": lon,
            "appid": api_key,
            "units": "metric",
        },
        timeout=10,
    )
    response.raise_for_status()
    return response.json()


@app.get("/weather/{city}")
def read_weather(city: str) -> dict:
    api_key = os.environ.get("OPENWEATHER_API_KEY")
    if not api_key:
        raise HTTPException(status_code=500, detail="OPENWEATHER_API_KEY environment variable is not set")

    try:
        lat, lon, display_name = geocode(city)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except requests.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Geocoding request failed: {e}")

    try:
        weather = get_weather(lat, lon, api_key)
    except requests.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Weather request failed: {e}")

    return {
        "city": display_name,
        "coordinates": {"lat": lat, "lon": lon},
        "temperature_celsius": weather["main"]["temp"],
        "conditions": weather["weather"][0]["description"],
    }
