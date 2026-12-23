import 'jasmine/src/jasmine';
import { Snowfall } from 'atolla_app/src/ui/animations/Snowfall';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';

function root(component: Parameters<typeof componentGetElements>[0]) {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)[0];
}

describe('Snowfall', () => {
	valdiIt('keeps falling for as long as it is shown', async (driver) => {
		const component = driver.renderComponent(Snowfall, {}, undefined);
		const animations = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.AnimatedImage,
		);

		expect(animations.length).toBe(1);
		expect(animations[0].getAttribute('advanceRate')).toBe(1);
		expect(animations[0].getAttribute('loop')).toBe(true);
	});

	valdiIt('lets touches through to the player underneath', async (driver) => {
		const component = driver.renderComponent(Snowfall, {}, undefined);

		expect(root(component).getAttribute('touchEnabled')).toBe(false);
	});

	valdiIt('is skipped by screen readers', async (driver) => {
		const component = driver.renderComponent(Snowfall, {}, undefined);

		expect(root(component).getAttribute('accessibilityNavigation')).toBe('ignored');
	});
});
