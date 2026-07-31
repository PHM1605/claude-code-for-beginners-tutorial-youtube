#!/usr/bin/env python3
"""Look up current weather for a city using Nominatim + OpenWeather."""

import os
import sys

import requests

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
OPENWEATHER_URL = "https://api.openweathermap.org/data/2.5/weather"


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


def main() -> None:
    if len(sys.argv) != 2:
        print(f"Usage: {sys.argv[0]} <city name>", file=sys.stderr)
        sys.exit(1)

    city = sys.argv[1]

    api_key = os.environ.get("OPENWEATHER_API_KEY")
    if not api_key:
        print("Error: OPENWEATHER_API_KEY environment variable is not set", file=sys.stderr)
        sys.exit(1)

    try:
        lat, lon, display_name = geocode(city)
        weather = get_weather(lat, lon, api_key)
    except (requests.RequestException, ValueError) as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)

    temperature = weather["main"]["temp"]
    conditions = weather["weather"][0]["description"]

    print(f"City: {display_name}")
    print(f"Coordinates: {lat}, {lon}")
    print(f"Temperature: {temperature}°C")
    print(f"Conditions: {conditions}")


if __name__ == "__main__":
    main()
