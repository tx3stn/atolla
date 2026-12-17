import { BELL_STOPS, sample, TENTACLE_STOPS } from './Gradient';
import type { Terminal } from './Terminal';

export const LOGO_WIDTH = 34;

const BELL: Array<string> = [
	'         ▗▄▄▟████████▙▄▄▖',
	'      ▄▟██████████████████▙▄',
	'    ▄████████████████████████▄',
	'  ▗████████████▛ ▝█████████████▖',
	' ▟█████████████▌  ▜█████████████▙',
	'▗█████████▛  ██   ▐█▛ ▝██████████▖',
	'▟████████▛   ▐▛ ▐  █   ▝█████████▙',
	'██████▘   ▗█▖ ▘ ▟▌ ▘ ▟▙     ██████',
	'▜███████████▙  ▗██  ▗████████████▛',
	' ▜███████████▖ ▐██▖ ████████████▛',
	'   ▀▜█████████▟██████████████▛▀',
	'      ▟▛▀▀▀▜██████████▛▀▀▀▜▙',
];

const TENTACLES: Array<string> = [
	'      █▙    ▐█▖     █▌    ▟█',
	'      ▐█     █▌    ▐█     █▌',
	'     ▗█▘    ▟▛▘    ▝▜▙    ▝█▖',
	'      ▜▙▖   ▜▙▖    ▗▟▛   ▗▟▛',
	'       ▀█    ▀▜▙  ▟█▀    █▀',
];

export const BELL_ROWS = BELL.length;

export function logoLines(terminal: Terminal): Array<string> {
	const bell = BELL.map((row, i) =>
		paint(terminal, row, sample(BELL_STOPS, (i + 0.5) / BELL.length)),
	);

	const tentacles = TENTACLES.map((row, i) =>
		paint(terminal, row, sample(TENTACLE_STOPS, (i + 0.5) / TENTACLES.length)),
	);

	return [
		...bell,
		...tentacles,
	];
}

function paint(terminal: Terminal, row: string, hex: string): string {
	return terminal.colour(row, hex) + ' '.repeat(LOGO_WIDTH - row.length);
}
