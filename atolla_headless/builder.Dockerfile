# Linux build environment for the headless player. CI builds in it too, so CI and a local linux
# build use the same image.

FROM ghcr.io/tx3stn/vrsn:2.1.0@sha256:21e3e605a5f5b68af529d6ac810ad65b0192ccf277d26c1633e4efe4979a2775 AS vrsn

# bookworm because it's the oldest distro atolla supports, and a native build takes its glibc floor
# from the system it builds on. It still packages libtinfo5, which valdi's hermetic LLVM 16 clang
# links.
FROM debian:bookworm@sha256:268fb24c39bca92d326dd83ea3abebe4a3f7751c804ffef23bb6d857dd343ff8

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
	ca-certificates \
	curl \
	git \
	libc6-dev \
	libncurses6 \
	libstdc++-12-dev \
	libtinfo5 \
	libxml2 \
	python3 \
	unzip \
	xz-utils \
	zip \
	zlib1g-dev \
	&& rm -rf /var/lib/apt/lists/*

# bazelisk rather than a pinned bazel so the container tracks .bazelversion like every other host
ARG BAZELISK_VERSION=v1.29.0
RUN arch="$(dpkg --print-architecture)" \
	&& curl -fsSL -o /usr/local/bin/bazel \
	"https://github.com/bazelbuild/bazelisk/releases/download/${BAZELISK_VERSION}/bazelisk-linux-${arch}" \
	&& chmod +x /usr/local/bin/bazel

COPY --from=vrsn /usr/bin/vrsn /usr/local/bin/vrsn

# symlink_prefix keeps the container from replacing the host's bazel-* convenience symlinks in the
# bind-mounted workspace, which point at darwin output. watchfs needs inotify, which does not
# survive a macOS bind mount.
RUN printf 'build --symlink_prefix=/\nbuild --nowatchfs\n' >/root/.bazelrc

# CI's checkout belongs to the runner's user and the build runs as root. git refuses a repository
# another user owns, and the version stamp needs git.
RUN git config --system --add safe.directory /workspace

COPY .scripts/make-arm64-sysroot.sh /tmp/make-arm64-sysroot.sh
RUN /tmp/make-arm64-sysroot.sh /opt/sysroot-arm64 && rm /tmp/make-arm64-sysroot.sh

WORKDIR /workspace

CMD ["bash"]
