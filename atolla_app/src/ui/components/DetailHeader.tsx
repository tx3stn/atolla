import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import type { ImageCategory } from 'atolla_core/src/services/ImageCache';
import type { DownloadState } from 'atolla_player/src/services/DownloadService';
import { AnimationCurve } from 'valdi_core/src/AnimationOptions';
import { StatefulComponent } from 'valdi_core/src/Component';
import { ElementRef } from 'valdi_core/src/ElementRef';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type { DragEvent, TouchEvent } from 'valdi_tsx/src/GestureEvents';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { DownloadedTick } from '../animations/DownloadedTick';
import { animateRipple, createRippleStyle } from '../animations/Icons';
import { LoadingSpinner } from '../animations/LoadingSpinner';
import { Modal } from '../modals/Modal';
import { ArtistLogo } from './ArtistLogo';
import { CachedImage } from './CachedImage';
import { FormatBadge } from './FormatBadge';
import { TappableIcon } from './TappableIcon';
import { TouchEventState } from './TouchEventState';

export interface DetailHeaderViewModel {
	animationsEnabled: boolean;
	artistId?: string | null;
	artworkCategory: ImageCategory;
	artworkId?: string | null;
	artworkSource: string | null;
	downloadEnabled?: boolean;
	downloadState?: DownloadState;
	fallbackText?: string | null;
	logoSource?: string | null;
	logoTint?: string;
	modalSlot?: DetachedSlot;
	onAddToQueue?: () => Promise<void>;
	onArtistTap?: () => void;
	onArtworkLongPress?: () => void;
	onDownload?: () => void;
	onHideHeaderGesture?: () => void;
	onPlay?: () => void;
	onRemoveDownload?: () => void;
	onRevealHeaderGesture?: () => void;
	onShuffle?: () => void;
	subheaderLineOneLeft?: string | null;
	subheaderLineOneRight?: string | null;
	subheaderLineTwoBadge?: string | null;
	subheaderLineTwoLeft?: string | null;
	subheaderLineTwoRight?: string | null;
	toastService: ToastService;
}

interface DetailHeaderState {
	addToQueuePhase: 'idle' | 'confirming';
	checkmarkAnimated: boolean;
	removeDownloadPhase: 'idle' | 'confirming' | 'confirmed';
	tickPhase: 'idle' | 'drawing';
}

const ARTWORK_LONG_PRESS_DELAY_MS = 500;
const ARTWORK_LONG_PRESS_CANCEL_DISTANCE = 5;

export class DetailHeader extends StatefulComponent<DetailHeaderViewModel, DetailHeaderState> {
	private checkmarkRef = new ElementRef();
	private rippleRef = new ElementRef();
	private readonly emptySlot = (): void => {};
	private get removeDownloadBody(): string {
		return Strings.removeDownloadBody();
	}
	private confirmationTimer?: ReturnType<typeof setTimeout>;
	private checkmarkAnimTimer?: ReturnType<typeof setTimeout>;
	private removeDownloadTimer?: ReturnType<typeof setTimeout>;
	private artworkLongPressTimer: ReturnType<typeof setTimeout> | null = null;

	state: DetailHeaderState = {
		addToQueuePhase: 'idle',
		checkmarkAnimated: false,
		removeDownloadPhase: 'idle',
		tickPhase: 'idle',
	};

	onDestroy(): void {
		this.cancelArtworkLongPress();
		clearTimeout(this.confirmationTimer);
		clearTimeout(this.checkmarkAnimTimer);
		clearTimeout(this.removeDownloadTimer);
		this.viewModel.modalSlot?.slotted(this.emptySlot);
	}

	private cancelArtworkLongPress(): void {
		if (!this.artworkLongPressTimer) {
			return;
		}

		clearTimeout(this.artworkLongPressTimer);
		this.artworkLongPressTimer = null;
	}

	private handleRemoveDownloadTap = (): void => {
		this.setState({
			removeDownloadPhase: 'confirming',
		});

		this.viewModel.modalSlot?.slotted(() => {
			<Modal
				animationsEnabled={this.viewModel.animationsEnabled}
				body={this.removeDownloadBody}
				cancelAccessibilityId='detail-header-remove-download-no'
				confirmAccessibilityId='detail-header-remove-download-yes'
				modalAccessibilityId='detail-header-remove-download-modal'
				onClose={this.handleRemoveDownloadCancel}
				onConfirm={this.handleRemoveDownloadConfirm}
				title={Strings.removeDownloadTitle()}
			/>;
		});
	};

	private handleRemoveDownloadCancel = (): void => {
		this.viewModel.modalSlot?.slotted(this.emptySlot);
		this.setState({
			removeDownloadPhase: 'idle',
		});
	};

	private handleRemoveDownloadConfirm = (): void => {
		this.viewModel.modalSlot?.slotted(this.emptySlot);
		this.viewModel.onRemoveDownload?.();

		if (this.removeDownloadTimer) {
			clearTimeout(this.removeDownloadTimer);
		}

		this.setState({
			removeDownloadPhase: 'confirmed',
		});
		this.removeDownloadTimer = setTimeout(() => {
			this.setState({
				removeDownloadPhase: 'idle',
			});
		}, 2000);
	};

	// a partial download offers the same modal as a completed one, but with two actions:
	// retry the failed tracks (re-runs onDownload) or remove what did download
	private handlePartialDownloadTap = (): void => {
		this.viewModel.modalSlot?.slotted(() => {
			<Modal
				animationsEnabled={this.viewModel.animationsEnabled}
				body={Strings.partialDownloadBody()}
				confirmAccessibilityId='detail-header-partial-download-retry'
				confirmLabel={Strings.partialDownloadRetry()}
				modalAccessibilityId='detail-header-partial-download-modal'
				onClose={this.handlePartialDownloadDismiss}
				onConfirm={this.handlePartialDownloadRetry}
				onSecondary={this.handlePartialDownloadRemove}
				secondaryAccessibilityId='detail-header-partial-download-remove'
				secondaryLabel={Strings.partialDownloadRemove()}
				title={Strings.partialDownloadTitle()}
			/>;
		});
	};

	private handlePartialDownloadDismiss = (): void => {
		this.viewModel.modalSlot?.slotted(this.emptySlot);
	};

	private handlePartialDownloadRetry = (): void => {
		this.viewModel.modalSlot?.slotted(this.emptySlot);
		this.viewModel.onDownload?.();
	};

	private handlePartialDownloadRemove = (): void => {
		this.viewModel.modalSlot?.slotted(this.emptySlot);
		this.viewModel.onRemoveDownload?.();
	};

	onViewModelUpdate(prevViewModel?: DetailHeaderViewModel): void {
		if (!prevViewModel) return;

		if (
			prevViewModel.downloadState !== this.viewModel.downloadState &&
			this.viewModel.downloadState !== 'downloaded' &&
			this.state.removeDownloadPhase !== 'idle'
		) {
			this.viewModel.modalSlot?.slotted(this.emptySlot);
			this.setState({
				removeDownloadPhase: 'idle',
			});
		}

		if (
			this.viewModel.animationsEnabled &&
			prevViewModel.downloadState === 'downloading' &&
			this.viewModel.downloadState === 'downloaded'
		) {
			this.setState({
				tickPhase: 'drawing',
			});
		} else if (
			this.state.tickPhase === 'drawing' &&
			this.viewModel.downloadState !== 'downloaded'
		) {
			this.setState({
				tickPhase: 'idle',
			});
		}
	}

	private handleAddToQueueTap = async (): Promise<void> => {
		const { animationsEnabled, onAddToQueue } = this.viewModel;
		if (!onAddToQueue) return;

		hapticFeedback();

		if (animationsEnabled) {
			animateRipple(this, this.rippleRef, theme.scale(40), 1.55);
		}

		try {
			await onAddToQueue();
		} catch {
			this.viewModel.toastService.show({
				message: Strings.addToQueueFailedToast(),
				variant: ToastTypes.error,
			});
			return;
		}

		const animated = animationsEnabled;
		this.setState({
			addToQueuePhase: 'confirming',
			checkmarkAnimated: animated,
		});

		if (animated) {
			this.checkmarkAnimTimer = setTimeout(() => {
				if (this.state.addToQueuePhase !== 'confirming') return;
				this.animatePromise(
					{
						curve: AnimationCurve.EaseOut,
						duration: 0.2,
					},
					() => {
						if (this.state.addToQueuePhase === 'confirming') {
							this.checkmarkRef.setAttribute('opacity', 1);
						}
					},
				);
			}, 0);
		}

		this.confirmationTimer = setTimeout(() => {
			this.setState({
				addToQueuePhase: 'idle',
			});
		}, 2000);
	};

	private handleArtworkTouch = (event: TouchEvent): void => {
		if (event.state === TouchEventState.Started) {
			this.scheduleArtworkLongPress();
			return;
		}

		if (event.state === TouchEventState.Changed) {
			const drag = event as DragEvent;
			if (
				Math.abs(drag.deltaX) > ARTWORK_LONG_PRESS_CANCEL_DISTANCE ||
				Math.abs(drag.deltaY) > ARTWORK_LONG_PRESS_CANCEL_DISTANCE
			) {
				this.cancelArtworkLongPress();
			}
			return;
		}

		this.cancelArtworkLongPress();
	};

	private handleHeaderDrag = (event: DragEvent): void => {
		if (event.state !== TouchEventState.Changed && event.state !== TouchEventState.Ended) {
			return;
		}

		if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
			return;
		}

		if (event.deltaY >= 18) {
			this.viewModel.onRevealHeaderGesture?.();
			return;
		}

		if (event.deltaY <= -18) {
			this.viewModel.onHideHeaderGesture?.();
		}
	};

	private handleTickComplete = (): void => {
		this.setState({
			tickPhase: 'idle',
		});
	};

	private isVerticalDrag = (event: DragEvent): boolean => {
		return Math.abs(event.deltaY) > Math.abs(event.deltaX);
	};

	// the ancestor scroll's pan force-cancels descendant gesture recognisers on iOS, so the hold
	// is timed off the raw touch stream rather than a native long-press recogniser
	private scheduleArtworkLongPress(): void {
		if (!this.viewModel.onArtworkLongPress) {
			return;
		}

		this.cancelArtworkLongPress();
		this.artworkLongPressTimer = setTimeout(() => {
			this.artworkLongPressTimer = null;
			hapticFeedback();
			this.viewModel.onArtworkLongPress?.();
		}, ARTWORK_LONG_PRESS_DELAY_MS);
	}

	onRender() {
		const {
			artworkSource,
			downloadEnabled,
			downloadState,
			fallbackText,
			logoSource,
			logoTint,
			onArtistTap,
			onArtworkLongPress,
			onDownload,
			onPlay,
			onShuffle,
			subheaderLineOneLeft,
			subheaderLineOneRight,
			subheaderLineTwoBadge,
			subheaderLineTwoLeft,
			subheaderLineTwoRight,
		} = this.viewModel;

		const { addToQueuePhase, checkmarkAnimated, removeDownloadPhase, tickPhase } = this.state;
		const showRemoveModal = removeDownloadPhase === 'confirming';
		const showRemoveConfirmation = removeDownloadPhase === 'confirmed';
		const showTick = tickPhase === 'drawing' && !showRemoveModal && !showRemoveConfirmation;
		const downloadIcon = showRemoveConfirmation
			? res.trash
			: downloadState === 'downloaded'
				? res.downloaded
				: downloadState === 'partial'
					? res.downloadpartial
					: res.download;
		const onDownloadTap =
			showRemoveModal || showRemoveConfirmation
				? undefined
				: downloadState === 'downloaded'
					? this.handleRemoveDownloadTap
					: downloadState === 'partial'
						? this.handlePartialDownloadTap
						: onDownload;
		const isFreshDownload =
			!showRemoveModal &&
			!showRemoveConfirmation &&
			downloadState !== 'downloaded' &&
			downloadState !== 'partial';
		const downloadTapEnabled = !isFreshDownload || downloadEnabled !== false;
		<view onDrag={this.handleHeaderDrag} onDragPredicate={this.isVerticalDrag} style={styles.root}>
			<layout style={styles.headerRow}>
				<view
					accessibilityId='detail-header-artwork'
					accessibilityLabel='detail-header-artwork'
					onTouch={onArtworkLongPress ? this.handleArtworkTouch : undefined}
					style={styles.artworkTile}
				>
					{artworkSource && (
						<CachedImage
							category={this.viewModel.artworkCategory}
							id={this.viewModel.artworkId}
							objectFit='cover'
							style={styles.artworkImage}
							url={artworkSource}
						/>
					)}
				</view>
				<layout style={styles.rightColumn}>
					<layout style={styles.logoArea}>
						<ArtistLogo
							accessibilityId='detail-header-artist-logo'
							artistId={this.viewModel.artistId}
							containerStyle={styles.artistLogoContainer}
							fallbackText={fallbackText}
							fallbackTextContainerStyle={styles.artistFallbackContainer}
							logoSource={logoSource}
							logoStyle={styles.artistLogoImage}
							logoTint={logoTint}
							onTap={onArtistTap}
						/>
					</layout>
					<layout style={styles.buttonsRow}>
						<layout style={styles.buttonCell}>
							{downloadState === 'downloading' ? (
								<LoadingSpinner accessibilityId='detail-header-downloading-spinner' size={24} />
							) : (
								<view style={styles.downloadIconStack}>
									<view
										accessibilityId='detail-header-download-icon'
										accessibilityLabel='detail-header-download-icon'
										style={showTick ? styles.downloadIconHidden : styles.downloadIconVisible}
										touchEnabled={!showTick}
									>
										<TappableIcon
											accessibilityId='detail-header-download-button'
											animationsEnabled={this.viewModel.animationsEnabled}
											enabled={downloadTapEnabled}
											icon={downloadIcon}
											onTap={onDownloadTap}
										/>
									</view>
									{showTick && (
										<view style={styles.downloadTickOverlay} touchEnabled={false}>
											<DownloadedTick
												accessibilityId='detail-header-downloaded-tick'
												onComplete={this.handleTickComplete}
												size={24}
											/>
										</view>
									)}
								</view>
							)}
						</layout>
						<layout style={styles.buttonCell}>
							<TappableIcon
								accessibilityId='detail-header-shuffle-button'
								animationsEnabled={this.viewModel.animationsEnabled}
								icon={res.shuffle}
								onTap={onShuffle}
							/>
						</layout>
						<layout style={styles.buttonCell}>
							<view
								accessibilityId='detail-header-add-to-queue-button'
								accessibilityLabel='detail-header-add-to-queue-button'
								onTap={addToQueuePhase === 'idle' ? this.handleAddToQueueTap : undefined}
								style={styles.addToQueueButton}
							>
								<view
									ref={this.rippleRef}
									style={createRippleStyle(theme.colors.white, theme.scale(40))}
								/>
								{addToQueuePhase === 'idle' ? (
									<image src={res.addtoqueue} style={styles.buttonIcon} tint={theme.colors.white} />
								) : (
									<image
										ref={this.checkmarkRef}
										src={res.checkmark}
										style={checkmarkAnimated ? styles.buttonIconHidden : styles.buttonIcon}
										tint={theme.colors.white}
									/>
								)}
							</view>
						</layout>
						<layout style={styles.buttonCell}>
							<TappableIcon
								accessibilityId='detail-header-play-button'
								animationsEnabled={this.viewModel.animationsEnabled}
								icon={res.play}
								onTap={onPlay}
							/>
						</layout>
					</layout>
				</layout>
			</layout>
			{(subheaderLineOneLeft ||
				subheaderLineOneRight ||
				subheaderLineTwoBadge ||
				subheaderLineTwoLeft ||
				subheaderLineTwoRight) && (
				<layout style={styles.subheaderLines}>
					{(subheaderLineOneLeft || subheaderLineOneRight) && (
						<layout style={styles.subheaderLineRow}>
							<label
								numberOfLines={0}
								style={styles.subheaderLineOneLeftText}
								value={subheaderLineOneLeft ?? ''}
							/>
							{subheaderLineOneRight && (
								<label style={styles.subheaderLineOneRightText} value={subheaderLineOneRight} />
							)}
						</layout>
					)}
					{(subheaderLineTwoLeft || subheaderLineTwoRight || subheaderLineTwoBadge) && (
						<layout style={styles.subheaderLineRowTwo}>
							<layout style={styles.subheaderLineTwoLeftGroup}>
								<label style={styles.subheaderLineTwoLeftText} value={subheaderLineTwoLeft ?? ''} />
								{subheaderLineTwoBadge && (
									<FormatBadge
										backgroundColor={theme.colors.bgRaised}
										value={subheaderLineTwoBadge}
									/>
								)}
							</layout>
							{subheaderLineTwoRight && (
								<label style={styles.subheaderLineTwoRightText} value={subheaderLineTwoRight} />
							)}
						</layout>
					)}
				</layout>
			)}
			{showRemoveModal && !this.viewModel.modalSlot && (
				<Modal
					animationsEnabled={this.viewModel.animationsEnabled}
					body={this.removeDownloadBody}
					cancelAccessibilityId='detail-header-remove-download-no'
					confirmAccessibilityId='detail-header-remove-download-yes'
					modalAccessibilityId='detail-header-remove-download-modal'
					onClose={this.handleRemoveDownloadCancel}
					onConfirm={this.handleRemoveDownloadConfirm}
					title={Strings.removeDownloadTitle()}
				/>
			)}
		</view>;
	}
}

const styles = {
	addToQueueButton: new Style<View>({
		alignItems: 'center',
		height: theme.scale(40),
		justifyContent: 'center',
		overflow: 'visible',
		position: 'relative',
		width: theme.scale(40),
	}),
	artistFallbackContainer: new Style<Layout>({
		padding: 0,
		width: '100%',
	}),
	artistLogoContainer: new Style<View>({
		alignItems: 'flex-start',
		justifyContent: 'flex-start',
		paddingLeft: theme.scale(10),
		paddingRight: theme.scale(10),
		width: '100%',
	}),
	artistLogoImage: new Style<ImageView>({
		height: theme.scaleHero(64),
		objectFit: 'contain',
		width: '100%',
	}),
	artworkImage: new Style<ImageView>({
		borderRadius: theme.radius.default,
		height: '100%',
		width: '100%',
	}),
	artworkTile: new Style<View>({
		aspectRatio: 1,
		backgroundColor: theme.colors.bgAccent,
		borderRadius: theme.radius.default,
		maxWidth: theme.scale(220),
		slowClipping: true,
		width: '50%',
	}),
	buttonCell: new Style<Layout>({
		alignItems: 'center',
		height: '100%',
		justifyContent: 'center',
		width: '25%',
	}),
	buttonIcon: new Style<ImageView>({
		height: theme.scale(24),
		width: theme.scale(24),
	}),
	buttonIconHidden: new Style<ImageView>({
		height: theme.scale(24),
		opacity: 0,
		width: theme.scale(24),
	}),
	buttonsRow: new Style<Layout>({
		alignItems: 'center',
		bottom: 0,
		flexDirection: 'row',
		height: '25%',
		paddingBottom: theme.scale(6),
		paddingLeft: theme.scale(2),
		paddingRight: theme.scale(6),
		paddingTop: theme.scale(6),
		position: 'absolute',
		right: 0,
		width: '100%',
	}),
	downloadIconHidden: new Style<View>({
		alignItems: 'center',
		height: theme.scale(40),
		justifyContent: 'center',
		opacity: 0,
		overflow: 'visible',
		width: theme.scale(40),
	}),
	downloadIconStack: new Style<View>({
		alignItems: 'center',
		height: theme.scale(40),
		justifyContent: 'center',
		overflow: 'visible',
		position: 'relative',
		width: theme.scale(40),
	}),
	downloadIconVisible: new Style<View>({
		alignItems: 'center',
		height: theme.scale(40),
		justifyContent: 'center',
		opacity: 1,
		overflow: 'visible',
		width: theme.scale(40),
	}),
	downloadTickOverlay: new Style<View>({
		alignItems: 'center',
		bottom: 0,
		justifyContent: 'center',
		left: 0,
		position: 'absolute',
		right: 0,
		top: 0,
	}),
	headerRow: new Style<Layout>({
		alignItems: 'stretch',
		flexDirection: 'row',
		width: '100%',
	}),
	logoArea: new Style<Layout>({
		alignItems: 'center',
		height: '75%',
		justifyContent: 'flex-start',
		left: 0,
		position: 'absolute',
		top: 0,
		width: '100%',
	}),
	rightColumn: new Style<Layout>({
		alignSelf: 'stretch',
		flexDirection: 'column',
		flexGrow: 1,
		flexShrink: 1,
		height: '100%',
		marginLeft: theme.scale(8),
		position: 'relative',
	}),
	root: new Style<View>({
		marginBottom: theme.scale(12),
		padding: theme.scale(4),
		position: 'relative',
		width: '100%',
	}),
	subheaderLineOneLeftText: new Style<Label>({
		...theme.text.display,
		marginLeft: theme.scale(12),
		marginRight: theme.scale(4),
		marginTop: theme.scale(10),
	}),
	subheaderLineOneRightText: new Style<Label>({
		...theme.text.sub,
		marginRight: theme.scale(12),
		marginTop: theme.scale(10),
	}),
	subheaderLineRow: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		justifyContent: 'space-between',
		width: '100%',
	}),
	subheaderLineRowTwo: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		justifyContent: 'space-between',
		marginTop: theme.scale(3),
		width: '100%',
	}),
	subheaderLines: new Style<Layout>({
		flexDirection: 'column',
		marginTop: theme.scale(8),
		width: '100%',
	}),
	subheaderLineTwoLeftGroup: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		flexShrink: 1,
		marginLeft: theme.scale(12),
		marginTop: theme.scale(2),
	}),
	subheaderLineTwoLeftText: new Style<Label>({
		...theme.text.sub,
		marginRight: theme.scale(10),
	}),
	subheaderLineTwoRightText: new Style<Label>({
		...theme.text.sub,
		marginRight: theme.scale(12),
		marginTop: theme.scale(2),
	}),
};
