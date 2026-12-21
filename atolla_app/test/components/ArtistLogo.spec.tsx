import 'jasmine/src/jasmine';
import { theme } from 'atolla_app/src/theme';
import { ArtistLogo, readableLogoTint } from 'atolla_app/src/ui/components/ArtistLogo';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';

function renderLogo(driver: IComponentTestDriver, logoTint?: string) {
	return driver.renderComponent(
		ArtistLogo,
		{
			artistId: 'artist-1',
			logoSource: 'https://example.com/artist-one.png',
			logoTint,
		},
		undefined,
	);
}

function logoImageTint(component: Parameters<typeof componentGetElements>[0]): unknown {
	return elementTypeFind(
		componentGetElements(component),
		IRenderedElementViewClass.Image,
	)[0]?.getAttribute('tint');
}

describe('readableLogoTint', () => {
	it('turns a black logo white on a dark background', () => {
		expect(readableLogoTint('black', false)).toBe(theme.colors.pureWhite);
	});

	it('turns a white logo black on a light background', () => {
		expect(readableLogoTint('white', true)).toBe(theme.colors.bg);
	});

	it('leaves a white logo alone on a dark background', () => {
		expect(readableLogoTint('white', false)).toBeUndefined();
	});

	it('leaves a black logo alone on a light background', () => {
		expect(readableLogoTint('black', true)).toBeUndefined();
	});

	it('leaves a logo that is neither black nor white alone', () => {
		expect(readableLogoTint('other', false)).toBeUndefined();
	});

	it('leaves a logo that has not been checked alone', () => {
		expect(readableLogoTint(undefined, false)).toBeUndefined();
	});
});

describe('ArtistLogo', () => {
	valdiIt('tints the logo image with logoTint', async (driver) => {
		const component = renderLogo(driver, theme.colors.pureWhite);

		expect(logoImageTint(component)).toBe(theme.colors.pureWhite);
	});

	valdiIt('leaves the logo image untinted without logoTint', async (driver) => {
		const component = renderLogo(driver);

		expect(logoImageTint(component)).toBeUndefined();
	});
});
