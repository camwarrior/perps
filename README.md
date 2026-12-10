# PERPS

Libro de métricas en vivo para perpetuos de RISEx (rise.trade), Txflow y Vanta V2. Solo lectura: no opera, no conecta wallet y no usa secretos.

La interfaz está en español (Chile). Los números van en formato de mesa (agrupación con coma, decimales con punto) y la hora en `America/Santiago`.

## Diseño

Fondo pizarra, una sola familia (Archivo, autoalojada con su eje de ancho), y colores de identidad que solo marcan venue: ámbar para RISEx, azul para Txflow y violeta para Vanta. Ámbar y azul están validados como par para daltonismo. Arriba, RISEx contra Txflow con una barra dividida por métrica. Debajo, cinco pestañas: Libro (un venue a la vez), Comparar (mismo símbolo en ambos), Series, Vanta y Wallet. En el teléfono el libro es una lista de dos líneas por mercado y la página no tiene scroll lateral.

## Correr en local

```bash
npm i
npm run dev
```

Abrir http://localhost:3000.

`npm test` corre los parsers. `npm run build` deja el sitio listo para producción.

## Cómo se actualizan los datos

El navegador no llama a los exchanges. Todo pasa por rutas `/api/*` del mismo origen, para evitar CORS. Las APIs son públicas y no piden llave.

- Al cargar, el servidor arma un snapshot y lo manda en el HTML. No espera el fan-out de Txflow.
- El cliente vuelve a pedir `GET /api/snapshot` cada 10 segundos, o cada 2 segundos mientras Txflow dice que se está actualizando. Si el sondeo tarda más de 8 segundos, se queda el libro anterior.
- Si la pestaña queda oculta, el refresco se pausa. Al volver, pide un snapshot de inmediato.
- Hay una caché en memoria de unos 8 segundos (1 segundo mientras Txflow se actualiza) para no repetir el mismo upstream en ráfaga.
- Con la pestaña visible, el cliente abre el websocket público de RISEx y actualiza mark e índice entre sondeos. Txflow se actualiza con el sondeo: su socket `allAssetCtxs` está deshabilitado.

RISEx: `GET https://api.rise.trade/v1/markets`. El volumen 24h del venue es la suma de `quote_volume_24h`. No se usa `/v1/stats/volume`. El cambio porcentual se calcula como `change_24h / (last_price - change_24h)`. El websocket `wss://ws.rise.trade/ws` (canal público `oracle`) refresca mark e índice; esos precios vienen en wei y se dividen por 10^18.

Txflow, solo mainnet (`https://rpc.txflow.com/info`, header `x-api-version: 2026-08-16`):

- `perpMeta` resuelve el universo de perpetuos (`BTC-USDC`, etc.). Delistados y con trading detenido quedan fuera.
- `marketTicker` se pide en segundo plano para cada perp activo (último, mark, oracle, OI en base, funding y `dayNtlVlm`), primero los de mayor volumen. El pedido de la página no espera esa ráfaga: responde con RISEx y el último libro de Txflow guardado. La ráfaga va a unas 12 solicitudes por segundo, bajo el límite de 50, con timeout por pedido y un reintento si alguno responde 429. Si un mercado no contesta, se conserva su última cotización. El volumen 24h es la suma de `dayNtlVlm` (notional USDC, sin duplicar). Si falta alguno, el encabezado muestra `volumen en N de M`.
- `webData2` se intenta una vez, con timeout corto. Si responde, aporta volumen, máximo, mínimo y precio previo. Si no (hoy responde 403), el libro sigue con `marketTicker`. `allAssetCtxs` y `metaAndAssetCtxs` no se usan.
- Si el sondeo dejó un mercado sin mark, oracle ni OI, `GET /api/txflow/tickers` completa ese hueco.

No se usa testnet.

## Series de venue

La pestaña Series muestra dos gráficos: volumen diario y OI al cierre diario, con RISEx (ámbar) y Txflow (azul) en el mismo eje. Las temporalidades son `1S`, `1M`, `3M`, `1A` y `ALL`. Hasta 45 días se dibujan columnas pareadas por día; con más días, dos líneas. Al pasar el mouse o tocar, un tooltip muestra el día y el valor de cada venue, y "Ver datos" abre la tabla completa.

Todas las temporalidades usan días UTC. El notional diario de DefiLlama está en `data/defillama-volume-history.json`, en USDC y sin duplicar. Cada venue tiene su propio corte: Txflow hasta el 2026-12-06 y RISEx hasta el 2026-11-08. Esos días se muestran tal como los publicó DefiLlama. Cada día UTC que ya cerró después del corte de ese venue se calcula una vez con todos los mercados (RISEx: `trading-view-data`, volumen base × cierre; Txflow: `candleSnapshot` de cada perp, sin tope) y queda guardado. El día en curso se calcula igual, en vivo, y no se guarda como cierre. El OI no cambia. Al pasar el mouse, cada barra muestra su marca de tiempo y su valor.

El OI histórico no lo publica el venue. Los gráficos usan el diario de DefiLlama (`overview/open-interest`) multiplicado por 2, en USD, para la convención de dos lados (largo + corto) que publican el tablero y Dune. DefiLlama guarda la mitad. Es un cierre diario UTC, no el OI en vivo. Si una ventana no tiene puntos, el recuadro queda vacío con la razón.

## Vanta V2

La pestaña Vanta muestra solo Vanta Exchange V2, el builder Aster Code `VantaDEX` (`0x42997D96976BAD01c160dA34e87b34bB4EeC6389`), desde el 8 dic 2026 00:00 UTC. Ese instante es el lanzamiento de V2 y el inicio de Frontier Season. No se muestra V1 ni otro builder que se llame Vanta.

El navegador pide `GET /api/vanta`. El servidor lee, sin llave, el tablero público de Aster:

- `timeSeries/volume` y `timeSeries/fees`: volumen y comisiones diarias del builder. La respuesta trae `week`, `month` y `season`; cada ventana lista solo los builders de mayor volumen. Se usa el dato de VantaDEX y, si un día ya no viene, el último valor guardado.
- `timeSeries/volumeAndTraders`: volumen de todos los builders y volumen total de Aster, por día, para el reparto.
- `stats/stats`: volumen, comisiones, trades, traders y puesto del builder. Es el acumulado que publica Aster, sin corte por temporada.

Los días llegan como `yyyymmdd` sin zona y se tratan como días UTC. El volumen se rotula notional USD. Aster no documenta si ese volumen es de un solo lado o de taker más maker. Las épocas duran 7 días desde el 8 dic 2026 00:00 UTC: la época 1 va de esa hora al 15 dic 2026 00:00 UTC y no incluye el día 15.

No hay interés abierto de Vanta en esas rutas. La pestaña dice que no está disponible y no lo estima. Los días cerrados se guardan en Runtime Cache para cuando salgan de la ventana de Aster. `data/vanta-v2-daily.json` cubre el 8 y el 9 dic 2026 si la lectura en vivo no los trae. Una lectura sana queda en caché una hora. Con la pestaña abierta el navegador vuelve a pedir `/api/vanta` cada hora, así un día UTC recién cerrado entra en cuanto Aster lo publica y vence esa hora. Aster no publica volumen intradía. Si la lectura falla, se reintenta enseguida y se sigue mostrando la última buena.

## Wallet en la semana UTC

En la pestaña Wallet hay un campo para pegar una dirección `0x`. La consulta corre al pedirla y no se guarda.

La ventana es el lunes 00:00:00.000 UTC hasta el lunes siguiente 00:00:00.000 UTC, sin incluir ese instante. No es la hora de Chile ni un rodado de 7 días.

- RISEx: `GET /v1/stats/user-volume` con `start_time` y `end_time` en nanosegundos. El volumen es `total_volume`, notional USDC de trades y liquidaciones.
- Txflow: suma de `|precio × tamaño|` de `userFills` de perpetuos en esa ventana. Si hay más de 4.000 fills, el volumen queda en "—" para no presentar una suma incompleta.
- El OI que se muestra es el promedio de 7 días, no el de la semana UTC. En RISEx es `d7.market_exposure` de `GET /v1/portfolio/header`: promedio ponderado en el tiempo, notional USD. No se usan 24h, 30d ni all-time. Txflow no publica un OI promedio de 7 días (`userOverview` 7D trae PnL, volumen y equity; el nocional abierto es un snapshot), así que esa celda queda en "—". El total de volumen aparece solo cuando ambas fuentes traen notional USDC completo.

## Campos que no están

- Txflow no publica una tasa de funding a 8 horas. Esa columna queda en "—". La tasa que sí viene es la del intervalo de liquidación (hoy 1 hora) y se etiqueta `1h`. En la API ya está en porcentaje (`0.00125` = 0.00125%).
- RISEx `current_funding_rate` es una fracción por intervalo (1h, `funding_interval` en nanosegundos). Se muestra × 100, en porcentaje. `funding_rate_8h` es la tasa a 8 horas, también pasada a porcentaje.
- El interés abierto en USDC es `open interest en base × mark`. Si falta el mark, el nocional queda en "—" aunque exista el OI en base.
- Un venue caído muestra su error y el otro sigue en pantalla.

## Indexación

El sitio no debe indexarse.

- `app/robots.ts` responde `User-agent: *` / `Disallow: /`. No hay sitemap.
- Meta robots: `noindex, nofollow, noarchive, nosnippet`.
- `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` en `next.config.ts` y `vercel.json`.

No hay Open Graph.

## Vercel

1. Importar este repositorio de GitHub.
2. Framework Preset: Next.js. El comando de build es `npm run build`.
3. No hace falta variable de entorno ni secreto.
4. Deploy.

Node 20.9 o superior. El runtime es Node.js (Fluid Compute); no hace falta un servidor de websocket propio.
