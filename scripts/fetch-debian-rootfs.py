#!/usr/bin/env python3
"""Fetch the official Debian trixie amd64 rootfs from Docker Hub (anonymous pull)."""
import json
import os
import shutil
import sys
import urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else "debian-rootfs.tar.gz"


def get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    return urllib.request.urlopen(req, timeout=120)


def main():
    tok = json.load(get(
        "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/debian:pull"
    ))["token"]
    H = {
        "Authorization": f"Bearer {tok}",
        "Accept": ",".join([
            "application/vnd.docker.distribution.manifest.list.v2+json",
            "application/vnd.oci.image.index.v1+json",
            "application/vnd.docker.distribution.manifest.v2+json",
            "application/vnd.oci.image.manifest.v1+json",
        ]),
    }
    mlist = json.load(get("https://registry-1.docker.io/v2/library/debian/manifests/trixie", H))
    digest = None
    for m in mlist.get("manifests", []):
        p = m.get("platform", {})
        if p.get("architecture") == "amd64" and p.get("os") == "linux" and not p.get("variant"):
            digest = m["digest"]
            break
    if not digest:
        print("no amd64 manifest found", file=sys.stderr)
        sys.exit(1)
    man = json.load(get(f"https://registry-1.docker.io/v2/library/debian/manifests/{digest}", H))
    with open(OUT, "wb") as out:
        for layer in man["layers"]:
            blob = get(f"https://registry-1.docker.io/v2/library/debian/blobs/{layer['digest']}", H)
            shutil.copyfileobj(blob, out)
    print(f"downloaded {os.path.getsize(OUT)} bytes -> {OUT}")


if __name__ == "__main__":
    main()
