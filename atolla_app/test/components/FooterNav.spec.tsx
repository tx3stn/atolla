import 'jasmine/src/jasmine';
import type { FeatureFlags } from 'atolla_app/src/FeatureFlags';
import { FooterTabs } from 'atolla_app/src/models/App';
import { BarColorStore } from 'atolla_app/src/stores/BarColor';
import { theme } from 'atolla_app/src/theme';
import { FooterNav } from 'atolla_app/src/ui/components/FooterNav';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';

function getRootView(component: Parameters<typeof componentGetElements>[0]) {
	const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
	return views[0];
}

function getIconTints(component: Parameters<typeof componentGetElements>[0]) {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Image).map(
		(image) => image.getAttribute('tint'),
	);
}

function createFooterNav(
	driver: IComponentTestDriver,
	barColors: BarColorStore,
	featureFlags: FeatureFlags = {
		multiRoom: false,
	},
) {
	const viewModel = {
		activeTab: FooterTabs.home,
		barColors,
		downloadingCount: 0,
		featureFlags,
		onFooterTabTap: () => {},
	};
	return driver.renderComponent(FooterNav, viewModel, undefined);
}

describe('FooterNav', () => {
	valdiIt('renders the default footer colours', async (driver) => {
		const component = createFooterNav(driver, new BarColorStore());

		expect(getRootView(component).getAttribute('backgroundColor')).toBe(theme.colors.bgFrosted);

		const tints = getIconTints(component);
		expect(tints[0]).toBe(theme.colors.active);
		expect(tints[1]).toBe(theme.colors.grey);
	});

	valdiIt('reflects the bar store footer colours', async (driver) => {
		const footer = {
			activeIconColor: '#d8dee9',
			background: 'rgba(17,26,43,0.8)',
			inactiveIconColor: '#667085',
		};
		const barColors = new BarColorStore();
		const component = createFooterNav(driver, barColors);

		barColors.setFooter(footer);

		expect(getRootView(component).getAttribute('backgroundColor')).toBe(footer.background);

		const tints = getIconTints(component);
		expect(tints[0]).toBe(footer.activeIconColor);
		expect(tints[1]).toBe(footer.inactiveIconColor);
	});
});

describe('FooterNav multi-room flag', () => {
	function getAccessibilityIds(component: Parameters<typeof componentGetElements>[0]) {
		return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.map((view) => view.getAttribute('accessibilityId'))
			.filter((id): id is string => typeof id === 'string');
	}

	valdiIt('omits the players tab when multi-room is off', async (driver) => {
		const component = createFooterNav(driver, new BarColorStore(), {
			multiRoom: false,
		});

		expect(getAccessibilityIds(component)).not.toContain('footer-players');
	});

	valdiIt('shows the players tab when multi-room is on', async (driver) => {
		const component = createFooterNav(driver, new BarColorStore(), {
			multiRoom: true,
		});

		expect(getAccessibilityIds(component)).toContain('footer-players');
	});
});
