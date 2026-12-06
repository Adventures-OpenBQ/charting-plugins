# Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
"""The backend's identity: plugin, version and FINOS Workspace version digest.

The digest is computed from the package's own files at start, so a backend that
runs other code than the approved version is refused by the API.
"""

import base64
import hashlib
import json
import os
from pathlib import Path

PROTOCOL = 1

PACKAGE = Path(os.environ.get("MAPS_PACKAGE") or Path(__file__).resolve().parent.parent)


def version_digest(root: Path) -> str:
    """FINOS Workspace's version digest of the package. Python's own bytecode
    caches, which the interpreter may write beside the code once it runs, are
    not package files and are left out."""
    files = sorted(
        (path.relative_to(root).as_posix(), path)
        for path in root.rglob("*")
        if path.is_file() and "__pycache__" not in path.relative_to(root).parts
    )
    lines = b"".join(f"{name}\0{hashlib.sha256(path.read_bytes()).hexdigest()}\n".encode() for name, path in files)
    return "sha256-" + base64.urlsafe_b64encode(hashlib.sha256(lines).digest()).decode().rstrip("=")


def identity(root: Path = PACKAGE) -> dict:
    manifest = json.loads((root / "plugin.json").read_text(encoding="utf-8"))
    return {"plugin": manifest["id"], "version": manifest["version"], "digest": version_digest(root), "protocol": PROTOCOL}
