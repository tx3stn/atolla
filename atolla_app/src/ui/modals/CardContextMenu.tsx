import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import type { Track } from 'atolla_core/src/models/Track';
import {
	INSTANT_MIX_LIMIT,
	type InstantMixSeed,
	type Transport,
} from 'atolla_core/src/transports/Transport';
import { startPagedPlayback } from 'atolla_player/src/services/PagedPlayback';
import type { TrackSource } from 'atolla_player/src/services/TrackSource';
import { type PlaybackStore, shuffleArray } from 'atolla_player/src/stores/Playback';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, View } from 'valdi_tsx/src/NativeTemplateElements';
import {
	type EntityRef,
	type EntityTrackOptions,
	entityTrackSource,
} from '../../services/EntityTracks';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import { theme } from '../../theme';
import { ArtistLogo, readableLogoTint } from '../components/ArtistLogo';
import { CachedImage } from '../components/CachedImage';
import { ContextMenuActionRow } from './ContextMenuActionRow';
import { ModalBase } from './ModalBase';

export type CardContextMenuCard = EntityRef;

export interface CardContextMenuViewModel {
	animationsEnabled: boolean;
	card: CardContextMenuCard;
	isPinned: boolean;
	logoColorCheckService: LogoColorCheckService;
	onAddToPlaylist?: (tracks: TrackSource) => void;
	onArtistTap?: () => void;
	onCreatePlaylist?: (tracks: TrackSource) => void;
	onDismiss: () => void;
	onEntityTap?: () => void;
	onPin: () => void;
	onUnpin: () => void;
	playbackStore: PlaybackStore;
	toastService: ToastService;
	transport: Transport;
}

interface CardContextMenuState {
	artistLogoUrl: string | null;
	logoPending: boolean;
	revision: number;
}

// large collections (genres, big playlists) stream their tracks into the queue a page at a time
// rather than materializing everything up front.
// play backfills as the queue drains, play next / add to queue take a single page
const TRACK_PAGE_SIZE = 50;

export class CardContextMenu extends StatefulComponent<
	CardContextMenuViewModel,
	CardContextMenuState
> {
	state: CardContextMenuState = {
		artistLogoUrl: null,
		logoPending: false,
		revision: 0,
	};

	onCreate(): void {
		const artistId = this.cardArtistId();
		if (!artistId) {
			return;
		}

		this.registerDisposable(this.viewModel.logoColorCheckService.subscribe(this.bump));
		void this.viewModel.logoColorCheckService.check(artistId);

		const known =
			this.viewModel.card.kind === 'artist' ? (this.viewModel.card.artist.logoUrl ?? null) : null;
		const peeked = known ?? this.viewModel.transport.peekArtistLogoUrl(artistId);
		if (peeked !== undefined) {
			this.setState({
				artistLogoUrl: peeked,
			});
			return;
		}

		this.setState({
			logoPending: true,
		});
		this.viewModel.transport.getArtistLogoUrl(artistId).then(
			(artistLogoUrl) => {
				if (!this.isDestroyed()) {
					this.setState({
						artistLogoUrl,
						logoPending: false,
					});
				}
			},
			() => {
				if (!this.isDestroyed()) {
					this.setState({
						logoPending: false,
					});
				}
			},
		);
	}

	private instantMixSeed(): InstantMixSeed {
		const { card } = this.viewModel;
		switch (card.kind) {
			case 'album':
				return {
					id: card.album.id,
					kind: 'album',
				};
			case 'artist':
				return {
					id: card.artist.id,
					kind: 'artist',
				};
			case 'genre':
				return {
					id: card.genre.id,
					kind: 'genre',
				};
			case 'playlist':
				return {
					id: card.playlist.id,
					kind: 'playlist',
				};
		}
	}

	private trackSource(options?: EntityTrackOptions): TrackSource {
		return entityTrackSource(this.viewModel.card, this.viewModel.transport, options);
	}

	private applyArtistLogo(): void {
		const artistId = this.cardArtistId();
		const { artistLogoUrl } = this.state;
		if (artistId && artistLogoUrl) {
			this.viewModel.playbackStore.setArtistLogoUrl(artistId, artistLogoUrl);
		}
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private cardArtistId(): string | null {
		const { card } = this.viewModel;
		return card.kind === 'album'
			? card.album.artistId
			: card.kind === 'artist'
				? card.artist.id
				: null;
	}

	private withPagedPage(
		tracks: TrackSource,
		action: (tracks: Array<Track>, playlistIds: Array<string | null>) => void,
	): void {
		tracks(1, TRACK_PAGE_SIZE).then(
			({ items, playlistId }) => {
				if (items.length === 0) return;
				action(
					items,
					items.map(() => playlistId ?? null),
				);
			},
			() => {},
		);
	}

	handlePlay = (): void => {
		const tracks = this.trackSource();
		if (this.viewModel.card.kind === 'album') {
			const album = this.viewModel.card.album;

			tracks(1, TRACK_PAGE_SIZE).then(
				({ items }) => {
					if (items.length > 0) this.viewModel.playbackStore.play(items, album);
				},
				() => {},
			);
		} else {
			startPagedPlayback(this.viewModel.playbackStore, tracks, TRACK_PAGE_SIZE);
		}

		this.applyArtistLogo();
		this.viewModel.onDismiss();
	};

	handlePlayNext = (): void => {
		this.withPagedPage(this.trackSource(), (tracks, playlistIds) =>
			this.viewModel.playbackStore.playNext(tracks, playlistIds),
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

		this.viewModel.transport.getInstantMix(this.instantMixSeed(), INSTANT_MIX_LIMIT).then((mix) => {
			if (mix.length === 0) {
				reportFailure();
				return;
			}

			this.viewModel.playbackStore.playTracks(mix, 0);
		}, reportFailure);

		this.viewModel.onDismiss();
	};

	handleAddToQueue = (): void => {
		this.withPagedPage(this.trackSource(), (tracks, playlistIds) =>
			this.viewModel.playbackStore.addToQueue(tracks, playlistIds),
		);
		this.viewModel.toastService.show({
			message: Strings.addedToQueueToast(),
			variant: ToastTypes.success,
		});
		this.viewModel.onDismiss();
	};

	handleAddToUpNext = (): void => {
		this.withPagedPage(this.trackSource(), (tracks, playlistIds) =>
			this.viewModel.playbackStore.addToUpNext(tracks, playlistIds),
		);
		this.viewModel.toastService.show({
			message: Strings.addedToUpNextToast(),
			variant: ToastTypes.success,
		});
		this.viewModel.onDismiss();
	};

	handleShuffle = (): void => {
		const { card, playbackStore } = this.viewModel;
		if (card.kind === 'album' || card.kind === 'artist') {
			this.trackSource()(1, TRACK_PAGE_SIZE).then(
				({ items }) => {
					if (items.length === 0) return;
					const shuffled = shuffleArray(items);
					if (card.kind === 'album') {
						playbackStore.play(shuffled, card.album);
					} else {
						playbackStore.playTracks(shuffled);
					}
				},
				() => {},
			);
		} else {
			startPagedPlayback(
				playbackStore,
				this.trackSource({
					sort: 'random',
				}),
				TRACK_PAGE_SIZE,
			);
		}

		this.applyArtistLogo();
		this.viewModel.onDismiss();
	};

	handleAddToPlaylist = (): void => {
		const tracks = this.trackSource();
		this.viewModel.onDismiss();
		this.viewModel.onAddToPlaylist?.(tracks);
	};

	handleCreatePlaylist = (): void => {
		const tracks = this.trackSource();
		this.viewModel.onDismiss();
		this.viewModel.onCreatePlaylist?.(tracks);
	};

	handlePinToggle = (): void => {
		if (this.viewModel.isPinned) {
			this.viewModel.onUnpin();
		} else {
			this.viewModel.onPin();
		}
		this.viewModel.onDismiss();
	};

	handleBackdropTap = (): void => {
		this.viewModel.onDismiss();
	};

	handleArtistTap = (): void => {
		if (this.viewModel.onArtistTap) {
			this.viewModel.onArtistTap();
		}
		this.viewModel.onDismiss();
	};

	handleEntityTap = (): void => {
		if (this.viewModel.onEntityTap) {
			this.viewModel.onEntityTap();
		}
		this.viewModel.onDismiss();
	};

	onRender(): void {
		const { animationsEnabled, card, isPinned, logoColorCheckService, onCreatePlaylist } =
			this.viewModel;
		const artistId = this.cardArtistId();
		const logoTint = artistId
			? readableLogoTint(logoColorCheckService.getColor(artistId), false)
			: undefined;

		<ModalBase
			accessibilityId='card-context-menu'
			backdropAccessibilityId='card-context-backdrop'
			cardStyle={styles.card}
			onDismiss={this.handleBackdropTap}
		>
			{card.kind === 'album' && (
				<view onTap={this.handleArtistTap} style={styles.logoTapArea}>
					<ArtistLogo
						artistId={card.album.artistId}
						containerStyle={styles.logoContainer}
						fallbackText={card.album.artistName}
						logoPending={this.state.logoPending}
						logoSource={this.state.artistLogoUrl}
						logoStyle={styles.logoImage}
						logoTint={logoTint}
					/>
				</view>
			)}
			{card.kind === 'album' && (
				<view
					accessibilityId='card-context-menu-album'
					accessibilityLabel='card-context-menu-album'
					onTap={this.handleEntityTap}
					style={styles.entityRow}
				>
					<CachedImage
						category='album_art_thumb'
						id={card.album.id}
						style={styles.entityArtwork}
						url={card.album.imageUrl}
					/>
					<label numberOfLines={2} style={styles.entityLabel} value={card.album.name} />
				</view>
			)}
			{card.kind === 'artist' && (
				<view onTap={this.handleArtistTap} style={styles.logoTapArea}>
					<ArtistLogo
						artistId={card.artist.id}
						containerStyle={styles.logoContainer}
						fallbackText={card.artist.name}
						logoPending={this.state.logoPending}
						logoSource={this.state.artistLogoUrl}
						logoStyle={styles.logoImage}
						logoTint={logoTint}
					/>
				</view>
			)}
			{card.kind === 'playlist' && (
				<view onTap={this.handleEntityTap} style={styles.entityRow}>
					<CachedImage
						category='playlist_image_thumb'
						id={card.playlist.id}
						style={styles.entityArtwork}
						url={card.playlist.imageUrl}
					/>
					<label numberOfLines={2} style={styles.entityLabel} value={card.playlist.name} />
				</view>
			)}
			{card.kind === 'genre' && (
				<view onTap={this.handleEntityTap} style={styles.entityRow}>
					<CachedImage
						category='genre_art'
						id={card.genre.id}
						style={styles.entityArtwork}
						url={card.genre.imageUrl}
					/>
					<label numberOfLines={2} style={styles.entityLabel} value={card.genre.name} />
				</view>
			)}
			<view style={styles.divider} />
			<ContextMenuActionRow
				accessibilityId='card-context-play'
				animationsEnabled={animationsEnabled}
				icon={res.play}
				label={Strings.play()}
				onPress={this.handlePlay}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-play-next'
				animationsEnabled={animationsEnabled}
				icon={res.playnext}
				label={Strings.playNext()}
				onPress={this.handlePlayNext}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-add-to-up-next'
				animationsEnabled={animationsEnabled}
				icon={res.addtoupnext}
				label={Strings.addToUpNext()}
				onPress={this.handleAddToUpNext}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-add-to-queue'
				animationsEnabled={animationsEnabled}
				icon={res.addtoqueue}
				label={Strings.addToQueue()}
				onPress={this.handleAddToQueue}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-shuffle'
				animationsEnabled={animationsEnabled}
				icon={res.shuffle}
				label={Strings.shuffle()}
				onPress={this.handleShuffle}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-instant-mix'
				animationsEnabled={animationsEnabled}
				icon={res.instantmix}
				label={Strings.instantMix()}
				onPress={this.handleInstantMix}
			/>
			<ContextMenuActionRow
				accessibilityId='card-context-add-to-playlist'
				animationsEnabled={animationsEnabled}
				icon={res.addtoplaylist}
				label={Strings.addToPlaylist()}
				onPress={this.handleAddToPlaylist}
			/>
			{onCreatePlaylist && (
				<ContextMenuActionRow
					accessibilityId='card-context-create-playlist'
					animationsEnabled={animationsEnabled}
					icon={res.createnewplaylist}
					label={Strings.createNewPlaylist()}
					onPress={this.handleCreatePlaylist}
				/>
			)}
			<ContextMenuActionRow
				accessibilityId='card-context-pin'
				animationsEnabled={animationsEnabled}
				icon={res.pin}
				label={isPinned ? Strings.unpin() : Strings.pinToHome()}
				onPress={this.handlePinToggle}
			/>
		</ModalBase>;
	}
}

const styles = {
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
	entityArtwork: new Style<ImageView>({
		borderRadius: theme.radius.card,
		height: theme.scale(40),
		marginRight: theme.scale(12),
		width: theme.scale(40),
	}),
	entityLabel: new Style<Label>({
		...theme.text.main,
		flexGrow: 1,
		flexShrink: 1,
	}),
	entityRow: new Style<View>({
		alignItems: 'center' as const,
		flexDirection: 'row' as const,
		marginBottom: theme.scale(4),
		paddingBottom: theme.scale(8),
		paddingLeft: theme.scale(10),
		paddingRight: theme.scale(12),
		paddingTop: theme.scale(8),
		width: '100%',
	}),
	logoContainer: new Style<View>({
		alignItems: 'center' as const,
		height: theme.scale(60),
		marginBottom: theme.scale(12),
		slowClipping: true,
		width: '100%',
	}),
	logoImage: new Style<ImageView>({
		height: '100%',
		objectFit: 'contain' as const,
		width: '100%',
	}),
	logoTapArea: new Style<View>({
		width: '100%',
	}),
};
