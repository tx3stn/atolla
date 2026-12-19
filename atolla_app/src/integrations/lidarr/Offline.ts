import type { LidarrTransport } from './Transport';
import type { UpcomingAlbum } from './Upcoming';
import type { UpcomingService } from './UpcomingService';

export class OfflineLidarrTransport implements LidarrTransport {
	constructor(private readonly upcoming: UpcomingService) {}

	async upcomingAlbums(now: Date): Promise<Array<UpcomingAlbum>> {
		await this.upcoming.ensureLoaded();
		return this.upcoming.albums(now);
	}
}
