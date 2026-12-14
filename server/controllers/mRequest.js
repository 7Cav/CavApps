const cacheManager = require("../controllers/cacheManager");
const MEDAL_HTTP_WAIT_MS = 5_000;

module.exports = async (req, res) => {
  const cachedMedalRecipientRoster =
    cacheManager.getCachedMedalRecipientRoster();

  if (cachedMedalRecipientRoster) return res.send(cachedMedalRecipientRoster);

  let timer;
  try {
    // Only this HTTP request times out. Other callers can still join the refresh.
    const roster = await Promise.race([
      cacheManager.recoverMedalRecipientRosterCache(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, MEDAL_HTTP_WAIT_MS, null);
      }),
    ]);
    if (roster) return res.send(roster);
    return res.status(503).send("Cache is empty");
  } finally {
    clearTimeout(timer);
  }
};
