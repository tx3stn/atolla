import 'jasmine/src/jasmine';
import res from 'atolla_app/res';
import { theme } from 'atolla_app/src/theme';
import { SwipeToRemove } from 'atolla_app/src/ui/components/SwipeToRemove';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { dragEvent, styleAttribute } from '../util/testEvents';

describe('SwipeToRemove', () => {
	valdiIt('removes once dragged far enough left', async (driver) => {
		let removed = 0;
		const component = render(driver, () => {
			removed += 1;
		});

		drag(component, -70, -100);

		expect(removed).toBe(1);
	});

	valdiIt('removes on a fast flick left', async (driver) => {
		let removed = 0;
		const component = render(driver, () => {
			removed += 1;
		});

		drag(component, -20, -900);

		expect(removed).toBe(1);
	});

	valdiIt('springs back from a short, slow drag', async (driver) => {
		let removed = 0;
		const component = render(driver, () => {
			removed += 1;
		});

		drag(component, -30, -100);

		expect(removed).toBe(0);
	});

	valdiIt('ignores a drag to the right', async (driver) => {
		let removed = 0;
		const component = render(driver, () => {
			removed += 1;
		});

		drag(component, 90, 900);

		expect(removed).toBe(0);
	});

	valdiIt('reveals the destructive trash icon as the row moves', async (driver) => {
		const component = render(driver, () => {});
		const action = elementById(component, 'row-swipe-remove');
		expect(styleAttribute(action, 'opacity')).toBe(0);

		elementById(component, 'row-swipe')?.getAttribute('onDrag')?.(
			dragEvent({
				deltaX: -44,
				deltaY: 0,
				state: 1,
				velocityX: -100,
			}),
		);

		expect(action?.getAttribute('opacity')).toBeGreaterThan(0);
		const icon = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		)[0];
		expect(icon?.getAttribute('src')).toBe(res.trash);
		expect(icon?.getAttribute('tint')).toBe(theme.colors.destructive);
	});

	valdiIt('cannot be swiped when nothing removes it', async (driver) => {
		const component = driver.renderComponent(
			SwipeToRemove,
			{
				accessibilityId: 'row-swipe',
			},
			undefined,
		);

		expect(elementById(component, 'row-swipe')?.getAttribute('onDrag')).toBe(undefined);
		expect(elementById(component, 'row-swipe-remove')).toBe(undefined);
	});
});

type RenderedComponent = Parameters<typeof componentGetElements>[0];

function drag(component: RenderedComponent, deltaX: number, velocityX: number): void {
	const region = elementById(component, 'row-swipe');
	region?.getAttribute('onDrag')?.(
		dragEvent({
			deltaX,
			deltaY: 0,
			state: 1,
			velocityX,
		}),
	);
	region?.getAttribute('onDrag')?.(
		dragEvent({
			deltaX,
			deltaY: 0,
			state: 2,
			velocityX,
		}),
	);
}

function elementById(component: RenderedComponent, id: string): IRenderedElement | undefined {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
		(element) => element.getAttribute('accessibilityId') === id,
	);
}

function render(driver: IComponentTestDriver, onRemove: () => void) {
	return driver.renderComponent(
		SwipeToRemove,
		{
			accessibilityId: 'row-swipe',
			onRemove,
		},
		undefined,
	);
}
