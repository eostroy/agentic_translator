#!/usr/bin/env python3
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, Iterable

ROOT = Path(__file__).resolve().parent
PY = sys.executable

WATCH_DIRS = [
    ROOT,
    ROOT / "src",
]
WATCH_SUFFIXES = {".py"}
POLL_INTERVAL = 0.8


def iter_files() -> Iterable[Path]:
    for base in WATCH_DIRS:
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.is_file() and p.suffix in WATCH_SUFFIXES:
                if "__pycache__" in p.parts:
                    continue
                yield p


def snapshot() -> Dict[str, float]:
    out: Dict[str, float] = {}
    for p in iter_files():
        try:
            out[str(p)] = p.stat().st_mtime
        except FileNotFoundError:
            pass
    return out


def has_changed(prev: Dict[str, float], curr: Dict[str, float]) -> bool:
    if prev.keys() != curr.keys():
        return True
    for k, v in curr.items():
        if prev.get(k) != v:
            return True
    return False


def start_server() -> subprocess.Popen:
    env = os.environ.copy()
    return subprocess.Popen([PY, str(ROOT / "server.py")], env=env)


def stop_server(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    proc.send_signal(signal.SIGTERM)
    try:
        proc.wait(timeout=2)
    except subprocess.TimeoutExpired:
        proc.kill()


def main() -> None:
    print("[dev_server] starting with hot reload")
    proc = start_server()
    prev = snapshot()
    try:
        while True:
            time.sleep(POLL_INTERVAL)
            curr = snapshot()
            if has_changed(prev, curr):
                print("[dev_server] change detected, restarting server...")
                stop_server(proc)
                proc = start_server()
                prev = curr

            if proc.poll() is not None:
                print("[dev_server] server exited, restarting...")
                proc = start_server()
                prev = snapshot()
    except KeyboardInterrupt:
        print("\n[dev_server] stopping")
        stop_server(proc)


if __name__ == "__main__":
    main()
