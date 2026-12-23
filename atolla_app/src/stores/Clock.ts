export class Clock {
	private readonly listeners = new Set<() => void>();
	private date: Date | null = null;

	constructor(private readonly now: () => Date = () => new Date()) {}

	realToday(): Date {
		return this.now();
	}

	resetToToday(): void {
		this.date = null;
		this.notify();
	}

	setDate(date: Date): void {
		this.date = date;
		this.notify();
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	today(): Date {
		return this.date ?? this.realToday();
	}

	private notify(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}
}
