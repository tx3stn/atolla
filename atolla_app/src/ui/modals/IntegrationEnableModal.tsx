import Strings from 'atolla_app/src/Strings';
import { type InternalError, isErrorConst } from 'atolla_core/src/utils/Errors';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { Label, View } from 'valdi_tsx/src/NativeTemplateElements';
import { IntegrationErrors } from '../../integrations/IntegrationErrors';
import { theme } from '../../theme';
import { LoadingSpinner } from '../animations/LoadingSpinner';
import { Button, ButtonType } from '../components/Button';
import { integrationErrorMessage } from './integrationErrorMessage';
import { ModalBase, modalStyles } from './ModalBase';

export interface IntegrationEnableModalViewModel {
	animationsEnabled?: boolean;
	description: string;
	name: string;
	onCancel: () => void;
	onEnable: () => Promise<unknown>;
}

interface IntegrationEnableModalState {
	busy: boolean;
	error: InternalError<string> | null;
}

export class IntegrationEnableModal extends StatefulComponent<
	IntegrationEnableModalViewModel,
	IntegrationEnableModalState
> {
	state: IntegrationEnableModalState = {
		busy: false,
		error: null,
	};

	handleEnable = (): void => {
		if (this.state.busy) {
			return;
		}

		this.setState({
			busy: true,
			error: null,
		});
		this.viewModel.onEnable().then(
			() => {
				this.viewModel.onCancel();
			},
			(error: unknown) => {
				this.setState({
					busy: false,
					error: isErrorConst(error) ? error : IntegrationErrors.REQUEST_FAILED,
				});
			},
		);
	};

	onRender(): void {
		const { animationsEnabled, description, name, onCancel } = this.viewModel;
		const { busy, error } = this.state;

		<ModalBase accessibilityId='integration-enable-modal' onDismiss={onCancel}>
			<label
				numberOfLines={0}
				style={modalStyles.title}
				value={Strings.integrationEnableTitle(name)}
			/>
			<view style={modalStyles.divider} />
			<label numberOfLines={0} style={styles.description} value={description} />
			<view style={styles.statusSlot}>
				{busy && <LoadingSpinner accessibilityId='integration-enabling' size={30} />}
				{error !== null && (
					<label
						numberOfLines={0}
						style={styles.errorLabel}
						value={integrationErrorMessage(error, name)}
					/>
				)}
			</view>
			<layout style={modalStyles.actions}>
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='integration-cancel'
						animationsEnabled={animationsEnabled}
						label={Strings.cancel()}
						onTap={onCancel}
						style={ButtonType.Secondary}
					/>
				</layout>
				<layout style={modalStyles.actionSeparator} />
				<layout style={modalStyles.actionButton}>
					<Button
						accessibilityId='integration-enable'
						animationsEnabled={animationsEnabled}
						enabled={!busy}
						label={Strings.integrationEnable()}
						onTap={this.handleEnable}
						style={ButtonType.Confirm}
					/>
				</layout>
			</layout>
		</ModalBase>;
	}
}

const styles = {
	description: new Style<Label>({
		...theme.text.sub,
		textAlign: 'center',
	}),
	errorLabel: new Style<Label>({
		...theme.text.sub,
		color: theme.colors.destructive,
		textAlign: 'center',
	}),
	statusSlot: new Style<View>({
		alignItems: 'center',
		justifyContent: 'center',
		minHeight: theme.scale(38),
		width: '100%',
	}),
};
