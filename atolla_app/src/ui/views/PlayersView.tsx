import Strings from 'atolla_app/src/Strings';
import type { LanguageCode } from 'atolla_core/src/Language';
import { buildImageSource } from 'atolla_core/src/services/ImageSource';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { Driver } from 'atolla_sync/src/api/generated';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { Label, Layout, ScrollView, View } from 'valdi_tsx/src/NativeTemplateElements';
import { type Player, PlayerStates, type ProbedPlayer } from '../../models/Player';
import type { ArtworkPaletteService } from '../../services/ArtworkPaletteService';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import type { PlayersStore } from '../../stores/Players';
import type { Preferences } from '../../stores/Preferences';
import { theme } from '../../theme';
import { Button } from '../components/Button';
import { HomeSectionHeader } from '../components/HomeSectionHeader';
import { type NowPlaying, PlayerGroupCard } from '../components/PlayerGroupCard';
import { PlayerRow } from '../components/PlayerRow';
import { closeSlot, openSlot } from '../flows/ModalSlotFlow';
import { AddPlayerModal } from '../modals/AddPlayerModal';
import { Modal } from '../modals/Modal';
import { SelectSourceModal } from '../modals/SelectSourceModal';

export interface PlayersViewModel {
	active: boolean;
	language: LanguageCode;
	modalSlot: DetachedSlot;
	paletteService: ArtworkPaletteService;
	playbackStore: PlaybackStore;
	playersStore: PlayersStore;
	preferences: Preferences;
	toastService: ToastService;
}

interface PlayerGroup {
	followers: Array<Player>;
	source: Player;
}

interface PlayersViewState {
	revision: number;
	switchingOn: string | null;
}

export class PlayersView extends StatefulComponent<PlayersViewModel, PlayersViewState> {
	state: PlayersViewState = {
		revision: 0,
		switchingOn: null,
	};
	private destroyed = false;
	private forgetTarget: Player | null = null;
	private playbackSignature = '';
	private stopWatchingStatus: (() => void) | null = null;

	onCreate(): void {
		this.playbackSignature = playbackSignatureOf(this.viewModel.playbackStore);
		this.registerDisposable(this.viewModel.playersStore.subscribe(this.bump));
		this.registerDisposable(this.viewModel.playbackStore.subscribe(this.handlePlaybackChange));
		this.registerDisposable(this.viewModel.paletteService.subscribe(this.handlePaletteChange));
		if (this.viewModel.active) {
			void this.provisionEnabled();
			this.stopWatchingStatus = this.viewModel.playersStore.watchStatus();
		}
	}

	onDestroy(): void {
		this.destroyed = true;
		this.stopWatchingStatus?.();
	}

	onViewModelUpdate(prevViewModel?: PlayersViewModel): void {
		if (prevViewModel === undefined || this.viewModel.active === prevViewModel.active) {
			return;
		}

		if (this.viewModel.active) {
			void this.provisionEnabled();
			this.stopWatchingStatus = this.viewModel.playersStore.watchStatus();
		} else {
			this.stopWatchingStatus?.();
			this.stopWatchingStatus = null;
		}
	}

	onRender(): void {
		const players = this.viewModel.playersStore.sections().flatMap((section) => section.players);
		const thisDevice = players.find((player) => player.isThisDevice);
		const off = players.filter((player) => !player.isThisDevice && !player.enabled);
		const group = groupOf(players);
		const nowPlaying = nowPlayingOf(this.viewModel.playbackStore, this.viewModel.paletteService);

		<layout style={styles.root}>
			<scroll style={styles.scroll}>
				<view
					accessibilityId='players-view'
					accessibilityLabel='players-view'
					style={styles.content}
				>
					{thisDevice?.enabled && (
						<PlayerGroupCard
							accessibilityId='players-this-device'
							followers={[]}
							nowPlaying={nowPlaying}
							onPairAgain={this.handlePairAgainTap}
							onToggle={this.handleToggle}
							source={{
								...thisDevice,
								state: phoneStateOf(this.viewModel.playbackStore),
							}}
						/>
					)}
					{thisDevice && !thisDevice.enabled && (
						<PlayerRow
							onToggle={createReusableCallback((enabled: boolean) => {
								this.handleToggle(thisDevice, enabled);
							})}
							player={thisDevice}
							switching={false}
						/>
					)}
					{group && (
						<layout style={styles.group}>
							<PlayerGroupCard
								accessibilityId='players-group'
								followers={group.followers}
								nowPlaying={nowPlaying}
								onForget={this.handleForget}
								onLongPress={group.followers.length > 0 ? this.handleSelectSource : undefined}
								onPairAgain={this.handlePairAgainTap}
								onToggle={this.handleToggle}
								source={group.source}
							/>
						</layout>
					)}
					<view
						accessibilityId='players-other'
						accessibilityLabel='players-other'
						style={styles.other}
					>
						<HomeSectionHeader
							accessibilityId='players-other-heading'
							title={Strings.playersOtherPlayers()}
						/>
						{off.length === 0 && (
							<label style={styles.empty} value={Strings.playersNoOtherPlayers()} />
						)}
						{off.map((player, index) => (
							<layout key={player.id} style={styles.otherRow}>
								{index > 0 && <view style={styles.divider} />}
								<PlayerRow
									onForget={createReusableCallback(() => {
										this.handleForget(player);
									})}
									onPairAgain={createReusableCallback(() => {
										this.handlePairAgainTap(player);
									})}
									onToggle={createReusableCallback((enabled: boolean) => {
										this.handleToggle(player, enabled);
									})}
									player={player}
									switching={this.state.switchingOn === player.id}
								/>
							</layout>
						))}
					</view>
					<Button
						accessibilityId='players-add'
						animationsEnabled={this.viewModel.preferences.animationsEnabled}
						label={Strings.playersAddButton()}
						onTap={this.handleAddTap}
					/>
				</view>
			</scroll>
		</layout>;
	}

	private announce = (failure: string | null): void => {
		if (failure === null || this.destroyed) {
			return;
		}

		this.viewModel.toastService.show({
			message: failure,
			variant: ToastTypes.error,
		});
	};

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private confirmTakeOver(player: Player, driver: Driver): Promise<boolean> {
		return new Promise((resolve) => {
			const answer = (confirmed: boolean) => (): void => {
				closeSlot(this.viewModel.modalSlot);
				resolve(confirmed);
			};
			const cancel = answer(false);
			const confirm = answer(true);

			openSlot(this.viewModel.modalSlot, () => {
				<Modal
					animationsEnabled={this.viewModel.preferences.animationsEnabled}
					body={Strings.playersTakeOverBody(driver.controllerName, player.name)}
					cancelAccessibilityId='players-take-over-cancel'
					confirmAccessibilityId='players-take-over-confirm'
					modalAccessibilityId='players-take-over-modal'
					onClose={cancel}
					onConfirm={confirm}
					title={Strings.playersTakeOverTitle()}
				/>;
			});
		});
	}

	private handleAddCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleForget = (player: Player): void => {
		this.forgetTarget = player;
		openSlot(this.viewModel.modalSlot, () => {
			<Modal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				body={Strings.playersForgetBody(player.name)}
				cancelAccessibilityId='players-forget-cancel'
				confirmAccessibilityId='players-forget-confirm'
				modalAccessibilityId='players-forget-modal'
				onClose={this.handleForgetCancel}
				onConfirm={this.handleForgetConfirm}
				title={Strings.playersForgetTitle()}
			/>;
		});
	};

	private handleForgetCancel = (): void => {
		this.forgetTarget = null;
		closeSlot(this.viewModel.modalSlot);
	};

	private handleForgetConfirm = (): void => {
		const target = this.forgetTarget;
		this.forgetTarget = null;
		closeSlot(this.viewModel.modalSlot);
		if (target) {
			this.viewModel.playersStore.forget(target.id);
		}
	};

	private handlePair = (player: ProbedPlayer, code: string): Promise<Player> =>
		this.viewModel.playersStore.pair(player, code).then((paired) => {
			if (paired.enabled) {
				void this.provision(paired).then(this.announce);
			}

			return paired;
		});

	private handlePairAgainTap = (player: Player): void => {
		if (player.baseUrl === null) {
			return;
		}

		this.openAddModal({
			baseUrl: player.baseUrl,
			id: player.id,
			name: player.name,
		});
	};

	private handlePaletteChange = (imageUrl?: string): void => {
		if (imageUrl !== undefined && imageUrl !== artworkUrlOf(this.viewModel.playbackStore)) {
			return;
		}

		this.bump();
	};

	private handlePlaybackChange = (): void => {
		const signature = playbackSignatureOf(this.viewModel.playbackStore);
		if (signature === this.playbackSignature) {
			return;
		}

		this.playbackSignature = signature;
		this.bump();
	};

	private handleProbe = (address: string): Promise<ProbedPlayer> =>
		this.viewModel.playersStore.probe(address);

	private handleSelectSource = (): void => {
		const group = groupOf(
			this.viewModel.playersStore.sections().flatMap((section) => section.players),
		);
		if (group === null) {
			return;
		}

		openSlot(this.viewModel.modalSlot, () => {
			<SelectSourceModal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				onCancel={this.handleSelectSourceCancel}
				onPick={this.handleSelectSourcePick}
				players={[
					group.source,
					...group.followers,
				]}
				sourceId={group.source.id}
			/>;
		});
	};

	private handleSelectSourceCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleSelectSourcePick = (player: Player): void => {
		closeSlot(this.viewModel.modalSlot);
		this.viewModel.playersStore.makeSource(player.id);
	};

	private handleToggle = (player: Player, enabled: boolean): void => {
		if (enabled && !player.isThisDevice) {
			void this.switchOn(player);
			return;
		}

		this.viewModel.playersStore.setEnabled(player.id, enabled);
	};

	private async provision(player: Player): Promise<string | null> {
		try {
			await this.viewModel.playersStore.provision(player.id);

			return null;
		} catch (error) {
			return provisionMessage(error, player.name);
		}
	}

	private async provisionEnabled(): Promise<void> {
		await this.viewModel.playersStore.ensureLoaded();

		let failure: string | null = null;
		for (const player of this.viewModel.playersStore.enabledSpeakers()) {
			if (this.destroyed) {
				return;
			}

			const message = await this.provision(player);
			failure ??= message;
		}

		this.announce(failure);
	}

	private async switchOn(player: Player): Promise<void> {
		if (this.state.switchingOn !== null) {
			return;
		}

		this.setState({
			switchingOn: player.id,
		});
		try {
			const driver = await this.viewModel.playersStore.inUseBy(player.id);
			if (driver !== null && !(await this.confirmTakeOver(player, driver))) {
				return;
			}

			await this.viewModel.playersStore.takeOver(player.id);
			this.viewModel.playersStore.setEnabled(player.id, true);
			void this.provision(player).then(this.announce);
		} catch (error) {
			this.announce(switchOnMessage(error, player.name));
		} finally {
			this.setState({
				switchingOn: null,
			});
		}
	}

	private handleAddTap = (): void => {
		this.openAddModal();
	};

	private openAddModal(player?: ProbedPlayer): void {
		openSlot(this.viewModel.modalSlot, () => {
			<AddPlayerModal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				onCancel={this.handleAddCancel}
				onPair={this.handlePair}
				onProbe={this.handleProbe}
				player={player}
			/>;
		});
	}
}

function artworkUrlOf(playbackStore: PlaybackStore): string | null {
	return playbackStore.track?.albumImageUrl ?? playbackStore.album?.imageUrl ?? null;
}

// speaker output plays from the first paired player that's on, so the card leads with
// that one too
function groupOf(players: Array<Player>): PlayerGroup | null {
	const on = players.filter((player) => !player.isThisDevice && player.enabled);
	const source = on.find((player) => player.paired) ?? on[0];
	if (source === undefined) {
		return null;
	}

	return {
		followers: on.filter((player) => player !== source),
		source,
	};
}

function nowPlayingOf(
	playbackStore: PlaybackStore,
	paletteService: ArtworkPaletteService,
): NowPlaying | null {
	const track = playbackStore.track;
	if (track === null) {
		return null;
	}

	const url = artworkUrlOf(playbackStore);
	const id = track.albumId ?? playbackStore.album?.id ?? url;

	return {
		artistName: track.artistName ?? '',
		artworkSource:
			id === null
				? null
				: buildImageSource({
						category: 'album_art',
						id,
						url,
					}),
		blurredArtworkSource:
			id === null
				? null
				: buildImageSource({
						category: 'album_art_blurred',
						id,
						url,
					}),
		palette: paletteService.getPalette(url),
		trackName: track.name,
	};
}

function phoneStateOf(playbackStore: PlaybackStore): Player['state'] {
	if (playbackStore.track === null) {
		return PlayerStates.idle;
	}

	return playbackStore.isPlaying ? PlayerStates.playing : PlayerStates.paused;
}

function playbackSignatureOf(playbackStore: PlaybackStore): string {
	return `${playbackStore.track?.id ?? ''}|${playbackStore.album?.id ?? ''}|${playbackStore.isPlaying}`;
}

function provisionMessage(error: unknown, name: string): string | null {
	if (!isErrorConst(error)) {
		return null;
	}

	switch (error.err) {
		case 'auth_quick_connect_not_available':
			return Strings.playersProvisionQuickConnectOff();
		case 'invalid_token':
			return Strings.playersProvisionNeedsPairing(name);
		case 'media_server_id_mismatch':
			return Strings.playersProvisionOtherServer(name);
		case 'media_server_user_mismatch':
			return Strings.playersProvisionRefused(name);
		case 'not_the_paired_player':
			return Strings.playersProvisionMoved(name);
		default:
			return null;
	}
}

function switchOnMessage(error: unknown, name: string): string {
	return isErrorConst(error) && error.err === 'invalid_token'
		? Strings.playersProvisionNeedsPairing(name)
		: Strings.playersDidNotRespond(name);
}

const styles = {
	content: new Style<View>({
		marginTop: theme.scale(12),
		paddingLeft: theme.scale(14),
		paddingRight: theme.scale(14),
		width: '100%',
	}),
	divider: new Style<View>({
		backgroundColor: theme.colors.separator,
		height: 1,
		width: '100%',
	}),
	empty: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(6),
	}),
	group: new Style<Layout>({
		marginTop: theme.scale(12),
		width: '100%',
	}),
	other: new Style<View>({
		marginBottom: theme.scale(12),
		marginTop: theme.scale(24),
		width: '100%',
	}),
	otherRow: new Style<Layout>({
		width: '100%',
	}),
	root: new Style<Layout>({
		flexGrow: 1,
		width: '100%',
	}),
	scroll: new Style<ScrollView>({
		backgroundColor: theme.colors.bg,
		flexGrow: 1,
		paddingBottom: theme.padding.scrollBottom,
		paddingTop: theme.padding.scrollHeader(null),
		width: '100%',
	}),
};
