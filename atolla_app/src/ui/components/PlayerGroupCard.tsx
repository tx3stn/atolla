import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { Player } from '../../models/Player';
import { paletteDefaults, theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { iconFor, PlayerRow } from './PlayerRow';
import { PlayerStatus } from './PlayerStatus';
import { Toggle } from './Toggle';

export interface PlayerGroupCardViewModel {
	followers: Array<Player>;
	onLongPress: (player: Player) => void;
	onPairAgain: (player: Player) => void;
	onToggle: (player: Player, enabled: boolean) => void;
	source: Player;
}

const LEAD_TILE_SIZE = 92;
const LEAD_ICON_SIZE = 46;

export class PlayerGroupCard extends Component<PlayerGroupCardViewModel> {
	onRender(): void {
		const { followers, onLongPress, onPairAgain, onToggle, source } = this.viewModel;

		<view accessibilityId='players-group' accessibilityLabel='players-group' style={styles.card}>
			<view
				accessibilityId={`player-${source.id}`}
				accessibilityLabel={`player-${source.id}`}
				onLongPress={this.handleLeadLongPress}
				onTap={source.paired ? undefined : this.handleLeadTap}
				style={styles.lead}
			>
				<view style={styles.leadTile}>
					<image src={iconFor(source)} style={styles.leadIcon} />
				</view>
				<layout style={styles.leadDetails}>
					<label numberOfLines={1} style={styles.name} value={source.name} />
					<PlayerStatus player={source} />
				</layout>
				<layout style={styles.leadToggle}>
					<Toggle
						accessibilityId={`player-${source.id}-toggle`}
						enabled={source.enabled}
						onToggle={this.handleLeadToggle}
					/>
				</layout>
			</view>
			{followers.map((follower) => (
				<layout key={follower.id} style={styles.follower}>
					<view style={styles.divider} />
					<PlayerRow
						onLongPress={createReusableCallback(() => {
							onLongPress(follower);
						})}
						onPairAgain={createReusableCallback(() => {
							onPairAgain(follower);
						})}
						onToggle={createReusableCallback((enabled: boolean) => {
							onToggle(follower, enabled);
						})}
						player={follower}
						tileColor={theme.colors.bgRaised}
					/>
				</layout>
			))}
		</view>;
	}

	private handleLeadLongPress = (): void => {
		hapticFeedback();
		this.viewModel.onLongPress(this.viewModel.source);
	};

	private handleLeadTap = (): void => {
		this.viewModel.onPairAgain(this.viewModel.source);
	};

	private handleLeadToggle = (enabled: boolean): void => {
		this.viewModel.onToggle(this.viewModel.source, enabled);
	};
}

const styles = {
	card: new Style<View>({
		backgroundColor: paletteDefaults.surface,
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
	leadDetails: new Style<Layout>({
		flexGrow: 1,
		flexShrink: 1,
		justifyContent: 'center',
		marginLeft: theme.scale(14),
		marginRight: theme.scale(10),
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
	leadToggle: new Style<Layout>({
		alignSelf: 'flex-start',
		flexShrink: 0,
	}),
	name: new Style<Label>({
		...theme.text.title,
		marginBottom: theme.scale(4),
	}),
};
