export interface AudioMuseMatch {
	item_id: string;
	similarity: number;
}

export interface AudioMuseMatches {
	results?: Array<AudioMuseMatch>;
}

export interface AudioMuseMixTrack {
	item_id: string;
}

export interface AudioMuseVersion {
	app_version?: string;
}
