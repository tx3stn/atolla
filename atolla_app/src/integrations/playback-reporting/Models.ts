export interface PlayReport {
	date: string;
	itemId: string;
	playDurationSeconds: number;
}

export interface PlayReportResult {
	message?: string;
	status: 'Added' | 'Error' | 'Skipped';
}
