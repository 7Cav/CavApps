const axios = require("axios");
const axiosRetry = require("axios-retry").default || require("axios-retry");
const { filterRetiredRoster } = require("./rosterFilters");

const API_TOKEN = process.env.API_TOKEN;

let cacheStatus = {
  combat: false,
  reserve: false,
  individual: false,
  groups: false,
};

let cachedCombatRoster;
let cachedReserveRoster;
let cachedIndividual;
let cachedGroups;
let cachedMedalRecipientRoster;
let medalRefreshInFlight;
let medalRecoveryAllowedAt = 0;
const MEDAL_RECOVERY_COOLDOWN_MS = 30_000;
let cacheTime = {};

axiosRetry(axios, {
  retries: 5,
  retryDelay: axiosRetry.exponentialDelay,
  retryCondition: (error) => {
    return axiosRetry.isNetworkOrIdempotentRequestError(error);
  },
});

const updateCombatRosterCache = async () => {
  try {
    const response = await axios("https://api.7cav.us/api/v1/roster/1", {
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + API_TOKEN,
        "Accept-Encoding": "gzip",
      },
    });
    cachedCombatRoster = response.data;
    cacheTime["combat"] = Date.now();
    cacheStatus.combat = true;
  } catch (error) {
    console.error("Failed to update combat cache:", error.message);
    cacheStatus.combat = false;
  }
};

const updateReserveRosterCache = async () => {
  try {
    const response = await axios("https://api.7cav.us/api/v1/roster/2", {
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + API_TOKEN,
        "Accept-Encoding": "gzip",
      },
    });
    cachedReserveRoster = response.data;
    cacheTime["reserve"] = Date.now();
    cacheStatus.reserve = true;
  } catch (error) {
    console.error("Failed to update reserve cache:", error.message);
    cacheStatus.reserve = false;
  }
};

const medalRequestFailure = (id, reason) => {
  const summary = `Roster ${id} request failed`;
  if (!axios.isAxiosError(reason)) return summary;

  // Axios carries headers on the error, and adapters can supply custom messages.
  const { message } = reason;
  if (
    typeof message !== "string" ||
    /[\r\n]|\b(?:authorization|bearer)\b/i.test(message) ||
    (API_TOKEN && message.includes(API_TOKEN))
  )
    return summary;
  return `${summary}: ${message}`;
};

const refreshMedalRecipientRoster = async () => {
  try {
    const requestOptions = {
      timeout: 5000,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: "Bearer " + API_TOKEN,
        "Accept-Encoding": "gzip",
      },
    };

    const rosterIds = [1, 2, 3, 4, 6];
    // A failed feed must not release the shared refresh while its peers are running.
    const results = await Promise.allSettled(
      rosterIds.map(async (id) => {
        const response = await axios(
          `https://api.7cav.us/api/v1/roster/${id}/lite`,
          requestOptions,
        );
        return response.data;
      }),
    );
    const [combat, reserve, eloa, wallOfHonor, retired] = results.map(
      (result, index) => {
        const id = rosterIds[index];
        if (result.status === "rejected")
          throw new Error(medalRequestFailure(id, result.reason));
        const profiles = result.value?.profiles;
        if (
          !profiles ||
          typeof profiles !== "object" ||
          Array.isArray(profiles)
        )
          throw new Error(`Roster ${id} returned invalid profiles`);
        return id === 6 ? filterRetiredRoster(result.value).profiles : profiles;
      },
    );

    cachedMedalRecipientRoster = {
      profiles: { ...combat, ...reserve, ...eloa, ...wallOfHonor, ...retired },
    };

    cacheTime["medalRecipients"] = Date.now();
    medalRecoveryAllowedAt = 0;
    return cachedMedalRecipientRoster;
  } catch (error) {
    medalRecoveryAllowedAt = performance.now() + MEDAL_RECOVERY_COOLDOWN_MS;
    console.error("Failed to update Medal recipient cache:", error.message);
    return null;
  }
};

const updateMedalRecipientRosterCache = () => {
  if (!medalRefreshInFlight) {
    medalRefreshInFlight = refreshMedalRecipientRoster().finally(() => {
      medalRefreshInFlight = undefined;
    });
  }
  return medalRefreshInFlight;
};

// Resolve to a usable snapshot, or null if recovery failed or is cooling down.
const recoverMedalRecipientRosterCache = () => {
  if (cachedMedalRecipientRoster)
    return Promise.resolve(cachedMedalRecipientRoster);
  if (medalRefreshInFlight) return medalRefreshInFlight;
  if (performance.now() < medalRecoveryAllowedAt) return Promise.resolve(null);
  return updateMedalRecipientRosterCache();
};

const updateCachedIndividual = async (userName) => {
  // Encoding keeps the caller's value in one path segment, but "." and ".."
  // pass through it unchanged and the URL parser would still resolve them.
  if (userName === "." || userName === "..") return null;
  try {
    const response = await axios(
      `https://api.7cav.us/api/v1/milpacs/profile/username/${encodeURIComponent(userName)}`,
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + API_TOKEN,
          "Accept-Encoding": "gzip",
        },
      },
    );
    cachedIndividual = response.data;
    cacheTime["individual"] = Date.now();
    cacheStatus.individual = true;
    return cachedIndividual;
  } catch (error) {
    console.error("Failed to update individual user cache:", error.message);
    cacheStatus.individual = false;
    return null;
  }
};

const updateCachedGroups = async () => {
  try {
    const response = await axios(
      "https://api.7cav.us/api/v1/milpacs/position/groups",
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "Bearer " + API_TOKEN,
          "Accept-Encoding": "gzip",
        },
      },
    );
    cachedGroups = response.data;
    cacheTime["individual"] = Date.now();
    cacheStatus.groups = true;
    return cachedGroups;
  } catch (error) {
    console.error("Failed to update groups cache:", error.message);
    cacheStatus.groups = false;
    return null;
  }
};

const scheduleCacheUpdate = (updateFunction) => {
  const now = new Date();
  const delay =
    (60 - now.getMinutes()) * 60 * 1000 + (60 - now.getSeconds()) * 1000;

  setTimeout(() => {
    updateFunction();
    setInterval(updateFunction, 3660 * 1000); // Update every 3660 seconds (1 hour and 1 minute)
  }, delay);
};

const initializeCache = async () => {
  try {
    // Initial cache update
    await updateCombatRosterCache();
    await updateReserveRosterCache();
    await updateCachedGroups();

    // Check only the existing startup-critical caches.
    if (
      !cacheStatus["combat"] ||
      !cacheStatus["reserve"] ||
      !cacheStatus["groups"]
    ) {
      console.error("Failed to initialize cache. Exiting...");
      process.exit(1); // Exit to trigger Docker restart
    }

    // Medal Recommendation recipient data is useful to the Medal Aid,
    // but it is not a startup-critical dependency for the rest of CavApps.
    // Start the initial refresh without delaying server startup.
    void updateMedalRecipientRosterCache();

    // Schedule the updates
    scheduleCacheUpdate(updateCombatRosterCache);
    scheduleCacheUpdate(updateReserveRosterCache);
    scheduleCacheUpdate(updateCachedGroups);
    scheduleCacheUpdate(updateMedalRecipientRosterCache);
  } catch (error) {
    // Fatal path: keep the stack, which is the only diagnostic before exit.
    // Never the error object itself — that is what carried the token.
    console.error(
      "Critical error during cache initialization:",
      error.stack || error.message || String(error),
    );
    process.exit(1); // Exit to trigger Docker restart
  }
};

const getCachedCombatRoster = () => {
  return cachedCombatRoster;
};

const getCachedReserveRoster = () => {
  return cachedReserveRoster;
};

const getCachedMedalRecipientRoster = () => {
  return cachedMedalRecipientRoster;
};

const getCachedIndividual = () => {
  return cachedIndividual;
};

const getCachedGroups = () => {
  return cachedGroups;
};

module.exports = {
  updateCachedIndividual,
  updateMedalRecipientRosterCache,
  recoverMedalRecipientRosterCache,
  getCachedCombatRoster,
  getCachedReserveRoster,
  getCachedMedalRecipientRoster,
  getCachedIndividual,
  getCachedGroups,
  cacheTime,
  initializeCache,
};
