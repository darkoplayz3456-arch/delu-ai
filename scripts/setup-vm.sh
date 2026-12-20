#!/bin/bash
# Android Agent — full Linux VM bootstrap.
#
# Installs a REAL Debian 13 (trixie) root filesystem under <data>/vm/base that
# the agent executes into via user namespaces (real root inside, kernel-level
# isolation) + chroot. One shared toolchain layer; each user gets their own
# workspace bind-mounted at /root/workspace inside the VM.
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
printf 'force_color_prompt=1\n' > "$BASE/root/.bashrc_nocolor" 2>/dev/null || true
mkdir -p "$BASE/root/workspace" "$VM_DIR/devfiles"

# /dev cannot be mounted or mknod'd inside a user namespace on hardened
# kernels — ship regular-file stand-ins (functionally fine for null/zero/etc).
: > "$VM_DIR/devfiles/null"
dd if=/dev/zero of="$VM_DIR/devfiles/zero" bs=1M count=2 status=none
: > "$VM_DIR/devfiles/full"
head -c 65536 /dev/urandom > "$VM_DIR/devfiles/urandom"
cp "$VM_DIR/devfiles/urandom" "$VM_DIR/devfiles/random"

if [ ! -f "$VM_DIR/.tooled" ]; then
  echo "[vm] installing toolchain into the VM (build-essential, python3, node, npm, git, curl...) — first run only, a few minutes..."
  unshare -Umrpf --map-root-user /bin/sh -c "
    mount -t tmpfs -o size=128m tmpfs $BASE/dev || exit 1
    cp $VM_DIR/devfiles/* $BASE/dev/ 2>/dev/null
    chmod 666 $BASE/dev/* 2>/dev/null
    chroot $BASE /bin/bash -c '
      export DEBIAN_FRONTEND=noninteractive
      apt-get update -qq 2>&1 | tail -1
      apt-get install -y -qq build-essential python3 python3-pip python3-venv nodejs npm curl wget git file zip unzip jq less vim-tiny nano >/dev/null 2>&1
      echo TOOLCHAIN_RC=\$?
      gcc --version 2>/dev/null | head -1
      g++ --version 2>/dev/null | head -1
      node --version 2>/dev/null
      npm --version 2>/dev/null
      python3 --version 2>/dev/null
      git --version 2>/dev/null | head -1
    '
  " || { echo "[vm] toolchain install FAILED"; exit 1; }
  touch "$VM_DIR/.tooled"
fi

touch "$VM_DIR/.ready"
echo "[vm] ready — full Debian 13 VM with root access is live."
