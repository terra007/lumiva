import type { MetadataRoute } from "next";

/**
 * Macht LUMIVA installierbar: am iPhone über Safari → Teilen → „Zum Home-Bildschirm“, am
 * Android-Handy und am Computer über „App installieren“. Sie öffnet sich dann ohne Browserleiste.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "LUMIVA",
    short_name: "LUMIVA",
    description: "Termine, Honorarnoten und Dokumentation für deine Praxis.",
    lang: "de-AT",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#12151c",
    theme_color: "#1d2330",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
