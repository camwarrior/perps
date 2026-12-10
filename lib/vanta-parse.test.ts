import assert from "node:assert/strict";
import test from "node:test";

import seedFile from "../data/vanta-v2-daily.json";
import {
  assembleVanta,
  BUILDER_ADDRESS,
  builderRank,
  epochBounds,
  epochIndex,
  OI_UNAVAILABLE,
  readAsterTotals,
  readBuilderStats,
  readNamedSeries,
  SEASON_START_MS,
  ASTER_CLOSED_DAY_NOTE,
  vantaResponseCache,
  yyyymmddToUtcMs,
  type BuilderRow,
  type VantaInputs,
  type VantaStoredDay,
} from "./vanta-parse";

const DEC8 = "20261208";
const DEC9 = "20261209";
const DEC14 = "20261214";
const DEC15 = "20261215";
const NOW = Date.parse("2026-12-10T06:40:00.000Z");

function point(date: string, value: number) {
  return { date, value };
}

function volumeBody(
  windows: Record<string, Record<string, Array<{ date: string; value: number }>>>,
): unknown {
  return { code: "000000", success: true, data: windows };
}

function inputs(patch: Partial<VantaInputs> = {}): VantaInputs {
  return {
    now: NOW,
    volume: { state: "absent", points: [] },
    fees: { state: "absent", points: [] },
    totals: { state: "ok", byDate: new Map() },
    stats: { state: "error", rows: [] },
    stored: [],
    ...patch,
  };
}

function row(partial: Partial<BuilderRow> & Pick<BuilderRow, "address" | "volume">): BuilderRow {
  return {
    name: partial.name ?? "",
    address: partial.address,
    volume: partial.volume,
    fees: partial.fees ?? 0,
    trades: partial.trades ?? 0,
    traders: partial.traders ?? 0,
  };
}

test("yyyymmdd is a UTC midnight and rejects impossible dates", () => {
  assert.equal(yyyymmddToUtcMs(DEC8), Date.UTC(2026, 11, 8));
  assert.equal(yyyymmddToUtcMs("20260231"), null);
  assert.equal(yyyymmddToUtcMs("2026-12-08"), null);
});

test("epoch 1 is the seven UTC days from 8 Dec through 14 Dec", () => {
  assert.equal(epochIndex(SEASON_START_MS), 1);
  assert.equal(epochIndex(Date.UTC(2026, 11, 14)), 1);
  assert.equal(epochIndex(Date.UTC(2026, 11, 15)), 2);
  assert.equal(epochIndex(SEASON_START_MS - 1), 0);
  const first = epochBounds(1);
  assert.equal(first.startMs, Date.UTC(2026, 11, 8));
  assert.equal(first.endMs, Date.UTC(2026, 11, 15));
});

test("the series uses VantaDEX only and lets the shorter window revise a day", () => {
  const series = readNamedSeries(
    volumeBody({
      month: {
        Vanta: [point(DEC8, 1)],
        VantaDEX: [point("20261207", 50), point(DEC8, 10)],
      },
      week: {
        VantaDEX: [point(DEC8, 12), point(DEC9, 20)],
      },
    }),
    "VantaDEX",
  );
  assert.equal(series.state, "ok");
  assert.deepEqual(series.points, [point("20261207", 50), point(DEC8, 12), point(DEC9, 20)]);
});

test("a builder missing from every window is absent, and a bad envelope is an error", () => {
  assert.equal(readNamedSeries(volumeBody({ month: { Other: [point(DEC8, 1)] } }), "VantaDEX").state, "absent");
  assert.equal(readNamedSeries("not json", "VantaDEX").state, "error");
  assert.equal(readNamedSeries({ code: "000000", success: false, data: {} }, "VantaDEX").state, "error");
});

test("rank follows the VantaDEX address, not the other builders named Vanta", () => {
  const rows = [
    row({ name: "Vanta", address: "0xF689C5620579d66dF86bCB8DD2A7fEF472a043AD", volume: 30_000 }),
    row({ name: "VantaDEX", address: BUILDER_ADDRESS.toLowerCase(), volume: 14_000_000, traders: 108, trades: 1676 }),
    row({ name: "VANTA", address: "0x539fcd8d38939D8A35247fEc131740b92Eba95C1", volume: 400 }),
    row({ name: "Bigger", address: "0x1111111111111111111111111111111111111111", volume: 20_000_000 }),
  ];
  const parsed = readBuilderStats({
    code: "000000",
    success: true,
    data: rows.map((item) => ({
      name: item.name,
      address: item.address,
      volume: item.volume,
      fees: item.fees,
      tradeCount: item.trades,
      traders: item.traders,
    })),
  });
  const rank = builderRank(parsed.rows, BUILDER_ADDRESS);
  assert.deepEqual(rank, { rank: 2, total: 4 });
});

test("equal volume ties break by address", () => {
  const rows = [
    row({ address: "0xbbb", volume: 5 }),
    row({ address: "0xaaa", volume: 5 }),
  ];
  assert.equal(builderRank(rows, "0xaaa")?.rank, 1);
  assert.equal(builderRank(rows, "0xbbb")?.rank, 2);
});

test("season view drops days before 8 Dec and does not invent open interest", () => {
  const stored: VantaStoredDay[] = [
    { date: "20261207", volumeUsd: 999, feesUsd: 1, allBuildersVolumeUsd: null, asterVolumeUsd: null },
    { date: DEC8, volumeUsd: 10, feesUsd: 1, allBuildersVolumeUsd: null, asterVolumeUsd: null },
  ];
  const view = assembleVanta(
    inputs({
      volume: { state: "ok", points: [point("20261201", 70), point(DEC8, 264), point(DEC9, 1000)] },
      fees: { state: "ok", points: [point(DEC8, -2.5), point(DEC9, 4)] },
      totals: {
        state: "ok",
        byDate: new Map([
          [DEC8, { builderVolume: 1000, totalVolume: 5000 }],
          [DEC9, { builderVolume: 4000, totalVolume: 0 }],
          ["20261210", { builderVolume: 9, totalVolume: 9 }],
        ]),
      },
      stats: {
        state: "ok",
        rows: [row({ name: "VantaDEX", address: BUILDER_ADDRESS, volume: 2000, fees: 30, traders: 108, trades: 1676 })],
      },
      stored,
    }),
  );

  assert.deepEqual(
    view.days.map((day) => day.date),
    [DEC8, DEC9],
  );
  assert.equal(view.days[0]?.volumeUsd, 264);
  assert.equal(view.days[0]?.cumulativeUsd, 264);
  assert.equal(view.days[1]?.cumulativeUsd, 1264);
  assert.equal(view.days[0]?.feesUsd, -2.5);
  assert.equal(view.days[0]?.open, false);
  assert.equal(view.omittedBeforeSeasonUsd, 70);
  assert.equal(view.seasonVolumeUsd, 1264);
  assert.equal(view.buildersShare?.days, 2);
  assert.equal(view.asterShare?.days, 1);
  assert.equal(view.oi, null);
  assert.equal(view.oiNote, OI_UNAVAILABLE);
  assert.equal(view.rank, 1);
  assert.equal(view.traders, 108);
  assert.equal(view.epochs.length, 1);
  assert.equal(view.epochs[0]?.status, "en curso");
  assert.equal(view.epochs[0]?.volumeUsd, 1264);
  assert.equal(view.toFreeze?.some((day) => day.date === "20261210"), false);
  assert.equal(view.toFreeze?.some((day) => day.date === DEC9), true);
  assert.equal(view.latestDay, DEC9);
  assert.equal(ASTER_CLOSED_DAY_NOTE, "Aster publica el volumen por día UTC cerrado; no hay datos intradía públicos");
  assert.match(view.notes.join(" "), /taker más maker/);
  assert.match(view.notes.join(" "), /días UTC/);
  assert.equal(vantaResponseCache(view).cdn.includes("s-maxage=3600"), true);
  assert.equal(vantaResponseCache(view).browser.includes("s-maxage=3600"), true);
});

test("a closed epoch ends before 15 Dec and the next one starts that midnight", () => {
  const view = assembleVanta(
    inputs({
      now: Date.parse("2026-12-16T00:30:00.000Z"),
      volume: { state: "ok", points: [point(DEC14, 5), point(DEC15, 7)] },
    }),
  );
  assert.equal(view.epochs[0]?.index, 1);
  assert.equal(view.epochs[0]?.status, "incompleta");
  assert.equal(view.epochs[0]?.volumeUsd, 5);
  assert.equal(view.epochs[1]?.index, 2);
  assert.equal(view.epochs[1]?.status, "en curso");
  assert.equal(view.epochs[1]?.volumeUsd, 7);
  assert.match(view.epochs[0]?.label ?? "", /8 dic 00:00/);
  assert.match(view.epochs[0]?.label ?? "", /15 dic 00:00/);
});

test("exchange totals do not create a Vanta day, and a missed series keeps the stored days", () => {
  const view = assembleVanta(
    inputs({
      volume: { state: "error", points: [] },
      totals: { state: "ok", byDate: new Map([[DEC9, { builderVolume: 10, totalVolume: 10 }]]) },
      stored: [{ date: DEC8, volumeUsd: 3, feesUsd: null, allBuildersVolumeUsd: 9, asterVolumeUsd: null }],
      errors: { volume: "timeout" },
    }),
  );
  assert.deepEqual(
    view.days.map((day) => day.date),
    [DEC8],
  );
  assert.equal(view.days[0]?.allBuildersVolumeUsd, 9);
  assert.match(view.error ?? "", /timeout/);
  assert.match(view.error ?? "", /último guardado/);
  assert.equal(vantaResponseCache(view).browser.includes("max-age=0"), true);
});

test("today's UTC row stays open and is not frozen", () => {
  const view = assembleVanta(
    inputs({
      volume: { state: "ok", points: [point("20261210", 15)] },
    }),
  );
  assert.equal(view.days[0]?.open, true);
  assert.equal(view.toFreeze?.length, 0);
});

test("the checked-in seed is Vanta V2 from 8 Dec and matches the published 8 Dec notional", () => {
  const days = (seedFile as { days: VantaStoredDay[] }).days;
  assert.ok(days.every((day) => day.date >= "20261208"));
  const first = days.find((day) => day.date === DEC8);
  assert.ok(first);
  assert.ok(Math.abs((first?.volumeUsd ?? 0) - 264240.15029216) < 1e-6);
  const view = assembleVanta(inputs({ stored: days, volume: { state: "absent", points: [] } }));
  assert.equal(view.days.length, days.length);
  assert.ok((view.seasonVolumeUsd ?? 0) > 14_000_000);
});

test("aster totals keep a missing side empty", () => {
  const totals = readAsterTotals({
    code: "000000",
    success: true,
    data: { "20261208": { builderVolume: 10, totalVolume: 40 }, nope: { builderVolume: 1 } },
  });
  assert.equal(totals.state, "ok");
  assert.equal(totals.byDate.get(DEC8)?.totalVolume, 40);
  assert.equal(totals.byDate.has("nope"), false);
});
