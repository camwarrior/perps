import "server-only";

import { getCache, type RuntimeCache } from "@vercel/functions";
import { io } from "next/cache";

import seedFile from "../data/vanta-v2-daily.json";
import { fetchJson } from "@/lib/http";
import { asRecord, parseNumber, publicError } from "@/lib/number";
import {
  assembleVanta,
  BUILDER_NAME,
  readAsterTotals,
  readBuilderStats,
  readNamedSeries,
  SEASON_START,
  VANTA_REFRESH_MS,
  type NamedSeries,
  type StatsSeries,
  type TotalsSeries,
  type VantaPayload,
  type VantaStoredDay,
} from "@/lib/vanta-parse";

const ASTER = "https://www.asterdex.com/bapi/futures/v1/public/campaign/dashboard/aster-code";
const VOLUME_URL = `${ASTER}/timeSeries/volume`;
const FEES_URL = `${ASTER}/timeSeries/fees`;
const TOTALS_URL = `${ASTER}/timeSeries/volumeAndTraders`;
const STATS_URL = `${ASTER}/stats/stats`;

/** Aster has rejected non-browser clients. These headers match a normal visit to the public dashboard. */
const ASTER_HEADERS = {
  accept: "application/json",
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  referer: "https://www.asterdex.com/en/builder-dashboard",
  origin: "https://www.asterdex.com",
};

const READY_TTL_MS = VANTA_REFRESH_MS;
const RETRY_TTL_MS = 8_000;
const STALE_MS = 6 * 60 * 60 * 1000;
const FROZEN_TTL_SECONDS = 60 * 60 * 24 * 365;
const FIELDS = ["volumeUsd", "feesUsd", "allBuildersVolumeUsd", "asterVolumeUsd"] as const;

type SeedFile = { days?: unknown };
const seedDays = normalizeSeed((seedFile as SeedFile).days);

let cached: { at: number; ttl: number; data: VantaPayload } | null = null;
let lastGood: { at: number; data: VantaPayload } | null = null;
let inflight: Promise<VantaPayload> | null = null;
let memoryFrozen: Record<string, VantaStoredDay> | null = null;

function normalizeSeed(value: unknown): VantaStoredDay[] {
  if (!Array.isArray(value)) return [];
  const days: VantaStoredDay[] = [];
  for (const row of value) {
    const item = asRecord(row);
    const date = typeof item?.date === "string" ? item.date : null;
    if (!date || date < SEASON_START) continue;
    days.push({
      date,
      volumeUsd: parseNumber(item?.volumeUsd),
      feesUsd: parseNumber(item?.feesUsd),
      allBuildersVolumeUsd: parseNumber(item?.allBuildersVolumeUsd),
      asterVolumeUsd: parseNumber(item?.asterVolumeUsd),
    });
  }
  return days;
}

function remoteCache(): RuntimeCache | null {
  // Runtime Cache keeps closed days after Aster's rolling window drops them, including across deploys.
  if (process.env.VERCEL !== "1" && !process.env.RUNTIME_CACHE_ENDPOINT) return null;
  try {
    return getCache({ namespace: "camwarrior-perps-vanta-v1" });
  } catch {
    return null;
  }
}

function parseFrozen(value: unknown): Record<string, VantaStoredDay> {
  const record = asRecord(value);
  if (!record) return {};
  const days: Record<string, VantaStoredDay> = {};
  for (const [date, row] of Object.entries(record)) {
    const item = asRecord(row);
    if (!/^\d{8}$/.test(date) || !item || date < SEASON_START) continue;
    days[date] = {
      date,
      volumeUsd: parseNumber(item.volumeUsd),
      feesUsd: parseNumber(item.feesUsd),
      allBuildersVolumeUsd: parseNumber(item.allBuildersVolumeUsd),
      asterVolumeUsd: parseNumber(item.asterVolumeUsd),
    };
  }
  return days;
}

async function readFrozen(): Promise<VantaStoredDay[]> {
  const local = memoryFrozen ?? {};
  const cache = remoteCache();
  if (!cache) return Object.values(local);
  try {
    const stored = parseFrozen(await cache.get("days"));
    const merged = { ...stored, ...local };
    memoryFrozen = merged;
    return Object.values(merged);
  } catch {
    return Object.values(local);
  }
}

async function writeFrozen(days: VantaStoredDay[]): Promise<void> {
  if (days.length === 0) return;
  const apply = (current: Record<string, VantaStoredDay>) => {
    for (const day of days) {
      if (day.date < SEASON_START) continue;
      const slot = current[day.date] ?? {
        date: day.date,
        volumeUsd: null,
        feesUsd: null,
        allBuildersVolumeUsd: null,
        asterVolumeUsd: null,
      };
      for (const field of FIELDS) {
        const value = day[field];
        if (typeof value === "number" && Number.isFinite(value)) slot[field] = value;
      }
      current[day.date] = slot;
    }
  };

  const cache = remoteCache();
  if (!cache) {
    const current = { ...(memoryFrozen ?? {}) };
    apply(current);
    memoryFrozen = current;
    return;
  }
  try {
    const current = parseFrozen(await cache.get("days"));
    apply(current);
    await cache.set("days", current, { ttl: FROZEN_TTL_SECONDS, name: "vanta-v2-days" });
    memoryFrozen = { ...(memoryFrozen ?? {}), ...current };
  } catch {
    const current = { ...(memoryFrozen ?? {}) };
    apply(current);
    memoryFrozen = current;
  }
}

type Pull<T> = { body: T; error: string | null };

async function pull(url: string): Promise<Pull<unknown>> {
  try {
    const body = await fetchJson(url, { timeoutMs: 12_000, retries: 1, headers: ASTER_HEADERS });
    return { body, error: null };
  } catch (error) {
    return { body: null, error: publicError(error) };
  }
}

function seriesOrError(pullResult: Pull<unknown>, name: string): NamedSeries {
  if (pullResult.error) return { state: "error", points: [] };
  const series = readNamedSeries(pullResult.body, name);
  return series.state === "error" ? { state: "error", points: [] } : series;
}

function publicPayload(payload: VantaPayload): VantaPayload {
  const body = { ...payload };
  delete body.toFreeze;
  return body;
}

async function load(now: number): Promise<VantaPayload> {
  const [volumePull, feesPull, totalsPull, statsPull] = await Promise.all([
    pull(VOLUME_URL),
    pull(FEES_URL),
    pull(TOTALS_URL),
    pull(STATS_URL),
  ]);

  const volume = seriesOrError(volumePull, BUILDER_NAME);
  const fees = seriesOrError(feesPull, BUILDER_NAME);
  const totals: TotalsSeries = totalsPull.error
    ? { state: "error", byDate: new Map() }
    : readAsterTotals(totalsPull.body);
  const stats: StatsSeries = statsPull.error ? { state: "error", rows: [] } : readBuilderStats(statsPull.body);

  const frozen = await readFrozen();
  const built = assembleVanta({
    now,
    volume,
    fees,
    totals,
    stats,
    stored: [...seedDays, ...frozen],
    errors: {
      volume: volumePull.error ?? (volume.state === "error" ? "respuesta inválida" : null),
      fees: feesPull.error ?? (fees.state === "error" ? "respuesta inválida" : null),
      totals: totalsPull.error ?? (totals.state === "error" ? "respuesta inválida" : null),
      stats: statsPull.error ?? (stats.state === "error" ? "respuesta inválida" : null),
    },
  });

  await writeFrozen(built.toFreeze ?? []);
  const body = publicPayload(built);

  if (body.upstream.volume !== "ok" && lastGood && now - lastGood.at < STALE_MS) {
    return { ...lastGood.data, stale: true, error: body.error ?? lastGood.data.error };
  }

  if (body.upstream.volume === "ok") lastGood = { at: now, data: body };
  return body;
}

export async function getVanta(): Promise<VantaPayload> {
  await io();
  const now = Date.now();
  if (cached && now - cached.at < cached.ttl) return cached.data;
  if (inflight) return inflight;

  inflight = load(now)
    .then((data) => {
      const ttl = data.upstream.volume === "ok" && !data.stale ? READY_TTL_MS : RETRY_TTL_MS;
      cached = { at: Date.now(), ttl, data };
      return data;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}
