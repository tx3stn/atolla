const std = @import("std");
const credentials = @import("credentials.zig");

pub const Admission = union(enum) {
    admitted,
    in_use: credentials.Controller,
};

pub const Driver = struct {
    current: ?credentials.Controller = null,
    mutex: std.Io.Mutex = .init,

    pub fn check(self: *Driver, io: std.Io, controller: *const credentials.Controller) Admission {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        const driver = self.current orelse return .admitted;
        if (std.mem.eql(u8, driver.id(), controller.id())) return .admitted;

        return .{ .in_use = driver };
    }

    pub fn claim(self: *Driver, io: std.Io, controller: *const credentials.Controller, take_over: bool) Admission {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        if (self.current) |driver| {
            if (!take_over and !std.mem.eql(u8, driver.id(), controller.id())) return .{ .in_use = driver };
        }

        self.current = controller.*;

        return .admitted;
    }
};

const testing = std.testing;

const phone = credentials.Controller.init("phone-1", "pixel 9").?;
const tablet = credentials.Controller.init("tablet-1", "lounge tablet").?;

fn expectInUseBy(expected: *const credentials.Controller, admission: Admission) !void {
    switch (admission) {
        .admitted => return error.TestExpectedInUse,
        .in_use => |driver| try testing.expectEqualStrings(expected.name(), driver.name()),
    }
}

test "driver: the first claim takes a player nobody drives" {
    var driver: Driver = .{};

    try testing.expectEqual(Admission.admitted, driver.claim(testing.io, &phone, false));
    try expectInUseBy(&phone, driver.check(testing.io, &tablet));
}

test "driver: the driver's own claim keeps the player" {
    var driver: Driver = .{};
    _ = driver.claim(testing.io, &phone, false);

    try testing.expectEqual(Admission.admitted, driver.claim(testing.io, &phone, false));
}

test "driver: another controller's claim is refused, naming the driver" {
    var driver: Driver = .{};
    _ = driver.claim(testing.io, &phone, false);

    try expectInUseBy(&phone, driver.claim(testing.io, &tablet, false));
    try testing.expectEqual(Admission.admitted, driver.check(testing.io, &phone));
}

test "driver: another controller's claim that takes over makes it the driver" {
    var driver: Driver = .{};
    _ = driver.claim(testing.io, &phone, false);

    try testing.expectEqual(Admission.admitted, driver.claim(testing.io, &tablet, true));
    try expectInUseBy(&tablet, driver.check(testing.io, &phone));
}

test "driver: any controller's command is admitted while nobody drives" {
    var driver: Driver = .{};

    try testing.expectEqual(Admission.admitted, driver.check(testing.io, &phone));
    try testing.expectEqual(Admission.admitted, driver.check(testing.io, &tablet));
}

test "driver: a command is admitted from the driver and refused from anyone else" {
    var driver: Driver = .{};
    _ = driver.claim(testing.io, &phone, false);

    try testing.expectEqual(Admission.admitted, driver.check(testing.io, &phone));
    try expectInUseBy(&phone, driver.check(testing.io, &tablet));
}
