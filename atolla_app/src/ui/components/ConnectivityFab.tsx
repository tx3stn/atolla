import res from 'atolla_app/res';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, View } from 'valdi_tsx/src/NativeTemplateElements';
import { type ConnectionMode, ConnectionModes } from '../../models/App';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { LogoWaveformReveal } from '../animations/LogoWaveformReveal';
import { LogoWifiOff } from '../animations/LogoWifiOff';
import { LogoWifiOn } from '../animations/LogoWifiOn';

const TRANSITION_DISPLAY_MS = 1800;
const logoSize = 34;

export interface ConnectivityFabViewModel {
	animationsEnabled: boolean;
	connectionMode: ConnectionMode;
	hidden?: boolean;
	onRequestModeChange: (mode: ConnectionMode) => Promise<boolean>;
}

interface ConnectivityFabState {
	displayMode: ConnectionMode;
	isTransitioning: boolean;
	transientMark: 'none' | 'waveform' | 'wifi' | 'wifiOff';
}

export class ConnectivityFab extends StatefulComponent<
	ConnectivityFabViewModel,
	ConnectivityFabState
> {
	private transitionTimerId?: ReturnType<typeof setTimeout>;
	private waveformRevealResolve?: () => void;

	state: ConnectivityFabState = {
		displayMode: ConnectionModes.online,
		isTransitioning: false,
		transientMark: 'none',
	};

	onCreate(): void {
		this.setState({
			displayMode: this.resolveMode(this.viewModel.connectionMode),
		});
	}

	onViewModelUpdate(prevViewModel: ConnectivityFabViewModel): void {
		if (!prevViewModel) {
			return;
		}

		if (this.state.isTransitioning) {
			return;
		}

		if (prevViewModel.connectionMode === this.viewModel.connectionMode) {
			return;
		}

		this.setState({
			displayMode: this.resolveMode(this.viewModel.connectionMode),
		});
	}

	onDestroy(): void {
		if (this.transitionTimerId) {
			clearTimeout(this.transitionTimerId);
		}
		this.waveformRevealResolve?.();
		this.waveformRevealResolve = undefined;
	}

	private resolveMode(mode: ConnectionMode): ConnectionMode {
		if (mode === ConnectionModes.offline) {
			return ConnectionModes.offline;
		}

		return ConnectionModes.online;
	}

	private wait(ms: number): Promise<void> {
		if (this.transitionTimerId) {
			clearTimeout(this.transitionTimerId);
		}

		return new Promise((resolve) => {
			this.transitionTimerId = setTimeout(resolve, ms);
		});
	}

	private waitForWaveformReveal(): Promise<void> {
		return new Promise((resolve) => {
			this.waveformRevealResolve = resolve;
		});
	}

	private handleWaveformRevealComplete = (): void => {
		this.waveformRevealResolve?.();
		this.waveformRevealResolve = undefined;
	};

	private async playTransition(targetMode: ConnectionMode): Promise<void> {
		const target = this.resolveMode(targetMode);

		if (this.isDestroyed()) return;
		this.setState({
			displayMode: target,
			transientMark: target === ConnectionModes.online ? 'wifi' : 'wifiOff',
		});
		await this.wait(TRANSITION_DISPLAY_MS);

		if (this.isDestroyed()) return;

		if (target === ConnectionModes.online && this.viewModel.animationsEnabled) {
			this.setState({
				transientMark: 'waveform',
			});
			await this.waitForWaveformReveal();
			if (this.isDestroyed()) return;
		}

		this.setState({
			transientMark: 'none',
		});
	}

	private handleTap = (): void => {
		hapticFeedback();

		if (this.viewModel.hidden || this.state.isTransitioning) {
			return;
		}

		const fromMode = this.resolveMode(this.viewModel.connectionMode);
		const targetMode =
			fromMode === ConnectionModes.offline ? ConnectionModes.online : ConnectionModes.offline;

		this.setState({
			isTransitioning: true,
		});

		const requestPromise = this.viewModel
			.onRequestModeChange(targetMode)
			.then((success) => success === true)
			.catch(() => false);

		void this.playTransition(targetMode)
			.then(() => requestPromise)
			.then((success) => {
				if (this.isDestroyed()) return;
				if (success) {
					this.setState({
						displayMode: this.resolveMode(targetMode),
						isTransitioning: false,
					});
					return;
				}

				void this.playTransition(fromMode).then(() => {
					if (this.isDestroyed()) return;
					this.setState({
						displayMode: this.resolveMode(fromMode),
						isTransitioning: false,
					});
				});
			});
	};

	onRender() {
		if (this.viewModel.hidden) {
			return;
		}

		const { transientMark, displayMode } = this.state;
		const isOffline = displayMode === ConnectionModes.offline;
		const isEnabled = !this.state.isTransitioning;

		const logoSrc =
			transientMark === 'wifi' ? res.logowifion : isOffline ? res.logowifioff : res.logo;
		const animation = this.viewModel.animationsEnabled ? transientMark : 'none';
		const showAnimation = animation !== 'none';

		<view style={styles.root}>
			<view
				accessibilityId='connectivity-fab'
				accessibilityLabel='connectivity-fab'
				onTap={isEnabled ? this.handleTap : undefined}
				style={styles.hitTarget}
			>
				<view style={styles.logoWrap}>
					<image src={logoSrc} style={showAnimation ? styles.logoHidden : styles.logo} />
					{showAnimation && (
						<view style={styles.logoAnimationOverlay}>
							{animation === 'wifi' && <LogoWifiOn size={logoSize} />}
							{animation === 'wifiOff' && <LogoWifiOff size={logoSize} />}
							{animation === 'waveform' && (
								<LogoWaveformReveal
									onComplete={this.handleWaveformRevealComplete}
									size={logoSize}
								/>
							)}
						</view>
					)}
				</view>
			</view>
		</view>;
	}
}

const styles = {
	hitTarget: new Style<View>({
		alignItems: 'center',
		height: theme.scaleNav(46),
		justifyContent: 'center',
		overflow: 'visible',
		position: 'relative',
		width: theme.scaleNav(46),
	}),
	logo: new Style<ImageView>({
		height: theme.scaleNav(logoSize),
		width: theme.scaleNav(logoSize),
	}),
	logoAnimationOverlay: new Style<View>({
		alignItems: 'center',
		bottom: 0,
		justifyContent: 'center',
		left: 0,
		position: 'absolute',
		right: 0,
		top: 0,
	}),
	logoHidden: new Style<ImageView>({
		height: theme.scaleNav(logoSize),
		opacity: 0,
		width: theme.scaleNav(logoSize),
	}),
	logoWrap: new Style<View>({
		position: 'relative',
	}),
	root: new Style<View>({
		position: 'relative',
	}),
};
