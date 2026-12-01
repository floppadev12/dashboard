"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Edit3, MoreVertical, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { GameCard } from "@/lib/types";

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

export function AnalyticsView({ dashboardGames = [] }: { dashboardGames?: GameCard[] }) {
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

  const thumbnails = useMemo(() => {
    const map = new Map<string, string>();
    dashboardGames.forEach((game) => { if (game.thumbnail) map.set(game.title.trim().toLowerCase(), game.thumbnail); });
    return map;
  }, [dashboardGames]);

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
    document.getElementById("roi-calculator")?.scrollIntoView({ behavior: "smooth", block: "center" });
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
            <CardTitle>Game Leaderboard</CardTitle>
            <span className="text-xs text-slate-500">{count} game{count === 1 ? "" : "s"}</span>
          </CardHeader>
          {/* Same cards as Games Overview: two rows show, the rest scroll. Padding keeps the hover lift from being cut off. */}
          <CardContent>
            {count === 0 ? (
              <p className="grid min-h-[154px] place-items-center text-center text-sm text-slate-500">Add games to compare their production efficiency.</p>
            ) : (
              <div className="no-scrollbar -m-1 grid max-h-[328px] grid-cols-1 gap-3 overflow-y-auto p-1 sm:grid-cols-2 xl:grid-cols-3">
                {ranked.map((game, index) => (
                  <RoiGameCard
                    key={game.id}
                    game={game}
                    roi={game.roi}
                    rank={index + 1}
                    thumbnail={thumbnails.get(game.name.trim().toLowerCase())}
                    editing={editingId === game.id}
                    onEdit={() => startEdit(game)}
                    onDelete={() => remove(game)}
                  />
                ))}
              </div>
            )}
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
        <Card id="roi-calculator">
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
                <input value={name} onChange={(event) => setName(event.target.value)} list="roi-dashboard-games" placeholder="Game name (optional)" aria-label="Game name" className={inputClass} />
                <datalist id="roi-dashboard-games">
                  {dashboardGames.map((game) => <option key={game.id} value={game.title} />)}
                </datalist>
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

function RoiGameCard({ game, roi, rank, thumbnail, editing, onEdit, onDelete }: { game: RoiGame; roi: number; rank: number; thumbnail?: string; editing: boolean; onEdit: () => void; onDelete: () => void }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const rating = roiRating(roi);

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
      <span className={cn("absolute left-2 top-2 z-10 rounded-md px-2 py-1 text-xs font-extrabold shadow-lg", rankStyle)}>#{rank}</span>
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
        <div className="mt-2 flex items-center justify-between gap-3 text-xs font-semibold">
          <span className="truncate text-slate-200/90">{trimNumber(game.pt)}d PT</span>
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#3d3410]/90 px-2.5 py-1 text-[#ffd84d] ring-1 ring-[#ffd84d]/25 backdrop-blur" title={rating.label}>
            ROI <span className="font-extrabold tabular-nums">{roi.toFixed(2)}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
