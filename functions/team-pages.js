const normalized = (value) =>
  typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, ' ')
    : '';
export function matchesTeamPage(page, broadcast) {
  if (
    !broadcast?.published ||
    broadcast.ownerUid !== page.ownerUid ||
    !broadcast.match ||
    (broadcast.match.sport && broadcast.match.sport !== 'volleyball')
  )
    return false;
  return ['home', 'away'].some((side) => {
    const team = broadcast.match[side];
    return team?.teamId
      ? team.teamId === page.teamId
      : normalized(team?.name) === normalized(page.name);
  });
}
function indexEntry(page, broadcast) {
  const parsed = Date.parse(broadcast?.match?.startedAt);
  return {
    revision: broadcast?.revision ?? 1,
    published: matchesTeamPage(page, broadcast),
    startedAt: Number.isFinite(parsed) ? parsed : (broadcast?.updatedAt ?? 0),
  };
}
async function resolvedBroadcast(database, broadcast) {
  if (
    !broadcast?.published ||
    !broadcast.gameId ||
    (broadcast.match?.home?.teamId && broadcast.match?.away?.teamId)
  )
    return broadcast;
  const record = (
    await database
      .ref(`users/${broadcast.ownerUid}/games/${broadcast.gameId}`)
      .get()
  ).val();
  try {
    const match = JSON.parse(record?.payload ?? 'null')?.match;
    if (!match || record.deleted) return broadcast;
    return {
      ...broadcast,
      match: {
        ...broadcast.match,
        startedAt:
          broadcast.match.startedAt ?? match.startedAt ?? match.createdAt,
        home: {
          ...broadcast.match.home,
          teamId: broadcast.match.home.teamId ?? match.home?.teamId,
        },
        away: {
          ...broadcast.match.away,
          teamId: broadcast.match.away.teamId ?? match.away?.teamId,
        },
      },
    };
  } catch {
    return broadcast;
  }
}
async function syncEntry(database, slug, page, publicId, broadcast) {
  const entry = indexEntry(page, broadcast);
  const target = database.ref(`teamPageGames/${slug}/${publicId}`);
  // Retain only an ID and dates here. Scores always come from the existing live link.
  // Revision checks prevent delayed trigger deliveries from undoing an unpublish.
  await target.transaction((current) => {
    if (current && current.revision > entry.revision) return;
    return entry;
  });
}
export function directoryChangeMatters(before, after) {
  const identity = (data) =>
    JSON.stringify([
      data?.published,
      data?.ownerUid,
      data?.match?.sport,
      data?.match?.startedAt,
      data?.match?.home?.teamId,
      data?.match?.home?.name,
      data?.match?.away?.teamId,
      data?.match?.away?.name,
    ]);
  return identity(before) !== identity(after);
}
export async function syncGameTeamPages(database, publicId) {
  const broadcast = await resolvedBroadcast(
    database,
    (await database.ref(`matches/${publicId}`).get()).val(),
  );
  if (!broadcast?.ownerUid) return;
  const pages =
    (
      await database
        .ref('teamPages')
        .orderByChild('ownerUid')
        .equalTo(broadcast.ownerUid)
        .get()
    ).val() ?? {};
  await Promise.all(
    Object.entries(pages).map(([slug, page]) =>
      syncEntry(database, slug, page, publicId, broadcast),
    ),
  );
}
export async function refreshTeamPage(database, slug) {
  const page = (await database.ref(`teamPages/${slug}`).get()).val();
  if (!page) {
    await database.ref(`teamPageGames/${slug}`).remove();
    return;
  }
  const games =
    (
      await database
        .ref('matches')
        .orderByChild('ownerUid')
        .equalTo(page.ownerUid)
        .get()
    ).val() ?? {};
  await Promise.all(
    Object.entries(games).map(([publicId, broadcast]) =>
      resolvedBroadcast(database, broadcast).then((resolved) =>
        syncEntry(database, slug, page, publicId, resolved),
      ),
    ),
  );
}
