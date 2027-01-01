#!/usr/bin/env bash
# Master's VM — professional 3D / animation / game-dev / hardware-design toolchain.
# Runs INSIDE the Debian 13 VM as real root (via vmExecLinux), budget-aware:
# --no-install-recommends everywhere to fit the 3.3G free-disk envelope.
set -u
export DEBIAN_FRONTEND=noninteractive

echo "=== [$(date +%H:%M:%S)] apt-get update ==="
apt-get update -qq || echo "WARN: apt-get update failed (continuing with cached lists)"

echo "=== [$(date +%H:%M:%S)] core batch: 3D, EDA/FPGA, embedded, media, docs ==="
apt-get install -y -qq --no-install-recommends \
  blender \
  iverilog verilator yosys ngspice nextpnr-ice40 \
  inkscape \
  tesseract-ocr \
  pandoc \
  graphviz gnuplot \
  sox \
  poppler-utils qpdf \
  lua5.4 \
  dnsutils nmap \
  file \
  || echo "WARN: some core packages failed"

echo "=== [$(date +%H:%M:%S)] pip: esptool (ESP32 flashing) ==="
pip3 install --break-system-packages -q esptool 2>/dev/null || pip3 install -q esptool 2>/dev/null || echo "WARN: esptool pip install failed"

echo "=== [$(date +%H:%M:%S)] Godot 4 (official headless binary) ==="
GODOT_URL="https://github.com/godotengine/godot/releases/download/4.3-stable/Godot_v4.3-stable_linux.x86_64.zip"
if command -v godot >/dev/null 2>&1; then
  echo "godot already present"
else
  cd /tmp && curl -fsSL -o godot.zip "$GODOT_URL" && unzip -o -q godot.zip && \
    mv Godot_v4.3-stable_linux.x86_64 /usr/local/bin/godot && chmod +x /usr/local/bin/godot && echo "godot installed" || echo "WARN: godot download failed"
  cd /root 2>/dev/null || true
fi

echo "=== [$(date +%H:%M:%S)] arduino-cli (embedded compile/upload) ==="
if command -v arduino-cli >/dev/null 2>&1; then
  echo "arduino-cli already present"
else
  curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh || echo "WARN: arduino-cli install failed"
fi

echo "=== [$(date +%H:%M:%S)] rojo (Roblox build tool) ==="
if command -v rojo >/dev/null 2>&1; then
  echo "rojo already present"
else
  ROJO_URL="https://github.com/rojo-rbx/rojo/releases/download/v7.4.4/rojo-7.4.4-linux-x86_64.zip"
  cd /tmp && curl -fsSL -o rojo.zip "$ROJO_URL" && unzip -o -q rojo.zip && \
    mv rojo /usr/local/bin/rojo && chmod +x /usr/local/bin/rojo && echo "rojo installed" || echo "WARN: rojo download failed"
  cd /root 2>/dev/null || true
fi

echo "=== [$(date +%H:%M:%S)] verification ==="
for b in blender godot iverilog vvp verilator yosys ngspice nextpnr-ice40 inkscape tesseract pandoc dot gnuplot sox pdftotext qpdf lua5.4 dig nmap file esptool.py arduino-cli rojo ffmpeg convert jq sqlite3 gcc python3 node; do
  if command -v "$b" >/dev/null 2>&1; then echo "OK   $b -> $(command -v $b)"; else echo "MISS $b"; fi
done
blender --version 2>/dev/null | head -1
godot --version 2>/dev/null | head -1
echo "=== [$(date +%H:%M:%S)] df ==="
df -h / | tail -1
echo "=== DONE ==="
