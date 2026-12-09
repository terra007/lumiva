"use client";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import { useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";

type Schritt =
  | { art: "passwort" }
  | { art: "code"; qr: string; schluessel: string; wiederherstellung: string[] }
  | { art: "gesichert"; wiederherstellung: string[] };

/** Schlüssel in Vierergruppen, zum Abtippen, falls der QR-Code nicht geht. */
function inGruppen(s: string) {
  return s.replace(/(.{4})/g, "$1 ").trim();
}

export function ZweiFaktorEinrichten({ email }: { email: string }) {
  const router = useRouter();
  const [schritt, setSchritt] = useState<Schritt>({ art: "passwort" });
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function starten(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFehler(null);
    setLaeuft(true);
    const password = String(new FormData(e.currentTarget).get("passwort"));
    const { data, error } = await authClient.twoFactor.enable({ password });
    if (error || !data || !("totpURI" in data) || !data.totpURI) {
      setLaeuft(false);
      setFehler(error ? authFehler(error) : "Das hat nicht geklappt. Bitte versuche es erneut.");
      return;
    }
    // Der QR-Code entsteht hier im Browser; das Geheimnis geht an keinen fremden Dienst.
    const qr = await QRCode.toString(data.totpURI, { type: "svg", margin: 1 });
    const schluessel = new URL(data.totpURI).searchParams.get("secret") ?? "";
    setLaeuft(false);
    setSchritt({ art: "code", qr, schluessel, wiederherstellung: data.backupCodes ?? [] });
  }

  async function bestaetigen(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (schritt.art !== "code") return;
    setFehler(null);
    setLaeuft(true);
    const code = String(new FormData(e.currentTarget).get("code")).replace(/\s/g, "");
    const { error } = await authClient.twoFactor.verifyTotp({ code });
    setLaeuft(false);
    if (error) {
      setFehler(authFehler(error));
      return;
    }
    setSchritt({ art: "gesichert", wiederherstellung: schritt.wiederherstellung });
  }

  async function abmelden() {
    await authClient.signOut();
    router.replace("/anmelden");
    router.refresh();
  }

  if (schritt.art === "passwort") {
    return (
      <div className="karte flex flex-col gap-4">
        <form onSubmit={starten} className="flex flex-col gap-4">
          <p className="text-sm">
            Bestätige zuerst dein Passwort für <strong>{email}</strong>.
          </p>
          <label className="etikett">
            Passwort
            <input
              name="passwort"
              type="password"
              required
              className="eingabe"
              autoComplete="current-password"
            />
          </label>
          <FehlerHinweis text={fehler} />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="knopf" disabled={laeuft}>
              {laeuft ? "Einen Moment …" : "Weiter"}
            </button>
            <button type="button" className="verweis text-sm" onClick={abmelden}>
              Abmelden
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (schritt.art === "code") {
    return (
      <div className="karte flex flex-col gap-5">
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>Öffne die Authenticator-App am Handy und füge ein neues Konto hinzu.</li>
          <li>Scanne den QR-Code oder tippe den Schlüssel darunter ab.</li>
          <li>Gib den sechsstelligen Code ein, den die App dann zeigt.</li>
        </ol>
        <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <div
            role="img"
            aria-label="QR-Code für die Authenticator-App"
            className="size-44 shrink-0 rounded-lg bg-white p-2 [&>svg]:size-full"
            // SVG aus der eigenen otpauth-Adresse, lokal erzeugt.
            // biome-ignore lint/security/noDangerouslySetInnerHtml: eigenes, lokal erzeugtes SVG
            dangerouslySetInnerHTML={{ __html: schritt.qr }}
          />
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="text-muted">Schlüssel zum Abtippen</span>
            <code
              data-testid="zwei-faktor-schluessel"
              className="break-all rounded-md bg-line/40 px-2 py-1 font-mono text-sm"
            >
              {inGruppen(schritt.schluessel)}
            </code>
            <span className="text-muted text-xs">Kontoname: LUMIVA ({email})</span>
          </div>
        </div>
        <form onSubmit={bestaetigen} className="flex flex-col gap-4">
          <label className="etikett">
            Code aus der App
            <input
              name="code"
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]{6,7}"
              maxLength={7}
              className="eingabe tabular-nums tracking-widest"
            />
          </label>
          <FehlerHinweis text={fehler} />
          <div>
            <button type="submit" className="knopf" disabled={laeuft}>
              {laeuft ? "Einen Moment …" : "Bestätigen"}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="karte flex flex-col gap-4">
      <h2 className="karten-titel">Wiederherstellungscodes</h2>
      <p className="text-sm">
        Die Zwei-Faktor-Anmeldung ist eingeschaltet. Falls du dein Handy verlierst, meldest du dich
        mit einem dieser Codes an; jeder gilt nur einmal. Drucke sie aus oder lege sie in deinen
        Passwortmanager, nicht auf dasselbe Handy.
      </p>
      <ul
        aria-label="Wiederherstellungscodes"
        className="grid grid-cols-2 gap-2 rounded-lg bg-line/40 p-3 font-mono text-sm"
      >
        {schritt.wiederherstellung.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="knopf-zweit"
          onClick={() => navigator.clipboard.writeText(schritt.wiederherstellung.join("\n"))}
        >
          Kopieren
        </button>
        <button
          type="button"
          className="knopf"
          onClick={() => {
            router.replace("/");
            router.refresh();
          }}
        >
          Codes sind gesichert, weiter
        </button>
      </div>
    </div>
  );
}
