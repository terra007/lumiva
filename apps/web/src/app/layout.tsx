import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LUMIVA – Klarheit für deine Praxis",
  description:
    "Termine, Honorarnoten und Dokumentation für psychotherapeutische Praxen in Österreich.",
  // Vom Home-Bildschirm des iPhones startet LUMIVA wie eine App, ohne Safari-Leiste.
  appleWebApp: { capable: true, title: "LUMIVA", statusBarStyle: "default" },
};

// Farbe der Statusleiste passend zum Hintergrund (globals.css), hell und dunkel.
// „cover“: Erst damit meldet iOS die Höhe des Home-Balkens (env(safe-area-inset-bottom)); ohne
// lag die Menüleiste unten am iPhone halb unter dem Balken.
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#12151c" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="de-AT" className="h-full antialiased">
      {/* Quer gehalten: nicht unter die Kamera-Aussparung (viewportFit „cover“). */}
      <body className="flex min-h-full flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
        {children}
      </body>
    </html>
  );
}
