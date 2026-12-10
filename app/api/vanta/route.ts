import { getVanta } from "@/lib/vanta";
import { vantaResponseCache } from "@/lib/vanta-parse";

export const maxDuration = 60;

/**
 * Vanta V2 is the same public payload for every visitor.
 * A healthy read stays at the CDN for an hour, so a newly closed UTC day shows up on the next hour.
 * A failed upstream stays 10 seconds so the next poll retries.
 * CDN-Cache-Control is set beside Cache-Control because this route is dynamic under cacheComponents.
 */
export async function GET() {
  const payload = await getVanta();
  const cache = vantaResponseCache(payload);
  return Response.json(payload, {
    headers: {
      "Cache-Control": cache.browser,
      "CDN-Cache-Control": cache.cdn,
      "Vercel-CDN-Cache-Control": cache.cdn,
    },
  });
}
