import { realpathSync } from 'node:fs';

export const Platforms = {
	Android: 'Android',
	iOS: 'iOS',
};

export type Platform = (typeof Platforms)[keyof typeof Platforms];

export type FormFactor = 'phone' | 'tablet';

const DEVICE_DEFAULTS: Record<
	FormFactor,
	{
		android: string;
		ios: string;
	}
> = {
	phone: {
		android: 'gsd-api34',
		ios: 'iPhone 17',
	},
	tablet: {
		android: 'gsd-tablet-api34',
		ios: 'iPad Pro 11-inch (M5)',
	},
};

interface DeviceConfig {
	appActivity?: string;
	appPackage?: string;
	automationName: string;
	avd?: string;
	bundleId?: string;
	deviceName: string;
	index: number;
	mjpegServerPort?: number;
	newCommandTimeout: number;
	platformName: Platform;
	platformVersion: string;
	systemPort?: number;
	udid?: string;
	usePreinstalledWDA?: boolean;
	wdaLocalPort?: number;
}

const ANDROID_SYSTEM_PORT_BASE = 8200;
const IOS_WDA_PORT_BASE = 8100;
const IOS_MJPEG_PORT_BASE = 9100;

function parseList(value: string | undefined): Array<string> {
	if (!value) return [];
	return value
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);
}

function parseCount(value: string | undefined): number {
	const parsed = Number.parseInt(value ?? '', 10);
	if (Number.isNaN(parsed) || parsed < 1) return 0;
	return parsed;
}

function getFormFactor(): FormFactor {
	return process.env.E2E_FORM_FACTOR === 'tablet' ? 'tablet' : 'phone';
}

export function getDeviceConfig(device: Platform, index = 0): DeviceConfig {
	switch (device) {
		case Platforms.iOS: {
			const iosDevices = parseList(process.env.E2E_IOS_DEVICE_NAMES);
			const iosUdids = parseList(process.env.E2E_IOS_UDIDS);
			const deviceName =
				iosDevices[index] ?? process.env.E2E_DEVICE_NAME ?? DEVICE_DEFAULTS[getFormFactor()].ios;
			return {
				automationName: 'XCUITest',
				bundleId: process.env.E2E_BUNDLE_ID ?? 'com.tx3stn.atolla',
				deviceName,
				index,
				mjpegServerPort: IOS_MJPEG_PORT_BASE + index,
				newCommandTimeout: 240,
				platformName: 'iOS',
				platformVersion: process.env.E2E_PLATFORM_VERSION ?? '26.5',
				udid: iosUdids[index],
				usePreinstalledWDA: process.env.E2E_IOS_WDA_PREINSTALLED === 'true',
				wdaLocalPort: IOS_WDA_PORT_BASE + index,
			};
		}

		default: {
			const androidDevices = parseList(process.env.E2E_ANDROID_DEVICE_NAMES);
			const androidSerials = parseList(process.env.E2E_ANDROID_SERIALS);
			const serial = androidSerials[index];
			const deviceName =
				androidDevices[index] ??
				process.env.E2E_DEVICE_NAME ??
				DEVICE_DEFAULTS[getFormFactor()].android;
			return {
				automationName: 'UiAutomator2',
				// when targeting a running emulator by serial, don't set avd (avd makes Appium boot one)
				...(serial
					? {}
					: {
							avd: deviceName,
						}),
				deviceName,
				index,
				newCommandTimeout: 240,
				platformName: 'Android',
				platformVersion: process.env.E2E_PLATFORM_VERSION ?? '14',
				systemPort: ANDROID_SYSTEM_PORT_BASE + index,
				...(serial
					? {
							udid: serial,
						}
					: {}),
			};
		}
	}
}

function resolveAppPath(appPath: string | undefined): string | undefined {
	if (!appPath) return undefined;
	try {
		return realpathSync(appPath);
	} catch {
		return appPath;
	}
}

interface CapabilityOptions {
	noReset?: boolean;
}

function buildCapability(
	cfg: DeviceConfig,
	appPath: string | undefined,
	options: CapabilityOptions = {},
) {
	const resolvedPath = resolveAppPath(appPath);
	return {
		...(resolvedPath && {
			'appium:app': resolvedPath,
		}),
		'appium:automationName': cfg.automationName,
		'appium:deviceName': cfg.deviceName,
		...(cfg.mjpegServerPort && {
			'appium:mjpegServerPort': cfg.mjpegServerPort,
		}),
		'appium:platformVersion': cfg.platformVersion,
		platformName: cfg.platformName,
		...(cfg.avd && {
			'appium:avd': cfg.avd,
			'appium:avdLaunchTimeout': 180_000,
		}),
		// Only pin the bundle id when no app binary is supplied (attaching to a pre-installed app).
		// When an .ipa is provided, appium reads the bundle id from it, so the release (com.tx3stn.atolla)
		// and dev (com.tx3stn.atolla.dev) builds both launch — hardcoding one here would try to open the
		// wrong id and fail with "Application info provider returned nil".
		...(!resolvedPath &&
			cfg.bundleId && {
				'appium:bundleId': cfg.bundleId,
			}),
		'appium:fullReset': false,
		'appium:newCommandTimeout': cfg.newCommandTimeout,
		'appium:noReset': options.noReset ?? false,
		...(cfg.systemPort && {
			'appium:systemPort': cfg.systemPort,
		}),
		...(cfg.udid && {
			'appium:udid': cfg.udid,
		}),
		...(cfg.usePreinstalledWDA && {
			'appium:usePreinstalledWDA': true,
		}),
		...(cfg.wdaLocalPort && {
			'appium:wdaLocalPort': cfg.wdaLocalPort,
		}),
		...(cfg.platformName === Platforms.Android && {
			'appium:disableWindowAnimation': true,
			'appium:settings': {
				waitForIdleTimeout: 0,
			},
		}),
		...(cfg.platformName === Platforms.iOS && {
			'appium:reduceMotion': true,
			'appium:settings': {
				animationCoolOffTimeout: 0,
				waitForIdleTimeout: 0,
			},
		}),
	};
}

export function getCapabilities(device: Platform) {
	return [
		buildCapability(getDeviceConfig(device), process.env.E2E_APP_PATH),
	];
}

export function getAttachedCapabilities(device: Platform) {
	return [
		buildCapability(getDeviceConfig(device), undefined, {
			noReset: true,
		}),
	];
}

export function getAndroidCapabilities() {
	const androidDevices = parseList(process.env.E2E_ANDROID_DEVICE_NAMES);
	const androidSerials = parseList(process.env.E2E_ANDROID_SERIALS);
	const androidInstances = parseCount(process.env.E2E_ANDROID_INSTANCES);
	const count = Math.max(androidDevices.length, androidSerials.length, androidInstances, 1);
	return Array.from(
		{
			length: count,
		},
		(_, index) =>
			buildCapability(getDeviceConfig(Platforms.Android, index), process.env.E2E_ANDROID_APP_PATH),
	);
}

export function getIOSCapabilities() {
	const iosDevices = parseList(process.env.E2E_IOS_DEVICE_NAMES);
	const iosUdids = parseList(process.env.E2E_IOS_UDIDS);
	const iosInstances = parseCount(process.env.E2E_IOS_INSTANCES);
	const count = Math.max(iosDevices.length, iosUdids.length, iosInstances, 1);
	return Array.from(
		{
			length: count,
		},
		(_, index) =>
			buildCapability(getDeviceConfig(Platforms.iOS, index), process.env.E2E_IOS_APP_PATH),
	);
}

export function getAllCapabilities() {
	return [
		...getAndroidCapabilities(),
		...getIOSCapabilities(),
	];
}
