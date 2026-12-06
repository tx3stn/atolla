import Strings from 'atolla_app/src/Strings';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { type Player, PlayerStates } from '../../models/Player';
import { theme } from '../../theme';

export interface PlayerStatusViewModel {
	color?: string;
	player: Player;
}

const DOT_SIZE = 8;
const LINE_HEIGHT = 20;

export class PlayerStatus extends Component<PlayerStatusViewModel> {
	onRender(): void {
		const { color, player } = this.viewModel;
		const unhealthy = isUnhealthy(player);

		<layout style={styles.row}>
			<view
				accessibilityId={`player-${player.id}-status-dot`}
				accessibilityLabel={`player-${player.id}-status-dot`}
				style={unhealthy ? styles.dotBad : styles.dotOn}
			/>
			<label
				color={unhealthy ? undefined : color}
				numberOfLines={1}
				style={unhealthy ? styles.labelBad : styles.label}
				value={statusText(player)}
			/>
		</layout>;
	}
}

function dotStyle(backgroundColor: string): Style<View> {
	return new Style<View>({
		backgroundColor,
		borderRadius: theme.radius.pill,
		flexShrink: 0,
		height: theme.scale(DOT_SIZE),
		marginRight: theme.scale(6),
		width: theme.scale(DOT_SIZE),
	});
}

function isUnhealthy(player: Player): boolean {
	return !player.paired || !player.reachable;
}

function labelStyle(color: string): Style<Label> {
	return new Style<Label>({
		...theme.text.sub,
		color,
		flexShrink: 1,
	});
}

function statusText(player: Player): string {
	if (!player.paired) {
		return Strings.playersStatusNotPaired();
	}
	if (!player.reachable) {
		return Strings.playersStatusUnreachable();
	}
	if (player.source !== null) {
		return player.source.receiving
			? Strings.playersStatusPlaying()
			: Strings.playersStatusConnected();
	}
	if (player.state === PlayerStates.playing) {
		return Strings.playersStatusPlaying();
	}
	if (player.state === PlayerStates.paused) {
		return Strings.playersStatusPaused();
	}
	return Strings.playersStatusConnected();
}

const styles = {
	dotBad: dotStyle(theme.colors.destructive),
	dotOn: dotStyle(theme.colors.success),
	label: labelStyle(theme.colors.muted),
	labelBad: labelStyle(theme.colors.destructive),
	row: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		minHeight: theme.scale(LINE_HEIGHT),
		width: '100%',
	}),
};
