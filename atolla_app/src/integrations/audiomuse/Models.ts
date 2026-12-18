export interface AudioMuseMatch {
	item_id: string;
	similarity: number;
}

export interface AudioMuseMatches {
	results?: Array<AudioMuseMatch>;
}

export interface AudioMuseVersion {
	app_version?: string;
}
