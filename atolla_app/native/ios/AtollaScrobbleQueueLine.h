#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

NSString *AtollaScrobbleQueueLineFormat(NSString *trackId, long long playedAtMs, long long playedMs);

NSDictionary *_Nullable AtollaScrobbleQueueLineParse(NSString *line);

NS_ASSUME_NONNULL_END
