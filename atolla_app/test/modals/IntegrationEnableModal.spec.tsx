import 'jasmine/src/jasmine';
import { IntegrationErrors } from 'atolla_app/src/integrations/IntegrationErrors';
import Strings from 'atolla_app/src/Strings';
import {
	IntegrationEnableModal,
	type IntegrationEnableModalViewModel,
} from 'atolla_app/src/ui/modals/IntegrationEnableModal';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { untilRenderComplete } from 'foundation/test/util/untilRenderComplete';
import { Component } from 'valdi_core/src/Component';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { touchEvent } from '../util/testEvents';

class ModalHost extends Component<IntegrationEnableModalViewModel> {
	onRender(): void {
		<view>
			<IntegrationEnableModal {...this.viewModel} />
		</view>;
	}
}

describe('IntegrationEnableModal', () => {
	valdiIt('says what the integration needs', async (driver) => {
		const component = render(driver, {
			description: 'needs the plugin',
		});

		expect(labelValues(component)).toContain('needs the plugin');
	});

	valdiIt('asks onEnable to turn it on', async (driver) => {
		let attempts = 0;
		const component = render(driver, {
			onEnable: () => {
				attempts += 1;
				return Promise.resolve();
			},
		});

		tap(component, 'integration-enable-btn');

		expect(attempts).toBe(1);
	});

	valdiIt('spins and keeps enable disabled while it checks', async (driver) => {
		const component = render(driver, {
			onEnable: () => new Promise(() => {}),
		});

		tap(component, 'integration-enable-btn');

		expect(view(component, 'integration-enabling')).toBeDefined();
		expect(view(component, 'integration-enable-btn')?.getAttribute('onTap')).toBe(undefined);
	});

	valdiIt('closes once enabled', async (driver) => {
		let cancelled = 0;
		const component = render(driver, {
			onCancel: () => {
				cancelled += 1;
			},
		});

		await enable(component);

		expect(cancelled).toBe(1);
	});

	valdiIt('shows the failure and stays open when the plugin is missing', async (driver) => {
		let cancelled = 0;
		const component = render(driver, {
			onCancel: () => {
				cancelled += 1;
			},
			onEnable: () => Promise.reject(IntegrationErrors.PLUGIN_MISSING),
		});

		await enable(component);

		expect(labelValues(component)).toContain(
			Strings.errorsIntegrationPluginMissing('playback reporting'),
		);
		expect(cancelled).toBe(0);
	});

	valdiIt('says the plugin cannot be verified while offline', async (driver) => {
		const component = render(driver, {
			onEnable: () => Promise.reject(IntegrationErrors.OFFLINE),
		});

		await enable(component);

		expect(labelValues(component)).toContain(Strings.errorsIntegrationOffline());
	});

	valdiIt('says the request failed for anything else', async (driver) => {
		const component = render(driver, {
			onEnable: () => Promise.reject(new Error('boom')),
		});

		await enable(component);

		expect(labelValues(component)).toContain(
			Strings.errorsIntegrationRequestFailed('playback reporting'),
		);
	});

	valdiIt('drops the failure when enable is tapped again', async (driver) => {
		let attempts = 0;
		const component = render(driver, {
			onEnable: () => {
				attempts += 1;
				return attempts === 1
					? Promise.reject(IntegrationErrors.PLUGIN_MISSING)
					: new Promise(() => {});
			},
		});
		await enable(component);

		tap(component, 'integration-enable-btn');

		expect(labelValues(component)).not.toContain(
			Strings.errorsIntegrationPluginMissing('playback reporting'),
		);
	});

	valdiIt('cancel closes it', async (driver) => {
		let cancelled = 0;
		const component = render(driver, {
			onCancel: () => {
				cancelled += 1;
			},
		});

		tap(component, 'integration-cancel-btn');

		expect(cancelled).toBe(1);
	});
});

type RenderedComponent = Parameters<typeof componentGetElements>[0];
type Overrides = Partial<IntegrationEnableModalViewModel>;

async function enable(component: ReturnType<typeof render>): Promise<void> {
	tap(component, 'integration-enable-btn');
	await untilRenderComplete(component);
}

function labelValues(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label).map(
		(label) => label.getAttribute('value'),
	);
}

function render(driver: IComponentTestDriver, overrides: Overrides) {
	return driver.renderComponent(
		ModalHost,
		{
			description: 'needs the playback reporting plugin',
			name: 'playback reporting',
			onCancel: () => {},
			onEnable: () => Promise.resolve(),
			...overrides,
		},
		undefined,
	);
}

function tap(component: RenderedComponent, id: string): void {
	view(component, id)?.getAttribute('onTap')?.(touchEvent);
}

function view(component: RenderedComponent, id: string) {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
		(element) => element.getAttribute('accessibilityId') === id,
	);
}
