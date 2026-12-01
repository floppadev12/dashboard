"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Edit3, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Analytics page: the ROI Calculator and a record of games scored with it.
 * ROI score is a studio metric, not financial ROI: (ARPDAU ÷ PT in days) × 100.
 * Records are saved to localStorage and, when the database is set up, to AppState via /api/state.
 */

export const roiGamesStorageKey = "gameops-dashboard-roi-games";

const DEFAULT_ARPDAU = "0.4";
const DEFAULT_PT = "7";
/** A game counts as a "win" for WR (win rate) when its ROI is Strong or better. */
const WIN_ROI = 25;

export type RoiGame = {
  id: string;
  name: string;
  arpdau: number;
  pt: number;
  /** Day the game was recorded (YYYY-MM-DD); orders the charts. */
  date: string;
  createdAt: number;
};

const ratings = [
  { from: 100, label: "Exceptional Efficiency", short: "Exceptional", color: "#73f28f" },
  { from: 50, label: "Excellent Efficiency", short: "Excellent", color: "#8f3fff" },
  { from: 25, label: "Strong Efficiency", short: "Strong", color: "#4f8bff" },
  { from: 10, label: "Moderate Efficiency", short: "Moderate", color: "#f9d67a" },
  { from: -Infinity, label: "Low Efficiency", short: "Low", color: "#fb7185" }
] as const;

type ChartMetric = "ROI" | "PT" | "WR";
const chartMetrics: ChartMetric[] = ["ROI", "PT", "WR"];
const tooltipStyle = { background: "#101025", border: "1px solid rgba(255,255,255,.1)", borderRadius: 8 };
const axisTick = { fill: "#85849c", fontSize: 12 };
const inputClass = "h-10 w-full rounded-md border border-white/10 bg-white/[0.04] px-3 text-sm outline-none transition focus:border-purple-400";

export function roiScore(arpdau: number, pt: number) {
  return Number.isFinite(arpdau) && Number.isFinite(pt) && pt > 0 && arpdau >= 0 ? (arpdau / pt) * 100 : NaN;
}

export function roiRating(score: number) {
  return ratings.find((rating) => score >= rating.from) ?? ratings[ratings.length - 1];
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function shortDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return new Date(year, month - 1, date).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function trimNumber(value: number) {
  return String(Number(value.toFixed(4)));
}

function normalizeRoiGames(value: unknown): RoiGame[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Partial<RoiGame>;
    const arpdau = Number(raw.arpdau);
    const pt = Number(raw.pt);
    if (!Number.isFinite(roiScore(arpdau, pt))) return [];
    return [{
      id: typeof raw.id === "string" ? raw.id : crypto.randomUUID(),
      name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Untitled Game",
      arpdau,
      pt,
      date: typeof raw.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : todayKey(),
      createdAt: Number.isFinite(raw.createdAt) ? Number(raw.createdAt) : Date.now()
    }];
  });
}

function saveRoiGames(games: RoiGame[]) {
  try {
    window.localStorage.setItem(roiGamesStorageKey, JSON.stringify(games));
  } catch {
    // Browser storage unavailable; the database copy is still saved.
  }
  void fetch("/api/state", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ [roiGamesStorageKey]: games })
  }).catch(() => undefined);
}

export function AnalyticsView() {
  const [games, setGames] = useState<RoiGame[]>([]);
  const [arpdau, setArpdau] = useState(DEFAULT_ARPDAU);
  const [pt, setPt] = useState(DEFAULT_PT);
  const [name, setName] = useState("");
  const [date, setDate] = useState(todayKey);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [metric, setMetric] = useState<ChartMetric>("ROI");

  useEffect(() => {
    let cancelled = false;
    try {
      setGames(normalizeRoiGames(JSON.parse(window.localStorage.getItem(roiGamesStorageKey) ?? "[]")));
    } catch {
      // ignore broken local copy
    }
    (async () => {
      try {
        const response = await fetch("/api/state", { cache: "no-store" });
        if (!response.ok) return;
        const state = (await response.json()) as Record<string, unknown>;
        if (cancelled || !(roiGamesStorageKey in state)) return;
        const remote = normalizeRoiGames(state[roiGamesStorageKey]);
        setGames(remote);
        try {
          window.localStorage.setItem(roiGamesStorageKey, JSON.stringify(remote));
        } catch {
          // ignore
        }
      } catch {
        // database unavailable: keep the local copy
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function commit(next: RoiGame[]) {
    setGames(next);
    saveRoiGames(next);
  }

  const arpdauValue = arpdau.trim() === "" ? NaN : Number(arpdau);
  const ptValue = pt.trim() === "" ? NaN : Number(pt);
  const score = roiScore(arpdauValue, ptValue);
  const valid = Number.isFinite(score);
  const rating = valid ? roiRating(score) : null;

  const ranked = useMemo(
    () => games.map((game) => ({ ...game, roi: roiScore(game.arpdau, game.pt) })).sort((a, b) => b.roi - a.roi || a.createdAt - b.createdAt),
    [games]
  );
  const chronological = useMemo(
    () => [...ranked].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt),
    [ranked]
  );

  const chartData = useMemo(() => {
    let wins = 0;
    return chronological.map((game, index) => {
      if (game.roi >= WIN_ROI) wins += 1;
      return {
        label: game.name,
        date: shortDate(game.date),
        ROI: Number(game.roi.toFixed(2)),
        PT: game.pt,
        WR: Number(((wins / (index + 1)) * 100).toFixed(1)),
        color: roiRating(game.roi).color
      };
    });
  }, [chronological]);

  const count = ranked.length;
  const averageRoi = count ? ranked.reduce((sum, game) => sum + game.roi, 0) / count : 0;
  const averagePt = count ? ranked.reduce((sum, game) => sum + game.pt, 0) / count : 0;
  const winRate = count ? (ranked.filter((game) => game.roi >= WIN_ROI).length / count) * 100 : 0;
  const breakdown = [...ratings].reverse().map((item) => ({
    ...item,
    value: ranked.filter((game) => roiRating(game.roi).label === item.label).length
  }));

  function resetInputs() {
    setArpdau(DEFAULT_ARPDAU);
    setPt(DEFAULT_PT);
    setName("");
    setDate(todayKey());
    setEditingId(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    if (editingId) {
      commit(games.map((game) => game.id === editingId
        ? { ...game, name: name.trim() || game.name, arpdau: arpdauValue, pt: ptValue, date: date || game.date }
        : game));
    } else {
      commit([...games, {
        id: crypto.randomUUID(),
        name: name.trim() || `Game ${games.length + 1}`,
        arpdau: arpdauValue,
        pt: ptValue,
        date: date || todayKey(),
        createdAt: Date.now()
      }]);
    }
    resetInputs();
  }

  function startEdit(game: RoiGame) {
    setEditingId(game.id);
    setArpdau(trimNumber(game.arpdau));
    setPt(trimNumber(game.pt));
    setName(game.name);
    setDate(game.date);
  }

  function remove(game: RoiGame) {
    if (!window.confirm(`Remove ${game.name} from the leaderboard?`)) return;
    commit(games.filter((item) => item.id !== game.id));
    if (editingId === game.id) resetInputs();
  }

  const headerValue = metric === "ROI" ? averageRoi.toFixed(2) : metric === "PT" ? `${Number(averagePt.toFixed(1))}d` : `${winRate.toFixed(0)}%`;
  const headerLabel = metric === "ROI" ? "avg ROI" : metric === "PT" ? "avg PT" : "win rate";

  return (
    <>
      <div className="grid gap-3 xl:grid-cols-[1.05fr_.95fr]">
        <Card>
          <CardHeader>
            <CardTitle>{editingId ? "Edit Game" : "ROI Calculator"}</CardTitle>
            <span className="text-xs text-slate-500">ARPDAU ÷ PT × 100</span>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit}>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-slate-300">ARPDAU (Robux)</span>
                  <input type="number" inputMode="decimal" min="0" step="any" value={arpdau} onChange={(event) => setArpdau(event.target.value)} className={inputClass} />
                </label>
                <label className="block">
                  <span className="mb-2 block text-xs font-medium text-slate-300">PT (Days)</span>
                  <input type="number" inputMode="decimal" min="0.01" step="any" value={pt} onChange={(event) => setPt(event.target.value)} className={inputClass} />
                </label>
              </div>

              <div className="mt-4 rounded-md bg-white/[0.035] px-4 py-5 text-center ring-1 ring-white/[0.06]" aria-live="polite">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">ROI Score</div>
                <div className="mt-2 text-5xl font-bold tabular-nums text-[#73f28f]" style={{ textShadow: "0 0 24px rgba(115,242,143,.35)" }}>
                  {valid ? score.toFixed(2) : "—"}
                </div>
                <div className="mt-1 text-sm font-medium" style={{ color: rating?.color ?? "#94a3b8" }}>
                  {rating ? rating.label : "Enter valid values"}
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className="h-full rounded-full bg-[#73f28f] transition-[width] duration-200"
                    style={{ width: `${valid ? Math.min(score, 100) : 0}%`, boxShadow: "0 0 12px rgba(115,242,143,.6)" }}
                  />
                </div>
                <p className="mt-3 text-xs text-slate-400">
                  {valid ? `(${arpdau} ÷ ${pt}) × 100 = ${score.toFixed(2)}` : "ARPDAU ÷ PT × 100"}
                </p>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_150px]">
                <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Game name (optional)" aria-label="Game name" className={inputClass} />
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} aria-label="Record date" className={inputClass} />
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

        <Card className="flex flex-col">
          <CardHeader className="gap-3">
            <CardTitle>Game Analytics</CardTitle>
            <div className="flex items-center gap-3">
              <div className="flex rounded-md bg-white/[0.04] p-0.5">
                {chartMetrics.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setMetric(item)}
                    className={cn("h-6 rounded px-3 text-xs font-semibold text-slate-400 transition hover:text-white", metric === item && "bg-[#24105c] text-white ring-1 ring-purple-500/40")}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className="text-right">
                <div className="text-lg font-semibold leading-tight">{count ? headerValue : "—"}</div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500">{headerLabel}</div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex-1">
            {count === 0 ? (
              <div className="grid h-full min-h-[300px] place-items-center text-sm text-slate-500">Add games to see ROI, PT and WR charts.</div>
            ) : (
              <div className="h-[340px]">
                <ResponsiveContainer width="100%" height="100%">
                  {metric === "WR" ? (
                    <AreaChart data={chartData} margin={{ left: 0, right: 6, top: 8, bottom: 0 }}>
                      <defs>
                        <linearGradient id="grad-roi-wr" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0%" stopColor="#8f3fff" stopOpacity={0.55} />
                          <stop offset="100%" stopColor="#8f3fff" stopOpacity={0.04} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid vertical horizontal={false} stroke="rgba(255,255,255,0.16)" strokeDasharray="3 5" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} minTickGap={18} />
                      <YAxis tickLine={false} axisLine={false} tick={axisTick} domain={[0, 100]} tickFormatter={(v) => `${v}%`} width={44} />
                      <Tooltip contentStyle={tooltipStyle} labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.date ?? ""}`} formatter={(value) => [`${value}%`, "Win rate"]} />
                      <Area type="monotone" dataKey="WR" stroke="#8f3fff" strokeWidth={2.5} fill="url(#grad-roi-wr)" dot={false} activeDot={{ r: 5, fill: "#8f3fff" }} style={{ filter: "drop-shadow(0 0 6px rgba(143,63,255,.5))" }} />
                    </AreaChart>
                  ) : (
                    <BarChart data={chartData} margin={{ left: 0, right: 6, top: 8, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.12)" strokeDasharray="3 5" />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} minTickGap={8} interval="preserveStartEnd" />
                      <YAxis tickLine={false} axisLine={false} tick={axisTick} width={44} tickFormatter={(v) => metric === "PT" ? `${v}d` : String(v)} />
                      <Tooltip
                        cursor={{ fill: "rgba(255,255,255,0.04)" }}
                        contentStyle={tooltipStyle}
                        labelFormatter={(label, payload) => `${label} · ${payload?.[0]?.payload?.date ?? ""}`}
                        formatter={(value) => metric === "PT" ? [`${value} days`, "Production time"] : [Number(value).toFixed(2), "ROI score"]}
                      />
                      <Bar dataKey={metric} radius={[4, 4, 0, 0]} maxBarSize={44}>
                        {chartData.map((entry) => <Cell key={entry.label + entry.date} fill={metric === "PT" ? "#4f8bff" : entry.color} />)}
                      </Bar>
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-3 grid gap-3 xl:grid-cols-[1.05fr_.95fr]">
        <Card>
          <CardHeader>
            <CardTitle>Game Leaderboard</CardTitle>
            <span className="text-xs text-slate-500">{count} game{count === 1 ? "" : "s"}</span>
          </CardHeader>
          <CardContent>
            {count === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">Add games to compare their production efficiency.</p>
            ) : (
              <div className="no-scrollbar max-h-[360px] overflow-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-slate-500">
                      <th className="pb-2 pr-2 font-medium">#</th>
                      <th className="pb-2 pr-2 font-medium">Game</th>
                      <th className="pb-2 pr-2 text-right font-medium">ARPDAU</th>
                      <th className="pb-2 pr-2 text-right font-medium">PT</th>
                      <th className="pb-2 pr-2 text-right font-medium">ROI</th>
                      <th className="pb-2 pr-2 font-medium">Rating</th>
                      <th className="pb-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map((game, index) => {
                      const gameRating = roiRating(game.roi);
                      return (
                        <tr key={game.id} className={cn("border-t border-white/[0.06]", editingId === game.id && "bg-purple-500/10")}>
                          <td className="py-2.5 pr-2 text-slate-400">{index + 1}</td>
                          <td className="max-w-[180px] truncate py-2.5 pr-2 font-medium">
                            {game.name}
                            <div className="text-[11px] font-normal text-slate-500">{shortDate(game.date)}</div>
                          </td>
                          <td className="py-2.5 pr-2 text-right tabular-nums text-slate-300">{trimNumber(game.arpdau)}</td>
                          <td className="py-2.5 pr-2 text-right tabular-nums text-slate-300">{trimNumber(game.pt)}d</td>
                          <td className="py-2.5 pr-2 text-right font-semibold tabular-nums" style={{ color: gameRating.color }}>{game.roi.toFixed(2)}</td>
                          <td className="py-2.5 pr-2">
                            <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                              <span className="h-2 w-2 rounded-full" style={{ background: gameRating.color }} />
                              {gameRating.short}
                            </span>
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex gap-1">
                              <button type="button" aria-label={`Edit ${game.name}`} onClick={() => startEdit(game)} className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-white/5 hover:text-white">
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button type="button" aria-label={`Delete ${game.name}`} onClick={() => remove(game)} className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-red-500/10 hover:text-red-300">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Efficiency Breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ["Games", String(count)],
                ["Avg ROI", count ? averageRoi.toFixed(2) : "—"],
                ["Avg PT", count ? `${Number(averagePt.toFixed(1))}d` : "—"],
                ["WR", count ? `${winRate.toFixed(0)}%` : "—"]
              ].map(([label, value]) => (
                <div key={label} className="rounded-md bg-white/[0.035] p-3">
                  <div className="text-xs text-slate-400">{label}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{value}</div>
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
                    <span className="truncate text-slate-300">{item.short}</span>
                    <span className="text-right tabular-nums">{item.value}</span>
                  </div>
                ))}
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">WR = share of games with ROI {WIN_ROI}+ (Strong or better).</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
