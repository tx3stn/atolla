export interface PairingKeys {
	initiatorConfirmation: string;
	responderConfirmation: string;
	token: string;
}

export interface PairingStart {
	secret: string;
	sessionId: string;
	share: string;
}

export interface SignedRequest {
	header: string;
	nonce: string;
}

export interface ControllerCrypto {
	finishPairing(
		secret: string,
		sessionId: string,
		initiatorShare: string,
		responderShare: string,
	): PairingKeys | undefined;
	seal(token: string, ad: string, plaintext: string): string;
	signRequest(
		token: string,
		method: string,
		target: string,
		body: string,
		boot: string,
		timeMs: number,
	): SignedRequest;
	startPairing(
		code: string,
		controllerId: string,
		controllerName: string,
		playerId: string,
	): PairingStart;
	unseal(token: string, ad: string, sealed: string): string | undefined;
	verifyStaleRefusal(
		token: string,
		boot: string,
		timeMs: number,
		nonce: string,
		mac: string,
	): boolean;
}
