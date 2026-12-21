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
