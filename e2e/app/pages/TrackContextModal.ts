import { BasePage } from './Base';

export class TrackContextMenu extends BasePage {
	private readonly root = 'track-context-menu';
	private readonly addToQueue = 'track-context-add-to-queue';
	private readonly addToUpNext = 'track-context-add-to-up-next';
	private readonly playNext = 'track-context-play-next';
	private readonly lyrics = 'track-context-lyrics';
	private readonly artistLogo = 'track-context-artist-logo';
	private readonly artistLogoText = 'track-context-artist-logo-text';
	private readonly trackPreview = 'track-context-track';
	private readonly backdrop = 'track-context-backdrop';
	private readonly trackTitlePrefix = 'track-title-';

	async waitForVisible(): Promise<void> {
		await this.elementByID(this.root).waitForDisplayed({
			timeoutMsg: 'Track context menu not visible',
		});
	}

	async isDisplayed(): Promise<boolean> {
		return await this.elementByID(this.root).isDisplayed();
	}

	async dismissIfVisible(): Promise<void> {
		if (!(await this.elementByID(this.root).isExisting())) return;
		await this.tapBackdrop();
		await this.waitForHidden();
	}

	async waitForHidden(timeout = 10_000): Promise<void> {
		await this.driver.waitUntil(async () => !(await this.elementByID(this.root).isExisting()), {
			timeout,
			timeoutMsg: 'Track context menu did not dismiss',
		});
	}

	async tapAddToQueue(): Promise<void> {
		const button = this.elementByID(this.addToQueue);
		await button.waitForDisplayed({
			timeoutMsg: 'Add to queue button not visible',
		});
		await button.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapAddToUpNext(): Promise<void> {
		const button = this.elementByID(this.addToUpNext);
		await button.waitForDisplayed({
			timeoutMsg: 'Add to up next button not visible',
		});
		await button.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapPlayNext(): Promise<void> {
		const button = this.elementByID(this.playNext);
		await button.waitForDisplayed({
			timeoutMsg: 'Play next button not visible',
		});
		await button.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapLyrics(): Promise<void> {
		const button = this.elementByID(this.lyrics);
		await button.waitForDisplayed({
			timeoutMsg: 'Lyrics button not visible',
		});
		await button.click();
	}

	async getTrackTitle(): Promise<string> {
		const menu = this.elementByID(this.root);
		const els = await this.allByAccessibilityPrefixWithin(menu, this.trackTitlePrefix);
		if (els.length === 0) throw new Error('No track title found in context menu');
		return els[0].getText();
	}

	// in the test environment artist logos have no image, so the name renders as the logo fallback text
	async getArtistName(): Promise<string> {
		const el = this.elementByID(this.artistLogoText);
		await el.waitForExist({
			timeoutMsg: 'Timed out waiting for context menu artist name',
		});
		return (await el.getText()) ?? '';
	}

	async tapArtist(): Promise<void> {
		const el = await this.waitForVisibleElementByID(
			this.artistLogo,
			'Artist logo not visible in context menu',
		);
		await el.click();
	}

	async tapAlbumRow(): Promise<void> {
		const el = await this.waitForVisibleElementByID(
			this.trackPreview,
			'Track preview not visible in context menu',
		);
		await el.click();
	}

	private async waitForVisibleElementByID(
		id: string,
		timeoutMsg: string,
	): Promise<WebdriverIO.Element> {
		const attempts = 3;
		const timeoutPerAttemptMs = 2_000;
		const selector = `~${id}`;

		for (let attempt = 1; attempt <= attempts; attempt += 1) {
			try {
				let visibleElement: WebdriverIO.Element | undefined;
				await this.driver.waitUntil(
					async () => {
						for await (const element of this.driver.$$(selector)) {
							if (await element.isDisplayed()) {
								visibleElement = element;
								return true;
							}
						}

						return false;
					},
					{
						timeout: timeoutPerAttemptMs,
						timeoutMsg,
					},
				);

				if (visibleElement) {
					return visibleElement;
				}
			} catch {
				// retry to account for flaky rendering timing during parallel runs
			}

			if (attempt < attempts) {
				await this.driver.pause(250);
			}
		}

		throw new Error(timeoutMsg);
	}

	async tapBackdrop(): Promise<void> {
		const backdrop = this.elementByID(this.backdrop);
		await backdrop.waitForDisplayed({
			timeoutMsg: 'Track context backdrop not visible',
		});

		if (this.isIOS()) {
			await backdrop.click();
			return;
		}

		const rect = {
			...(await backdrop.getLocation()),
			...(await backdrop.getSize()),
		};
		await this.driver.performActions([
			{
				actions: [
					{
						duration: 0,
						type: 'pointerMove',
						x: Math.floor(rect.x + rect.width / 2),
						y: Math.floor(rect.y + 10),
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
						button: 0,
						type: 'pointerUp',
					},
				],
				id: 'tap-backdrop',
				parameters: {
					pointerType: 'touch',
				},
				type: 'pointer',
			},
		]);
		await this.driver.releaseActions();
	}
}
