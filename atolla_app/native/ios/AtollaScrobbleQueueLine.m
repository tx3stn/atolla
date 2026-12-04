#import "atolla_app/native/ios/AtollaScrobbleQueueLine.h"

NSString *AtollaScrobbleQueueLineFormat(NSString *trackId, long long playedAtMs, long long playedMs) {
    return [NSString stringWithFormat:@"%@\t%lld\t%lld\n", trackId, playedAtMs, playedMs];
}

NSDictionary *AtollaScrobbleQueueLineParse(NSString *line) {
    NSArray<NSString *> *fields = [line componentsSeparatedByString:@"\t"];
    if (fields.count < 2 || fields[0].length == 0) return nil;
    long long playedAtMs = [fields[1] longLongValue];
    if (playedAtMs <= 0) return nil;
    long long playedMs = fields.count > 2 ? [fields[2] longLongValue] : 0;
    return @{@"trackId": fields[0], @"playedAtMs": @(playedAtMs), @"playedMs": @(playedMs)};
}
