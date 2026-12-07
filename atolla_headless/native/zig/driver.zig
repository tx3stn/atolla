const std = @import("std");
const credentials = @import("credentials.zig");

pub const Admission = union(enum) {
    admitted,
    now_driving: Change,
    in_use: credentials.Controller,
};

pub const Change = struct {
    driver: *Driver,

    pub fn release(self: Change, io: std.Io) void {
        self.driver.changing.unlock(io);
    }
};

pub const Driver = struct {
    changing: std.Io.Mutex = .init,
    current: ?credentials.Controller = null,
    mutex: std.Io.Mutex = .init,

    pub fn check(self: *Driver, io: std.Io, controller: *const credentials.Controller) Admission {
        if (self.get(io)) |driver| return admissionFor(driver, controller);

        self.changing.lockUncancelable(io);

        if (self.get(io)) |driver| {
            self.changing.unlock(io);
            return admissionFor(driver, controller);
        }

        self.set(io, controller);

        return .{ .now_driving = .{ .driver = self } };
    }

    pub fn takeOver(self: *Driver, io: std.Io, controller: *const credentials.Controller) Change {
        self.changing.lockUncancelable(io);
        self.set(io, controller);

        return .{ .driver = self };
    }

    fn get(self: *Driver, io: std.Io) ?credentials.Controller {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        return self.current;
    }

    fn set(self: *Driver, io: std.Io, controller: *const credentials.Controller) void {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        self.current = controller.*;
    }
};

fn admissionFor(driver: credentials.Controller, controller: *const credentials.Controller) Admission {
    if (std.mem.eql(u8, driver.id(), controller.id())) return .admitted;

    return .{ .in_use = driver };
}

const testing = std.testing;

const phone = credentials.Controller.init("phone-1", "pixel 9").?;
const tablet = credentials.Controller.init("tablet-1", "lounge tablet").?;

fn expectAdmitted(admission: Admission) !void {
    switch (admission) {
        .admitted => {},
        .now_driving => |change| {
            change.release(testing.io);
            return error.TestExpectedAdmitted;
        },
        .in_use => return error.TestExpectedAdmitted,
    }
}

fn expectInUseBy(expected: *const credentials.Controller, admission: Admission) !void {
    switch (admission) {
        .admitted => return error.TestExpectedInUse,
        .now_driving => |change| {
            change.release(testing.io);
            return error.TestExpectedInUse;
        },
        .in_use => |driver| try testing.expectEqualStrings(expected.name(), driver.name()),
    }
}

fn expectNowDriving(admission: Admission) !void {
    switch (admission) {
        .admitted, .in_use => return error.TestExpectedNowDriving,
        .now_driving => |change| change.release(testing.io),
    }
}

fn drive(driver: *Driver, controller: *const credentials.Controller) void {
    switch (driver.check(testing.io, controller)) {
        .admitted, .in_use => {},
        .now_driving => |change| change.release(testing.io),
    }
}

test "driver: the first controller to use a player nobody drives becomes its driver" {
    var driver: Driver = .{};

    try expectNowDriving(driver.check(testing.io, &phone));
    try expectInUseBy(&phone, driver.check(testing.io, &tablet));
}

test "driver: the driver is admitted" {
    var driver: Driver = .{};
    drive(&driver, &phone);

    try expectAdmitted(driver.check(testing.io, &phone));
}

test "driver: a takeover makes its controller the driver and refuses the one before" {
    var driver: Driver = .{};
    drive(&driver, &phone);

    driver.takeOver(testing.io, &tablet).release(testing.io);

    try expectAdmitted(driver.check(testing.io, &tablet));
    try expectInUseBy(&tablet, driver.check(testing.io, &phone));
}

test "driver: a takeover of a player nobody drives makes its controller the driver" {
    var driver: Driver = .{};

    driver.takeOver(testing.io, &tablet).release(testing.io);

    try expectInUseBy(&tablet, driver.check(testing.io, &phone));
}

const Contender = struct {
    driver: *Driver,
    done: std.atomic.Value(bool) = .init(false),
    admission: ?Admission = null,

    fn check(self: *Contender) void {
        self.admission = self.driver.check(testing.io, &phone);
        self.done.store(true, .release);
    }

    fn takeOver(self: *Contender) void {
        self.driver.takeOver(testing.io, &phone).release(testing.io);
        self.done.store(true, .release);
    }
};

test "driver: a takeover waits until the change before it is released" {
    var driver: Driver = .{};
    const first = driver.takeOver(testing.io, &tablet);

    var contender: Contender = .{ .driver = &driver };
    const thread = try std.Thread.spawn(.{}, Contender.takeOver, .{&contender});

    testing.io.sleep(.fromMilliseconds(50), .awake) catch {};
    try testing.expect(!contender.done.load(.acquire));

    first.release(testing.io);
    thread.join();

    try expectInUseBy(&phone, driver.check(testing.io, &tablet));
}

test "driver: a first use that waited on a takeover keeps the driver it made" {
    var driver: Driver = .{};
    driver.changing.lockUncancelable(testing.io);

    var contender: Contender = .{ .driver = &driver };
    const thread = try std.Thread.spawn(.{}, Contender.check, .{&contender});

    testing.io.sleep(.fromMilliseconds(50), .awake) catch {};
    try testing.expect(!contender.done.load(.acquire));

    driver.set(testing.io, &tablet);
    driver.changing.unlock(testing.io);
    thread.join();

    try expectInUseBy(&tablet, contender.admission.?);
}
