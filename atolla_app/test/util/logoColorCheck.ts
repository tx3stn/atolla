import type { LogoColor } from 'atolla_app/src/models/Color';
import { LogoColorCheckService } from 'atolla_app/src/services/LogoColorCheckService';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';

export function makeTestLogoColorCheckService(
	colors: Record<string, LogoColor> = {},
): LogoColorCheckService {
	return new LogoColorCheckService(new InMemoryKeyValueStore(), (identity) =>
		Promise.resolve(colors[identity] ?? null),
	);
}

export function makeDeferredLogoColorCheckService(): {
	resolveColor: (color: LogoColor) => void;
	service: LogoColorCheckService;
} {
	let resolveColor: (color: LogoColor) => void = () => {};
	const service = new LogoColorCheckService(
		new InMemoryKeyValueStore(),
		() =>
			new Promise<LogoColor>((resolve) => {
				resolveColor = resolve;
			}),
	);
	return {
		resolveColor: (color) => resolveColor(color),
		service,
	};
}
