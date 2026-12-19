import { type NextRequest, NextResponse } from "next/server";
import { corsKoepfe, freigegeben } from "./server/herkuenfte";

export function proxy(req: NextRequest) {
  const kopf = corsKoepfe(req, "GET, POST, OPTIONS");
  if (req.method === "OPTIONS")
    return new NextResponse(null, {
      status: freigegeben(req.headers.get("origin")) ? 204 : 403,
      headers: kopf,
    });
  const antwort = NextResponse.next();
  for (const [k, v] of Object.entries(kopf)) antwort.headers.set(k, v);
  return antwort;
}

export const config = { matcher: "/api/:path*" };
