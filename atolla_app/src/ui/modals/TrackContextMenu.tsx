import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import type { Artist } from 'atolla_core/src/models/Artist';
import { type Track, trackArtistNames, trackCreditedArtists } from 'atolla_core/src/models/Track';
import { INSTANT_MIX_LIMIT, type Transport } from 'atolla_core/src/transports/Transport';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import { theme } from '../../theme';
import { readableLogoTint } from '../components/ArtistLogo';
import { ArtistLogoRow } from '../components/ArtistLogoRow';
import { TrackList, type TrackListEntry } from '../components/TrackList';
import { ContextMenuActionRow } from './ContextMenuActionRow';
import { ModalBase } from './ModalBase';

export interface TrackContextMenuViewModel {
	animationsEnabled: boolean;
	logoColorCheckService: LogoColorCheckService;
	onAddToPlaylist?: () => void;
	onAlbumTap?: () => void;
	onArtistTap?: (artist: Artist) => void;
	onCreatePlaylist?: () => void;
	onDismiss: () => void;
	onLyrics: () => void;
	playbackStore: PlaybackStore;
	playlistId?: string;
	toastService: ToastService;
	track: Track;
	transport: Transport;
}

interface TrackContextMenuState {
	logoPendingArtistIds: Array<string>;
	logoUrlByArtistId: Record<string, string | null>;
	revision: number;
}

export class TrackContextMenu extends StatefulComponent<
	TrackContextMenuViewModel,
	TrackContextMenuState
> {
	state: TrackContextMenuState = {
		logoPendingArtistIds: [],
		logoUrlByArtistId: {},
		revision: 0,
	};

	private cachedPreviewEntry: Array<TrackListEntry> = [];
	private cachedPreviewEntrySource: Track | null = null;

	onCreate(): void {
		const { logoColorCheckService, track, transport } = this.viewModel;
		const artistIds = new Set(
			trackCreditedArtists(track)
				.map((artist) => artist.id)
				.filter((artistId) => artistId !== ''),
		);
		this.registerDisposable(logoColorCheckService.subscribe(this.bump));
		for (const artistId of artistIds) {
			void logoColorCheckService.check(artistId);
		}
		const logoPendingArtistIds: Array<string> = [];
		const logoUrlByArtistId: Record<string, string | null> = {};

		for (const artistId of artistIds) {
			const peeked = transport.peekArtistLogoUrl(artistId);
			if (peeked === undefined) {
				logoPendingArtistIds.push(artistId);
			} else {
				logoUrlByArtistId[artistId] = peeked;
			}
		}

		this.setState({
			logoPendingArtistIds,
			logoUrlByArtistId,
		});

		for (const artistId of logoPendingArtistIds) {
			transport.getArtistLogoUrl(artistId).then(
				(logoUrl) => this.settleArtistLogo(artistId, logoUrl),
				() => this.settleArtistLogo(artistId, null),
			);
		}
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private getArtists(): Array<Artist> {
		return trackCreditedArtists(this.viewModel.track).map((artist) => {
			const logoUrl = this.state.logoUrlByArtistId[artist.id];
			return logoUrl
				? {
						...artist,
						logoUrl,
					}
				: artist;
		});
	}

	private getLogoTints(): Record<string, string> {
		const tints: Record<string, string> = {};
		for (const artist of trackCreditedArtists(this.viewModel.track)) {
			const tint = readableLogoTint(
				this.viewModel.logoColorCheckService.getColor(artist.id),
				false,
			);
			if (tint) {
				tints[artist.id] = tint;
			}
		}

		return tints;
	}

	private getPreviewEntry(track: Track): Array<TrackListEntry> {
		if (track !== this.cachedPreviewEntrySource) {
			this.cachedPreviewEntrySource = track;
			this.cachedPreviewEntry = [
				{
					artworkId: track.albumId ?? null,
					artworkSource: track.albumImageUrl ?? null,
					id: track.id,
					meta: trackArtistNames(track) ?? track.albumName ?? '',
					title: track.name,
				},
			];
		}

		return this.cachedPreviewEntry;
	}

	private settleArtistLogo(artistId: string, logoUrl: string | null): void {
		if (this.isDestroyed()) {
			return;
		}

		this.setState({
			logoPendingArtistIds: this.state.logoPendingArtistIds.filter((id) => id !== artistId),
			logoUrlByArtistId: {
				...this.state.logoUrlByArtistId,
				[artistId]: logoUrl,
			},
		});
	}

	handlePlayNext = (): void => {
		this.viewModel.playbackStore.playNext(
			[
				this.viewModel.track,
			],
			[
				this.viewModel.playlistId ?? null,
			],
		);
		this.viewModel.toastService.show({
			message: Strings.playingNextToast(),
			variant: ToastTypes.success,
		});
		this.viewModel.onDismiss();
	};

	handleInstantMix = (): void => {
		const reportFailure = (): void => {
			this.viewModel.toastService.show({
				message: Strings.instantMixFailedToast(),
				variant: ToastTypes.error,
			});
		};

		this.viewModel.transport
			.getInstantMix(
				{
					id: this.viewModel.track.id,
					kind: 'track',
				},
				INSTANT_MIX_LIMIT,
			)
			.then((mix) => {
				if (mix.length === 0) {
					reportFailure();
					return;
				}

				this.viewModel.playbackStore.playTracks(mix, 0);
			}, reportFailure);

		this.viewModel.onDismiss();
	};

	handleAddToQueue = (): void => {
		this.viewModel.playbackStore.addToQueue(
			[
				this.viewModel.track,
			],
			[
				this.viewModel.playlistId ?? null,
			],
		);
		this.viewModel.toastService.show({
			message: Strings.addedToQueueToast(),
			variant: ToastTypes.success,
		});
		this.viewModel.onDismiss();
	};

	handleAddToUpNext = (): void => {
		this.viewModel.playbackStore.addToUpNext(
			[
				this.viewModel.track,
			],
			[
				this.viewModel.playlistId ?? null,
			],
		);
		this.viewModel.toastService.show({
			message: Strings.addedToUpNextToast(),
			variant: ToastTypes.success,
		});
		this.viewModel.onDismiss();
	};

	handleAddToPlaylist = (): void => {
		this.viewModel.onAddToPlaylist?.();
	};

	handleCreatePlaylist = (): void => {
		this.viewModel.onCreatePlaylist?.();
	};

	handleBackdropTap = (): void => {
		this.viewModel.onDismiss();
	};

	handleLyrics = (): void => {
		this.viewModel.onLyrics();
	};

	handleLyricsUnavailable = (): void => {
		this.viewModel.toastService.show({
			message: Strings.lyricsEmpty(),
			variant: ToastTypes.error,
		});
	};

	handleAlbumTap = (_trackId: string): void => {
		if (this.viewModel.onAlbumTap) {
			this.viewModel.onAlbumTap();
			this.viewModel.onDismiss();
		}
	};

	handleArtistTap = (artist: Artist): void => {
		if (artist.id !== '') {
			this.viewModel.onArtistTap?.(artist);
		}
		this.viewModel.onDismiss();
	};

	onRender(): void {
		const { animationsEnabled, onCreatePlaylist, track } = this.viewModel;

		const previewEntry = this.getPreviewEntry(track);

		<ModalBase
			accessibilityId='track-context-menu'
			backdropAccessibilityId='track-context-backdrop'
			cardStyle={styles.card}
			onDismiss={this.handleBackdropTap}
		>
			<ArtistLogoRow
				accessibilityId='track-context-artist-logo'
				artists={this.getArtists()}
				fallbackTextContainerStyle={styles.artistNameContainer}
				fallbackTextStyle={styles.artistName}
				logoPendingArtistIds={this.state.logoPendingArtistIds}
				logoStyle={styles.logoImage}
				logoTintByArtistId={this.getLogoTints()}
				numberOfLines={2}
				onArtistTap={this.handleArtistTap}
				style={styles.logoContainer}
			/>
			<view accessibilityId='track-context-track' accessibilityLabel='track-context-track'>
				<TrackList
					onTrackTap={this.viewModel.onAlbumTap ? this.handleAlbumTap : undefined}
					tracks={previewEntry}
				/>
			</view>
			<view style={styles.divider} />
			<ContextMenuActionRow
				accessibilityId='track-context-play-next'
				animationsEnabled={animationsEnabled}
				icon={res.playnext}
				label={Strings.playNext()}
				onPress={this.handlePlayNext}
			/>
			<ContextMenuActionRow
				accessibilityId='track-context-add-to-up-next'
				animationsEnabled={animationsEnabled}
				icon={res.addtoupnext}
				label={Strings.addToUpNext()}
				onPress={this.handleAddToUpNext}
			/>
			<ContextMenuActionRow
				accessibilityId='track-context-add-to-queue'
				animationsEnabled={animationsEnabled}
				icon={res.addtoqueue}
				label={Strings.addToQueue()}
				onPress={this.handleAddToQueue}
			/>
			<ContextMenuActionRow
				accessibilityId='track-context-instant-mix'
				animationsEnabled={animationsEnabled}
				icon={res.instantmix}
				label={Strings.instantMix()}
				onPress={this.handleInstantMix}
			/>
			<ContextMenuActionRow
				accessibilityId='track-context-add-to-playlist'
				animationsEnabled={animationsEnabled}
				icon={res.addtoplaylist}
				label={Strings.addToPlaylist()}
				onPress={this.handleAddToPlaylist}
			/>
			{onCreatePlaylist && (
				<ContextMenuActionRow
					accessibilityId='track-context-create-playlist'
					animationsEnabled={animationsEnabled}
					icon={res.createnewplaylist}
					label={Strings.createNewPlaylist()}
					onPress={this.handleCreatePlaylist}
				/>
			)}
			<ContextMenuActionRow
				accessibilityId='track-context-lyrics'
				animationsEnabled={animationsEnabled}
				disabled={track.hasLyrics === false}
				icon={res.lyrics}
				label={Strings.lyrics()}
				onDisabledPress={this.handleLyricsUnavailable}
				onPress={this.handleLyrics}
			/>
		</ModalBase>;
	}
}

const styles = {
	artistName: new Style<Label>({
		...theme.text.display,
		textAlign: 'center',
		width: '100%',
	}),
	artistNameContainer: new Style<Layout>({
		padding: 0,
		width: '100%',
	}),
	card: new Style<View>({
		backgroundColor: theme.colors.bg,
		borderColor: theme.colors.separator,
		borderRadius: theme.radius.default,
		borderWidth: 1,
		padding: theme.scale(16),
		slowClipping: true,
		width: '90%',
	}),
	divider: new Style<View>({
		backgroundColor: theme.colors.separator,
		height: 1,
		marginBottom: theme.scale(8),
		marginTop: theme.scale(8),
		width: '100%',
	}),
	logoContainer: new Style<View>({
		alignItems: 'center' as const,
		height: theme.scale(70),
		marginBottom: theme.scale(12),
		slowClipping: true,
		width: '100%',
	}),
	logoImage: new Style<ImageView>({
		height: '100%',
		objectFit: 'contain' as const,
		width: '100%',
	}),
};
