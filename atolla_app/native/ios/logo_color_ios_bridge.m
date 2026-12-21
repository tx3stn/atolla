#import "logo_color_ios_bridge.h"
#import <CoreGraphics/CoreGraphics.h>
#import "atolla_app/native/ios/AtollaBoundedImageDecode.h"
#include "logo_color.h"

@implementation AtollaLogoColorReader

+ (nullable NSString *)colorFromData:(nonnull NSData *)imageData {
    CGImageRef cgImage = AtollaCreateBoundedCGImage(imageData, ATOLLA_PROCESSING_MAX_PIXEL_SIZE);
    if (!cgImage) return nil;

    const size_t width = CGImageGetWidth(cgImage);
    const size_t height = CGImageGetHeight(cgImage);
    if (width == 0 || height == 0) {
        CGImageRelease(cgImage);
        return nil;
    }

    uint8_t *pixels = calloc(width * height * 4, 1);
    if (!pixels) {
        CGImageRelease(cgImage);
        return nil;
    }

    CGColorSpaceRef colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef ctx = CGBitmapContextCreate(pixels, width, height, 8, width * 4,
        colorSpace, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(colorSpace);

    if (!ctx) {
        free(pixels);
        CGImageRelease(cgImage);
        return nil;
    }

    CGContextDrawImage(ctx, CGRectMake(0, 0, width, height), cgImage);
    CGContextRelease(ctx);
    CGImageRelease(cgImage);

    const char *color = atolla_logo_color_from_premultiplied_rgba(pixels, (uint32_t)width, (uint32_t)height);
    free(pixels);
    return [NSString stringWithUTF8String:color];
}

@end
