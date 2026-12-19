import Strings from 'atolla_app/src/Strings';
import type { LanguageCode } from 'atolla_core/src/Language';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type { Label, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { AtollaStatsConnection } from '../../integrations/atolla-stats/Connection';
import type { AudioMuseConnection } from '../../integrations/audiomuse/Connection';
import { IntegrationErrors } from '../../integrations/IntegrationErrors';
import type { LidarrConnection } from '../../integrations/lidarr/Connection';
import type { PlaybackReportingConnection } from '../../integrations/playback-reporting/Connection';
import { type ConnectionMode, ConnectionModes } from '../../models/App';
import { theme } from '../../theme';
import { closeSlot, openSlot } from '../flows/ModalSlotFlow';
import { IntegrationConnectModal } from '../modals/IntegrationConnectModal';
import { IntegrationEnableModal } from '../modals/IntegrationEnableModal';
import { Toggle } from './Toggle';

export interface IntegrationsSectionViewModel {
	animationsEnabled: boolean;
	atollaStats: AtollaStatsConnection;
	audioMuse: AudioMuseConnection;
	connectionMode: ConnectionMode;
	language: LanguageCode;
	lidarr: LidarrConnection;
	modalSlot: DetachedSlot;
	playbackReporting: PlaybackReportingConnection;
}

interface IntegrationsSectionState {
	revision: number;
}

export class IntegrationsSection extends StatefulComponent<
	IntegrationsSectionViewModel,
	IntegrationsSectionState
> {
	state: IntegrationsSectionState = {
		revision: 0,
	};

	onCreate(): void {
		this.registerDisposable(this.viewModel.atollaStats.subscribe(this.bump));
		this.registerDisposable(this.viewModel.audioMuse.subscribe(this.bump));
		this.registerDisposable(this.viewModel.lidarr.subscribe(this.bump));
		this.registerDisposable(this.viewModel.playbackReporting.subscribe(this.bump));
	}

	onRender(): void {
		<view>
			<label style={styles.sectionTitle} value={Strings.settingsSectionIntegrations()} />
			<view style={styles.section}>
				<view style={styles.settingRow}>
					<label style={styles.settingLabel} value={Strings.settingsAtollaStats()} />
					<Toggle
						accessibilityId='settings-atolla-stats-toggle'
						enabled={this.viewModel.atollaStats.connected() !== null}
						onToggle={this.handleAtollaStatsToggle}
					/>
				</view>
				<view style={styles.settingRow}>
					<label style={styles.settingLabel} value={Strings.settingsAudiomuse()} />
					<Toggle
						accessibilityId='settings-audiomuse-toggle'
						enabled={this.viewModel.audioMuse.connected() !== null}
						onToggle={this.handleAudioMuseToggle}
					/>
				</view>
				<view style={styles.settingRow}>
					<label style={styles.settingLabel} value={Strings.settingsLidarr()} />
					<Toggle
						accessibilityId='settings-lidarr-toggle'
						enabled={this.viewModel.lidarr.connected() !== null}
						onToggle={this.handleLidarrToggle}
					/>
				</view>
				<view style={styles.settingRow}>
					<label style={styles.settingLabel} value={Strings.settingsPlaybackReporting()} />
					<Toggle
						accessibilityId='settings-playback-reporting-toggle'
						enabled={this.viewModel.playbackReporting.connected()}
						onToggle={this.handlePlaybackReportingToggle}
					/>
				</view>
			</view>
		</view>;
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private handleAtollaStatsConnect = (url: string, token: string): Promise<void> => {
		if (this.viewModel.connectionMode === ConnectionModes.offline) {
			return Promise.reject(IntegrationErrors.OFFLINE);
		}
		return this.viewModel.atollaStats.connect(url, token);
	};

	private handleAtollaStatsToggle = (enabled: boolean): void => {
		const { animationsEnabled, atollaStats, modalSlot } = this.viewModel;
		if (!enabled) {
			void atollaStats.disconnect();
			return;
		}

		openSlot(modalSlot, () => {
			<IntegrationConnectModal
				animationsEnabled={animationsEnabled}
				name={Strings.settingsAtollaStats()}
				onCancel={this.handleClose}
				onConnect={this.handleAtollaStatsConnect}
				url={atollaStats.savedUrl()}
			/>;
		});
	};

	private handleAudioMuseConnect = (url: string, token: string): Promise<void> => {
		if (this.viewModel.connectionMode === ConnectionModes.offline) {
			return Promise.reject(IntegrationErrors.OFFLINE);
		}
		return this.viewModel.audioMuse.connect(url, token);
	};

	private handleAudioMuseToggle = (enabled: boolean): void => {
		const { animationsEnabled, audioMuse, modalSlot } = this.viewModel;
		if (!enabled) {
			void audioMuse.disconnect();
			return;
		}

		openSlot(modalSlot, () => {
			<IntegrationConnectModal
				animationsEnabled={animationsEnabled}
				name={Strings.settingsAudiomuse()}
				onCancel={this.handleClose}
				onConnect={this.handleAudioMuseConnect}
				url={audioMuse.savedUrl()}
			/>;
		});
	};

	private handleClose = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleLidarrConnect = (url: string, apiKey: string): Promise<void> => {
		if (this.viewModel.connectionMode === ConnectionModes.offline) {
			return Promise.reject(IntegrationErrors.OFFLINE);
		}
		return this.viewModel.lidarr.connect(url, apiKey);
	};

	private handleLidarrToggle = (enabled: boolean): void => {
		const { animationsEnabled, lidarr, modalSlot } = this.viewModel;
		if (!enabled) {
			void lidarr.disconnect();
			return;
		}

		openSlot(modalSlot, () => {
			<IntegrationConnectModal
				animationsEnabled={animationsEnabled}
				name={Strings.settingsLidarr()}
				onCancel={this.handleClose}
				onConnect={this.handleLidarrConnect}
				url={lidarr.savedUrl()}
			/>;
		});
	};

	private handlePlaybackReportingEnable = (): Promise<void> => {
		if (this.viewModel.connectionMode === ConnectionModes.offline) {
			return Promise.reject(IntegrationErrors.OFFLINE);
		}
		return this.viewModel.playbackReporting.connect();
	};

	private handlePlaybackReportingToggle = (enabled: boolean): void => {
		const { animationsEnabled, modalSlot, playbackReporting } = this.viewModel;
		if (!enabled) {
			void playbackReporting.disconnect();
			return;
		}

		openSlot(modalSlot, () => {
			<IntegrationEnableModal
				animationsEnabled={animationsEnabled}
				description={Strings.integrationPlaybackReportingDescription()}
				name={Strings.settingsPlaybackReporting()}
				onCancel={this.handleClose}
				onEnable={this.handlePlaybackReportingEnable}
			/>;
		});
	};
}

const styles = {
	section: new Style<View>({
		marginBottom: theme.scale(16),
		marginTop: theme.scale(8),
	}),
	sectionTitle: new Style<Label>({
		...theme.text.mutedHeader,
		letterSpacing: 1,
		marginBottom: theme.scale(4),
		marginLeft: theme.scale(4),
		marginRight: theme.scale(4),
		marginTop: theme.scale(4),
	}),
	settingLabel: new Style<Label>({
		...theme.text.sub,
		flexBasis: 0,
		flexGrow: 1,
		marginLeft: theme.scale(4),
	}),
	settingRow: new Style<View>({
		alignItems: 'center',
		flexDirection: 'row',
		marginBottom: theme.scale(8),
	}),
};
