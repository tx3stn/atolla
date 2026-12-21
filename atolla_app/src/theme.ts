import { Device } from 'valdi_core/src/Device';
import { Style } from 'valdi_core/src/Style';
import { systemBoldFont, systemFont } from 'valdi_core/src/SystemFont';
import type { View } from 'valdi_tsx/src/NativeTemplateElements';
import {
	deriveArtworkWidthFraction,
	deriveGestureScale,
	deriveHeroScale,
	deriveNavScale,
	derivePlayerScale,
	deriveUiScale,
} from './utils/UiScale';

const isAndroid = Device.isAndroid();

const colors = {
	active: '#00BFA0',
	bg: '#000000',
	bgAccent: '#0c1f1d',
	bgFrosted: 'rgba(0,0,0,0.8)',
	bgRaised: '#0c0c0c',
	bgRaisedFrosted: 'rgba(11,11,11,0.8)',
	destructive: '#F75851',
	disabled: 'rgba(102,112,133,0.4)',
	grey: '#98a2b3',
	muted: '#667085',
	pureWhite: '#ffffff',
	separator: 'rgba(255,255,255,0.08)',
	success: '#00BFA0',
	transparent: 'rgba(0,0,0,0)',
	warning: '#f5a623',
	white: '#d8dee9',
};

export const paletteDefaults = {
	accent: colors.active,
	mutedOnSurface: colors.muted,
	onSurface: colors.white,
	surface: colors.bgAccent,
} as const;

// a headless host (the palette-preview CLI, component tests) has no window and reports 0, which
// would collapse every size derived from it — fall back to a reference phone instead
const windowWidth = Device.getWindowWidth() || 390;
const windowHeight = Device.getWindowHeight() || 844;
const uiScale = deriveUiScale(windowWidth);
const gestureScale = deriveGestureScale(windowWidth);
const navScale = deriveNavScale(windowWidth);
const heroScale = deriveHeroScale(windowWidth);
const playerScale = derivePlayerScale(windowWidth);

function scaled(value: number): number {
	return Math.round(value * uiScale);
}

function scaledGesture(value: number): number {
	return Math.round(value * gestureScale);
}

function scaledHero(value: number): number {
	return Math.round(value * heroScale);
}

function scaledNav(value: number): number {
	return Math.round(value * navScale);
}

function scaledPlayer(value: number): number {
	return Math.round(value * playerScale);
}

const headerAndFooter = scaledNav(52);
const topInset = Device.getDisplayTopInset();
const playerArtworkMaxWidth = Math.round(windowWidth * deriveArtworkWidthFraction(windowWidth));

export const theme = {
	app: {
		content: new Style<View>({
			alignItems: 'center' as const,
			flexGrow: 1,
			justifyContent: 'flex-start' as const,
			position: 'relative' as const,
			width: '100%',
		}),
		root: new Style<View>({
			backgroundColor: colors.bg,
			flexDirection: 'column' as const,
			height: '100%',
			position: 'relative' as const,
			width: '100%',
		}),
	},
	colors: colors,
	footerHeight: headerAndFooter,
	headerHeight: headerAndFooter,
	modalBackdropColor: isAndroid ? 'rgba(0,0,0,0.72)' : colors.transparent,
	modalBlurStyle: 'regular',
	opacity: {
		artworkTint: 0.6,
	},
	padding: {
		deviceInset: topInset,
		headerTop: topInset + 16,
		pill: 14,
		scrollBottom: scaled(180),
		scrollHeader: (isVisible: boolean | null) => {
			if (isVisible == null) {
				return headerAndFooter + topInset;
			}

			if (!isVisible) {
				return topInset + 8;
			}

			return headerAndFooter + topInset + 16;
		},
	},
	playerArtworkMaxWidth: playerArtworkMaxWidth,
	radius: {
		card: 6,
		default: 18,
		pill: 999,
	},
	scale: scaled,
	scaleGesture: scaledGesture,
	scaleHero: scaledHero,
	scaleNav: scaledNav,
	scalePlayer: scaledPlayer,
	shadow: {
		// floating overlays: now playing surface
		floating: '0 10 18 rgba(0,0,0,0.35)',
		// small controls: the progress playhead
		playhead: '0 1 2 rgba(0,0,0,0.25)',
		// raised surfaces: toasts, banners
		raised: `0 6 12 ${colors.bg}`,
	},
	text: {
		display: {
			color: colors.white,
			font: systemBoldFont(scaled(28)),
			letterSpacing: 1,
			paddingBottom: 2,
		},
		headerTab: {
			color: colors.white,
			font: systemBoldFont(scaledNav(16)),
			letterSpacing: 0.7,
			paddingBottom: 2,
		},
		headerTitle: {
			color: colors.white,
			font: systemBoldFont(scaledNav(28)),
			letterSpacing: 1,
			paddingBottom: 2,
		},
		main: {
			color: colors.white,
			font: systemFont(scaled(16)),
			letterSpacing: 0.7,
			paddingBottom: 2,
		},
		mainBold: {
			color: colors.white,
			font: systemBoldFont(scaled(16)),
			letterSpacing: 0.7,
			paddingBottom: 2,
		},
		mainLarge: {
			color: colors.white,
			font: systemFont(scaled(18)),
			letterSpacing: 0.7,
			paddingBottom: 2,
		},
		mainMuted: {
			color: colors.grey,
			font: systemBoldFont(scaled(16)),
			letterSpacing: 0.9,
			paddingBottom: 2,
		},
		mutedHeader: {
			color: colors.grey,
			font: systemBoldFont(scaled(18)),
			letterSpacing: 0.9,
		},
		playerAlbum: {
			color: colors.muted,
			font: systemFont(scaledPlayer(16)),
		},
		playerArtist: {
			color: colors.white,
			font: systemBoldFont(scaledPlayer(28)),
			letterSpacing: 1,
			paddingBottom: 2,
		},
		playerTime: {
			color: colors.muted,
			font: systemFont(scaledPlayer(14)),
		},
		playerTitle: {
			color: colors.white,
			font: systemBoldFont(scaledPlayer(18)),
			letterSpacing: 0.6,
			paddingBottom: 2,
		},
		sub: {
			color: colors.muted,
			font: systemFont(scaled(14)),
		},
		subLarger: {
			color: colors.muted,
			font: systemFont(scaled(16)),
		},
		title: {
			color: colors.white,
			font: systemBoldFont(scaled(18)),
			letterSpacing: 0.6,
			paddingBottom: 2,
		},
	},
	windowHeight: windowHeight,
	windowWidth: windowWidth,
} as const;

export function withAlpha(hexColor: string, alpha: number): string {
	const hex = hexColor.replace('#', '');
	const r = Number.parseInt(hex.slice(0, 2), 16);
	const g = Number.parseInt(hex.slice(2, 4), 16);
	const b = Number.parseInt(hex.slice(4, 6), 16);
	const normalizedAlpha = Math.max(0, Math.min(1, alpha));
	return `rgba(${r},${g},${b},${normalizedAlpha})`;
}
