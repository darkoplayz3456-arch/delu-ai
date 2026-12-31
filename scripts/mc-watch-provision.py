#!/usr/bin/env python3
"""Watch MC server provisioning advance via the live API."""
import json, sys, time, urllib.request

BASE = "http://localhost:3000"
TOKEN = open("/tmp/kk-token").read().strip()
SERVER = sys.argv[1]
MAX_MIN = float(sys.argv[2]) if len(sys.argv) > 2 else 12

def get(path):
    req = urllib.request.Request(BASE + path, headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)

deadline = time.time() + MAX_MIN * 60
last = None
while time.time() < deadline:
    try:
        d = get(f"/api/mc/servers/{SERVER}")
        s = d["server"]
        cur = (s["status"], s["provisionStep"], s.get("tunnelAddress"))
        if cur != last:
            last = cur
            print(f"[{time.strftime('%H:%M:%S')}] {s['status']} · step={s['provisionStep']} · tunnel={s.get('tunnelAddress')} · msg={s['statusMessage']}", flush=True)
        if s["status"] in ("RUNNING", "ERROR", "SUSPENDED"):
            print(json.dumps({
                "status": s["status"], "step": s["provisionStep"],
                "tunnel": s.get("tunnelAddress"), "claim": s.get("tunnelClaimUrl"),
                "error": s.get("errorMsg"), "version": s.get("version"),
            }, indent=1))
            print("---- provision log tail ----")
            print("\n".join(s["provisionLog"].split("\n")[-14:]))
            break
    except Exception as e:
        print(f"[poll error] {e}", flush=True)
    time.sleep(8)
