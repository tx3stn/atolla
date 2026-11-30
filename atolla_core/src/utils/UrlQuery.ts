export class UrlQuery {
	readonly path: string;
	private params: Array<string>;

	constructor(url: string) {
		const queryStart = url.indexOf('?');
		if (queryStart < 0) {
			this.path = url;
			this.params = [];
			return;
		}
		const query = url.slice(queryStart + 1);
		this.path = url.slice(0, queryStart);
		this.params = query ? query.split('&') : [];
	}

	delete(name: string): void {
		this.params = this.params.filter((param) => paramName(param) !== name);
	}

	get(name: string): string | null {
		const param = this.params.find((candidate) => paramName(candidate) === name);
		if (param === undefined) {
			return null;
		}
		const value = param.slice(name.length + 1);
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	}

	has(name: string): boolean {
		return this.params.some((param) => paramName(param) === name);
	}

	set(name: string, value: string): void {
		const param = `${name}=${encodeURIComponent(value)}`;
		const index = this.params.findIndex((candidate) => paramName(candidate) === name);
		if (index < 0) {
			this.params.push(param);
		} else {
			this.params[index] = param;
		}
	}

	toString(): string {
		return this.params.length > 0 ? `${this.path}?${this.params.join('&')}` : this.path;
	}
}

function paramName(param: string): string {
	return param.split('=', 1)[0];
}
