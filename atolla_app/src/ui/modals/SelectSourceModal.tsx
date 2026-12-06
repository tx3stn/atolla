import Strings from 'atolla_app/src/Strings';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { Player } from '../../models/Player';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { Button, ButtonType } from '../components/Button';
import { iconFor } from '../components/PlayerRow';
import { PlayerStatus } from '../components/PlayerStatus';
import { ModalBase, modalStyles } from './ModalBase';

export interface SelectSourceModalViewModel {
	animationsEnabled?: boolean;
	onCancel: () => void;
	onPick: (player: Player) => void;
	players: Array<Player>;
	sourceId: string;
}

const TILE_SIZE = 42;
const ICON_SIZE = 21;

export class SelectSourceModal extends Component<SelectSourceModalViewModel> {
	private readonly pickHandlers = new Map<string, () => void>();

	onRender(): void {
		const { animationsEnabled, onCancel, players, sourceId } = this.viewModel;

		<ModalBase accessibilityId='select-source-modal' onDismiss={onCancel}>
			<label style={modalStyles.title} value={Strings.playersSelectSourceTitle()} />
			<view style={modalStyles.divider} />
			<label numberOfLines={0} style={styles.body} value={Strings.playersSelectSourceBody()} />
			{players.map((player) => {
				const selected = player.id === sourceId;

				return (
					<view
						accessibilityId={`select-source-${player.id}`}
						accessibilityLabel={`select-source-${player.id}`}
						key={player.id}
						onTap={canLead(player) ? this.pickHandlerFor(player) : undefined}
						style={selected ? styles.optionSelected : styles.option}
					>
						<view style={selected ? styles.tileSelected : styles.tile}>
							<image src={iconFor(player)} style={styles.icon} tint={theme.colors.active} />
						</view>
						<layout style={styles.details}>
							<label
								numberOfLines={1}
								style={canLead(player) ? styles.name : styles.nameUnavailable}
								value={player.name}
							/>
							<PlayerStatus player={player} />
						</layout>
					</view>
				);
			})}
			<layout style={styles.actions}>
				<Button
					accessibilityId='select-source-cancel'
					animationsEnabled={animationsEnabled}
					label={Strings.cancel()}
					onTap={onCancel}
					style={ButtonType.Secondary}
				/>
			</layout>
		</ModalBase>;
	}

	private pickHandlerFor(player: Player): () => void {
		const existing = this.pickHandlers.get(player.id);
		if (existing) {
			return existing;
		}

		const handler = (): void => {
			const current = this.viewModel.players.find((candidate) => candidate.id === player.id);
			if (current === undefined) {
				return;
			}

			hapticFeedback();
			this.viewModel.onPick(current);
		};
		this.pickHandlers.set(player.id, handler);
		return handler;
	}
}

function canLead(player: Player): boolean {
	return player.paired && player.reachable;
}

const option = {
	alignItems: 'center',
	borderRadius: theme.radius.default,
	flexDirection: 'row',
	marginBottom: theme.scale(4),
	padding: theme.scale(10),
} as const;

const tile = {
	alignItems: 'center',
	borderRadius: theme.radius.default,
	flexShrink: 0,
	height: theme.scale(TILE_SIZE),
	justifyContent: 'center',
	width: theme.scale(TILE_SIZE),
} as const;

const styles = {
	actions: new Style<Layout>({
		marginTop: theme.scale(16),
		width: '100%',
	}),
	body: new Style<Label>({
		...theme.text.main,
		color: theme.colors.grey,
		marginBottom: theme.scale(14),
	}),
	details: new Style<Layout>({
		flexGrow: 1,
		flexShrink: 1,
		marginLeft: theme.scale(12),
	}),
	icon: new Style<ImageView>({
		height: theme.scale(ICON_SIZE),
		width: theme.scale(ICON_SIZE),
	}),
	name: new Style<Label>({
		...theme.text.mainBold,
	}),
	nameUnavailable: new Style<Label>({
		...theme.text.mainBold,
		color: theme.colors.disabled,
	}),
	option: new Style<View>({
		...option,
	}),
	optionSelected: new Style<View>({
		...option,
		backgroundColor: theme.colors.bgAccent,
	}),
	tile: new Style<View>({
		...tile,
		backgroundColor: theme.colors.bgAccent,
	}),
	tileSelected: new Style<View>({
		...tile,
		backgroundColor: theme.colors.bg,
	}),
};
