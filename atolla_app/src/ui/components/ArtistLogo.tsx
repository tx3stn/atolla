import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import type { LogoColor } from '../../models/Color';
import { theme } from '../../theme';
import { CachedImage } from './CachedImage';

export function readableLogoTint(
	color: LogoColor | undefined,
	backgroundIsLight: boolean,
): string | undefined {
	if (color === 'black' && !backgroundIsLight) {
		return theme.colors.pureWhite;
	}
	if (color === 'white' && backgroundIsLight) {
		return theme.colors.bg;
	}
	return undefined;
}

export interface ArtistLogoViewModel {
	accessibilityId?: string;
	artistId?: string | null;
	containerStyle?: Style<View>;
	fallbackText?: string | null;
	fallbackTextContainerStyle?: Style<Layout>;
	fallbackTextStyle?: Style<Label>;
	logoPending?: boolean;
	logoSource?: string | null;
	logoStyle?: Style<ImageView>;
	logoTint?: string;
	numberOfLines?: number;
	onTap?: () => void;
}

export class ArtistLogo extends Component<ArtistLogoViewModel> {
	onRender() {
		const {
			accessibilityId,
			artistId,
			containerStyle,
			fallbackText,
			fallbackTextContainerStyle,
			fallbackTextStyle,
			logoPending,
			logoSource,
			logoStyle,
			logoTint,
			onTap,
		} = this.viewModel;

		const numberOfLines =
			this.viewModel.numberOfLines === undefined ? 0 : this.viewModel.numberOfLines;

		<view
			accessibilityId={accessibilityId ?? 'artist-logo'}
			accessibilityLabel={accessibilityId ?? 'artist-logo'}
			onTap={onTap}
			style={containerStyle ?? styles.logoArea}
		>
			{logoSource ? (
				<CachedImage
					category='artist_logo'
					id={artistId}
					objectFit='contain'
					style={logoStyle ?? styles.logoImage}
					tint={logoTint}
					url={logoSource}
				/>
			) : fallbackText && !logoPending ? (
				<layout style={fallbackTextContainerStyle ?? styles.fallbackTextPadding}>
					<label
						accessibilityId={accessibilityId ? `${accessibilityId}-text` : undefined}
						accessibilityLabel={accessibilityId ? `${accessibilityId}-text` : undefined}
						numberOfLines={numberOfLines}
						style={fallbackTextStyle ?? styles.fallbackText}
						value={fallbackText}
					/>
				</layout>
			) : null}
		</view>;
	}
}

const styles = {
	fallbackText: new Style<Label>({
		...theme.text.display,
	}),
	fallbackTextPadding: new Style<Layout>({
		padding: theme.scale(8),
	}),
	logoArea: new Style<View>({
		slowClipping: true,
		width: '100%',
	}),
	logoImage: new Style<ImageView>({
		height: '100%',
		width: '100%',
	}),
};
