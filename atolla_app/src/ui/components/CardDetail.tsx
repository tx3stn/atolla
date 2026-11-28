import Strings from 'atolla_app/src/Strings';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { CachedImage } from './CachedImage';

export interface CardDetailViewModel {
	accessibilityId: string;
	artworkId?: string | null;
	artworkKey: string;
	lineOne: string;
	lineOneAccessibilityId: string;
	lineThree: string;
	lineTwo: string;
	onLongPress?: () => void;
	onTap?: () => void;
}

export class CardDetail extends Component<CardDetailViewModel> {
	onRender() {
		const {
			accessibilityId,
			artworkId,
			artworkKey,
			lineOne,
			lineOneAccessibilityId,
			lineThree,
			lineTwo,
			onLongPress,
			onTap,
		} = this.viewModel;

		<view
			accessibilityId={accessibilityId}
			accessibilityLabel={accessibilityId}
			onLongPress={onLongPress}
			onTap={onTap}
			style={styles.row}
		>
			<view style={styles.artworkTile}>
				{artworkKey ? (
					<CachedImage
						category='album_art_thumb'
						id={artworkId}
						objectFit='cover'
						style={styles.artworkImage}
						url={artworkKey}
					/>
				) : (
					<label style={styles.artworkFallbackLabel} value={Strings.albumFallbackLabel()} />
				)}
			</view>
			<layout style={styles.textColumn}>
				<layout style={styles.textTop}>
					<label
						accessibilityId={lineOneAccessibilityId}
						accessibilityLabel={lineOneAccessibilityId}
						style={styles.lineOne}
						value={lineOne}
					/>
					<label numberOfLines={2} style={styles.lineTwo} value={lineTwo} />
				</layout>
				<label style={styles.lineThree} value={lineThree} />
			</layout>
		</view>;
	}
}

// the card is its artwork plus the text beside it, so the artwork's size is the row height. it has
// to clear the three text lines at any scale — including a title wrapped to its two-line limit —
// or the text drives the row taller and leaves the artwork floating in it
const ARTWORK_SIZE = 92;

const styles = {
	artworkFallbackLabel: new Style<Label>({
		...theme.text.main,
		textAlign: 'center',
	}),
	artworkImage: new Style<ImageView>({
		borderRadius: theme.radius.default,
		flexShrink: 0,
		height: '100%',
		width: '100%',
	}),
	artworkTile: new Style<View>({
		alignItems: 'center',
		aspectRatio: 1,
		borderRadius: theme.radius.default,
		flexShrink: 0,
		height: theme.scale(ARTWORK_SIZE),
		justifyContent: 'center',
		marginRight: theme.scale(14),
		slowClipping: true,
	}),
	lineOne: new Style<Label>({
		...theme.text.mainBold,
	}),
	lineThree: new Style<Label>({
		...theme.text.sub,
	}),
	lineTwo: new Style<Label>({
		...theme.text.main,
		marginTop: theme.scale(2),
	}),
	row: new Style<View>({
		alignItems: 'center',
		backgroundColor: theme.colors.bgRaised,
		borderRadius: theme.radius.default,
		flexDirection: 'row',
		minHeight: theme.scale(ARTWORK_SIZE),
		paddingRight: theme.scale(12),
		width: '100%',
	}),
	textColumn: new Style<Layout>({
		flexGrow: 1,
		flexShrink: 1,
		height: '100%',
		justifyContent: 'space-between',
		paddingBottom: theme.scale(5),
		paddingTop: theme.scale(5),
	}),
	textTop: new Style<Layout>({
		width: '100%',
	}),
};
