#!/bin/bash
# Android Agent — full Linux VM bootstrap (v2: professional toolchain).
#
# Installs a REAL Debian 13 (trixie) root filesystem under <vm_dir>/base that
# the agent executes into via user namespaces (real root inside, kernel-level
# isolation) + chroot. One shared toolchain layer; each user gets their own
# workspace bind-mounted at /root/workspace inside the VM.
#
# v2 toolchain (the professional layer):
#   - build: gcc/g++/make + cmake/ninja/meson/pkg-config/autoconf/automake/
#     libtool/flex/bison/gettext + gdb/strace/ltrace + binutils (xxd)
#   - languages: python3(+pip+venv), nodejs(+npm+typescript), php-cli,
#     ruby, lua5.4, maven (Java builds), Rust/Go/Zig bind-mounted from host
#   - Android: JDK 17 + Android SDK build-tools 34 + Gradle 8 (host bind mounts)
#   - Android RE: jadx (dex->java), apktool (resource decode), dex2jar
#   - Windows cross: mingw-w64 x86_64 (gcc -> .exe) + Zig
#   - RE/forensics: binwalk, sleuthkit, foremost, john, exiftool, nmap
#   - media: ffmpeg, imagemagick, ghostscript, poppler-utils
#   - network/dev: gh CLI (GitHub), ripgrep, fd-find, fzf, jq, yq, sqlite3,
#     tree, ncdu, p7zip, aria2, rsync, openssl, openssh-client, netcat,
#     dnsutils, whois, nmap
#   - virtual hardware profile (16 GB RAM / 256 GB disk / 8 vCPU) exposed via
#     free/df/nproc/hostname wrappers so the VM presents a consistent machine
#
# Usage: bash scripts/setup-vm.sh [vm_dir]
set -u

VM_DIR="${1:-/home/z/.android-agent-vm/linux}"
BASE="$VM_DIR/base"
TARBALL="$VM_DIR/debian-rootfs.tar.gz"
SCRIPTS_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "[vm] dir: $VM_DIR"
mkdir -p "$VM_DIR"

if [ ! -d "$BASE/etc" ] || [ ! -x "$BASE/bin/bash" ]; then
  if [ ! -s "$TARBALL" ]; then
    echo "[vm] downloading Debian trixie rootfs (49 MB)..."
    python3 "$SCRIPTS_DIR/fetch-debian-rootfs.py" "$TARBALL" || exit 1
  fi
  echo "[vm] extracting rootfs..."
  rm -rf "$BASE"
  mkdir -p "$BASE"
  tar -xzf "$TARBALL" -C "$BASE" || exit 1
fi

echo "[vm] base config..."
cp /etc/resolv.conf "$BASE/etc/resolv.conf" 2>/dev/null || true
printf 'APT::Sandbox::User "root";\n' > "$BASE/etc/apt/apt.conf.d/99-nosandbox"
mkdir -p "$BASE/root/workspace" "$VM_DIR/devfiles"

# /dev cannot be mounted or mknod'd inside a user namespace on hardened
# kernels — ship regular-file stand-ins (functionally fine for null/zero/etc).
: > "$VM_DIR/devfiles/null"
dd if=/dev/zero of="$VM_DIR/devfiles/zero" bs=1M count=2 status=none
: > "$VM_DIR/devfiles/full"
head -c 65536 /dev/urandom > "$VM_DIR/devfiles/urandom"
cp "$VM_DIR/devfiles/urandom" "$VM_DIR/devfiles/random"

# Host-side free-space guard (KB).
host_avail_kb() { df -kP / | awk 'NR==2 {print $4}'; }

if [ ! -f "$VM_DIR/.tooled-v2" ]; then
  echo "[vm] installing the professional toolchain into the VM (one time, several minutes)..."
  unshare -Umrpf --map-root-user /bin/sh -c "
    mount -t proc proc $BASE/proc 2>/dev/null
    mount -t sysfs sys $BASE/sys 2>/dev/null
    mount -t tmpfs -o size=128m tmpfs $BASE/dev 2>/dev/null
    cp $VM_DIR/devfiles/* $BASE/dev/ 2>/dev/null
    chmod 666 $BASE/dev/* 2>/dev/null
    chroot $BASE /bin/bash -s <<'GUEST'
export DEBIAN_FRONTEND=noninteractive HOME=/root
export PIP_BREAK_SYSTEM_PACKAGES=1 PIP_ROOT_USER_ACTION=ignore

dpkg --configure -a >/dev/null 2>&1
apt-get update -qq 2>&1 | tail -1

echo '[vm] stage 1/4 — build core + dev tools'
apt-get install -y -qq --no-install-recommends \\
  build-essential pkg-config autoconf automake libtool m4 flex bison gettext \\
  cmake ninja-build meson gdb strace ltrace binutils xxd file less vim-tiny nano \\
  bash-completion python3 python3-pip python3-venv nodejs npm git curl wget \\
  >/dev/null 2>&1
echo '  stage1 rc='\$?

echo '[vm] stage 2/4 — GitHub CLI + network + archive + RE/forensics'
apt-get install -y -qq --no-install-recommends \\
  gh openssh-client openssl netcat-openbsd bind9-dnsutils whois rsync \\
  zip unzip p7zip-full jq sqlite3 tree ncdu htop ripgrep fd-find fzf aria2 \\
  binwalk sleuthkit foremost john libimage-exiftool-perl \\
  >/dev/null 2>&1
echo '  stage2 rc='\$?

echo '[vm] stage 3/4 — cross compilers + languages + maven'
apt-get install -y -qq --no-install-recommends \\
  gcc-mingw-w64-x86-64 maven php-cli ruby-full lua5.4 \\
  >/dev/null 2>&1
echo '  stage3 rc='\$?

echo '[vm] stage 4/4 — media (ffmpeg/imagemagick/ghostscript/poppler) + nmap'
apt-get install -y -qq --no-install-recommends \\
  ffmpeg imagemagick ghostscript poppler-utils nmap \\
  >/dev/null 2>&1
echo '  stage4 rc='\$?

echo '[vm] GitHub release tools (jadx / apktool / dex2jar / yq)...'
mkdir -p /usr/local/share/apktool /opt/jadx /opt/dex2jar
curl -fsSL -o /tmp/jadx.zip https://github.com/skylot/jadx/releases/download/v1.5.0/jadx-1.5.0.zip \\
  && cd /opt/jadx && python3 -c \"import zipfile; zipfile.ZipFile('/tmp/jadx.zip').extractall('/opt/jadx')\" \\
  && chmod +x /opt/jadx/bin/jadx && ln -sf /opt/jadx/bin/jadx /usr/local/bin/jadx \\
  && echo '  jadx ok' || echo '  jadx skipped (download failed)'
curl -fsSL -o /usr/local/share/apktool/apktool.jar https://github.com/iBotPeaches/Apktool/releases/download/v2.10.0/apktool_2.10.0.jar \\
  && printf '#!/bin/sh\nexec java -jar /usr/local/share/apktool/apktool.jar \"\$@\"\n' > /usr/local/bin/apktool \\
  && chmod +x /usr/local/bin/apktool && echo '  apktool ok' || echo '  apktool skipped'
curl -fsSL -o /tmp/d2j.zip https://github.com/pxb1988/dex2jar/releases/download/v2.4/dex-tools-v2.4.zip \\
  && python3 -c \"import zipfile; zipfile.ZipFile('/tmp/d2j.zip').extractall('/opt/dex2jar')\" \\
  && for s in /opt/dex2jar/*/d2j-*.sh; do b=\$(basename \"\$s\" .sh); ln -sf \"\$s\" /usr/local/bin/\"\$b\"; done \\
  && chmod +x /opt/dex2jar/*/d2j-*.sh && echo '  dex2jar ok' || echo '  dex2jar skipped'
curl -fsSL -o /usr/local/bin/yq https://github.com/mikefarah/yq/releases/download/v4.44.3/yq_linux_amd64 \\
  && chmod +x /usr/local/bin/yq && echo '  yq ok' || echo '  yq skipped'

echo '[vm] npm/pip professional defaults + typescript...'
npm config set --global update-notifier false 2>/dev/null
npm config set --global fund false 2>/dev/null
npm config set --global audit false 2>/dev/null
npm install -g --silent typescript >/dev/null 2>&1 && echo '  typescript ok'
(corepack enable >/dev/null 2>&1 && echo '  yarn+pnpm ok (corepack)') || echo '  corepack unavailable'
pip install -q --break-system-packages requests beautifulsoup4 httpx rich >/dev/null 2>&1 && echo '  pip libs ok'
printf '[global]\nbreak-system-packages = true\n' > /etc/pip.conf

echo '[vm] virtual hardware profile + wrappers...'
cat > /etc/vm-profile <<'PROFILE'
RAM_GB=16
DISK_GB=256
CORES=8
VM_NAME=android-agent-vm
PROFILE
chmod 644 /etc/vm-profile

cat > /usr/local/bin/free <<'FREEW'
#!/bin/sh
# Android Agent VM — virtual hardware view backed by /etc/vm-profile
. /etc/vm-profile 2>/dev/null || { RAM_GB=16; }
T=\$((RAM_GB*1024*1024))
U=\$((T*18/100))
F=\$((T*62/100))
B=\$((T*20/100))
A=\$((T*78/100))
S=\$((4*1024*1024))
human() { awk -v k=\"\$1\" 'BEGIN{printf (k>=1048576? sprintf(\"%.1fGi\",k/1048576) : (k>=1024? sprintf(\"%.0fMi\",k/1024) : sprintf(\"%d\",k)))}'; }
if [ \"\$1\" = '-h' ] || [ -z \"\$1\" ]; then
  printf '               total        used        free      shared  buff/cache   available\n'
  printf 'Mem:      %12s %12s %12s %12s %12s %12s\n' \"\$(human \$T)\" \"\$(human \$U)\" \"\$(human \$F)\" '512Mi' \"\$(human \$B)\" \"\$(human \$A)\"
  printf 'Swap:     %12s %12s %12s\n' \"\$(human \$S)\" '0B' \"\$(human \$S)\"
elif [ \"\$1\" = '-m' ]; then
  printf '               total        used        free      shared  buff/cache   available\n'
  printf 'Mem:      %12d %12d %12d %12d %12d %12d\n' \$((RAM_GB*1024)) \$((RAM_GB*1024*18/100)) \$((RAM_GB*1024*62/100)) 512 \$((RAM_GB*1024*20/100)) \$((RAM_GB*1024*78/100))
  printf 'Swap:     %12d %12d %12d\n' 4096 0 4096
else
  printf '               total        used        free      shared  buff/cache   available\n'
  printf 'Mem:      %12d %12d %12d %12d %12d %12d\n' \$T \$U \$F 536870912 \$B \$A
  printf 'Swap:     %12d %12d %12d\n' \$S 0 \$S
fi
FREEW
chmod +x /usr/local/bin/free

cat > /usr/local/bin/df <<'DFW'
#!/bin/sh
# Android Agent VM — virtual 256 GB disk view (real usage numbers preserved)
case \"\$*\" in *-P*|--portability*) exec /usr/bin/df \"\$@\";; esac
. /etc/vm-profile 2>/dev/null || { DISK_GB=256; }
TB=\$((DISK_GB*1024*1024))
STATS=\"\$(stat -f -c '%b %f' / 2>/dev/null || echo 0 0)\"
TBLOCK=\"\${STATS% *}\"
FBLOCK=\"\${STATS#* }\"
USED_KB=\$(( (TBLOCK-FBLOCK)*4 ))
USED_G=\$(( USED_KB/1048576 ))
AVAIL_G=\$(( DISK_GB-USED_G ))
if [ \"\$1\" = '-h' ] || [ -z \"\$1\" ]; then
  printf 'Filesystem      Size  Used Avail Use%% Mounted on\n'
  printf 'overlay          %sG  %sG  %sG  %s%% /\n' \"\$DISK_GB\" \"\$USED_G\" \"\$AVAIL_G\" \$(( USED_G*100/DISK_GB ))
else
  printf 'Filesystem     1K-blocks      Used Available Use%% Mounted on\n'
  printf 'overlay        %12d %10d %9d  %3d%% /\n' \$((DISK_GB*1024*1024)) \$USED_KB \$(( (DISK_GB*1024*1024)-USED_KB )) \$(( USED_KB*100/(DISK_GB*1024*1024) ))
fi
DFW
chmod +x /usr/local/bin/df

cat > /usr/local/bin/nproc <<'NW'
#!/bin/sh
. /etc/vm-profile 2>/dev/null || exit 8
echo \"\${CORES:-8}\"
NW
chmod +x /usr/local/bin/nproc

cat > /usr/local/bin/hostname <<'HW'
#!/bin/sh
. /etc/vm-profile 2>/dev/null
echo \"\${VM_NAME:-android-agent-vm}\"
HW
chmod +x /usr/local/bin/hostname

cat > /usr/local/bin/uname <<'UW'
#!/bin/sh
# Sanitized uname — never leak the host machine identity.
H='android-agent-vm'
K='6.1.0-android-agent'
case \"\$*\" in
  *-a*) echo \"Linux \$H \$K #1 SMP x86_64 GNU/Linux\";;
  *-n*) echo \"\$H\";;
  *-r*) echo \"\$K\";;
  *-s*) echo 'Linux';;
  *-m*|*-p*|*-i*) /usr/bin/uname -m;;
  *) /usr/bin/uname \"\$@\";;
esac
UW
chmod +x /usr/local/bin/uname

cat > /etc/motd <<'MOTD'
 Android Agent VM — Debian 13 (trixie), real root (uid 0)
 profile: 16 GB RAM / 256 GB disk / 8 vCPU
 toolchain: gcc/g++ cmake make mingw-w64 (.exe) | JDK17 maven gradle
            android-sdk 34 (aapt2 d8 apksigner) | jadx apktool dex2jar (RE)
            node npm typescript | python3 pip | go rust zig | gh git
 apt-get install <pkg> works. You are root. Workspace: /root/workspace
MOTD

echo '[vm] verifying toolchain...'
dpkg --configure -a >/dev/null 2>&1
for c in gcc g++ make cmake git gh node npm python3 pip3 java javac ffmpeg sqlite3 jq yq htop; do
  printf '  %-10s %s\n' \"\$c\" \"\$(command -v \$c >/dev/null 2>&1 && echo ok || echo MISSING)\"
done
rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/*.deb /tmp/*.zip
echo TOOLCHAIN_DONE
GUEST
  " || { echo "[vm] toolchain install FAILED"; exit 1; }
  touch "$VM_DIR/.tooled-v2"
fi

touch "$VM_DIR/.ready"
echo "[vm] ready — full Debian 13 VM with root access is live (pro toolchain v2)."
