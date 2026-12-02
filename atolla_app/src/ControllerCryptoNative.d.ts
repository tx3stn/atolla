import type {
	PairingKeys,
	PairingStart,
	SignedRequest,
} from 'atolla_sync/src/api/ControllerCrypto';

export function finishPairing(
	secret: string,
	sessionId: string,
	initiatorShare: string,
	responderShare: string,
): PairingKeys | undefined;

export function seal(token: string, ad: string, plaintext: string): string;

export function signRequest(
	token: string,
	method: string,
	target: string,
	body: string,
	boot: string,
	timeMs: number,
): SignedRequest;

export function startPairing(
	code: string,
	controllerId: string,
	controllerName: string,
	playerId: string,
): PairingStart;

export function unseal(token: string, ad: string, sealed: string): string | undefined;

export function verifyStaleRefusal(
	token: string,
	boot: string,
	timeMs: number,
	nonce: string,
	mac: string,
): boolean;
