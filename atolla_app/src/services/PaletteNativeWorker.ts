import type { IWorkerService } from 'worker/src/IWorkerService';
import { WorkerServiceEntryPoint, workerService } from 'worker/src/WorkerServiceEntryPoint';
import {
	extractAtollaLogoColorFromCache,
	extractAtollaPaletteFromCache,
} from '../ImageLoaderBootstrap';
import type { LogoColor, Palette } from '../models/Color';

export interface IPaletteNativeWorker {
	extractLogoColor(identity: string): Promise<LogoColor | null>;
	extractPalette(id: string, category: string): Promise<Palette | null>;
}

class PaletteNativeWorkerImpl implements IPaletteNativeWorker {
	extractLogoColor(identity: string): Promise<LogoColor | null> {
		try {
			const color = extractAtollaLogoColorFromCache(identity);
			if (color === 'black' || color === 'white' || color === 'other') {
				return Promise.resolve(color);
			}
			return Promise.resolve(null);
		} catch {
			return Promise.resolve(null);
		}
	}

	extractPalette(id: string, category: string): Promise<Palette | null> {
		try {
			const raw = extractAtollaPaletteFromCache(id, category);
			if (!raw) return Promise.resolve(null);
			const parsed = JSON.parse(raw) as Partial<Palette>;
			if (!parsed.accent?.hex) return Promise.resolve(null);
			return Promise.resolve(parsed as Palette);
		} catch {
			return Promise.resolve(null);
		}
	}
}

@workerService('atolla_palette_native', module)
export class PaletteNativeWorkerEntryPoint extends WorkerServiceEntryPoint<
	IPaletteNativeWorker,
	[]
> {
	start(): IWorkerService<IPaletteNativeWorker> {
		return {
			api: new PaletteNativeWorkerImpl(),
			dispose() {},
		};
	}
}
