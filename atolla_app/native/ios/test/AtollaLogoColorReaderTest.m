#import <XCTest/XCTest.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import "atolla_app/native/ios/logo_color_ios_bridge.h"

@interface AtollaLogoColorReaderTest : XCTestCase
@end

@implementation AtollaLogoColorReaderTest

static NSData *PNGWithGlyphOnTransparentBackground(CGFloat grey, CGFloat alpha) {
    const size_t width = 200;
    const size_t height = 80;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(NULL, width, height, 8, 0, space,
        kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    CGContextClearRect(ctx, CGRectMake(0, 0, width, height));
    CGContextSetRGBFillColor(ctx, grey, grey, grey, alpha);
    CGContextFillRect(ctx, CGRectMake(20, 20, 40, 40));
    CGImageRef image = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);

    NSMutableData *data = [NSMutableData data];
    CGImageDestinationRef dest = CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)data, (CFStringRef)@"public.png", 1, NULL);
    CGImageDestinationAddImage(dest, image, NULL);
    CGImageDestinationFinalize(dest);
    CFRelease(dest);
    CGImageRelease(image);
    return data;
}

- (void)testBlackLogoOnTransparentBackgroundIsBlack {
    NSData *png = PNGWithGlyphOnTransparentBackground(0.0, 1.0);
    XCTAssertEqualObjects([AtollaLogoColorReader colorFromData:png], @"black");
}

- (void)testWhiteLogoOnTransparentBackgroundIsWhite {
    NSData *png = PNGWithGlyphOnTransparentBackground(1.0, 1.0);
    XCTAssertEqualObjects([AtollaLogoColorReader colorFromData:png], @"white");
}

- (void)testWhiteLogoAtPartialAlphaIsWhite {
    NSData *png = PNGWithGlyphOnTransparentBackground(1.0, 0.6);
    XCTAssertEqualObjects([AtollaLogoColorReader colorFromData:png], @"white");
}

- (void)testGarbageDataReturnsNil {
    NSData *garbage = [@"not an image" dataUsingEncoding:NSUTF8StringEncoding];
    XCTAssertNil([AtollaLogoColorReader colorFromData:garbage]);
}

@end
