import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import { createReusableCallback } from 'valdi_core/src/utils/Callback';
import type { View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';

export const TOGGLE_WIDTH = theme.scale(44);
export const TOGGLE_HEIGHT = theme.scale(26);
const THUMB_SIZE = theme.scale(20);
const THUMB_MARGIN = theme.scale(3);

export interface ToggleViewModel {
	accessibilityId?: string;
	enabled: boolean;
	onToggle: (enabled: boolean) => void;
}

export class Toggle extends Component<ToggleViewModel> {
	onRender(): void {
		const { accessibilityId, enabled, onToggle } = this.viewModel;

		<view
			accessibilityId={accessibilityId}
			accessibilityLabel={accessibilityId}
			onTap={createReusableCallback(() => onToggle(!enabled))}
			style={enabled ? styles.trackOn : styles.trackOff}
		>
			<view style={enabled ? styles.thumbOn : styles.thumbOff} />
		</view>;
	}
}

function thumbStyle(marginLeft: number): Style<View> {
	return new Style<View>({
		backgroundColor: theme.colors.white,
		borderRadius: THUMB_SIZE / 2,
		height: THUMB_SIZE,
		marginLeft,
		width: THUMB_SIZE,
	});
}

const styles = {
	thumbOff: thumbStyle(THUMB_MARGIN),
	thumbOn: thumbStyle(TOGGLE_WIDTH - THUMB_SIZE - THUMB_MARGIN),
	trackOff: new Style<View>({
		backgroundColor: theme.colors.bgAccent,
		borderRadius: TOGGLE_HEIGHT / 2,
		height: TOGGLE_HEIGHT,
		justifyContent: 'center',
		width: TOGGLE_WIDTH,
	}),
	trackOn: new Style<View>({
		backgroundColor: theme.colors.active,
		borderRadius: TOGGLE_HEIGHT / 2,
		height: TOGGLE_HEIGHT,
		justifyContent: 'center',
		width: TOGGLE_WIDTH,
	}),
};
