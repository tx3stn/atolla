import { isErrorConst } from 'atolla_core/src/utils/Errors';
import type { HttpResponse, HttpTransport, PendingRequest } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type {
	Listen,
	ListenBrainzError,
	SubmitListensRequest,
	SubmitListensResponse,
	ValidateTokenResponse,
} from './generated';

export class AtollaStatsClient {
	constructor(
		private readonly transport: HttpTransport,
		private readonly baseUrl: string,
		private readonly token: string,
	) {}

	async submitListen(listen: Listen): Promise<void> {
		const body: SubmitListensRequest = {
			listen_type: 'single',
			payload: [
				listen,
			],
		};
		const answer = await this.request<SubmitListensResponse>(() =>
			this.transport.post(
				`${this.baseUrl}/listenbrainz/1/submit-listens`,
				new TextEncoder().encode(JSON.stringify(body)),
				{
					Accept: 'application/json',
					Authorization: `Token ${this.token}`,
					'Content-Type': 'application/json',
				},
			),
		);

		if (answer?.status !== 'ok') {
			throw IntegrationErrors.WRONG_SERVICE;
		}
	}

	validateToken(): Promise<ValidateTokenResponse> {
		return this.request<ValidateTokenResponse>(() =>
			this.transport.get(`${this.baseUrl}/listenbrainz/1/validate-token`, {
				Accept: 'application/json',
				Authorization: `Token ${this.token}`,
			}),
		);
	}

	private async request<T>(send: () => PendingRequest<HttpResponse>): Promise<T> {
		let response: HttpResponse;
		try {
			response = await send();
		} catch (error) {
			if (isErrorConst(error)) {
				throw error;
			}

			throw IntegrationErrors.UNREACHABLE.withDetail(String(error));
		}

		if (response.statusCode === 400) {
			const rejection = readJson<Partial<ListenBrainzError> | null>(response.body);
			if (typeof rejection?.error === 'string') {
				throw IntegrationErrors.REJECTED.withDetail(rejection.error);
			}
		}

		if (response.statusCode === 401) {
			throw IntegrationErrors.UNAUTHORIZED;
		}

		if (response.statusCode < 200 || response.statusCode >= 300) {
			throw IntegrationErrors.REQUEST_FAILED.withDetail(String(response.statusCode));
		}

		const answer = readJson<T>(response.body);
		if (answer === undefined) {
			throw IntegrationErrors.WRONG_SERVICE;
		}

		return answer;
	}
}

function readJson<T>(body: Uint8Array | undefined): T | undefined {
	try {
		return JSON.parse(new TextDecoder().decode(body)) as T;
	} catch {
		return undefined;
	}
}
