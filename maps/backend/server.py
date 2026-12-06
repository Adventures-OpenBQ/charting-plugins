# Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
"""The Maps plugin backend for FINOS Workspace.

It answers the three requests of a plugin backend: GET /.workspace/identity,
GET /.workspace/health and POST /.workspace/routes/<route>. The deployment sets
WORKSPACE_API_URL (the API, as this backend reaches it), WORKSPACE_ORIGIN
(the web app's origin, which the broker checks) and, optionally,
MAPS_SOURCE_PREFIXES (the paths map files may sit under, default /maps/), runs
`uvicorn server:main --factory` in this folder and lists the backend in
WIDGET_PLUGIN_BACKENDS. bdobb does not run this: it answers the route itself.
"""

import json
import logging
import os
import time
from contextlib import asynccontextmanager

import httpx
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from identity import identity
from resources import DEFAULT_PREFIXES, BadCall, map_resource, source_prefixes

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("bdobb_maps")

CALL_HEADER = "x-workspace-call"
MAX_BODY = 64 * 1024


def create_app(
    about: dict, *, api: str, origin: str, prefixes: tuple[str, ...] = DEFAULT_PREFIXES,
    transport: httpx.AsyncBaseTransport | None = None,
) -> Starlette:
    @asynccontextmanager
    async def lifespan(app: Starlette):
        async with httpx.AsyncClient(transport=transport, follow_redirects=False) as client:
            app.state.client = client
            yield

    async def get_identity(_request: Request) -> JSONResponse:
        return JSONResponse(about)

    async def get_health(_request: Request) -> JSONResponse:
        return JSONResponse({"ok": True})

    async def post_route(request: Request) -> JSONResponse:
        route = request.path_params["route"]
        if route != "map-resource":
            return JSONResponse({"detail": "no such route"}, status_code=404)
        token = request.headers.get(CALL_HEADER, "")
        if not token:
            return JSONResponse({"detail": "the call token was not sent"}, status_code=400)
        raw = await request.body()
        if len(raw) > MAX_BODY:
            return JSONResponse({"detail": "the body is too large"}, status_code=413)
        try:
            body = json.loads(raw)
        except ValueError:
            return JSONResponse({"detail": "the body is not JSON"}, status_code=400)
        if not isinstance(body, dict):
            return JSONResponse({"detail": "the body is not an object"}, status_code=400)
        started = time.monotonic()
        try:
            answer = await map_resource(body.get("args"), token, api=api, origin=origin, client=request.app.state.client, prefixes=prefixes)
        except BadCall as error:
            return JSONResponse({"detail": str(error)}, status_code=400)
        outcome = answer["error"]["code"] if "error" in answer else "ok"
        log.info("route=%s outcome=%s ms=%s", route, outcome, round((time.monotonic() - started) * 1000))
        return JSONResponse(answer)

    return Starlette(
        routes=[
            Route("/.workspace/identity", get_identity),
            Route("/.workspace/health", get_health),
            Route("/.workspace/routes/{route}", post_route, methods=["POST"]),
        ],
        lifespan=lifespan,
    )


def main() -> Starlette:
    api, origin = os.environ.get("WORKSPACE_API_URL", ""), os.environ.get("WORKSPACE_ORIGIN", "")
    if not api or not origin:
        raise SystemExit("Set WORKSPACE_API_URL and WORKSPACE_ORIGIN")
    try:
        prefixes = source_prefixes(os.environ.get("MAPS_SOURCE_PREFIXES"))
    except ValueError as error:
        raise SystemExit(str(error)) from None
    log.info("map sources under %s", ", ".join(prefixes))
    return create_app(identity(), api=api, origin=origin, prefixes=prefixes)
