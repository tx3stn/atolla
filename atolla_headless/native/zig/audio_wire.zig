const std = @import("std");

pub const version: u16 = 4;

pub const header_bytes = 1 + 4;

const format_bytes = 4 + 2 + 1 + 8;

const chunk_fields_bytes = 8 + format_bytes;

pub const chunk_header_bytes = header_bytes + chunk_fields_bytes;

const hello_payload_bytes = 2 + 2;

pub const key_bytes = 64;

// Opus (RFC 7845 §5.1) and Vorbis (Vorbis I spec §4.2.2) store the channel count in 8 bits
const max_channels = 255;

pub const Key = [key_bytes]u8;

pub const Kind = enum(u8) {
    hello = 1,
    chunk = 2,
    flush = 3,
    key = 4,
};

pub const Sample = enum(u8) {
    s16 = 1,
    s24 = 2,
    s32 = 3,
    f32 = 4,

    pub fn bytes(self: Sample) usize {
        return switch (self) {
            .s16 => 2,
            .s24 => 3,
            .s32, .f32 => 4,
        };
    }
};

pub const Format = struct {
    rate: u32,
    channels: u16,
    sample: Sample,
    channel_mask: u64,

    pub fn bytesPerFrame(self: Format) usize {
        return @as(usize, self.channels) * self.sample.bytes();
    }

    pub fn bytesPerSecond(self: Format) u64 {
        return @as(u64, self.rate) * self.bytesPerFrame();
    }
};

pub const Hello = struct {
    version: u16,
    clock_port: u16,
};

pub const Chunk = struct {
    play_at_ns: u64,
    format: Format,
    bytes: []const u8,
};

pub const Frame = union(Kind) {
    hello: Hello,
    chunk: Chunk,
    flush: void,
    key: Key,
};

pub const ReadError = std.Io.Reader.Error || error{Malformed};

pub fn chunkHeader(buffer: *[chunk_header_bytes]u8, play_at_ns: u64, format: Format, bytes_len: usize) []const u8 {
    buffer[0] = @intFromEnum(Kind.chunk);
    std.mem.writeInt(u32, buffer[1..5], @intCast(chunk_fields_bytes + bytes_len), .big);
    std.mem.writeInt(u64, buffer[5..13], play_at_ns, .big);
    std.mem.writeInt(u32, buffer[13..17], format.rate, .big);
    std.mem.writeInt(u16, buffer[17..19], format.channels, .big);
    buffer[19] = @intFromEnum(format.sample);
    std.mem.writeInt(u64, buffer[20..28], format.channel_mask, .big);

    return buffer;
}

pub fn flushHeader(buffer: *[header_bytes]u8) []const u8 {
    buffer[0] = @intFromEnum(Kind.flush);
    std.mem.writeInt(u32, buffer[1..5], 0, .big);

    return buffer;
}

pub fn writeHello(writer: *std.Io.Writer, hello: Hello) std.Io.Writer.Error!void {
    try writer.writeByte(@intFromEnum(Kind.hello));
    try writer.writeInt(u32, hello_payload_bytes, .big);
    try writer.writeInt(u16, hello.version, .big);
    try writer.writeInt(u16, hello.clock_port, .big);
}

pub fn writeKey(writer: *std.Io.Writer, key: Key) std.Io.Writer.Error!void {
    try writer.writeByte(@intFromEnum(Kind.key));
    try writer.writeInt(u32, key_bytes, .big);
    try writer.writeAll(&key);
}

pub const key_frame_bytes = header_bytes + key_bytes;

pub const KeyFrame = enum { waiting, refused, complete };

const key_header: [header_bytes]u8 = header: {
    var header: [header_bytes]u8 = undefined;
    header[0] = @intFromEnum(Kind.key);
    std.mem.writeInt(u32, header[1..5], key_bytes, .big);

    break :header header;
};

pub fn keyFrameSoFar(received: []const u8) KeyFrame {
    const checked = @min(received.len, header_bytes);
    if (!std.mem.eql(u8, received[0..checked], key_header[0..checked])) return .refused;

    return if (received.len == key_frame_bytes) .complete else .waiting;
}

pub fn read(reader: *std.Io.Reader, buffer: []u8) ReadError!Frame {
    const kind = std.enums.fromInt(Kind, try reader.takeByte()) orelse return error.Malformed;
    const length = try reader.takeInt(u32, .big);

    switch (kind) {
        .hello => {
            if (length < 2) return error.Malformed;

            const given = try reader.takeInt(u16, .big);

            if (given != version) return .{ .hello = .{ .version = given, .clock_port = 0 } };

            if (length != hello_payload_bytes) return error.Malformed;

            return .{ .hello = .{ .version = given, .clock_port = try reader.takeInt(u16, .big) } };
        },
        .chunk => {
            if (length < chunk_fields_bytes or length - chunk_fields_bytes > buffer.len) return error.Malformed;

            const play_at_ns = try reader.takeInt(u64, .big);
            const format = try readFormat(reader);
            const bytes = buffer[0 .. length - chunk_fields_bytes];

            try reader.readSliceAll(bytes);

            return .{ .chunk = .{ .play_at_ns = play_at_ns, .format = format, .bytes = bytes } };
        },
        .flush => {
            if (length != 0) return error.Malformed;

            return .flush;
        },
        .key => {
            if (length != key_bytes) return error.Malformed;

            var key: Key = undefined;
            try reader.readSliceAll(&key);

            return .{ .key = key };
        },
    }
}

fn readFormat(reader: *std.Io.Reader) ReadError!Format {
    const rate = try reader.takeInt(u32, .big);
    const channels = try reader.takeInt(u16, .big);
    const sample = std.enums.fromInt(Sample, try reader.takeByte()) orelse return error.Malformed;
    const channel_mask = try reader.takeInt(u64, .big);

    if (rate == 0 or channels == 0 or channels > max_channels) return error.Malformed;

    return .{ .rate = rate, .channels = channels, .sample = sample, .channel_mask = channel_mask };
}

const testing = std.testing;

const kitchen: Hello = .{ .version = version, .clock_port = 45890 };

const hi_res: Format = .{ .rate = 96000, .channels = 2, .sample = .s24, .channel_mask = 0x3 };

const surround: Format = .{ .rate = 48000, .channels = 6, .sample = .s16, .channel_mask = 0x3f };

const fuzz_corpus = @import("fuzz_corpus.zig");

const hello_frame = [_]u8{ @intFromEnum(Kind.hello), 0, 0, 0, hello_payload_bytes, 0, version, 0xb3, 0x92 };

const chunk_frame = chunk: {
    var header: [chunk_header_bytes]u8 = undefined;

    break :chunk chunkHeader(&header, 81_236_567_890_123, hi_res, 6)[0..chunk_header_bytes].* ++ [_]u8{0} ** 6;
};

const flush_frame = [_]u8{ @intFromEnum(Kind.flush), 0, 0, 0, 0 };

const key_frame = key_header ++ ("0123456789abcdef" ** 4).*;

test "audio_wire: a hello reads back as it was written" {
    var bytes: [64]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writeHello(&writer, kitchen);

    var reader = std.Io.Reader.fixed(writer.buffered());
    var buffer: [16]u8 = undefined;

    try testing.expectEqualDeep(Frame{ .hello = kitchen }, try read(&reader, &buffer));
}

test "audio_wire: a hello from another version reads back as that version" {
    var reader = std.Io.Reader.fixed(&.{ 1, 0, 0, 0, 12, 0, 2, 0xb3, 0x92, 0, 0, 0xbb, 0x80, 0, 2, 0, 16 });
    var buffer: [16]u8 = undefined;

    try testing.expectEqual(2, (try read(&reader, &buffer)).hello.version);
}

test "audio_wire: a hello from another version reads back its version without reading what it claims to carry" {
    var reader = std.Io.Reader.fixed(&.{ 1, 0xff, 0xff, 0xff, 0xff, 0, 2 });
    var buffer: [16]u8 = undefined;

    try testing.expectEqual(2, (try read(&reader, &buffer)).hello.version);
}

test "audio_wire: a chunk reads back with its time, its format and its bytes" {
    var header: [chunk_header_bytes]u8 = undefined;
    const audio = "atolla audio";

    var bytes: [64]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writer.writeAll(chunkHeader(&header, 81_236_567_890_123, surround, audio.len));
    try writer.writeAll(audio);

    var reader = std.Io.Reader.fixed(writer.buffered());
    var buffer: [16]u8 = undefined;
    const frame = try read(&reader, &buffer);

    try testing.expectEqual(81_236_567_890_123, frame.chunk.play_at_ns);
    try testing.expectEqual(surround, frame.chunk.format);
    try testing.expectEqualStrings(audio, frame.chunk.bytes);
}

test "audio_wire: reads frames one after another" {
    var header: [chunk_header_bytes]u8 = undefined;

    var bytes: [128]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writeHello(&writer, kitchen);
    try writer.writeAll(chunkHeader(&header, 1, hi_res, 2));
    try writer.writeAll("ab");
    try writer.writeAll(chunkHeader(&header, 2, surround, 2));
    try writer.writeAll("cd");

    var reader = std.Io.Reader.fixed(writer.buffered());
    var buffer: [16]u8 = undefined;

    try testing.expectEqual(Kind.hello, std.meta.activeTag(try read(&reader, &buffer)));

    const first = (try read(&reader, &buffer)).chunk;
    try testing.expectEqual(hi_res, first.format);
    try testing.expectEqualStrings("ab", first.bytes);

    const second = (try read(&reader, &buffer)).chunk;
    try testing.expectEqual(surround, second.format);
    try testing.expectEqualStrings("cd", second.bytes);
}

test "audio_wire: a flush reads back as a flush" {
    var header: [header_bytes]u8 = undefined;
    var reader = std.Io.Reader.fixed(flushHeader(&header));
    var buffer: [16]u8 = undefined;

    try testing.expectEqual(Frame.flush, try read(&reader, &buffer));
}

test "audio_wire: refuses a flush that carries a payload" {
    var reader = std.Io.Reader.fixed(&.{ 3, 0, 0, 0, 1, 0 });
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: refuses a chunk longer than the buffer it would be read into" {
    var header: [chunk_header_bytes]u8 = undefined;

    var bytes: [64]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writer.writeAll(chunkHeader(&header, 1, hi_res, 17));
    try writer.splatByteAll(0, 17);

    var reader = std.Io.Reader.fixed(writer.buffered());
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: refuses a chunk in a sample format it does not know" {
    var header: [chunk_header_bytes]u8 = undefined;
    _ = chunkHeader(&header, 1, hi_res, 0);
    header[19] = 9;

    var reader = std.Io.Reader.fixed(&header);
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: refuses a chunk whose format has no rate or no channels" {
    var header: [chunk_header_bytes]u8 = undefined;
    var buffer: [16]u8 = undefined;

    var reader = std.Io.Reader.fixed(chunkHeader(&header, 1, .{ .rate = 0, .channels = 2, .sample = .s16, .channel_mask = 0 }, 0));
    try testing.expectError(error.Malformed, read(&reader, &buffer));

    reader = std.Io.Reader.fixed(chunkHeader(&header, 1, .{ .rate = 48000, .channels = 0, .sample = .s16, .channel_mask = 0 }, 0));
    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: refuses a frame of a kind it does not know" {
    var reader = std.Io.Reader.fixed(&.{ 9, 0, 0, 0, 0 });
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: refuses a hello whose length is not a hello's" {
    var reader = std.Io.Reader.fixed(&.{ 1, 0, 0, 0, 3, 0, 4, 0xb3 });
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: a key reads back as it was written" {
    const key: Key = ("0123456789abcdef" ** 4).*;

    var bytes: [128]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writeKey(&writer, key);

    var reader = std.Io.Reader.fixed(writer.buffered());
    var buffer: [16]u8 = undefined;

    try testing.expectEqualDeep(Frame{ .key = key }, try read(&reader, &buffer));
}

test "audio_wire: refuses a key whose length is not a key's" {
    var reader = std.Io.Reader.fixed(&.{ 4, 0, 0, 0, 2, 'a', 'b' });
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: a key frame as writeKey wrote it is complete" {
    const key: Key = ("0123456789abcdef" ** 4).*;

    var bytes: [128]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writeKey(&writer, key);

    try testing.expectEqual(KeyFrame.complete, keyFrameSoFar(writer.buffered()));
}

test "audio_wire: a key frame not yet whole is waiting" {
    const key: Key = ("0123456789abcdef" ** 4).*;

    var bytes: [128]u8 = undefined;
    var writer = std.Io.Writer.fixed(&bytes);

    try writeKey(&writer, key);

    try testing.expectEqual(KeyFrame.waiting, keyFrameSoFar(writer.buffered()[0 .. key_frame_bytes - 1]));
}

test "audio_wire: a hello where a key frame should be is refused at its first byte" {
    try testing.expectEqual(KeyFrame.refused, keyFrameSoFar(&.{@intFromEnum(Kind.hello)}));
}

test "audio_wire: a key frame claiming another length is refused at its length" {
    try testing.expectEqual(KeyFrame.refused, keyFrameSoFar(&.{ @intFromEnum(Kind.key), 0xff }));
    try testing.expectEqual(KeyFrame.refused, keyFrameSoFar(&.{ @intFromEnum(Kind.key), 0, 0, 0, key_bytes - 1 }));
}

test "audio_wire: reads a chunk with as many channels as a decoder produces, and refuses one with more" {
    var header: [chunk_header_bytes]u8 = undefined;
    var buffer: [16]u8 = undefined;

    const widest: Format = .{ .rate = 48000, .channels = 255, .sample = .s16, .channel_mask = 0 };
    var widest_reader = std.Io.Reader.fixed(chunkHeader(&header, 1, widest, 0));
    try testing.expectEqual(widest, (try read(&widest_reader, &buffer)).chunk.format);

    const wider: Format = .{ .rate = 48000, .channels = 256, .sample = .s16, .channel_mask = 0 };
    var wider_reader = std.Io.Reader.fixed(chunkHeader(&header, 1, wider, 0));
    try testing.expectError(error.Malformed, read(&wider_reader, &buffer));
}

test "audio_wire: refuses a chunk too short to carry its time and format" {
    var reader = std.Io.Reader.fixed(&.{ 2, 0, 0, 0, 4, 0, 0, 0, 1 });
    var buffer: [16]u8 = undefined;

    try testing.expectError(error.Malformed, read(&reader, &buffer));
}

test "audio_wire: a format knows how many bytes a frame and a second of it take" {
    try testing.expectEqual(6, hi_res.bytesPerFrame());
    try testing.expectEqual(576_000, hi_res.bytesPerSecond());
    try testing.expectEqual(12, surround.bytesPerFrame());
}

test "audio_wire: fuzz any bytes where a key frame should be" {
    try testing.fuzz({}, checksAnyKeyFrame, .{ .corpus = &.{
        fuzz_corpus.seed(&key_frame),
        fuzz_corpus.seed(&hello_frame),
    } });
}

fn checksAnyKeyFrame(_: void, smith: *testing.Smith) !void {
    var buffer: [key_frame_bytes]u8 = undefined;
    const received = buffer[0..smith.slice(&buffer)];

    for (0..received.len + 1) |len| _ = keyFrameSoFar(received[0..len]);
}

test "audio_wire: fuzz any stream a source sends" {
    try testing.fuzz({}, readsAnyStream, .{ .corpus = &.{
        fuzz_corpus.seed(&(hello_frame ++ chunk_frame ++ flush_frame)),
        fuzz_corpus.seed(&(hello_frame ++ key_frame)),
    } });
}

fn readsAnyStream(_: void, smith: *testing.Smith) !void {
    var input: [16 * 1024]u8 = undefined;
    var reader = std.Io.Reader.fixed(input[0..smith.slice(&input)]);
    var chunk_buffer: [4 * 1024]u8 = undefined;

    while (true) _ = read(&reader, &chunk_buffer) catch return;
}
