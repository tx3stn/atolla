#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

NSString *AtollaScrobbleQueueLineFormat(long long playedAtMs, long long playedMs, NSString *details);

NSArray<NSString *> *AtollaScrobbleQueueLineRemove(NSArray<NSString *> *lines, NSString *line);

NS_ASSUME_NONNULL_END
