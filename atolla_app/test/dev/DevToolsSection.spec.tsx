import 'jasmine/src/jasmine';
import type { DevTools } from 'atolla_app/src/dev/DevTools';
import { DevToolsSection, type DevToolsSectionViewModel } from 'atolla_app/src/dev/DevToolsSection';
import { localDateKey } from 'atolla_app/src/services/OnThisDayService';
import type { SessionController } from 'atolla_app/src/services/SessionController';
import { Clock } from 'atolla_app/src/stores/Clock';
import { DEFAULT_LANGUAGE } from 'atolla_core/src/Language';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { EditTextUnfocusReason } from 'valdi_tsx/src/NativeTemplateElements';
import { editTextEvent, touchEvent } from '../util/testEvents';

const REAL_NOW = new Date(2026, 11, 23, 19, 30);

const devTools: DevTools = {
	animationGalleryRenderer: () => () => {},
	toastGalleryRenderer: () => () => {},
};

function makeViewModel(clock: Clock): DevToolsSectionViewModel {
	return {
		clock,
		date: localDateKey(clock.today()),
		devTools,
		language: DEFAULT_LANGUAGE,
		modalSlot: new DetachedSlot(),
		sessionController: {} as SessionController,
	};
}

function dateField(component: unknown) {
	return elementTypeFind(
		componentGetElements(component as never),
		IRenderedElementViewClass.TextField,
	).find((field) => field.getAttribute('accessibilityLabel') === 'settings-dev-date-input');
}

function endEditing(component: unknown, text: string): void {
	dateField(component)?.getAttribute('onEditEnd')?.({
		...editTextEvent(text),
		reason: EditTextUnfocusReason.ReturnKeyPress,
	});
}

function resetButton(component: unknown) {
	return elementTypeFind(
		componentGetElements(component as never),
		IRenderedElementViewClass.View,
	).find((view) => view.getAttribute('accessibilityLabel') === 'settings-dev-date-reset-btn');
}

describe('DevToolsSection', () => {
	valdiIt('sets the clock to the date typed into the date field', async (driver) => {
		const clock = new Clock(() => REAL_NOW);
		const component = driver.renderComponent(DevToolsSection, makeViewModel(clock), undefined);

		endEditing(component, '2026-12-24');

		expect(clock.today()).toEqual(new Date(2026, 11, 24));
	});

	valdiIt('leaves the clock alone when the typed text is not a date', async (driver) => {
		const clock = new Clock(() => REAL_NOW);
		const component = driver.renderComponent(DevToolsSection, makeViewModel(clock), undefined);

		endEditing(component, '24/12/2026');

		expect(clock.today()).toEqual(REAL_NOW);
	});

	valdiIt('hides reset to today while the field shows the real date', async (driver) => {
		const component = driver.renderComponent(
			DevToolsSection,
			makeViewModel(new Clock(() => REAL_NOW)),
			undefined,
		);

		expect(resetButton(component)).toBeUndefined();
	});

	valdiIt('hides reset to today when the date set is the real date', async (driver) => {
		const clock = new Clock(() => REAL_NOW);
		clock.setDate(new Date(2026, 11, 23));
		const component = driver.renderComponent(DevToolsSection, makeViewModel(clock), undefined);

		expect(resetButton(component)).toBeUndefined();
	});

	valdiIt('puts the clock back on the real date when reset to today', async (driver) => {
		const clock = new Clock(() => REAL_NOW);
		clock.setDate(new Date(2026, 11, 24));
		const component = driver.renderComponent(DevToolsSection, makeViewModel(clock), undefined);

		resetButton(component)?.getAttribute('onTap')?.(touchEvent);

		expect(clock.today()).toEqual(REAL_NOW);
	});
});
