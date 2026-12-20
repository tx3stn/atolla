import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import type { LanguageCode } from 'atolla_core/src/Language';
import type { Track } from 'atolla_core/src/models/Track';
import { INSTANT_MIX_LIMIT, type Transport } from 'atolla_core/src/transports/Transport';
import {
	SHUFFLE_PAGE_SIZE,
	ShuffleQueueLoader,
} from 'atolla_player/src/services/ShuffleQueueLoader';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { Layout } from 'valdi_tsx/src/NativeTemplateElements';
import type { AudioMuseTransport } from '../../integrations/audiomuse/Transport';
import { type ConnectionMode, ConnectionModes } from '../../models/App';
import { findTracksInOrder } from '../../services/Search';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { type Card, CardGrid } from './CardGrid';
import { HomeSectionHeader } from './HomeSectionHeader';

export interface MixesSectionViewModel {
	audioMuse: AudioMuseTransport | null;
	connectionMode: ConnectionMode;
	gridColumns: number;
	language: LanguageCode;
	playbackStore: PlaybackStore;
	toastService: ToastService;
	transport: Transport;
}

const SHUFFLE_LIBRARY_MIX_ID = 'mix-shuffle-library';
const RANDOM_ALBUM_MIX_ID = 'mix-random-album';
const RANDOM_YEAR_MIX_ID = 'mix-random-year';
const FOR_YOU_MIX_ID = 'mix-for-you';

export class MixesSection extends Component<MixesSectionViewModel> {
	private cachedMixCards: Array<Card> = [];
	private cachedMixCardsLanguage: LanguageCode | null = null;
	private cachedMixCardsWithForYou = false;
	private shuffleLoadToken = 0;

	// the card titles are localized, so a language change has to rebuild them
	private getMixCards(): Array<Card> {
		const withForYou = Boolean(this.viewModel.audioMuse);
		if (
			this.viewModel.language !== this.cachedMixCardsLanguage ||
			withForYou !== this.cachedMixCardsWithForYou
		) {
			this.cachedMixCardsLanguage = this.viewModel.language;
			this.cachedMixCardsWithForYou = withForYou;
			this.cachedMixCards = withForYou
				? [
						...this.createMixCards(),
						this.createForYouMixCard(),
					]
				: this.createMixCards();
		}

		return this.cachedMixCards;
	}

	private createForYouMixCard(): Card {
		return {
			artworkKey: '',
			icon: res.foryoumix,
			id: FOR_YOU_MIX_ID,
			kind: 'playlist',
			primaryText: Strings.forYouMix(),
			secondaryText: '',
		};
	}

	private createMixCards(): Array<Card> {
		return [
			{
				artworkKey: '',
				icon: res.shufflelibrary,
				id: SHUFFLE_LIBRARY_MIX_ID,
				kind: 'playlist',
				primaryText: Strings.shuffleLibrary(),
				secondaryText: '',
			},
			{
				artworkKey: '',
				icon: res.randomalbum,
				id: RANDOM_ALBUM_MIX_ID,
				kind: 'playlist',
				primaryText: Strings.randomAlbum(),
				secondaryText: '',
			},
			{
				artworkKey: '',
				icon: res.randomyear,
				id: RANDOM_YEAR_MIX_ID,
				kind: 'playlist',
				primaryText: Strings.randomYear(),
				secondaryText: '',
			},
		];
	}

	private handleMixCardTap = (card: { id: string }): void => {
		hapticFeedback();

		if (card.id === SHUFFLE_LIBRARY_MIX_ID) {
			void this.startShuffleLibraryMix();
		} else if (card.id === RANDOM_ALBUM_MIX_ID) {
			void this.startRandomAlbumMix();
		} else if (card.id === RANDOM_YEAR_MIX_ID) {
			void this.startRandomYearMix();
		} else if (card.id === FOR_YOU_MIX_ID) {
			void this.startForYouMix();
		}
	};

	private async startForYouMix(): Promise<void> {
		if (!this.viewModel.audioMuse) {
			return;
		}
		const token = ++this.shuffleLoadToken;

		let mix: Array<Track>;
		try {
			const ids = await this.viewModel.audioMuse.forYouMix(INSTANT_MIX_LIMIT);
			mix = ids.length === 0 ? [] : await findTracksInOrder(this.viewModel.transport, ids);
		} catch {
			mix = [];
		}

		if (this.isDestroyed() || token !== this.shuffleLoadToken) {
			return;
		}
		if (mix.length === 0) {
			this.viewModel.toastService.show({
				message: Strings.mixFailedToast(),
				variant: ToastTypes.error,
			});

			return;
		}

		this.viewModel.playbackStore.playTracks(mix, 0);
	}

	private async startShuffleLibraryMix(): Promise<void> {
		this.viewModel.playbackStore.setQueueFiller(null);
		const token = ++this.shuffleLoadToken;

		const { connectionMode, playbackStore, transport } = this.viewModel;

		if (connectionMode === ConnectionModes.online) {
			const fetchPage = (page: number, pageSize: number) =>
				Promise.resolve(transport.getShuffledLibraryTracks(page, pageSize));
			await this.startPaginatedMix(fetchPage, token);
			return;
		}

		const queue = await Promise.resolve(transport.getShuffledLibraryTracks(1, 500))
			.then(({ items }) => items)
			.catch(() => []);

		if (this.isDestroyed() || token !== this.shuffleLoadToken) {
			return;
		}
		if (queue.length === 0) {
			return;
		}

		playbackStore.playTracks(queue, 0);
	}

	private async startRandomYearMix(): Promise<void> {
		this.viewModel.playbackStore.setQueueFiller(null);
		const token = ++this.shuffleLoadToken;

		this.viewModel.toastService.show({
			message: Strings.mixSelectingYear(),
			variant: ToastTypes.progress,
		});
		// a randomly picked year can be empty on a mixed-media server, so fetch a few candidates
		// in one request and fall through to the next if one has no tracks
		let years: Array<number>;
		try {
			years = await this.viewModel.transport.getRandomMusicYears(3);
		} catch {
			return;
		}

		if (this.isDestroyed() || token !== this.shuffleLoadToken) {
			return;
		}

		for (const year of years) {
			const fetchPage = (page: number, pageSize: number) =>
				Promise.resolve(this.viewModel.transport.getTracksByYear(year, page, pageSize));

			const outcome = await this.startPaginatedMix(fetchPage, token);
			if (outcome !== 'empty') {
				return;
			}
		}
	}

	private async startPaginatedMix(
		fetchPage: (
			page: number,
			pageSize: number,
		) => Promise<{
			hasMore: boolean;
			items: Array<Track>;
		}>,
		token: number,
	): Promise<'played' | 'empty' | 'aborted'> {
		let result: {
			hasMore: boolean;
			items: Array<Track>;
		};
		try {
			result = await fetchPage(1, SHUFFLE_PAGE_SIZE);
		} catch {
			return 'aborted';
		}

		if (this.isDestroyed() || token !== this.shuffleLoadToken) {
			return 'aborted';
		}
		if (result.items.length === 0) {
			return 'empty';
		}

		const { playbackStore } = this.viewModel;
		playbackStore.playTracks(result.items, 0);

		if (result.hasMore) {
			const loader = new ShuffleQueueLoader(playbackStore, fetchPage, SHUFFLE_PAGE_SIZE);
			loader.start(2, true);
			playbackStore.setQueueFiller(loader);
		}

		return 'played';
	}

	private async startRandomAlbumMix(): Promise<void> {
		const { playbackStore, transport } = this.viewModel;

		let tracks: Array<Track>;
		try {
			const album = await Promise.resolve(transport.getRandomAlbum()).catch(() => null);
			tracks = album ? await transport.getTracksByAlbum(album.id) : [];
		} catch {
			return;
		}

		if (this.isDestroyed()) {
			return;
		}
		if (tracks.length === 0) {
			return;
		}

		playbackStore.playTracks(tracks, 0);
	}

	onRender(): void {
		<layout style={styles.section}>
			<HomeSectionHeader accessibilityId='home-section-mixes' title={Strings.homeSectionMixes()} />
			<CardGrid
				accessibilityId='home-mixes-grid'
				cards={this.getMixCards()}
				columnCount={this.viewModel.gridColumns}
				onCardTap={this.handleMixCardTap}
			/>
		</layout>;
	}
}

const styles = {
	section: new Style<Layout>({
		marginBottom: theme.scale(24),
		width: '100%',
	}),
};
