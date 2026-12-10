import { asArray, asRecord, asString, parseNumber } from "@/lib/number";

/** V2 launch and Frontier Season epoch 1, 2026-12-08 00:00 UTC. */
export const SEASON_START = "20261208";
export const SEASON_START_MS = Date.UTC(2026, 11, 8);
export const EPOCH_DAYS = 7;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const EPOCH_MS = EPOCH_DAYS * DAY_MS;

export const BUILDER_NAME = "VantaDEX";
export const BUILDER_ADDRESS = "0x42997D96976BAD01c160dA34e87b34bB4EeC6389";

export const OI_UNAVAILABLE = "OI no disponible públicamente para Vanta V2";

/** Aster publishes closed UTC days only. A healthy read is reused for about an hour. */
export const VANTA_REFRESH_MS = 60 * 60 * 1000;
export const VANTA_REFRESH_SECONDS = VANTA_REFRESH_MS / 1000;

export const ASTER_CLOSED_DAY_NOTE =
  "Aster publica el volumen por día UTC cerrado; no hay datos intradía públicos";

export const VANTA_SOURCE =
  "Aster Code · timeSeries/volume, timeSeries/fees, timeSeries/volumeAndTraders, stats/stats";

const METHOD_NOTES = [
  "Los días llegan como yyyymmdd, sin zona horaria. Se tratan como días UTC.",
  "Aster no documenta si el volumen del builder cuenta un solo lado o taker más maker.",
  "Volumen en notional USD. Solo Vanta V2 (builder VantaDEX) desde el 8 dic 2026, 00:00 UTC. No se muestra V1.",
  "Traders, trades, puesto y acumulado publicado son el total que Aster muestra para VantaDEX. Esa API no los parte por día ni por temporada.",
  "Las épocas de Frontier Season duran 7 días desde el 8 dic 2026, 00:00 UTC. La época 1 va del 8 dic 00:00 al 15 dic 00:00 UTC y no incluye el día 15.",
];

const WINDOWS = ["season", "month", "week"] as const;

export type UpstreamState = "ok" | "absent" | "error";

export type SeriesPoint = { date: string; value: number };

export type NamedSeries = { state: UpstreamState; points: SeriesPoint[] };

export type AsterDayTotals = { builderVolume: number | null; totalVolume: number | null };

export type TotalsSeries = { state: "ok" | "error"; byDate: Map<string, AsterDayTotals> };

export type BuilderRow = {
  name: string;
  address: string;
  volume: number;
  fees: number;
  trades: number;
  traders: number;
};

export type StatsSeries = { state: UpstreamState; rows: BuilderRow[] };

export type VantaStoredDay = {
  date: string;
  volumeUsd: number | null;
  feesUsd: number | null;
  allBuildersVolumeUsd: number | null;
  asterVolumeUsd: number | null;
};

export type VantaDay = VantaStoredDay & {
  t: number;
  /** True when this yyyymmdd is today's UTC date. Aster may still revise it. */
  open: boolean;
  /** Sum of known daily notionals from the season start through this day. */
  cumulativeUsd: number | null;
};

export type VantaEpoch = {
  index: number;
  startMs: number;
  /** Exclusive. Epoch 1 ends when 15 Dec 2026 00:00 UTC starts. */
  endMs: number;
  label: string;
  volumeUsd: number | null;
  feesUsd: number | null;
  daysWithVolume: number;
  status: "en curso" | "cerrada" | "incompleta";
};

export type VolumeShare = {
  ratio: number;
  volumeUsd: number;
  totalUsd: number;
  days: number;
};

export type VantaUpstream = {
  volume: UpstreamState;
  fees: UpstreamState;
  stats: UpstreamState;
  totals: "ok" | "error";
};

export type VantaPayload = {
  ok: boolean;
  stale: boolean;
  error: string | null;
  generatedAt: number;
  builder: { name: string; address: string };
  seasonStart: string;
  source: string;
  notes: string[];
  days: VantaDay[];
  seasonVolumeUsd: number | null;
  seasonFeesUsd: number | null;
  publishedVolumeUsd: number | null;
  publishedFeesUsd: number | null;
  /** Sum of this builder's daily volume before the season, when the live series still includes those days. */
  omittedBeforeSeasonUsd: number | null;
  traders: number | null;
  trades: number | null;
  rank: number | null;
  builderCount: number | null;
  buildersShare: VolumeShare | null;
  asterShare: VolumeShare | null;
  epochs: VantaEpoch[];
  /** Newest yyyymmdd with a volume or fee in the season window. Null when Aster has not published one. */
  latestDay: string | null;
  oi: null;
  oiNote: typeof OI_UNAVAILABLE;
  upstream: VantaUpstream;
  /** Closed season days from this live read. The server stores them and does not send them to the browser. */
  toFreeze?: VantaStoredDay[];
};

export type VantaInputs = {
  now: number;
  volume: NamedSeries;
  fees: NamedSeries;
  totals: TotalsSeries;
  stats: StatsSeries;
  stored: VantaStoredDay[];
  errors?: Partial<Record<"volume" | "fees" | "stats" | "totals", string | null>>;
};

const usdFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const dayLabel = new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", day: "numeric", month: "short" });

export function utcMidnight(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Calendar date yyyymmdd as UTC midnight. Invalid dates are null. */
export function yyyymmddToUtcMs(date: string): number | null {
  if (!/^\d{8}$/.test(date)) return null;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return ms;
}

export function epochIndex(dayMs: number): number {
  if (dayMs < SEASON_START_MS) return 0;
  return Math.floor((dayMs - SEASON_START_MS) / EPOCH_MS) + 1;
}

export function epochBounds(index: number): { startMs: number; endMs: number } {
  const startMs = SEASON_START_MS + (index - 1) * EPOCH_MS;
  return { startMs, endMs: startMs + EPOCH_MS };
}

function formatDay(ms: number): string {
  return dayLabel.format(new Date(ms)).replace(".", "");
}

function usd(value: number): string {
  return `${usdFormat.format(Math.round(value))} USD`;
}

export function envelopeData(payload: unknown): { ok: true; data: unknown } | { ok: false } {
  const root = asRecord(payload);
  if (!root || !("data" in root)) return { ok: false };
  const code = root.code;
  const success = root.success;
  if (code == null && success == null) return { ok: false };
  if (code != null && code !== "000000") return { ok: false };
  if (success != null && success !== true) return { ok: false };
  return { ok: true, data: root.data };
}

function matchKey(record: Record<string, unknown>, name: string): unknown {
  if (Object.prototype.hasOwnProperty.call(record, name)) return record[name];
  const target = name.toLowerCase();
  const keys = Object.keys(record).filter((key) => key.toLowerCase() === target);
  if (keys.length !== 1) return undefined;
  return record[keys[0] as string];
}

function readPointList(value: unknown): SeriesPoint[] {
  const rows = asArray(value);
  if (!rows) return [];
  const points: SeriesPoint[] = [];
  for (const row of rows) {
    const item = asRecord(row);
    if (!item) continue;
    const date = asString(item.date);
    const amount = parseNumber(item.value);
    if (!date || amount == null || yyyymmddToUtcMs(date) == null) continue;
    points.push({ date, value: amount });
  }
  return points;
}

/** Daily `{date, value}` rows for one builder, merged across season, month and week. Later windows win on the same date. */
export function readNamedSeries(payload: unknown, name: string): NamedSeries {
  const env = envelopeData(payload);
  if (!env.ok) return { state: "error", points: [] };
  const data = asRecord(env.data);
  if (!data) return { state: "error", points: [] };
  const merged = new Map<string, number>();
  let present = false;
  for (const windowName of WINDOWS) {
    const builders = asRecord(data[windowName]);
    if (!builders) continue;
    const rows = matchKey(builders, name);
    if (rows === undefined) continue;
    present = true;
    for (const point of readPointList(rows)) merged.set(point.date, point.value);
  }
  const points = [...merged.entries()]
    .toSorted((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({ date, value }));
  return { state: present ? "ok" : "absent", points };
}

export function readAsterTotals(payload: unknown): TotalsSeries {
  const env = envelopeData(payload);
  if (!env.ok) return { state: "error", byDate: new Map() };
  const data = asRecord(env.data);
  if (!data) return { state: "error", byDate: new Map() };
  const byDate = new Map<string, AsterDayTotals>();
  for (const [date, value] of Object.entries(data)) {
    if (yyyymmddToUtcMs(date) == null) continue;
    const item = asRecord(value);
    if (!item) continue;
    const builderVolume = parseNumber(item.builderVolume);
    const totalVolume = parseNumber(item.totalVolume);
    if (builderVolume == null && totalVolume == null) continue;
    byDate.set(date, { builderVolume, totalVolume });
  }
  return { state: "ok", byDate };
}

function dedupeBuilders(rows: BuilderRow[]): BuilderRow[] {
  const byAddress = new Map<string, BuilderRow>();
  const nameless: BuilderRow[] = [];
  for (const row of rows) {
    const key = row.address.toLowerCase();
    if (!key) {
      nameless.push(row);
      continue;
    }
    const previous = byAddress.get(key);
    if (!previous || row.volume > previous.volume) byAddress.set(key, row);
  }
  return [...byAddress.values(), ...nameless];
}

export function readBuilderStats(payload: unknown): StatsSeries {
  const env = envelopeData(payload);
  if (!env.ok) return { state: "error", rows: [] };
  const list = asArray(env.data);
  if (!list) return { state: "error", rows: [] };
  const rows: BuilderRow[] = [];
  for (const row of list) {
    const item = asRecord(row);
    if (!item) continue;
    rows.push({
      name: asString(item.name) ?? "",
      address: asString(item.address) ?? "",
      volume: parseNumber(item.volume) ?? 0,
      fees: parseNumber(item.fees) ?? 0,
      trades: parseNumber(item.tradeCount) ?? 0,
      traders: parseNumber(item.traders) ?? 0,
    });
  }
  return { state: "ok", rows: dedupeBuilders(rows) };
}

export function findBuilder(rows: BuilderRow[], address: string): BuilderRow | null {
  const target = address.toLowerCase();
  return rows.find((row) => row.address.toLowerCase() === target) ?? null;
}

/** 1-based rank by published cumulative volume. Ties break by address, then by input order. */
export function builderRank(rows: BuilderRow[], address: string): { rank: number; total: number } | null {
  const target = address.toLowerCase();
  const ordered = rows
    .map((row, order) => ({ row, order }))
    .toSorted(
      (a, b) =>
        b.row.volume - a.row.volume ||
        a.row.address.toLowerCase().localeCompare(b.row.address.toLowerCase()) ||
        a.order - b.order,
    );
  const index = ordered.findIndex((item) => item.row.address.toLowerCase() === target);
  if (index < 0) return null;
  return { rank: index + 1, total: rows.length };
}

function blankDay(date: string): VantaStoredDay {
  return {
    date,
    volumeUsd: null,
    feesUsd: null,
    allBuildersVolumeUsd: null,
    asterVolumeUsd: null,
  };
}

function paint(day: VantaStoredDay, patch: Partial<VantaStoredDay>): void {
  const fields = ["volumeUsd", "feesUsd", "allBuildersVolumeUsd", "asterVolumeUsd"] as const;
  for (const field of fields) {
    const value = patch[field];
    if (typeof value === "number" && Number.isFinite(value)) day[field] = value;
  }
}

function sumField(days: VantaStoredDay[], field: "volumeUsd" | "feesUsd"): number | null {
  let total = 0;
  let any = false;
  for (const day of days) {
    const value = day[field];
    if (value == null) continue;
    total += value;
    any = true;
  }
  return any ? total : null;
}

function shareOf(days: VantaDay[], field: "allBuildersVolumeUsd" | "asterVolumeUsd"): VolumeShare | null {
  let volumeUsd = 0;
  let totalUsd = 0;
  let count = 0;
  for (const day of days) {
    const part = day[field];
    if (day.volumeUsd == null || part == null || !(part > 0)) continue;
    volumeUsd += day.volumeUsd;
    totalUsd += part;
    count += 1;
  }
  if (count === 0 || !(totalUsd > 0)) return null;
  return { ratio: volumeUsd / totalUsd, volumeUsd, totalUsd, days: count };
}

function paren(error: string | null | undefined): string {
  return error ? ` (${error})` : "";
}

function explain(upstream: VantaUpstream, errors: VantaInputs["errors"]): string | null {
  const parts: string[] = [];
  if (upstream.volume === "error") parts.push(`Aster no respondió la serie de volumen${paren(errors?.volume)}.`);
  if (upstream.volume === "absent") {
    parts.push("Aster respondió, pero VantaDEX no viene en la serie diaria de esta ventana.");
  }
  if (upstream.fees === "error") parts.push(`No se pudieron leer las comisiones diarias${paren(errors?.fees)}.`);
  if (upstream.stats === "error") parts.push(`No se pudieron leer traders, trades ni el puesto${paren(errors?.stats)}.`);
  if (upstream.stats === "absent") parts.push("El listado de builders no incluye la dirección de VantaDEX.");
  if (upstream.totals === "error") parts.push(`No se pudo leer el volumen total de Aster, así que no hay reparto${paren(errors?.totals)}.`);
  if (parts.length === 0) return null;
  const saved = upstream.volume === "ok" ? "" : " Se muestra lo último guardado.";
  return `${parts.join(" ")}${saved}`;
}

function normalizeStored(days: VantaStoredDay[]): VantaStoredDay[] {
  const out: VantaStoredDay[] = [];
  for (const day of days) {
    const date = day.date;
    if (yyyymmddToUtcMs(date) == null || date < SEASON_START) continue;
    const next = blankDay(date);
    paint(next, day);
    if (next.volumeUsd == null && next.feesUsd == null && next.allBuildersVolumeUsd == null && next.asterVolumeUsd == null) {
      continue;
    }
    out.push(next);
  }
  return out;
}

/**
 * Builds the Vanta V2 view from the public Aster payloads and any days already stored.
 * Days before 2026-12-08 are dropped. Nothing here invents a missing number.
 */
export function assembleVanta(input: VantaInputs): VantaPayload {
  const today = utcMidnight(input.now);
  const horizon = today + DAY_MS;
  const byDate = new Map<string, VantaStoredDay>();

  const ensure = (date: string): VantaStoredDay | null => {
    const ms = yyyymmddToUtcMs(date);
    if (ms == null || date < SEASON_START || ms >= horizon) return null;
    let day = byDate.get(date);
    if (!day) {
      day = blankDay(date);
      byDate.set(date, day);
    }
    return day;
  };

  for (const stored of normalizeStored(input.stored)) {
    const day = ensure(stored.date);
    if (day) paint(day, stored);
  }

  let omittedBeforeSeasonUsd: number | null = null;
  if (input.volume.state === "ok") {
    let omitted = 0;
    let sawEarly = false;
    for (const point of input.volume.points) {
      const ms = yyyymmddToUtcMs(point.date);
      if (ms == null || ms >= horizon) continue;
      if (point.date < SEASON_START) {
        omitted += point.value;
        sawEarly = true;
        continue;
      }
      const day = ensure(point.date);
      if (day) day.volumeUsd = point.value;
    }
    omittedBeforeSeasonUsd = sawEarly ? omitted : null;
  }

  if (input.fees.state === "ok") {
    for (const point of input.fees.points) {
      const day = ensure(point.date);
      if (day) day.feesUsd = point.value;
    }
  }

  if (input.totals.state === "ok") {
    for (const [date, totals] of input.totals.byDate) {
      // Totals are the whole exchange. They must not invent a Vanta day that the builder series does not have.
      const day = byDate.get(date);
      if (!day || date < SEASON_START) continue;
      if (totals.builderVolume != null) day.allBuildersVolumeUsd = totals.builderVolume;
      if (totals.totalVolume != null) day.asterVolumeUsd = totals.totalVolume;
    }
  }

  const ordered = [...byDate.values()].toSorted((a, b) => a.date.localeCompare(b.date));
  let runningVolume = 0;
  let sawVolume = false;
  const days: VantaDay[] = [];
  for (const day of ordered) {
    if (day.volumeUsd != null) {
      runningVolume += day.volumeUsd;
      sawVolume = true;
    }
    days.push({
      ...day,
      t: yyyymmddToUtcMs(day.date) as number,
      open: yyyymmddToUtcMs(day.date) === today,
      cumulativeUsd: sawVolume ? runningVolume : null,
    });
  }

  const seasonVolumeUsd = sumField(days, "volumeUsd");
  const seasonFeesUsd = sumField(days, "feesUsd");

  const statsState: UpstreamState =
    input.stats.state === "ok" ? (findBuilder(input.stats.rows, BUILDER_ADDRESS) ? "ok" : "absent") : input.stats.state;
  const builder = statsState === "ok" ? findBuilder(input.stats.rows, BUILDER_ADDRESS) : null;
  const rank = builder ? builderRank(input.stats.rows, BUILDER_ADDRESS) : null;

  const upstream: VantaUpstream = {
    volume: input.volume.state,
    fees: input.fees.state,
    stats: statsState,
    totals: input.totals.state,
  };

  const notes = [...METHOD_NOTES];
  if (omittedBeforeSeasonUsd != null && omittedBeforeSeasonUsd > 0) {
    notes.push(
      `Hay ${usd(omittedBeforeSeasonUsd)} de este mismo builder anteriores al 8 dic 2026. No se muestran: la pestaña parte en Frontier Season. No es volumen de V1.`,
    );
  } else if (
    builder &&
    seasonVolumeUsd != null &&
    builder.volume - seasonVolumeUsd > 1 &&
    omittedBeforeSeasonUsd == null
  ) {
    notes.push(
      `El acumulado publicado supera a la suma desde el 8 dic en ${usd(builder.volume - seasonVolumeUsd)}. Esa diferencia no está en la serie diaria y no se grafica.`,
    );
  }

  const lastDay = days.length > 0 ? (days[days.length - 1] as VantaDay).t : null;
  const cursor = Math.max(lastDay ?? SEASON_START_MS, today);
  const lastEpoch = input.now >= SEASON_START_MS || lastDay != null ? epochIndex(cursor) : 0;
  const epochs: VantaEpoch[] = [];
  for (let index = 1; index <= lastEpoch; index += 1) {
    const bounds = epochBounds(index);
    const inside = days.filter((day) => day.t >= bounds.startMs && day.t < bounds.endMs);
    const withVolume = inside.filter((day) => day.volumeUsd != null);
    const open = input.now < bounds.endMs;
    const status = open ? "en curso" : withVolume.length < EPOCH_DAYS ? "incompleta" : "cerrada";
    epochs.push({
      index,
      startMs: bounds.startMs,
      endMs: bounds.endMs,
      label: `${formatDay(bounds.startMs)} 00:00 – ${formatDay(bounds.endMs)} 00:00 UTC`,
      volumeUsd: sumField(inside, "volumeUsd"),
      feesUsd: sumField(inside, "feesUsd"),
      daysWithVolume: withVolume.length,
      status,
    });
  }

  const toFreeze: VantaStoredDay[] = [];
  if (input.volume.state === "ok" || input.fees.state === "ok" || input.totals.state === "ok") {
    const liveDates = new Set<string>();
    if (input.volume.state === "ok") {
      for (const point of input.volume.points) {
        if (point.date >= SEASON_START && point.date < ymd(today)) liveDates.add(point.date);
      }
    }
    if (input.fees.state === "ok") {
      for (const point of input.fees.points) {
        if (point.date >= SEASON_START && point.date < ymd(today)) liveDates.add(point.date);
      }
    }
    for (const date of liveDates) {
      const day = byDate.get(date);
      if (!day) continue;
      toFreeze.push({ ...day });
    }
  }

  let latestDay: string | null = null;
  for (const day of days) {
    if (day.volumeUsd == null && day.feesUsd == null) continue;
    if (latestDay == null || day.date > latestDay) latestDay = day.date;
  }

  const publishedVolumeUsd = builder ? builder.volume : null;
  const publishedFeesUsd = builder ? builder.fees : null;
  const traders = builder ? builder.traders : null;
  const trades = builder ? builder.trades : null;

  return {
    ok: days.some((day) => day.volumeUsd != null || day.feesUsd != null) || publishedVolumeUsd != null || traders != null,
    stale: false,
    error: explain(upstream, input.errors),
    generatedAt: input.now,
    builder: { name: BUILDER_NAME, address: BUILDER_ADDRESS },
    seasonStart: "2026-12-08",
    source: VANTA_SOURCE,
    notes,
    days,
    seasonVolumeUsd,
    seasonFeesUsd,
    publishedVolumeUsd,
    publishedFeesUsd,
    omittedBeforeSeasonUsd,
    traders,
    trades,
    rank: rank?.rank ?? null,
    builderCount: rank?.total ?? (input.stats.state === "ok" ? input.stats.rows.length : null),
    buildersShare: shareOf(days, "allBuildersVolumeUsd"),
    asterShare: shareOf(days, "asterVolumeUsd"),
    epochs,
    latestDay,
    oi: null,
    oiNote: OI_UNAVAILABLE,
    upstream,
    toFreeze,
  };
}

function ymd(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}${month}${day}`;
}

const LONG_BROWSER = `public, max-age=0, s-maxage=${VANTA_REFRESH_SECONDS}, stale-while-revalidate=60`;
const LONG_CDN = `public, s-maxage=${VANTA_REFRESH_SECONDS}, stale-while-revalidate=60`;
const SHORT_BROWSER = "public, max-age=0, s-maxage=10, stale-while-revalidate=30";
const SHORT_CDN = "public, max-age=10, s-maxage=10, stale-while-revalidate=30";

/** Browser and CDN policies. CDN headers are repeated because a dynamic route can have Cache-Control rewritten. */
export function vantaResponseCache(payload: VantaPayload): { browser: string; cdn: string } {
  const healthy = payload.upstream.volume === "ok" && payload.upstream.stats === "ok" && !payload.stale;
  return healthy ? { browser: LONG_BROWSER, cdn: LONG_CDN } : { browser: SHORT_BROWSER, cdn: SHORT_CDN };
}
