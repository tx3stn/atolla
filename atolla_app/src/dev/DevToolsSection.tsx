import Strings from 'atolla_app/src/Strings';
import type { LanguageCode } from 'atolla_core/src/Language';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type {
	EditTextEndEvent,
	Label,
	TextField,
	View,
} from 'valdi_tsx/src/NativeTemplateElements';
import { localDateKey, parseLocalDateKey } from '../services/OnThisDayService';
import type { SessionController } from '../services/SessionController';
import type { Clock } from '../stores/Clock';
import { theme } from '../theme';
import { Button } from '../ui/components/Button';
import { closeSlot, openSlot } from '../ui/flows/ModalSlotFlow';
import type { DevTools } from './DevTools';

export interface DevToolsSectionViewModel {
	clock: Clock;
	date: string;
	devTools?: DevTools;
	// language added so it re-renders on language change
	language: LanguageCode;
	modalSlot: DetachedSlot;
	sessionController: SessionController;
}

export class DevToolsSection extends Component<DevToolsSectionViewModel> {
	onRender(): void {
		if (!this.viewModel.devTools) {
			return;
		}

		<view>
			<label style={styles.sectionTitle} value={Strings.devToolsSection()} />
			<view style={styles.section}>
				<Button
					accessibilityId='settings-dev-animations'
					label={Strings.devToolsAnimationsButton()}
					onTap={this.handleOpenAnimationGallery}
				/>
				<Button
					accessibilityId='settings-dev-gallery'
					label={Strings.devToolsGalleryButton()}
					onTap={this.handleOpenToastGallery}
				/>
				<Button
					accessibilityId='settings-dev-expire-session'
					label={Strings.devToolsExpireSessionButton()}
					onTap={this.handleExpireSession}
				/>
				<view style={styles.dateRow}>
					<label style={styles.dateLabel} value={Strings.devToolsDate()} />
					<view style={styles.dateFieldContainer}>
						<textfield
							accessibilityId='settings-dev-date-input'
							accessibilityLabel='settings-dev-date-input'
							font={theme.text.main.font}
							onEditEnd={this.handleDateEditEnd}
							style={styles.dateField}
							value={this.viewModel.date}
						/>
					</view>
				</view>
				{this.viewModel.date !== localDateKey(this.viewModel.clock.realToday()) && (
					<Button
						accessibilityId='settings-dev-date-reset'
						label={Strings.devToolsDateResetButton()}
						onTap={this.handleDateReset}
					/>
				)}
			</view>
		</view>;
	}

	private handleClose = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleDateEditEnd = (event: EditTextEndEvent): void => {
		const date = parseLocalDateKey(event.text);
		if (date) {
			this.viewModel.clock.setDate(date);
		}
	};

	private handleDateReset = (): void => {
		this.viewModel.clock.resetToToday();
	};

	private handleExpireSession = (): void => {
		this.viewModel.sessionController.expireSession();
	};

	private handleOpenAnimationGallery = (): void => {
		const devTools = this.viewModel.devTools;
		if (!devTools) {
			return;
		}
		openSlot(this.viewModel.modalSlot, devTools.animationGalleryRenderer(this.handleClose));
	};

	private handleOpenToastGallery = (): void => {
		const devTools = this.viewModel.devTools;
		if (!devTools) {
			return;
		}
		openSlot(this.viewModel.modalSlot, devTools.toastGalleryRenderer(this.handleClose));
	};
}

const styles = {
	dateField: new Style<TextField>({
		...theme.text.main,
		marginLeft: theme.scale(10),
		width: '100%',
	}),
	dateFieldContainer: new Style<View>({
		backgroundColor: theme.colors.bgAccent,
		borderRadius: theme.radius.pill,
		flexBasis: 0,
		flexGrow: 65,
		marginLeft: theme.scale(10),
		padding: theme.padding.pill,
	}),
	dateLabel: new Style<Label>({
		...theme.text.sub,
		flexBasis: 0,
		flexGrow: 35,
		marginLeft: theme.scale(4),
	}),
	dateRow: new Style<View>({
		alignItems: 'center',
		flexDirection: 'row',
		marginBottom: theme.scale(8),
		marginTop: theme.scale(10),
	}),
	section: new Style<View>({
		marginBottom: 16,
		marginTop: 8,
	}),
	sectionTitle: new Style<Label>({
		...theme.text.mutedHeader,
		letterSpacing: 1,
		marginBottom: 4,
		marginLeft: 4,
		marginRight: 4,
		marginTop: 4,
	}),
};
