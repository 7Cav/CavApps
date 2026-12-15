"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const axios = require("axios");
const {
  getCachedMedalRecipientRoster,
} = require("../controllers/cacheManager");

const combat = {
  profiles: {
    1001: {
      user: {
        userId: "9001",
        username: "Combat.C",
        email: "omit@example.test",
      },
      rank: {
        rankId: "20",
        rankShort: "SPC",
        rankFull: "Specialist",
        rankImageUrl: "https://example.test/rank",
      },
      realName: "Casey Morgan Combat",
      roster: "ROSTER_TYPE_COMBAT",
      primary: { positionId: "11", positionTitle: "Trooper", notes: "omit" },
      secondaries: [
        { positionId: "21", positionTitle: "Instructor", notes: "omit" },
      ],
      discordId: "synthetic-discord",
      uniformUrl: "https://example.test/uniform",
      joinDate: "2020-01-01",
      consoleGamertag: "synthetic-gamertag",
    },
  },
};
const reserve = {
  profiles: {
    1002: {
      user: { userId: 9002, username: "Reserve.R" },
      rank: { rankId: 18, rankShort: "SGT", rankFull: "Sergeant" },
      realName: "Riley Reserve",
      roster: "ROSTER_TYPE_RESERVE",
      primary: null,
      secondaries: {
        billet: { positionId: 32, positionTitle: "Clerk", notes: "omit" },
      },
    },
  },
};
const available = {
  status: 200,
  body: {
    profiles: {
      1001: {
        user: { userId: "9001", username: "Combat.C" },
        rank: { rankId: "20", rankShort: "SPC", rankFull: "Specialist" },
        realName: "Casey Morgan Combat",
        roster: "ROSTER_TYPE_COMBAT",
        primary: { positionId: "11", positionTitle: "Trooper" },
        secondaries: [{ positionId: "21", positionTitle: "Instructor" }],
      },
      1002: {
        user: { userId: 9002, username: "Reserve.R" },
        rank: { rankId: 18, rankShort: "SGT", rankFull: "Sergeant" },
        realName: "Riley Reserve",
        roster: "ROSTER_TYPE_RESERVE",
        primary: null,
        secondaries: { billet: { positionId: 32, positionTitle: "Clerk" } },
      },
    },
  },
};
const unavailable = { status: 503, body: "Cache is empty" };

test(
  "the authenticated Medal route returns only worksheet fields after shared recovery and on cache hits",
  { timeout: 10_000 },
  async (t) => {
    const token = "test-medal-route";
    const previousToken = process.env.CLIENT_TOKEN;
    process.env.CLIENT_TOKEN = token;
    t.after(() => {
      if (previousToken === undefined) delete process.env.CLIENT_TOKEN;
      else process.env.CLIENT_TOKEN = previousToken;
    });
    const app = require("../server");
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(
      () =>
        new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        }),
    );

    const client = axios.create({
      baseURL: `http://127.0.0.1:${server.address().port}`,
      proxy: false,
      validateStatus: () => true,
    });
    const getRoster = async (authorization = token) => {
      const { status, data } = await client.get("/roster/medal-recipients", {
        headers: { Authorization: authorization },
      });
      return { status, body: data };
    };

    const fullRoster = structuredClone({
      profiles: { ...combat.profiles, ...reserve.profiles },
    });
    let upstreamCalls = 0;
    let readCombat = () => {
      throw new Error("feed unavailable");
    };
    const originalAdapter = axios.defaults.adapter;
    axios.defaults.adapter = async ({ url }) => {
      upstreamCalls++;
      if (url.endsWith("/1/lite")) return { data: await readCombat() };
      return { data: url.endsWith("/2/lite") ? reserve : { profiles: {} } };
    };
    t.after(() => {
      axios.defaults.adapter = originalAdapter;
    });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const advance = (ms) => {
      now += ms;
      t.mock.timers.tick(ms);
    };

    assert.deepEqual(await getRoster("incorrect"), {
      status: 403,
      body: "Forbidden",
    });
    assert.equal(upstreamCalls, 0);
    assert.deepEqual(await getRoster(), unavailable);
    assert.equal(upstreamCalls, 5);

    // After cooldown, Try Again itself starts the successful recovery. Its
    // first caller times out, but later callers can still receive the same batch.
    advance(30_000);
    const heldCombat = Promise.withResolvers();
    t.after(() => heldCombat.resolve(combat));
    readCombat = () => heldCombat.promise;
    const firstArrival = once(server, "request");
    const first = getRoster();
    await firstArrival;
    advance(5_000);
    assert.deepEqual(await first, unavailable);
    assert.equal(upstreamCalls, 10);

    const waiters = [];
    for (let i = 0; i < 3; i++) {
      const arrival = once(server, "request");
      waiters.push(getRoster());
      await arrival;
    }
    advance(4_999);
    heldCombat.resolve(combat);
    for (const response of await Promise.all(waiters))
      assert.deepEqual(response, available, "recovered roster");
    assert.deepEqual(await getRoster(), available, "cached roster");
    assert.deepEqual(getCachedMedalRecipientRoster(), fullRoster);
    assert.equal(
      upstreamCalls,
      10,
      "all HTTP callers shared the five feeds started by Try Again",
    );
  },
);
