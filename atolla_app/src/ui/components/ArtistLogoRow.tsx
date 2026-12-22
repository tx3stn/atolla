import type { Artist } from 'atolla_core/src/models/Artist';
import { Component } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { theme } from '../../theme';
import { ArtistLogo } from './ArtistLogo';

export interface ArtistLogoRowViewModel {
	accessibilityId: string;
	artists: Array<Artist>;
	fallbackTextContainerStyle: Style<Layout>;
	fallbackTextStyle: Style<Label>;
	logoPendingArtistIds: Array<string>;
	logoStyle: Style<ImageView>;
	logoTintByArtistId: Record<string, string>;
	numberOfLines: number;
	onArtistTap: (artist: Artist) => void;
	style: Style<View>;
}

export class ArtistLogoRow extends Component<ArtistLogoRowViewModel> {
	private readonly tapHandlers = new Map<number, () => void>();

	onRender(): void {
		<view style={this.viewModel.style}>
			<layout style={styles.row}>
				{this.viewModel.artists.map((artist, index) => (
					<ArtistLogo
						accessibilityId={
							index === 0
								? this.viewModel.accessibilityId
								: `${this.viewModel.accessibilityId}-${index + 1}`
						}
						artistId={artist.id}
						containerStyle={index === 0 ? styles.firstSlot : styles.slot}
						fallbackText={artist.name}
						fallbackTextContainerStyle={this.viewModel.fallbackTextContainerStyle}
						fallbackTextStyle={this.viewModel.fallbackTextStyle}
						key={String(index)}
						logoPending={this.viewModel.logoPendingArtistIds.includes(artist.id)}
						logoSource={artist.logoUrl ?? null}
						logoStyle={this.viewModel.logoStyle}
						logoTint={this.viewModel.logoTintByArtistId[artist.id]}
						numberOfLines={this.viewModel.numberOfLines}
						onTap={this.getTapHandler(index)}
					/>
				))}
			</layout>
		</view>;
	}

	private getTapHandler(index: number): () => void {
		const existing = this.tapHandlers.get(index);
		if (existing) {
			return existing;
		}

		const handler = (): void => {
			const artist = this.viewModel.artists[index];
			if (artist) {
				this.viewModel.onArtistTap(artist);
			}
		};

		this.tapHandlers.set(index, handler);

		return handler;
	}
}

const slot = {
	alignItems: 'center',
	flexBasis: 0,
	flexGrow: 1,
	height: '100%',
	justifyContent: 'center',
} as const;

const styles = {
	firstSlot: new Style<View>(slot),
	row: new Style<Layout>({
		flexDirection: 'row',
		height: '100%',
		width: '100%',
	}),
	slot: new Style<View>({
		...slot,
		marginLeft: theme.scalePlayer(12) / 2,
	}),
};
