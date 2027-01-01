#!/usr/bin/env bash
# Follow-up: clean apt cache, install gnuplot-nox (no X11/dbus deps),
# and fetch godot / arduino-cli / rojo binaries. Runs INSIDE the VM as root.
set -u
export DEBIAN_FRONTEND=noninteractive

echo "=== apt cache cleanup ==="
apt-get clean && rm -rf /var/lib/apt/lists/* /tmp/*.zip /tmp/Godot* 2>/dev/null || true
df -h / | tail -1

echo "=== gnuplot-nox (no X11) ==="
apt-get update -qq || true
apt-get install -y -qq --no-install-recommends gnuplot-nox || echo "WARN: gnuplot-nox failed"

echo "=== Godot 4.3 ==="
cd /tmp
curl -fsSL -o godot.zip "https://github.com/godotengine/godot/releases/download/4.3-stable/Godot_v4.3-stable_linux.x86_64.zip" \
  && unzip -o -q godot.zip && mv -f Godot_v4.3-stable_linux.x86_64 /usr/local/bin/godot && chmod +x /usr/local/bin/godot \
  && echo "godot installed" || echo "WARN: godot failed"
rm -f godot.zip

echo "=== arduino-cli ==="
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh || echo "WARN: arduino-cli failed"

echo "=== rojo 7.4.4 ==="
curl -fsSL -o rojo.zip "https://github.com/rojo-rbx/rojo/releases/download/v7.4.4/rojo-7.4.4-linux-x86_64.zip" \
  && unzip -o -q rojo.zip && mv -f rojo /usr/local/bin/rojo && chmod +x /usr/local/bin/rojo \
  && echo "rojo installed" || echo "WARN: rojo failed"
rm -f rojo.zip
cd /root 2>/dev/null || true

echo "=== final verification ==="
for b in blender godot arduino-cli rojo gnuplot esptool.py; do
  if command -v "$b" >/dev/null 2>&1; then echo "OK   $b"; else echo "MISS $b"; fi
done
godot --version 2>/dev/null | head -1
blender --version 2>/dev/null | head -1
df -h / | tail -1
echo "=== DONE ==="
