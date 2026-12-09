export const INSTALL_RESULT = {
	digestMismatch: 1,
	failed: 4,
	installed: 0,
	permissionDenied: 2,
	wontRun: 3,
} as const;

export interface Updater {
	executablePath: () => string;
	install: (path: string, release: Uint8Array, digest: string, version: string) => number;
	platform: () => string;
}
