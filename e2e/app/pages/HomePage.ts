import { BasePage } from './Base';

export class HomePage extends BasePage {
	private readonly root = 'home';
	private readonly recentlyAddedGrid = 'home-recently-added-grid';
	private readonly albumCardPrefix = 'card-album-';
	private readonly shuffleLibraryMix = 'card-mix-shuffle-library';
	private readonly pinnedGrid = 'home-pinned-grid';
	private readonly upcomingAlbumPrefix = 'card-detail-lidarr-';
	private readonly upcomingReleaseDayPrefix = 'detail-card-line-one-lidarr-';

	isDisplayed(): Promise<boolean> {
		return this.elementByID(this.recentlyAddedGrid).isDisplayed();
	}

	// recently added is the third section down, so on a library with pinned items it sits outside
	// the accessibility tree: the scroll root is the only part of the tab always reachable
	async waitForLoad(): Promise<void> {
		await this.elementByID(this.root).waitForDisplayed({
			timeoutMsg: 'Timed out waiting for home view',
		});
	}

	async waitForAlbumCards(): Promise<void> {
		await this.waitForVisibleAccessibilityPrefix(this.albumCardPrefix);
	}

	async tapFirstVisibleAlbumCard(): Promise<void> {
		await this.tapFirstVisibleByAccessibilityPrefix(this.albumCardPrefix);
	}

	// the on this day rows are anniversary albums, rendered by CardDetailList rather than the
	// CardGrid the rest of the tab uses, so they carry a card-detail- id. there is no waiting on
	// the list itself: CardDetailList gives its container an accessibilityLabel but no
	// accessibilityId, so it isn't addressable by id at all
	async tapOnThisDayAlbumByID(albumId: string): Promise<void> {
		const row = this.elementByID(`card-detail-${albumId}`);
		await row.waitForDisplayed({
			timeoutMsg: `Timed out waiting for on this day album: card-detail-${albumId}`,
		});
		await row.click();
	}

	async isUpcomingAlbumDisplayed(lidarrId: string): Promise<boolean> {
		const card = await this.creepIntoTappableArea(`${this.upcomingAlbumPrefix}${lidarrId}`, 20);
		return card.isDisplayed();
	}

	async upcomingReleaseDay(lidarrId: string): Promise<string> {
		await this.creepIntoTappableArea(`${this.upcomingAlbumPrefix}${lidarrId}`, 20);
		const id = `${this.upcomingReleaseDayPrefix}${lidarrId}`;
		const releaseDay = await this.elementByIDWithValue(id);
		await releaseDay.waitForExist({
			timeoutMsg: `Timed out waiting for release day: ${id}`,
		});
		return this.readElementText(releaseDay, this.upcomingReleaseDayPrefix);
	}

	async longPressFirstVisibleAlbumCard(): Promise<void> {
		await this.longPressFirstVisibleByAccessibilityPrefix(this.albumCardPrefix);
	}

	async waitForPinnedCards(): Promise<void> {
		await this.elementByID(this.pinnedGrid).waitForExist({
			timeoutMsg: 'Timed out waiting for home pinned grid',
		});
	}

	// reads each known card's own screen position rather than enumerating the grid's children,
	// since CardGrid's native layout doesn't expose cards as XPath descendants of its container id
	async pinnedCardOrder(ids: Array<string>): Promise<Array<string>> {
		const positioned = await Promise.all(
			ids.map(async (id) => {
				const location = await this.elementByID(`card-${id}`).getLocation();
				return {
					id,
					location,
				};
			}),
		);
		return positioned
			.sort((a, b) => a.location.y - b.location.y || a.location.x - b.location.x)
			.map((entry) => `card-${entry.id}`);
	}

	async longPressPinnedCardByID(id: string): Promise<void> {
		const element = await this.scrollUntilDisplayed(`card-${id}`);
		await this.longPressElement(element);
	}

	async waitForNoPinnedCards(): Promise<void> {
		await this.driver.waitUntil(
			async () => !(await this.elementByID(this.pinnedGrid).isExisting()),
			{
				timeoutMsg: 'Pinned grid did not disappear after unpinning everything',
			},
		);
	}

	// the mixes grid sits at the bottom of the home view, so scroll down until the card is on screen
	async tapShuffleLibraryMix(): Promise<void> {
		for (let attempt = 0; attempt < 8; attempt += 1) {
			const card = this.elementByID(this.shuffleLibraryMix);
			if ((await card.isExisting()) && (await card.isDisplayed().catch(() => false))) {
				await card.click();
				await this.dismissPermissionDialogIfPresent();

				return;
			}
			await this.swipeUp(`home-scroll-${attempt}`);
		}
		throw new Error('Timed out finding shuffle library mix card');
	}

	private async swipeUp(id: string): Promise<void> {
		const rect = await this.driver.getWindowRect();
		const x = Math.floor(rect.width * 0.5);
		await this.driver.performActions([
			{
				actions: [
					{
						duration: 0,
						type: 'pointerMove',
						x,
						y: Math.floor(rect.height * 0.75),
					},
					{
						button: 0,
						type: 'pointerDown',
					},
					{
						duration: 40,
						type: 'pause',
					},
					{
						duration: 260,
						type: 'pointerMove',
						x,
						y: Math.floor(rect.height * 0.3),
					},
					{
						button: 0,
						type: 'pointerUp',
					},
				],
				id,
				parameters: {
					pointerType: 'touch',
				},
				type: 'pointer',
			},
		]);
		await this.driver.releaseActions();
	}

	async pullToRefresh(): Promise<void> {
		const { width, height } = await this.driver.getWindowSize();
		const x = Math.round(width * 0.5);
		const startY = Math.round(height * 0.25);
		const endY = Math.round(height * 0.55);
		await this.driver.performActions([
			{
				actions: [
					{
						duration: 0,
						type: 'pointerMove',
						x,
						y: startY,
					},
					{
						button: 0,
						type: 'pointerDown',
					},
					{
						duration: 50,
						type: 'pause',
					},
					{
						duration: 300,
						type: 'pointerMove',
						x,
						y: endY,
					},
					{
						button: 0,
						type: 'pointerUp',
					},
				],
				id: 'pull-to-refresh-finger',
				parameters: {
					pointerType: 'touch',
				},
				type: 'pointer',
			},
		]);
		await this.driver.releaseActions();
	}
}
