"""Run from ai-engine. Temporary, authenticated gateway with synthetic input only."""
import json
import math
import os
import secrets
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path
from threading import Event, Thread

import httpx

CASES = [
    ("Tolong buatkan penawaran pagar.", "penawaran"),
    ("Berapa sisa tagihan saya?", "tagihan"),
    ("Kapan pengiriman pesanan saya?", "pengiriman"),
    ("Mohon penawaran kanopi.", "penawaran"),
    ("Mohon rincian tagihan terakhir.", "tagihan"),
    ("Apakah pengiriman sudah berangkat?", "pengiriman"),
]


WA = [
    ("Berapa stok besi hollow?", "stock_check"),
    ("Cek stok elektroda", "stock_check"),
    ("Berapa sisa piutang pelanggan?", "ar_check"),
    ("Tolong cek piutang jatuh tempo", "ar_check"),
    ("Berapa utang ke supplier?", "ap_check"),
    ("Cek hutang pemasok", "ap_check"),
]


def sample_rss(pid, stop, sizes):
    while not stop.wait(.1):
        raw = subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)], text=True)
        sizes.append(int(raw.strip()) / 1024)


def main():
    cases = WA if "--wa" in sys.argv else CASES
    classes = ", ".join(dict.fromkeys(label for _, label in cases))
    if cases is WA and "--glossary" in sys.argv:
        classes = ("stock_check (persediaan), ar_check (piutang pelanggan kepada bengkel), "
                   "ap_check (utang bengkel kepada pemasok)")
    matrix = {label: {} for _, label in cases}
    if cases is WA:
        script = """const {ruleClassify}=require('./src/services/wa-ai')
        const cases=JSON.parse(require('fs').readFileSync(0,'utf8'))
        console.log(cases.filter(([msg,y])=>ruleClassify(msg).intent===y).length)"""
        baseline = subprocess.check_output(["node", "-r", "tsx/cjs", "-e", script],
            cwd=Path(__file__).resolve().parents[2] / "live", text=True, input=json.dumps(cases))
        print("ruleClassify exact", int(baseline), "/", len(cases))
    stop, sizes = Event(), []
    pid = os.getenv("LLAMA_PID")
    if pid:
        Thread(target=sample_rss, args=(int(pid), stop, sizes), daemon=True).start()
    key = secrets.token_hex(32)
    elapsed, correct, valid, tokens = [], 0, 0, 0
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.listen()
        server = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "api.main:app", "--fd", str(sock.fileno()),
             "--no-access-log", "--log-level", "warning"],
            pass_fds=(sock.fileno(),),
            env=dict(os.environ, AI_INTERNAL_TOKEN=key, AI_ENABLED="true"),
        )
        try:
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", trust_env=False,
                              headers={"Authorization": "Bearer " + key}, timeout=65) as c:
                c.get("/health/live", timeout=8).raise_for_status()
                ready = c.get("/health/ready").raise_for_status().json()
                for message, label in cases:
                    prompt = (f'Klasifikasikan pesan menjadi {classes}. '
                              'Balas hanya JSON {"intent":"kelas"}. Pesan: ' + message)
                    start = time.monotonic()
                    data = c.post("/v1/chat", json={"message": prompt}).raise_for_status().json()
                    elapsed.append(time.monotonic() - start)
                    tokens += data["completion_tokens"] or 0
                    try:
                        result = json.loads(data["answer"])
                        valid += 1
                    except ValueError:
                        result = {}
                    pred = result.get("intent") if isinstance(result, dict) else None
                    if not isinstance(pred, str) or pred not in matrix or result != {"intent": pred}:
                        pred = "invalid"
                    matrix[label][pred] = matrix[label].get(pred, 0) + 1
                    correct += result == {"intent": label}
            stop.set()
            scores = {}
            for label, counts in matrix.items():
                tp = counts.get(label, 0)
                predicted = sum(row.get(label, 0) for row in matrix.values())
                scores[label] = 2 * tp / (sum(counts.values()) + predicted)
            print(matrix, scores, "macro F1", round(statistics.mean(scores.values()), 3))
            print(dict(peak_rss_mib=round(max(sizes)) if sizes else None, model=ready["model_version"], n=len(cases), valid=valid, exact=correct,
                       p50=round(statistics.median(elapsed), 3),
                       p95=round(sorted(elapsed)[math.ceil(.95*len(elapsed))-1], 3),
                       tokens=tokens, end_to_end_tps=round(tokens/sum(elapsed), 2)))
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == "__main__":
    main()
