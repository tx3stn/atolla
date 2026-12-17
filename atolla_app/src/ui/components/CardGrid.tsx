import Strings from 'atolla_app/src/Strings';
import type { ImageCategory } from 'atolla_core/src/services/ImageCache';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { Asset } from 'valdi_tsx/src/Asset';
import type { DragEvent, TouchEvent } from 'valdi_tsx/src/GestureEvents';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { CachedImage } from './CachedImage';
import { TouchEventState } from './TouchEventState';

export interface Card {
	artworkKey: string;
	icon?: string | Asset;
	id: string;
	kind: 'album' | 'artist' | 'genre' | 'playlist';
	primaryText: string;
	secondaryText: string;
}

export interface CardGridViewModel {
	accessibilityId: string;
	cacheVersion?: number;
	cards: Array<Card>;
	columnCount?: number;
	infiniteScrollTriggerRatio?: number;
	isLoadingMore?: boolean;
	onCardLongPress?: (card: { id: string; kind: 'album' | 'artist' | 'genre' | 'playlist' }) => void;
	onCardTap: (card: { id: string; kind: 'album' | 'artist' | 'genre' | 'playlist' }) => void;
	onLoadMore?: () => void;
	onRetryLoadMore?: () => void;
	resolveArtworkSource?: (artworkKey: string) => string | null;
}

const CARD_LONG_PRESS_DELAY_MS = 500;

export class CardGrid extends Component<CardGridViewModel> {
	private longPressTimeout: ReturnType<typeof setTimeout> | null = null;
	private triggeredAutoLoadForCards: Array<Card> | null = null;
	private suppressNextTap = false;

	onDestroy(): void {
		this.cancelCardLongPress();
	}

	onRender() {
		const {
			accessibilityId,
			cacheVersion,
			cards,
			columnCount: rawColumnCount,
			infiniteScrollTriggerRatio,
			isLoadingMore,
			onCardLongPress,
			onCardTap,
			onLoadMore,
			onRetryLoadMore,
			resolveArtworkSource,
		} = this.viewModel;
		const columnCount = rawColumnCount ?? 2;

		const rows: Array<Array<Card>> = [];
		for (let i = 0; i < cards.length; i += columnCount) {
			rows.push(cards.slice(i, i + columnCount));
		}

		const triggerRowIndex =
			onLoadMore && rows.length > 0
				? Math.min(
						rows.length - 1,
						Math.max(0, Math.floor((rows.length - 1) * (infiniteScrollTriggerRatio ?? 0.7))),
					)
				: -1;

		<layout accessibilityLabel={accessibilityId} style={styles.grid}>
			<view
				accessibilityId={accessibilityId}
				accessibilityLabel={accessibilityId}
				style={styles.gridMarker}
			/>
			{rows.map((row, rowIndex) => (
				<layout
					key={`row-${rowIndex}`}
					style={row.length === columnCount ? styles.cardGridRowFull : styles.cardGridRowPartial}
				>
					{row.map((entry) => {
						const artworkKey = resolveArtworkSource
							? resolveArtworkSource(entry.artworkKey)
							: entry.artworkKey;
						const category = cardKindToCategory(entry.kind);
						return (
							<layout key={entry.id} style={createBrowseCardStyle(columnCount)}>
								<view
									accessibilityId={`card-${entry.id}`}
									accessibilityLabel={`card-${entry.id}`}
									onTap={createReusableCallback(() => {
										if (this.suppressNextTap) {
											this.suppressNextTap = false;
											return;
										}
										onCardTap({
											id: entry.id,
											kind: entry.kind,
										});
									})}
									onTouch={
										onCardLongPress
											? createReusableCallback((event) => {
													this.handleCardTouch(event, entry.id, entry.kind);
												})
											: undefined
									}
									style={entry.icon ? styles.artworkTileIcon : styles.artworkTile}
								>
									{entry.icon ? (
										<image src={entry.icon} style={styles.artworkIcon} tint={theme.colors.active} />
									) : artworkKey ? (
										<CachedImage
											cacheVersion={cacheVersion}
											category={category}
											id={entry.id}
											objectFit='cover'
											style={styles.artworkImage}
											url={artworkKey}
										/>
									) : (
										<label style={styles.artworkFallbackLabel} value={entry.kind.toUpperCase()} />
									)}
								</view>
								<label
									accessibilityId={`grid-card-title-${entry.id}`}
									accessibilityLabel={`grid-card-title-${entry.id}`}
									numberOfLines={entry.icon ? 2 : 1}
									style={entry.icon ? styles.cardTitleIcon : styles.cardTitle}
									value={entry.primaryText}
								/>
								{entry.secondaryText !== '' && (
									<label style={styles.cardSubtitle} value={entry.secondaryText} />
								)}
							</layout>
						);
					})}
					{rowIndex === triggerRowIndex && (
						<view
							accessibilityId='grid-prefetch-trigger'
							accessibilityLabel='grid-prefetch-trigger'
							onVisibilityChanged={createReusableCallback((isVisible: boolean) => {
								this.handleAutoLoadTriggerVisibility(isVisible);
							})}
							style={styles.prefetchTrigger}
						/>
					)}
				</layout>
			))}
			{onLoadMore && rows.length > 0 && (
				<view
					accessibilityId='grid-prefetch-trigger-bottom'
					accessibilityLabel='grid-prefetch-trigger-bottom'
					onVisibilityChanged={createReusableCallback((isVisible: boolean) => {
						this.handleAutoLoadTriggerVisibility(isVisible);
					})}
					style={styles.prefetchTrigger}
				/>
			)}
			{isLoadingMore ? (
				<label style={styles.loadMoreLabel} value={Strings.loading()} />
			) : onRetryLoadMore ? (
				<view
					accessibilityId='grid-load-more-retry'
					accessibilityLabel='grid-load-more-retry'
					onTap={createReusableCallback(() => {
						onRetryLoadMore();
					})}
					style={styles.loadMoreRetryContainer}
				>
					<label
						numberOfLines={0}
						style={styles.loadMoreRetryLabel}
						value={Strings.failedToLoadMore()}
					/>
				</view>
			) : null}
		</layout>;
	}

	// paging hangs off visibility, not layout: a layout edge only arrives when the trigger's frame
	// changes, which made paging depend on the grid re-rendering for unrelated reasons
	private handleAutoLoadTriggerVisibility(isVisible: boolean): void {
		if (!isVisible) {
			return;
		}

		const { cards, onLoadMore } = this.viewModel;
		if (!onLoadMore) {
			return;
		}

		if (this.triggeredAutoLoadForCards === cards) {
			return;
		}

		this.triggeredAutoLoadForCards = cards;
		onLoadMore();
	}

	private handleCardTouch(event: TouchEvent, cardId: string, kind: Card['kind']): void {
		if (event.state === TouchEventState.Started) {
			this.scheduleCardLongPress(cardId, kind);
			return;
		}

		if (event.state === TouchEventState.Changed) {
			const drag = event as DragEvent;
			if (Math.abs(drag.deltaX) > 5 || Math.abs(drag.deltaY) > 5) {
				this.cancelCardLongPress();
			}
			return;
		}

		this.cancelCardLongPress();
	}

	private scheduleCardLongPress(cardId: string, kind: Card['kind']): void {
		if (!this.viewModel.onCardLongPress) {
			return;
		}

		this.cancelCardLongPress();
		this.longPressTimeout = setTimeout(() => {
			this.longPressTimeout = null;
			this.suppressNextTap = true;
			this.performSelectionHaptic();
			this.viewModel.onCardLongPress?.({
				id: cardId,
				kind,
			});
		}, CARD_LONG_PRESS_DELAY_MS);
	}

	private performSelectionHaptic(): void {
		hapticFeedback();
	}

	private cancelCardLongPress(): void {
		if (!this.longPressTimeout) {
			return;
		}

		clearTimeout(this.longPressTimeout);
		this.longPressTimeout = null;
	}
}

function cardKindToCategory(kind: Card['kind']): ImageCategory {
	if (kind === 'artist') return 'artist_image_thumb';
	if (kind === 'playlist') return 'playlist_image_thumb';
	if (kind === 'genre') return 'genre_art';
	return 'album_art_thumb';
}

const styles = {
	artworkFallbackLabel: new Style<Label>({
		...theme.text.main,
		textAlign: 'center',
	}),
	artworkIcon: new Style<ImageView>({
		height: '30%',
		width: '65%',
	}),
	artworkImage: new Style<ImageView>({
		borderRadius: theme.radius.default,
		height: '100%',
		width: '100%',
	}),
	artworkTile: new Style<View>({
		alignItems: 'center' as const,
		aspectRatio: 1,
		backgroundColor: theme.colors.bgAccent,
		borderRadius: theme.radius.default,
		justifyContent: 'center' as const,
		slowClipping: true,
		width: '100%',
	}),
	artworkTileIcon: new Style<View>({
		alignItems: 'center' as const,
		aspectRatio: 1,
		backgroundColor: theme.colors.bgRaised,
		borderRadius: theme.radius.default,
		justifyContent: 'center' as const,
		slowClipping: true,
		width: '100%',
	}),
	browseCardBase: {
		padding: 2,
		paddingTop: 12,
	},
	cardGridRowFull: new Style<Layout>({
		flexDirection: 'row',
		flexShrink: 0,
		justifyContent: 'space-between',
		marginBottom: theme.scale(4),
		width: '100%',
	}),
	cardGridRowPartial: new Style<Layout>({
		flexDirection: 'row' as const,
		flexShrink: 0,
		justifyContent: 'flex-start' as const,
		marginBottom: theme.scale(4),
		width: '100%',
	}),
	cardSubtitle: new Style<Label>({
		...theme.text.sub,
		marginLeft: theme.scale(6),
		marginTop: theme.scale(1),
	}),
	cardTitle: new Style<Label>({
		...theme.text.main,
		marginLeft: theme.scale(6),
		marginTop: theme.scale(7),
	}),
	cardTitleIcon: new Style<Label>({
		...theme.text.main,
		marginLeft: theme.scale(6),
		marginRight: theme.scale(6),
		marginTop: theme.scale(7),
	}),
	grid: new Style<Layout>({
		width: '100%',
	}),
	gridMarker: new Style<View>({
		height: 1,
		position: 'absolute',
		width: 1,
	}),
	loadMoreLabel: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(12),
		textAlign: 'center',
	}),
	loadMoreRetryContainer: new Style<Layout>({
		alignItems: 'center',
		marginTop: theme.scale(12),
		paddingBottom: theme.scale(8),
		paddingTop: theme.scale(8),
	}),
	loadMoreRetryLabel: new Style<Label>({
		...theme.text.main,
		textAlign: 'center',
	}),
	prefetchTrigger: new Style<View>({
		height: 8,
		width: '100%',
	}),
};

const browseCardStyleByColumnCount: Record<number, Style<Layout>> = {};

function createBrowseCardStyle(columnCount: number): Style<Layout> {
	if (browseCardStyleByColumnCount[columnCount]) {
		return browseCardStyleByColumnCount[columnCount];
	}

	const width = columnCount === 4 ? '24.5%' : columnCount === 3 ? '33%' : `${99 / columnCount}%`;
	const style = new Style<Layout>({
		...styles.browseCardBase,
		width,
	});
	browseCardStyleByColumnCount[columnCount] = style;
	return style;
}
