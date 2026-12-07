import type { Driver, Member, MemberSource, PlayerState } from 'atolla_sync/src/api/generated';

export const DEFAULT_PLAYER_GROUP = 'default';

export const PlayerStates = {
	idle: 'idle',
	paused: 'paused',
	playing: 'playing',
} as const satisfies Record<PlayerState, PlayerState>;

export const PlayerTiers = {
	loose: 'loose',
	tight: 'tight',
} as const satisfies Record<Member['tier'], Member['tier']>;

export interface Player {
	assigned: boolean | null;
	baseUrl: string | null;
	driver: Driver | null;
	enabled: boolean;
	group: string;
	icon: string | null;
	id: string;
	isThisDevice: boolean;
	name: string;
	paired: boolean;
	reachable: boolean;
	source: MemberSource | null;
	state: PlayerState;
	tier: Member['tier'];
}

export function hostOf(baseUrl: string): string {
	return baseUrl.slice('http://'.length, baseUrl.lastIndexOf(':'));
}

export function portOf(baseUrl: string): number {
	return Number(baseUrl.slice(baseUrl.lastIndexOf(':') + 1));
}

export interface PlayerSection {
	group: string;
	players: Array<Player>;
}

export interface ProbedPlayer {
	baseUrl: string;
	id: string;
	name: string;
}

type WireFieldName = keyof { [K in keyof Member as string extends K ? never : K]: unknown };
type AssertNever<T extends never> = T;

type _ = AssertNever<Exclude<WireFieldName, keyof Player>>;
