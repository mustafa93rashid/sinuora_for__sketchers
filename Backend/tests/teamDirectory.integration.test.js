const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const net = require("node:net");
const mongoose = require("mongoose");
const { MongoClient } = require("mongodb");
const User = require("../src/models/user.model");

// ==================== /users/team Access + Field-Whitelist ====================
// Covers the Overview hero banner's team-presence strip widening this
// route from superadmin/manager/saler to every authenticated role: a
// previously-blocked role (follow-up) must now succeed, and - this is the
// part that actually matters for safety - the response must never leak
// anything beyond the explicit name/role/avatar/presence whitelist, no
// matter which role asks, and must never include an inactive or
// soft-deleted employee.

test("GET /users/team on an isolated MongoDB replica set", { skip: !process.env.MONGOD_BINARY, timeout: 120000 }, async (t) => {
  const portServer = net.createServer().listen(0, "127.0.0.1");
  await once(portServer, "listening");
  const port = portServer.address().port;
  await new Promise((resolve) => portServer.close(resolve));
  const dataPath = mkdtempSync(join(tmpdir(), "sfs-team-directory-tests-"));
  const processHandle = spawn(process.env.MONGOD_BINARY, ["--dbpath", dataPath, "--port", String(port), "--bind_ip", "127.0.0.1", "--replSet", "sfsTeamDirectoryTest", "--logpath", join(dataPath, "mongo.log")], { windowsHide: true, stdio: "ignore" });
  let server;
  let socketServer;
  t.after(async () => {
    if (socketServer) await new Promise((resolve) => socketServer.close(resolve));
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    if (processHandle.exitCode === null) {
      const exited = once(processHandle, "exit");
      processHandle.kill();
      await exited;
    }
  });
  const bootstrap = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 15000 });
  await bootstrap.connect();
  await bootstrap.db("admin").command({ replSetInitiate: { _id: "sfsTeamDirectoryTest", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
  await bootstrap.close();
  await mongoose.connect(`mongodb://127.0.0.1:${port}/sfs_team_directory_test?replicaSet=sfsTeamDirectoryTest`, { serverSelectionTimeoutMS: 20000 });
  await User.init();

  process.env.NODE_ENV = "test";
  process.env.REFRESH_JWT_SECRET_KEY = "isolated-refresh-secret-not-for-deployment";
  process.env.JWT_SECRET_KEY = "isolated-test-secret-not-for-deployment";
  process.env.DOTENV_CONFIG_QUIET = "true";
  const { app } = require("../src/app");
  const jwtService = require("../src/utils/jwtService");

  const requester = { _id: new mongoose.Types.ObjectId(), role: "follow-up" };
  const rosterManager = { _id: new mongoose.Types.ObjectId(), role: "manager" };
  const rosterSaler = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const inactiveUser = { _id: new mongoose.Types.ObjectId(), role: "saler" };
  const deletedUser = { _id: new mongoose.Types.ObjectId(), role: "saler" };

  await User.collection.insertOne({
    ...requester,
    fullName: "Requester Follow Up",
    email: `${requester._id}@example.test`,
    phone: "07700000000",
    employeeId: "SNR-0001",
    avatar: { url: null },
    isActive: true,
    isAccountActivated: true,
  });
  await User.collection.insertOne({
    ...rosterManager,
    fullName: "Ahmad Manager",
    email: `${rosterManager._id}@example.test`,
    phone: "07700000001",
    employeeId: "SNR-0002",
    avatar: { url: "https://example.test/ahmad.jpg" },
    isActive: true,
    isAccountActivated: true,
  });
  await User.collection.insertOne({
    ...rosterSaler,
    fullName: "Baraa Saler",
    email: `${rosterSaler._id}@example.test`,
    phone: "07700000002",
    employeeId: "SNR-0003",
    avatar: { url: null },
    isActive: true,
    isAccountActivated: true,
  });
  await User.collection.insertOne({
    ...inactiveUser,
    fullName: "Zahra Inactive",
    email: `${inactiveUser._id}@example.test`,
    avatar: { url: null },
    isActive: false,
    isAccountActivated: true,
  });
  await User.collection.insertOne({
    ...deletedUser,
    fullName: "Zaid Deleted",
    email: `${deletedUser._id}@example.test`,
    avatar: { url: null },
    isActive: true,
    isAccountActivated: true,
    deletedAt: new Date(),
  });

  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  socketServer = require("../src/config/socket").initializeSocket(server);

  const request = async (user, path) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/users${path}`, {
      headers: user
        ? { Authorization: `Bearer ${jwtService.generateAccessToken({ id: String(user._id), role: user.role, ver: 0 })}` }
        : {},
    });
    return { status: response.status, data: await response.json() };
  };

  await t.test("a role that was previously blocked (follow-up) can now read the team directory", async () => {
    const { status } = await request(requester, "/team");
    assert.equal(status, 200);
  });

  await t.test("an unauthenticated request is still rejected", async () => {
    const { status } = await request(null, "/team");
    assert.equal(status, 401);
  });

  await t.test("the response excludes inactive and soft-deleted employees", async () => {
    const { data } = await request(requester, "/team");
    const names = data.data.map((u) => u.fullName);
    assert.ok(!names.includes("Zahra Inactive"));
    assert.ok(!names.includes("Zaid Deleted"));
    assert.ok(names.includes("Ahmad Manager"));
    assert.ok(names.includes("Baraa Saler"));
  });

  await t.test("each entry exposes only the name/role/avatar/presence whitelist - nothing sensitive", async () => {
    const { data } = await request(requester, "/team");
    for (const entry of data.data) {
      assert.deepEqual(Object.keys(entry).sort(), ["_id", "avatar", "fullName", "presence", "role"]);
      assert.ok(["online", "idle", "offline"].includes(entry.presence));
    }
  });
});
