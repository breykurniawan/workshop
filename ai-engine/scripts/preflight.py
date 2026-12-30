#!/usr/bin/env python3
"""Local metadata-only helper; no database, network, or secret reads."""
from pathlib import Path
import argparse
import json
import shutil
import sys

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    root = parser.parse_args().root.resolve(strict=True)
    if not root.is_dir():
        parser.error("Root bukan direktori.")
    markers = ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock",
               "index.html", "inbox-demo.html", "AGENTS.md", ".git", "src",
               "server", "migrations", "db", "ai-engine", "docs/ai"]
    result = {"root": str(root), "markers": {m: (root / m).exists() for m in markers},
              "python": sys.version.split()[0], "executables": {
                  c: bool(shutil.which(c)) for c in ("git", "node", "npm", "psql", "llama-server", "nvidia-smi")},
              "free_storage_gib": round(shutil.disk_usage(root).free / 2**30, 2),
              "note": "Metadata saja; tidak memverifikasi identity model, koneksi database, GPU atau test ERP."}
    print(json.dumps(result, indent=2))
if __name__ == "__main__":
    main()
