#!/bin/bash
# Reinstalls the host-side build toolchain layer (bind-mounted into the VM):
# JDK 17 (Temurin), Gradle 8.10.2, Zig 0.13, Go 1.23, Android SDK build-tools 34.
set -u
TOOLS="$HOME/.android-agent-vm/tools"
mkdir -p "$TOOLS"
cd "$TOOLS"

ok() { echo "[tools] $1 ok"; }
skip() { echo "[tools] $1 skipped"; }

# ---- JDK 17 (Temurin) ----
if [ ! -x "$TOOLS/jdk/bin/javac" ]; then
  echo "[tools] downloading Temurin JDK 17..."
  curl -fsSL -o jdk.tar.gz "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse" \
    && mkdir -p jdk && tar -xzf jdk.tar.gz -C jdk --strip-components=1 && rm -f jdk.tar.gz \
    && ok "jdk" || skip "jdk"
else ok "jdk"; fi

# ---- Gradle 8.10.2 ----
if [ ! -x "$TOOLS/gradle-8.10.2/bin/gradle" ]; then
  curl -fsSL -o gradle.zip "https://services.gradle.org/distributions/gradle-8.10.2-bin.zip" \
    && (command -v unzip >/dev/null && unzip -q gradle.zip || python3 -c "import zipfile; zipfile.ZipFile('gradle.zip').extractall('.')") \
    && rm -f gradle.zip && ok "gradle" || skip "gradle"
else ok "gradle"; fi

# ---- Zig 0.13 ----
if [ ! -x "$TOOLS/zig/zig" ]; then
  curl -fsSL -o zig.tar.xz "https://ziglang.org/download/0.13.0/zig-linux-x86_64-0.13.0.tar.xz" \
    && mkdir -p zig && tar -xJf zig.tar.xz -C zig --strip-components=1 && rm -f zig.tar.xz \
    && ok "zig" || skip "zig"
else ok "zig"; fi

# ---- Go 1.23 ----
if [ ! -x "$TOOLS/go-toolchain/bin/go" ]; then
  curl -fsSL -o go.tar.gz "https://go.dev/dl/go1.23.4.linux-amd64.tar.gz" \
    && mkdir -p go-toolchain && tar -xzf go.tar.gz -C go-toolchain --strip-components=1 && rm -f go.tar.gz \
    && ok "go" || skip "go"
else ok "go"; fi

# ---- Android SDK (cmdline-tools + build-tools 34 + platform 34) ----
if [ ! -d "$TOOLS/android-sdk/build-tools/34.0.0" ]; then
  echo "[tools] downloading Android cmdline-tools..."
  curl -fsSL -o sdk.zip "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" \
    && mkdir -p android-sdk/cmdline-tools && (command -v unzip >/dev/null && unzip -q sdk.zip -d android-sdk/cmdline-tools || python3 -c "import zipfile; zipfile.ZipFile('sdk.zip').extractall('android-sdk/cmdline-tools')") \
    && rm -f sdk.zip \
    && mv android-sdk/cmdline-tools/cmdline-tools android-sdk/cmdline-tools/latest 2>/dev/null; \
  yes | "$TOOLS/android-sdk/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$TOOLS/android-sdk" "build-tools;34.0.0" "platforms;android-34" "platform-tools" >/dev/null 2>&1 \
    && ok "android-sdk" || skip "android-sdk"
else ok "android-sdk"; fi

echo "[tools] DONE"
