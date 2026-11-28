#!/usr/bin/env bash
# Builds the linux-arm64 sysroot the cross build compiles against (see .bazelrc's linux-arm64
# config). Run it in a throwaway jammy container: it adds arm64 to that container's apt, has apt
# download the packages and check them against each archive's signature, then unpacks them into a
# directory.
#
# jammy rather than the host's suite, for two reasons. apt.llvm.org ships libc++ **16** for jammy,
# matching the clang the toolchain uses; noble only offers 17+, and pairing those headers with
# clang 16 is a fight. And glibc 2.35 is older than any live Pi OS, so the binary is not pinned to
# whatever the builder happens to run. boost and zlib are built from source by bazel, so they are
# deliberately absent here.
set -euo pipefail

SYSROOT="${1:-/opt/sysroot-arm64}"

if ! grep -qx 'VERSION_CODENAME=jammy' /etc/os-release; then
	echo "run this in a jammy container, it rewrites apt's sources" >&2
	exit 1
fi

PACKAGES=(
	libc++-16-dev:arm64
	libc++1-16:arm64
	libc++abi-16-dev:arm64
	libc++abi1-16:arm64
	libc6:arm64
	libc6-dev:arm64
	libgcc-11-dev:arm64
	libgcc-s1:arm64
	libstdc++-11-dev:arm64
	libstdc++6:arm64
	libunwind-16:arm64
	libunwind-16-dev:arm64
	linux-libc-dev:arm64
)

UBUNTU_KEYRING=/usr/share/keyrings/ubuntu-archive-keyring.gpg
LLVM_KEY=/etc/apt/keyrings/apt.llvm.org.asc

apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ca-certificates curl
mkdir -p /etc/apt/keyrings
curl -fsSL --retry 3 --retry-delay 2 -o "$LLVM_KEY" https://apt.llvm.org/llvm-snapshot.gpg.key

dpkg --add-architecture arm64
sed -i 's/^deb /deb [arch=amd64] /' /etc/apt/sources.list
cat >/etc/apt/sources.list.d/arm64.list <<EOF
deb [arch=arm64 signed-by=$UBUNTU_KEYRING] http://ports.ubuntu.com/ubuntu-ports jammy main universe
deb [arch=arm64 signed-by=$UBUNTU_KEYRING] http://ports.ubuntu.com/ubuntu-ports jammy-updates main
deb [arch=arm64 signed-by=$LLVM_KEY] https://apt.llvm.org/jammy llvm-toolchain-jammy-16 main
EOF
apt-get update -qq

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chown _apt "$work"
(cd "$work" && apt-get download -qq "${PACKAGES[@]}")

mkdir -p "$SYSROOT"
for deb in "$work"/*.deb; do
	echo "unpacking $(basename "$deb")"
	dpkg-deb -x "$deb" "$SYSROOT"
done

# Packages still ship runtime libraries into /lib, while a real ubuntu root has /lib -> usr/lib
# (usrmerge) so both spellings resolve. Linker scripts and symlinks use each of them, so merge.
if [ -d "$SYSROOT/lib" ] && [ ! -L "$SYSROOT/lib" ]; then
	mkdir -p "$SYSROOT/usr/lib"
	cp -a "${SYSROOT:?}/lib/." "${SYSROOT:?}/usr/lib/"
	rm -rf "${SYSROOT:?}/lib"
	ln -s usr/lib "${SYSROOT:?}/lib"
fi

# Absolute symlinks (libm.so -> /lib/aarch64-linux-gnu/libm.so.6 and friends) resolve against the
# builder's root, where they dangle. The linker then silently falls back to the static libm.a,
# which references glibc-private symbols it cannot satisfy — so repoint them inside the sysroot.
find "$SYSROOT" -type l | while read -r link; do
	target="$(readlink "$link")"
	case "$target" in /*) ln -sfn "$SYSROOT$target" "$link" ;; esac
done

# The toolchain asks the linker for `-l:c++.a` / `-l:c++abi.a` — exact filenames rather than the
# usual lib-prefixed form, so the shipped libc++.a does not match on its own.
ln -sf libc++.a "$SYSROOT/usr/lib/llvm-16/lib/c++.a"
ln -sf libc++abi.a "$SYSROOT/usr/lib/llvm-16/lib/c++abi.a"

echo "arm64 sysroot ready at $SYSROOT"
