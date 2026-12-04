#import <XCTest/XCTest.h>
#import "atolla_app/native/ios/AtollaScrobbleQueueLine.h"

@interface AtollaScrobbleQueueLineTest : XCTestCase
@end

@implementation AtollaScrobbleQueueLineTest

- (void)testWritesTheTrackIdTheTimeThePlayCountedAndThePlayedTime {
    XCTAssertEqualObjects(@"3a0a610516f1412d9e1b64ffe23ceedf\t1765000000000\t184000\n",
                          AtollaScrobbleQueueLineFormat(@"3a0a610516f1412d9e1b64ffe23ceedf", 1765000000000LL, 184000LL));
}

- (void)testReadsBackALineItWrote {
    NSString *line = AtollaScrobbleQueueLineFormat(@"3a0a610516f1412d9e1b64ffe23ceedf", 1765000000000LL, 184000LL);

    NSDictionary *expected = @{
        @"trackId": @"3a0a610516f1412d9e1b64ffe23ceedf",
        @"playedAtMs": @(1765000000000LL),
        @"playedMs": @(184000LL),
    };
    XCTAssertEqualObjects(expected, AtollaScrobbleQueueLineParse([line stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet]));
}

- (void)testReadsALineQueuedBeforeThePlayedTimeWasRecordedAsNoPlayedTime {
    NSDictionary *expected = @{
        @"trackId": @"3a0a610516f1412d9e1b64ffe23ceedf",
        @"playedAtMs": @(1765000000000LL),
        @"playedMs": @(0LL),
    };
    XCTAssertEqualObjects(expected, AtollaScrobbleQueueLineParse(@"3a0a610516f1412d9e1b64ffe23ceedf\t1765000000000"));
}

- (void)testSkipsALineWithoutATrackId {
    XCTAssertNil(AtollaScrobbleQueueLineParse(@"\t1765000000000\t184000"));
}

- (void)testSkipsALineWithoutATime {
    XCTAssertNil(AtollaScrobbleQueueLineParse(@"3a0a610516f1412d9e1b64ffe23ceedf"));
    XCTAssertNil(AtollaScrobbleQueueLineParse(@"3a0a610516f1412d9e1b64ffe23ceedf\tnot-a-time"));
}

@end
