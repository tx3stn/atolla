#import "atolla_app/native/ios/AtollaScrobbleQueueLine.h"

NSString *AtollaScrobbleQueueLineFormat(long long playedAtMs, long long playedMs, NSString *details) {
    return [NSString stringWithFormat:@"{\"playedAtMs\":%lld,\"playedMs\":%lld,\"details\":%@}\n",
                                      playedAtMs, playedMs, details];
}

NSArray<NSString *> *AtollaScrobbleQueueLineRemove(NSArray<NSString *> *lines, NSString *line) {
    NSUInteger index = [lines indexOfObject:line];
    if (index == NSNotFound) return lines;
    NSMutableArray<NSString *> *remaining = [lines mutableCopy];
    [remaining removeObjectAtIndex:index];
    return remaining;
}
