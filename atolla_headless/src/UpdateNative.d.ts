export function atollaUpdateExecutablePath(): string;

export function atollaUpdateInstall(
	path: string,
	release: Uint8Array,
	digest: string,
	version: string,
): number;

export function atollaUpdatePlatform(): string;
