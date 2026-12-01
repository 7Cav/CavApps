"use strict";

const assert = require("assert");
const dns = require("dns");
const http = require("http");
const net = require("net");
const tls = require("tls");

const SENTINEL = "SENTINEL-MEDAL-INIT-TOKEN";

const startStub = async () => {
  const requestsSeen = [];
  const release = Promise.withResolvers();
  const medalRequested = Promise.withResolvers();

  const server = http.createServer((req, res) => {
    requestsSeen.push(req.url);

    // Existing startup-critical caches succeed.
    if (req.url === "/api/v1/roster/1") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"profiles":{}}');
      return;
    }

    if (req.url === "/api/v1/roster/2") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"profiles":{}}');
      return;
    }

    if (req.url === "/api/v1/milpacs/position/groups") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end('{"groups":[]}');
      return;
    }

    // Medal-specific roster requests deliberately remain pending.
    // initializeCache must be able to finish without waiting for them.
    if (
      req.url === "/api/v1/roster/1/lite" ||
      req.url === "/api/v1/roster/2/lite" ||
      req.url === "/api/v1/roster/3/lite" ||
      req.url === "/api/v1/roster/4/lite" ||
      req.url === "/api/v1/roster/6/lite"
    ) {
      medalRequested.resolve();
      release.promise.then(() => {
        const failed = req.url === "/api/v1/roster/6/lite";
        res.writeHead(failed ? 401 : 200, {
          "Content-Type": "application/json",
        });
        res.end(failed ? '{"error":"unavailable"}' : '{"profiles":{}}');
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end('{"error":"not found"}');
  });

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  return {
    server,
    port: server.address().port,
    requestsSeen,
    medalRequested: medalRequested.promise,
    releaseMedalRequests: release.resolve,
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

const main = async () => {
  const { server, port, requestsSeen, medalRequested, releaseMedalRequests } =
    await startStub();

  const restoreNetwork = redirectUpstreamTo(port);

  // initializeCache normally schedules future refreshes. Suppress the real
  // timers so this test can finish immediately.
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;
  global.setTimeout = () => 1;

  // A Medal cache problem must not reach process.exit.
  const realExit = process.exit;
  let exitCalled = false;

  process.exit = () => {
    exitCalled = true;
    throw new Error(
      "process.exit must not be called for a Medal recipient cache problem",
    );
  };

  const originalToken = process.env.API_TOKEN;
  process.env.API_TOKEN = SENTINEL;
  let timer;
  const watchdog = new Promise((_, reject) => {
    timer = realSetTimeout(() => {
      reject(new Error("Medal startup integration did not finish"));
    }, 10_000);
  });

  try {
    const cacheManager = require("./cacheManager");
    // The stub cannot reply until the test explicitly releases it.
    await Promise.race([
      Promise.all([cacheManager.initializeCache(), medalRequested]),
      watchdog,
    ]);

    assert.ok(
      requestsSeen.includes("/api/v1/roster/1"),
      "expected the existing Combat cache to initialize",
    );

    assert.ok(
      requestsSeen.includes("/api/v1/roster/2"),
      "expected the existing Reserve cache to initialize",
    );

    assert.ok(
      requestsSeen.includes("/api/v1/milpacs/position/groups"),
      "expected the existing Groups cache to initialize",
    );

    assert.strictEqual(
      exitCalled,
      false,
      "expected a pending Medal recipient cache not to terminate CavApps",
    );

    assert.strictEqual(
      cacheManager.getCachedMedalRecipientRoster(),
      undefined,
      "expected initializeCache to finish while the Medal recipient cache is still pending",
    );

    const initialRefresh = cacheManager.recoverMedalRecipientRosterCache();
    releaseMedalRequests();
    assert.strictEqual(await Promise.race([initialRefresh, watchdog]), null);
    assert.strictEqual(
      requestsSeen.filter((path) => path.endsWith("/lite")).length,
      5,
      "recovery joined the five startup feeds",
    );
    assert.strictEqual(cacheManager.getCachedMedalRecipientRoster(), undefined);
    assert.strictEqual(cacheManager.cacheTime.medalRecipients, undefined);
    assert.strictEqual(exitCalled, false);
    console.log(
      "cacheManager: Medal recipient initialization does not block startup - OK",
    );
  } finally {
    // Release any deliberately hanging requests before restoring the real
    // timers/network so the test does not leave open sockets behind.
    realClearTimeout(timer);
    releaseMedalRequests();
    if (originalToken === undefined) delete process.env.API_TOKEN;
    else process.env.API_TOKEN = originalToken;
    process.exit = realExit;
    global.setTimeout = realSetTimeout;
    restoreNetwork();

    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
