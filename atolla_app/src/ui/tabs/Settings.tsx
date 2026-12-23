import { Component } from 'valdi_core/src/Component';
import { SettingsView, type SettingsViewModel } from '../views/SettingsView';

export interface SettingsTabViewModel extends SettingsViewModel {}

export class SettingsTab extends Component<SettingsTabViewModel> {
	onRender(): void {
		<SettingsView
			atollaStats={this.viewModel.atollaStats}
			audioMuse={this.viewModel.audioMuse}
			clock={this.viewModel.clock}
			connectionMode={this.viewModel.connectionMode}
			devTools={this.viewModel.devTools}
			downloadService={this.viewModel.downloadService}
			lidarr={this.viewModel.lidarr}
			logoColorCheckService={this.viewModel.logoColorCheckService}
			lyricsService={this.viewModel.lyricsService}
			modalSlot={this.viewModel.modalSlot}
			paletteService={this.viewModel.paletteService}
			playbackOrchestrator={this.viewModel.playbackOrchestrator}
			playbackReporting={this.viewModel.playbackReporting}
			preferences={this.viewModel.preferences}
			sessionController={this.viewModel.sessionController}
			toastService={this.viewModel.toastService}
			visible={this.viewModel.visible}
		/>;
	}
}
