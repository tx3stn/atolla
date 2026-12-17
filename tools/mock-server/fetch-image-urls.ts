// throwaway script: download artwork for every album and artist in the mock data
// from a real Jellyfin server, saved as media/images/<mock-id>.jpg.
//
// usage:
//   JELLYFIN_URL=http://your-server:8096 JELLYFIN_TOKEN=your-api-token \
//     bun tools/mock-server/fetch-image-urls.ts

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mockJellyfinAlbums } from './mocks/Albums';
import { mockJellyfinArtists } from './mocks/Artists';

const BASE = process.env.JELLYFIN_URL?.replace(/\/$/, '');
const TOKEN = process.env.JELLYFIN_TOKEN;

if (!BASE || !TOKEN) {
	console.error('set JELLYFIN_URL and JELLYFIN_TOKEN');
	process.exit(1);
}

const IMAGES_DIR = join(import.meta.dir, 'media', 'images');
// Spelled out rather than built with createClientHeader, because tools/ is outside the module graph
// and cannot import atolla_jellyfin. Identified so these fixture pulls are distinguishable from a
// real client in the server's device list.
const headers = {
	Authorization: `MediaBrowser Client="atolla-fixtures", Device="mock fixtures", DeviceId="atolla-mock-fixtures", Version="0.0.0", Token="${TOKEN}"`,
};

type JellyfinItem = {
	AlbumArtist?: string;
	Id: string;
	ImageTags?: {
		Logo?: string;
		Primary?: string;
	};
	Name: string;
};

async function searchOne(
	name: string,
	type: 'MusicAlbum' | 'MusicArtist',
	artistName?: string,
): Promise<JellyfinItem | null> {
	const params = new URLSearchParams({
		includeItemTypes: type,
		limit: '5',
		recursive: 'true',
		searchTerm: name,
		sortBy: 'SortName',
	});
	const res = await fetch(`${BASE}/Items?${params}`, {
		headers,
	});
	if (!res.ok) return null;

	const body = (await res.json()) as {
		Items: Array<JellyfinItem>;
	};
	const match = body.Items.find((item) => {
		if (item.Name.toLowerCase() !== name.toLowerCase()) return false;
		if (artistName && type === 'MusicAlbum') {
			return item.AlbumArtist?.toLowerCase() === artistName.toLowerCase();
		}
		return true;
	});
	return match ?? body.Items[0] ?? null;
}

const sizingParams: Record<'album' | 'artist' | 'logo', string> = {
	album: 'maxWidth=1280&maxHeight=1280&quality=90',
	artist: 'maxWidth=768&maxHeight=768&quality=85',
	logo: '',
};

async function downloadImage(
	realId: string,
	tag: string,
	destPath: string,
	sizing: 'album' | 'artist' | 'logo',
	type: 'Logo' | 'Primary' = 'Primary',
): Promise<boolean> {
	const params = sizingParams[sizing];
	const url = `${BASE}/Items/${realId}/Images/${type}?tag=${tag}${params ? `&${params}` : ''}`;
	const res = await fetch(url, {
		headers,
	});
	if (!res.ok) return false;
	await Bun.write(destPath, res);
	return true;
}

mkdirSync(IMAGES_DIR, {
	recursive: true,
});

const tasks: Array<{
	artistName?: string;
	mockId: string;
	name: string;
	type: 'MusicAlbum' | 'MusicArtist';
}> = [
	...mockJellyfinAlbums.map((a) => ({
		artistName: a.AlbumArtist,
		mockId: a.Id,
		name: a.Name,
		type: 'MusicAlbum' as const,
	})),
	...mockJellyfinArtists.map((a) => ({
		mockId: a.Id,
		name: a.Name,
		type: 'MusicArtist' as const,
	})),
];

let ok = 0;
let missing = 0;

for (const { artistName, mockId, name, type } of tasks) {
	const item = await searchOne(name, type, artistName);
	if (!item?.ImageTags?.Primary) {
		console.log(`  skip  ${mockId}  (${name} — not found or no image)`);
		missing++;
		continue;
	}
	const dest = join(IMAGES_DIR, `${mockId}.jpg`);
	const saved = await downloadImage(
		item.Id,
		item.ImageTags.Primary,
		dest,
		type === 'MusicAlbum' ? 'album' : 'artist',
	);
	if (saved) {
		console.log(`  saved ${mockId}.jpg  (${name})`);
		ok++;
	} else {
		console.log(`  fail  ${mockId}  (${name})`);
		missing++;
	}

	if (type === 'MusicArtist' && item.ImageTags.Logo) {
		const logoDest = join(IMAGES_DIR, `${mockId}-logo.png`);
		const logoSaved = await downloadImage(item.Id, item.ImageTags.Logo, logoDest, 'logo', 'Logo');
		if (logoSaved) {
			console.log(`  saved ${mockId}-logo.png  (${name})`);
		} else {
			console.log(`  no logo  ${mockId}  (${name})`);
		}
	}
}

console.log(`\n  done: ${ok} saved, ${missing} skipped/failed`);
