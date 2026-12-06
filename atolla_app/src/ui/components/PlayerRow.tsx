import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { Palette } from '../../models/Color';
import type { Player } from '../../models/Player';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { PlayerStatus } from './PlayerStatus';
import { Toggle } from './Toggle';

export interface PlayerRowViewModel {
	onLongPress?: () => void;
	onPairAgain?: () => void;
	onToggle: (enabled: boolean) => void;
	palette?: Palette;
	player: Player;
	tileColor?: string;
}

const TILE_SIZE = 42;
const ICON_SIZE = 21;

const PLAYER_ICONS: Record<string, typeof res.players> = {
	speaker: res.players,
};

export class PlayerRow extends Component<PlayerRowViewModel> {
	onRender(): void {
		const { onToggle, palette, player, tileColor } = this.viewModel;

		<view
			accessibilityId={`player-${player.id}`}
			accessibilityLabel={`player-${player.id}`}
			onLongPress={this.viewModel.onLongPress ? this.handleLongPress : undefined}
			onTap={player.paired ? undefined : this.viewModel.onPairAgain}
			style={styles.row}
		>
			<view backgroundColor={tileColor ?? theme.colors.bgAccent} style={styles.tile}>
				<image src={iconFor(player)} style={styles.icon} tint={palette?.accent.hex} />
			</view>
			<layout style={styles.details}>
				<label
					color={palette?.on_surface.hex}
					numberOfLines={1}
					style={styles.name}
					value={player.name}
				/>
				{showsStatus(player) ? (
					<PlayerStatus color={palette?.muted_on_surface.hex} player={player} />
				) : (
					<label
						color={palette?.muted_on_surface.hex}
						numberOfLines={1}
						style={styles.meta}
						value={metaText(player)}
					/>
				)}
			</layout>
			<Toggle
				accessibilityId={`player-${player.id}-toggle`}
				enabled={player.enabled}
				onToggle={onToggle}
			/>
		</view>;
	}

	private handleLongPress = (): void => {
		hapticFeedback();
		this.viewModel.onLongPress?.();
	};
}

export function iconFor(player: Player): typeof res.players {
	if (player.isThisDevice) {
		return res.phone;
	}

	return (player.icon != null ? PLAYER_ICONS[player.icon] : undefined) ?? res.players;
}

function metaText(player: Player): string {
	if (player.isThisDevice) {
		return Strings.playersThisDevice();
	}

	return player.baseUrl?.replace(/^https?:\/\//, '') ?? '';
}

function showsStatus(player: Player): boolean {
	return player.enabled || !player.paired;
}

const styles = {
	details: new Style<Layout>({
		flexGrow: 1,
		flexShrink: 1,
		justifyContent: 'center',
		marginLeft: theme.scale(12),
		marginRight: theme.scale(10),
	}),
	icon: new Style<ImageView>({
		height: theme.scale(ICON_SIZE),
		width: theme.scale(ICON_SIZE),
	}),
	meta: new Style<Label>({
		...theme.text.sub,
	}),
	name: new Style<Label>({
		...theme.text.mainBold,
	}),
	row: new Style<View>({
		alignItems: 'center',
		flexDirection: 'row',
		minHeight: theme.scale(64),
		paddingBottom: theme.scale(10),
		paddingTop: theme.scale(10),
		width: '100%',
	}),
	tile: new Style<View>({
		alignItems: 'center',
		borderRadius: theme.radius.default,
		flexShrink: 0,
		height: theme.scale(TILE_SIZE),
		justifyContent: 'center',
		width: theme.scale(TILE_SIZE),
	}),
};
