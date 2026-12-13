import { NextRequest, NextResponse } from "next/server";
import { engagementHours, isRobloxConfigured } from "@/lib/roblox-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/engagement?universeIds=1,2 → playtime hours per day (DAU × avg minutes ÷ 60) per game, used to estimate Creator Rewards
export async function GET(request: NextRequest) {
  if (!isRobloxConfigured()) return NextResponse.json({ configured: false, hours: {} });
  const ids = (request.nextUrl.searchParams.get("universeIds") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "" && [...id].every((char) => char >= "0" && char <= "9"))
    .slice(0, 50);
  if (!ids.length) return NextResponse.json({ configured: true, hours: {} });
  return NextResponse.json({ configured: true, hours: await engagementHours(ids) });
}
