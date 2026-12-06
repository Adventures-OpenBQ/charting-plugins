# Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import base64
import hashlib
import json
import sys
from pathlib import Path

import httpx
import pytest
from starlette.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))
from identity import identity, version_digest  # noqa: E402
from resources import Refused, broker_request, source_prefixes  # noqa: E402
from server import create_app  # noqa: E402

API, ORIGIN = "http://api:8000", "http://localhost:3000"
FEATURES = {"type": "FeatureCollection", "features": []}


def broker(answer=None, status=200, seen=None):
    def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        return httpx.Response(status, json=answer if answer is not None else {"status": 200, "content_type": "application/json", "body": FEATURES})

    return httpx.MockTransport(handle)


def call(transport, args, token="ws1.token"):
    with TestClient(create_app({"plugin": "bdobb-maps"}, api=API, origin=ORIGIN, transport=transport)) as client:
        headers = {"X-Workspace-Call": token} if token else {}
        return client.post("/.workspace/routes/map-resource", json={"args": args, "widget": {"id": "map", "instanceId": "w1"}, "caller": {}}, headers=headers)


GEO = {"id": "districts", "kind": "geojson", "endpoint": "maps/sources/districts.geojson"}


class TestIdentity:
    def test_the_digest_is_workspaces(self, tmp_path):
        (tmp_path / "backend").mkdir()
        (tmp_path / "plugin.json").write_text('{"id": "bdobb-maps", "version": "1.2.3"}', encoding="utf-8")
        (tmp_path / "backend" / "server.py").write_text("print()", encoding="utf-8")
        lines = "".join(f"{n}\0{hashlib.sha256((tmp_path / n).read_bytes()).hexdigest()}\n" for n in ["backend/server.py", "plugin.json"])
        expected = "sha256-" + base64.urlsafe_b64encode(hashlib.sha256(lines.encode()).digest()).decode().rstrip("=")
        assert version_digest(tmp_path) == expected
        assert identity(tmp_path) == {"plugin": "bdobb-maps", "version": "1.2.3", "digest": expected, "protocol": 1}

    def test_the_server_answers_identity_and_health(self):
        with TestClient(create_app({"plugin": "bdobb-maps"}, api=API, origin=ORIGIN, transport=broker())) as client:
            assert client.get("/.workspace/identity").json() == {"plugin": "bdobb-maps"}
            assert client.get("/.workspace/health").json() == {"ok": True}
            assert client.post("/.workspace/routes/other", json={}, headers={"X-Workspace-Call": "t"}).status_code == 404


class TestRoute:
    def test_geojson_is_read_through_the_broker_with_the_call_token(self):
        seen: list[httpx.Request] = []
        answer = call(broker(seen=seen), {**GEO, "endpoint": "/maps/sources/districts.geojson"})
        assert answer.status_code == 200 and answer.json() == {"geojson": FEATURES}
        (request,) = seen
        assert str(request.url) == f"{API}/internal/plugin-broker/data/map-backend"
        assert request.headers["X-Workspace-Call"] == "ws1.token" and request.headers["Origin"] == ORIGIN
        assert json.loads(request.content) == {"path": "/maps/sources/districts.geojson", "method": "GET", "query": {}}

    def test_geojson_served_as_text_is_parsed(self):
        text = {"status": 200, "content_type": "application/geo+json", "body": json.dumps(FEATURES)}
        assert call(broker(text), GEO).json() == {"geojson": FEATURES}

    @pytest.mark.parametrize("kind", ["raster-tiles", "raster-dem", "image"])
    def test_binary_kinds_are_refused_without_a_read(self, kind):
        seen: list[httpx.Request] = []
        error = call(broker(seen=seen), {"id": "t", "kind": kind, "endpoint": "maps/t/{z}/{x}/{y}.png", "z": 0, "x": 0, "y": 0}).json()["error"]
        assert error["code"] == "binary_source" and "bdobb" in error["message"] and not seen

    @pytest.mark.parametrize(
        ("answer", "status", "code"),
        [
            ({"status": 404, "content_type": "text/html", "body": "missing"}, 200, "source_refused"),
            ({"status": 200, "content_type": "text/html", "body": "<html>"}, 200, "not_geojson"),
            ({"status": 200, "content_type": "application/json", "body": {"rows": []}}, 200, "not_geojson"),
            ({"detail": {"code": "undeclared_data_source", "message": "the plugin does not declare map-backend"}}, 403, "undeclared_data_source"),
            ({"detail": "nope"}, 502, "unavailable"),
        ],
    )
    def test_refusals_reach_the_card_as_messages(self, answer, status, code):
        assert call(broker(answer, status), GEO).json()["error"]["code"] == code

    def test_a_broker_that_cannot_be_reached_is_unavailable(self):
        def fail(_request):
            raise httpx.ConnectError("down")

        assert call(httpx.MockTransport(fail), GEO).json()["error"]["code"] == "unavailable"

    def test_malformed_calls_are_400(self):
        assert call(broker(), GEO, token="").status_code == 400
        assert call(broker(), {**GEO, "kind": "svg"}).status_code == 400
        assert call(broker(), {"kind": "geojson", "endpoint": "x"}).status_code == 400


class TestEndpointRules:
    @pytest.mark.parametrize(
        "endpoint",
        [
            "https://tiles.example.org/maps/a.geojson",
            "//evil.example/maps/a.geojson",
            "maps/../secrets.geojson",
            "maps/%2e%2e/x.geojson",
            "maps%2fx.geojson",
            "maps/a%20b.geojson",
            "maps\\x.geojson",
            "maps/.env",
            "maps/credentials.json",
            "maps/x.geojson?api_key=1",
            "maps/x.geojson?year=2026",
            "maps/x.geojson#frag",
            "maps/{z}.geojson",
            "maps/x\n.geojson",
            "",
        ],
    )
    def test_endpoints_bdobb_refuses_are_refused(self, endpoint):
        with pytest.raises(Refused):
            broker_request(endpoint)

    @pytest.mark.parametrize("endpoint", ["api/v1/positions.json", "mapsx/a.geojson", "maps.geojson", "/maps.json", "data/maps/a.geojson"])
    def test_only_files_under_the_source_prefixes(self, endpoint):
        with pytest.raises(Refused, match="under /maps/"):
            broker_request(endpoint)

    @pytest.mark.parametrize("endpoint", ["maps/tiles/0/0/0.png", "maps/districts.csv", "maps/districts.kml", "maps/geojson"])
    def test_only_geojson_files(self, endpoint):
        with pytest.raises(Refused, match="GeoJSON file"):
            broker_request(endpoint)

    def test_a_plain_geojson_path_under_the_prefix_is_read(self):
        assert broker_request("maps/sources/a b.geojson") == {"path": "/maps/sources/a b.geojson", "method": "GET", "query": {}}
        assert broker_request("/maps/x.JSON")["path"] == "/maps/x.JSON"

    def test_the_deployment_sets_the_prefixes(self):
        prefixes = source_prefixes(" /geo/shapes/ , /maps/ ")
        assert prefixes == ("/geo/shapes/", "/maps/")
        assert broker_request("geo/shapes/us.geojson", prefixes)["path"] == "/geo/shapes/us.geojson"
        with pytest.raises(Refused):
            broker_request("geo/other.geojson", prefixes)
        assert source_prefixes(None) == source_prefixes("") == ("/maps/",)
        for bad in ["/", "maps/", "/maps", "/a/../b/", "/a%2f/"]:
            with pytest.raises(ValueError):
                source_prefixes(bad)

    def test_a_route_call_outside_the_prefix_is_refused_without_a_read(self):
        seen: list[httpx.Request] = []
        error = call(broker(seen=seen), {**GEO, "endpoint": "api/positions.json"}).json()["error"]
        assert error["code"] == "out_of_scope" and "/maps/" in error["message"] and not seen

def test_bytecode_caches_are_not_package_files(tmp_path):
    (tmp_path / "backend").mkdir()
    (tmp_path / "plugin.json").write_text('{"id": "bdobb-maps", "version": "1.2.3"}', encoding="utf-8")
    (tmp_path / "backend" / "server.py").write_text("print()", encoding="utf-8")
    clean = version_digest(tmp_path)
    (tmp_path / "backend" / "__pycache__").mkdir()
    (tmp_path / "backend" / "__pycache__" / "server.cpython-313.pyc").write_bytes(b"\0")
    assert version_digest(tmp_path) == clean
