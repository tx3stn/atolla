#!/bin/sh
TARGET=$(zig env | grep 'target' | sed 's/.*"\([^"]*\)".*/\1/' | cut -d'.' -f1)
ATOLLA_HEADLESS=atolla_headless/native/zig/atolla_headless.zig
WIRE_CRYPTO=atolla_sync/native/zig/wire_crypto.zig

case "$1" in
"")
	"$0" app && "$0" cli && "$0" wire && "$0" controller
	;;
app)
	# -lc: the algorithms call malloc/free directly; macOS always links libSystem
	# but linux needs libc linked explicitly
	zig test -target "$TARGET" -lc \
		--dep daemon \
		--dep controller_crypto \
		--dep wire_crypto \
		-Mroot=atolla_app/native/zig/atolla_algorithms.zig \
		--dep wire_crypto \
		-Mdaemon=atolla_headless/native/zig/http_server.zig \
		--dep wire_crypto \
		-Mcontroller_crypto=atolla_sync/native/zig/controller_crypto.zig \
		-Mwire_crypto="$WIRE_CRYPTO"
	;;
cli)
	zig test -target "$TARGET" -lc \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:audio_player)
	zig test -target "$TARGET" -lc \
		--test-filter "audio_player.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:audio_stream)
	zig test -target "$TARGET" -lc \
		--test-filter "audio_stream.test." \
		--test-filter "audio_wire.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:gst)
	zig test -target "$TARGET" -lc \
		--test-filter "gst.test." \
		--test-filter "gst_net.test." \
		--test-filter "clock.test." \
		--test-filter "wav.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:server)
	zig test -target "$TARGET" -lc \
		--test-filter "http_server.test." \
		--test-filter "router.test." \
		--test-filter "fuzz_corpus.test." \
		--test-filter "bridge.test." \
		--test-filter "problem.test." \
		--test-filter "api_version.test." \
		--test-filter "hello.test." \
		--test-filter "rate_limit.test." \
		--test-filter "replay_guard.test." \
		--test-filter "sealed_body.test." \
		--test-filter "log.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:control)
	zig test -target "$TARGET" -lc \
		--test-filter "command.test." \
		--test-filter "state.test." \
		--test-filter "pair.test." \
		--test-filter "credentials.test." \
		--test-filter "data_dir.test." \
		--test-filter "driver.test." \
		--test-filter "stream_key.test." \
		--test-filter "media_server.test." \
		--test-filter "random_bytes.test." \
		--test-filter "update.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:media)
	zig test -target "$TARGET" -lc \
		--test-filter "media_fetcher.test." \
		--test-filter "media_store.test." \
		--test-filter "cache_window.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
cli:network)
	zig test -target "$TARGET" -lc \
		--test-filter "admission.test." \
		--test-filter "socket_reader.test." \
		--test-filter "dscp.test." \
		--test-filter "local_address.test." \
		--test-filter "port_check.test." \
		--dep wire_crypto -Mroot="$ATOLLA_HEADLESS" -Mwire_crypto="$WIRE_CRYPTO"
	;;
wire)
	zig test "$WIRE_CRYPTO" -target "$TARGET"
	;;
controller)
	zig test -target "$TARGET" \
		--dep wire_crypto \
		-Mroot=atolla_sync/native/zig/controller_crypto.zig \
		-Mwire_crypto="$WIRE_CRYPTO"
	;;
*)
	echo "unknown zig test group: $1" >&2
	exit 1
	;;
esac
