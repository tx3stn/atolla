import { describe, expect, it } from 'bun:test';
import type { ControllerCrypto, PairingKeys } from './ControllerCrypto';
import { type PairingClient, pairController } from './ControllerPairing';
import type { PairConfirmRequest, PairRequest, Problem } from './generated';
import type { PlayerAnswer } from './PlayerClient';

const PAIRING = {
	code: '1952 4002',
	controllerId: 'controller-1',
	controllerName: 'Lounge tablet',
	playerId: '4f3c9a1de8b27065',
};

const SESSION_ID = '5a0c3e9f71b24d68a1e7c2b9f4038d56';
const CONTROLLER_SHARE = 'controller-share';
const PLAYER_SHARE = 'player-share';

const KEYS: PairingKeys = {
	initiatorConfirmation: 'controller-confirmation',
	responderConfirmation: 'player-confirmation',
	token: '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d',
};

function answer(status: number, json: unknown): PlayerAnswer<never> {
	return {
		headers: {},
		json: json as never,
		status,
	};
}

function harness(
	started: PlayerAnswer<unknown> = answer(200, {
		share: PLAYER_SHARE,
	}),
	confirmed: PlayerAnswer<unknown> = answer(200, {
		confirmation: KEYS.responderConfirmation,
	}),
) {
	const startedWith: Array<Array<string>> = [];
	const sent: Array<PairRequest | PairConfirmRequest> = [];

	const crypto: ControllerCrypto = {
		finishPairing: (secret, sessionId, initiatorShare, responderShare) =>
			secret === 'secret' &&
			sessionId === SESSION_ID &&
			initiatorShare === CONTROLLER_SHARE &&
			responderShare === PLAYER_SHARE
				? KEYS
				: undefined,
		seal: () => '',
		signRequest: () => ({
			header: '',
			nonce: '',
		}),
		startPairing: (...args) => {
			startedWith.push(args);

			return {
				secret: 'secret',
				sessionId: SESSION_ID,
				share: CONTROLLER_SHARE,
			};
		},
		unseal: () => undefined,
		verifyStaleRefusal: () => false,
	};

	const client: PairingClient = {
		pairConfirm: (body) => {
			sent.push(body);
			return Promise.resolve(confirmed as PlayerAnswer<never>);
		},
		pairStart: (body) => {
			sent.push(body);
			return Promise.resolve(started as PlayerAnswer<never>);
		},
	};

	return {
		client,
		crypto,
		sent,
		startedWith,
	};
}

describe('pairController', () => {
	it('keeps the token once the player proves it used the same code', async () => {
		const { client, crypto, sent } = harness();

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'paired',
			token: KEYS.token,
		});
		expect(sent).toEqual([
			{
				controllerId: PAIRING.controllerId,
				controllerName: PAIRING.controllerName,
				sessionId: SESSION_ID,
				share: CONTROLLER_SHARE,
			},
			{
				confirmation: KEYS.initiatorConfirmation,
				sessionId: SESSION_ID,
			},
		]);
	});

	it('makes its share from the code without the spaces it was typed with', async () => {
		const { client, crypto, startedWith } = harness();

		await pairController(client, crypto, PAIRING);

		expect(startedWith).toEqual([
			[
				'19524002',
				PAIRING.controllerId,
				PAIRING.controllerName,
				PAIRING.playerId,
			],
		]);
	});

	it('throws the token away when the player cannot prove it used the same code', async () => {
		const { client, crypto } = harness(
			undefined,
			answer(200, {
				confirmation: 'someone-else-confirmation',
			}),
		);

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'unverified',
		});
	});

	it('does not confirm with a player whose share it cannot use', async () => {
		const { client, crypto, sent } = harness(
			answer(200, {
				share: CONTROLLER_SHARE,
			}),
		);

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'unverified',
		});
		expect(sent).toHaveLength(1);
	});

	it('does not confirm with a player that answers without a share', async () => {
		const { client, crypto, sent } = harness(answer(200, {}));

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'unverified',
		});
		expect(sent).toHaveLength(1);
	});

	it('passes on a player that refuses to start, without confirming', async () => {
		const closed: Problem = {
			code: 'pairing_closed',
			status: 423,
			title: 'pairing closed',
		};
		const { client, crypto, sent } = harness(answer(423, closed));

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'refused',
			problem: closed,
		});
		expect(sent).toHaveLength(1);
	});

	it('passes on a player that refuses the confirmation', async () => {
		const wrongCode: Problem = {
			code: 'invalid_pairing_code',
			status: 401,
			title: 'invalid pairing code',
		};
		const { client, crypto } = harness(undefined, answer(401, wrongCode));

		expect(await pairController(client, crypto, PAIRING)).toEqual({
			kind: 'refused',
			problem: wrongCode,
		});
	});
});
