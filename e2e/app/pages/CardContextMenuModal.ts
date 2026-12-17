import { BasePage } from './Base';

export class CardContextMenu extends BasePage {
	private readonly root = 'card-context-menu';
	private readonly backdrop = 'card-context-backdrop';
	private readonly play = 'card-context-play';
	private readonly playNext = 'card-context-play-next';
	private readonly addToQueue = 'card-context-add-to-queue';
	private readonly addToUpNext = 'card-context-add-to-up-next';
	private readonly shuffle = 'card-context-shuffle';
	private readonly album = 'card-context-menu-album';
	private readonly artistLogo = 'artist-logo';
	private readonly pin = 'card-context-pin';

	async waitForVisible(): Promise<void> {
		await this.elementByID(this.root).waitForDisplayed({
			timeoutMsg: 'Card context menu not visible',
		});
	}

	async waitForHidden(): Promise<void> {
		await this.driver.waitUntil(async () => !(await this.elementByID(this.root).isExisting()), {
			timeoutMsg: 'Card context menu did not dismiss',
		});
	}

	async tapAlbumRow(): Promise<void> {
		const rows = await this.allByAccessibilityPrefixWithin(this.elementByID(this.root), this.album);
		if (rows.length === 0) throw new Error('No track row found in card context menu');
		await rows[0].click();
	}

	async tapArtist(): Promise<void> {
		const el = this.elementByID(this.artistLogo);
		await el.waitForDisplayed({
			timeoutMsg: 'Artist logo not visible in context menu',
		});
		await el.click();
	}

	async tapBackdrop(): Promise<void> {
		const backdrop = this.elementByID(this.backdrop);
		await backdrop.waitForDisplayed({
			timeoutMsg: 'Card context backdrop not visible',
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

	async tapPlay(): Promise<void> {
		const el = this.elementByID(this.play);
		await el.waitForDisplayed({
			timeoutMsg: 'Play button not visible',
		});
		await el.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapPlayNext(): Promise<void> {
		const el = this.elementByID(this.playNext);
		await el.waitForDisplayed({
			timeoutMsg: 'Play next button not visible',
		});
		await el.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapAddToQueue(): Promise<void> {
		const el = this.elementByID(this.addToQueue);
		await el.waitForDisplayed({
			timeoutMsg: 'Add to queue button not visible',
		});
		await el.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapAddToUpNext(): Promise<void> {
		const el = this.elementByID(this.addToUpNext);
		await el.waitForDisplayed({
			timeoutMsg: 'Add to up next button not visible',
		});
		await el.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapShuffle(): Promise<void> {
		const el = this.elementByID(this.shuffle);
		await el.waitForDisplayed({
			timeoutMsg: 'Shuffle button not visible',
		});
		await el.click();
		await this.dismissPermissionDialogIfPresent();
	}

	async tapPin(): Promise<void> {
		const el = this.elementByID(this.pin);
		await el.waitForDisplayed({
			timeoutMsg: 'Pin/unpin button not visible',
		});
		await el.click();
	}
}
