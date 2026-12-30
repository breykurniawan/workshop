"""macOS launchers for Workshop Sakira. No migrations or scheduled jobs."""
import os
import secrets
import signal
import shutil
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler

ROOT = Path(__file__).resolve().parents[2]
LIVE = ROOT / "live"
AI = ROOT / "ai-engine"
PYTHON = AI / ".venv/bin/python"
KEY = AI / ".env.launcher"
SCRIPT = Path(__file__).resolve()
LABELS = {3100: "erp3100", 8090: "gateway8090", 8081: "llama8081", 8080: "evolution8080"}
SHARED = {5432: "postgresql@17", 6379: "redis"}
NAMES = {3100: "ERP", 8090: "AI Gateway", 8081: "Qwen llama.cpp", 8080: "Evolution API", **SHARED}
os.umask(0o077)


def label(port):
    return "local.sakira.workshop." + LABELS[port]


def run(*args):
    return subprocess.run(args, capture_output=True, text=True)


def managed(port):
    return run("launchctl", "list", label(port)).returncode == 0


def listeners(port):
    return set(run("lsof", "-nP", "-t", "-iTCP:" + str(port), "-sTCP:LISTEN").stdout.split())


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def healthy(port):
    if port in SHARED:
        command = "pg_isready" if port == 5432 else "redis-cli"
        if not shutil.which(command):
            return False
        args = ["-h", "127.0.0.1", "-p", str(port)]
        args.extend(["-t", "2"] if port == 5432 else ["PING"])
        try:
            result = subprocess.run([command, *args], capture_output=True, text=True, timeout=3)
        except subprocess.TimeoutExpired:
            return False
        return result.returncode == 0 and (port == 5432 or result.stdout.strip() == "PONG")
    path = {8080: "/manager/", 8081: "/health", 3100: "/healthz", 8090: "/health/live"}[port]
    request = Request(f"http://127.0.0.1:{port}{path}")
    if port == 8090 and KEY.is_file() and managed(port):
        request.add_header("Authorization", "Bearer " + KEY.read_text().strip())
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(
            request, timeout=2
        ) as r:
            return r.status == 200 and (port != 8080 or b"Evolution Manager" in r.read(8192))
    except OSError as exc:
        # Older sessions use a different temporary token.
        return port == 8090 and not KEY.exists() and getattr(exc, "code", None) == 401


def status():
    print("\nWorkshop Sakira · layanan lokal")
    for port, name in NAMES.items():
        active = listeners(port)
        state = "port aktif" if active else "port kosong"
        if active:
            state = ("perlu autentikasi" if port == 8090 and not KEY.exists() else "sehat") if healthy(port) else "periksa layanan"
        if port in LABELS and managed(port):
            state += " · dikelola Sakira"
        print(f"{name:18} {port:5}  {state}")
    if healthy(8080):
        print("http://127.0.0.1:8080/manager/")
    if healthy(3100):
        print("\nhttp://127.0.0.1:3100/ai/playground")


def wait_for(test, seconds, error):
    deadline = time.monotonic() + seconds
    while not test():
        if time.monotonic() > deadline:
            raise RuntimeError(error)
        time.sleep(.5)


def shared(port, action):
    name = SHARED[port]
    starting = action == "start"
    if not starting or not listeners(port):
        print(action, name)
        if run("brew", "services", action, name).returncode:
            raise RuntimeError("Periksa brew services list untuk " + name)
    if starting:
        wait_for(lambda: healthy(port), 30, f"{name} belum siap di port {port}")
    else:
        wait_for(lambda: not listeners(port), 30, "Periksa port " + str(port))


def worker(port):
    if port == 8080:
        os.chdir(ROOT.parent / "evolution-api")
        os.execvp("node", ["node", "--import", "tsx", "src/main.ts"])
    os.environ["AI_INTERNAL_TOKEN"] = KEY.read_text().strip()
    if port == 8090:
        os.chdir(AI)
        os.environ["AI_ENABLED"] = "true"
        os.execv(str(PYTHON), [str(PYTHON), "-m", "uvicorn", "api.main:app",
                              "--host", "127.0.0.1", "--port", "8090", "--no-access-log"])
    os.chdir(LIVE)
    os.environ.update(APP_URL="http://127.0.0.1:3100", COOKIE_SECURE="false")
    os.execvp("node", ["node", "-r", "dotenv/config", "-r", "tsx/cjs", "-e",
                       'require("./src/server/app.ts").createAppServer().listen(3100,"127.0.0.1")'])


def workshop_erp(pids):
    if len(pids) != 1:
        return False
    pid = next(iter(pids))
    cwd = run("lsof", "-a", "-p", pid, "-d", "cwd", "-Fn")
    command = run("ps", "-p", pid, "-o", "args=").stdout.split()
    return ("n" + str(LIVE) in cwd.stdout.splitlines() and bool(command)
            and Path(command[0]).name == "node"
            and ("src/server/index.ts" in command or
                 ("tsx/cjs" in command and '-e' in command and
                  any(arg.startswith('require("./src/server/index.ts");') for arg in command))))


def start_job(port):
    if not managed(port):
        pids = listeners(port)
        if pids:
            if port == 3100 and workshop_erp(pids) and healthy(port):
                print("ERP workshop sudah aktif di luar launcher.")
                return
            raise RuntimeError(f"Port {port} dipakai proses lain. Tidak diambil alih.")
        if port == 8081:
            folder = Path.home() / ".cache/huggingface/hub/models--unsloth--Qwen3.5-4B-GGUF/snapshots"
            model = next(folder.glob("*/Qwen3.5-4B-UD-Q4_K_XL.gguf"), None)
            if not model or not shutil.which("llama-server"):
                raise RuntimeError("Model Qwen atau llama-server tidak ditemukan.")
            args = [shutil.which("llama-server"), "-m", str(model), "--host", "127.0.0.1",
                    "--port", "8081", "--alias", "qwen3.5-4b", "-c", "8192",
                    "--parallel", "1", "--reasoning", "off", "--log-disable"]
        else:
            args = ["/usr/bin/env", "PATH=" + os.environ["PATH"], sys.executable,
                    str(SCRIPT), "worker", str(port)]
        print("Menjalankan", NAMES[port])
        if run("launchctl", "submit", "-l", label(port), "--", *args).returncode:
            raise RuntimeError("Tidak dapat menjalankan " + NAMES[port])
    wait_for(lambda: healthy(port), 60,
             NAMES[port] + " belum siap. Periksa konfigurasi lalu Stop dan Start kembali.")


def prepare_key():
    existing = [managed(p) for p in (3100, 8090)]
    if not KEY.exists() and not all(existing):
        if any(existing):
            raise RuntimeError("Sesi lama tidak lengkap. Jalankan Stop lalu Start.")
        with KEY.open("x") as f:
            f.write(secrets.token_hex(32))


def start(extras):
    errors = []

    def attempt(task, *args):
        try:
            task(*args)
            return True
        except (RuntimeError, OSError) as exc:
            errors.append(str(exc))
            return False

    database = attempt(shared, 5432, "start")
    if extras:
        redis = attempt(shared, 6379, "start")
        if database and redis:
            attempt(start_job, 8080)
    attempt(start_job, 8081)
    if attempt(prepare_key):
        if PYTHON.is_file():
            attempt(start_job, 8090)
        else:
            errors.append("Virtualenv AI tidak ditemukan.")
        if database:
            attempt(start_job, 3100)
    if errors:
        status()
        raise RuntimeError("\n".join(errors))


def stop_job(port):
    pids = listeners(port)
    if managed(port):
        if run("launchctl", "remove", label(port)).returncode:
            raise RuntimeError("Gagal menghentikan " + NAMES[port])
    elif not pids:
        return
    elif port == 3100 and workshop_erp(pids) and listeners(port) == pids:
        os.kill(int(next(iter(pids))), signal.SIGTERM)
    else:
        raise RuntimeError(f"Port {port} dipakai proses lain. Tidak dihentikan.")
    wait_for(lambda: not managed(port) and not listeners(port), 30,
             f"Port {port} masih aktif. Periksa Status.")


def stop_shared(port):
    pids = listeners(port)
    if not pids:
        return
    name = SHARED[port]
    jobs = run("launchctl", "list").stdout.splitlines()
    if not any(len(row) == 3 and row[0] in pids and row[2] == "sh.brew." + name
               for row in map(str.split, jobs)):
        raise RuntimeError(f"Port {port} bukan layanan Homebrew yang dikenali.")
    # Keep the existing login registration intact.
    shared(port, "kill")


def stop(extras):
    errors = []
    for port in (3100, 8080, 8090, 8081):
        if port == 8080 and not extras:
            continue
        try:
            stop_job(port)
        except (RuntimeError, OSError) as exc:
            errors.append(str(exc))
    if extras:
        if listeners(3100) or listeners(8080):
            errors.append("ERP atau Evolution masih aktif. Layanan bersama dipertahankan.")
        else:
            for port in (6379, 5432):
                try:
                    stop_shared(port)
                except (RuntimeError, OSError) as exc:
                    errors.append(str(exc))
    if errors:
        status()
        raise RuntimeError("\n".join(errors))


def main():
    action = sys.argv[1]
    if action == "worker":
        worker(int(sys.argv[2]))
        return
    if sys.argv[2:] not in ([], ["--all"], ["--core"]):
        sys.exit("Pilihan tidak dikenal. Gunakan --all atau --core.")
    if action != "status":
        extras = "--core" not in sys.argv[2:]
        {"start": start, "stop": stop}[action](extras)
    status()


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError) as error:
        sys.exit(str(error))
    except (EOFError, KeyboardInterrupt):
        sys.exit("Dibatalkan.")

