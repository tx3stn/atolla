import Strings from 'atolla_app/src/Strings';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { Label, TextField, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { Button, ButtonType } from '../components/Button';
import { Checkbox } from '../components/Checkbox';
import { ModalBase, modalStyles } from './ModalBase';
import { extractErrorMessage, normalizeInputValue } from './modalInput';

export interface QueueTrackSelectionOptions {
	includePlayed: boolean;
	includeUpNext: boolean;
}

export interface CreatePlaylistFromQueueModalViewModel {
	animationsEnabled?: boolean;
	onCancel: () => void;
	onCreate: (name: string, options: QueueTrackSelectionOptions) => Promise<void>;
}

interface CreatePlaylistFromQueueModalState {
	errorMessage: string | null;
	includePlayed: boolean;
	includeUpNext: boolean;
	isCreating: boolean;
	playlistName: string;
}

export class CreatePlaylistFromQueueModal extends StatefulComponent<
	CreatePlaylistFromQueueModalViewModel,
	CreatePlaylistFromQueueModalState
> {
	state: CreatePlaylistFromQueueModalState = {
		errorMessage: null,
		includePlayed: true,
		includeUpNext: true,
		isCreating: false,
		playlistName: '',
	};

	private toggleIncludePlayed = (): void => {
		this.setState({
			includePlayed: !this.state.includePlayed,
		});
	};

	private toggleIncludeUpNext = (): void => {
		this.setState({
			includeUpNext: !this.state.includeUpNext,
		});
	};

	handleCreate = (): void => {
		const { onCancel, onCreate } = this.viewModel;
		const name = this.state.playlistName.trim();
		if (!name || this.state.isCreating) return;
		this.setState({
			errorMessage: null,
			isCreating: true,
		});
		onCreate(name, {
			includePlayed: this.state.includePlayed,
			includeUpNext: this.state.includeUpNext,
		})
			.then(() => {
				onCancel();
			})
			.catch((e: unknown) => {
				this.setState({
					errorMessage: extractErrorMessage(e),
					isCreating: false,
				});
			});
	};

	handleNameChange = (value: unknown): void => {
		this.setState({
			errorMessage: null,
			playlistName: normalizeInputValue(value),
		});
	};

	onRender(): void {
		const { onCancel } = this.viewModel;
		const { errorMessage, includePlayed, includeUpNext, isCreating, playlistName } = this.state;
		const canCreate = playlistName.trim().length > 0 && !isCreating;

		<ModalBase accessibilityId='create-playlist-from-queue-modal' onDismiss={onCancel}>
			<label
				numberOfLines={0}
				style={modalStyles.title}
				value={Strings.createPlaylistFromQueueModalTitle()}
			/>
			<view style={modalStyles.divider} />
			<view style={styles.inputContainer}>
				<textfield
					accessibilityId='create-playlist-from-queue-name-input'
					accessibilityLabel='create-playlist-from-queue-name-input'
					autocapitalization='sentences'
					font={theme.text.main.font}
					onChange={this.handleNameChange}
					placeholder={Strings.playlistNamePlaceholder()}
					style={styles.input}
					value={playlistName}
				/>
			</view>
			<view style={styles.checkboxes}>
				<Checkbox
					accessibilityId='create-playlist-from-queue-include-played'
					checked={includePlayed}
					label={Strings.createPlaylistIncludePlayed()}
					onToggle={this.toggleIncludePlayed}
				/>
				<Checkbox
					accessibilityId='create-playlist-from-queue-include-up-next'
					checked={includeUpNext}
					label={Strings.createPlaylistIncludeUpNext()}
					onToggle={this.toggleIncludeUpNext}
				/>
			</view>
			{errorMessage && <label style={styles.errorLabel} value={errorMessage} />}
			<layout style={modalStyles.actions}>
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='create-playlist-from-queue-cancel'
						animationsEnabled={this.viewModel.animationsEnabled}
						label={Strings.cancel()}
						onTap={onCancel}
						style={ButtonType.Secondary}
					/>
				</layout>
				<layout style={modalStyles.actionSeparator} />
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='create-playlist-from-queue-create'
						animationsEnabled={this.viewModel.animationsEnabled}
						enabled={canCreate}
						label={Strings.create()}
						onTap={this.handleCreate}
						style={ButtonType.Confirm}
					/>
				</layout>
			</layout>
		</ModalBase>;
	}
}

const styles = {
	checkboxes: new Style<View>({
		marginTop: theme.scale(14),
	}),
	errorLabel: new Style<Label>({
		...theme.text.sub,
		color: theme.colors.destructive,
		marginTop: theme.scale(8),
	}),
	input: new Style<TextField>({
		...theme.text.main,
		width: '100%',
	}),
	inputContainer: new Style<View>({
		backgroundColor: theme.colors.bgAccent,
		borderRadius: theme.radius.default,
		paddingBottom: theme.scale(12),
		paddingLeft: theme.scale(12),
		paddingRight: theme.scale(12),
		paddingTop: theme.scale(12),
	}),
};
