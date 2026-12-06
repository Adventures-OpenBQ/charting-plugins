# Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
"""The map-resource route: one declared GeoJSON source, read through the broker.

The API gives a backend no widget data, so the frame sends the source's endpoint.
The broker bounds what that can reach: only the backend that the organization
mapped to the `map-backend` data source, below its address, with the user's own
access. The path rules here are bdobb's, so an endpoint that bdobb refuses is
refused here too. The broker passes JSON and text, not bytes, so raster tiles,
terrain and images are answered with a message instead.
"""

import json
import re
from typing import Any
from urllib.parse import parse_qsl, unquote

import httpx

DATA_SOURCE = "map-backend"
KINDS = ("geojson", "image", "raster-tiles", "raster-dem")
MAX_BYTES = 5 * 1024 * 1024 - 64 * 1024  # the route's maxBytes, less the envelope
TIMEOUT_SECONDS = 7.0
GEOJSON_TYPES = {
    "FeatureCollection", "Feature", "Point", "MultiPoint", "LineString",
    "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection",
}
SENSITIVE = re.compile(
    r"^(?:\.(?:env|git)(?:\..*)?|(?:keys?|api[-_]?keys?|credentials?|auth|oauth|authorization|login|logout|settings|config"
    r"|configuration|state|admin|key-maint|secrets?|tokens?|sessions?|backends|widgets|apps|openapi)(?:\.(?:json|ya?ml|toml|env))?)$",
    re.IGNORECASE,
)
SECRET_QUERY = re.compile(
    r"^(?:key|apikey|xapikey|accesskey|subscriptionkey|apitoken|accesstoken|token|clientsecret|secret|password|authorization|credentials?)$",
    re.IGNORECASE,
)
KIND_NAMES = {"image": "Image", "raster-tiles": "Raster tile", "raster-dem": "Terrain"}


class BadCall(Exception):
    """The call itself is malformed: answered 400."""


class Refused(Exception):
    """The source cannot be read: answered as {error} for the card to show."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _control(text: str) -> bool:
    return any(ord(c) < 32 or ord(c) == 127 for c in text)


def _checked_path(path: str) -> None:
    decoded = path
    for _ in range(8):
        if "\\" in decoded or _control(decoded) or re.search(r"%2f|%5c", decoded, re.IGNORECASE):
            raise Refused("out_of_scope", "The map source's endpoint is not allowed")
        if any(part in (".", "..") or SENSITIVE.match(part) for part in decoded.split("/")):
            raise Refused("out_of_scope", "The map source's endpoint is not allowed")
        following = unquote(decoded, errors="strict")
        if following == decoded:
            return
        decoded = following
    raise Refused("out_of_scope", "The map source's endpoint is not allowed")


def broker_request(endpoint: str) -> dict[str, Any]:
    """The broker body for an endpoint, or Refused. Absolute URLs are refused:
    the broker reads only below the backend that the organization mapped."""
    if not endpoint or len(endpoint) > 2048 or _control(endpoint):
        raise Refused("out_of_scope", "The map source's endpoint is not allowed")
    if re.match(r"^[a-z][a-z\d+.-]*:", endpoint, re.IGNORECASE) or endpoint.startswith("//"):
        raise Refused("out_of_scope", "In FINOS Workspace a map source's endpoint is a path below the map backend")
    if "#" in endpoint or "\\" in endpoint or re.search(r"[{}]", endpoint):
        raise Refused("out_of_scope", "The map source's endpoint is not allowed")
    path, _, query_text = endpoint.partition("?")
    path = "/" + path.lstrip("/")
    _checked_path(path)
    query: dict[str, str] = {}
    try:
        pairs = parse_qsl(query_text, keep_blank_values=True, strict_parsing=bool(query_text), errors="strict")
    except ValueError:
        raise Refused("out_of_scope", "The map source's query is not valid") from None
    for key, value in pairs:
        if SECRET_QUERY.match(re.sub(r"[-_]", "", key)):
            raise Refused("out_of_scope", "A map source's endpoint cannot carry credentials; the organization's backend adds them")
        if key in query:
            raise Refused("out_of_scope", "The map source's query repeats a key")
        query[key] = value
    return {"path": path, "method": "GET", "query": query}


def checked_args(args: Any) -> tuple[str, str, str]:
    if not isinstance(args, dict):
        raise BadCall("args is an object")
    source_id, kind, endpoint = args.get("id"), args.get("kind"), args.get("endpoint")
    if not isinstance(source_id, str) or not 0 < len(source_id) <= 128:
        raise BadCall("id is a string of at most 128 characters")
    if kind not in KINDS:
        raise BadCall("kind is one of " + ", ".join(KINDS))
    if not isinstance(endpoint, str):
        raise BadCall("endpoint is a string")
    return source_id, kind, endpoint


def _geojson(body: Any) -> dict:
    if isinstance(body, str):
        if len(body) > MAX_BYTES:
            raise Refused("too_large", "The map source is larger than FINOS Workspace carries")
        try:
            body = json.loads(body)
        except ValueError:
            raise Refused("not_geojson", "The map source did not answer GeoJSON") from None
    if not isinstance(body, dict) or body.get("type") not in GEOJSON_TYPES:
        raise Refused("not_geojson", "The map source did not answer GeoJSON")
    if len(json.dumps(body, separators=(",", ":"))) > MAX_BYTES:
        raise Refused("too_large", "The map source is larger than FINOS Workspace carries")
    return body


async def map_resource(args: Any, token: str, *, api: str, origin: str, client: httpx.AsyncClient) -> dict:
    """{geojson} or {error: {code, message}}."""
    _source_id, kind, endpoint = checked_args(args)
    try:
        if kind != "geojson":
            raise Refused(
                "binary_source",
                f"{KIND_NAMES[kind]} sources are binary, and FINOS Workspace carries only JSON to plugin backends. "
                "Open this map in bdobb, or declare GeoJSON.",
            )
        body = broker_request(endpoint)
        try:
            response = await client.post(
                f"{api.rstrip('/')}/internal/plugin-broker/data/{DATA_SOURCE}",
                json=body,
                headers={"X-Workspace-Call": token, "Origin": origin},
                timeout=TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException:
            raise Refused("timeout", "The map source did not answer in time") from None
        except httpx.HTTPError:
            raise Refused("unavailable", "FINOS Workspace could not be reached") from None
        if response.status_code != 200:
            detail = _detail(response)
            raise Refused(detail.get("code") or "unavailable", detail.get("message") or f"FINOS Workspace answered {response.status_code}")
        answer = response.json()
        status = answer.get("status") if isinstance(answer, dict) else None
        if not isinstance(status, int) or not 200 <= status < 300:
            raise Refused("source_refused", f"The map backend answered {status}")
        return {"geojson": _geojson(answer.get("body"))}
    except Refused as refused:
        return {"error": {"code": refused.code, "message": str(refused)[:300]}}


def _detail(response: httpx.Response) -> dict:
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        return {}
    if not isinstance(detail, dict):
        return {}
    return {k: str(detail[k])[:200] for k in ("code", "message") if isinstance(detail.get(k), str)}
