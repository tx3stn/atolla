#!/usr/bin/env bash
# Builds the linux-arm64 sysroot the cross build compiles against (see .bazelrc's linux-arm64
# config). Run it in a throwaway bookworm container: it adds arm64 to that container's apt, has apt
# download the packages and check them against the archive's signature, then unpacks them into a
# directory.
#
# bookworm because it's the oldest distro atolla supports, so its glibc 2.36 becomes the binary's
# floor, and it packages libc++ 16 to match the toolchain's clang. bazel builds boost and zlib from
# source, so they aren't here.
set -euo pipefail

SYSROOT="${1:-/opt/sysroot-arm64}"

if ! grep -qx 'VERSION_CODENAME=bookworm' /etc/os-release; then
	echo "run this in a bookworm container, it adds arm64 to apt" >&2
	exit 1
fi

PACKAGES=(
	libc++-16-dev:arm64
	libc++1-16:arm64
	libc++abi-16-dev:arm64
	libc++abi1-16:arm64
	libc6:arm64
	libc6-dev:arm64
	libgcc-12-dev:arm64
	libgcc-s1:arm64
	libstdc++-12-dev:arm64
	libstdc++6:arm64
	libunwind-16:arm64
	libunwind-16-dev:arm64
	linux-libc-dev:arm64
)

dpkg --add-architecture arm64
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

# Packages still ship runtime libraries into /lib, while a real Debian root has /lib -> usr/lib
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
