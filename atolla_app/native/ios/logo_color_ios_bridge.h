#pragma once
#import <Foundation/Foundation.h>

@interface AtollaLogoColorReader : NSObject
+ (nullable NSString *)colorFromData:(nonnull NSData *)imageData;
@end
