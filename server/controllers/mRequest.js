const cacheManager = require("../controllers/cacheManager");
const MEDAL_HTTP_WAIT_MS = 5_000;

function mapByKey(records, project) {
  return Object.fromEntries(
    Object.entries(records).map(([key, record]) => [key, project(record)]),
  );
}

function projectPosition(position) {
  return {
    positionId: position?.positionId,
    positionTitle: position?.positionTitle,
  };
}

function projectRecipient(profile) {
  const { user, rank, realName, roster, primary, secondaries } = profile ?? {};
  return {
    user: user && { userId: user.userId, username: user.username },
    rank: rank && {
      rankId: rank.rankId,
      rankShort: rank.rankShort,
      rankFull: rank.rankFull,
    },
    realName,
    roster,
    primary: primary && projectPosition(primary),
    secondaries: Array.isArray(secondaries)
      ? secondaries.map(projectPosition)
      : secondaries && mapByKey(secondaries, projectPosition),
  };
}

function projectRoster({ profiles }) {
  // The profile key identifies the MILPACS record. Drafts use the forum user ID.
  return { profiles: mapByKey(profiles, projectRecipient) };
}

module.exports = async (req, res) => {
  const cachedMedalRecipientRoster =
    cacheManager.getCachedMedalRecipientRoster();

  if (cachedMedalRecipientRoster)
    return res.send(projectRoster(cachedMedalRecipientRoster));

  let timer;
  try {
    // Only this HTTP request times out. Other callers can still join the refresh.
    const roster = await Promise.race([
      cacheManager.recoverMedalRecipientRosterCache(),
      new Promise((resolve) => {
        timer = setTimeout(resolve, MEDAL_HTTP_WAIT_MS, null);
      }),
    ]);
    if (roster) return res.send(projectRoster(roster));
    return res.status(503).send("Cache is empty");
  } finally {
    clearTimeout(timer);
  }
};
