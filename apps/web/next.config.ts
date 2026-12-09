import path from "node:path";
import type { NextConfig } from "next";

/**
 * Content-Security-Policy: LUMIVA lädt nichts von fremden Servern. Inline-Skripte braucht Next.js
 * für das Hydrieren der Seiten; fremde Skripte, Verbindungen nach außen und das Einbetten in
 * fremde Seiten (Clickjacking) sind gesperrt. data: für QR-Codes (Zwei-Faktor, helloCash-Beleg),
 * blob: für Diktat-Aufnahmen. Nur im Produktions-Build: `next dev` braucht eval.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    if (process.env.NODE_ENV !== "production") return [];
    return [
      {
        source: "/:pfad*",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
      // Die PDF-Ansicht des Browsers zählt als Plugin; object-src 'none' würde sie leer lassen.
      // Gleicher Schlüssel weiter unten gewinnt.
      {
        source: "/honorarnoten/:id/pdf",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }],
      },
    ];
  },
  // Eigener Ordner für die Playwright-Tests, damit sie neben einem laufenden `next dev` starten.
  distDir: process.env.LUMIVA_NEXT_DIST || ".next",
  // Workspace-Pakete liefern TypeScript-Quellcode aus.
  // Nur `next dev`: Aufruf vom Handy oder Tablet im selben WLAN (private Adressbereiche).
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*", "*.local"],
  transpilePackages: ["@lumiva/api", "@lumiva/db", "@lumiva/domain"],
  // Eingebettetes PostgreSQL bringt WebAssembly-Dateien mit und darf nicht gebündelt werden.
  serverExternalPackages: ["@electric-sql/pglite"],
  turbopack: {
    root: path.join(import.meta.dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
