import 'jasmine/src/jasmine';
import { ArtistLogoRow } from 'atolla_app/src/ui/components/ArtistLogoRow';
import type { Artist } from 'atolla_core/src/models/Artist';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { Style } from 'valdi_core/src/Style';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import type { ImageView, Label, Layout, View } from 'valdi_tsx/src/NativeTemplateElements';
import { touchEvent } from '../util/testEvents';

const firstArtist: Artist = {
	id: 'artist-1',
	logoUrl: 'https://example.com/artist-one.png',
	name: 'Artist One',
};

const secondArtist: Artist = {
	id: 'artist-2',
	name: 'Artist Two',
};

function renderRow(
	driver: IComponentTestDriver,
	artists: Array<Artist>,
	onArtistTap: (artist: Artist) => void = () => {},
) {
	return driver.renderComponent(
		ArtistLogoRow,
		{
			accessibilityId: 'row-logo',
			artists,
			fallbackTextContainerStyle: new Style<Layout>({}),
			fallbackTextStyle: new Style<Label>({}),
			logoStyle: new Style<ImageView>({}),
			numberOfLines: 2,
			onArtistTap,
			style: new Style<View>({}),
		},
		undefined,
	);
}

function slotLabels(component: Parameters<typeof componentGetElements>[0]): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
		.map((view) => view.getAttribute('accessibilityLabel'))
		.filter((label) => typeof label === 'string' && label.startsWith('row-logo'));
}

describe('ArtistLogoRow', () => {
	valdiIt('renders one slot per artist, numbering every slot after the first', async (driver) => {
		const component = renderRow(driver, [
			firstArtist,
			secondArtist,
		]);

		expect(slotLabels(component)).toEqual([
			'row-logo',
			'row-logo-2',
		]);
	});

	valdiIt('shows the logo for an artist with one and the name for one without', async (driver) => {
		const component = renderRow(driver, [
			firstArtist,
			secondArtist,
		]);

		const logoSources = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		).map((image) => String(image.getAttribute('src')));
		const nameLabels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		).map((label) => [
			label.getAttribute('accessibilityLabel'),
			label.getAttribute('value'),
		]);

		expect(logoSources.length).toBe(1);
		expect(logoSources[0]).toContain('u=https%3A%2F%2Fexample.com%2Fartist-one.png');
		expect(nameLabels).toEqual([
			[
				'row-logo-2-text',
				'Artist Two',
			],
		]);
	});

	valdiIt('passes the tapped slot artist to onArtistTap', async (driver) => {
		const tapped: Array<Artist> = [];
		const component = renderRow(
			driver,
			[
				firstArtist,
				secondArtist,
			],
			(artist) => tapped.push(artist),
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((view) => view.getAttribute('accessibilityLabel') === 'row-logo-2')
			?.getAttribute('onTap')?.(touchEvent);

		expect(tapped).toEqual([
			secondArtist,
		]);
	});
});
