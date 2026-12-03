import type { ControllerCrypto } from './ControllerCrypto';
import type { Problem } from './generated';
import type { PlayerAnswer } from './PlayerClient';
import type { PendingRequest } from './Transport';

export interface PairRequest {
	controllerId: string;
	controllerName: string;
	sessionId: string;
	share: string;
}

export interface PairStarted {
	share: string;
}

export interface PairConfirmRequest {
	confirmation: string;
	sessionId: string;
}

export interface PairConfirmed {
	confirmation: string;
}

export interface PairingClient {
	pairConfirm(body: PairConfirmRequest): PendingRequest<PlayerAnswer<PairConfirmed | Problem>>;
	pairStart(body: PairRequest): PendingRequest<PlayerAnswer<PairStarted | Problem>>;
}

export interface Pairing {
	code: string;
	controllerId: string;
	controllerName: string;
	playerId: string;
}

export type PairingOutcome =
	| { kind: 'paired'; token: string }
	| { kind: 'refused'; problem: Partial<Problem> }
	| { kind: 'unverified' };

export async function pairController(
	client: PairingClient,
	crypto: ControllerCrypto,
	pairing: Pairing,
): Promise<PairingOutcome> {
	const { controllerId, controllerName, playerId } = pairing;
	const code = pairing.code.replace(/\s/g, '');
	const started = crypto.startPairing(code, controllerId, controllerName, playerId);

	const startAnswer = await client.pairStart({
		controllerId,
		controllerName,
		sessionId: started.sessionId,
		share: started.share,
	});
	if (startAnswer.status !== 200) {
		return { kind: 'refused', problem: startAnswer.json as Partial<Problem> };
	}

	const { share } = startAnswer.json as Partial<PairStarted>;
	const keys =
		typeof share === 'string'
			? crypto.finishPairing(started.secret, started.sessionId, started.share, share)
			: undefined;
	if (keys === undefined) {
		return { kind: 'unverified' };
	}

	const confirmAnswer = await client.pairConfirm({
		confirmation: keys.initiatorConfirmation,
		sessionId: started.sessionId,
	});
	if (confirmAnswer.status !== 200) {
		return { kind: 'refused', problem: confirmAnswer.json as Partial<Problem> };
	}

	const { confirmation } = confirmAnswer.json as Partial<PairConfirmed>;
	if (confirmation !== keys.responderConfirmation) {
		return { kind: 'unverified' };
	}

	return { kind: 'paired', token: keys.token };
}
