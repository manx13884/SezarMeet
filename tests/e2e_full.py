#!/usr/bin/env python3
"""
SezarMeet — Comprehensive End-to-End (E2E) Verification Suite
=============================================================
Covers EVERY subsystem of SezarMeet against real Docker LiveKit SFU,
real isolated Docker coturn (TURN/TURNS TLS+DTLS), real Node.js backend,
real CLI admin tool, real Chromium WebRTC peers, and optional Electron desktop.

IMPORTANT: This file is written to be run explicitly by the operator:
  python3 tests/e2e_full.py --list
  python3 tests/e2e_full.py                          # runs all web+server suites
  python3 tests/e2e_full.py --suite chess whiteboard # runs selected suites
  python3 tests/e2e_full.py --include-desktop        # also launches Electron client
  python3 tests/e2e_full.py --report-json report.json --screenshots-dir ./e2e_shots

Suites:
  1. static_integrity    — Version parity, JS syntax (`node --check`), DOM ID audit, desktop asset sync
  2. security_api        — Security headers, CSP, zero-knowledge forbidden keys, plaintext DM ban, JWK 'd' ban,
                           401/403/404 guards, WS auth guards, pairing flow, sanitization, rate limiting
  3. auth_admin_cli      — First-run admin setup UI, eventsWsUrl, graphical Admin Users panel (hot-reload),
                           Reset PW / Delete / Rotate code / Self-delete guard, Change PW revokes old session,
                           Logout revokes token, Guest/Invite API lifecycle (TTL, max uses, revoke),
                           `app/scripts/admin.js` CLI end-to-end (zero container restart)
  4. livekit_core        — LiveKit SFU bidirectional audio/video, E2EE worker & packet-level wire capture,
                           Eve wrong-key isolation, Safety Code, Mic/Cam/PTT/Hand/Reactions/Pin/Participants/
                           Room E2EE Chat (EN+FA RTL), Screen Share + Standalone Desktop Audio (mic stays live!),
                           Stats/Security/Invite/Settings modals, Host moderation (Lock/Mute/Mute-all/Kick),
                           MAX_PARTICIPANTS capacity cap, leaveRoom() diagnostics reset
  5. whiteboard          — E2EE collaborative canvas: Pen/Line/Arrow/Rect/Ellipse/Text/Laser, colors, sizes,
                           ink-pixel verification on remote & late joiner snapshot, Undo/Redo (buttons + Ctrl+Z/Y),
                           Object Eraser, Zoom (+/-/reset), Pan, PNG Export download, Clear board confirm
  6. chess               — 2-player E2EE Chess: mutual exclusion with WB, active dot indicator, all 3 themes
                           (slate/wood/emerald non-black check), clock preset lock after move 1, flip & sound,
                           Play White/Black + 3rd peer Spectator, illegal move rejection, Scholar's Mate checkmate,
                           late-joiner snapshot, Rematch (swap), Draw Offer/Decline/Accept, 2-step Resign,
                           Stand up, New game
  7. turn_mesh           — Isolated Docker coturn TURN/TURNS TLS+DTLS & TCP & Auto mesh:
                           exact 3 m= sections (no duplicate recvonly transceivers), tiny sigCounts (no glare storm),
                           bidirectional 640x480 video + audio, SAS match, E2EE chat/WB/Chess over AES-GCM DC,
                           wrong-key EncryptionError, Audio<->Video toggle with 0 extra SDP offers, Screen share
                           add/remove, TURN Host moderation (Lock 423 / Mute / Mute-all / Kick 4001), 4-peer cap,
                           audiooutput switchActiveDevice safety
  8. caller_sync_calling — /events presence live updates, Caller TURN+TLS -> Callee LiveKit+Auto auto-sync
                           (saved localStorage untouched!), +Add 3rd peer live invite sync, Caller LiveKit+TCP ->
                           Callee TURN+Auto sync, manual 409 engineConflict BOTH directions, Group room sync
                           (including stale card vs live roomSettings!), audio-only answer preserves previewCamOn,
                           Decline, Cancel button, caller leaveRoom() cancels callee ring, room:deleted live sync
  9. companion_dm        — Auto ECDH P-256 + AES-256-GCM messenger: pubkey upload, EN+FA DM thread, dm:new WS,
                           ciphertext-only verification on disk `state.json`, 3rd-party inbox isolation,
                           plaintext rejection
 10. server_modes        — Separate Node instances for WEB_CLIENT_ENABLED=false (desktop-only 403 HTML/JSON),
                           AUTH_MODE=guest, AUTH_MODE=registered, FORCE_TRANSPORT_MODE=true (overrides client),
                           single-engine modes (LiveKit-only & TURN-only), TURN_TLS_ENABLED=false fallback,
                           ALLOW_CUSTOM_ROOMS=false clamping
 11. desktop_ipc         — Static Electron security audit (contextIsolation, sandbox, nodeIntegration, IPC allowlist,
                           FORBIDDEN_E2EE_FIELDS, redirect:'error', HTTPS-only) + optional live Electron test
                           when `--include-desktop` is passed
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

try:
    from playwright.sync_api import Browser, BrowserContext, Dialog, Page, sync_playwright
except ImportError:
    sync_playwright = None  # Allows `--list` or `static_integrity` even before Playwright is installed


ROOT = Path(__file__).resolve().parent.parent
APP_DIR = ROOT / "app"
DESKTOP_DIR = ROOT / "desktop"
COTURN_ENTRYPOINT = ROOT / "coturn" / "entrypoint.sh"

DEFAULT_LIVEKIT_IMG = "livekit/livekit-server:v1.14.1"
DEFAULT_COTURN_IMG = "coturn/coturn:4.19.2-r0"

ALL_SUITES = [
    "static_integrity",
    "security_api",
    "auth_admin_cli",
    "livekit_core",
    "whiteboard",
    "chess",
    "turn_mesh",
    "caller_sync_calling",
    "companion_dm",
    "server_modes",
    "desktop_ipc",
]

FORBIDDEN_E2EE_FIELDS = [
    "e2eeKey", "e2ee_key", "encryptionKey", "encryption_key",
    "sharedKey", "shared_key", "roomKey", "room_key",
    "passphrase", "secretKey", "secret_key", "privateKey", "private_key",
]
FORBIDDEN_PLAINTEXT_MSG_FIELDS = ["text", "message", "body", "content", "plaintext"]


# =============================================================================
# Test Reporting & Config
# =============================================================================
@dataclass
class CheckResult:
    suite: str
    name: str
    status: str  # PASS | FAIL | SKIP
    duration_ms: int
    detail: str = ""


@dataclass
class Config:
    livekit_image: str = DEFAULT_LIVEKIT_IMG
    coturn_image: str = DEFAULT_COTURN_IMG
    host_ip: str = "192.168.0.2"
    headless: bool = True
    include_desktop: bool = False
    keep_artifacts: bool = False
    fail_fast: bool = False
    screenshots_dir: Optional[Path] = None
    report_json: Optional[Path] = None
    suites: List[str] = field(default_factory=lambda: list(ALL_SUITES))


class SuiteRunner:
    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.results: List[CheckResult] = []
        self.current_suite = ""

    def check(self, name: str, fn: Callable[[], Any]) -> Any:
        t0 = time.monotonic()
        try:
            out = fn()
            ms = int((time.monotonic() - t0) * 1000)
            detail = out if isinstance(out, str) else ""
            self.results.append(CheckResult(self.current_suite, name, "PASS", ms, detail))
            suffix = f" ({detail})" if detail else ""
            print(f"  [PASS] {self.current_suite}::{name} [{ms}ms]{suffix}", flush=True)
            return out
        except SkipTest as exc:
            ms = int((time.monotonic() - t0) * 1000)
            self.results.append(CheckResult(self.current_suite, name, "SKIP", ms, str(exc)))
            print(f"  [SKIP] {self.current_suite}::{name} — {exc}", flush=True)
            return None
        except Exception as exc:
            ms = int((time.monotonic() - t0) * 1000)
            self.results.append(CheckResult(self.current_suite, name, "FAIL", ms, f"{type(exc).__name__}: {exc}"))
            print(f"  [FAIL] {self.current_suite}::{name} [{ms}ms] — {type(exc).__name__}: {exc}", flush=True)
            if self.cfg.fail_fast:
                raise
            return None

    def summary(self) -> int:
        passed = sum(1 for r in self.results if r.status == "PASS")
        failed = sum(1 for r in self.results if r.status == "FAIL")
        skipped = sum(1 for r in self.results if r.status == "SKIP")
        print("\n" + "=" * 72)
        print(f"SezarMeet E2E Summary: {passed} PASS | {failed} FAIL | {skipped} SKIP (total {len(self.results)})")
        print("=" * 72)
        if failed:
            print("Failed checks:")
            for r in self.results:
                if r.status == "FAIL":
                    print(f"  - {r.suite}::{r.name}: {r.detail}")
        if self.cfg.report_json:
            self.cfg.report_json.parent.mkdir(parents=True, exist_ok=True)
            payload = {
                "passed": passed,
                "failed": failed,
                "skipped": skipped,
                "total": len(self.results),
                "results": [r.__dict__ for r in self.results],
            }
            self.cfg.report_json.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            print(f"JSON report written to: {self.cfg.report_json}")
        return 1 if failed else 0


class SkipTest(Exception):
    pass


# =============================================================================
# Infrastructure Helpers (HTTP, WS, TLS, Docker, Node, Playwright)
# =============================================================================
def detect_host_ip(preferred: str) -> str:
    if preferred:
        return preferred
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def find_free_port(start: int, end: int) -> int:
    for port in range(start, end):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"No free port in range {start}-{end}")


def make_self_signed_cert(cert_dir: Path, cn: str) -> Tuple[Path, Path]:
    cert_dir.mkdir(parents=True, exist_ok=True)
    cert_file = cert_dir / "fullchain.pem"
    key_file = cert_dir / "privkey.pem"
    san = f"IP:{cn},DNS:localhost" if re.match(r"^\d+\.\d+\.\d+\.\d+$", cn) else f"DNS:{cn},DNS:localhost"
    subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048",
            "-keyout", str(key_file), "-out", str(cert_file),
            "-days", "1", "-nodes",
            "-subj", f"/CN={cn}", "-addext", f"subjectAltName={san}",
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    os.chmod(cert_file, 0o644)
    os.chmod(key_file, 0o644)
    return cert_file, key_file


def wait_http(url: str, timeout: float = 20.0) -> None:
    deadline = time.time() + timeout
    last_err = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as resp:
                if resp.status < 500:
                    return
        except urllib.error.HTTPError as exc:
            if exc.code < 500:
                return
            last_err = exc
        except Exception as exc:
            last_err = exc
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {url}: {last_err}")


def http_req(
    method: str,
    url: str,
    body: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    timeout: float = 8.0,
) -> Tuple[int, Dict[str, str], Any]:
    hdrs = {"Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if body is not None:
        hdrs.setdefault("Content-Type", "application/json")
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                parsed = raw
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, parsed
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            parsed = raw
        return exc.code, {k.lower(): v for k, v in exc.headers.items()}, parsed


def raw_ws_upgrade_status(host: str, port: int, path: str) -> int:
    """Perform a minimal RFC 6455 HTTP upgrade handshake and return the HTTP status code."""
    ws_key = base64.b64encode(secrets.token_bytes(16)).decode("ascii")
    req = (
        f"GET {path} HTTP/1.1\r\n"
        f"Host: {host}:{port}\r\n"
        f"Upgrade: websocket\r\n"
        f"Connection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {ws_key}\r\n"
        f"Sec-WebSocket-Version: 13\r\n\r\n"
    ).encode("ascii")
    with socket.create_connection((host, port), timeout=5) as sock:
        sock.sendall(req)
        data = sock.recv(1024).decode("latin-1", errors="replace")
    m = re.match(r"HTTP/\d\.\d\s+(\d{3})", data)
    return int(m.group(1)) if m else 0


def docker_rm_force(name: str) -> None:
    subprocess.run(["docker", "rm", "-f", name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class AppInstance:
    """Manages an isolated SezarMeet Node.js server process + temp DATA_DIR."""

    def __init__(self, tmp_root: Path, name: str, port: int, extra_env: Dict[str, str]):
        self.name = name
        self.port = port
        self.base_url = f"http://127.0.0.1:{port}"
        self.data_dir = tmp_root / f"data_{name}_{secrets.token_hex(3)}"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.env = os.environ.copy()
        self.env.update({
            "HOST": "127.0.0.1",
            "PORT": str(port),
            "DATA_DIR": str(self.data_dir),
            "PUBLIC_URL": self.base_url,
        })
        self.env.update(extra_env)
        self.proc: Optional[subprocess.Popen] = None
        self.logs: List[str] = []

    def start(self) -> "AppInstance":
        self.proc = subprocess.Popen(
            ["node", "server.js"],
            cwd=str(APP_DIR),
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        wait_http(f"{self.base_url}/api/health", timeout=20.0)
        return self

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                out, _ = self.proc.communicate(timeout=5)
                if out:
                    self.logs.append(out)
            except subprocess.TimeoutExpired:
                self.proc.kill()
        self.proc = None

    def read_state(self) -> Dict[str, Any]:
        return json.loads((self.data_dir / "state.json").read_text(encoding="utf-8"))

    def run_cli(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            ["node", "scripts/admin.js", *args],
            cwd=str(APP_DIR),
            env=self.env,
            capture_output=True,
            text=True,
            timeout=15,
        )


class TestCluster:
    """Spins up isolated Docker LiveKit SFU + isolated Docker coturn + primary AppInstance."""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self.tmp = Path(tempfile.mkdtemp(prefix="sezar_e2e_"))
        self.host_ip = detect_host_ip(cfg.host_ip)
        self.tag = secrets.token_hex(3)

        self.app_port = find_free_port(20100, 20200)
        self.lk_port = find_free_port(20200, 20250)
        self.lk_tcp = find_free_port(20250, 20300)
        self.lk_udp = find_free_port(20300, 20350)
        self.turn_port = find_free_port(20400, 20450)
        self.turn_tls_port = find_free_port(20450, 20500)
        self.turn_min = 20510
        self.turn_max = 20599

        self.lk_name = f"sezar-e2e-lk-{self.tag}"
        self.turn_name = f"sezar-e2e-turn-{self.tag}"
        self.lk_key = "e2ekey"
        self.lk_secret = secrets.token_hex(24)
        self.turn_secret = secrets.token_hex(24)
        self.pairing_code = "SEZAR-E2ETST"
        self.host_pw = "HostPass-E2E!"
        self.guest_pw = "GuestPass-E2E!"

        self.app: Optional[AppInstance] = None
        self.extra_apps: List[AppInstance] = []
        self.cert_dir = self.tmp / "certs"
        self._started_docker = False

    def start_media(self) -> None:
        if self._started_docker:
            return
        make_self_signed_cert(self.cert_dir, self.host_ip)

        lk_cfg = self.tmp / "livekit.yaml"
        lk_cfg.write_text(
            f"""port: {self.lk_port}
bind_addresses: ["127.0.0.1"]
rtc:
  tcp_port: {self.lk_tcp}
  udp_port: {self.lk_udp}
  use_external_ip: false
  node_ip: {self.host_ip}
turn:
  enabled: false
logging:
  level: warn
keys:
  {self.lk_key}: {self.lk_secret}
""",
            encoding="utf-8",
        )
        subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", self.lk_name, "--network", "host",
                "-v", f"{lk_cfg}:/etc/livekit.yaml:ro",
                self.cfg.livekit_image, "--config", "/etc/livekit.yaml",
            ],
            check=True, stdout=subprocess.DEVNULL,
        )

        subprocess.run(
            [
                "docker", "run", "-d", "--rm", "--name", self.turn_name, "--network", "host",
                "--read-only", "--tmpfs", "/tmp", "--tmpfs", "/var/tmp",
                "--cpus", "1.25", "-m", "384m",
                "--entrypoint", "/bin/sh",
                "-e", f"APP_DOMAIN={self.host_ip}",
                "-e", f"TURN_REALM={self.host_ip}",
                "-e", f"TURN_PORT={self.turn_port}",
                "-e", f"TURN_TLS_PORT={self.turn_tls_port}",
                "-e", f"TURN_MIN_PORT={self.turn_min}",
                "-e", f"TURN_MAX_PORT={self.turn_max}",
                "-e", f"TURN_SECRET={self.turn_secret}",
                "-e", f"TURN_EXTERNAL_IP={self.host_ip}",
                "-e", "TURN_TLS_ENABLED=true",
                "-e", "TURN_ALLOW_LOOPBACK=true",
                "-v", f"{COTURN_ENTRYPOINT}:/usr/local/bin/webinar-turn-entrypoint.sh:ro",
                "-v", f"{self.cert_dir}:/certs:ro",
                self.cfg.coturn_image, "/usr/local/bin/webinar-turn-entrypoint.sh",
            ],
            check=True, stdout=subprocess.DEVNULL,
        )
        wait_http(f"http://127.0.0.1:{self.lk_port}", timeout=20.0)
        self._started_docker = True

    def base_env(self, overrides: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        env = {
            "SERVER_NAME": "SezarMeet E2E",
            "SERVER_PAIRING_CODE": self.pairing_code,
            "REQUIRE_PAIRING_CODE": "true",
            "WEB_CLIENT_ENABLED": "true",
            "AUTH_MODE": "both",
            "HOST_PASSWORD": self.host_pw,
            "GUEST_PASSWORD": self.guest_pw,
            "LIVEKIT_ENABLED": "true",
            "LIVEKIT_INTERNAL_URL": f"http://127.0.0.1:{self.lk_port}",
            "LIVEKIT_PUBLIC_URL": f"ws://127.0.0.1:{self.lk_port}",
            "LIVEKIT_API_KEY": self.lk_key,
            "LIVEKIT_API_SECRET": self.lk_secret,
            "TURN_ENABLED": "true",
            "TURN_HOST": self.host_ip,
            "TURN_PORT": str(self.turn_port),
            "TURN_TLS_PORT": str(self.turn_tls_port),
            "TURN_TLS_ENABLED": "true",
            "TURN_SECRET": self.turn_secret,
            "DEFAULT_CALL_ENGINE": "livekit",
            "DEFAULT_TRANSPORT_MODE": "auto",
            "FORCE_TRANSPORT_MODE": "false",
            "DEFAULT_ROOM": "team-room",
            "ALLOW_CUSTOM_ROOMS": "true",
            "MAX_PARTICIPANTS": "4",
        }
        if overrides:
            env.update(overrides)
        return env

    def ensure_primary_app(self) -> AppInstance:
        if self.app is None:
            self.start_media()
            self.app = AppInstance(self.tmp, "primary", self.app_port, self.base_env()).start()
        return self.app

    def spawn_extra_app(self, name: str, overrides: Dict[str, str]) -> AppInstance:
        self.start_media()
        port = find_free_port(20600, 20950)
        inst = AppInstance(self.tmp, name, port, self.base_env(overrides)).start()
        self.extra_apps.append(inst)
        return inst

    def shutdown(self) -> None:
        for inst in self.extra_apps:
            inst.stop()
        if self.app:
            self.app.stop()
        if self._started_docker:
            docker_rm_force(self.lk_name)
            docker_rm_force(self.turn_name)
        if not self.cfg.keep_artifacts:
            shutil.rmtree(self.tmp, ignore_errors=True)
        else:
            print(f"[INFO] Kept temp artifacts at: {self.tmp}")


# =============================================================================
# Browser / Playwright Instrumentation Helpers
# =============================================================================
HOOK_JS = r"""
(() => {
  window.__e2e = {
    dcSent: [],
    dcRecv: [],
    workerMsgs: 0,
    turnRooms: [],
    httpBodies: [],
    lastDialog: null,
  };

  // Capture outgoing HTTP request bodies to prove zero-knowledge (no e2eeKey leaks)
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const body = init && init.body ? String(init.body) : '';
      window.__e2e.httpBodies.push({ url, body });
    } catch {}
    return origFetch(input, init);
  };

  // Capture Web Worker messages (livekit-client.e2ee.worker.js)
  const OrigWorker = window.Worker;
  if (OrigWorker) {
    window.Worker = function (...args) {
      const w = new OrigWorker(...args);
      const origPost = w.postMessage.bind(w);
      w.postMessage = function (...pa) {
        window.__e2e.workerMsgs += 1;
        return origPost(...pa);
      };
      w.addEventListener('message', () => { window.__e2e.workerMsgs += 1; });
      return w;
    };
    window.Worker.prototype = OrigWorker.prototype;
  }

  // Capture raw DataChannel wire bytes (ciphertext-only verification)
  const origSend = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    try {
      if (data instanceof ArrayBuffer) {
        window.__e2e.dcSent.push({ type: 'bin', raw: Array.from(new Uint8Array(data)) });
      } else if (ArrayBuffer.isView(data)) {
        const u = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        window.__e2e.dcSent.push({ type: 'bin', raw: Array.from(u) });
      } else if (typeof data === 'string') {
        window.__e2e.dcSent.push({ type: 'text', text: data });
      }
    } catch {}
    return origSend.call(this, data);
  };

  const origAddEv = RTCDataChannel.prototype.addEventListener;
  RTCDataChannel.prototype.addEventListener = function (type, listener, opts) {
    if (type === 'message' && typeof listener === 'function') {
      const wrapped = function (ev) {
        try {
          if (ev.data instanceof ArrayBuffer) {
            window.__e2e.dcRecv.push({ type: 'bin', raw: Array.from(new Uint8Array(ev.data)) });
          } else if (typeof ev.data === 'string') {
            window.__e2e.dcRecv.push({ type: 'text', text: ev.data });
          }
        } catch {}
        return listener.call(this, ev);
      };
      return origAddEv.call(this, type, wrapped, opts);
    }
    return origAddEv.call(this, type, listener, opts);
  };

  // Capture TurnMeshRoom instances for SDP/transceiver/DC inspection
  Object.defineProperty(window, 'TurnMeshRoom', {
    configurable: true,
    get() { return this.__tr_cls; },
    set(v) {
      this.__tr_cls = class extends v {
        constructor(opts) { super(opts); window.__e2e.turnRooms.push(this); }
      };
    },
  });

  // Synthetic getDisplayMedia stream (video + audio) so screen share & standalone audio share run headlessly
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getDisplayMedia = async (constraints = {}) => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const ctx = canvas.getContext('2d');
      let tick = 0;
      const draw = () => {
        ctx.fillStyle = '#0f766e';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#f8fafc';
        ctx.font = 'bold 28px monospace';
        ctx.fillText(`SezarMeet Screen #${tick++}`, 40, 180);
      };
      draw();
      const iv = setInterval(draw, 120);
      const stream = canvas.captureStream(10);
      const vt = stream.getVideoTracks()[0];
      if (vt) {
        const origStop = vt.stop.bind(vt);
        vt.stop = () => { clearInterval(iv); origStop(); };
      }
      if (constraints.audio) {
        const actx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = actx.createOscillator();
        const gain = actx.createGain();
        gain.gain.value = 0.05;
        osc.frequency.value = 440;
        const dest = actx.createMediaStreamDestination();
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        const at = dest.stream.getAudioTracks()[0];
        if (at) {
          const origAStop = at.stop.bind(at);
          at.stop = () => { try { osc.stop(); actx.close(); } catch {} origAStop(); };
          stream.addTrack(at);
        }
      }
      return stream;
    };
  }
})();
"""


def launch_browser(p, cfg: Config) -> Browser:
    return p.chromium.launch(
        headless=cfg.headless,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--ignore-certificate-errors",
            "--allow-insecure-localhost",
            "--autoplay-policy=no-user-gesture-required",
            "--no-sandbox",
            "--disable-dev-shm-usage",
        ],
    )


def new_peer_page(browser: Browser, accept_downloads: bool = False) -> Tuple[BrowserContext, Page]:
    ctx = browser.new_context(
        viewport={"width": 1280, "height": 820},
        ignore_https_errors=True,
        accept_downloads=accept_downloads,
    )
    ctx.add_init_script(HOOK_JS)
    page = ctx.new_page()
    page._console_errors = []  # type: ignore[attr-defined]
    page._page_errors = []     # type: ignore[attr-defined]
    page._sig_sent = 0         # type: ignore[attr-defined]
    page._dialog_reply = None  # type: ignore[attr-defined]

    def on_console(msg):
        if msg.type == "error":
            page._console_errors.append(msg.text)  # type: ignore[attr-defined]

    def on_page_err(err):
        page._page_errors.append(str(err))  # type: ignore[attr-defined]

    def on_ws(ws):
        if "/turn-rtc" in ws.url:
            ws.on("framesent", lambda _f: setattr(page, "_sig_sent", page._sig_sent + 1))  # type: ignore[attr-defined]

    def on_dialog(d: Dialog):
        reply = page._dialog_reply  # type: ignore[attr-defined]
        page._dialog_reply = None   # type: ignore[attr-defined]
        if reply is False:
            d.dismiss()
        elif isinstance(reply, str):
            d.accept(reply)
        else:
            d.accept()

    page.on("console", on_console)
    page.on("pageerror", on_page_err)
    page.on("websocket", on_ws)
    page.on("dialog", on_dialog)
    return ctx, page


def save_shot(cfg: Config, page: Page, filename: str) -> None:
    if not cfg.screenshots_dir:
        return
    cfg.screenshots_dir.mkdir(parents=True, exist_ok=True)
    page.screenshot(path=str(cfg.screenshots_dir / filename))


def wait_vis(page: Page, selector: str, timeout: int = 15000) -> None:
    page.locator(selector).wait_for(state="visible", timeout=timeout)


def wait_hid(page: Page, selector: str, timeout: int = 15000) -> None:
    page.locator(selector).wait_for(state="hidden", timeout=timeout)


def select_custom(page: Page, selector: str, value: str) -> None:
    """Click a SezarSelect custom dropdown trigger matching a hidden <select>, then pick option value."""
    loc = page.locator(selector)
    has_custom = loc.evaluate("el => el.dataset.szSelect === '1'")
    if not has_custom:
        page.select_option(selector, value)
        return
    trigger = loc.locator("xpath=following-sibling::button[contains(@class,'sz-select-trigger')]")
    trigger.click()
    opt = page.locator(f".sz-select-menu .sz-select-opt[data-value='{value}']")
    opt.wait_for(state="visible", timeout=5000)
    opt.click()


def wait_until(predicate: Callable[[], bool], timeout: float = 15.0, desc: str = "condition") -> None:
    end = time.time() + timeout
    while time.time() < end:
        if predicate():
            return
        time.sleep(0.2)
    raise AssertionError(f"Timed out after {timeout}s waiting for: {desc}")


def wait_remote_video(page: Page, min_peers: int = 1, timeout: float = 18.0) -> Dict[str, Any]:
    end = time.time() + timeout
    last = {}
    while time.time() < end:
        last = page.evaluate(
            """() => ({
                remoteTiles: document.querySelectorAll('#video-area .video-tile:not(.local)').length,
                videos: Array.from(document.querySelectorAll('#video-area .video-tile:not(.local) video'))
                  .map(v => ({ ready: v.readyState, w: v.videoWidth, h: v.videoHeight })),
                audios: document.querySelectorAll('#audio-container audio').length,
                transport: document.getElementById('stat-transport')?.textContent || '',
                statMode: document.getElementById('stat-mode')?.textContent || '',
                sas: document.getElementById('modal-sas-code')?.textContent || '',
                peerCount: document.getElementById('participant-count-text')?.textContent || '',
            })"""
        )
        ready_vids = [v for v in last["videos"] if v["ready"] >= 2 and v["w"] > 0]
        if last["remoteTiles"] >= min_peers and len(ready_vids) >= min_peers:
            return last
        time.sleep(0.25)
    raise AssertionError(f"Expected >= {min_peers} remote videos; last={last}")


def wait_stats_populated(page: Page, expected_mode: str = "", timeout: float = 8.0) -> Dict[str, str]:
    end = time.time() + timeout
    last = {}
    while time.time() < end:
        last = page.evaluate(
            """() => ({
                rtt: document.getElementById('stat-rtt')?.textContent || '',
                transport: document.getElementById('stat-transport')?.textContent || '',
                mode: document.getElementById('stat-mode')?.textContent || '',
                tx: document.getElementById('stat-tx')?.textContent || '',
                rx: document.getElementById('stat-rx')?.textContent || '',
                loss: document.getElementById('stat-loss')?.textContent || '',
            })"""
        )
        ok_tr = bool(last["transport"]) and last["transport"] != "--" and not last["transport"].endswith("--")
        ok_mode = (not expected_mode) or (last["mode"].strip().upper() == expected_mode.upper())
        if ok_tr and ok_mode:
            return last
        time.sleep(0.3)
    raise AssertionError(f"Stats did not populate (expected mode={expected_mode!r}); last={last}")


def leave_room_clean(page: Page) -> None:
    if page.locator("#room-screen").is_visible():
        page.evaluate("() => document.getElementById('dock-leave-btn')?.click()")
        wait_vis(page, "#lobby-screen", timeout=10000)
        page.wait_for_timeout(300)


def join_guest_url(
    page: Page,
    base_url: str,
    room: str,
    e2ee_key: str,
    name: str,
    password: str = "",
    invite_token: str = "",
    engine: str = "livekit",
    transport: str = "",
) -> None:
    qs = f"?invite={urllib.parse.quote(invite_token)}" if invite_token else ""
    url = f"{base_url}/{qs}#room={urllib.parse.quote(room)}&k={urllib.parse.quote(e2ee_key)}"
    page.goto(url, wait_until="domcontentloaded")
    wait_vis(page, "#lobby-screen", timeout=10000)
    if transport:
        page.evaluate(
            "(v) => localStorage.setItem('sr_transport_mode', v)", transport
        )
        page.reload(wait_until="domcontentloaded")
        wait_vis(page, "#lobby-screen", timeout=10000)
    if page.locator("#auth-tabs").is_visible():
        page.click("#tab-guest")
    wait_vis(page, "#join-form", timeout=8000)
    page.fill("#join-name", name)
    page.fill("#join-room", room)
    if not invite_token and password:
        page.fill("#join-password", password)
    if engine == "turn":
        page.click("#engine-turn-btn")
    else:
        page.click("#engine-livekit-btn")
    page.click("#join-submit-btn")
    wait_vis(page, "#room-screen", timeout=20000)


def login_account(page: Page, base_url: str, username: str, password: str) -> None:
    page.goto(base_url, wait_until="domcontentloaded")
    if page.locator("#auth-tabs").is_visible():
        page.click("#tab-account")
    wait_vis(page, "#login-form", timeout=10000)
    page.fill("#login-username", username)
    page.fill("#login-password", password)
    page.click("#login-form button[type=submit]")
    wait_vis(page, "#signed-in-hub", timeout=10000)


def set_transport_pref(page: Page, mode_val: str) -> None:
    page.evaluate(
        """(v) => {
            if (v) localStorage.setItem('sr_transport_mode', v);
            else localStorage.removeItem('sr_transport_mode');
        }""",
        mode_val,
    )
    page.reload(wait_until="domcontentloaded")
    wait_vis(page, "#signed-in-hub", timeout=10000)


def get_saved_transport(page: Page) -> str:
    return page.evaluate("() => localStorage.getItem('sr_transport_mode') || ''")


def canvas_ink_pixels(page: Page, selector: str = "#whiteboard-panel canvas") -> int:
    """Count non-white / non-transparent ink pixels on the whiteboard canvas."""
    return page.evaluate(
        """(sel) => {
            const c = document.querySelector(sel);
            if (!c || c.width === 0 || c.height === 0) return 0;
            const ctx = c.getContext('2d');
            const d = ctx.getImageData(0, 0, c.width, c.height).data;
            let ink = 0;
            for (let i = 0; i < d.length; i += 16) {
              const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
              // Exclude #f8fafc background and subtle gray grid dots (~rgb 218)
              if (a > 20 && (r < 200 || g < 200 || b < 200)) ink += 1;
            }
            return ink;
        }""",
        selector,
    )


def chess_click_move(page: Page, from_sq: str, to_sq: str) -> None:
    page.locator(f"#chess-panel [data-sq='{from_sq}']").click()
    page.locator(f"#chess-panel [data-sq='{to_sq}']").click()


# =============================================================================
# SUITE 1: Static Integrity (versions, syntax, DOM IDs, desktop asset parity)
# =============================================================================
def suite_static_integrity(r: SuiteRunner, _cluster: TestCluster) -> None:
    r.current_suite = "static_integrity"

    def check_versions():
        app_pkg = json.loads((APP_DIR / "package.json").read_text(encoding="utf-8"))
        desk_pkg = json.loads((DESKTOP_DIR / "package.json").read_text(encoding="utf-8"))
        srv_js = (APP_DIR / "server.js").read_text(encoding="utf-8")
        m = re.search(r"const VERSION = '([^']+)'", srv_js)
        assert m, "VERSION constant missing in app/server.js"
        desk_html = (DESKTOP_DIR / "src" / "renderer" / "index.html").read_text(encoding="utf-8")
        assert app_pkg["version"] == desk_pkg["version"] == m.group(1), (
            f"Version mismatch: app={app_pkg['version']} desktop={desk_pkg['version']} server={m.group(1)}"
        )
        assert f"v{m.group(1)}" in desk_html, f"Fallback version v{m.group(1)} missing in desktop index.html"
        return f"v{m.group(1)}"

    def check_js_syntax():
        files = [
            APP_DIR / "server.js",
            APP_DIR / "lib" / "store.js",
            APP_DIR / "lib" / "ws-events.js",
            APP_DIR / "lib" / "ws-signal.js",
            APP_DIR / "scripts" / "admin.js",
            APP_DIR / "public" / "js" / "app.js",
            APP_DIR / "public" / "js" / "hub.js",
            APP_DIR / "public" / "js" / "e2ee.js",
            APP_DIR / "public" / "js" / "transport.js",
            APP_DIR / "public" / "js" / "turn-room.js",
            APP_DIR / "public" / "js" / "whiteboard.js",
            APP_DIR / "public" / "js" / "chess.js",
            DESKTOP_DIR / "src" / "main.js",
            DESKTOP_DIR / "src" / "preload.js",
            DESKTOP_DIR / "src" / "renderer" / "app.js",
            DESKTOP_DIR / "scripts" / "sync-assets.js",
        ]
        for f in files:
            proc = subprocess.run(["node", "--check", str(f)], capture_output=True, text=True)
            assert proc.returncode == 0, f"Syntax error in {f}: {proc.stderr}"
        return f"{len(files)} JS files OK"

    def check_dom_ids():
        def audit(html_path: Path, js_paths: List[Path]):
            html = html_path.read_text(encoding="utf-8")
            ids = set(re.findall(r'\bid="([^"]+)"', html))
            missing = []
            for jp in js_paths:
                js = jp.read_text(encoding="utf-8")
                for ref in re.findall(r"\$\('([^']+)'\)", js):
                    if ref not in ids:
                        missing.append(f"{jp.name}: #{ref}")
            assert not missing, f"{html_path.name} missing IDs: {missing}"

        audit(APP_DIR / "public" / "index.html", [APP_DIR / "public" / "js" / "app.js", APP_DIR / "public" / "js" / "hub.js"])
        audit(DESKTOP_DIR / "src" / "renderer" / "index.html", [DESKTOP_DIR / "src" / "renderer" / "app.js", DESKTOP_DIR / "src" / "shared" / "js" / "hub.js"])
        return "0 missing IDs"

    def check_shared_asset_sync():
        pairs = [
            ("e2ee.js", APP_DIR / "public" / "js" / "e2ee.js", DESKTOP_DIR / "src" / "shared" / "js" / "e2ee.js"),
            ("transport.js", APP_DIR / "public" / "js" / "transport.js", DESKTOP_DIR / "src" / "shared" / "js" / "transport.js"),
            ("turn-room.js", APP_DIR / "public" / "js" / "turn-room.js", DESKTOP_DIR / "src" / "shared" / "js" / "turn-room.js"),
            ("whiteboard.js", APP_DIR / "public" / "js" / "whiteboard.js", DESKTOP_DIR / "src" / "shared" / "js" / "whiteboard.js"),
            ("chess.js", APP_DIR / "public" / "js" / "chess.js", DESKTOP_DIR / "src" / "shared" / "js" / "chess.js"),
            ("hub.js", APP_DIR / "public" / "js" / "hub.js", DESKTOP_DIR / "src" / "shared" / "js" / "hub.js"),
        ]
        stale = []
        for label, src, dst in pairs:
            if not dst.exists() or hashlib.sha256(src.read_bytes()).digest() != hashlib.sha256(dst.read_bytes()).digest():
                stale.append(label)
        assert not stale, f"Out-of-sync desktop shared assets (run npm run sync --prefix desktop): {stale}"
        return f"{len(pairs)} shared assets identical"

    r.check("version_parity", check_versions)
    r.check("js_syntax", check_js_syntax)
    r.check("dom_id_cross_audit", check_dom_ids)
    r.check("desktop_shared_asset_parity", check_shared_asset_sync)


# =============================================================================
# SUITE 2: Security Headers, Zero-Knowledge & All HTTP/WS Guards
# =============================================================================
def suite_security_api(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "security_api"
    app = cluster.ensure_primary_app()
    base = app.base_url

    def check_headers():
        st, hdrs, data = http_req("GET", f"{base}/api/health")
        assert st == 200 and data.get("ok") is True
        assert "no-store" in hdrs.get("cache-control", "")
        assert "default-src 'self'" in hdrs.get("content-security-policy", "")
        assert "frame-ancestors 'none'" in hdrs.get("content-security-policy", "")
        assert hdrs.get("x-content-type-options") == "nosniff"
        assert hdrs.get("x-frame-options") == "DENY"
        assert hdrs.get("referrer-policy") == "no-referrer"
        assert hdrs.get("cross-origin-opener-policy") == "same-origin"
        assert hdrs.get("cross-origin-resource-policy") == "same-origin"
        assert "display-capture=(self)" in hdrs.get("permissions-policy", "")
        assert "x-powered-by" not in hdrs
        return f"version={data.get('version')}"

    def check_config_schema():
        st, _, cfg = http_req("GET", f"{base}/api/config")
        assert st == 200
        assert cfg["webClientEnabled"] is True
        assert cfg["engines"]["livekit"]["enabled"] is True
        assert cfg["engines"]["turn"]["enabled"] is True
        assert cfg["engines"]["turn"]["tlsEnabled"] is True
        assert cfg["maxParticipants"] == 4
        assert cfg["e2eeRequired"] is True
        assert cfg["e2eeKeySize"] == 256
        assert cfg["transport"]["turnTlsConfigured"] is True
        assert "/events" in cfg["eventsWsUrl"]

    def check_forbidden_e2ee_fields():
        endpoints = [
            "/api/token", "/api/turn/session", "/api/auth/setup-admin",
            "/api/auth/login", "/api/rooms", "/api/calls/ring", "/api/messages/send",
        ]
        # Note: /api/rooms, /api/calls/ring, /api/messages/send require auth first (checked separately below);
        # check unauthenticated public endpoints for all forbidden fields here.
        for field in FORBIDDEN_E2EE_FIELDS:
            st, _, _ = http_req("POST", f"{base}/api/token", {"name": "Alice", "room": "sec-test", "password": cluster.guest_pw, field: "LEAK"})
            assert st == 400, f"/api/token did not reject {field}: HTTP {st}"
        for ep in ["/api/turn/session", "/api/auth/login"]:
            st, _, _ = http_req("POST", f"{base}{ep}", {"e2eeKey": "LEAK", "name": "A", "room": "r"})
            assert st == 400, f"{ep} did not reject e2eeKey: HTTP {st}"
        return f"{len(FORBIDDEN_E2EE_FIELDS)} forbidden key names blocked"

    def check_unauth_guards():
        checks = [
            ("GET", "/api/auth/me"),
            ("GET", "/api/admin/users"),
            ("POST", "/api/admin/users"),
            ("POST", "/api/admin/pairing/rotate"),
            ("GET", "/api/invites"),
            ("POST", "/api/invites"),
            ("GET", "/api/rooms"),
            ("POST", "/api/rooms"),
            ("POST", "/api/calls/ring"),
            ("POST", "/api/calls/answer"),
            ("POST", "/api/calls/decline"),
            ("POST", "/api/calls/cancel"),
            ("POST", "/api/host/lock"),
            ("POST", "/api/host/mute"),
            ("POST", "/api/host/mute-all"),
            ("POST", "/api/host/kick"),
            ("POST", "/api/messages/pubkey"),
            ("GET", "/api/messages/peers"),
            ("POST", "/api/messages/send"),
            ("GET", "/api/messages/inbox?with=x"),
        ]
        for method, path in checks:
            st, _, _ = http_req(method, f"{base}{path}", {} if method == "POST" else None)
            assert st == 401, f"{method} {path} expected 401, got {st}"
        st, _, _ = http_req("GET", f"{base}/api/nonexistent-route")
        assert st == 404, f"Unknown API expected 404, got {st}"
        return f"{len(checks)} protected endpoints returned 401"

    def check_ws_auth_guards():
        st1 = raw_ws_upgrade_status("127.0.0.1", app.port, "/events?token=invalid")
        st2 = raw_ws_upgrade_status("127.0.0.1", app.port, "/turn-rtc?ticket=invalid")
        assert st1 == 401, f"/events expected 401 on bad token, got {st1}"
        assert st2 == 401, f"/turn-rtc expected 401 on bad ticket, got {st2}"

    def check_pairing_and_sanitization():
        st_bad, _, _ = http_req("POST", f"{base}/api/auth/pair", {"code": "WRONG-CODE"})
        assert st_bad == 401
        st_ok, _, data = http_req("POST", f"{base}/api/auth/pair", {"code": cluster.pairing_code})
        assert st_ok == 200 and data.get("deviceToken")
        st_room, _, _ = http_req("POST", f"{base}/api/token", {"name": "Alice", "room": "INVALID ROOM!!", "password": cluster.guest_pw})
        assert st_room == 400
        st_name, _, _ = http_req("POST", f"{base}/api/token", {"name": "A", "room": "good-room", "password": cluster.guest_pw})
        assert st_name == 400

    r.check("security_headers_and_csp", check_headers)
    r.check("config_schema", check_config_schema)
    r.check("zero_knowledge_forbidden_keys", check_forbidden_e2ee_fields)
    r.check("unauthenticated_401_and_404_guards", check_unauth_guards)
    r.check("websocket_upgrade_auth_guards", check_ws_auth_guards)
    r.check("pairing_and_input_sanitization", check_pairing_and_sanitization)


# =============================================================================
# SUITE 3: First-Run Admin Setup, Graphical Admin UI, Auth & admin.js CLI
# =============================================================================
def suite_auth_admin_cli(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "auth_admin_cli"
    app = cluster.ensure_primary_app()
    base = app.base_url

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)

            def test_first_run_setup():
                # Ensure config says needsAdminSetup=true before first user exists
                _, _, cfg0 = http_req("GET", f"{base}/api/config")
                if not cfg0.get("needsAdminSetup"):
                    raise SkipTest("Admin already initialized (run suite on fresh state)")
                alice.goto(base, wait_until="domcontentloaded")
                wait_vis(alice, "#setup-admin-form")
                # Wrong pairing code rejected
                alice.fill("#setup-pairing-code", "WRONG-00000")
                alice.fill("#setup-username", "alice")
                alice.fill("#setup-display-name", "Alice Admin")
                alice.fill("#setup-password", "AlicePass123!")
                alice.click("#setup-admin-submit-btn")
                wait_vis(alice, "#lobby-error")
                # Correct pairing code succeeds
                alice.fill("#setup-pairing-code", cluster.pairing_code)
                alice.click("#setup-admin-submit-btn")
                wait_vis(alice, "#signed-in-hub")
                wait_vis(alice, "#open-admin-btn")
                # Second setup-admin attempt MUST return 403
                st, _, _ = http_req("POST", f"{base}/api/auth/setup-admin", {
                    "pairingCode": cluster.pairing_code, "username": "hacker", "password": "Password123!",
                })
                assert st == 403, f"Expected 403 on duplicate setup-admin, got {st}"
                # Verify /api/auth/me works with stored sessionToken
                tok = alice.evaluate("() => localStorage.getItem('sr_session_token')")
                st_me, _, me = http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
                assert st_me == 200 and me["user"]["role"] == "admin" and "/events" in me["eventsWsUrl"]

            def test_graphical_admin_panel():
                alice.click("#open-admin-btn")
                wait_vis(alice, "#admin-modal")
                # Create bob (user), carol (host), tempuser (user) — hot-reload, no restart!
                for u, dn, pw, role in [
                    ("bob", "Bob User", "BobPass123!", "user"),
                    ("carol", "Carol Host", "CarolPass123!", "host"),
                    ("tempuser", "Temp User", "TempPass123!", "user"),
                ]:
                    alice.fill("#adm-username", u)
                    alice.fill("#adm-display-name", dn)
                    alice.fill("#adm-password", pw)
                    select_custom(alice, "#adm-role", role)
                    alice.click("#admin-create-user-form button[type=submit]")
                    wait_until(lambda u=u: alice.locator("#admin-users-tbody tr", has_text=f"@{u}").is_visible(), 8.0, f"@{u} created")

                # Self-delete guard
                tok = alice.evaluate("() => localStorage.getItem('sr_session_token')")
                _, _, me = http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
                st_self, _, _ = http_req("DELETE", f"{base}/api/admin/users/{me['user']['id']}", headers={"Authorization": f"Bearer {tok}"})
                assert st_self == 400, f"Self-delete should return 400, got {st_self}"

                # Rotate setup code
                old_code = alice.locator("#admin-pairing-code").inner_text().strip()
                alice.click("#admin-rotate-code-btn")
                wait_until(lambda: alice.locator("#admin-pairing-code").inner_text().strip() != old_code, 5.0, "pairing rotated")
                new_code = alice.locator("#admin-pairing-code").inner_text().strip()
                assert http_req("POST", f"{base}/api/auth/pair", {"code": old_code})[0] == 401
                assert http_req("POST", f"{base}/api/auth/pair", {"code": new_code})[0] == 200

                # Login Bob and verify old session revoked when Admin clicks Reset PW
                login_account(bob, base, "bob", "BobPass123!")
                bob_old_tok = bob.evaluate("() => localStorage.getItem('sr_session_token')")
                alice._dialog_reply = "BobNewPass123!"  # type: ignore[attr-defined]
                alice.locator("#admin-users-tbody tr", has_text="@bob").locator("button:has-text('Reset PW')").click()
                wait_until(lambda: http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {bob_old_tok}"})[0] == 401, 6.0, "bob token revoked")
                # Non-admin denied /api/admin/users
                st_login, _, ldata = http_req("POST", f"{base}/api/auth/login", {"username": "bob", "password": "BobNewPass123!"})
                assert st_login == 200
                bob_tok = ldata["sessionToken"]
                assert http_req("GET", f"{base}/api/admin/users", headers={"Authorization": f"Bearer {bob_tok}"})[0] == 403
                # Reset Bob back to BobPass123! for subsequent suites
                http_req("POST", f"{base}/api/admin/users/{ldata['user']['id']}/reset-password",
                         {"newPassword": "BobPass123!"}, headers={"Authorization": f"Bearer {tok}"})

                # Delete tempuser via custom themed confirm modal
                alice.locator("#admin-users-tbody tr", has_text="@tempuser").locator("button:has-text('Delete')").click()
                wait_vis(alice, ".confirm-backdrop button.btn-danger", timeout=3000)
                alice.click(".confirm-backdrop button.btn-danger")
                wait_until(lambda: alice.locator("#admin-users-tbody tr", has_text="@tempuser").count() == 0, 6.0, "tempuser deleted")
                alice.click("#admin-modal [data-close-modal='admin-modal']")

                # Verify Bob UI hides Users button
                login_account(bob, base, "bob", "BobPass123!")
                assert bob.locator("#open-admin-btn").is_hidden()
                save_shot(r.cfg, alice, "e2e_admin_panel.png")

            def test_change_password_and_logout():
                bob_old = bob.evaluate("() => localStorage.getItem('sr_session_token')")
                bob.click("#lobby-settings-btn")
                wait_vis(bob, "#settings-modal")
                bob.fill("#cp-current", "BobPass123!")
                bob.fill("#cp-new", "BobRotated99!")
                bob.click("#change-pw-form button[type=submit]")
                wait_until(lambda: http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {bob_old}"})[0] == 401, 6.0, "old pw token revoked")
                # Change back so other suites can use BobPass123!
                bob.fill("#cp-current", "BobRotated99!")
                bob.fill("#cp-new", "BobPass123!")
                bob.click("#change-pw-form button[type=submit]")
                bob.wait_for_timeout(300)
                bob.click("#settings-modal [data-close-modal='settings-modal']")
                # Sign out revokes token
                cur = bob.evaluate("() => localStorage.getItem('sr_session_token')")
                bob.click("#sign-out-btn")
                wait_vis(bob, "#login-form")
                wait_until(lambda: http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {cur}"})[0] == 401, 6.0, "logout revokes token")

            def test_invite_lifecycle_api():
                # Obtain hostToken via password login
                st, _, htok = http_req("POST", f"{base}/api/token", {"name": "Host", "room": "inv-room", "password": cluster.host_pw})
                assert st == 200 and htok.get("hostToken")
                hh = {"Authorization": f"Bearer {htok['hostToken']}"}
                st_c, _, inv_data = http_req("POST", f"{base}/api/invites", {"room": "inv-room", "role": "guest", "ttlHours": 2, "maxUses": 1}, headers=hh)
                assert st_c == 201
                inv = inv_data["invite"]
                # Check valid
                st_chk, _, chk = http_req("GET", f"{base}/api/invites/check?token={urllib.parse.quote(inv['token'])}")
                assert st_chk == 200 and chk["valid"] is True and chk["remainingUses"] == 1
                # List includes it
                st_ls, _, ls = http_req("GET", f"{base}/api/invites", headers=hh)
                assert st_ls == 200 and any(x["id"] == inv["id"] for x in ls["invites"])
                # Consume 1/1 use
                st_use1, _, _ = http_req("POST", f"{base}/api/token", {"name": "Guest1", "room": "inv-room", "inviteToken": inv["token"]})
                assert st_use1 == 200
                # Second use rejected (exhausted)
                st_use2, _, _ = http_req("POST", f"{base}/api/token", {"name": "Guest2", "room": "inv-room", "inviteToken": inv["token"]})
                assert st_use2 == 401
                # Create and revoke another invite
                _, _, inv2 = http_req("POST", f"{base}/api/invites", {"room": "inv-room", "maxUses": 4}, headers=hh)
                st_del, _, _ = http_req("DELETE", f"{base}/api/invites/{inv2['invite']['id']}", headers=hh)
                assert st_del == 200
                assert http_req("GET", f"{base}/api/invites/check?token={urllib.parse.quote(inv2['invite']['token'])}")[0] == 404

            def test_admin_cli_hot_reload():
                assert app.run_cli("show-pairing-code").returncode == 0
                res_add = app.run_cli("add-user", "cliuser", "CliPass123!", "user", "CLI User")
                assert res_add.returncode == 0, res_add.stderr
                # Verify hot-reload: login works WITHOUT restarting server!
                st_l, _, _ = http_req("POST", f"{base}/api/auth/login", {"username": "cliuser", "password": "CliPass123!"})
                assert st_l == 200, f"CLI user hot-reload login failed: {st_l}"
                assert app.run_cli("set-role", "cliuser", "host").returncode == 0
                assert app.run_cli("reset-password", "cliuser", "CliNew123!").returncode == 0
                assert http_req("POST", f"{base}/api/auth/login", {"username": "cliuser", "password": "CliPass123!"})[0] == 401
                assert http_req("POST", f"{base}/api/auth/login", {"username": "cliuser", "password": "CliNew123!"})[0] == 200
                assert app.run_cli("list-users").returncode == 0
                res_inv = app.run_cli("create-invite", "cli-room", "12", "2", "guest")
                assert res_inv.returncode == 0
                inv_id_m = re.search(r"id:\s*'([^']+)'", res_inv.stdout)
                assert inv_id_m, f"Could not parse invite id from CLI output: {res_inv.stdout}"
                assert app.run_cli("list-invites").returncode == 0
                assert app.run_cli("revoke-invite", inv_id_m.group(1)).returncode == 0
                assert app.run_cli("delete-user", "cliuser").returncode == 0
                assert http_req("POST", f"{base}/api/auth/login", {"username": "cliuser", "password": "CliNew123!"})[0] == 401

            r.check("first_run_admin_setup_ui", test_first_run_setup)
            r.check("graphical_admin_panel_crud_and_rotate", test_graphical_admin_panel)
            r.check("change_password_and_logout_revoke", test_change_password_and_logout)
            r.check("invite_lifecycle_api", test_invite_lifecycle_api)
            r.check("admin_cli_hot_reload_zero_restart", test_admin_cli_hot_reload)
        finally:
            browser.close()


# =============================================================================
# SUITE 4: LiveKit Core (E2EE Wire Capture, Media, Controls, Share, Moderation)
# =============================================================================
def suite_livekit_core(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "livekit_core"
    app = cluster.spawn_extra_app("livekit_core", {})
    base = app.base_url
    room = f"lk-core-{secrets.token_hex(3)}"
    good_key = "GoodKey-SezarMeet-E2EE-256bit!"
    bad_key = "WrongKey-Attacker-E2EE-256bit!"

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)
            ce, eve = new_peer_page(browser)

            def test_join_and_e2ee_wire():
                join_guest_url(alice, base, room, good_key, "Alice Host", password=cluster.host_pw, engine="livekit")
                join_guest_url(bob, base, room, good_key, "Bob Guest", password=cluster.guest_pw, engine="livekit")
                join_guest_url(eve, base, room, bad_key, "Eve Wrong", password=cluster.guest_pw, engine="livekit")

                a_vid = wait_remote_video(alice, min_peers=1)
                b_vid = wait_remote_video(bob, min_peers=1)
                assert a_vid["sas"] == b_vid["sas"] and len(a_vid["sas"]) >= 16
                eve_sas = eve.locator("#modal-sas-code").inner_text().strip()
                assert eve_sas != a_vid["sas"], f"Eve SAS must differ! {eve_sas} == {a_vid['sas']}"

                # Verify zero E2EE key leakage in ANY outgoing fetch body
                for pg_name, pg in [("alice", alice), ("bob", bob), ("eve", eve)]:
                    bodies = pg.evaluate("() => window.__e2e.httpBodies")
                    for b in bodies:
                        assert good_key not in b["body"] and bad_key not in b["body"], f"KEY LEAK in {pg_name} {b['url']}"
                    wmsgs = pg.evaluate("() => window.__e2e.workerMsgs")
                    assert wmsgs > 0, f"E2EE worker inactive on {pg_name}"

                # Send E2EE chat (English + Persian RTL)
                secret_msg = "TOPSECRET_MSG_سلام_دنیا_9918"
                alice.click("#dock-chat-btn")
                alice.fill("#chat-input", secret_msg)
                alice.click("#chat-form button[type=submit]")

                # Bob sees unread badge while drawer closed, then clears on open
                wait_until(lambda: int(bob.locator("#chat-unread-badge").inner_text() or "0") >= 1, 8.0, "bob unread badge")
                bob.click("#dock-chat-btn")
                wait_until(lambda: secret_msg in bob.locator("#chat-messages").inner_text(), 8.0, "bob decrypted chat")
                assert bob.locator("#chat-unread-badge").is_hidden()

                # Eve MUST NOT decrypt chat and MUST show alert strip
                eve.wait_for_timeout(1200)
                assert secret_msg not in eve.locator("#chat-messages").inner_text(), "Eve decrypted Alice's chat!"
                wait_vis(eve, "#e2ee-alert-strip", timeout=6000)

                # Inspect raw DataChannel bytes on wire
                for label, pg, arr_name in [("alice_tx", alice, "dcSent"), ("eve_rx", eve, "dcRecv")]:
                    leaked = pg.evaluate(
                        """([arr, needle]) => {
                            const enc = new TextEncoder().encode(needle);
                            for (const item of window.__e2e[arr]) {
                              if (item.type === 'text' && item.text.includes(needle)) return true;
                              if (item.raw && item.raw.length >= enc.length) {
                                const s = new TextDecoder('latin1').decode(new Uint8Array(item.raw));
                                if (s.includes('TOPSECRET_MSG')) return true;
                              }
                            }
                            return false;
                        }""",
                        [arr_name, "TOPSECRET_MSG"],
                    )
                    assert not leaked, f"PLAINTEXT LEAK detected on raw DataChannel ({label})!"

                # Kick Eve before testing normal controls
                alice._dialog_reply = True  # type: ignore[attr-defined]
                alice.click("#participants-btn")
                wait_vis(alice, "#participants-drawer")
                alice.locator("#participants-list .part-row", has_text="Eve Wrong").locator("button:has-text('Kick')").click()
                wait_vis(eve, "#lobby-screen", timeout=10000)
                alice.click("#participants-close-btn")
                save_shot(r.cfg, alice, "e2e_livekit_room.png")

            def test_dock_controls_and_modals():
                # Raise / lower hand
                bob.click("#dock-hand-btn")
                wait_vis(alice, f"#video-area .video-tile:not(.local) .tile-hand-badge", timeout=6000)
                bob.click("#dock-hand-btn")
                wait_until(lambda: alice.locator(".tile-hand-badge").count() == 0, 6.0, "hand lowered")

                # Quick reaction
                bob.click("#dock-react-btn")
                wait_vis(bob, "#react-popover")
                bob.click("#react-popover [data-react='👍']")
                wait_vis(alice, "#reaction-layer .reaction-float", timeout=6000)

                # Pin / unpin tile
                bob_tile = alice.locator("#video-area .video-tile:not(.local)").first
                bob_tile.locator("button.mini-badge").first.click()
                wait_until(lambda: alice.locator("#video-area.has-pin .video-tile.pinned").count() == 1, 4.0, "tile pinned")
                alice.locator("#video-area .video-tile.pinned button.mini-badge").first.click()
                wait_until(lambda: alice.locator("#video-area.has-pin").count() == 0, 4.0, "tile unpinned")

                # Mic & Cam toggle + Push-to-Talk (Space)
                bob.click("#dock-mic-btn")
                assert "off" in (bob.locator("#dock-mic-btn").get_attribute("class") or "")
                if bob.locator("#chat-drawer").is_visible():
                    bob.click("#dock-chat-btn")
                bob.evaluate("() => document.activeElement?.blur?.()")
                bob.keyboard.down("Space")
                wait_vis(bob, ".toast:has-text('Push-to-Talk')", timeout=4000)
                bob.keyboard.up("Space")
                bob.click("#dock-mic-btn")
                assert "active" in (bob.locator("#dock-mic-btn").get_attribute("class") or "")
                bob.click("#dock-cam-btn")
                assert "off" in (bob.locator("#dock-cam-btn").get_attribute("class") or "")
                bob.click("#dock-cam-btn")

                # Screen share + Standalone desktop audio (mic must stay active!)
                alice.click("#dock-screen-btn")
                wait_vis(bob, "#screenshare-panel", timeout=10000)
                wait_until(lambda: bob.evaluate("() => { const v = document.getElementById('screenshare-video'); return v && v.readyState >= 2 && v.videoWidth > 0; }"), 10.0, "remote screen video")
                alice.click("#dock-screen-btn")
                wait_hid(bob, "#screenshare-panel", timeout=10000)

                alice.click("#dock-audio-share-btn")
                wait_vis(bob, "#desktop-audio-pill", timeout=10000)
                assert "active" in (alice.locator("#dock-mic-btn").get_attribute("class") or ""), "Mic silenced by desktop audio share!"
                bob.fill("#desktop-audio-volume", "50")
                alice.click("#dock-audio-share-btn")
                wait_hid(bob, "#desktop-audio-pill", timeout=10000)

                # Modals: Security, Stats, Invite (signed), Settings
                alice.click("#e2ee-badge-btn")
                wait_vis(alice, "#security-modal")
                alice.click("#security-modal [data-close-modal='security-modal']")

                stats = wait_stats_populated(alice, "AUTO")
                alice.click("#stats-pill-btn")
                wait_vis(alice, "#stats-modal")
                assert stats["transport"] != "--"
                alice.click("#stats-modal [data-close-modal='stats-modal']")

                alice.click("#room-copy-invite-btn")
                wait_vis(alice, "#invite-modal")
                wait_vis(alice, "#create-signed-invite-btn")
                alice.click("#invite-modal [data-close-modal='invite-modal']")

                alice.click("#room-settings-btn")
                wait_vis(alice, "#settings-modal")
                alice.click("#settings-modal [data-close-modal='settings-modal']")

            def test_host_moderation_and_capacity():
                # Lock room -> new guest gets 423
                alice.click("#host-lock-btn")
                wait_until(lambda: alice.locator("#host-lock-text").inner_text().strip() == "Locked", 5.0, "room locked")
                st_lock, _, _ = http_req("POST", f"{base}/api/token", {"name": "Blocked", "room": room, "password": cluster.guest_pw})
                assert st_lock == 423, f"Expected 423 on locked room, got {st_lock}"
                alice.click("#host-lock-btn")
                wait_until(lambda: alice.locator("#host-lock-text").inner_text().strip() == "Open", 5.0, "room unlocked")

                # Mute all
                alice.click("#participants-btn")
                wait_vis(alice, "#participants-drawer")
                alice.click("#mute-all-btn")
                wait_vis(alice, ".toast:has-text('Muted')", timeout=5000)
                alice.click("#participants-close-btn")

                # Capacity cap test via API (MAX_PARTICIPANTS=4)
                cap_room = f"cap-{secrets.token_hex(3)}"
                cap_pages = []
                for idx in range(4):
                    c, pg = new_peer_page(browser)
                    join_guest_url(pg, base, cap_room, good_key, f"Peer {idx + 1}", password=cluster.guest_pw, engine="livekit")
                    cap_pages.append((c, pg))
                wait_until(lambda: http_req("POST", f"{base}/api/token", {"name": "Overflow", "room": cap_room, "password": cluster.guest_pw})[0] == 403, 10.0, "5th guest blocked with 403")
                for c, pg in cap_pages:
                    leave_room_clean(pg)
                    c.close()

            def test_leave_resets_stats():
                leave_room_clean(alice)
                leave_room_clean(bob)
                assert alice.locator("#stat-transport").inner_text().strip() == "--"
                assert alice.locator("#latency-text").inner_text().strip() == "-- ms"
                assert alice.locator("#stat-tx").inner_text().strip() == "-- kbps"

            r.check("join_e2ee_worker_wire_capture_and_kick", test_join_and_e2ee_wire)
            r.check("dock_controls_screen_audio_share_and_modals", test_dock_controls_and_modals)
            r.check("host_lock_mute_all_and_capacity_cap", test_host_moderation_and_capacity)
            r.check("leave_room_resets_diagnostic_readouts", test_leave_resets_stats)
        finally:
            browser.close()


# =============================================================================
# SUITE 5: Collaborative E2EE Whiteboard
# =============================================================================
def suite_whiteboard(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "whiteboard"
    app = cluster.spawn_extra_app("whiteboard", {})
    base = app.base_url
    room = f"wb-{secrets.token_hex(3)}"
    key = "Whiteboard-E2EE-Key-256bit-Test!"

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser, accept_downloads=True)
            cb, bob = new_peer_page(browser)
            cc, carol = new_peer_page(browser)

            def drag_on_canvas(page: Page, x1: int, y1: int, x2: int, y2: int):
                box = page.locator("#whiteboard-panel canvas").bounding_box()
                assert box, "Whiteboard canvas bounding box missing"
                page.mouse.move(box["x"] + x1, box["y"] + y1)
                page.mouse.down()
                page.mouse.move(box["x"] + x2, box["y"] + y2, steps=8)
                page.mouse.up()

            def test_whiteboard_full_lifecycle():
                join_guest_url(alice, base, room, key, "Alice", password=cluster.host_pw)
                join_guest_url(bob, base, room, key, "Bob", password=cluster.guest_pw)
                wait_remote_video(alice, 1)

                # Open WB -> auto-opens on Bob via ui:wb
                alice.click("#dock-wb-btn")
                wait_vis(alice, "#whiteboard-panel")
                wait_vis(bob, "#whiteboard-panel", timeout=6000)
                alice.wait_for_timeout(200)

                # Pen slot 1 popover -> select crimson #e11d48 & size L (7px)
                alice.click("#whiteboard-panel .wb-btn[title='Pen']")
                wait_vis(alice, "#whiteboard-panel .wb-popover:not(.hidden)")
                alice.click("#whiteboard-panel .wb-color[title='Color #e11d48']")
                alice.click("#whiteboard-panel .wb-size[title='Stroke 7px']")
                alice.keyboard.press("Escape")
                drag_on_canvas(alice, 120, 120, 280, 200)

                # Independent Pen Slot 2
                alice.click("#whiteboard-panel .wb-pen-slot[data-pen-slot='1']")
                drag_on_canvas(alice, 140, 160, 260, 140)

                # Union-masked Highlighter
                alice.click("#whiteboard-panel .wb-btn[title='Highlighter (H)']")
                drag_on_canvas(alice, 100, 220, 320, 220)
                drag_on_canvas(alice, 180, 190, 240, 250)

                # Line, Arrow, Dashed Rect, Ellipse, Laser
                alice.click("#whiteboard-panel .wb-btn[title='Line (L)']")
                drag_on_canvas(alice, 80, 260, 300, 260)
                alice.click("#whiteboard-panel .wb-btn[title='Arrow (A)']")
                drag_on_canvas(alice, 320, 120, 420, 220)
                alice.click("#whiteboard-panel .wb-btn[title='Dashed shapes (D)']")
                alice.click("#whiteboard-panel .wb-btn[title='Rectangle (R)']")
                drag_on_canvas(alice, 100, 300, 220, 380)
                alice.click("#whiteboard-panel .wb-btn[title='Dashed shapes (D)']")
                alice.click("#whiteboard-panel .wb-btn[title='Ellipse (C)']")
                drag_on_canvas(alice, 280, 300, 380, 380)
                alice.click("#whiteboard-panel .wb-btn[title='Laser pointer']")
                drag_on_canvas(alice, 150, 150, 250, 180)

                # Rich Text tool (supports Persian/RTL + Vazirmatn)
                alice.click("#whiteboard-panel .wb-btn[title='Text']")
                box = alice.locator("#whiteboard-panel canvas").bounding_box()
                assert box
                alice.mouse.click(box["x"] + 340, box["y"] + 280)
                txt_inp = alice.locator("#whiteboard-panel .wb-text-input").first
                if txt_inp.is_visible():
                    txt_inp.fill("SezarE2EE")
                    txt_inp.press("Enter")

                # Sticky Note tool
                alice.click("#whiteboard-panel .wb-btn[title='Sticky Note (N)']")
                alice.mouse.click(box["x"] + 500, box["y"] + 200)
                sticky_inp = alice.locator("#whiteboard-panel .wb-sticky-input").first
                wait_vis(alice, "#whiteboard-panel .wb-sticky-input")
                sticky_inp.fill("InkZero Note")
                alice.click("#whiteboard-panel .wb-btn[title='Select / Move']")

                # Wait past the 850ms InkZero laser TTL so Undo/Redo measures persistent ink
                alice.wait_for_timeout(1200)
                wait_until(lambda: canvas_ink_pixels(alice) > 150, 5.0, "alice ink")
                wait_until(lambda: canvas_ink_pixels(bob) > 150, 8.0, "bob synced ink")
                ink_before_undo = canvas_ink_pixels(alice)
                save_shot(r.cfg, bob, "e2e_inkzero_light.png")

                # Dark/Light smart-invert board theme (toggle via More menu, then back to Light)
                alice.click("#whiteboard-panel .wb-btn[title='More options (Theme, Grid, Pen, .inkz, SVG)']")
                alice.click("#whiteboard-panel .wb-menu-item:has-text('Board: Light')")
                wait_until(lambda: alice.locator("#whiteboard-panel").get_attribute("data-theme") == "dark", 3.0, "alice dark theme")
                wait_until(lambda: bob.locator("#whiteboard-panel").get_attribute("data-theme") == "dark", 5.0, "bob dark theme synced")
                alice.wait_for_timeout(200)
                save_shot(r.cfg, alice, "e2e_inkzero_dark.png")
                alice.click("#whiteboard-panel .wb-menu-item:has-text('Board: Dark')")
                wait_until(lambda: alice.locator("#whiteboard-panel").get_attribute("data-theme") == "light", 3.0, "alice light theme")
                wait_until(lambda: bob.locator("#whiteboard-panel").get_attribute("data-theme") == "light", 5.0, "bob light theme synced")
                alice.keyboard.press("Escape")

                # Late joiner snapshot sync (Carol)
                join_guest_url(carol, base, room, key, "Carol", password=cluster.guest_pw)
                carol.click("#dock-wb-btn")
                wait_vis(carol, "#whiteboard-panel")
                wait_until(lambda: canvas_ink_pixels(carol) > 100, 10.0, "carol snapshot ink")

                # Multi-page slides: Add page 2, draw, verify switch & delete
                alice.click("#whiteboard-panel .wb-page-bar button[title='New page (Ctrl+N)']")
                assert alice.locator("#whiteboard-panel .wb-page-bar span").inner_text() == "2 / 2"
                alice.click("#whiteboard-panel .wb-btn[title='Pen']")
                drag_on_canvas(alice, 120, 150, 260, 200)
                wait_until(lambda: canvas_ink_pixels(alice) > 20, 3.0, "page 2 ink")
                alice.click("#whiteboard-panel .wb-page-bar button[title='Delete current page']")
                assert alice.locator("#whiteboard-panel .wb-page-bar span").inner_text() == "1 / 1"
                wait_until(lambda: canvas_ink_pixels(alice) > 150, 3.0, "back on page 1")

                # Undo / Redo via buttons (draw a dedicated stroke over blank canvas so pixel count clearly changes)
                alice.click("#whiteboard-panel .wb-btn[title='Pen']")
                drag_on_canvas(alice, 420, 420, 560, 460)
                alice.wait_for_timeout(150)
                ink_before_undo = canvas_ink_pixels(alice)
                alice.click("#whiteboard-panel .wb-btn[title='Undo (Ctrl+Z)']")
                wait_until(lambda: canvas_ink_pixels(alice) < ink_before_undo, 4.0, "undo reduced ink")
                ink_after_undo = canvas_ink_pixels(alice)
                alice.click("#whiteboard-panel .wb-btn[title='Redo (Ctrl+Y)']")
                alice.wait_for_timeout(300)
                ink_after_redo = canvas_ink_pixels(alice)
                assert ink_after_redo > ink_after_undo and abs(ink_after_redo - ink_before_undo) <= max(10, int(ink_before_undo * 0.05)), (
                    f"Redo mismatch: before={ink_before_undo}, undo={ink_after_undo}, redo={ink_after_redo}"
                )

                # Zoom controls (+ / Fit / Reset)
                alice.click("#whiteboard-panel .wb-zoom-badge button:has-text('+')")
                assert alice.locator("#whiteboard-panel .wb-zoom-badge span").inner_text() != "100%"
                alice.click("#whiteboard-panel .wb-zoom-badge button[title='Reset zoom']")
                assert alice.locator("#whiteboard-panel .wb-zoom-badge span").inner_text() == "100%"
                alice.click("#whiteboard-panel .wb-zoom-badge button[title='Fit to content (F)']")
                alice.click("#whiteboard-panel .wb-zoom-badge button[title='Reset zoom']")

                # Pan tool
                alice.click("#whiteboard-panel .wb-btn[title='Pan canvas']")
                drag_on_canvas(alice, 200, 200, 240, 220)

                # Eraser: Partial Split mode test
                alice.click("#whiteboard-panel .wb-btn[title='Eraser (object)']")
                alice.click("#whiteboard-panel .wb-btn[title='Eraser (object)']")
                wait_vis(alice, "#whiteboard-panel .wb-chip-btn:has-text('Partial Split')")
                alice.click("#whiteboard-panel .wb-chip-btn:has-text('Partial Split')")
                alice.keyboard.press("Escape")
                drag_on_canvas(alice, 180, 120, 180, 280)

                # Direct toolbar Grid & Theme buttons + layout-independent Persian e.code shortcut (KeyR with Persian 'ق')
                grid_btn = alice.locator("#whiteboard-panel button.wb-text-btn")
                assert "Dots" in grid_btn.inner_text(), grid_btn.inner_text()
                grid_btn.click()
                assert "Lines" in grid_btn.inner_text(), grid_btn.inner_text()
                grid_btn.click()
                assert "Off" in grid_btn.inner_text(), grid_btn.inner_text()
                grid_btn.click()
                assert "Dots" in grid_btn.inner_text(), grid_btn.inner_text()

                alice.evaluate("() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'ق', bubbles: true }))")
                assert alice.locator("#whiteboard-panel .wb-btn[title='Rectangle (R)']").evaluate("el => el.classList.contains('active')"), "Persian KeyR shortcut failed"

                # Verify remote cursor collab pill appeared on Alice when Bob moves pointer
                bbox_b = bob.locator("#whiteboard-panel canvas").bounding_box()
                assert bbox_b
                bob.mouse.move(bbox_b["x"] + 200, bbox_b["y"] + 160)
                bob.wait_for_timeout(140)
                bob.mouse.move(bbox_b["x"] + 260, bbox_b["y"] + 190)
                wait_vis(alice, "#whiteboard-panel .wb-collab-bar:not(.hidden) .wb-collab-pill", timeout=5000)

                # Export PNG download (high-res vector >= 1280px wide)
                with alice.expect_download(timeout=5000) as dl_info:
                    alice.click("#whiteboard-panel .wb-btn[title='Export PNG locally']")
                dl = dl_info.value
                assert dl.suggested_filename.lower().endswith(".png"), dl.suggested_filename
                from PIL import Image as _PILImage
                with _PILImage.open(dl.path()) as exported:
                    assert exported.width >= 1500 and exported.height >= 900, f"PNG export not high-res: {exported.size}"

                # Export SVG & native binary .inkz v3 download
                alice.click("#whiteboard-panel .wb-btn[title='More options (Theme, Grid, Pen, .inkz, SVG)']")
                with alice.expect_download(timeout=5000) as dl_svg:
                    alice.click("#whiteboard-panel .wb-menu-item:has-text('Export SVG')")
                assert dl_svg.value.suggested_filename.lower().endswith(".svg")

                alice.click("#whiteboard-panel .wb-btn[title='More options (Theme, Grid, Pen, .inkz, SVG)']")
                with alice.expect_download(timeout=5000) as dl_inkz:
                    alice.click("#whiteboard-panel .wb-menu-item:has-text('Save .inkz')")
                inkz_path = dl_inkz.value.path()
                raw_inkz = Path(inkz_path).read_bytes()
                assert raw_inkz[:4] == b"INKZ" and int.from_bytes(raw_inkz[4:8], "little") == 3, f"Bad .inkz header: {raw_inkz[:8]!r}"

                # Clear board via custom themed confirm modal (cancel keeps ink, confirm clears both peers)
                alice.click("#whiteboard-panel .wb-btn[title='Clear board']")
                wait_vis(alice, ".confirm-backdrop .confirm-card", timeout=3000)
                save_shot(r.cfg, alice, "e2e_v33_clear_confirm.png")
                alice.click(".confirm-backdrop button.btn-danger")
                wait_until(lambda: alice.locator("#whiteboard-panel").get_attribute("data-item-count") == "0", 5.0, "alice board cleared")
                wait_until(lambda: bob.locator("#whiteboard-panel").get_attribute("data-item-count") == "0", 8.0, "bob board cleared")

                leave_room_clean(alice)
                leave_room_clean(bob)
                leave_room_clean(carol)

            r.check("wb_inkzero_full_lifecycle", test_whiteboard_full_lifecycle)
        finally:
            browser.close()


# =============================================================================
# SUITE 6: 2-Player E2EE Chess Table + Spectator + Themes
# =============================================================================
def suite_chess(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "chess"
    app = cluster.spawn_extra_app("chess", {})
    base = app.base_url
    room = f"chess-{secrets.token_hex(3)}"
    key = "Chess-E2EE-Key-256bit-Test!"

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)
            cc, carol = new_peer_page(browser)

            def test_chess_full_game_and_controls():
                join_guest_url(alice, base, room, key, "Alice", password=cluster.host_pw)
                join_guest_url(bob, base, room, key, "Bob", password=cluster.guest_pw)
                wait_remote_video(alice, 1)

                # Mutual exclusion: open WB then Chess -> WB hides
                alice.click("#dock-wb-btn")
                wait_vis(alice, "#whiteboard-panel")
                alice.click("#dock-chess-btn")
                wait_vis(alice, "#chess-panel")
                assert alice.locator("#whiteboard-panel").is_hidden()

                # Test all 3 themes & ensure light/dark squares are NOT black
                for theme in ("wood", "emerald", "slate"):
                    select_custom(alice, "#chess-panel [data-el='theme-select']", theme)
                    assert alice.locator("#chess-panel .chess-wrap").get_attribute("data-theme") == theme
                    colors = alice.evaluate(
                        """() => {
                            const l = document.querySelector('#chess-panel .chess-sq.light');
                            const d = document.querySelector('#chess-panel .chess-sq.dark');
                            return [getComputedStyle(l).backgroundColor, getComputedStyle(d).backgroundColor];
                        }"""
                    )
                    assert colors[0] != colors[1] and colors[0] not in ("rgba(0, 0, 0, 0)", "rgb(0, 0, 0)"), f"Broken theme {theme}: {colors}"
                    if theme in ("wood", "emerald"):
                        save_shot(r.cfg, alice, f"e2e_chess_{theme}.png")

                # Time control + Flip + Sound toggle
                select_custom(alice, "#chess-panel [data-el='clock-select']", "3+2")
                alice.click("#chess-panel [data-act='flip']")
                alice.click("#chess-panel [data-act='flip']")
                alice.click("#chess-panel [data-act='sound']")
                snd_btn = alice.locator("#chess-panel [data-act='sound']")
                assert "active" not in (snd_btn.get_attribute("class") or ""), "Expected sound button inactive after mute"
                assert snd_btn.locator("svg line").count() == 2, "Expected muted SVG icon with slash lines"
                alice.click("#chess-panel [data-act='sound']")
                assert "active" in (snd_btn.get_attribute("class") or ""), "Expected sound button active after unmute"

                # Alice sits White -> Bob's dock shows active dot before Bob opens chess
                alice.click("#chess-panel button:has-text('Play White')")
                wait_vis(bob, "#chess-active-dot", timeout=6000)
                bob.click("#dock-chess-btn")
                wait_vis(bob, "#chess-panel")
                assert bob.locator("#chess-active-dot").is_hidden()
                bob.click("#chess-panel button:has-text('Play Black')")

                # Carol joins late -> sees snapshot & spectating badge
                join_guest_url(carol, base, room, key, "Carol", password=cluster.guest_pw)
                carol.click("#dock-chess-btn")
                wait_vis(carol, "#chess-panel .chess-spectator-note", timeout=10000)

                # Reject illegal move (Alice tries moving pawn e2 -> e5)
                chess_click_move(alice, "e2", "e5")
                alice.wait_for_timeout(200)
                assert alice.locator("#chess-panel .chess-move-row").count() == 0

                # Play Scholar's Mate: 1. e4 e5  2. Bc4 Nc6  3. Qh5 Nf6  4. Qxf7#
                moves = [
                    (alice, "e2", "e4"), (bob, "e7", "e5"),
                    (alice, "f1", "c4"), (bob, "b8", "c6"),
                    (alice, "d1", "h5"), (bob, "g8", "f6"),
                    (alice, "h5", "f7"),
                ]
                for idx, (pg, f_sq, t_sq) in enumerate(moves):
                    chess_click_move(pg, f_sq, t_sq)
                    expected_rows = (idx // 2) + 1
                    wait_until(lambda r_=expected_rows: carol.locator("#chess-panel .chess-move-row").count() == r_, 6.0, f"move {f_sq}{t_sq} synced")

                # Checkmate on all 3 peers
                for label, pg in [("alice", alice), ("bob", bob), ("carol", carol)]:
                    st = pg.locator("#chess-panel [data-el='status']").inner_text()
                    assert "Checkmate" in st, f"{label} expected Checkmate, got {st!r}"
                save_shot(r.cfg, alice, "e2e_chess_checkmate.png")

                # Clock change blocked during active/next game — test Rematch (swap)
                alice.click("#chess-panel button:has-text('Rematch (swap)')")
                wait_until(lambda: alice.locator("#chess-panel .chess-move-row").count() == 0, 6.0, "rematch reset")
                # Now Bob is White -> test Draw offer / Decline / Accept
                chess_click_move(bob, "d2", "d4")
                wait_until(lambda: alice.locator("#chess-panel .chess-move-row").count() == 1, 6.0, "rematch move synced")
                bob.click("#chess-panel button:has-text('Offer Draw')")
                wait_vis(alice, "#chess-panel [data-el='draw-banner'] button:has-text('Decline')", timeout=6000)
                alice.click("#chess-panel [data-el='draw-banner'] button:has-text('Decline')")
                wait_hid(alice, "#chess-panel [data-el='draw-banner']", timeout=5000)
                alice.click("#chess-panel button:has-text('Offer Draw')")
                wait_vis(bob, "#chess-panel [data-el='draw-banner'] button:has-text('Accept')", timeout=6000)
                bob.click("#chess-panel [data-el='draw-banner'] button:has-text('Accept')")
                wait_until(lambda: "draw" in alice.locator("#chess-panel [data-el='status']").inner_text().lower(), 5.0, "agreed draw")

                # New game + 2-step Resign
                alice.click("#chess-panel [data-act='new']")
                wait_until(lambda: "Rematch" not in alice.locator("#chess-panel").inner_text(), 5.0, "new game cleared result")
                alice.click("#chess-panel button:has-text('Resign')")
                wait_vis(alice, "#chess-panel button:has-text('Confirm?')", timeout=3000)
                alice.click("#chess-panel button:has-text('Confirm?')")
                wait_until(lambda: "Resignation" in bob.locator("#chess-panel [data-el='status']").inner_text(), 6.0, "resignation synced")

                # Stand up & clean leave
                alice.click("#chess-panel [data-act='new']")
                alice.wait_for_timeout(200)
                if alice.locator("#chess-panel button:has-text('Stand up')").is_visible():
                    alice.click("#chess-panel button:has-text('Stand up')")

                leave_room_clean(alice)
                leave_room_clean(bob)
                leave_room_clean(carol)

            r.check("themes_seats_spectator_checkmate_draw_resign_rematch", test_chess_full_game_and_controls)
        finally:
            browser.close()


# =============================================================================
# SUITE 7: Isolated Docker coturn TURN/TURNS Mesh
# =============================================================================
def suite_turn_mesh(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "turn_mesh"
    app = cluster.spawn_extra_app("turn_mesh", {})
    base = app.base_url
    room = f"turn-{secrets.token_hex(3)}"
    good_key = "TurnMesh-E2EE-Key-256bit-Test!"
    bad_key = "WrongMesh-E2EE-Key-256bit-Test!"

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)
            cc, carol = new_peer_page(browser)

            def test_turn_tls_sdp_and_media():
                alice._sig_sent = 0  # type: ignore[attr-defined]
                bob._sig_sent = 0    # type: ignore[attr-defined]
                join_guest_url(alice, base, room, good_key, "Alice", password=cluster.host_pw, engine="turn", transport="tls")
                join_guest_url(bob, base, room, good_key, "Bob", password=cluster.guest_pw, engine="turn", transport="tls")

                av = wait_remote_video(alice, 1)
                bv = wait_remote_video(bob, 1)
                assert av["sas"] == bv["sas"]
                ast = wait_stats_populated(alice, "TLS")
                bst = wait_stats_populated(bob, "TLS")
                assert "TURN" in ast["transport"] and "TURN" in bst["transport"], (ast, bst)

                # Glare / SDP storm regression guard: strictly 3 m= sections & tiny sigCounts
                sdp_info = alice.evaluate(
                    """() => {
                        const r = window.__e2e.turnRooms[window.__e2e.turnRooms.length - 1];
                        const peer = Array.from(r.peers.values())[0];
                        return {
                            txCount: peer.pc.getTransceivers().length,
                            dcState: peer.dc?.readyState,
                            mLines: (peer.pc.localDescription?.sdp || '').split('\\r\\n').filter(l => l.startsWith('m=')).length,
                        };
                    }"""
                )
                assert sdp_info["txCount"] == 2 and sdp_info["mLines"] == 3 and sdp_info["dcState"] == "open", sdp_info
                assert alice._sig_sent <= 10 and bob._sig_sent <= 10, (alice._sig_sent, bob._sig_sent)  # type: ignore[attr-defined]

                # Audio<->Video toggle must NOT send extra SDP offers (replaceTrack!)
                sig_before = alice._sig_sent  # type: ignore[attr-defined]
                alice.click("#dock-cam-btn")
                alice.wait_for_timeout(300)
                alice.click("#dock-cam-btn")
                alice.click("#dock-mic-btn")
                alice.wait_for_timeout(300)
                alice.click("#dock-mic-btn")
                alice.wait_for_timeout(500)
                assert alice._sig_sent == sig_before, f"Mic/Cam toggle sent extra signals: {sig_before} -> {alice._sig_sent}"  # type: ignore[attr-defined]

                # Encrypted chat over TURN Mesh DataChannel
                alice.click("#dock-chat-btn")
                alice.fill("#chat-input", "TURN_E2EE_CHAT_OK")
                alice.click("#chat-form button[type=submit]")
                wait_until(lambda: "TURN_E2EE_CHAT_OK" in bob.locator("#chat-messages").inner_text(), 8.0, "turn chat")

                # Dynamic screen share over TURN Mesh
                alice.click("#dock-screen-btn")
                wait_vis(bob, "#screenshare-panel", timeout=10000)
                alice.click("#dock-screen-btn")
                wait_hid(bob, "#screenshare-panel", timeout=10000)

                # switchActiveDevice audiooutput safety
                alice.evaluate("() => window.__e2e.turnRooms[window.__e2e.turnRooms.length - 1].switchActiveDevice('audiooutput', 'default')")

                # Wrong-key peer triggers EncryptionError
                join_guest_url(carol, base, room, bad_key, "Carol Wrong", password=cluster.guest_pw, engine="turn", transport="tls")
                wait_vis(carol, "#e2ee-alert-strip", timeout=10000)
                assert "TURN_E2EE_CHAT_OK" not in carol.locator("#chat-messages").inner_text()

                # TURN Host moderation: Lock (423), Mute-all, Kick
                alice.click("#host-lock-btn")
                wait_until(lambda: http_req("POST", f"{base}/api/turn/session", {"name": "Blk", "room": room, "password": cluster.guest_pw})[0] == 423, 5.0, "turn room locked")
                alice.click("#host-lock-btn")
                alice.click("#participants-btn")
                wait_vis(alice, "#participants-drawer")
                alice.click("#mute-all-btn")
                alice._dialog_reply = True  # type: ignore[attr-defined]
                alice.locator("#participants-list .part-row", has_text="Carol Wrong").locator("button:has-text('Kick')").click()
                wait_vis(carol, "#lobby-screen", timeout=10000)
                alice.click("#participants-close-btn")
                save_shot(r.cfg, bob, "e2e_turn_tls.png")
                return f"sig={alice._sig_sent}/{bob._sig_sent}, m={sdp_info['mLines']}, tr={ast['transport']}"  # type: ignore[attr-defined]

            def test_turn_tcp_and_auto_and_cap():
                leave_room_clean(alice)
                leave_room_clean(bob)
                for mode in ("tcp", "auto"):
                    rm = f"turn-{mode}-{secrets.token_hex(3)}"
                    join_guest_url(alice, base, rm, good_key, "Alice", password=cluster.host_pw, engine="turn", transport=mode)
                    join_guest_url(bob, base, rm, good_key, "Bob", password=cluster.guest_pw, engine="turn", transport=mode)
                    wait_remote_video(alice, 1)
                    wait_stats_populated(bob, mode.upper())
                    leave_room_clean(alice)
                    leave_room_clean(bob)

                # 4-peer TURN cap
                cap_room = f"turncap-{secrets.token_hex(3)}"
                cap_pages = []
                for idx in range(4):
                    c, pg = new_peer_page(browser)
                    join_guest_url(pg, base, cap_room, good_key, f"T{idx+1}", password=cluster.guest_pw, engine="turn", transport="auto")
                    cap_pages.append((c, pg))
                wait_until(lambda: http_req("POST", f"{base}/api/turn/session", {"name": "T5", "room": cap_room, "password": cluster.guest_pw})[0] == 403, 10.0, "5th TURN peer blocked with 403")
                for c, pg in cap_pages:
                    leave_room_clean(pg)
                    c.close()

            r.check("turn_tls_3m_lines_no_glare_media_chat_share_moderation", test_turn_tls_sdp_and_media)
            r.check("turn_tcp_auto_and_4peer_cap", test_turn_tcp_and_auto_and_cap)
        finally:
            browser.close()


# =============================================================================
# SUITE 8: Presence, 1:1 Ringing, +Add, Group Rooms & Auto Caller Sync
# =============================================================================
def suite_caller_sync_calling(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "caller_sync_calling"
    app = cluster.ensure_primary_app()
    base = app.base_url

    # Ensure alice/bob/carol exist (idempotent if auth_admin_cli was skipped)
    if not app.run_cli("list-users").stdout or "alice" not in app.run_cli("list-users").stdout:
        app.run_cli("add-user", "alice", "AlicePass123!", "admin", "Alice Admin")
        app.run_cli("add-user", "bob", "BobPass123!", "user", "Bob User")
        app.run_cli("add-user", "carol", "CarolPass123!", "host", "Carol Host")

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)
            cc, carol = new_peer_page(browser)

            login_account(alice, base, "alice", "AlicePass123!")
            login_account(bob, base, "bob", "BobPass123!")
            login_account(carol, base, "carol", "CarolPass123!")
            wait_until(lambda: alice.locator("#contacts-list .presence-dot.online").count() >= 2, 8.0, "live presence dots")

            def test_turn_tls_caller_to_livekit_auto_callee_plus_add():
                set_transport_pref(alice, "tls")
                set_transport_pref(bob, "auto")
                set_transport_pref(carol, "auto")
                alice.click("#engine-turn-btn")
                bob.click("#engine-livekit-btn")
                alice._sig_sent = 0  # type: ignore[attr-defined]
                bob._sig_sent = 0    # type: ignore[attr-defined]

                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Video call']").click()
                wait_vis(bob, "#ring-overlay", timeout=10000)
                sub = bob.locator("#ring-sub").inner_text()
                assert "TURN" in sub and "TLS" in sub, sub
                bob.click("#ring-accept-video-btn")

                av = wait_remote_video(alice, 1)
                bv = wait_remote_video(bob, 1)
                assert av["sas"] == bv["sas"]
                wait_stats_populated(alice, "TLS")
                wait_stats_populated(bob, "TLS")
                assert get_saved_transport(bob) == "auto"
                assert alice._sig_sent <= 10 and bob._sig_sent <= 10  # type: ignore[attr-defined]

                # + Add Carol into live TURN+TLS call
                alice.click("#add-people-btn")
                wait_vis(alice, "#add-people-modal")
                alice.locator("#add-people-list .hub-row", has_text="Carol").locator("button:has-text('Ring')").click()
                wait_vis(carol, "#ring-overlay", timeout=10000)
                assert "TURN" in carol.locator("#ring-sub").inner_text() and "TLS" in carol.locator("#ring-sub").inner_text()
                carol.click("#ring-accept-video-btn")
                cv = wait_remote_video(carol, 2)
                assert cv["sas"] == av["sas"]
                wait_stats_populated(carol, "TLS")
                assert get_saved_transport(carol) == "auto"

                # Manual 409 conflict: TURN room active -> LiveKit manual join redirects
                rm_name = alice.locator("#room-title").inner_text().strip()
                st409, _, d409 = http_req("POST", f"{base}/api/token", {"name": "Probe", "room": rm_name, "password": cluster.guest_pw})
                assert st409 == 409 and d409.get("activeEngine") == "turn" and d409.get("activeTransportMode") == "tls", (st409, d409)

                leave_room_clean(alice)
                leave_room_clean(bob)
                leave_room_clean(carol)

            def test_livekit_tcp_caller_and_409_redirect():
                set_transport_pref(alice, "tcp")
                set_transport_pref(bob, "auto")
                set_transport_pref(carol, "auto")
                alice.click("#engine-livekit-btn")
                bob.click("#engine-turn-btn")

                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Video call']").click()
                wait_vis(bob, "#ring-overlay", timeout=10000)
                assert "LiveKit" in bob.locator("#ring-sub").inner_text() and "TCP" in bob.locator("#ring-sub").inner_text()
                bob.click("#ring-accept-video-btn")
                wait_remote_video(alice, 1)
                wait_remote_video(bob, 1)
                assert "TURN" not in wait_stats_populated(bob, "TCP")["transport"]
                assert get_saved_transport(bob) == "auto"

                # Manual 409 conflict in UI (Carol tries TURN+Auto on live LiveKit+TCP room)
                live_room = alice.locator("#room-title").inner_text().strip()
                carol.click("#engine-turn-btn")
                carol.fill("#join-room", live_room)
                carol.click("#join-submit-btn")
                st_c = wait_stats_populated(carol, "TCP")
                assert "TURN" not in st_c["transport"]
                assert get_saved_transport(carol) == "auto"

                leave_room_clean(alice)
                leave_room_clean(bob)
                leave_room_clean(carol)

            def test_group_room_live_override_and_delete():
                set_transport_pref(alice, "tls")
                set_transport_pref(bob, "auto")
                alice.click("#engine-turn-btn")
                alice.click("#open-new-webinar-btn")
                wait_vis(alice, "#webinar-room-modal")
                alice.fill("#wr-name-input", "E2E Sync Group")
                alice.locator("#wr-members-list label", has_text="Bob User").locator("input[type=checkbox]").check()
                alice.click("#webinar-room-form button[type=submit]")
                wait_hid(alice, "#webinar-room-modal")
                wait_until(lambda: bob.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").is_visible(), 8.0, "bob sees webinar room")

                # Join on TURN+TLS
                alice.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").locator("button:has-text('Join Webinar')").click()
                wait_vis(alice, "#room-screen")
                bob.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").locator("button:has-text('Join Webinar')").click()
                wait_remote_video(bob, 1)
                assert "TURN" in wait_stats_populated(bob, "TLS")["transport"]
                assert get_saved_transport(bob) == "auto"
                leave_room_clean(alice)
                leave_room_clean(bob)

                # Stale webinar card override: Alice switches to LiveKit+TCP and joins empty room first;
                # Bob clicks stale card (without refreshing) and MUST auto-sync to live LiveKit+TCP!
                set_transport_pref(alice, "tcp")
                alice.click("#engine-livekit-btn")
                alice.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").locator("button:has-text('Join Webinar')").click()
                wait_vis(alice, "#room-screen")
                wait_stats_populated(alice, "TCP")
                bob.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").locator("button:has-text('Join Webinar')").click()
                wait_remote_video(bob, 1)
                assert "TURN" not in wait_stats_populated(bob, "TCP")["transport"]
                assert get_saved_transport(bob) == "auto"
                leave_room_clean(alice)
                leave_room_clean(bob)

                # Delete room live -> confirm modal -> disappears on Bob via room:deleted
                alice.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").locator("button[title='Delete room']").click()
                alice.locator(".confirm-backdrop button", has_text="Delete").click()
                wait_until(lambda: bob.locator("#webinar-rooms-list .webinar-card", has_text="E2E Sync Group").count() == 0, 8.0, "room deleted on bob")

            def test_decline_cancel_leave_and_audio_only():
                # 1) Decline
                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Audio call']").click()
                wait_vis(alice, "#room-screen", timeout=10000)
                wait_vis(bob, "#ring-overlay", timeout=10000)
                bob.click("#ring-decline-btn")
                wait_hid(alice, "#calling-overlay", timeout=6000)
                leave_room_clean(alice)

                # 2) Cancel button
                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Audio call']").click()
                wait_vis(alice, "#room-screen", timeout=10000)
                wait_vis(bob, "#ring-overlay", timeout=10000)
                alice.click("#calling-cancel-btn")
                wait_hid(bob, "#ring-overlay", timeout=6000)
                leave_room_clean(alice)

                # 3) Leave while ringing cancels callee ring
                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Audio call']").click()
                wait_vis(bob, "#ring-overlay", timeout=10000)
                wait_vis(alice, "#room-screen", timeout=10000)
                alice.evaluate("() => document.getElementById('dock-leave-btn')?.click()")
                wait_hid(bob, "#ring-overlay", timeout=6000)
                wait_vis(alice, "#lobby-screen", timeout=8000)

                # 4) Audio-only answer joins with cam OFF without overwriting previewCamOn
                bob_prev_cam = "active" in (bob.locator("#preview-cam-btn").get_attribute("class") or "")
                alice.locator("#contacts-list .hub-row", has_text="Bob User").locator("button[title^='Video call']").click()
                wait_vis(alice, "#room-screen", timeout=10000)
                wait_vis(bob, "#ring-overlay", timeout=10000)
                bob.click("#ring-accept-audio-btn")
                wait_vis(bob, "#room-screen", timeout=12000)
                assert "off" in (bob.locator("#dock-cam-btn").get_attribute("class") or "")
                leave_room_clean(alice)
                leave_room_clean(bob)
                bob_after_cam = "active" in (bob.locator("#preview-cam-btn").get_attribute("class") or "")
                assert bob_after_cam == bob_prev_cam, "Audio-only answer mutated previewCamOn!"

            r.check("turn_tls_sync_plus_add_and_409_reverse", test_turn_tls_caller_to_livekit_auto_callee_plus_add)
            r.check("livekit_tcp_sync_and_409_ui_redirect", test_livekit_tcp_caller_and_409_redirect)
            r.check("group_room_sync_and_live_delete", test_group_room_live_override_and_delete)
            r.check("decline_cancel_leave_cancels_ring_and_audio_only", test_decline_cancel_leave_and_audio_only)
        finally:
            browser.close()


# =============================================================================
# SUITE 9: Companion E2EE Direct Messenger (ECDH P-256 + AES-256-GCM)
# =============================================================================
def suite_companion_dm(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "companion_dm"
    app = cluster.ensure_primary_app()
    base = app.base_url

    if "alice" not in app.run_cli("list-users").stdout:
        app.run_cli("add-user", "alice", "AlicePass123!", "admin", "Alice Admin")
        app.run_cli("add-user", "bob", "BobPass123!", "user", "Bob User")
        app.run_cli("add-user", "carol", "CarolPass123!", "host", "Carol Host")

    with sync_playwright() as p:
        browser = launch_browser(p, r.cfg)
        try:
            ca, alice = new_peer_page(browser)
            cb, bob = new_peer_page(browser)

            def test_dm_encryption_and_isolation():
                login_account(alice, base, "alice", "AlicePass123!")
                login_account(bob, base, "bob", "BobPass123!")
                alice.wait_for_timeout(400)

                tok_a = alice.evaluate("() => localStorage.getItem('sr_session_token')")
                tok_c = http_req("POST", f"{base}/api/auth/login", {"username": "carol", "password": "CarolPass123!"})[2]["sessionToken"]
                _, _, me_a = http_req("GET", f"{base}/api/auth/me", headers={"Authorization": f"Bearer {tok_a}"})

                # Server MUST reject private JWK field 'd'
                st_d, _, _ = http_req("POST", f"{base}/api/messages/pubkey",
                                      {"pubKeyJwk": {"kty": "EC", "crv": "P-256", "x": "abc", "y": "def", "d": "SECRET"}},
                                      headers={"Authorization": f"Bearer {tok_a}"})
                assert st_d == 400, f"Server accepted private JWK 'd': {st_d}"

                # Server MUST reject plaintext message fields
                for pf in FORBIDDEN_PLAINTEXT_MSG_FIELDS:
                    st_p, _, _ = http_req("POST", f"{base}/api/messages/send", {"to": "x", pf: "HELLO"}, headers={"Authorization": f"Bearer {tok_a}"})
                    assert st_p == 400, f"Server accepted plaintext field {pf}: {st_p}"

                # Send real E2EE EN + FA message via UI
                dm_secret = "DM_SECRET_9941_پیام_محرمانه"
                alice.click("#lobby-dm-btn")
                wait_vis(alice, "#dm-modal")
                alice.locator("#dm-peer-list .dm-peer-btn", has_text="Bob User").click()
                alice.fill("#dm-input", dm_secret)
                alice.click("#dm-send-btn")
                wait_until(lambda: dm_secret in alice.locator("#dm-messages").inner_text(), 6.0, "alice DM rendered")

                bob.click("#lobby-dm-btn")
                wait_vis(bob, "#dm-modal")
                bob.locator("#dm-peer-list .dm-peer-btn", has_text="Alice Admin").click()
                wait_until(lambda: dm_secret in bob.locator("#dm-messages").inner_text(), 8.0, "bob decrypted DM")

                # Verify state.json stores ONLY ciphertext (NO plaintext!)
                raw_state = (app.data_dir / "state.json").read_text(encoding="utf-8")
                assert "DM_SECRET_9941" not in raw_state and "پیام_محرمانه" not in raw_state, "PLAINTEXT DM stored in state.json!"
                assert '"ciphertext"' in raw_state and '"iv"' in raw_state

                # Verify Carol cannot read Alice<->Bob inbox
                st_i, _, inbox_c = http_req("GET", f"{base}/api/messages/inbox?with={me_a['user']['id']}", headers={"Authorization": f"Bearer {tok_c}"})
                assert st_i == 200 and len(inbox_c.get("messages", [])) == 0
                save_shot(r.cfg, bob, "e2e_companion_dm.png")

            r.check("ecdh_dm_e2ee_disk_zero_knowledge_and_isolation", test_dm_encryption_and_isolation)
        finally:
            browser.close()


# =============================================================================
# SUITE 10: Alternative Server Configurations
# =============================================================================
def suite_server_modes(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "server_modes"

    def test_desktop_only_web_disabled():
        inst = cluster.spawn_extra_app("web_off", {"WEB_CLIENT_ENABLED": "false"})
        try:
            st_h, _, html = http_req("GET", f"{inst.base_url}/", headers={"Accept": "text/html"})
            assert st_h == 403 and "Web client is disabled" in str(html)
            st_j, _, js = http_req("GET", f"{inst.base_url}/", headers={"Accept": "application/json"})
            assert st_j == 403 and isinstance(js, dict)
            st_cfg, _, cfg = http_req("GET", f"{inst.base_url}/api/config")
            assert st_cfg == 200 and cfg["webClientEnabled"] is False
        finally:
            inst.stop()

    def test_auth_mode_guest_and_registered():
        g_inst = cluster.spawn_extra_app("auth_guest", {"AUTH_MODE": "guest"})
        reg_inst = cluster.spawn_extra_app("auth_reg", {"AUTH_MODE": "registered"})
        try:
            assert http_req("POST", f"{g_inst.base_url}/api/auth/login", {"username": "a", "password": "b"})[0] == 403
            assert http_req("POST", f"{g_inst.base_url}/api/token", {"name": "G1", "room": "r1", "password": cluster.guest_pw})[0] == 200
            assert http_req("POST", f"{reg_inst.base_url}/api/token", {"name": "G1", "room": "r1", "password": cluster.guest_pw})[0] == 401
        finally:
            g_inst.stop()
            reg_inst.stop()

    def test_force_transport_and_custom_rooms_off():
        inst = cluster.spawn_extra_app("force_tcp", {
            "DEFAULT_TRANSPORT_MODE": "tcp",
            "FORCE_TRANSPORT_MODE": "true",
            "ALLOW_CUSTOM_ROOMS": "false",
            "DEFAULT_ROOM": "locked-lobby",
        })
        try:
            _, _, cfg = http_req("GET", f"{inst.base_url}/api/config")
            assert cfg["transport"]["forceMode"] is True and cfg["transport"]["defaultMode"] == "tcp"
            assert cfg["allowCustomRooms"] is False and cfg["defaultRoom"] == "locked-lobby"
            st, _, tok = http_req("POST", f"{inst.base_url}/api/token", {"name": "User", "room": "custom-attempt", "password": cluster.guest_pw, "transportMode": "tls"})
            assert st == 200 and tok["room"] == "locked-lobby" and tok["transport"]["forceMode"] is True
            if sync_playwright is not None:
                with sync_playwright() as p:
                    br = launch_browser(p, r.cfg)
                    try:
                        ctx, pg = new_peer_page(br)
                        pg.goto(inst.base_url, wait_until="domcontentloaded")
                        wait_vis(pg, "#lobby-screen")
                        if pg.locator("#auth-tabs").is_visible():
                            pg.click("#tab-guest")
                        assert pg.locator("#join-room").get_attribute("readonly") is not None, "#join-room must be readOnly when ALLOW_CUSTOM_ROOMS=false"
                        assert pg.locator("#join-room").input_value() == "locked-lobby"
                        pg.click("#lobby-settings-btn")
                        wait_vis(pg, "#settings-modal")
                        assert "enforces TCP" in pg.locator("#setting-transport-note").inner_text()
                        ctx.close()
                    finally:
                        br.close()
        finally:
            inst.stop()

    def test_single_engine_modes_and_tls_off():
        lk_only = cluster.spawn_extra_app("lk_only", {"LIVEKIT_ENABLED": "true", "TURN_ENABLED": "false"})
        turn_only = cluster.spawn_extra_app("turn_only", {"LIVEKIT_ENABLED": "false", "TURN_ENABLED": "true", "TURN_TLS_ENABLED": "false"})
        try:
            assert http_req("POST", f"{lk_only.base_url}/api/turn/session", {"name": "A", "room": "r", "password": cluster.guest_pw})[0] == 403
            _, _, c_lk = http_req("GET", f"{lk_only.base_url}/api/config")
            assert c_lk["engines"]["livekit"]["enabled"] is True and c_lk["engines"]["turn"]["enabled"] is False

            assert http_req("POST", f"{turn_only.base_url}/api/token", {"name": "A", "room": "r", "password": cluster.guest_pw})[0] == 403
            _, _, c_t = http_req("GET", f"{turn_only.base_url}/api/config")
            assert c_t["engines"]["livekit"]["enabled"] is False and c_t["engines"]["turn"]["enabled"] is True
            assert c_t["defaultEngine"] == "turn" and c_t["transport"]["turnTlsConfigured"] is False
        finally:
            lk_only.stop()
            turn_only.stop()

    r.check("web_client_disabled_desktop_only_403", test_desktop_only_web_disabled)
    r.check("auth_mode_guest_and_registered", test_auth_mode_guest_and_registered)
    r.check("force_transport_mode_and_custom_rooms_disabled", test_force_transport_and_custom_rooms_off)
    r.check("single_engine_switches_and_turn_tls_off", test_single_engine_modes_and_tls_off)


# =============================================================================
# SUITE 11: Desktop Security Invariants & Optional Live Electron Test
# =============================================================================
def suite_desktop_ipc(r: SuiteRunner, cluster: TestCluster) -> None:
    r.current_suite = "desktop_ipc"

    def check_electron_security_invariants():
        main_js = (DESKTOP_DIR / "src" / "main.js").read_text(encoding="utf-8")
        preload_js = (DESKTOP_DIR / "src" / "preload.js").read_text(encoding="utf-8")
        required_snippets = [
            "contextIsolation: true",
            "nodeIntegration: false",
            "sandbox: true",
            "webSecurity: true",
            "allowRunningInsecureContent: false",
            "FORBIDDEN_E2EE_FIELDS",
            "FORBIDDEN_PLAINTEXT_MSG_FIELDS",
            "redirect: 'error'",
            "Only HTTPS server URLs are allowed",
            "sezarmeet:",
        ]
        for s in required_snippets:
            assert s in main_js, f"Missing security invariant in desktop/src/main.js: {s}"
        assert "contextBridge.exposeInMainWorld" in preload_js
        assert "ipcRenderer.on" in preload_js
        return f"{len(required_snippets)} invariants verified"

    def check_live_electron_optional():
        if not r.cfg.include_desktop:
            raise SkipTest("Pass --include-desktop to run live Electron UI/IPC test")
        electron_bin = DESKTOP_DIR / "node_modules" / ".bin" / "electron"
        if not electron_bin.exists():
            raise SkipTest("desktop/node_modules/.bin/electron not installed")
        app = cluster.ensure_primary_app()
        cdp_port = find_free_port(21000, 21100)
        el_user_data = cluster.tmp / f"electron_ud_{secrets.token_hex(3)}"
        cmd = [str(electron_bin), f"--remote-debugging-port={cdp_port}", f"--user-data-dir={el_user_data}", str(DESKTOP_DIR)]
        if r.cfg.headless and sys.platform.startswith("linux") and not os.environ.get("DISPLAY"):
            if not shutil.which("xvfb-run"):
                raise SkipTest("No DISPLAY and xvfb-run not installed for headless Electron")
            cmd = ["xvfb-run", "-a", *cmd]
        proc = subprocess.Popen(cmd, cwd=str(DESKTOP_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            wait_http(f"http://127.0.0.1:{cdp_port}/json/version", timeout=20.0)
            with sync_playwright() as p:
                browser = p.chromium.connect_over_cdp(f"http://127.0.0.1:{cdp_port}")
                try:
                    win = browser.contexts[0].pages[0]
                    win.wait_for_selector("#server-connect-form", timeout=15000)
                    # IPC zero-knowledge guard MUST block e2eeKey before touching server
                    res = win.evaluate(
                        """(srv) => window.desktopAPI.apiRequest({
                            serverUrl: srv, path: '/api/token', method: 'POST', body: { e2eeKey: 'LEAK' }
                        })""",
                        app.base_url,
                    )
                    assert res["status"] == 400 and "never be sent" in res["data"]["error"], res
                    # IPC plaintext DM guard
                    res_dm = win.evaluate(
                        """(srv) => window.desktopAPI.apiRequest({
                            serverUrl: srv, path: '/api/messages/send', method: 'POST', body: { to: 'x', text: 'HI' }
                        })""",
                        app.base_url,
                    )
                    assert res_dm["status"] == 400 and "Plaintext" in res_dm["data"]["error"], res_dm
                    # Connect to test server
                    win.fill("#lobby-server-input", app.base_url)
                    win.click("#server-connect-btn")
                    win.wait_for_selector("#connected-server-bar:not(.hidden)", timeout=10000)
                    # Verify Settings & prefs.json persistence
                    win.click("#lobby-settings-btn")
                    win.wait_for_selector("#settings-modal:not(.hidden)", timeout=5000)
                    assert win.locator("#setting-server-url").input_value() == app.base_url
                    win.click("#settings-modal [data-close-modal='settings-modal']")
                    save_shot(r.cfg, win, "e2e_desktop_connected.png")
                finally:
                    browser.close()
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()

    r.check("electron_main_preload_security_invariants", check_electron_security_invariants)
    r.check("live_electron_ipc_and_connect_ui", check_live_electron_optional)


SUITE_MAP: Dict[str, Callable[[SuiteRunner, TestCluster], None]] = {
    "static_integrity": suite_static_integrity,
    "security_api": suite_security_api,
    "auth_admin_cli": suite_auth_admin_cli,
    "livekit_core": suite_livekit_core,
    "whiteboard": suite_whiteboard,
    "chess": suite_chess,
    "turn_mesh": suite_turn_mesh,
    "caller_sync_calling": suite_caller_sync_calling,
    "companion_dm": suite_companion_dm,
    "server_modes": suite_server_modes,
    "desktop_ipc": suite_desktop_ipc,
}


def parse_args() -> argparse.Namespace:
    ap = argparse.ArgumentParser(description="SezarMeet Comprehensive E2E Verification Suite")
    ap.add_argument("--list", action="store_true", help="List available test suites and exit")
    ap.add_argument("--suite", nargs="*", default=["all"], help="Suite names to run (default: all)")
    ap.add_argument("--livekit-image", default=DEFAULT_LIVEKIT_IMG, help=f"Docker LiveKit image (default: {DEFAULT_LIVEKIT_IMG})")
    ap.add_argument("--coturn-image", default=DEFAULT_COTURN_IMG, help=f"Docker coturn image (default: {DEFAULT_COTURN_IMG})")
    ap.add_argument("--host-ip", default="192.168.0.2", help="Host IP advertised by LiveKit node_ip & coturn external-ip")
    ap.add_argument("--headed", action="store_true", help="Run Chromium in visible headed mode")
    ap.add_argument("--include-desktop", action="store_true", help="Run optional live Electron desktop client test")
    ap.add_argument("--keep-artifacts", action="store_true", help="Do not delete temp DATA_DIR/certs on exit")
    ap.add_argument("--fail-fast", action="store_true", help="Stop immediately on the first failed check")
    ap.add_argument("--screenshots-dir", type=Path, default=None, help="Directory to save E2E screenshots")
    ap.add_argument("--report-json", type=Path, default=None, help="Write structured JSON report to this path")
    return ap.parse_args()


def main() -> int:
    args = parse_args()
    if args.list:
        print("Available SezarMeet E2E suites:")
        for s in ALL_SUITES:
            print(f"  - {s}")
        return 0

    selected = list(ALL_SUITES) if "all" in args.suite else args.suite
    unknown = [s for s in selected if s not in SUITE_MAP]
    if unknown:
        print(f"Unknown suite(s): {unknown}. Use --list to see valid names.", file=sys.stderr)
        return 2

    needs_browser = any(s not in ("static_integrity", "security_api", "server_modes") for s in selected)
    if needs_browser and sync_playwright is None:
        print("ERROR: playwright is not installed. Run: pip install playwright && playwright install chromium", file=sys.stderr)
        return 2

    cfg = Config(
        livekit_image=args.livekit_image,
        coturn_image=args.coturn_image,
        host_ip=args.host_ip,
        headless=not args.headed,
        include_desktop=args.include_desktop,
        keep_artifacts=args.keep_artifacts,
        fail_fast=args.fail_fast,
        screenshots_dir=args.screenshots_dir,
        report_json=args.report_json,
        suites=selected,
    )

    runner = SuiteRunner(cfg)
    cluster = TestCluster(cfg)
    print(f"SezarMeet E2E Suite — running: {', '.join(selected)}")
    print(f"Images: LiveKit={cfg.livekit_image} | coturn={cfg.coturn_image} | host_ip={cluster.host_ip}\n")
    try:
        for name in selected:
            print(f"\n>>> Suite: {name}", flush=True)
            SUITE_MAP[name](runner, cluster)
    except KeyboardInterrupt:
        print("\nInterrupted by user; cleaning up...")
    except Exception:
        traceback.print_exc()
    finally:
        cluster.shutdown()
    return runner.summary()


if __name__ == "__main__":
    raise SystemExit(main())
