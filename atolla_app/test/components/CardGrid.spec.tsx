import 'jasmine/src/jasmine';
import res from 'atolla_app/res';
import { theme } from 'atolla_app/src/theme';
import { CardGrid } from 'atolla_app/src/ui/components/CardGrid';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { touchEvent, touchEventWith } from '../util/testEvents';

const makeCard = (id: string, primaryText = 'Album', secondaryText = '2024') => ({
	artworkKey: `key-${id}`,
	id,
	kind: 'album' as const,
	primaryText,
	secondaryText,
});

describe('CardGrid', () => {
	valdiIt('renders a tappable tile for each card', async (driver) => {
		const cards = [
			makeCard('1'),
			makeCard('2'),
			makeCard('3'),
		];
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const tiles = views.filter((v) => v.getAttribute('accessibilityLabel')?.startsWith('card-'));
		expect(tiles.length).toBe(3);
	});

	valdiIt('renders primary and secondary text labels for each card', async (driver) => {
		const cards = [
			makeCard('1', 'My Album', '2023'),
		];
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((l) => l.getAttribute('value'));
		expect(values).toContain('My Album');
		expect(values).toContain('2023');
	});

	valdiIt('calls onCardTap with id and kind when a card is tapped', async (driver) => {
		const cards = [
			makeCard('album-42', 'Tap Target', '2020'),
		];
		const captured: {
			tapped: {
				id: string;
				kind: string;
			} | null;
		} = {
			tapped: null,
		};
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: (card: { id: string; kind: string }) => {
				captured.tapped = card;
			},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const tile = views.find((v) => v.getAttribute('accessibilityLabel') === 'card-album-42');
		tile?.getAttribute('onTap')?.(touchEvent);

		expect(captured.tapped).not.toBeNull();
		expect(captured.tapped?.id).toBe('album-42');
		expect(captured.tapped?.kind).toBe('album');
	});

	valdiIt('calls onCardLongPress after hold and suppresses tap', async (driver) => {
		jasmine.clock().install();
		try {
			const cards = [
				makeCard('album-42', 'Long Press Target', '2020'),
			];
			let tapped = false;
			const captured: {
				longPressed: {
					id: string;
					kind: string;
				} | null;
			} = {
				longPressed: null,
			};
			const viewModel = {
				accessibilityId: 'grid',
				cards,
				columnCount: 3,
				onCardLongPress: (card: {
					id: string;
					kind: 'album' | 'artist' | 'genre' | 'playlist';
				}) => {
					captured.longPressed = card;
				},
				onCardTap: () => {
					tapped = true;
				},
				resolveArtworkSource: () => null,
			};
			const component = driver.renderComponent(CardGrid, viewModel, undefined);

			const views = elementTypeFind(
				componentGetElements(component),
				IRenderedElementViewClass.View,
			);
			const tile = views.find((v) => v.getAttribute('accessibilityLabel') === 'card-album-42');
			tile?.getAttribute('onTouch')?.(
				touchEventWith({
					state: 0,
				}),
			);
			jasmine.clock().tick(500);
			tile?.getAttribute('onTap')?.(touchEvent);

			expect(captured.longPressed).not.toBeNull();
			expect(captured.longPressed?.id).toBe('album-42');
			expect(captured.longPressed?.kind).toBe('album');
			expect(tapped).toBe(false);
		} finally {
			jasmine.clock().uninstall();
		}
	});

	valdiIt('shows fallback label when no artwork source is resolved', async (driver) => {
		const cards = [
			makeCard('1', 'Title', '2021'),
		];
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((l) => l.getAttribute('value'));
		expect(values).toContain('ALBUM');
	});

	valdiIt('renders an image when artwork source is provided', async (driver) => {
		const cards = [
			makeCard('1'),
		];
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => 'https://example.com/art.jpg',
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const images = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		);
		expect(images.length).toBe(1);
		expect(images[0].getAttribute('src')).toContain('c=album_art_thumb&id=1');
	});

	valdiIt("tints an icon card's icon with the accent", async (driver) => {
		const cards = [
			{
				...makeCard('1'),
				icon: res.shufflelibrary,
			},
		];
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const images = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		);
		expect(images[0].getAttribute('tint')).toBe(theme.colors.active);
	});

	valdiIt('auto-loads more when prefetch trigger scrolls into view', async (driver) => {
		const cards = Array.from(
			{
				length: 30,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		let loadMoreCalls = 0;
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			onLoadMore: () => {
				loadMoreCalls += 1;
			},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const trigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger',
		);
		expect(trigger).toBeDefined();

		trigger?.getAttribute('onVisibilityChanged')?.(true, 0);
		trigger?.getAttribute('onVisibilityChanged')?.(true, 0);

		expect(loadMoreCalls).toBe(1);
	});

	valdiIt('re-arms auto-load when the card set is replaced with a new array', async (driver) => {
		let loadMoreCalls = 0;
		const makeCards = () =>
			Array.from(
				{
					length: 24,
				},
				(_, index) => makeCard(String(index + 1)),
			);
		const renderWith = (cards: ReturnType<typeof makeCards>) =>
			driver.render(() => {
				<CardGrid
					accessibilityId='grid'
					cards={cards}
					columnCount={3}
					onCardTap={() => {}}
					onLoadMore={() => {
						loadMoreCalls += 1;
					}}
					resolveArtworkSource={() => null}
				/>;
			});
		const fireTrigger = (nodes: ReturnType<typeof renderWith>) => {
			const component = nodes[0].component as CardGrid;
			const trigger = elementTypeFind(
				componentGetElements(component),
				IRenderedElementViewClass.View,
			).find((view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger');
			trigger?.getAttribute('onVisibilityChanged')?.(true, 0);
		};

		fireTrigger(renderWith(makeCards()));
		expect(loadMoreCalls).toBe(1);

		// same instance is reconciled, so the de-dupe latch persists across the re-render;
		// a fresh array of the same length must still re-arm the auto-load trigger
		fireTrigger(renderWith(makeCards()));
		expect(loadMoreCalls).toBe(2);
	});

	valdiIt('auto-loads more when the bottom trigger scrolls into view', async (driver) => {
		const cards = Array.from(
			{
				length: 30,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		let loadMoreCalls = 0;
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			onLoadMore: () => {
				loadMoreCalls += 1;
			},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const bottomTrigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger-bottom',
		);
		expect(bottomTrigger).toBeDefined();

		bottomTrigger?.getAttribute('onVisibilityChanged')?.(true, 0);

		expect(loadMoreCalls).toBe(1);
	});

	valdiIt('loads once when both triggers fire for the same card set', async (driver) => {
		const cards = Array.from(
			{
				length: 30,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		let loadMoreCalls = 0;
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			onLoadMore: () => {
				loadMoreCalls += 1;
			},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const topTrigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger',
		);
		const bottomTrigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger-bottom',
		);

		topTrigger?.getAttribute('onVisibilityChanged')?.(true, 0);
		bottomTrigger?.getAttribute('onVisibilityChanged')?.(true, 0);

		expect(loadMoreCalls).toBe(1);
	});

	valdiIt('does not render the bottom trigger when onLoadMore is absent', async (driver) => {
		const cards = Array.from(
			{
				length: 30,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			onCardTap: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const bottomTrigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger-bottom',
		);

		expect(bottomTrigger).toBeUndefined();
	});

	valdiIt('shows loading spinner label while loading next page', async (driver) => {
		const cards = Array.from(
			{
				length: 30,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 3,
			isLoadingMore: true,
			onCardTap: () => {},
			onLoadMore: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((label) => label.getAttribute('value'));
		expect(values).toContain('loading...');
	});

	valdiIt('places prefetch trigger after first row when using 4 columns', async (driver) => {
		const cards = Array.from(
			{
				length: 8,
			},
			(_, index) => makeCard(String(index + 1)),
		);
		const viewModel = {
			accessibilityId: 'grid',
			cards,
			columnCount: 4,
			onCardTap: () => {},
			onLoadMore: () => {},
			resolveArtworkSource: () => null,
		};
		const component = driver.renderComponent(CardGrid, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const triggerIndex = views.findIndex(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger',
		);
		const card4Index = views.findIndex(
			(view) => view.getAttribute('accessibilityLabel') === 'card-4',
		);
		const card5Index = views.findIndex(
			(view) => view.getAttribute('accessibilityLabel') === 'card-5',
		);

		expect(triggerIndex).toBeGreaterThan(card4Index);
		expect(triggerIndex).toBeLessThan(card5Index);
	});
});
