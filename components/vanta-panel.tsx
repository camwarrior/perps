"use client";

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";

import { formatCompact, formatFull } from "@/lib/format";
import { formatSantiagoStamp } from "@/lib/time";
import {
  ASTER_CLOSED_DAY_NOTE,
  BUILDER_ADDRESS,
  BUILDER_NAME,
  epochIndex,
  OI_UNAVAILABLE,
  VANTA_REFRESH_MS,
  yyyymmddToUtcMs,
  type VantaDay,
  type VantaPayload,
  type VolumeShare,
} from "@/lib/vanta-parse";

const DAY_LONG = new Intl.DateTimeFormat("es-CL", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const DAY_SHORT = new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", day: "numeric", month: "short" });
const USD_GROUPED = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const USD_CENTS = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const USD_MONEY = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CLIENT_TTL_MS = VANTA_REFRESH_MS;
const MARGIN = { top: 10, right: 8, bottom: 26, left: 56 };

let clientCache: { at: number; data: VantaPayload } | null = null;
let clientJob: Promise<VantaPayload> | null = null;

function isDay(value: unknown): value is VantaDay {
  if (!value || typeof value !== "object") return false;
  const day = value as VantaDay;
  return typeof day.date === "string" && /^\d{8}$/.test(day.date) && day.date >= "20261208" && typeof day.t === "number";
}

function isVantaPayload(value: unknown): value is VantaPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as VantaPayload;
  return (
    payload.builder?.name === BUILDER_NAME &&
    payload.builder.address?.toLowerCase() === BUILDER_ADDRESS.toLowerCase() &&
    payload.oi === null &&
    payload.oiNote === OI_UNAVAILABLE &&
    payload.seasonStart === "2026-12-08" &&
    typeof payload.generatedAt === "number" &&
    Array.isArray(payload.notes) &&
    Array.isArray(payload.epochs) &&
    Array.isArray(payload.days) &&
    payload.days.every((day) => isDay(day))
  );
}

function loadVanta(): Promise<VantaPayload> {
  if (clientJob) return clientJob;
  clientJob = fetch("/api/vanta", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw new Error("HTTP");
      const body: unknown = await response.json();
      if (!isVantaPayload(body)) throw new Error("payload");
      clientCache = { at: Date.now(), data: body };
      return body;
    })
    .finally(() => {
      clientJob = null;
    });
  return clientJob;
}

function cachedVanta(): VantaPayload | null {
  return clientCache?.data ?? null;
}

function freshVanta(): boolean {
  if (!clientCache) return false;
  // Age is the server read, so a payload that sat in a cache is not treated as new.
  return Date.now() - clientCache.data.generatedAt < CLIENT_TTL_MS;
}

export function prefetchVanta(): void {
  if (freshVanta()) return;
  void loadVanta().catch(() => {
    /* the tab retries when it is opened */
  });
}

if (typeof window !== "undefined") prefetchVanta();

function formatAsterDay(date: string | null): string {
  if (!date) return "—";
  const ms = yyyymmddToUtcMs(date);
  return ms == null ? date : `${formatDayLong(ms)} UTC`;
}

function formatDayLong(ms: number): string {
  return DAY_LONG.format(new Date(ms)).replaceAll(".", "");
}

function formatDayShort(ms: number): string {
  return DAY_SHORT.format(new Date(ms)).replaceAll(".", "");
}

function formatUsd(value: number): string {
  if (Math.abs(value) >= 100_000) return formatCompact(value);
  const format = Math.abs(value) >= 1000 ? USD_GROUPED : USD_CENTS;
  return format.format(value);
}

/** Tables keep two decimals so a 29 USD fee and a 1,791 USD fee read the same way. */
function formatMoney(value: number): string {
  return `${USD_MONEY.format(value)} USD`;
}

function formatShare(ratio: number): string {
  const pct = ratio * 100;
  const digits = pct > 0 && pct < 0.01 ? 4 : 2;
  return `${pct.toFixed(digits)}%`;
}

function shortAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  const nice = unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10;
  return nice * power;
}

function useSize<T extends Element>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width === 0 || height === 0) return;
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function columnPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function Stat({ label, value, title, detail }: { label: string; value: string | null; title?: string; detail?: string }) {
  return (
    <div className="vanta-stat">
      <dt>{label}</dt>
      <dd className={value == null ? "missing" : "num"} title={title}>
        {value ?? "—"}
      </dd>
      {detail ? <p className="vanta-detail">{detail}</p> : null}
    </div>
  );
}

function ShareStat({ label, share }: { label: string; share: VolumeShare | null }) {
  if (!share) return <Stat label={label} value={null} />;
  return (
    <Stat
      label={label}
      value={formatShare(share.ratio)}
      title={`${formatFull(share.volumeUsd, "USD")} de ${formatFull(share.totalUsd, "USD")}`}
      detail={`${share.days} días con ambos datos`}
    />
  );
}

function VolumeChart({ days }: { days: VantaDay[] }) {
  const [ref, size] = useSize<SVGSVGElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const plotW = Math.max(0, size.width - MARGIN.left - MARGIN.right);
  const plotH = Math.max(0, size.height - MARGIN.top - MARGIN.bottom);
  const max = Math.max(0, ...days.map((day) => day.volumeUsd ?? 0));
  const step = niceStep(max / 3);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);
  const yOf = (value: number) => MARGIN.top + plotH - (value / top) * plotH;
  const band = days.length ? plotW / days.length : 0;
  const xMid = (index: number) => MARGIN.left + band * index + band / 2;
  const barW = Math.max(2, Math.min(36, band * 0.46));
  const labelEvery = Math.max(1, Math.ceil(days.length / Math.max(1, Math.floor(plotW / 90))));
  const axisDays = days.length
    ? [
        ...new Set([
          ...days.map((_, index) => index).filter((index) => index % labelEvery === 0 && days.length - 1 - index >= labelEvery * 0.6),
          days.length - 1,
        ]),
      ]
    : [];

  const indexAt = (event: PointerEvent<SVGSVGElement>): number | null => {
    if (!days.length || band === 0) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - box.left - MARGIN.left) / band);
    return Math.min(days.length - 1, Math.max(0, index));
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== "mouse" || pinned) return;
    const index = indexAt(event);
    setHover((prev) => (prev === index ? prev : index));
  };

  const onLeave = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && !pinned) setHover(null);
  };

  const onUp = (event: PointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse") return;
    const index = indexAt(event);
    if (index == null) return;
    if (pinned && hover === index) {
      setPinned(false);
      setHover(null);
      return;
    }
    setPinned(true);
    setHover(index);
  };

  useEffect(() => {
    if (!pinned) return;
    const close = (event: Event) => {
      if (bodyRef.current?.contains(event.target as Node)) return;
      setPinned(false);
      setHover(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [pinned]);

  const active = hover == null ? null : days[hover];
  const tipLeft = hover == null ? 0 : Math.min(Math.max(xMid(hover) - 90, 0), Math.max(0, size.width - 210));
  const hasOpen = days.some((day) => day.open);

  return (
    <div ref={bodyRef} className="chart-body">
      <svg
        ref={ref}
        role="img"
        aria-label={`Volumen diario de Vanta, notional USD. ${days.length} días. El detalle está en la tabla.`}
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerUp={onUp}
      >
        {size.width > 0 ? (
          <>
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="grid-line" x1={MARGIN.left} x2={size.width - MARGIN.right} y1={yOf(tick)} y2={yOf(tick)} />
                <text className="axis-text" x={MARGIN.left - 10} y={yOf(tick)} dy="0.32em" textAnchor="end">
                  {tick === 0 ? "0" : formatCompact(tick)}
                </text>
              </g>
            ))}
            {axisDays.map((index) => (
              <text key={days[index]?.t ?? index} className="axis-text" x={xMid(index)} y={size.height - 6} textAnchor="middle">
                {days[index] ? formatDayShort(days[index].t) : ""}
              </text>
            ))}
            {days.map((day, index) => {
              if (day.volumeUsd == null || day.volumeUsd <= 0) return null;
              const x = xMid(index) - barW / 2;
              const dim = hover != null && hover !== index ? "dim" : undefined;
              return (
                <path
                  key={day.date}
                  className={["bar-va", dim, day.open ? "open-day" : ""].filter(Boolean).join(" ")}
                  d={columnPath(x, yOf(day.volumeUsd), barW, yOf(0) - yOf(day.volumeUsd))}
                />
              );
            })}
          </>
        ) : null}
      </svg>
      {days.length === 0 ? <p className="chart-empty">Sin días de volumen desde el 8 dic 2026.</p> : null}
      {active ? (
        <div className="chart-tip" role="tooltip" style={{ left: `${tipLeft}px`, top: "0px" }}>
          <p className="when">
            {formatDayLong(active.t)} UTC{active.open ? ", en curso" : ""}
          </p>
          <ul>
            <li>
              <span className="swatch sm va" aria-hidden="true" />
              Notional
              <span className="num">{active.volumeUsd == null ? "—" : formatMoney(active.volumeUsd)}</span>
            </li>
          </ul>
        </div>
      ) : null}
      {hasOpen ? <p className="chart-note">La barra de hoy es provisional: el día UTC aún no cierra.</p> : null}
    </div>
  );
}

function dayShare(volume: number | null, total: number | null): string {
  if (volume == null || total == null || !(total > 0)) return "—";
  return formatShare(volume / total);
}

export function VantaPanel({ active }: { active: boolean }) {
  const [data, setData] = useState<VantaPayload | null>(() => cachedVanta());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancel = false;

    const apply = (body: VantaPayload) => {
      if (cancel) return;
      setData(body);
      setError(null);
    };

    const pull = (force: boolean) => {
      const hit = cachedVanta();
      if (!force && freshVanta() && hit) {
        apply(hit);
        return;
      }
      loadVanta()
        .then(apply)
        .catch(() => {
          if (!cancel && !cachedVanta()) setError("No se pudo leer Vanta. Se reintenta en un momento.");
        });
    };

    pull(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) pull(true);
    }, CLIENT_TTL_MS);
    const onVisibility = () => {
      if (!document.hidden) pull(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancel = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active]);

  const live = data != null && data.upstream.volume === "ok" && !data.stale;

  return (
    <section aria-label="Vanta V2" aria-busy={data == null}>
      <div className="panel-head">
        <h2>
          <span className="swatch sm va" aria-hidden="true" /> Vanta V2
        </h2>
        <p className="panel-meta">
          Frontier Season · builder {BUILDER_NAME}{" "}
          <span className="num" title={BUILDER_ADDRESS}>
            {shortAddress(BUILDER_ADDRESS)}
          </span>
          {live ? <span className="dot" aria-hidden="true" /> : null}
        </p>
      </div>
      {data ? (
        <div className="vanta-fresh">
          <p>
            Último día de Aster: {formatAsterDay(data.latestDay)}
            {" · "}
            Última lectura:{" "}
            <time dateTime={new Date(data.generatedAt).toISOString()}>{formatSantiagoStamp(data.generatedAt)}</time>
            , hora de Santiago.
          </p>
          <p>{ASTER_CLOSED_DAY_NOTE}</p>
        </div>
      ) : null}

      {data?.error ? (
        <p className="banner" role="status">
          {data.error}
        </p>
      ) : null}
      {error && !data ? (
        <p className="banner" role="status">
          {error}
        </p>
      ) : null}

      {data == null ? (
        <p className="empty">Leyendo Vanta V2…</p>
      ) : (
        <>
          <dl className="vanta-stats">
            <Stat
              label="Volumen desde el 8 dic"
              value={data.seasonVolumeUsd == null ? null : formatUsd(data.seasonVolumeUsd)}
              title={data.seasonVolumeUsd == null ? undefined : formatFull(data.seasonVolumeUsd, "USD")}
              detail="notional USD, suma diaria"
            />
            <Stat
              label="Comisiones desde el 8 dic"
              value={data.seasonFeesUsd == null ? null : formatUsd(data.seasonFeesUsd)}
              title={data.seasonFeesUsd == null ? undefined : formatFull(data.seasonFeesUsd, "USD")}
              detail="comisiones del builder"
            />
            <ShareStat label="Parte de los builders" share={data.buildersShare} />
            <ShareStat label="Parte de Aster" share={data.asterShare} />
            <Stat
              label="Volumen publicado"
              value={data.publishedVolumeUsd == null ? null : formatUsd(data.publishedVolumeUsd)}
              title={data.publishedVolumeUsd == null ? undefined : formatFull(data.publishedVolumeUsd, "USD")}
              detail="total del builder en Aster"
            />
            <Stat
              label="Comisiones publicadas"
              value={data.publishedFeesUsd == null ? null : formatUsd(data.publishedFeesUsd)}
              title={data.publishedFeesUsd == null ? undefined : formatFull(data.publishedFeesUsd, "USD")}
              detail="total del builder en Aster"
            />
            <Stat
              label="Traders"
              value={data.traders == null ? null : USD_GROUPED.format(data.traders)}
              title={data.traders == null ? undefined : formatFull(data.traders)}
            />
            <Stat
              label="Trades"
              value={data.trades == null ? null : USD_GROUPED.format(data.trades)}
              title={data.trades == null ? undefined : formatFull(data.trades)}
            />
            <Stat
              label="Puesto"
              value={data.rank == null ? null : String(data.rank)}
              detail={data.builderCount == null ? "por volumen publicado" : `de ${USD_GROUPED.format(data.builderCount)} builders`}
            />
          </dl>

          <div className="vanta-oi">
            <h3>Interés abierto</h3>
            <p>{data.oiNote}</p>
            <p className="vanta-detail">El tablero público de Aster Code no publica posiciones ni interés abierto por builder.</p>
          </div>

          <div className="vanta-block">
            <h3>Frontier Season</h3>
            <ul className="vanta-cards">
              {data.epochs.map((epoch) => (
                <li key={epoch.index}>
                  <p className="vanta-card-title">
                    Época {epoch.index} · {epoch.status}
                  </p>
                  <p className="vanta-detail">{epoch.label}</p>
                  <dl>
                    <div>
                      <dt>Volumen notional</dt>
                      <dd className="num">{epoch.volumeUsd == null ? "—" : formatMoney(epoch.volumeUsd)}</dd>
                    </div>
                    <div>
                      <dt>Comisiones</dt>
                      <dd className="num">{epoch.feesUsd == null ? "—" : formatMoney(epoch.feesUsd)}</dd>
                    </div>
                    <div>
                      <dt>Días con dato</dt>
                      <dd>{epoch.daysWithVolume} de 7</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="table-scroll vanta-wide">
              <table className="data-table strong">
                <caption className="sr-only">Volumen notional USD de Vanta por época de 7 días UTC</caption>
                <thead>
                  <tr>
                    <th scope="col">Época</th>
                    <th scope="col">Ventana UTC</th>
                    <th scope="col">Volumen notional USD</th>
                    <th scope="col">Comisiones</th>
                    <th scope="col">Días con dato</th>
                    <th scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {data.epochs.map((epoch) => (
                    <tr key={epoch.index}>
                      <td>{epoch.index}</td>
                      <td>{epoch.label}</td>
                      <td className="num">{epoch.volumeUsd == null ? "—" : formatMoney(epoch.volumeUsd)}</td>
                      <td className="num">{epoch.feesUsd == null ? "—" : formatMoney(epoch.feesUsd)}</td>
                      <td>
                        {epoch.daysWithVolume} de 7
                      </td>
                      <td>{epoch.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="vanta-block">
            <header className="chart-head">
              <h3>Volumen diario, notional USD</h3>
              <ul className="legend">
                <li>
                  <span className="swatch va" aria-hidden="true" />
                  VantaDEX
                </li>
              </ul>
            </header>
            <VolumeChart days={data.days} />
          </div>

          <div className="vanta-block">
            <h3>Días UTC</h3>
            <ul className="vanta-cards">
              {data.days.toReversed().map((day) => (
                <li key={day.date}>
                  <p className="vanta-card-title">
                    {formatDayLong(day.t)}
                    {day.open ? " · en curso" : ""} · época {epochIndex(day.t) || "—"}
                  </p>
                  <dl>
                    <div>
                      <dt>Volumen notional</dt>
                      <dd className="num">{day.volumeUsd == null ? "—" : formatMoney(day.volumeUsd)}</dd>
                    </div>
                    <div>
                      <dt>Acumulado</dt>
                      <dd className="num">{day.cumulativeUsd == null ? "—" : formatMoney(day.cumulativeUsd)}</dd>
                    </div>
                    <div>
                      <dt>Comisiones</dt>
                      <dd className="num">{day.feesUsd == null ? "—" : formatMoney(day.feesUsd)}</dd>
                    </div>
                    <div>
                      <dt>Parte builders</dt>
                      <dd>{dayShare(day.volumeUsd, day.allBuildersVolumeUsd)}</dd>
                    </div>
                    <div>
                      <dt>Parte Aster</dt>
                      <dd>{dayShare(day.volumeUsd, day.asterVolumeUsd)}</dd>
                    </div>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="table-scroll vanta-wide">
              <table className="data-table strong">
                <caption className="sr-only">Volumen diario de Vanta V2 desde el 8 de diciembre de 2026, notional USD</caption>
                <thead>
                  <tr>
                    <th scope="col">Día UTC</th>
                    <th scope="col">Volumen notional USD</th>
                    <th scope="col">Acumulado</th>
                    <th scope="col">Comisiones</th>
                    <th scope="col">Parte builders</th>
                    <th scope="col">Parte Aster</th>
                    <th scope="col">Época</th>
                  </tr>
                </thead>
                <tbody>
                  {data.days.toReversed().map((day) => (
                    <tr key={day.date}>
                      <td>
                        {formatDayLong(day.t)}
                        {day.open ? <span className="interval"> en curso</span> : null}
                      </td>
                      <td className="num">{day.volumeUsd == null ? "—" : formatMoney(day.volumeUsd)}</td>
                      <td className="num">{day.cumulativeUsd == null ? "—" : formatMoney(day.cumulativeUsd)}</td>
                      <td className="num">{day.feesUsd == null ? "—" : formatMoney(day.feesUsd)}</td>
                      <td>{dayShare(day.volumeUsd, day.allBuildersVolumeUsd)}</td>
                      <td>{dayShare(day.volumeUsd, day.asterVolumeUsd)}</td>
                      <td>{epochIndex(day.t) || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {data.notes.map((note) => (
            <p className="foot" key={note}>
              {note}
            </p>
          ))}
          <p className="foot">Fuente: {data.source}. Hora de lectura en America/Santiago.</p>
        </>
      )}
    </section>
  );
}
