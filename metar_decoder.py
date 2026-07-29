"""Decode raw METAR text into plain-English weather descriptions."""
import re

COMPASS_POINTS = [
    "north", "north-northeast", "northeast", "east-northeast",
    "east", "east-southeast", "southeast", "south-southeast",
    "south", "south-southwest", "southwest", "west-southwest",
    "west", "west-northwest", "northwest", "north-northwest",
]

WEATHER_INTENSITY = {
    "-": "light",
    "+": "heavy",
    "VC": "nearby",
}

WEATHER_DESCRIPTOR = {
    "MI": "shallow",
    "PR": "partial",
    "BC": "patchy",
    "DR": "low drifting",
    "BL": "blowing",
    "SH": "showers of",
    "TS": "thunderstorm with",
    "FZ": "freezing",
}

WEATHER_PHENOMENON = {
    "RA": "rain",
    "SN": "snow",
    "SG": "snow grains",
    "PL": "ice pellets",
    "GR": "hail",
    "GS": "small hail/snow pellets",
    "IC": "ice crystals",
    "UP": "unknown precipitation",
    "BR": "mist",
    "FG": "fog",
    "FU": "smoke",
    "VA": "volcanic ash",
    "DU": "widespread dust",
    "SA": "sand",
    "HZ": "haze",
    "PY": "spray",
    "PO": "dust/sand whirls",
    "SQ": "squalls",
    "FC": "funnel cloud (tornado/waterspout)",
    "SS": "sandstorm",
    "DS": "duststorm",
}

SKY_COVER = {
    "SKC": "clear skies",
    "CLR": "clear skies",
    "NCD": "no clouds detected",
    "NSC": "no significant clouds",
    "FEW": "a few clouds",
    "SCT": "scattered clouds",
    "BKN": "mostly cloudy (broken clouds)",
    "OVC": "overcast",
    "VV": "sky obscured",
}

SKY_SUMMARY = {
    "SKC": "Clear skies",
    "CLR": "Clear skies",
    "NCD": "Clear skies",
    "NSC": "Clear skies",
    "FEW": "Mostly clear",
    "SCT": "Partly cloudy",
    "BKN": "Mostly cloudy",
    "OVC": "Overcast",
    "VV": "Sky obscured",
}

WEATHER_TOKEN_RE = re.compile(
    r"^(?P<intensity>-|\+|VC)?"
    r"(?P<descriptor>MI|PR|BC|DR|BL|SH|TS|FZ)?"
    r"(?P<phenomena>(?:RA|SN|SG|PL|GR|GS|IC|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS){1,4})$"
)

WIND_RE = re.compile(r"^(?P<dir>\d{3}|VRB)(?P<speed>\d{2,3})(G(?P<gust>\d{2,3}))?(?P<unit>KT|MPS)$")
VIS_SM_RE = re.compile(r"^(?P<val>M|P)?(?P<num>\d+)SM$")
VIS_FRAC_RE = re.compile(r"^(?P<val>M|P)?(?P<num>\d+)/(?P<den>\d+)SM$")
VIS_M_RE = re.compile(r"^\d{4}$")
SKY_RE = re.compile(r"^(?P<cover>SKC|CLR|NCD|NSC|FEW|SCT|BKN|OVC|VV)(?P<height>\d{3})?(?P<type>CB|TCU)?$")
TEMP_RE = re.compile(r"^(?P<temp>M?\d{2})/(?P<dew>M?\d{2})?$")
ALTIM_IN_RE = re.compile(r"^A(?P<val>\d{4})$")
ALTIM_HPA_RE = re.compile(r"^Q(?P<val>\d{4})$")
STATION_RE = re.compile(r"^[A-Z]{4}$")
TIME_RE = re.compile(r"^(?P<day>\d{2})(?P<hour>\d{2})(?P<min>\d{2})Z$")


def _parse_temp_value(raw):
    if raw is None:
        return None
    negative = raw.startswith("M")
    value = int(raw[1:] if negative else raw)
    return -value if negative else value


def _c_to_f(celsius):
    return round(celsius * 9 / 5 + 32)


def _degrees_to_compass(deg):
    idx = int((deg / 22.5) + 0.5) % 16
    return COMPASS_POINTS[idx]


def _mps_to_mph(mps):
    return round(mps * 2.23694)


def _kt_to_mph(kt):
    return round(kt * 1.15078)


def decode_metar(raw_text):
    """Parse a raw METAR string and return a dict describing the weather in plain English."""
    raw_text = raw_text.strip()
    tokens = raw_text.split()

    station = None
    obs_time = None
    automated = False
    calm_wind = False
    wind = None
    visibility = None
    cavok = False
    weather = []
    sky_layers = []
    temp_c = None
    dew_c = None
    altimeter_inhg = None
    altimeter_hpa = None
    remarks = None

    i = 0
    n = len(tokens)
    while i < n:
        tok = tokens[i]

        if tok in ("METAR", "SPECI", "COR"):
            i += 1
            continue

        if tok == "AUTO":
            automated = True
            i += 1
            continue

        if tok == "RMK":
            remarks = " ".join(tokens[i + 1:])
            break

        if station is None and STATION_RE.match(tok):
            station = tok
            i += 1
            continue

        if obs_time is None and TIME_RE.match(tok):
            obs_time = tok
            i += 1
            continue

        m = WIND_RE.match(tok)
        if m:
            speed = int(m.group("speed"))
            gust = int(m.group("gust")) if m.group("gust") else None
            unit = m.group("unit")
            direction = m.group("dir")
            if unit == "KT":
                speed_mph = _kt_to_mph(speed)
                gust_mph = _kt_to_mph(gust) if gust else None
            else:
                speed_mph = _mps_to_mph(speed)
                gust_mph = _mps_to_mph(gust) if gust else None
            if direction == "VRB":
                dir_text = "variable direction"
            else:
                dir_deg = int(direction)
                dir_text = f"from the {_degrees_to_compass(dir_deg)}"
            if speed == 0:
                calm_wind = True
            wind = {
                "direction_deg": None if direction == "VRB" else int(direction),
                "direction_text": dir_text,
                "speed_mph": speed_mph,
                "gust_mph": gust_mph,
                "calm": speed == 0,
            }
            i += 1
            continue

        if re.match(r"^\d{3}V\d{3}$", tok):
            i += 1
            continue

        if tok == "CAVOK":
            cavok = True
            visibility = {"text": "6+ miles (CAVOK)", "miles": None, "unlimited": True}
            i += 1
            continue

        m = VIS_FRAC_RE.match(tok)
        if m:
            whole = 0
            if i > 0 and tokens[i - 1].isdigit():
                whole = int(tokens[i - 1])
            num = int(m.group("num"))
            den = int(m.group("den"))
            miles = whole + num / den
            prefix = "less than " if m.group("val") == "M" else ("more than " if m.group("val") == "P" else "")
            visibility = {"miles": miles, "text": f"{prefix}{miles:g} miles", "unlimited": False}
            i += 1
            continue

        m = VIS_SM_RE.match(tok)
        if m:
            miles = int(m.group("num"))
            prefix = "less than " if m.group("val") == "M" else ("more than " if m.group("val") == "P" else "")
            visibility = {"miles": miles, "text": f"{prefix}{miles} miles", "unlimited": miles >= 10}
            i += 1
            continue

        if visibility is None and VIS_M_RE.match(tok):
            meters = int(tok)
            if meters == 9999:
                visibility = {"miles": None, "text": "10+ miles", "unlimited": True}
            else:
                miles = round(meters / 1609.34, 1)
                visibility = {"miles": miles, "text": f"{miles:g} miles", "unlimited": miles >= 10}
            i += 1
            continue

        m = SKY_RE.match(tok)
        if m:
            cover = m.group("cover")
            height = m.group("height")
            height_ft = int(height) * 100 if height else None
            cloud_type = m.group("type")
            sky_layers.append({
                "cover": cover,
                "cover_text": SKY_COVER.get(cover, cover),
                "height_ft": height_ft,
                "type": {"CB": "cumulonimbus (storm clouds)", "TCU": "towering cumulus"}.get(cloud_type),
            })
            i += 1
            continue

        m = TEMP_RE.match(tok)
        if m and "/" in tok:
            temp_c = _parse_temp_value(m.group("temp"))
            dew_c = _parse_temp_value(m.group("dew"))
            i += 1
            continue

        m = ALTIM_IN_RE.match(tok)
        if m:
            altimeter_inhg = int(m.group("val")) / 100
            i += 1
            continue

        m = ALTIM_HPA_RE.match(tok)
        if m:
            altimeter_hpa = int(m.group("val"))
            i += 1
            continue

        m = WEATHER_TOKEN_RE.match(tok)
        if m and (m.group("descriptor") or m.group("phenomena")):
            intensity = WEATHER_INTENSITY.get(m.group("intensity"), "")
            descriptor = WEATHER_DESCRIPTOR.get(m.group("descriptor"), "")
            phen_codes = m.group("phenomena")
            phen_words = []
            for j in range(0, len(phen_codes), 2):
                code = phen_codes[j:j + 2]
                phen_words.append(WEATHER_PHENOMENON.get(code, code))
            phrase = " ".join(part for part in [intensity, descriptor, " and ".join(phen_words)] if part)
            weather.append(phrase)
            i += 1
            continue

        i += 1

    temp_f = _c_to_f(temp_c) if temp_c is not None else None
    dew_f = _c_to_f(dew_c) if dew_c is not None else None

    if altimeter_inhg is None and altimeter_hpa is not None:
        altimeter_inhg = round(altimeter_hpa * 0.02953, 2)

    summary = _build_summary(weather, sky_layers, temp_f, wind, visibility)
    details = _build_details(
        station, obs_time, automated, wind, visibility, cavok, weather,
        sky_layers, temp_c, temp_f, dew_c, dew_f, altimeter_inhg, altimeter_hpa,
    )

    return {
        "station": station,
        "obs_time": obs_time,
        "automated": automated,
        "wind": wind,
        "visibility": visibility,
        "weather": weather,
        "sky_layers": sky_layers,
        "temp_c": temp_c,
        "temp_f": temp_f,
        "dew_c": dew_c,
        "dew_f": dew_f,
        "altimeter_inhg": altimeter_inhg,
        "altimeter_hpa": altimeter_hpa,
        "remarks": remarks,
        "summary": summary,
        "details": details,
        "raw": raw_text,
    }


def _build_summary(weather, sky_layers, temp_f, wind, visibility):
    parts = []

    if weather:
        parts.append(weather[0].capitalize())
    elif sky_layers:
        lowest = min(sky_layers, key=lambda l: (l["height_ft"] is None, l["height_ft"] or 0))
        parts.append(SKY_SUMMARY.get(lowest["cover"], lowest["cover_text"].capitalize()))
    else:
        parts.append("Clear skies")

    if temp_f is not None:
        parts.append(f"{temp_f}°F")

    if wind:
        if wind["calm"]:
            parts.append("wind calm")
        else:
            gust_text = f", gusting to {wind['gust_mph']} mph" if wind["gust_mph"] else ""
            parts.append(f"wind {wind['speed_mph']} mph {wind['direction_text']}{gust_text}")

    if visibility and not visibility.get("unlimited"):
        parts.append(f"visibility {visibility['text']}")

    return ", ".join(parts)


def _build_details(station, obs_time, automated, wind, visibility, cavok, weather,
                    sky_layers, temp_c, temp_f, dew_c, dew_f, altimeter_inhg, altimeter_hpa):
    lines = []

    if obs_time:
        day, hour, minute = obs_time[:2], obs_time[2:4], obs_time[4:6]
        lines.append(f"Observed on day {int(day)} of the month at {hour}:{minute} UTC (Zulu time).")

    if automated:
        lines.append("This report was generated automatically by the airport's weather station.")

    if weather:
        lines.append("Current weather: " + "; ".join(w.capitalize() for w in weather) + ".")
    else:
        lines.append("No significant weather (rain, snow, fog, etc.) is being reported.")

    if sky_layers:
        layer_texts = []
        for layer in sky_layers:
            if layer["height_ft"] is not None:
                text = f"{layer['cover_text']} at {layer['height_ft']:,} feet"
            else:
                text = layer["cover_text"]
            if layer["type"]:
                text += f" ({layer['type']})"
            layer_texts.append(text)
        lines.append("Sky conditions: " + "; ".join(layer_texts) + ".")
    elif not cavok:
        lines.append("Sky conditions: clear.")

    if wind:
        if wind["calm"]:
            lines.append("Wind: calm.")
        else:
            gust_text = f", gusting to {wind['gust_mph']} mph" if wind["gust_mph"] else ""
            lines.append(f"Wind: {wind['speed_mph']} mph {wind['direction_text']}{gust_text}.")

    if visibility:
        lines.append(f"Visibility: {visibility['text']}.")

    if temp_c is not None:
        lines.append(f"Temperature: {temp_f}°F ({temp_c}°C).")
    if dew_c is not None:
        lines.append(f"Dew point: {dew_f}°F ({dew_c}°C).")

    if altimeter_inhg is not None:
        pressure_line = f"Barometric pressure: {altimeter_inhg:.2f} inHg"
        if altimeter_hpa is not None:
            pressure_line += f" ({altimeter_hpa} hPa)"
        lines.append(pressure_line + ".")

    return lines
