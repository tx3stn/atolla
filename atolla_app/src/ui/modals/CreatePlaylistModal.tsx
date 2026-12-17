import Strings from 'atolla_app/src/Strings';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { Label, TextField, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { Button, ButtonType } from '../components/Button';
import { ModalBase, modalStyles } from './ModalBase';
import { extractErrorMessage, normalizeInputValue } from './modalInput';

export interface CreatePlaylistModalViewModel {
	animationsEnabled?: boolean;
	onCancel: () => void;
	onCreate: (name: string) => Promise<void>;
}

interface CreatePlaylistModalState {
	errorMessage: string | null;
	isCreating: boolean;
	playlistName: string;
}

export class CreatePlaylistModal extends StatefulComponent<
	CreatePlaylistModalViewModel,
	CreatePlaylistModalState
> {
	state: CreatePlaylistModalState = {
		errorMessage: null,
		isCreating: false,
		playlistName: '',
	};

	handleCreate = (): void => {
		const { onCancel, onCreate } = this.viewModel;
		const name = this.state.playlistName.trim();
		if (!name || this.state.isCreating) return;
		this.setState({
			errorMessage: null,
			isCreating: true,
		});
		onCreate(name)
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
		const { errorMessage, isCreating, playlistName } = this.state;
		const canCreate = playlistName.trim().length > 0 && !isCreating;

		<ModalBase onDismiss={onCancel}>
			<label
				numberOfLines={0}
				style={modalStyles.title}
				value={Strings.createPlaylistModalTitle()}
			/>
			<view style={modalStyles.divider} />
			<view style={styles.inputContainer}>
				<textfield
					accessibilityId='create-playlist-name-input'
					accessibilityLabel='create-playlist-name-input'
					autocapitalization='sentences'
					font={theme.text.main.font}
					onChange={this.handleNameChange}
					placeholder={Strings.playlistNamePlaceholder()}
					style={styles.input}
					value={playlistName}
				/>
			</view>
			{errorMessage && <label style={styles.errorLabel} value={errorMessage} />}
			<layout style={modalStyles.actions}>
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='create-playlist-cancel'
						animationsEnabled={this.viewModel.animationsEnabled}
						label={Strings.cancel()}
						onTap={onCancel}
						style={ButtonType.Secondary}
					/>
				</layout>
				<layout style={modalStyles.actionSeparator} />
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='create-playlist-create'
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
