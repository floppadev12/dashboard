"use client";

import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Edit3, MoreVertical, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { GameCard } from "@/lib/types";

/**
 * Analytics page. Two separate measures per game:
 * - Production Score (PS) = ARPDAU (Robux) ÷ PT (production time, days) × 100. A studio metric for
 *   how much a game earns per player relative to how long it took to make.
 * - ROI (return on investment) = (earned − invested) ÷ invested × 100%. "Invested" is typed in per
 *   game (USD); "earned" is the dashboard game's all-time earnings (same as the Revenue page).
 * WR (win rate): a game wins when it reaches 1,000,000 visits within 60 days of its release date.
 * Dashboard data (thumbnail, visits, earnings) comes from the dashboard game with the same name.
 * Records are saved to localStorage and, when the database is set up, to AppState via /api/state.
 */

export const analyticsGamesStorageKey = "gameops-dashboard-analytics-games";

const DEFAULT_ARPDAU = "0.4";
const DEFAULT_PT = "7";
export const WIN_VISITS = 1_000_000;
export const WIN_DAYS = 60;

export type AnalyticsGame = {
  id: string;
  name: string;
  arpdau: number;
  pt: number;
  /** Money put into the game in USD (building, ads, ...). Optional; needed for ROI. */
  investment?: number;
  /** Release day (YYYY-MM-DD). Starts the 60-day win window and orders the charts. */
  date: string;
  createdAt: number;
};

/** Daily visit snapshots kept by the dashboard: day (YYYY-MM-DD, UTC) → dashboard game id → visits. */
export type VisitSnapshots = Record<string, Record<string, number>>;

type WinStatus = "Win" | "Loss" | "Pending" | "No data";

const ratings = [
  { from: 100, label: "Exceptional", color: "#73f28f" },
  { from: 50, label: "Excellent", color: "#8f3fff" },
  { from: 25, label: "Strong", color: "#4f8bff" },
  { from: 10, label: "Moderate", color: "#f9d67a" },
  { from: -Infinity, label: "Low", color: "#fb7185" }
] as const;

const statusColors: Record<WinStatus, string> = {
  Win: "#73f28f",
  Pending: "#f9d67a",
  Loss: "#fb7185",
  "No data": "#5b5a75"
};

type GameMetric = "PS" | "PT" | "ROI" | "WR";
type MonthMetric = "Games" | GameMetric;
const gameMetrics: GameMetric[] = ["PS", "PT", "ROI", "WR"];
const monthMetrics: MonthMetric[] = ["Games", "PS", "PT", "ROI", "WR"];
const metricColors: Record<MonthMetric, string> = { Games: "#8f3fff", PS: "#73f28f", PT: "#4f8bff", ROI: "#22d3ee", WR: "#f9d67a" };
const tooltipStyle = { background: "#101025", border: "1px solid rgba(255,255,255,.1)", borderRadius: 8 };
const axisTick = { fill: "#85849c", fontSize: 12 };
const inputClass = "h-10 w-full rounded-md border border-white/10 bg-white/[0.04] px-3 text-sm outline-none transition focus:border-purple-400";

export function productionScore(arpdau: number, pt: number) {
  return Number.isFinite(arpdau) && Number.isFinite(pt) && pt > 0 && arpdau >= 0 ? (arpdau / pt) * 100 : NaN;
}

export function productionRating(score: number) {
  return ratings.find((rating) => score >= rating.from) ?? ratings[ratings.length - 1];
}

export function returnOnInvestment(earned: number | undefined, invested: number | undefined) {
  return earned !== undefined && invested !== undefined && invested > 0 ? ((earned - invested) / invested) * 100 : null;
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function shortDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return new Date(year, month - 1, date).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function monthLabel(key: string, long = false) {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", long ? { month: "long", year: "numeric" } : { month: "short" }) + (long ? "" : ` '${String(year).slice(2)}`);
}

function trimNumber(value: number) {
  return String(Number(value.toFixed(4)));
}

function formatVisits(value: number) {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(Math.max(0, value));
}

function formatUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: Math.abs(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: Math.abs(value) >= 10_000 ? 1 : 0 }).format(value);
}

function formatRoi(value: number | null) {
  if (value === null) return "—";
  return `${value >= 0 ? "+" : ""}${Math.abs(value) >= 1000 ? Math.round(value).toLocaleString("en-US") : value.toFixed(0)}%`;
}

function roiColor(value: number | null) {
  return value === null ? "#5b5a75" : value >= 0 ? "#73f28f" : "#fb7185";
}

function nameKey(name: string) {
  return name.trim().toLowerCase();
}

function normalizeGames(value: unknown): AnalyticsGame[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Partial<AnalyticsGame>;
    const arpdau = Number(raw.arpdau);
    const pt = Number(raw.pt);
    if (!Number.isFinite(productionScore(arpdau, pt))) return [];
    const investment = Number(raw.investment);
    return [{
      id: typeof raw.id === "string" ? raw.id : crypto.randomUUID(),
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Untitled Game",
      arpdau,
      pt,
      investment: Number.isFinite(investment) && investment > 0 ? investment : undefined,
      date: typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : todayKey(),
      createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : Date.now()
    }];
  });
}

function saveGames(games: AnalyticsGame[]) {
  try {
    window.localStorage.setItem(analyticsGamesStorageKey, JSON.stringify(games));
  } catch {
    // Browser storage unavailable; the database copy is still saved.
  }
  void fetch("/api/state", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ [analyticsGamesStorageKey]: games })
  }).catch(() => undefined);
}

/**
 * Win if the linked game had 1M+ visits on any snapshot day inside the 60-day window (or has 1M+
 * now while the window is still open). Loss once the window has closed without that. With no
 * snapshots inside the window, current visits decide once the window has closed.
 */
function winStatus(game: AnalyticsGame, linked: GameCard | undefined, snapshots: VisitSnapshots, today: string): { status: WinStatus; visits: number } {
  if (!linked) return { status: "No data", visits: 0 };
  const deadline = addDays(game.date, WIN_DAYS);
  const windowDays = Object.keys(snapshots).filter((day) => day >= game.date && day <= deadline && snapshots[day]?.[linked.id] !== undefined);
  const bestInWindow = windowDays.reduce((max, day) => Math.max(max, Number(snapshots[day][linked.id]) || 0), 0);
  if (bestInWindow >= WIN_VISITS) return { status: "Win", visits: Math.max(bestInWindow, linked.visits) };
  if (today <= deadline) return { status: linked.visits >= WIN_VISITS ? "Win" : "Pending", visits: linked.visits };
  if (windowDays.length > 0) return { status: "Loss", visits: linked.visits };
  return { status: linked.visits >= WIN_VISITS ? "Win" : "Loss", visits: linked.visits };
}

function winRateOf(statuses: WinStatus[]) {
  const decided = statuses.filter((status) => status === "Win" || status === "Loss");
  return decided.length ? (decided.filter((status) => status === "Win").length / decided.length) * 100 : null;
}

/** Combined ROI of a group: total earned vs total invested, over games that have both. */
function groupRoi(games: Array<{ earned?: number; investment?: number }>) {
  const counted = games.filter((game) => game.earned !== undefined && game.investment !== undefined && game.investment > 0);
  const invested = counted.reduce((sum, game) => sum + (game.investment ?? 0), 0);
  const earned = counted.reduce((sum, game) => sum + (game.earned ?? 0), 0);
  return returnOnInvestment(counted.length ? earned : undefined, invested || undefined);
}

export function AnalyticsView({ dashboardGames = [], visitSnapshots = {}, earningsByGameId = {} }: {
  dashboardGames?: GameCard[];
  visitSnapshots?: VisitSnapshots;
  /** All-time earnings in USD per dashboard game id (sales + Creator Rewards). */
  earningsByGameId?: Record<string, number>;
}) {
  const [games, setGames] = useState<AnalyticsGame[]>([]);
  const [arpdau, setArpdau] = useState(DEFAULT_ARPDAU);
  const [pt, setPt] = useState(DEFAULT_PT);
  const [investment, setInvestment] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState(todayKey);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [rowMetric, setRowMetric] = useState<GameMetric>("PS");
  const [trendMetric, setTrendMetric] = useState<GameMetric>("PS");
  const [monthMetric, setMonthMetric] = useState<MonthMetric>("Games");

  useEffect(() => {
    let cancelled = false;
    try {
      setGames(normalizeGames(JSON.parse(window.localStorage.getItem(analyticsGamesStorageKey) ?? "[]")));
    } catch {
      // ignore broken local copy
    }
    (async () => {
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (!response.ok) return;
        const state = (await response.json()) as Record<string, unknown>;
        if (cancelled || !(analyticsGamesStorageKey in state)) return;
        const remote = normalizeGames(state[analyticsGamesStorageKey]);
        setGames(remote);
        try {
          window.localStorage.setItem(analyticsGamesStorageKey, JSON.stringify(remote));
        } catch {
          // ignore
        }
      } catch {
        // database unavailable: keep the local copy
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function commit(next: AnalyticsGame[]) {
    setGames(next);
    saveGames(next);
  }

  const linkedGames = useMemo(() => {
    const map = new Map<string, GameCard>();
    dashboardGames.forEach((game) => map.set(nameKey(game.title), game));
    return map;
  }, [dashboardGames]);

  const arpdauValue = arpdau.trim() === "" ? NaN : Number(arpdau);
  const ptValue = pt.trim() === "" ? NaN : Number(pt);
  const investmentValue = investment.trim() === "" ? undefined : Number(investment);
  const investmentValid = investmentValue === undefined || (Number.isFinite(investmentValue) && investmentValue >= 0);
  const score = productionScore(arpdauValue, ptValue);
  const valid = Number.isFinite(score) && investmentValid;
  const rating = Number.isFinite(score) ? productionRating(score) : null;
  const formLinked = linkedGames.get(nameKey(name));
  const formEarned = formLinked ? earningsByGameId[formLinked.id] : undefined;
  const formRoi = returnOnInvestment(formEarned, investmentValue);

  const ranked = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return games
      .map((game) => {
        const linked = linkedGames.get(nameKey(game.name));
        const earned = linked ? earningsByGameId[linked.id] : undefined;
        return {
          ...game,
          ps: productionScore(game.arpdau, game.pt),
          earned,
          roi: returnOnInvestment(earned, game.investment),
          thumbnail: linked?.thumbnail || undefined,
          ...winStatus(game, linked, visitSnapshots, today)
        };
      })
      .sort((a, b) => b.ps - a.ps || a.createdAt - b.createdAt);
  }, [games, linkedGames, visitSnapshots, earningsByGameId]);
  type Ranked = (typeof ranked)[number];

  const chronological = useMemo(() => [...ranked].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt), [ranked]);

  const trendData = useMemo(() => {
    const seen: WinStatus[] = [];
    return chronological.map((game) => {
      seen.push(game.status);
      const wr = winRateOf(seen);
      return {
        label: shortDate(game.date),
        name: game.name,
        PS: Number(game.ps.toFixed(2)),
        PT: game.pt,
        ROI: game.roi === null ? null : Math.round(game.roi),
        WR: wr === null ? null : Number(wr.toFixed(1))
      };
    });
  }, [chronological]);

  const monthData = useMemo(() => {
    if (chronological.length === 0) return [];
    const first = chronological[0].date.slice(0, 7);
    const last = [chronological[chronological.length - 1].date.slice(0, 7), todayKey().slice(0, 7)].sort()[1];
    const months: string[] = [];
    let [year, month] = first.split("-").map(Number);
    while (`${year}-${String(month).padStart(2, "0")}` <= last) {
      months.push(`${year}-${String(month).padStart(2, "0")}`);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    return months.slice(-12).map((key) => {
      const inMonth = chronological.filter((game) => game.date.startsWith(key));
      const wr = winRateOf(inMonth.map((game) => game.status));
      const roi = groupRoi(inMonth);
      return {
        key,
        label: monthLabel(key),
        Games: inMonth.length,
        PS: inMonth.length ? Number((inMonth.reduce((sum, game) => sum + game.ps, 0) / inMonth.length).toFixed(2)) : 0,
        PT: inMonth.length ? Number((inMonth.reduce((sum, game) => sum + game.pt, 0) / inMonth.length).toFixed(1)) : 0,
        ROI: roi === null ? null : Math.round(roi),
        WR: wr === null ? null : Number(wr.toFixed(1))
      };
    });
  }, [chronological]);

  const count = ranked.length;
  const averagePs = count ? ranked.reduce((sum, game) => sum + game.ps, 0) / count : 0;
  const averagePt = count ? ranked.reduce((sum, game) => sum + game.pt, 0) / count : 0;
  const totalRoi = groupRoi(ranked);
  const winRate = winRateOf(ranked.map((game) => game.status));
  const winRateLabel = winRate === null ? "—" : `${winRate.toFixed(0)}%`;
  const breakdown = [...ratings].reverse().map((item) => ({
    ...item,
    value: ranked.filter((game) => productionRating(game.ps).label === item.label).length
  }));

  const rows = useMemo(() => {
    const list = [...ranked];
    if (rowMetric === "PT") list.sort((a, b) => a.pt - b.pt || b.ps - a.ps);
    if (rowMetric === "ROI") list.sort((a, b) => (b.roi ?? -Infinity) - (a.roi ?? -Infinity) || b.ps - a.ps);
    if (rowMetric === "WR") list.sort((a, b) => b.visits - a.visits || b.ps - a.ps);
    return list;
  }, [ranked, rowMetric]);
  const maxPs = Math.max(1, ...ranked.map((game) => game.ps));
  const maxPt = Math.max(1, ...ranked.map((game) => game.pt));
  const maxRoi = Math.max(1, ...ranked.map((game) => Math.abs(game.roi ?? 0)));

  function rowBar(game: Ranked) {
    if (rowMetric === "PS") return { width: game.ps / maxPs, color: productionRating(game.ps).color, value: game.ps.toFixed(2), sub: productionRating(game.ps).label };
    if (rowMetric === "PT") return { width: game.pt / maxPt, color: "#4f8bff", value: `${trimNumber(game.pt)}d`, sub: "production time" };
    if (rowMetric === "ROI") {
      const sub = game.earned === undefined
        ? "no dashboard game with this name"
        : game.investment === undefined
          ? `${formatUsd(game.earned)} earned · no investment set`
          : `${formatUsd(game.earned)} earned / ${formatUsd(game.investment)} invested`;
      return { width: game.roi === null ? 0 : Math.abs(game.roi) / maxRoi, color: roiColor(game.roi), value: formatRoi(game.roi), sub };
    }
    return {
      width: Math.min(1, game.visits / WIN_VISITS),
      color: statusColors[game.status],
      value: game.status,
      sub: game.status === "No data" ? "no dashboard game with this name" : `${formatVisits(game.visits)} / 1M visits`
    };
  }

  function resetInputs() {
    setArpdau(DEFAULT_ARPDAU);
    setPt(DEFAULT_PT);
    setInvestment("");
    setName("");
    setDate(todayKey());
    setEditingId(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    const invested = investmentValue && investmentValue > 0 ? investmentValue : undefined;
    if (editingId) {
      commit(games.map((game) => game.id === editingId
        ? { ...game, name: name.trim() || game.name, arpdau: arpdauValue, pt: ptValue, investment: invested, date: date || game.date }
        : game));
    } else {
      commit([...games, {
        id: crypto.randomUUID(),
        name: name.trim() || `Game ${games.length + 1}`,
        arpdau: arpdauValue,
        pt: ptValue,
        investment: invested,
        date: date || todayKey(),
        createdAt: Date.now()
      }]);
    }
    resetInputs();
  }

  function startEdit(game: AnalyticsGame) {
    setEditingId(game.id);
    setArpdau(trimNumber(game.arpdau));
    setPt(trimNumber(game.pt));
    setInvestment(game.investment ? trimNumber(game.investment) : "");
    setName(game.name);
    setDate(game.date);
    document.getElementById("analytics-add-game")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function remove(game: AnalyticsGame) {
    if (!window.confirm(`Remove ${game.name} from the leaderboard?`)) return;
    commit(games.filter((item) => item.id !== game.id));
    if (editingId === game.id) resetInputs();
  }

  const summary = (metric: GameMetric) => metric === "PS"
    ? { value: count ? averagePs.toFixed(2) : "—", label: "avg PS" }
    : metric === "PT"
      ? { value: count ? `${Number(averagePt.toFixed(1))}d` : "—", label: "avg PT" }
      : metric === "ROI"
        ? { value: formatRoi(totalRoi), label: "total ROI" }
        : { value: winRateLabel, label: "win rate" };
  const formatMetric = (metric: MonthMetric, value: number) => metric === "PT"
    ? `${value}d`
    : metric === "WR"
      ? `${value}%`
      : metric === "ROI"
        ? formatRoi(value)
        : metric === "PS"
          ? Number(value).toFixed(2)
          : `${value} game${Number(value) === 1 ? "" : "s"}`;
  const latestMonth = monthData[monthData.length - 1];
  const latestMonthValue = latestMonth?.[monthMetric];
  const monthValue = latestMonthValue === null || latestMonthValue === undefined ? "—" : formatMetric(monthMetric, latestMonthValue);

  return (
    <>
      <div className="grid gap-3 xl:grid-cols-[1.05fr_.95fr]">
        <Card>
          <CardHeader>
            <CardTitle>Game Leaderboard</CardTitle>
            <span className="text-xs text-slate-500">{count} game{count === 1 ? "" : "s"} · by Production Score</span>
          </CardHeader>
          {/* Same cards as Games Overview: two rows show, the rest scroll. Padding keeps the hover lift from being cut off. */}
          <CardContent>
            {count === 0 ? (
              <p className="grid min-h-[154px] place-items-center text-center text-sm text-slate-500">Add games to compare them.</p>
            ) : (
              <div className="no-scrollbar -m-1 grid max-h-[328px] grid-cols-1 gap-3 overflow-y-auto p-1 sm:grid-cols-2 xl:grid-cols-3">
                {ranked.map((game, index) => (
                  <GameScoreCard
                    key={game.id}
                    game={game}
                    ps={game.ps}
                    roi={game.roi}
                    rank={index + 1}
                    thumbnail={game.thumbnail}
                    win={game.status === "Win"}
                    editing={editingId === game.id}
                    onEdit={() => startEdit(game)}
                    onDelete={() => remove(game)}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="gap-3">
            <CardTitle>Game Analytics</CardTitle>
            <div className="flex items-center gap-3">
              <MetricSwitch options={gameMetrics} value={rowMetric} onChange={setRowMetric} />
              <HeaderValue {...summary(rowMetric)} />
            </div>
          </CardHeader>
          <CardContent>
            {count === 0 ? (
              <p className="grid min-h-[154px] place-items-center text-center text-sm text-slate-500">Add games to see PS, PT, ROI and WR for each game.</p>
            ) : (
              <div className="no-scrollbar max-h-[328px] space-y-2 overflow-y-auto">
                {rows.map((game, index) => {
                  const bar = rowBar(game);
                  return (
                    <div key={game.id} className="grid grid-cols-[22px_36px_1fr_auto] items-center gap-3 rounded-md bg-white/[0.035] p-2.5">
                      <span className="text-center text-xs font-bold text-slate-400">{index + 1}</span>
                      <GameThumb name={game.name} thumbnail={game.thumbnail} />
                      <div className="min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="truncate text-sm font-medium">{game.name}</p>
                          <span className="min-w-0 truncate text-[11px] text-slate-500">{bar.sub}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.max(2, bar.width * 100)}%`, background: bar.color, boxShadow: `0 0 8px ${bar.color}80` }} />
                        </div>
                      </div>
                      <span className="w-[64px] text-right text-sm font-semibold tabular-nums" style={{ color: bar.color }}>{bar.value}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[1.05fr_.95fr]">
        <AreaPanel
          title="Performance Over Time"
          controls={<MetricSwitch options={gameMetrics} value={trendMetric} onChange={setTrendMetric} />}
          headerValue={<HeaderValue {...summary(trendMetric)} />}
          empty={count === 0 ? "Add games to see how PS, PT, ROI and WR change over time." : null}
          data={trendData}
          dataKey={trendMetric}
          color={metricColors[trendMetric]}
          id="trend"
          format={(value) => formatMetric(trendMetric, value)}
          tooltipLabel={(payload) => `${payload?.name ?? ""} · ${payload?.label ?? ""}`}
          domain={trendMetric === "WR" ? [0, 100] : trendMetric === "ROI" ? ["auto", "auto"] : [0, "auto"]}
        />
        <AreaPanel
          title="Monthly Report"
          controls={<MetricSwitch options={monthMetrics} value={monthMetric} onChange={setMonthMetric} />}
          headerValue={<HeaderValue value={monthValue} label={latestMonth ? monthLabel(latestMonth.key, true) : "this month"} />}
          empty={count === 0 ? "Add games to see a month-by-month report." : null}
          data={monthData}
          dataKey={monthMetric}
          color={metricColors[monthMetric]}
          id="month"
          format={(value) => formatMetric(monthMetric, value)}
          tooltipLabel={(payload) => payload?.key ? monthLabel(String(payload.key), true) : ""}
          domain={monthMetric === "WR" ? [0, 100] : monthMetric === "ROI" ? ["auto", "auto"] : [0, "auto"]}
        />
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[1.05fr_.95fr]">
        <Card id="analytics-add-game">
          <CardHeader>
            <CardTitle>{editingId ? "Edit Game" : "Add Game"}</CardTitle>
            <span className="text-xs text-slate-500">Production Score + ROI</span>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit}>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-slate-300">ARPDAU (Robux)</span>
                  <input type="number" inputMode="decimal" min="0" step="any" value={arpdau} onChange={(event) => setArpdau(event.target.value)} className={inputClass} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-slate-300">PT (Days)</span>
                  <input type="number" inputMode="decimal" min="0.01" step="any" value={pt} onChange={(event) => setPt(event.target.value)} className={inputClass} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-slate-300">Invested (USD)</span>
                  <input type="number" inputMode="decimal" min="0" step="any" value={investment} onChange={(event) => setInvestment(event.target.value)} placeholder="Optional" className={inputClass} />
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-[1.4fr_1fr]">
                <div className="rounded-md bg-white/[0.035] px-4 py-5 text-center ring-1 ring-white/[0.06]" aria-live="polite">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">Production Score</div>
                  <div className="mt-2 text-5xl font-bold tabular-nums text-[#73f28f]" style={{ textShadow: "0 0 24px rgba(115,242,143,.35)" }}>
                    {Number.isFinite(score) ? score.toFixed(2) : "—"}
                  </div>
                  <div className="mt-1 text-sm font-medium" style={{ color: rating?.color ?? "#94a3b8" }}>
                    {rating ? `${rating.label} production` : "Enter valid values"}
                  </div>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#73f28f] transition-[width] duration-200"
                      style={{ width: `${Number.isFinite(score) ? Math.min(score, 100) : 0}%`, boxShadow: "0 0 12px rgba(115,242,143,.6)" }}
                    />
                  </div>
                  <p className="mt-3 text-xs text-slate-400">
                    {Number.isFinite(score) ? `(${arpdau} ÷ ${pt}) × 100 = ${score.toFixed(2)}` : "ARPDAU ÷ PT × 100"}
                  </p>
                </div>
                <div className="flex flex-col justify-center rounded-md bg-white/[0.035] px-4 py-5 text-center ring-1 ring-white/[0.06]">
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">ROI</div>
                  <div className="mt-2 text-4xl font-bold tabular-nums" style={{ color: roiColor(formRoi) }}>{formatRoi(formRoi)}</div>
                  <p className="mt-3 text-xs text-slate-400">
                    {!formLinked
                      ? "Use the name of a dashboard game to pull its earnings."
                      : investmentValue === undefined || investmentValue <= 0
                        ? `${formatUsd(formEarned ?? 0)} earned. Enter what you invested.`
                        : `(${formatUsd(formEarned ?? 0)} − ${formatUsd(investmentValue)}) ÷ ${formatUsd(investmentValue)}`}
                  </p>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_150px]">
                <input value={name} onChange={(event) => setName(event.target.value)} list="analytics-dashboard-games" placeholder="Game name (optional)" aria-label="Game name" className={inputClass} />
                <datalist id="analytics-dashboard-games">
                  {dashboardGames.map((game) => <option key={game.id} value={game.title} />)}
                </datalist>
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Release date" title="Release date" className={inputClass} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button type="submit" disabled={!valid}>
                  {editingId ? <Edit3 className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
                  {editingId ? "Save changes" : "Add to comparison"}
                </Button>
                <Button type="button" variant="panel" onClick={resetInputs}>
                  {editingId ? <X className="mr-2 h-4 w-4" /> : <RotateCcw className="mr-2 h-4 w-4" />}
                  {editingId ? "Cancel" : "Reset"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Production Breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Avg PS", count ? averagePs.toFixed(2) : "—"],
                ["Avg PT", count ? `${Number(averagePt.toFixed(1))}d` : "—"],
                ["ROI", formatRoi(totalRoi)],
                ["WR", winRateLabel]
              ].map(([label, value]) => (
                <div key={label} className="rounded-md bg-white/[0.035] p-3">
                  <div className="text-xs text-slate-400">{label}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums" style={label === "ROI" ? { color: roiColor(totalRoi) } : undefined}>{value}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-[1fr_150px] items-center gap-2">
              <ResponsiveContainer width="100%" height={190}>
                <PieChart>
                  <Pie
                    data={count ? breakdown.filter((item) => item.value > 0) : [{ label: "None", value: 1, color: "rgba(255,255,255,0.08)" }]}
                    innerRadius={56}
                    outerRadius={86}
                    dataKey="value"
                    nameKey="label"
                    stroke="none"
                  >
                    {(count ? breakdown.filter((item) => item.value > 0) : [{ label: "None", color: "rgba(255,255,255,0.08)" }]).map((item) => <Cell key={item.label} fill={item.color} />)}
                  </Pie>
                  {count ? <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: "#fff" }} formatter={(value, label) => [`${value} game${Number(value) === 1 ? "" : "s"}`, label]} /> : null}
                </PieChart>
              </ResponsiveContainer>
              <div className="space-y-2.5 text-sm">
                {breakdown.map((item) => (
                  <div key={item.label} className="grid grid-cols-[10px_1fr_24px] items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: item.color }} />
                    <span className="truncate text-slate-300">{item.label}</span>
                    <span className="text-right tabular-nums">{item.value}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-2 space-y-1 text-xs text-slate-500">
              <p>PS (Production Score) = ARPDAU ÷ PT × 100. ROI = (earned − invested) ÷ invested, using all-time earnings.</p>
              <p>WR: a game wins when it reaches 1M visits within {WIN_DAYS} days of its release date. Games still inside the {WIN_DAYS} days don&apos;t count yet.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function MetricSwitch<T extends string>({ options, value, onChange }: { options: readonly T[]; value: T; onChange: (value: T) => void }) {
  return (
    <div className="flex rounded-md bg-white/[0.04] p-0.5">
      {options.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => onChange(item)}
          className={cn("h-6 rounded px-2 text-xs font-semibold text-slate-400 transition hover:text-white", value === item && "bg-[#24105c] text-white ring-1 ring-purple-500/40")}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

function HeaderValue({ value, label }: { value: string; label: string }) {
  return (
    <div className="text-right">
      <div className="text-lg font-semibold leading-tight">{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
    </div>
  );
}

/** Same look as the Overview page's trend cards (Current Players / Revenue Over Time). */
function AreaPanel({ title, controls, headerValue, empty, data, dataKey, color, id, format, tooltipLabel, domain }: {
  title: string;
  controls: ReactNode;
  headerValue: ReactNode;
  empty: string | null;
  data: Array<Record<string, string | number | null>>;
  dataKey: string;
  color: string;
  id: string;
  format: (value: number) => string;
  tooltipLabel: (payload: Record<string, unknown> | undefined) => string;
  domain: [number | "auto", number | "auto"];
}) {
  return (
    <Card>
      <CardHeader className="flex-wrap gap-3">
        <CardTitle>{title}</CardTitle>
        <div className="flex items-center gap-3">
          {controls}
          {headerValue}
        </div>
      </CardHeader>
      <CardContent>
        {empty ? (
          <div className="grid h-[200px] place-items-center text-sm text-slate-500">{empty}</div>
        ) : (
          <div className="h-[200px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data} margin={{ left: 0, right: 6, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id={`grad-analytics-${id}`} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity={0.55} />
                    <stop offset="100%" stopColor={color} stopOpacity={0.04} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical horizontal={false} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 5" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} minTickGap={18} />
                <YAxis tickLine={false} axisLine={false} tick={axisTick} width={48} domain={domain} tickFormatter={(value) => format(Math.round(Number(value) * 10) / 10).replace(/ games?$/, "").replace(/\.00$/, "")} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  separator=""
                  labelFormatter={(_, payload) => tooltipLabel(payload?.[0]?.payload as Record<string, unknown> | undefined)}
                  formatter={(value) => [value === null || value === undefined ? "—" : format(Number(value)), ""]}
                />
                <Area
                  key={`${id}-${dataKey}`}
                  style={{ filter: `drop-shadow(0 0 6px ${color}80)` }}
                  type="monotone"
                  dataKey={dataKey}
                  stroke={color}
                  strokeWidth={2.5}
                  fill={`url(#grad-analytics-${id})`}
                  connectNulls
                  dot={data.length < 3 ? { r: 3, fill: color } : false}
                  activeDot={{ r: 5, fill: color }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function GameThumb({ name, thumbnail }: { name: string; thumbnail?: string }) {
  return thumbnail ? (
    <img src={thumbnail} alt="" className="h-9 w-9 rounded-md object-cover ring-1 ring-white/10" />
  ) : (
    <span className="grid h-9 w-9 place-items-center rounded-md bg-[linear-gradient(135deg,#24105c,#0b0a1d)] text-[11px] font-bold text-white/50 ring-1 ring-white/10">
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}

function GameScoreCard({ game, ps, roi, rank, thumbnail, win, editing, onEdit, onDelete }: { game: AnalyticsGame; ps: number; roi: number | null; rank: number; thumbnail?: string; win: boolean; editing: boolean; onEdit: () => void; onDelete: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const rating = productionRating(ps);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen]);

  const rankStyle = rank === 1
    ? "bg-yellow-400/90 text-yellow-950"
    : rank === 2
      ? "bg-slate-300/90 text-slate-900"
      : rank === 3
        ? "bg-orange-500/90 text-orange-950"
        : "bg-black/55 text-white backdrop-blur";

  return (
    <div className={cn("group relative h-[154px] overflow-hidden rounded-md bg-[#100f25] ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:ring-purple-400/70", editing && "ring-2 ring-purple-400")}>
      {thumbnail ? (
        <img src={thumbnail} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105" />
      ) : (
        <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(circle_at_30%_20%,rgba(143,63,255,.35),transparent_60%),linear-gradient(135deg,#16123a,#0b0a1d)]">
          <span className="text-4xl font-bold text-white/15">{game.name.slice(0, 2).toUpperCase()}</span>
        </div>
      )}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.04)_0%,rgba(0,0,0,.2)_42%,rgba(0,0,0,.86)_100%)]" />
      <div className="absolute left-2 top-2 z-10 flex gap-1.5">
        <span className={cn("rounded-md px-2 py-1 text-xs font-extrabold shadow-lg", rankStyle)}>#{rank}</span>
        {win ? <span className="rounded-md bg-emerald-400/90 px-2 py-1 text-xs font-extrabold text-emerald-950 shadow-lg">WIN</span> : null}
      </div>
      <div ref={menuRef}>
        <button type="button" aria-label={`Options for ${game.name}`} onClick={() => setMenuOpen((open) => !open)} className="absolute right-2 top-2 z-20 grid h-8 w-8 place-items-center rounded-md bg-black/45 text-white backdrop-blur transition hover:bg-black/70">
          <MoreVertical className="h-4 w-4" />
        </button>
        {menuOpen ? (
          <div className="absolute right-2 top-11 z-30 w-28 overflow-hidden rounded-md bg-[#111126] py-1 text-sm shadow-2xl ring-1 ring-white/10">
            <button type="button" onClick={() => { setMenuOpen(false); onEdit(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-white/10">
              <Edit3 className="h-3.5 w-3.5" /> Edit
            </button>
            <button type="button" onClick={() => { setMenuOpen(false); onDelete(); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-red-300 hover:bg-red-500/10">
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </button>
          </div>
        ) : null}
      </div>
      <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 p-3">
        <p className="truncate text-sm font-semibold drop-shadow">{game.name}</p>
        <div className="mt-2 flex items-center justify-between gap-2 text-xs font-semibold">
          <span className="truncate" style={{ color: roi === null ? "rgba(226,232,240,.9)" : roiColor(roi) }}>
            {roi === null ? `${trimNumber(game.pt)}d PT` : `ROI ${formatRoi(roi)}`}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#3d3410]/90 px-2.5 py-1 text-[#ffd84d] ring-1 ring-[#ffd84d]/25 backdrop-blur" title={`Production Score · ${rating.label}`}>
            PS <span className="font-extrabold tabular-nums">{ps.toFixed(2)}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
