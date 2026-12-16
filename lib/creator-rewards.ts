// Roblox has no API for Creator Rewards, so the owner's real amounts for some days are
// saved in the dashboard state. From those we learn "rewards as a share of that day's real
// sales" and use it to estimate the days that were not entered. Used by the dashboard and
// by the Discord report, so both always show the same numbers.

/** Creator Rewards the owner entered: game id → UTC day → Robux. */
export type RewardEntries = Record<string, Record<string, number>>;
/** Real sales for a game: UTC day → Robux. */
export type SalesLookup = (gameId: string) => Record<string, number> | undefined;

export const creatorRewardsStateKey = "gameops-dashboard-creator-rewards";

/** Playtime hours per day for a game (daily active users × average minutes ÷ 60). */
export type HoursLookup = (gameId: string) => Record<string, number> | undefined;
/** Robux of Creator Rewards earned per playtime hour, measured by the owner (rewards follow engagement, not sales). */
export type RateLookup = (gameId: string) => number | undefined;

/** Measured on 2026-12-13 from the owner's Creator Hub totals ÷ playtime hours since Nov 14. Key = Roblox universe ID. */
export const ROBUX_PER_HOUR: Record<string, number> = {
  "10769625387": 0.27, // +1 Slash for Treasure
  "10773331731": 0.39, // Superhero Battles
};
/** The rates above were measured from this UTC day on; earlier days keep the share-of-sales estimate. */
export const PLAYTIME_RATE_FROM = "2026-11-14";
const SAMPLE_DAYS = 14;

function dayNumber(key: string) {
  return Date.parse(`${key}T00:00:00Z`) / 86_400_000;
}

/** Share of sales learned from the entered days closest to `day`: this game's own, else all games'. */
export function rewardRate(entries: RewardEntries, salesOf: SalesLookup, gameIds: string[], gameId: string, day: string) {
  const learn = (ids: string[]) => {
    const samples: { day: string; robux: number; sales: number }[] = [];
    ids.forEach((id) => {
      const real = salesOf(id);
      Object.entries(entries[id] ?? {}).forEach(([entered, robux]) => {
        const sales = real?.[entered] ?? 0;
        if (sales > 0) samples.push({ day: entered, robux, sales });
      });
    });
    if (samples.length === 0) return undefined;
    const at = dayNumber(day);
    const nearest = samples.sort((a, b) => Math.abs(dayNumber(a.day) - at) - Math.abs(dayNumber(b.day) - at)).slice(0, SAMPLE_DAYS);
    const sales = nearest.reduce((sum, sample) => sum + sample.sales, 0);
    return { rate: nearest.reduce((sum, sample) => sum + sample.robux, 0) / sales, samples: nearest.length };
  };
  const own = learn([gameId]);
  if (own) return { ...own, own: true };
  const shared = learn(gameIds);
  return shared ? { ...shared, own: false } : undefined;
}

/** Creator Rewards in Robux for one game and day: the entered amount, or an estimate. */
export function dayRewardsRobux(
  entries: RewardEntries,
  salesOf: SalesLookup,
  gameIds: string[],
  gameId: string,
  day: string,
  hoursOf?: HoursLookup,
  rateOf?: RateLookup,
) {
  const entered = entries[gameId]?.[day];
  if (entered !== undefined) return { robux: entered, estimated: false };
  // Best estimate: playtime hours × this game's measured Robux per hour (only for days the rate was measured on).
  const rate = day >= PLAYTIME_RATE_FROM ? rateOf?.(gameId) : undefined;
  const byDay = hoursOf?.(gameId);
  // Roblox can report a day's sales before its playtime reaches us: use the last known playtime
  // (up to a week old) instead of jumping back to the old share-of-sales guess.
  const known = Object.keys(byDay ?? {})
    .filter((key) => key <= day && dayNumber(day) - dayNumber(key) <= 7 && (byDay?.[key] ?? 0) > 0)
    .sort()
    .pop();
  const hours = known ? byDay?.[known] : undefined;
  if (rate !== undefined && hours !== undefined && hours > 0) return { robux: hours * rate, estimated: true };
  const sales = salesOf(gameId)?.[day] ?? 0;
  const learned = sales > 0 ? rewardRate(entries, salesOf, gameIds, gameId, day) : undefined;
  return { robux: learned ? sales * learned.rate : 0, estimated: true };
}
