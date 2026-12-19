import type { UpcomingAlbum } from './Upcoming';

export interface LidarrTransport {
	upcomingAlbums(now: Date): Promise<Array<UpcomingAlbum>>;
}
