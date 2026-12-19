export interface PlaybackReportingTransport {
	reportPlay(trackId: string, startedAtIso: string, playDurationSeconds: number): Promise<void>;
}
