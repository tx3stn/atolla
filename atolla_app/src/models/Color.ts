export interface Color {
	hex: string;
}

export type LogoColor = 'black' | 'white' | 'other';

export interface Palette {
	accent: Color;
	muted_on_surface: Color;
	on_surface: Color;
	surface: Color;
}

export function isLightColor(hex: string): boolean {
	const r = Number.parseInt(hex.slice(1, 3), 16);
	const g = Number.parseInt(hex.slice(3, 5), 16);
	const b = Number.parseInt(hex.slice(5, 7), 16);

	return (Math.max(r, g, b) + Math.min(r, g, b)) / 510 >= 0.5;
}
