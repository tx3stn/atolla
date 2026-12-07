import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { Palette } from '../../models/Color';
import type { Player } from '../../models/Player';
import { paletteDefaults, theme, withAlpha } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { iconFor, PlayerRow } from './PlayerRow';
import { PlayerStatus } from './PlayerStatus';
import { SwipeToRemove } from './SwipeToRemove';
import { Toggle } from './Toggle';

export interface NowPlaying {
	artistName: string;
	artworkSource: string | null;
	blurredArtworkSource: string | null;
	palette: Palette | undefined;
	trackName: string;
}

export interface PlayerGroupCardViewModel {
	accessibilityId: string;
	followers: Array<Player>;
	nowPlaying: NowPlaying | null;
	onForget?: (player: Player) => void;
	onLongPress?: () => void;
	onPairAgain: (player: Player) => void;
	onToggle: (player: Player, enabled: boolean) => void;
	source: Player;
}

const LEAD_ARTWORK_SIZE = 136;
const LEAD_TILE_SIZE = 92;
const LEAD_ICON_SIZE = 46;

export class PlayerGroupCard extends Component<PlayerGroupCardViewModel> {
	onRender(): void {
		const { accessibilityId, followers, nowPlaying, onForget, onPairAgain, onToggle, source } =
			this.viewModel;
		const palette = nowPlaying?.palette;
		const surface = palette?.surface.hex ?? paletteDefaults.surface;
		const artwork = nowPlaying?.artworkSource ?? null;
		const blurredArtwork = nowPlaying?.blurredArtworkSource ?? null;

		<view
			accessibilityId={accessibilityId}
			accessibilityLabel={accessibilityId}
			backgroundColor={surface}
			onLongPress={this.viewModel.onLongPress ? this.handleLongPress : undefined}
			style={styles.card}
		>
			{artwork && <image objectFit='cover' src={artwork} style={styles.backdrop} />}
			{blurredArtwork && <image objectFit='cover' src={blurredArtwork} style={styles.backdrop} />}
			{nowPlaying && (
				<view
					backgroundColor={withAlpha(surface, theme.opacity.artworkTint)}
					style={styles.backdrop}
				/>
			)}
			<SwipeToRemove
				accessibilityId={`player-${source.id}-swipe`}
				onRemove={onForget ? this.handleLeadForget : undefined}
			>
				<view
					accessibilityId={`player-${source.id}`}
					accessibilityLabel={`player-${source.id}`}
					onTap={source.paired ? undefined : this.handleLeadTap}
					style={artwork ? styles.leadFlush : styles.lead}
				>
					{artwork ? (
						<image objectFit='cover' src={artwork} style={styles.leadArtwork} />
					) : (
						<view style={styles.leadTile}>
							<image src={iconFor(source)} style={styles.leadIcon} tint={theme.colors.active} />
						</view>
					)}
					<layout style={artwork ? styles.leadDetailsFlush : styles.leadDetails}>
						<layout style={styles.nameRow}>
							<label
								color={palette?.on_surface.hex}
								numberOfLines={1}
								style={styles.name}
								value={source.name}
							/>
							<Toggle
								accessibilityId={`player-${source.id}-toggle`}
								enabled={source.enabled}
								onToggle={this.handleLeadToggle}
							/>
						</layout>
						{nowPlaying && (
							<label
								color={palette?.on_surface.hex}
								numberOfLines={2}
								style={styles.track}
								value={nowPlaying.trackName}
							/>
						)}
						{nowPlaying && (
							<label
								color={palette?.muted_on_surface.hex}
								numberOfLines={1}
								style={styles.artist}
								value={nowPlaying.artistName}
							/>
						)}
						<PlayerStatus color={palette?.muted_on_surface.hex} player={source} />
					</layout>
				</view>
			</SwipeToRemove>
			{followers.map((follower) => (
				<layout key={follower.id} style={styles.follower}>
					<view style={styles.divider} />
					<PlayerRow
						onForget={
							onForget
								? createReusableCallback(() => {
										onForget(follower);
									})
								: undefined
						}
						onPairAgain={createReusableCallback(() => {
							onPairAgain(follower);
						})}
						onToggle={createReusableCallback((enabled: boolean) => {
							onToggle(follower, enabled);
						})}
						palette={palette}
						player={follower}
						switching={false}
						tileColor={theme.colors.bgRaised}
					/>
				</layout>
			))}
		</view>;
	}

	private handleLeadForget = (): void => {
		this.viewModel.onForget?.(this.viewModel.source);
	};

	private handleLeadTap = (): void => {
		this.viewModel.onPairAgain(this.viewModel.source);
	};

	private handleLeadToggle = (enabled: boolean): void => {
		this.viewModel.onToggle(this.viewModel.source, enabled);
	};

	private handleLongPress = (): void => {
		hapticFeedback();
		this.viewModel.onLongPress?.();
	};
}

const leadDetails = {
	flexGrow: 1,
	flexShrink: 1,
	justifyContent: 'center',
} as const;

const styles = {
	artist: new Style<Label>({
		...theme.text.sub,
		marginBottom: theme.scale(2),
	}),
	backdrop: new Style<View>({
		bottom: 0,
		left: 0,
		position: 'absolute',
		right: 0,
		top: 0,
	}),
	card: new Style<View>({
		borderRadius: theme.radius.default,
		slowClipping: true,
		width: '100%',
	}),
	divider: new Style<View>({
		backgroundColor: theme.colors.separator,
		height: 1,
		width: '100%',
	}),
	follower: new Style<Layout>({
		paddingLeft: theme.scale(14),
		paddingRight: theme.scale(14),
		width: '100%',
	}),
	lead: new Style<View>({
		alignItems: 'center',
		flexDirection: 'row',
		padding: theme.scale(14),
		width: '100%',
	}),
	leadArtwork: new Style<ImageView>({
		borderRadius: theme.radius.default,
		flexShrink: 0,
		height: theme.scale(LEAD_ARTWORK_SIZE),
		width: theme.scale(LEAD_ARTWORK_SIZE),
	}),
	leadDetails: new Style<Layout>({
		...leadDetails,
		marginLeft: theme.scale(14),
	}),
	leadDetailsFlush: new Style<Layout>({
		...leadDetails,
		marginLeft: theme.scale(16),
		paddingBottom: theme.scale(14),
		paddingRight: theme.scale(14),
		paddingTop: theme.scale(14),
	}),
	leadFlush: new Style<View>({
		alignItems: 'stretch',
		flexDirection: 'row',
		width: '100%',
	}),
	leadIcon: new Style<ImageView>({
		height: theme.scale(LEAD_ICON_SIZE),
		width: theme.scale(LEAD_ICON_SIZE),
	}),
	leadTile: new Style<View>({
		alignItems: 'center',
		backgroundColor: theme.colors.bgRaised,
		borderRadius: theme.radius.default,
		flexShrink: 0,
		height: theme.scale(LEAD_TILE_SIZE),
		justifyContent: 'center',
		width: theme.scale(LEAD_TILE_SIZE),
	}),
	name: new Style<Label>({
		...theme.text.title,
		flexGrow: 1,
		flexShrink: 1,
		marginRight: theme.scale(10),
	}),
	nameRow: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		marginBottom: theme.scale(2),
		width: '100%',
	}),
	track: new Style<Label>({
		...theme.text.main,
	}),
};
