#!/usr/bin/env bash
# Pins the FINOS Workspace checkout the conformance check runs against, and
# its validator's Python environment (versions from upstream's poetry.lock).
set -euo pipefail
cd "$(dirname "$0")"
REV=688a52df34373667332c49eaec304811200412f9

if [ ! -d .upstream/.git ]; then
  git clone -q --filter=blob:none https://github.com/finos-labs/finos-workspace .upstream
fi
git -C .upstream cat-file -e "$REV^{commit}" 2>/dev/null || git -C .upstream fetch -q origin "$REV"
git -C .upstream checkout -q "$REV"
if [ ! -x .venv-finos/bin/python ]; then
  uv venv -q .venv-finos
  uv pip install -q --python .venv-finos/bin/python \
    pydantic==2.13.4 pydantic-core==2.46.4 pydantic-settings==2.15.0 \
    defusedxml==0.7.1 httpx==0.28.1
fi
echo "FINOS Workspace $(git -C .upstream rev-parse --short HEAD)"
