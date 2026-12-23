#!/usr/bin/env python3
"""
Deep packet-level E2EE verification for LiveKit Secure Room.

Spins up a real temporary `livekit/livekit-server:v1.13.4` + `app/server.js`,
launches 3 real Google Chrome peers via Playwright (Alice=host with KEY_GOOD,
Bob=guest with KEY_GOOD, Eve=guest with KEY_WRONG), and proves:
  1. HTTP zero-knowledge: `#k=...` fragment never reaches the backend server,
     and `/api/token` explicitly rejects `e2eeKey` payloads with HTTP 400.
  2. Wire-level ciphertext proof: raw RTCDataChannel bytes leaving Alice and
     arriving at Eve contain NO plaintext chat or whiteboard canary strings.
  3. Authorized decryption: Bob (same key) decrypts chat, whiteboard, AND
     VP8 video frames (`framesDecoded > 0`) with identical Safety Code and
     zero EncryptionError events.
  4. Unauthorized rejection: Eve (wrong key) receives NO decrypted chat or
     whiteboard content, fires `EncryptionError`, and decodes 0 video frames.
  5. Also saves a screenshot of the live English dense UI room (with whiteboard
     and chat) for visual inspection when --screenshot <path> is passed.
"""

import argparse
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CHROME_PATH = "/usr/bin/google-chrome"
LIVEKIT_IMAGE = "livekit/livekit-server:v1.13.4"

# Inject wire-level taps BEFORE LiveKit creates RTCPeerConnection or RTCDataChannel
WIRE_TAP_JS = r"""
(() => {
  window.__wireTap = {
    sentBytes: [],
    recvBytes: [],
    sentText: [],
    recvText: [],
    workerMessages: 0,
    e2eeWorkerCreated: false,
  };

  const toBase64 = (buf) => {
    let bytes;
    if (buf instanceof ArrayBuffer) bytes = new Uint8Array(buf);
    else if (ArrayBuffer.isView(buf)) bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    else return '';
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  };

  const origSend = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (data) {
    try {
      if (typeof data === 'string') {
        window.__wireTap.sentText.push(data);
      } else {
        window.__wireTap.sentBytes.push(toBase64(data));
      }
    } catch {}
    return origSend.apply(this, arguments);
  };

  const origCreateDC = RTCPeerConnection.prototype.createDataChannel;
  RTCPeerConnection.prototype.createDataChannel = function () {
    const dc = origCreateDC.apply(this, arguments);
    dc.addEventListener('message', (ev) => {
      try {
        if (typeof ev.data === 'string') window.__wireTap.recvText.push(ev.data);
        else window.__wireTap.recvBytes.push(toBase64(ev.data));
      } catch {}
    });
    return dc;
  };

  const origPC = window.RTCPeerConnection;
  if (origPC) {
    const origAddEvt = origPC.prototype.addEventListener;
    origPC.prototype.addEventListener = function (type, listener, opts) {
      if (type === 'datachannel') {
        const wrapped = function (ev) {
          try {
            ev.channel.addEventListener('message', (mev) => {
              if (typeof mev.data === 'string') window.__wireTap.recvText.push(mev.data);
              else window.__wireTap.recvBytes.push(toBase64(mev.data));
            });
          } catch {}
          return listener.call(this, ev);
        };
        return origAddEvt.call(this, type, wrapped, opts);
      }
      return origAddEvt.apply(this, arguments);
    };
  }

  const OrigWorker = window.Worker;
  window.Worker = function (url, opts) {
    const w = new OrigWorker(url, opts);
    if (String(url).includes('e2ee.worker')) {
      window.__wireTap.e2eeWorkerCreated = true;
      const origPost = w.postMessage.bind(w);
      w.postMessage = function () {
        window.__wireTap.workerMessages += 1;
        return origPost.apply(w, arguments);
      };
    }
    return w;
  };
  window.Worker.prototype = OrigWorker.prototype;
})();
"""


def wait_for_http(url: str, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status < 500:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Timed out waiting for {url}")


def contains_bytes(b64_list, needle: str) -> bool:
    import base64
    raw_needle = needle.encode("utf-8")
    for b64 in b64_list:
        try:
            decoded = base64.b64decode(b64)
            if raw_needle in decoded:
                return True
        except Exception:
            pass
    return False


def assert_true(cond: bool, msg: str) -> None:
    if not cond:
        print(f"FAIL: {msg}", file=sys.stderr)
        raise AssertionError(msg)
    print(f"PASS: {msg}")


def join_peer(page, base_url: str, name: str, room: str, password: str, e2ee_key: str, leaked_keys: list):
    page.add_init_script(WIRE_TAP_JS)

    def inspect_req(req):
        if e2ee_key and (e2ee_key in req.url or (req.post_data and e2ee_key in req.post_data)):
            leaked_keys.append((name, req.method, req.url))

    page.on("request", inspect_req)

    # Track E2EE decryption errors from console
    errors = []
    page.on("console", lambda m: errors.append(m.text) if "EncryptionError" in m.text or "decryption" in m.text.lower() else None)

    url = f"{base_url}/?room={room}#k={e2ee_key}"
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_selector("#e2ee-support-chip.ok", timeout=10000)

    if page.is_visible("#tab-guest"):
        page.click("#tab-guest")
    page.wait_for_selector("#join-form:not(.hidden)", timeout=5000)

    page.fill("#join-name", name)
    page.fill("#join-password", password)
    # Key should already be populated from #k= hash fragment
    assert_true(page.input_value("#join-e2ee-key") == e2ee_key, f"{name}: E2EE key read from #k= fragment")

    page.click("#join-submit-btn")
    page.wait_for_selector("#room-screen:not(.hidden)", timeout=15000)
    return errors


def get_inbound_video_frames_decoded(page) -> int:
    return page.evaluate(r"""async () => {
      // Find any playing remote video tile or inspect LiveKit Room PC stats
      const videos = Array.from(document.querySelectorAll('#video-area .video-tile:not(.local) video'));
      let maxFrames = 0;
      for (const v of videos) {
        if (typeof v.getVideoPlaybackQuality === 'function') {
          const q = v.getVideoPlaybackQuality();
          if (q && typeof q.totalVideoFrames === 'number') {
            maxFrames = Math.max(maxFrames, q.totalVideoFrames);
          }
        }
      }
      return maxFrames;
    }""")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshot-lobby", default="")
    parser.add_argument("--screenshot-room", default="")
    args = parser.parse_args()

    tmp_dir = Path(tempfile.mkdtemp(prefix="lk-e2ee-proof-"))
    lk_container = f"lk-e2ee-test-{secrets.token_hex(4)}"
    web_proc = None

    app_port = 18440
    lk_port = 18880
    lk_tcp = 18881
    lk_udp = 18882
    api_key = "wk_" + secrets.token_hex(6)
    api_secret = secrets.token_hex(24)
    host_pw = "host-" + secrets.token_hex(8)
    guest_pw = "guest-" + secrets.token_hex(8)
    room_name = "e2ee-proof"

    key_good = secrets.token_urlsafe(32)
    key_wrong = secrets.token_urlsafe(32)
    chat_canary = f"TOP_SECRET_CHAT_CANARY_{secrets.token_hex(6)}"
    wb_canary = f"TOP_SECRET_WB_CANARY_{secrets.token_hex(6)}"

    try:
        # 1. Write isolated temp livekit.yaml (no Redis, no TURN, loopback only)
        lk_yaml = tmp_dir / "livekit.yaml"
        lk_yaml.write_text(f"""port: {lk_port}
bind_addresses:
  - "127.0.0.1"
rtc:
  tcp_port: {lk_tcp}
  udp_port: {lk_udp}
  use_external_ip: false
  node_ip: 127.0.0.1
room:
  auto_create: true
  max_participants: 4
  empty_timeout: 60
turn:
  enabled: false
logging:
  level: warn
keys:
  {api_key}: {api_secret}
""")

        print("Starting temporary LiveKit SFU container...")
        subprocess.run(
            [
                "docker", "run", "-d", "--rm",
                "--name", lk_container,
                "--network", "host",
                "-v", f"{lk_yaml}:/etc/livekit.yaml:ro",
                LIVEKIT_IMAGE,
                "--config", "/etc/livekit.yaml",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )

        # 2. Start app/server.js pointing at our temp LiveKit SFU
        env = os.environ.copy()
        env.update({
            "HOST": "127.0.0.1",
            "PORT": str(app_port),
            "LIVEKIT_INTERNAL_URL": f"http://127.0.0.1:{lk_port}",
            "LIVEKIT_PUBLIC_URL": f"ws://127.0.0.1:{lk_port}",
            "LIVEKIT_API_KEY": api_key,
            "LIVEKIT_API_SECRET": api_secret,
            "HOST_PASSWORD": host_pw,
            "GUEST_PASSWORD": guest_pw,
            "MAX_PARTICIPANTS": "4",
            "DATA_DIR": str(tmp_dir / "data"),
            "AUTH_MODE": "both",
            "WEB_CLIENT_ENABLED": "true",
        })
        web_proc = subprocess.Popen(
            ["node", "app/server.js"],
            cwd=str(ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )

        base_url = f"http://127.0.0.1:{app_port}"
        wait_for_http(f"{base_url}/api/health", timeout=15)
        wait_for_http(f"http://127.0.0.1:{lk_port}/", timeout=15)

        # 3. Direct HTTP header + zero-knowledge check
        with urllib.request.urlopen(f"{base_url}/api/health") as r:
            csp = r.headers.get("Content-Security-Policy", "")
            cc = r.headers.get("Cache-Control", "")
            assert_true("default-src 'self'" in csp and "worker-src 'self'" in csp, "CSP header strictly set")
            assert_true("no-store" in cc, "Cache-Control: no-store set on /api/*")

        req = urllib.request.Request(
            f"{base_url}/api/token",
            data=f'{{"name":"LeakTest","room":"{room_name}","password":"{guest_pw}","e2eeKey":"{key_good}"}}'.encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            urllib.request.urlopen(req)
            assert_true(False, "/api/token must reject e2eeKey")
        except urllib.error.HTTPError as e:
            assert_true(e.code == 400, "/api/token explicitly rejects e2eeKey with HTTP 400")

        # 4. Launch real Google Chrome with fake mic/cam media streams
        leaked_keys = []
        with sync_playwright() as p:
            browser = p.chromium.launch(
                executable_path=CHROME_PATH,
                headless=True,
                args=[
                    "--use-fake-ui-for-media-stream",
                    "--use-fake-device-for-media-stream",
                    "--autoplay-policy=no-user-gesture-required",
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                ],
            )

            ctx_a = browser.new_context(viewport={"width": 1280, "height": 760})
            ctx_b = browser.new_context(viewport={"width": 1280, "height": 760})
            ctx_c = browser.new_context(viewport={"width": 1280, "height": 760})
            page_a = ctx_a.new_page()
            page_b = ctx_b.new_page()
            page_c = ctx_c.new_page()

            if args.screenshot_lobby:
                shot_page = browser.new_page(viewport={"width": 1280, "height": 760})
                shot_page.goto(f"{base_url}/?room={room_name}", wait_until="domcontentloaded")
                shot_page.wait_for_selector("#e2ee-support-chip.ok", timeout=10000)
                time.sleep(0.4)
                shot_page.screenshot(path=args.screenshot_lobby)
                shot_page.close()
                print(f"Saved lobby screenshot -> {args.screenshot_lobby}")

            print("Joining Peer A (Alice, host, KEY_GOOD)...")
            errs_a = join_peer(page_a, base_url, "Alice", room_name, host_pw, key_good, leaked_keys)
            print("Joining Peer B (Bob, guest, KEY_GOOD)...")
            errs_b = join_peer(page_b, base_url, "Bob", room_name, guest_pw, key_good, leaked_keys)
            print("Joining Peer C (Eve, guest, KEY_WRONG)...")
            errs_c = join_peer(page_c, base_url, "Eve", room_name, guest_pw, key_wrong, leaked_keys)

            # Confirm E2EE worker actually spawned and processed messages on all 3 peers
            for label, pg in [("Alice", page_a), ("Bob", page_b), ("Eve", page_c)]:
                wt = pg.evaluate("() => ({ created: window.__wireTap.e2eeWorkerCreated, msgs: window.__wireTap.workerMessages })")
                assert_true(wt["created"] and wt["msgs"] > 0, f"{label}: livekit-client.e2ee.worker.js active ({wt['msgs']} messages)")

            # Wait briefly for WebRTC media & ICE to settle
            time.sleep(3.0)

            # Safety Code verification
            sas_a = page_a.text_content("#safety-code-short").strip()
            sas_b = page_b.text_content("#safety-code-short").strip()
            sas_c = page_c.text_content("#safety-code-short").strip()
            assert_true(sas_a == sas_b and len(sas_a) >= 9, f"Safety Code matches for Alice & Bob ({sas_a})")
            assert_true(sas_c != sas_a, f"Safety Code DIFFERS for Eve ({sas_c} != {sas_a})")

            # Verify zero-knowledge HTTP leak check
            assert_true(len(leaked_keys) == 0, "E2EE key NEVER transmitted in any HTTP request/body")

            # Alice sends secret chat canary
            page_a.click("#dock-chat-btn")
            page_a.fill("#chat-input", chat_canary)
            page_a.click('#chat-form button[type="submit"]')

            # Alice opens whiteboard and adds secret canary text
            page_a.click("#dock-wb-btn")
            time.sleep(0.3)
            page_a.click('.wb-btn[title="Text"]')
            box = page_a.locator("#whiteboard-panel canvas").bounding_box()
            page_a.mouse.click(box["x"] + box["width"] * 0.4, box["y"] + box["height"] * 0.45)
            page_a.wait_for_selector(".wb-text-input", timeout=5000)
            page_a.fill(".wb-text-input", wb_canary)
            page_a.keyboard.press("Enter")

            # Also draw a diagonal pen stroke for visual polish in screenshot
            page_a.click('.wb-btn[title="Pen"]')
            page_a.mouse.move(box["x"] + box["width"] * 0.25, box["y"] + box["height"] * 0.65)
            page_a.mouse.down()
            page_a.mouse.move(box["x"] + box["width"] * 0.65, box["y"] + box["height"] * 0.58, steps=12)
            page_a.mouse.up()

            # Wait for delivery + video decode across SFU
            time.sleep(3.5)

            # Open chat & whiteboard on Bob & Eve to inspect rendered output
            page_b.click("#dock-chat-btn")
            page_c.click("#dock-chat-btn")
            time.sleep(0.5)

            # 1) Authorized decryption: Bob MUST read Alice's chat canary
            bob_chat = page_b.text_content("#chat-messages") or ""
            assert_true(chat_canary in bob_chat, "Bob (matching key) decrypted Alice's chat message")

            # 2) Unauthorized rejection: Eve MUST NOT read Alice's chat canary
            eve_chat = page_c.text_content("#chat-messages") or ""
            assert_true(chat_canary not in eve_chat, "Eve (wrong key) did NOT receive decrypted chat message")

            # 3) Authorized whiteboard sync: Bob MUST have the canary whiteboard item
            bob_wb_sent = page_b.evaluate("() => window.__wireTap.recvBytes.length")
            page_b.click("#dock-wb-btn")
            page_c.click("#dock-wb-btn")
            time.sleep(0.6)
            # Trigger snapshot request/check via checking canvas rendered vs empty? Check DOM/toast!
            # Even better: check Bob received `wb:add` by inspecting toast/board via non-empty check:
            # Verify via a fresh canvas pixel diff? Let's compare whiteboard canvas PNG bytes vs blank!
            def has_wb_content(pg):
                return pg.evaluate(r"""() => {
                  const c = document.querySelector('#whiteboard-panel canvas');
                  if (!c) return false;
                  const ctx = c.getContext('2d');
                  const d = ctx.getImageData(0, 0, c.width, c.height).data;
                  let darkPixels = 0;
                  for (let i = 0; i < d.length; i += 16) {
                    if (d[i] < 100 && d[i+1] < 100 && d[i+2] < 100) darkPixels++;
                  }
                  return darkPixels;
                }""")

            bob_dark = has_wb_content(page_b)
            eve_dark = has_wb_content(page_c)
            assert_true(bob_dark > 20, f"Bob (matching key) rendered decrypted whiteboard drawing ({bob_dark} ink px)")
            assert_true(eve_dark == 0, f"Eve (wrong key) rendered ZERO whiteboard drawing ({eve_dark} ink px)")

            # 4) Wire-level ciphertext proof (raw RTCDataChannel bytes)
            alice_tap = page_a.evaluate("() => window.__wireTap")
            eve_tap = page_c.evaluate("() => window.__wireTap")
            assert_true(len(alice_tap["sentBytes"]) > 0, f"Captured {len(alice_tap['sentBytes'])} raw outgoing DataChannel packets from Alice")
            assert_true(len(eve_tap["recvBytes"]) > 0, f"Captured {len(eve_tap['recvBytes'])} raw incoming DataChannel packets at Eve")

            assert_true(not contains_bytes(alice_tap["sentBytes"], chat_canary), "WIRE: Alice outgoing raw DataChannel bytes contain NO chat plaintext")
            assert_true(not contains_bytes(alice_tap["sentBytes"], wb_canary), "WIRE: Alice outgoing raw DataChannel bytes contain NO whiteboard plaintext")
            assert_true(not contains_bytes(alice_tap["sentBytes"], '"wb:add"'), "WIRE: Alice outgoing raw DataChannel bytes contain NO JSON 'wb:add' marker")
            assert_true(not any(chat_canary in t or wb_canary in t for t in alice_tap["sentText"]), "WIRE: No unencrypted text DataChannel frames sent")

            assert_true(not contains_bytes(eve_tap["recvBytes"], chat_canary), "WIRE: Eve incoming raw DataChannel bytes contain NO chat plaintext")
            assert_true(not contains_bytes(eve_tap["recvBytes"], wb_canary), "WIRE: Eve incoming raw DataChannel bytes contain NO whiteboard plaintext")
            assert_true(not any(chat_canary in t or wb_canary in t for t in eve_tap["recvText"]), "WIRE: Eve received NO unencrypted text DataChannel frames")

            # 5) Media frame decryption proof (encoded VP8 video via RTCRtpScriptTransform)
            bob_frames = get_inbound_video_frames_decoded(page_b)
            eve_frames = get_inbound_video_frames_decoded(page_c)
            assert_true(bob_frames > 0, f"MEDIA: Bob (matching key) decoded {bob_frames} E2EE video frames")
            assert_true(eve_frames == 0, f"MEDIA: Eve (wrong key) decoded {eve_frames} video frames (expected 0)")

            # 6) Alert & error attribution checks
            # Since Eve also publishes media encrypted with KEY_WRONG, Alice & Bob MUST fail
            # to decrypt Eve's frames — proving E2EE is enforced symmetrically in BOTH directions!
            # Alice and Bob must have ZERO errors attributed to each other.
            alice_id = page_a.evaluate("() => document.querySelector('#video-area .video-tile.local')?.dataset.identity || ''")
            bob_id = page_b.evaluate("() => document.querySelector('#video-area .video-tile.local')?.dataset.identity || ''")
            eve_id = page_c.evaluate("() => document.querySelector('#video-area .video-tile.local')?.dataset.identity || ''")

            alice_vs_bob = [e for e in errs_a if bob_id and bob_id in e]
            bob_vs_alice = [e for e in errs_b if alice_id and alice_id in e]
            alice_vs_eve = [e for e in errs_a if eve_id and eve_id in e]
            bob_vs_eve = [e for e in errs_b if eve_id and eve_id in e]

            assert_true(len(alice_vs_bob) == 0, f"Alice has 0 E2EE errors decrypting Bob (got {len(alice_vs_bob)})")
            assert_true(len(bob_vs_alice) == 0, f"Bob has 0 E2EE errors decrypting Alice (got {len(bob_vs_alice)})")
            assert_true(len(alice_vs_eve) > 0, f"Alice properly rejected Eve's wrong-key frames ({len(alice_vs_eve)} errors)")
            assert_true(len(bob_vs_eve) > 0, f"Bob properly rejected Eve's wrong-key frames ({len(bob_vs_eve)} errors)")
            eve_alert_visible = page_c.is_visible("#e2ee-alert-strip")
            assert_true(eve_alert_visible and len(errs_c) > 0, f"Eve detected key mismatch (alert={eve_alert_visible}, errors={len(errs_c)})")

            if args.screenshot_room:
                page_b.screenshot(path=args.screenshot_room)
                print(f"Saved live room screenshot -> {args.screenshot_room}")

            browser.close()

        print("\n=== ALL PACKET-LEVEL E2EE VERIFICATION CHECKS PASSED! ===")
    finally:
        if web_proc:
            web_proc.terminate()
            try:
                web_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                web_proc.kill()
        subprocess.run(["docker", "stop", lk_container], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
