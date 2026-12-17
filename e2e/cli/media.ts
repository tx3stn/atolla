import type { CacheWindow, Problem } from 'atolla_sync/src/api/generated';
import { controllerCrypto, signBytes } from './controller-crypto';

const UNKNOWN_BOOT = '0'.repeat(32);

function put(
	baseUrl: string,
	path: string,
	body: Uint8Array<ArrayBuffer>,
	contentType: string,
	signature: string,
): Promise<Response> {
	return fetch(`${baseUrl}${path}`, {
		body,
		headers: {
			'Atolla-Signature': signature,
			'Content-Type': contentType,
		},
		method: 'PUT',
	});
}

async function signedPut(
	baseUrl: string,
	token: string,
	path: string,
	body: Uint8Array<ArrayBuffer>,
	contentType: string,
): Promise<Response> {
	const first = signBytes(token, 'PUT', path, body, UNKNOWN_BOOT, 0);
	const refused = await put(baseUrl, path, body, contentType, first.header);
	if (refused.status !== 401) {
		return refused;
	}

	const problem = (await refused.clone().json()) as Problem;
	if (
		problem.code !== 'stale_request' ||
		problem.boot === undefined ||
		problem.mac === undefined ||
		problem.time === undefined ||
		!controllerCrypto.verifyStaleRefusal(
			token,
			problem.boot,
			problem.time,
			first.nonce,
			problem.mac,
		)
	) {
		return refused;
	}

	const second = signBytes(token, 'PUT', path, body, problem.boot, problem.time);

	return put(baseUrl, path, body, contentType, second.header);
}

export function putCacheWindow(
	baseUrl: string,
	token: string,
	window: CacheWindow,
): Promise<Response> {
	const body = new TextEncoder().encode(JSON.stringify(window));

	return signedPut(baseUrl, token, '/media', body, 'application/json');
}

export function putMedia(
	baseUrl: string,
	token: string,
	trackId: string,
	bytes: Uint8Array<ArrayBuffer>,
): Promise<Response> {
	return signedPut(baseUrl, token, `/media/${trackId}`, bytes, 'application/octet-stream');
}
