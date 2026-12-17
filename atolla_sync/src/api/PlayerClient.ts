import type { ControllerCrypto } from './ControllerCrypto';
import type {
	ApiVersion,
	CacheWindow,
	CacheWindowHeld,
	Command,
	CommandAccepted,
	Hello,
	MediaServer,
	MediaServerAccepted,
	PairConfirmed,
	PairConfirmRequest,
	PairRequest,
	PairStarted,
	Problem,
	Sealed,
	StateSnapshot,
	StreamKeyAnswer,
} from './generated';
import type { SpeakerSigner } from './SpeakerSigner';
import type { HttpHeaders, HttpResponse, HttpTransport, PendingRequest } from './Transport';

export const ANSWER_NOT_OPENED = 'answer could not be opened';

export const REQUEST_CANCELLED = 'request cancelled';

const SIGNATURE_HEADER = 'Atolla-Signature';

type SignedMethod = 'GET' | 'POST' | 'PUT';

interface SignedResponse {
	nonce: string;
	response: HttpResponse;
}

function decode(body?: Uint8Array): unknown {
	if (body === undefined || body.length === 0) {
		return undefined;
	}

	return JSON.parse(new TextDecoder().decode(body));
}

export interface PlayerAnswer<T> {
	headers: HttpHeaders;
	json: T;
	status: number;
}

export class PlayerClient {
	constructor(
		private readonly baseUrl: string,
		private readonly transport: HttpTransport,
		private readonly signer: SpeakerSigner,
		private readonly crypto: ControllerCrypto,
		private readonly apiVersion?: ApiVersion,
	) {
		this.baseUrl = baseUrl.replace(/\/+$/, '');
	}

	command(token: string, body: Command): PendingRequest<PlayerAnswer<CommandAccepted | Problem>> {
		const sealed: Sealed = {
			sealed: this.crypto.seal(token, 'POST /command', JSON.stringify(body)),
		};

		return this.signed('POST', '/command', token, JSON.stringify(sealed));
	}

	driver(token: string): PendingRequest<PlayerAnswer<Problem | undefined>> {
		return this.signed('PUT', '/driver', token);
	}

	hello(): PendingRequest<PlayerAnswer<Hello | Problem>> {
		const request = this.transport.get(this.url('/hello'));

		return this.settled(request, () => request.cancel?.());
	}

	media(token: string, body: CacheWindow): PendingRequest<PlayerAnswer<CacheWindowHeld | Problem>> {
		return this.signed('PUT', '/media', token, JSON.stringify(body));
	}

	mediaServer(
		token: string,
		body: MediaServer,
	): PendingRequest<PlayerAnswer<MediaServerAccepted | Problem>> {
		const sealed: Sealed = {
			sealed: this.crypto.seal(token, 'PUT /media-server', JSON.stringify(body)),
		};

		return this.signed('PUT', '/media-server', token, JSON.stringify(sealed));
	}

	pairConfirm(body: PairConfirmRequest): PendingRequest<PlayerAnswer<PairConfirmed | Problem>> {
		return this.unsignedPost('/pair/confirm', JSON.stringify(body));
	}

	pairStart(body: PairRequest): PendingRequest<PlayerAnswer<PairStarted | Problem>> {
		return this.unsignedPost('/pair', JSON.stringify(body));
	}

	// A 304 carries no body, so the snapshot is absent when the long poll ran out.
	state(
		token: string,
		since?: number,
	): PendingRequest<PlayerAnswer<StateSnapshot | Problem | undefined>> {
		const path = since === undefined ? '/state' : `/state?since=${since}`;

		return this.signed('GET', path, token);
	}

	streamKey(token: string): PendingRequest<PlayerAnswer<StreamKeyAnswer | Problem>> {
		const { answered, cancel } = this.exchange('GET', '/stream-key', token);
		const opened = answered.then(({ nonce, response }) =>
			this.opened(token, `GET /stream-key ${nonce}`, response),
		);

		return this.settled(opened, cancel);
	}

	private adoptedStaleRefusal(token: string, nonce: string, response: HttpResponse): boolean {
		if (response.statusCode !== 401) {
			return false;
		}

		const problem = decode(response.body) as Problem | undefined;
		if (
			problem?.code !== 'stale_request' ||
			problem.boot === undefined ||
			problem.mac === undefined ||
			problem.time === undefined
		) {
			return false;
		}

		return this.signer.adoptStaleRefusal(
			this.baseUrl,
			token,
			nonce,
			problem.boot,
			problem.time,
			problem.mac,
		);
	}

	private exchange(
		method: SignedMethod,
		path: string,
		token: string,
		body?: string,
	): {
		answered: Promise<SignedResponse>;
		cancel: () => void;
	} {
		let inFlight: PendingRequest<HttpResponse> | undefined;
		let cancelled = false;

		const attempt = (): Promise<SignedResponse> => {
			const signature = this.signer.sign(this.baseUrl, token, method, path, body ?? '');
			const headers = this.headers();
			headers[SIGNATURE_HEADER] = signature.header;
			if (body !== undefined) {
				headers['Content-Type'] = 'application/json';
			}

			inFlight = this.send(method, path, body, headers);

			return Promise.resolve(inFlight).then((response) => ({
				nonce: signature.nonce,
				response,
			}));
		};

		const answered = attempt().then((first) => {
			if (cancelled || !this.adoptedStaleRefusal(token, first.nonce, first.response)) {
				return first;
			}

			return attempt();
		});

		const cancel = () => {
			cancelled = true;
			inFlight?.cancel?.();
		};

		return {
			answered,
			cancel,
		};
	}

	private headers(): HttpHeaders {
		const headers: HttpHeaders = {};

		if (this.apiVersion !== undefined) {
			headers['Atolla-API-Version'] = String(this.apiVersion);
		}

		return headers;
	}

	private opened(token: string, ad: string, response: HttpResponse): HttpResponse {
		if (response.statusCode !== 200) {
			return response;
		}

		const { sealed } = decode(response.body) as Partial<Sealed>;
		const plaintext =
			typeof sealed === 'string' ? this.crypto.unseal(token, ad, sealed) : undefined;
		if (plaintext === undefined) {
			throw new Error(ANSWER_NOT_OPENED);
		}

		return {
			...response,
			body: new TextEncoder().encode(plaintext),
		};
	}

	private send(
		method: SignedMethod,
		path: string,
		body: string | undefined,
		headers: HttpHeaders,
	): PendingRequest<HttpResponse> {
		const url = this.url(path);

		if (method === 'GET') {
			return this.transport.get(url, headers);
		}

		const bytes = new TextEncoder().encode(body ?? '');

		return method === 'POST'
			? this.transport.post(url, bytes, headers)
			: this.transport.put(url, bytes, headers);
	}

	private settled<T>(
		answered: PromiseLike<HttpResponse>,
		cancelInFlight: () => void,
	): PendingRequest<PlayerAnswer<T>> {
		let cancel = (): void => {};

		const cancelled = new Promise<never>((_resolve, reject) => {
			// cancel last so a throw from it cannot skip the reject
			cancel = () => {
				reject(new Error(REQUEST_CANCELLED));
				cancelInFlight();
			};
		});

		const answer = Promise.resolve(answered).then((response) => ({
			headers: response.headers,
			json: decode(response.body) as T,
			status: response.statusCode,
		}));

		const raced = Promise.race([
			answer,
			cancelled,
		]);
		raced.catch(() => {});

		return Object.assign(raced, {
			cancel,
		});
	}

	private signed<T>(
		method: SignedMethod,
		path: string,
		token: string,
		body?: string,
	): PendingRequest<PlayerAnswer<T>> {
		const { answered, cancel } = this.exchange(method, path, token, body);

		return this.settled(
			answered.then(({ response }) => response),
			cancel,
		);
	}

	private unsignedPost<T>(path: string, body: string): PendingRequest<PlayerAnswer<T>> {
		const headers = this.headers();
		headers['Content-Type'] = 'application/json';

		const request = this.transport.post(this.url(path), new TextEncoder().encode(body), headers);

		return this.settled(request, () => request.cancel?.());
	}

	private url(path: string): string {
		return `${this.baseUrl}${path}`;
	}
}
