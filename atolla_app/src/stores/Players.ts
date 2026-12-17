import { getLogger } from 'atolla_core/src/services/Logger';
import { InMemoryKeyValueStore, type KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { InternalError } from 'atolla_core/src/utils/Errors';
import type { ControllerCrypto } from 'atolla_sync/src/api/ControllerCrypto';
import { pairController } from 'atolla_sync/src/api/ControllerPairing';
import type {
	Driver,
	Hello,
	MediaServer,
	MemberSource,
	Problem,
	StateSnapshot,
} from 'atolla_sync/src/api/generated';
import type { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	type PlayerSection,
	PlayerStates,
	PlayerTiers,
	type ProbedPlayer,
} from '../models/Player';
import type { NetworkTransport } from '../services/NetworkStatus';
import { normalizeAddress } from '../services/PlayerAddress';
import { PlayerErrors } from '../services/PlayerErrors';

const log = getLogger('players');

export const PLAYERS_KEY = 'players';
export const PLAYERS_ORDER_KEY = 'players_order';
export const THIS_DEVICE_ID = 'this-device';

const STATUS_RETRY_MS = 5_000;

interface PersistedPlayer {
	baseUrl: string;
	enabled: boolean;
	icon: string | null;
	id: string;
	name: string;
	token: string;
}

interface PersistedPlayers {
	players: Array<PersistedPlayer>;
	thisDeviceEnabled: boolean;
	version: 1;
}

interface PersistedPlayerOrder {
	order: Array<string>;
	version: 1;
}

export type PlayerClientPort = Pick<
	PlayerClient,
	'driver' | 'hello' | 'mediaServer' | 'pairConfirm' | 'pairStart' | 'state'
>;

export type CreatePlayerClient = (baseUrl: string) => PlayerClientPort;

export type CreateStatusClient = (baseUrl: string) => Pick<PlayerClient, 'state'>;

type PlayerStatus = Pick<
	Player,
	'assigned' | 'driver' | 'paired' | 'reachable' | 'source' | 'state'
>;

interface StatusWatch {
	following: Set<string>;
	requests: Set<{
		cancel?: () => void;
	}>;
	stopped: boolean;
}

export interface MediaServerProvisioning {
	mint: (player: Player) => Promise<MediaServer>;
	userId: () => string;
}

export interface PlayersStoreOptions {
	controllerId?: () => string;
	createClient?: CreatePlayerClient;
	createStatusClient?: CreateStatusClient;
	crypto?: ControllerCrypto;
	deviceName?: () => string;
	networkTransport?: () => NetworkTransport;
	provisioning?: MediaServerProvisioning;
	seed?: Array<Player>;
	store?: KeyValueStore;
	wait?: (ms: number) => Promise<void>;
}

function isPersistedPlayerOrder(value: unknown): value is PersistedPlayerOrder {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<PersistedPlayerOrder>;
	return candidate.version === 1 && Array.isArray(candidate.order);
}

function isPersistedPlayers(value: unknown): value is PersistedPlayers {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<PersistedPlayers>;
	return candidate.version === 1 && Array.isArray(candidate.players);
}

function refusal(problem: Partial<Problem>): InternalError<string> {
	const code = typeof problem.code === 'string' ? problem.code : 'internal';
	const seconds = problem.retryAfterSeconds;

	return seconds === undefined
		? new InternalError(code)
		: new InternalError(code).withDetail(String(seconds));
}

function sameDriver(held: Driver | null, reported: Driver | null): boolean {
	if (held === null || reported === null) {
		return held === reported;
	}

	return (
		held.controllerId === reported.controllerId && held.controllerName === reported.controllerName
	);
}

function sameSource(held: MemberSource | null, reported: MemberSource | null): boolean {
	if (held === null || reported === null) {
		return held === reported;
	}

	return (
		held.host === reported.host &&
		held.port === reported.port &&
		held.receiving === reported.receiving
	);
}

export class PlayersStore {
	private isLoaded = false;
	private loadPromise: Promise<void> | null = null;
	private order: Array<string> = [];
	private players: Array<Player>;
	private thisDeviceEnabled = true;
	private readonly controllerId: () => string;
	private readonly createClient: CreatePlayerClient | undefined;
	private readonly createStatusClient: CreateStatusClient | undefined;
	private readonly crypto: ControllerCrypto | undefined;
	private readonly deviceName: () => string;
	private readonly networkTransport: () => NetworkTransport;
	private readonly provisioning: MediaServerProvisioning | undefined;
	private readonly provisions = new Map<string, Promise<void>>();
	private readonly store: KeyValueStore;
	private readonly subscribers = new Set<() => void>();
	private readonly takenListeners = new Set<(id: string, controllerName: string) => void>();
	private readonly tokens = new Map<string, string>();
	private readonly unassignedListeners = new Set<(id: string) => void>();
	private readonly wait: (ms: number) => Promise<void>;
	private watch: StatusWatch | null = null;

	constructor(options: PlayersStoreOptions = {}) {
		this.controllerId = options.controllerId ?? (() => 'atolla');
		this.createClient = options.createClient;
		this.createStatusClient = options.createStatusClient;
		this.crypto = options.crypto;
		this.deviceName = options.deviceName ?? (() => '');
		this.networkTransport = options.networkTransport ?? (() => 'none');
		this.players = [
			...(options.seed ?? []),
		];
		this.provisioning = options.provisioning;
		this.store = options.store ?? new InMemoryKeyValueStore();
		this.wait = options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	}

	enabledSpeakers(): Array<Player> {
		return this.orderedPlayers().filter((player) => !player.isThisDevice && player.enabled);
	}

	ensureLoaded(): Promise<void> {
		if (this.isLoaded) {
			return Promise.resolve();
		}
		if (!this.loadPromise) {
			this.loadPromise = this.load();
		}
		return this.loadPromise;
	}

	forget(id: string): void {
		if (!this.players.some((candidate) => candidate.id === id)) {
			return;
		}

		this.players = this.players.filter((candidate) => candidate.id !== id);
		this.tokens.delete(id);
		this.notify();
		void this.persist();
	}

	async inUseBy(id: string): Promise<Driver | null> {
		const { client, token } = this.signedClient(id);
		const answer = await Promise.resolve(client.state(token)).catch(() => {
			throw PlayerErrors.PLAYER_UNREACHABLE;
		});
		if (answer.status !== 200) {
			throw this.refused(id, answer.json as Partial<Problem>);
		}

		const member = (answer.json as StateSnapshot).members.find((candidate) => candidate.id === id);
		const driver = member?.driver ?? null;
		const audible = member?.state === PlayerStates.playing || member?.source?.receiving === true;

		return audible && driver !== null && driver.controllerId !== this.controllerId()
			? driver
			: null;
	}

	isThisDeviceEnabled(): boolean {
		return this.thisDeviceEnabled;
	}

	makeSource(id: string): void {
		const ordered = this.orderedPlayers();
		const from = ordered.findIndex((player) => player.id === id);
		const to = ordered.findIndex(
			(player) => !player.isThisDevice && player.enabled && player.paired,
		);
		if (from < 0 || to < 0) {
			return;
		}

		this.reorder(from, to);
	}

	markNotPaired(id: string): void {
		this.updateStatus(id, {
			paired: false,
		});
	}

	onTaken(listener: (id: string, controllerName: string) => void): () => void {
		this.takenListeners.add(listener);
		return () => {
			this.takenListeners.delete(listener);
		};
	}

	onUnassigned(listener: (id: string) => void): () => void {
		this.unassignedListeners.add(listener);
		return () => {
			this.unassignedListeners.delete(listener);
		};
	}

	pair(player: ProbedPlayer, code: string): Promise<Player> {
		const createClient = this.createClient;
		if (createClient === undefined) {
			return Promise.reject(new Error('players store was built without a client factory'));
		}

		const crypto = this.crypto;
		if (crypto === undefined) {
			return Promise.reject(new Error('players store was built without controller crypto'));
		}

		const pairing = pairController(createClient(player.baseUrl), crypto, {
			code,
			controllerId: this.controllerId(),
			controllerName: this.deviceName(),
			playerId: player.id,
		});

		return pairing.then(
			(outcome) => {
				switch (outcome.kind) {
					case 'paired':
						return this.remember(player, outcome.token);
					case 'refused':
						throw refusal(outcome.problem);
					case 'unverified':
						throw PlayerErrors.NOT_AN_ATOLLA_PLAYER;
				}
			},
			() => {
				throw PlayerErrors.PLAYER_UNREACHABLE;
			},
		);
	}

	provision(id: string): Promise<void> {
		const running = this.provisions.get(id);
		if (running !== undefined) {
			return running;
		}

		const provisioned = this.pushCredential(id).finally(() => {
			this.provisions.delete(id);
		});
		this.provisions.set(id, provisioned);

		return provisioned;
	}

	probe(address: string): Promise<ProbedPlayer> {
		const baseUrl = normalizeAddress(address);
		if (baseUrl === null) {
			return Promise.reject(PlayerErrors.INVALID_ADDRESS);
		}

		const createClient = this.createClient;
		if (createClient === undefined) {
			return Promise.reject(new Error('players store was built without a client factory'));
		}

		return Promise.resolve(createClient(baseUrl).hello()).then(
			(answer) => {
				const { id, name } = answer.json as Partial<Hello>;
				if (answer.status !== 200 || typeof id !== 'string' || typeof name !== 'string') {
					throw PlayerErrors.NOT_AN_ATOLLA_PLAYER;
				}

				return {
					baseUrl,
					id,
					name,
				};
			},
			() => {
				throw PlayerErrors.PLAYER_UNREACHABLE;
			},
		);
	}

	reorder(fromIndex: number, toIndex: number): void {
		const ordered = this.orderedPlayers();
		const moved = ordered[fromIndex];
		if (
			!moved ||
			moved.isThisDevice ||
			fromIndex === toIndex ||
			toIndex < 0 ||
			toIndex >= ordered.length
		) {
			return;
		}

		ordered.splice(fromIndex, 1);
		ordered.splice(toIndex, 0, moved);
		this.order = ordered.filter((player) => !player.isThisDevice).map((player) => player.id);
		this.notify();
		void this.persistOrder();
	}

	sections(): Array<PlayerSection> {
		const sections: Array<PlayerSection> = [];
		for (const player of this.orderedPlayers()) {
			const section = sections.find((candidate) => candidate.group === player.group);
			if (section) {
				section.players.push(player);
				continue;
			}
			sections.push({
				group: player.group,
				players: [
					player,
				],
			});
		}
		return sections;
	}

	setEnabled(id: string, enabled: boolean): void {
		if (id === THIS_DEVICE_ID) {
			this.thisDeviceEnabled = enabled;
			this.notify();
			void this.persist();
			return;
		}

		if (!this.players.some((player) => player.id === id)) {
			return;
		}

		this.players = this.players.map((player) =>
			player.id === id
				? {
						...player,
						enabled,
					}
				: player,
		);
		this.notify();
		void this.persist();

		if (enabled && this.watch !== null) {
			void this.followStatus(id, this.watch);
		}
	}

	subscribe(callback: () => void): () => void {
		this.subscribers.add(callback);
		return () => {
			this.subscribers.delete(callback);
		};
	}

	async takeOver(id: string): Promise<void> {
		const { client, token } = this.signedClient(id);
		const answer = await Promise.resolve(client.driver(token)).catch(() => {
			throw PlayerErrors.PLAYER_UNREACHABLE;
		});
		if (answer.status !== 204) {
			throw this.refused(id, answer.json as Partial<Problem>);
		}
	}

	tokenFor(id: string): string | undefined {
		return this.tokens.get(id);
	}

	watchStatus(): () => void {
		const watch: StatusWatch = {
			following: new Set(),
			requests: new Set(),
			stopped: false,
		};
		this.watch = watch;
		void this.ensureLoaded().then(() => {
			for (const player of this.players.filter((candidate) => candidate.enabled)) {
				void this.followStatus(player.id, watch);
			}
		});

		return () => {
			watch.stopped = true;
			if (this.watch === watch) {
				this.watch = null;
			}
			for (const request of watch.requests) {
				request.cancel?.();
			}
		};
	}

	private applyStatus(id: string, snapshot: StateSnapshot): void {
		const member = snapshot.members.find((candidate) => candidate.id === id);
		const player = this.players.find((candidate) => candidate.id === id);
		const heldDriver = player?.driver ?? null;
		const reportedDriver = member?.driver ?? null;
		const held = player?.source ?? null;
		const reported = member?.source ?? null;
		const assigned = member?.assigned ?? null;
		const lostItsJob = assigned === false && player?.assigned !== false;
		const taken = reportedDriver !== null && reportedDriver.controllerId !== this.controllerId();

		this.updateStatus(id, {
			assigned,
			driver: sameDriver(heldDriver, reportedDriver) ? heldDriver : reportedDriver,
			paired: true,
			reachable: true,
			source: sameSource(held, reported) ? held : reported,
			state: member?.state ?? PlayerStates.idle,
		});

		if (player?.enabled !== true) {
			return;
		}

		if (taken) {
			for (const listener of [
				...this.takenListeners,
			]) {
				listener(id, reportedDriver.controllerName);
			}
		} else if (lostItsJob) {
			this.heal(id);
		}
	}

	private async followStatus(id: string, watch: StatusWatch): Promise<void> {
		if (watch.following.has(id)) {
			return;
		}

		watch.following.add(id);
		try {
			await this.pollStatus(id, watch);
		} finally {
			watch.following.delete(id);
		}
	}

	private heal(id: string): void {
		for (const listener of [
			...this.unassignedListeners,
		]) {
			listener(id);
		}

		this.provision(id).catch((error: unknown) => {
			log.warn('could not give a player its credential back', {
				error: String(error),
				id,
			});
		});
	}

	private async load(): Promise<void> {
		const [players, order] = await Promise.all([
			this.readPlayers(),
			this.readOrder(),
		]);

		this.isLoaded = true;

		let changed = false;
		if (players !== null && this.players.length === 0) {
			this.players = players.players.map((stored) => this.restore(stored));
			this.thisDeviceEnabled = players.thisDeviceEnabled;
			for (const stored of players.players) {
				this.tokens.set(stored.id, stored.token);
			}
			changed = true;
		}

		if (order.length > 0 && this.order.length === 0) {
			this.order = order;
			changed = true;
		}

		if (changed) {
			this.notify();
		}
	}

	private notify(): void {
		for (const callback of [
			...this.subscribers,
		]) {
			callback();
		}
	}

	private orderedPlayers(): Array<Player> {
		const rank = new Map(
			this.order.map((id, index) => [
				id,
				index,
			]),
		);
		const last = this.order.length;
		const rankOf = (player: Player): number => rank.get(player.id) ?? last;
		const paired = [
			...this.players,
		].sort((a, b) => rankOf(a) - rankOf(b));

		return [
			this.thisDevice(),
			...paired,
		];
	}

	private persist(): Promise<void> {
		const blob: PersistedPlayers = {
			players: this.players.map((player) => ({
				baseUrl: player.baseUrl ?? '',
				enabled: player.enabled,
				icon: player.icon,
				id: player.id,
				name: player.name,
				token: this.tokens.get(player.id) ?? '',
			})),
			thisDeviceEnabled: this.thisDeviceEnabled,
			version: 1,
		};

		return this.store.storeString(PLAYERS_KEY, JSON.stringify(blob)).catch(() => {});
	}

	private persistOrder(): Promise<void> {
		const blob: PersistedPlayerOrder = {
			order: this.order,
			version: 1,
		};
		return this.store.storeString(PLAYERS_ORDER_KEY, JSON.stringify(blob)).catch(() => {});
	}

	private async pollStatus(id: string, watch: StatusWatch): Promise<void> {
		const baseUrl = this.players.find((candidate) => candidate.id === id)?.baseUrl;
		if (this.createStatusClient === undefined || baseUrl == null) {
			return;
		}

		const client = this.createStatusClient(baseUrl);
		let since: number | undefined;
		this.updateStatus(id, {
			assigned: null,
		});

		while (
			!watch.stopped &&
			this.players.some((candidate) => candidate.id === id && candidate.enabled)
		) {
			const token = this.tokens.get(id);
			if (token === undefined) {
				return;
			}

			const request = client.state(token, since);
			watch.requests.add(request);
			const answer = await Promise.resolve(request)
				.catch(() => null)
				.finally(() => watch.requests.delete(request));

			if (watch.stopped) {
				return;
			}

			if (answer === null) {
				since = undefined;
				this.updateStatus(id, {
					assigned: null,
					reachable: false,
				});
				await this.wait(STATUS_RETRY_MS);
				continue;
			}

			if (answer.status === 200) {
				const snapshot = answer.json as StateSnapshot;
				since = snapshot.version;
				this.applyStatus(id, snapshot);
			} else if (
				answer.status === 401 &&
				(answer.json as Partial<Problem>).code === 'invalid_token'
			) {
				log.warn('player does not know this phone', {
					id,
				});
				this.markNotPaired(id);
				return;
			} else if (answer.status !== 304) {
				log.warn('player refused a status read', {
					id,
					status: answer.status,
				});
				return;
			}
		}
	}

	private async pushCredential(id: string): Promise<void> {
		const provisioning = this.provisioning;
		const createClient = this.createClient;
		const player = this.players.find((candidate) => candidate.id === id);
		const token = this.tokens.get(id);
		if (
			provisioning === undefined ||
			createClient === undefined ||
			player === undefined ||
			player.baseUrl === null ||
			token === undefined ||
			this.networkTransport() === 'cellular'
		) {
			return;
		}

		const userId = provisioning.userId();
		if (userId === '') {
			return;
		}

		const client = createClient(player.baseUrl);

		const greeting = await Promise.resolve(client.hello()).catch(() => {
			throw PlayerErrors.PLAYER_UNREACHABLE;
		});
		if (greeting.status !== 200 || (greeting.json as Partial<Hello>).id !== player.id) {
			throw PlayerErrors.NOT_THE_PAIRED_PLAYER;
		}

		const snapshot = await Promise.resolve(client.state(token)).catch(() => {
			throw PlayerErrors.PLAYER_UNREACHABLE;
		});
		if (snapshot.status !== 200) {
			throw this.refused(id, snapshot.json as Partial<Problem>);
		}

		const held = (snapshot.json as Partial<StateSnapshot>).sourceHealth?.mediaServerUsers;
		if (held === undefined || held.includes(userId)) {
			return;
		}

		const credential = await provisioning.mint(player);
		const pushed = await Promise.resolve(client.mediaServer(token, credential)).catch(() => {
			throw PlayerErrors.PLAYER_UNREACHABLE;
		});
		if (pushed.status !== 200) {
			throw this.refused(id, pushed.json as Partial<Problem>);
		}
	}

	private async readOrder(): Promise<Array<string>> {
		try {
			const parsed = JSON.parse(await this.store.fetchString(PLAYERS_ORDER_KEY)) as unknown;
			return isPersistedPlayerOrder(parsed) ? parsed.order : [];
		} catch {
			return [];
		}
	}

	private async readPlayers(): Promise<PersistedPlayers | null> {
		try {
			const parsed = JSON.parse(await this.store.fetchString(PLAYERS_KEY)) as unknown;
			return isPersistedPlayers(parsed) ? parsed : null;
		} catch {
			return null;
		}
	}

	private refused(id: string, problem: Partial<Problem>): InternalError<string> {
		if (problem.code === 'invalid_token') {
			this.markNotPaired(id);
		}

		return refusal(problem);
	}

	private remember(probed: ProbedPlayer, token: string): Player {
		const player: Player = {
			assigned: null,
			baseUrl: probed.baseUrl,
			driver: null,
			enabled: this.players.find((candidate) => candidate.id === probed.id)?.enabled ?? false,
			group: DEFAULT_PLAYER_GROUP,
			icon: null,
			id: probed.id,
			isThisDevice: false,
			name: probed.name,
			paired: true,
			reachable: true,
			source: null,
			state: PlayerStates.idle,
			tier: PlayerTiers.tight,
		};

		this.players = [
			...this.players.filter((candidate) => candidate.id !== probed.id),
			player,
		];
		this.tokens.set(probed.id, token);
		this.notify();
		void this.persist();

		return player;
	}

	private restore(stored: PersistedPlayer): Player {
		return {
			assigned: null,
			baseUrl: stored.baseUrl,
			driver: null,
			enabled: stored.enabled,
			group: DEFAULT_PLAYER_GROUP,
			icon: stored.icon,
			id: stored.id,
			isThisDevice: false,
			name: stored.name,
			paired: true,
			reachable: true,
			source: null,
			state: PlayerStates.idle,
			tier: PlayerTiers.tight,
		};
	}

	private signedClient(id: string): {
		client: PlayerClientPort;
		token: string;
	} {
		const baseUrl = this.players.find((candidate) => candidate.id === id)?.baseUrl;
		const token = this.tokens.get(id);
		if (this.createClient === undefined || baseUrl == null || token === undefined) {
			throw new Error('players store cannot reach a player it has not paired with');
		}

		return {
			client: this.createClient(baseUrl),
			token,
		};
	}

	private thisDevice(): Player {
		return {
			assigned: null,
			baseUrl: null,
			driver: null,
			enabled: this.thisDeviceEnabled,
			group: DEFAULT_PLAYER_GROUP,
			icon: null,
			id: THIS_DEVICE_ID,
			isThisDevice: true,
			name: this.deviceName(),
			paired: true,
			reachable: true,
			source: null,
			state: PlayerStates.idle,
			tier: PlayerTiers.loose,
		};
	}

	private updateStatus(id: string, status: Partial<PlayerStatus>): void {
		const player = this.players.find((candidate) => candidate.id === id);
		if (player === undefined) {
			return;
		}

		const changed = (Object.keys(status) as Array<keyof PlayerStatus>).some(
			(key) => status[key] !== player[key],
		);
		if (!changed) {
			return;
		}

		this.players = this.players.map((candidate) =>
			candidate.id === id
				? {
						...candidate,
						...status,
					}
				: candidate,
		);
		this.notify();
	}
}
