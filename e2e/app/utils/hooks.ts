import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { ConnectionPage } from '../pages/ConnectionPage';
import { ConnectivityFabPage } from '../pages/ConnectivityFabPage';
import { FooterPage } from '../pages/Footer';
import { HomePage } from '../pages/HomePage';

// resolved from this file rather than the working directory: a cwd-relative literal silently writes
// to the wrong place if the suite moves or is run from elsewhere
const SCREENSHOT_DIR = fileURLToPath(new URL('../screenshots', import.meta.url));

// the android emulator reaches the host via 10.0.2.2; the iOS simulator shares the host network,
// so localhost works. full http:// is required — a bare host is forced to https by the app.
export function mockServerUrl(): string {
	const isIOS = (browser.capabilities.platformName as string).toLowerCase() === 'ios';
	return isIOS ? 'http://localhost:9090' : 'http://10.0.2.2:9090';
}

export function mockLidarrUrl(): string {
	const isIOS = (browser.capabilities.platformName as string).toLowerCase() === 'ios';
	return isIOS ? 'http://localhost:8686' : 'http://10.0.2.2:8686';
}

export async function connectToServer(serverURL: string): Promise<void> {
	const connectionPage = new ConnectionPage(browser);
	const footer = new FooterPage(browser);
	const connectivityFab = new ConnectivityFabPage(browser);

	await browser.waitUntil(
		async () =>
			(await connectionPage.isVisible()) ||
			(await footer.isVisible()) ||
			(await connectivityFab.isVisible()),
		{
			timeout: 30_000,
			timeoutMsg: 'App did not finish bootstrapping',
		},
	);

	if (!(await connectionPage.isVisible())) {
		await connectivityFab.tap();
	}

	await connectionPage.connectToServer(serverURL);
	await browser.waitUntil(
		async () =>
			(await connectionPage.quickConnectCodeIsVisible()) ||
			(await footer.isVisible()) ||
			(await connectionPage.HTTPWarningModal().isVisible()),
		{
			timeout: 10_000,
			timeoutMsg: 'connect to server failed',
		},
	);

	if (await connectionPage.HTTPWarningModal().isVisible()) {
		console.log('accepting http mode warning');
		await connectionPage.HTTPWarningModal().tapConfirmButton();
		await connectionPage.HTTPWarningModal().waitForDismissed();

		await browser.waitUntil(
			async () => (await connectionPage.quickConnectCodeIsVisible()) || (await footer.isVisible()),
			{
				timeout: 30_000,
				timeoutMsg: 'connect did not progress after accepting http warning',
			},
		);
	}

	if (await connectionPage.quickConnectCodeIsVisible()) {
		console.log('use quick connect code to connect to server');
		await browser.waitUntil(
			async () => {
				return !(await connectionPage.quickConnectCodeIsVisible());
			},
			{
				timeout: 60_000,
				timeoutMsg: 'server connection not established',
			},
		);
	}

	await footer.tapHome();
	await new HomePage(browser).waitForAlbumCards();
}

export async function attachToRunningApp(): Promise<void> {
	const connectionPage = new ConnectionPage(browser);
	const footer = new FooterPage(browser);

	// noReset keeps the signed-in session, which also means the app resumes exactly where the last
	// run left it: scroll positions, pushed views and playback all persist. credentials are on disk,
	// so relaunching resets the UI without costing the session the whole run depends on
	const bundleId = (browser.requestedCapabilities as Record<string, string>)['appium:bundleId'];
	if (bundleId) {
		await browser.terminateApp(bundleId);
		await browser.activateApp(bundleId);
	}

	await browser.waitUntil(
		async () => (await connectionPage.isVisible()) || (await footer.isVisible()),
		{
			timeout: 30_000,
			timeoutMsg: 'App did not finish bootstrapping',
		},
	);

	if (await connectionPage.isVisible()) {
		throw new Error(
			'app is not signed in — connect it to a server on the device before capturing screenshots',
		);
	}

	await footer.tapHome();
	await new HomePage(browser).waitForLoad();
}

export function onCompleteHook(): void {
	const manifest = path.join(SCREENSHOT_DIR, 'manifest.txt');
	try {
		const contents = fs.readFileSync(manifest, 'utf8').trim();
		if (!contents) return;
		console.error('\n--- Failed test screenshots ---');
		for (const line of contents.split('\n')) {
			console.error(`  file://${line}`);
		}
		console.error('------------------------------\n');
		fs.unlinkSync(manifest);
	} catch {
		// no manifest means no failures; nothing to print
	}
}

export async function beforeHook(): Promise<void> {
	const isIOS = (browser.capabilities.platformName as string).toLowerCase() === 'ios';

	// the session already launches the app fresh (noReset clears app data per session),
	// so there's nothing to terminate or relaunch here. On Android the emulator network
	// stack may not be ready right after boot: wait for wifi or data so the app can reach
	// the mock server.
	if (!isIOS) {
		await browser.waitUntil(
			async () => {
				try {
					const connectivity = (await browser.execute('mobile: getConnectivity', {
						services: [
							'wifi',
							'data',
						],
					})) as {
						data?: unknown;
						wifi?: unknown;
					};
					return connectivity.wifi === true || connectivity.data === true;
				} catch {
					return true;
				}
			},
			{
				timeout: 30_000,
				timeoutMsg: 'Network not ready before app launch',
			},
		);
	}

	await connectToServer(mockServerUrl());
}

async function saveFailureScreenshot(subject: unknown): Promise<void> {
	try {
		const screenshot = await browser.takeScreenshot();
		fs.mkdirSync(SCREENSHOT_DIR, {
			recursive: true,
		});
		const title =
			(
				subject as {
					fullTitle?: string;
				}
			).fullTitle ??
			(
				subject as {
					title?: string;
				}
			).title ??
			'unknown';
		const safeName = title.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
		const file = path.join(SCREENSHOT_DIR, `${Date.now()}-${safeName}.png`);
		fs.writeFileSync(file, Buffer.from(screenshot, 'base64'));
		fs.appendFileSync(path.join(SCREENSHOT_DIR, 'manifest.txt'), `${path.resolve(file)}\n`);
	} catch {
		// session may already be broken; screenshot is best-effort
	}
}

let lastSuiteTitle = '';

export function beforeSuiteHook(_suite: { title?: string }): void {}

export function beforeTestHook(test: {
	fullTitle?: string;
	title?: string;
	parent?: string;
}): void {
	const suite = test.parent ?? '';
	if (suite && suite !== lastSuiteTitle) {
		lastSuiteTitle = suite;
		console.log(chalk.bold.green(`󰙨 ${suite}`));
	}

	console.log(`${chalk.blue(' ')} ${test.title ?? 'unknown'}`);
}

export async function afterTestHook(
	test: unknown,
	_context: unknown,
	{
		error,
	}: {
		error?: Error;
	},
): Promise<void> {
	if (error) await saveFailureScreenshot(test);
}

export async function afterHookHook(
	hook: unknown,
	_context: unknown,
	{
		error,
	}: {
		error?: Error;
	},
): Promise<void> {
	if (error) await saveFailureScreenshot(hook);
}
