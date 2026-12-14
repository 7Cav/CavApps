"use strict";

const assert = require("assert");
const axios = require("axios");
const dns = require("dns");
const http = require("http");
const net = require("net");
const tls = require("tls");
const { mock } = require("node:test");
const { setImmediate: nextTurn } = require("node:timers/promises");
const { format } = require("node:util");

const SENTINEL = "SENTINEL-MEDAL-RECIPIENT-TOKEN";

// cacheManager reads API_TOKEN when it is first required.
process.env.API_TOKEN = SENTINEL;

const cacheManager = require("./cacheManager");

const rosterResponses = {
  "/api/v1/roster/1/lite": {
    profiles: {
      1001: {
        user: {
          userId: "1001",
          username: "Combat.C",
        },
        rank: {
          rankShort: "SPC",
          rankFull: "Specialist",
        },
        realName: "Casey Combat",
        roster: "ROSTER_TYPE_COMBAT",
        primary: {
          positionTitle: "Trooper",
        },
      },
    },
  },

  "/api/v1/roster/2/lite": {
    profiles: {
      1002: {
        user: {
          userId: "1002",
          username: "Reserve.R",
        },
        rank: {
          rankShort: "SGT",
          rankFull: "Sergeant",
        },
        realName: "Riley Reserve",
        roster: "ROSTER_TYPE_RESERVE",
        primary: {
          positionTitle: "Reservist",
        },
      },
    },
  },

  "/api/v1/roster/3/lite": {
    profiles: {
      1003: {
        user: {
          userId: "1003",
          username: "Eloa.E",
        },
        rank: {
          rankShort: "CPL",
          rankFull: "Corporal",
        },
        realName: "Elliot Eloa",
        roster: "ROSTER_TYPE_ELOA",
        primary: {
          positionTitle: "ELOA",
        },
      },
    },
  },

  "/api/v1/roster/4/lite": {
    profiles: {
      1004: {
        user: {
          userId: "1004",
          username: "Honor.H",
        },
        rank: {
          rankShort: "1SG",
          rankFull: "First Sergeant",
        },
        realName: "Harper Honor",
        roster: "ROSTER_TYPE_WALL_OF_HONOR",
        primary: {
          positionTitle: "Wall of Honor",
        },
      },
    },
  },

  "/api/v1/roster/6/lite": {
    profiles: {
      1005: {
        user: {
          userId: "1005",
          username: "Retired.R",
        },
        rank: {
          rankShort: "MAJ",
          rankFull: "Major",
        },
        realName: "Robin Retired",
        roster: "ROSTER_TYPE_PAST_MEMBERS",
        primary: {
          positionTitle: "Retired",
        },
      },

      1006: {
        user: {
          userId: "1006",
          username: "Discharged.D",
        },
        rank: {
          rankShort: "CPL",
          rankFull: "Corporal",
        },
        realName: "Dana Discharged",
        roster: "ROSTER_TYPE_PAST_MEMBERS",
        primary: {
          positionTitle: "Discharged",
        },
      },

      1007: {
        user: {
          userId: "1007",
          username: "Dishonorable.D",
        },
        rank: {
          rankShort: "PVT",
          rankFull: "Private",
        },
        realName: "Drew Dishonorable",
        roster: "ROSTER_TYPE_PAST_MEMBERS",
        primary: {
          positionTitle: "Dishonorably Discharged",
        },
      },
    },
  },
};

const startStub = async () => {
  const requestsSeen = [];
  const authHeadersSeen = [];

  const server = http.createServer((req, res) => {
    requestsSeen.push(req.url);
    authHeadersSeen.push(req.headers.authorization);

    const response = rosterResponses[req.url];

    if (!response) {
      res.writeHead(404, {
        "Content-Type": "application/json",
      });

      res.end('{"error":"not found"}');
      return;
    }

    res.writeHead(200, {
      "Content-Type": "application/json",
    });

    res.end(JSON.stringify(response));
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  return {
    server,
    port: server.address().port,
    requestsSeen,
    authHeadersSeen,
  };
};

const redirectUpstreamTo = (port) => {
  const realLookup = dns.lookup;
  const realConnect = tls.connect;

  dns.lookup = function (hostname, options, callback) {
    if (hostname !== "api.7cav.us") {
      return realLookup.apply(this, arguments);
    }

    if (typeof options === "function") {
      callback = options;
      options = {};
    }

    return options && options.all
      ? callback(null, [
          {
            address: "127.0.0.1",
            family: 4,
          },
        ])
      : callback(null, "127.0.0.1", 4);
  };

  tls.connect = function (options, callback) {
    if (!options || Number(options.port) !== 443) {
      return realConnect.call(this, options, callback);
    }

    const socket = net.connect(port, "127.0.0.1");

    socket.on("connect", () => {
      socket.authorized = true;
      socket.encrypted = true;
      socket.getPeerCertificate = () => ({});
      socket.getSession = () => undefined;
      socket.getProtocol = () => "TLSv1.3";
      socket.isSessionReused = () => false;
      socket.emit("secureConnect");
    });

    if (typeof callback === "function") {
      socket.once("secureConnect", callback);
    }

    return socket;
  };

  return () => {
    dns.lookup = realLookup;
    tls.connect = realConnect;
  };
};

async function testRefreshCoordination() {
  const {
    updateMedalRecipientRosterCache: refresh,
    recoverMedalRecipientRosterCache: recover,
    getCachedMedalRecipientRoster: snapshot,
    cacheTime,
  } = cacheManager;
  const combat = "/api/v1/roster/1/lite";
  const reserve = "/api/v1/roster/2/lite";
  let now = 1000;
  let requests = 0;
  const available = (path) => rosterResponses[path];
  let respond = (path) => {
    if (path === combat) throw new Error(SENTINEL);
    return available(path);
  };
  const originalAdapter = axios.defaults.adapter;
  // Control final transport outcomes here. The HTTP stub below separately
  // exercises the real Axios transport, source URLs, headers and filtering.
  axios.defaults.adapter = async ({ url }) => {
    requests++;
    return { data: await respond(new URL(url).pathname) };
  };
  const clock = mock.method(performance, "now", () => now);
  const wallClock = mock.method(Date, "now", () => 1_000_000 + now);
  const errors = mock.method(console, "error", () => {});
  try {
    assert.strictEqual(await refresh(), null);
    assert.strictEqual(snapshot(), undefined);
    assert.strictEqual(cacheTime.medalRecipients, undefined);
    assert.strictEqual(await recover(), null);
    assert.strictEqual(requests, 5, "cold failure starts a recovery cooldown");

    // A scheduled retry may start during cooldown. Combat fails immediately,
    // but Reserve is still pending when the ten recovery callers arrive.
    const reserveGate = Promise.withResolvers();
    respond = (path) => {
      if (path === reserve) return reserveGate.promise;
      if (path === combat)
        throw new axios.AxiosError(
          "Request failed with status code 401",
          "ERR_BAD_REQUEST",
          { headers: { Authorization: `Bearer ${SENTINEL}` } },
          null,
          { status: 401 },
        );
      return available(path);
    };
    const scheduled = refresh();
    await nextTurn(); // Drain the rejected feed's promise handlers.
    let finished = 0;
    const callers = Array.from({ length: 10 }, () =>
      recover().then((result) => {
        finished++;
        return result;
      }),
    );
    await nextTurn();
    assert.strictEqual(
      finished,
      0,
      "recovery waits for the active batch, even during cooldown",
    );
    now += 60_000;
    reserveGate.resolve(available(reserve));
    assert.ok(
      (await Promise.all([scheduled, ...callers])).every(
        (result) => result === null,
      ),
    );
    assert.strictEqual(
      requests,
      10,
      "ten callers joined one five-source refresh",
    );
    assert.strictEqual(snapshot(), undefined);

    now += 29_999;
    assert.strictEqual(await recover(), null);
    assert.strictEqual(
      requests,
      10,
      "cooldown starts when the last feed settles",
    );
    now++;
    respond = () => ({ profiles: {} });
    const retries = Array.from({ length: 10 }, recover);
    const [recovered, ...joined] = await Promise.all([...retries, refresh()]);
    assert.deepStrictEqual(
      recovered,
      { profiles: {} },
      "empty profile maps are a valid snapshot",
    );
    assert.ok(joined.every((result) => result === recovered));
    assert.strictEqual(
      requests,
      15,
      "at 30 seconds recovery starts one batch and the scheduler joins it",
    );
    const publishedAt = cacheTime.medalRecipients;
    assert.strictEqual(publishedAt, Date.now());
    now++;

    const backgroundGate = Promise.withResolvers();
    respond = (path) =>
      path === combat ? backgroundGate.promise : available(path);
    const background = refresh();
    assert.strictEqual(
      await Promise.race([recover(), nextTurn()]),
      recovered,
      "an existing snapshot is available while a background refresh is pending",
    );
    backgroundGate.reject(
      new axios.AxiosError("timeout of 5000ms exceeded", "ECONNABORTED"),
    );
    assert.strictEqual(await background, null);
    assert.strictEqual(requests, 20);
    assert.strictEqual(await recover(), recovered);
    assert.strictEqual(cacheTime.medalRecipients, publishedAt);

    for (const [id, data] of [
      [1, {}],
      [2, { profiles: null }],
      [3, { profiles: [] }],
      [4, { profiles: "invalid" }],
      [6, {}],
    ]) {
      respond = (path) =>
        path === `/api/v1/roster/${id}/lite` ? data : available(path);
      assert.strictEqual(
        await refresh(),
        null,
        `roster ${id} must supply a profiles object`,
      );
      assert.strictEqual(snapshot(), recovered);
      assert.strictEqual(cacheTime.medalRecipients, publishedAt);
    }
    // A successful scheduled refresh during cooldown replaces the snapshot.
    // The Retired source still wins a shared profile ID over Combat.
    respond = (path) =>
      path === combat
        ? { profiles: { 1005: available(combat).profiles[1001] } }
        : available(path);
    const replacement = await refresh();
    assert.deepStrictEqual(
      replacement.profiles[1005],
      available("/api/v1/roster/6/lite").profiles[1005],
    );
    assert.strictEqual(await recover(), replacement);
    assert.strictEqual(cacheTime.medalRecipients, Date.now());

    // Even an Axios adapter's message can contain credentials.
    respond = () => {
      throw new axios.AxiosError(`Authorization: Bearer ${SENTINEL}`);
    };
    assert.strictEqual(await refresh(), null);
    const messages = errors.mock.calls
      .map((call) => format(...call.arguments))
      .join("\n");
    assert.match(messages, /Roster 1.*Request failed with status code 401/);
    assert.match(messages, /Roster 1.*timeout of 5000ms exceeded/);
    assert.doesNotMatch(messages, /authorization|bearer/i);
    assert.ok(!messages.includes(SENTINEL));
    console.log(
      "cacheManager: shared Medal refresh, cooldown, recovery and atomic publication — OK",
    );
  } finally {
    errors.mock.restore();
    wallClock.mock.restore();
    clock.mock.restore();
    axios.defaults.adapter = originalAdapter;
  }
}

const main = async () => {
  await testRefreshCoordination();
  const { server, port, requestsSeen, authHeadersSeen } = await startStub();

  const restoreNetwork = redirectUpstreamTo(port);

  const medalRequestConfigs = [];

  const interceptorId = axios.interceptors.request.use((config) => {
    if (
      config.url?.includes("/api/v1/roster/") &&
      config.url.endsWith("/lite")
    ) {
      medalRequestConfigs.push({
        url: config.url,
        timeout: config.timeout,
      });
    }

    return config;
  });

  try {
    const result = await cacheManager.updateMedalRecipientRosterCache();
    assert.strictEqual(cacheManager.getCachedMedalRecipientRoster(), result);

    assert.ok(
      result,
      "expected a cached Medal Recommendation recipient roster",
    );

    assert.deepStrictEqual(
      [...requestsSeen].sort(),
      [
        "/api/v1/roster/1/lite",
        "/api/v1/roster/2/lite",
        "/api/v1/roster/3/lite",
        "/api/v1/roster/4/lite",
        "/api/v1/roster/6/lite",
      ],
      "expected all five required lite rosters to be fetched",
    );

    assert.strictEqual(
      medalRequestConfigs.length,
      5,
      "expected to inspect all five Medal recipient roster requests",
    );

    assert.ok(
      medalRequestConfigs.every(
        ({ timeout }) => Number.isFinite(timeout) && timeout > 0,
      ),
      "expected every Medal recipient roster request to have a finite timeout",
    );

    assert.ok(
      authHeadersSeen.every((header) => header === `Bearer ${SENTINEL}`),
      "expected every roster request to use the configured API token",
    );

    assert.deepStrictEqual(
      Object.keys(result.profiles).sort(),
      ["1001", "1002", "1003", "1004", "1005"],
      "expected Combat, Reserve, ELOA, Wall of Honor, and Retired recipients only",
    );

    assert.strictEqual(
      result.profiles["1001"].roster,
      "ROSTER_TYPE_COMBAT",
      "expected Combat roster status to be preserved",
    );

    assert.strictEqual(
      result.profiles["1002"].roster,
      "ROSTER_TYPE_RESERVE",
      "expected Reserve roster status to be preserved",
    );

    assert.strictEqual(
      result.profiles["1003"].roster,
      "ROSTER_TYPE_ELOA",
      "expected ELOA roster status to be preserved",
    );

    assert.strictEqual(
      result.profiles["1004"].roster,
      "ROSTER_TYPE_WALL_OF_HONOR",
      "expected Wall of Honor roster status to be preserved",
    );

    assert.strictEqual(
      result.profiles["1005"].roster,
      "ROSTER_TYPE_PAST_MEMBERS",
      "expected Retired members to preserve the Past Members roster status",
    );

    assert.strictEqual(
      result.profiles["1005"].primary.positionTitle,
      "Retired",
      "expected the Retired classification to be preserved",
    );

    assert.ok(
      !result.profiles["1006"],
      "expected Discharged Past Members to be excluded",
    );

    assert.ok(
      !result.profiles["1007"],
      "expected Dishonorably Discharged Past Members to be excluded",
    );

    console.log(
      "cacheManager: Medal recipient roster includes supported recipient pools only — OK",
    );
  } finally {
    axios.interceptors.request.eject(interceptorId);
    restoreNetwork();

    await new Promise((resolve) => {
      server.close(resolve);
    });
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
