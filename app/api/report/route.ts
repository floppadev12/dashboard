import { NextRequest, NextResponse } from "next/server";
import { revenueReportData } from "@/lib/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ROBUX_TO_USD = 0.0038;
const toUsd = (robux: number) => Math.round(robux * ROBUX_TO_USD * 100) / 100;

// GET /api/report?days=1[&universeIds=1,2] → read-only revenue summary (real sales + Creator Rewards), the same
// numbers as the Discord report. Used by the Clover Discord bot and the Telegram assistant.
// days = 1..90 (default 1). Roblox reports about 2 days behind, so `latestDay` is not today.
export async function GET(request: NextRequest) {
  const raw = Number(request.nextUrl.searchParams.get("days") ?? "1");
  const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, Math.floor(raw))) : 1;

  const only = (request.nextUrl.searchParams.get("universeIds") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^\d+$/.test(id))
    .slice(0, 50);

  const data = await revenueReportData(days, only);
  if (data.status !== "ok") return NextResponse.json({ status: data.status, days, error: "error" in data ? data.error : null });

  return NextResponse.json({
    status: "ok",
    days,
    from: data.current[days - 1],
    to: data.latestDay,
    totalRobux: Math.round(data.total),
    totalUsd: toUsd(data.total),
    salesRobux: Math.round(data.totalSales),
    creatorRewardsRobux: Math.round(data.totalRewards),
    creatorRewardsEstimated: data.anyEstimated,
    previousRobux: Math.round(data.totalBefore),
    previousUsd: toUsd(data.totalBefore),
    changePercent: data.change == null ? null : Math.round(data.change * 10) / 10,
    games: data.rows.map((r) => ({
      name: r.name,
      robux: Math.round(r.now),
      usd: toUsd(r.now),
      salesRobux: Math.round(r.sales),
      creatorRewardsRobux: Math.round(r.rewards),
      creatorRewardsEstimated: r.estimated,
      previousRobux: Math.round(r.before),
    })),
    failed: data.failed,
    note: "USD at the DevEx rate $0.0038 per Robux. Roblox reports about 2 days behind.",
  });
}
