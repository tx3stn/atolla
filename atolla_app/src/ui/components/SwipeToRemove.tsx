import res from 'atolla_app/res';
import { Component } from 'valdi_core/src/Component';
import { ElementRef } from 'valdi_core/src/ElementRef';
import { Style } from 'valdi_core/src/Style';
import type { DragEvent } from 'valdi_tsx/src/GestureEvents';
import type { ImageView, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { hapticFeedback } from '../../utils/Haptics';
import { TouchEventState } from './TouchEventState';

export const MAX_SWIPE_DISTANCE = theme.scaleGesture(88);
export const REMOVE_SWIPE_DISTANCE = theme.scaleGesture(64);
export const REMOVE_SWIPE_VELOCITY = 700;

const ACTION_HIDDEN_RIGHT = -10;
const ACTION_VISIBLE_RIGHT = 12;
const ICON_SIZE = 20;

export interface SwipeToRemoveViewModel {
	accessibilityId: string;
	onRemove?: () => void;
}

export class SwipeToRemove extends Component<SwipeToRemoveViewModel> {
	private offset = 0;
	private readonly actionRef = new ElementRef();
	private readonly contentRef = new ElementRef();

	onRender(): void {
		const { accessibilityId, onRemove } = this.viewModel;

		<view
			accessibilityId={accessibilityId}
			accessibilityLabel={accessibilityId}
			onDrag={onRemove ? this.handleDrag : undefined}
			onDragPredicate={onRemove ? isHorizontal : undefined}
			style={styles.container}
		>
			{onRemove && (
				<view
					accessibilityId={`${accessibilityId}-remove`}
					accessibilityLabel={`${accessibilityId}-remove`}
					ref={this.actionRef}
					style={styles.action}
				>
					<image src={res.trash} style={styles.icon} tint={theme.colors.destructive} />
				</view>
			)}
			<view ref={this.contentRef} style={styles.content}>
				<slot />
			</view>
		</view>;
	}

	private handleDrag = (event: DragEvent): void => {
		if (event.state === TouchEventState.Changed) {
			this.setOffset(Math.max(-MAX_SWIPE_DISTANCE, Math.min(0, event.deltaX)));
			return;
		}

		if (event.state !== TouchEventState.Ended) {
			return;
		}

		const removing =
			this.offset <= -REMOVE_SWIPE_DISTANCE || event.velocityX <= -REMOVE_SWIPE_VELOCITY;
		this.setOffset(0);

		if (removing) {
			hapticFeedback();
			this.viewModel.onRemove?.();
		}
	};

	private setOffset(offset: number): void {
		const progress = Math.abs(offset) / MAX_SWIPE_DISTANCE;

		this.offset = offset;
		this.contentRef.setAttribute('left', offset);
		this.contentRef.setAttribute('right', -offset);
		this.actionRef.setAttribute('opacity', progress);
		this.actionRef.setAttribute(
			'right',
			ACTION_HIDDEN_RIGHT + (ACTION_VISIBLE_RIGHT - ACTION_HIDDEN_RIGHT) * progress,
		);
	}
}

function isHorizontal(event: DragEvent): boolean {
	return Math.abs(event.deltaX) > Math.abs(event.deltaY);
}

const styles = {
	action: new Style<View>({
		alignItems: 'center',
		bottom: 0,
		justifyContent: 'center',
		opacity: 0,
		position: 'absolute',
		right: ACTION_HIDDEN_RIGHT,
		top: 0,
	}),
	container: new Style<View>({
		overflow: 'visible',
		position: 'relative',
		width: '100%',
	}),
	content: new Style<View>({
		position: 'relative',
		width: '100%',
	}),
	icon: new Style<ImageView>({
		height: theme.scale(ICON_SIZE),
		width: theme.scale(ICON_SIZE),
	}),
};
