import type { Track } from 'atolla_core/src/models/Track';
import type { StoreFiles } from '../FileKeyValueStore';
import type { MediaServerTransports } from '../media-server/Transports';
import type { PlayerConfig } from '../PlayerConfig';
import type { QueueOwner } from '../state/QueueOwner';

// Matches audio_player.zig's max_track_id_bytes, so an id this accepts is one the engine can hold.
const MAX_TRACK_ID_LENGTH = 128;

const TRACK_ID = /^[A-Za-z0-9_-]+$/;

export interface ResolvedSource {
	authHeader: string;
	source: string;
}

export interface SourceResolverDeps {
	config: PlayerConfig;
	files: StoreFiles;
	queueOwner: QueueOwner;
	transports: MediaServerTransports;
}

export function isMediaTrackId(trackId: string): boolean {
	return trackId.length > 0 && trackId.length <= MAX_TRACK_ID_LENGTH && TRACK_ID.test(trackId);
}

export function makeSourceResolver(
	deps: SourceResolverDeps,
): (track: Track) => ResolvedSource | null {
	return (track) => {
		const local = resolveLocalSource(deps.config, track.id);
		if (local !== null && deps.files.existsSync(local)) {
			return {
				authHeader: '',
				source: local,
			};
		}

		const owner = deps.queueOwner.get();
		if (owner === null) {
			return null;
		}

		const access = deps.transports.forUser(owner);
		if (access === null) {
			return null;
		}

		const url = access.transport.getTrackCacheUrl(track.id);

		return url === null
			? null
			: {
					authHeader: access.authHeader,
					source: url,
				};
	};
}

// Composed from a validated id rather than joined with one: an id of `../../pairing/controllers`
// would otherwise read, and at step 11 write, outside the media directory.
export function resolveLocalSource(config: PlayerConfig, trackId: string): string | null {
	if (!isMediaTrackId(trackId)) {
		return null;
	}

	return `${config.mediaCacheDir}/${trackId}`;
}
