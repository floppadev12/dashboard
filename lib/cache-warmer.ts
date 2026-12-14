import { prisma } from "@/lib/prisma";
import { allTimeForGames, concurrentPlayers, engagementHours, hourlyRobuxSpent, isRobloxConfigured, restoreSavedCaches, revenueForGames, saveCachesCopy } from "@/lib/roblox-analytics";

// Keeps the Roblox numbers loaded on the server, so opening the dashboard never has to
// wait for Roblox. Uses the same requests the dashboard makes, so they share one cache.
const WARM_MS = 5 * 60_000;
let started = false;

async function savedUniverseIds() {
  if (!process.env.DATABASE_URL) return [];
  try {
    const row = await prisma.appState.findUnique({ where: { key: "gameops-dashboard-games" } });
    const games = Array.isArray(row?.value) ? (row.value as Array<{ universeId?: unknown }>) : [];
    return games
      .map((game) => game.universeId)
      .filter((id): id is number => typeof id === "number" && id > 0)
      .sort((a, b) => a - b)
      .map(String);
  } catch {
    return [];
  }
}

async function warm() {
  if (!isRobloxConfigured()) return;
  await restoreSavedCaches();
  const ids = await savedUniverseIds();
  if (ids.length === 0) return;
  // One game at a time, so Roblox does not answer "too many requests".
  for (const id of ids) {
    // Playtime drives the Creator Rewards estimate, so it has to be loaded before anyone opens the site.
    await engagementHours([id]);
    await revenueForGames([id], 400);
    await allTimeForGames([id]);
  }
  await concurrentPlayers(ids, "3h").catch(() => undefined);
  await hourlyRobuxSpent(ids);
  await saveCachesCopy();
}

export function startCacheWarmer() {
  if (started) return;
  started = true;
  const tick = () => {
    warm().catch((error) => console.error("Warming the Roblox cache failed:", error));
  };
  setTimeout(tick, 5_000);
  setInterval(tick, WARM_MS);
}
