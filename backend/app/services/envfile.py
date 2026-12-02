"""Load KEY=VALUE pairs from deploy/stocklens.env (git-ignored) without overriding real env vars."""

import os
from pathlib import Path


def load_env_file(path=None):
    target = Path(path or os.getenv("STOCKLENS_ENV_FILE") or Path(__file__).resolve().parents[3] / "deploy" / "stocklens.env")
    if not target.is_file():
        return False
    for line in target.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            name, value = line.split("=", 1)
            os.environ.setdefault(name.strip(), value.strip())
    return True
