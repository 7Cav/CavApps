"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const { test } = require("node:test");
const axios = require("axios");
const cacheManager = require("../controllers/cacheManager");

const combat = { profiles: { 1001: { user: { username: "Combat.C" } } } };
const reserve = { profiles: { 1002: { user: { username: "Reserve.R" } } } };
const available = {
  status: 200,
  body: { profiles: { ...combat.profiles, ...reserve.profiles } },
};
const unavailable = { status: 503, body: "Cache is empty" };

test(
  "authenticated Medal requests share recovery and keep independent HTTP deadlines",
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
    advance(29_999);
    assert.deepEqual(await getRoster(), unavailable);
    assert.equal(upstreamCalls, 5, "cooldown suppresses upstream traffic");

    // A scheduled batch can start during cooldown. The authorized request must
    // join it, even while another HTTP request completes at the token gate.
    const scheduledCombat = Promise.withResolvers();
    t.after(() => scheduledCombat.resolve(combat));
    readCombat = () => scheduledCombat.promise;
    const scheduled = cacheManager.updateMedalRecipientRosterCache();
    const scheduledArrival = once(server, "request");
    const joined = getRoster();
    const [, joinedResponse] = await scheduledArrival;
    assert.equal((await getRoster("incorrect")).status, 403);
    assert.equal(
      joinedResponse.writableEnded,
      false,
      "wait for the scheduled feed",
    );
    scheduledCombat.resolve({ profiles: null });
    assert.equal(await scheduled, null);
    assert.deepEqual(await joined, unavailable);
    assert.equal(upstreamCalls, 10);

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
    assert.equal(upstreamCalls, 15);

    const waiters = [];
    for (let i = 0; i < 3; i++) {
      const arrival = once(server, "request");
      waiters.push(getRoster());
      await arrival;
    }
    advance(4_999);
    heldCombat.resolve(combat);
    for (const response of await Promise.all(waiters))
      assert.deepEqual(response, available);
    assert.deepEqual(await getRoster(), available);
    assert.equal(
      upstreamCalls,
      15,
      "all HTTP callers shared the five feeds started by Try Again",
    );

    // The warm endpoint answers even before a failing background feed is released.
    const backgroundCombat = Promise.withResolvers();
    t.after(() => backgroundCombat.resolve(combat));
    readCombat = () => backgroundCombat.promise;
    const background = cacheManager.updateMedalRecipientRosterCache();
    assert.deepEqual(await getRoster(), available);
    backgroundCombat.reject(new Error("feed unavailable"));
    assert.equal(await background, null);
    assert.deepEqual(await getRoster(), available);
    assert.equal(upstreamCalls, 20, "warm reads launch no upstream requests");
  },
);
