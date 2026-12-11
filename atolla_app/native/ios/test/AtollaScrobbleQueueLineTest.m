#import <XCTest/XCTest.h>
#import "atolla_app/native/ios/AtollaScrobbleQueueLine.h"

@interface AtollaScrobbleQueueLineTest : XCTestCase
@end

@implementation AtollaScrobbleQueueLineTest

- (void)testWrapsTheDetailsUnchangedWithTheTimeThePlayCountedAndThePlayedTime {
    NSString *details = @"{\"trackId\":\"3a0a610516f1412d9e1b64ffe23ceedf\",\"trackName\":\"Say \\\"hi\\\"\\tagain\"}";

    NSString *expected = [NSString
        stringWithFormat:@"{\"playedAtMs\":1765000000000,\"playedMs\":184000,\"details\":%@}\n", details];
    XCTAssertEqualObjects(expected, AtollaScrobbleQueueLineFormat(1765000000000LL, 184000LL, details));
}

- (void)testRemovesTheAckedLineAndKeepsTheOthersAsTheyWere {
    NSString *first = @"{\"playedAtMs\":1,\"playedMs\":1,\"details\":{\"trackId\":\"a\"}}";
    NSString *acked = @"{\"playedAtMs\":2,\"playedMs\":2,\"details\":{\"trackId\":\"b\"}}";
    NSString *old = @"c\t3\t3";

    NSArray<NSString *> *expected = @[ first, old ];
    XCTAssertEqualObjects(expected, AtollaScrobbleQueueLineRemove(@[ first, acked, old ], acked));
}

- (void)testRemovesOnlyOneOfTwoIdenticalLines {
    NSString *line = @"{\"playedAtMs\":1,\"playedMs\":1,\"details\":{\"trackId\":\"a\"}}";

    NSArray<NSString *> *expected = @[ line ];
    XCTAssertEqualObjects(expected, AtollaScrobbleQueueLineRemove(@[ line, line ], line));
}

- (void)testKeepsEveryLineWhenNoneMatches {
    NSArray<NSString *> *lines = @[ @"a\t1\t1", @"b\t2\t2" ];

    XCTAssertEqualObjects(lines, AtollaScrobbleQueueLineRemove(lines, @"c\t3\t3"));
}

@end
