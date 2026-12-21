const std = @import("std");
const palette_extractor = @import("palette_extractor.zig");

const VISIBLE_ALPHA_MIN: u8 = 128;
const COLOURFUL_CHROMA_MIN = 0.06;
const COLOURFUL_SHARE_MAX = 0.25;
const DARK_LIGHTNESS_MAX = 0.35;
const LIGHT_LIGHTNESS_MIN = 0.75;
const PLAIN_SHARE_MIN = 0.85;

const ColorWeights = struct {
    visible: f64 = 0,
    colourful: f64 = 0,
    dark: f64 = 0,
    light: f64 = 0,
};

export fn atolla_logo_color_from_argb(pixels: [*]const u32, width: u32, height: u32) [*:0]const u8 {
    var weights: ColorWeights = .{};
    const count = @as(usize, width) * @as(usize, height);
    for (pixels[0..count]) |pixel| {
        const alpha: u8 = @truncate(pixel >> 24);
        if (alpha < VISIBLE_ALPHA_MIN) continue;
        addVisiblePixel(&weights, @truncate(pixel >> 16), @truncate(pixel >> 8), @truncate(pixel), alpha);
    }
    return colorName(weights);
}

export fn atolla_logo_color_from_premultiplied_rgba(pixels: [*]const u8, width: u32, height: u32) [*:0]const u8 {
    var weights: ColorWeights = .{};
    const count = @as(usize, width) * @as(usize, height);
    for (0..count) |index| {
        const pixel = pixels[index * 4 ..][0..4];
        const alpha = pixel[3];
        if (alpha < VISIBLE_ALPHA_MIN) continue;
        addVisiblePixel(
            &weights,
            unpremultiply(pixel[0], alpha),
            unpremultiply(pixel[1], alpha),
            unpremultiply(pixel[2], alpha),
            alpha,
        );
    }
    return colorName(weights);
}

fn addVisiblePixel(weights: *ColorWeights, r: u8, g: u8, b: u8, alpha: u8) void {
    const weight = @as(f64, @floatFromInt(alpha)) / 255.0;
    const colour = palette_extractor.rgbToOklch(r, g, b);
    weights.visible += weight;
    if (colour.c > COLOURFUL_CHROMA_MIN) weights.colourful += weight;
    if (colour.l < DARK_LIGHTNESS_MAX) weights.dark += weight;
    if (colour.l > LIGHT_LIGHTNESS_MIN) weights.light += weight;
}

fn colorName(weights: ColorWeights) [*:0]const u8 {
    if (weights.visible == 0) return "other";
    if (weights.colourful / weights.visible > COLOURFUL_SHARE_MAX) return "other";
    if (weights.dark / weights.visible >= PLAIN_SHARE_MIN) return "black";
    if (weights.light / weights.visible >= PLAIN_SHARE_MIN) return "white";
    return "other";
}

fn unpremultiply(channel: u8, alpha: u8) u8 {
    const restored = (@as(u32, channel) * 255 + alpha / 2) / alpha;
    return @intCast(@min(restored, 255));
}

const transparent_white: u32 = 0x00ffffff;
const opaque_black: u32 = 0xff000000;
const opaque_white: u32 = 0xffffffff;
const opaque_red: u32 = 0xffe02020;

fn argbColor(pixels: []const u32) []const u8 {
    return std.mem.span(atolla_logo_color_from_argb(pixels.ptr, @intCast(pixels.len), 1));
}

fn rgbaColor(pixels: []const u8) []const u8 {
    return std.mem.span(atolla_logo_color_from_premultiplied_rgba(pixels.ptr, @intCast(pixels.len / 4), 1));
}

test "atolla_logo_color_from_argb: a black logo on a transparent background is black" {
    const pixels = [_]u32{ opaque_black, opaque_black, transparent_white, transparent_white, transparent_white };
    try std.testing.expectEqualStrings("black", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: a white logo is white" {
    const pixels = [_]u32{ opaque_white, opaque_white, 0x00000000 };
    try std.testing.expectEqualStrings("white", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: a coloured logo is other" {
    const pixels = [_]u32{ opaque_red, opaque_red, opaque_black };
    try std.testing.expectEqualStrings("other", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: a half black, half white logo is other" {
    const pixels = [_]u32{ opaque_black, opaque_black, opaque_white, opaque_white };
    try std.testing.expectEqualStrings("other", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: a white logo with a thin dark shadow is white" {
    var pixels: [9]u32 = @splat(opaque_white);
    pixels[8] = opaque_black;
    try std.testing.expectEqualStrings("white", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: pixels under half alpha are ignored" {
    const pixels = [_]u32{ opaque_black, 0x7fffffff, 0x7fffffff, 0x7fffffff };
    try std.testing.expectEqualStrings("black", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: a fully transparent logo is other" {
    const pixels = [_]u32{ transparent_white, transparent_white };
    try std.testing.expectEqualStrings("other", argbColor(&pixels));
}

test "atolla_logo_color_from_argb: zero dimensions is other" {
    const pixels = [_]u32{opaque_black};
    try std.testing.expectEqualStrings("other", std.mem.span(atolla_logo_color_from_argb(&pixels, 0, 0)));
}

test "atolla_logo_color_from_premultiplied_rgba: a black logo on a transparent background is black" {
    const pixels = [_]u8{ 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0 };
    try std.testing.expectEqualStrings("black", rgbaColor(&pixels));
}

test "atolla_logo_color_from_premultiplied_rgba: a white logo at half alpha is white" {
    const pixels = [_]u8{ 128, 128, 128, 128, 128, 128, 128, 128, 0, 0, 0, 0 };
    try std.testing.expectEqualStrings("white", rgbaColor(&pixels));
}

test "atolla_logo_color_from_premultiplied_rgba: a coloured logo is other" {
    const pixels = [_]u8{ 0xe0, 0x20, 0x20, 255, 0xe0, 0x20, 0x20, 255 };
    try std.testing.expectEqualStrings("other", rgbaColor(&pixels));
}
