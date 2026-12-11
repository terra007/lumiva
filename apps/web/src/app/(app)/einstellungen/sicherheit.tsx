"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";
import { faceIdMerken } from "@/lib/face-id-merker";
import { datumIso, formatDatum } from "@/lib/format";

/** Eigenes Konto: Passwort, Face ID und Zwei-Faktor-Anmeldung verwalten. Für jede Rolle. */
export function Sicherheit() {
  return (
    <section className="karte flex flex-col gap-6">
      <h2 className="karten-titel">Anmeldung und Sicherheit</h2>
      <PasswortAendern />
      <PasskeysVerwalten />
      <ZweiFaktorVerwalten />
    </section>
  );
}

function PasswortAendern() {
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formular = e.currentTarget;
    setFehler(null);
    setMeldung(null);
    const d = new FormData(formular);
    const newPassword = String(d.get("neu"));
    if (newPassword !== String(d.get("wiederholung")))
      return setFehler("Die beiden neuen Passwörter sind nicht gleich.");
    setLaeuft(true);
    const { error } = await authClient.changePassword({
      currentPassword: String(d.get("aktuell")),
      newPassword,
      // Wer das Passwort ändert, will meist auch fremde Geräte draußen haben.
      revokeOtherSessions: true,
    });
    setLaeuft(false);
    if (error) return setFehler(authFehler(error));
    formular.reset();
    setMeldung("Passwort geändert. Andere Geräte sind abgemeldet.");
  }

  return (
    <form onSubmit={absenden} className="flex flex-col gap-4">
      <h3 className="font-medium">Passwort ändern</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="etikett">
          Aktuelles Passwort
          <input
            name="aktuell"
            type="password"
            required
            className="eingabe"
            autoComplete="current-password"
          />
        </label>
        <label className="etikett">
          Neues Passwort
          <input
            name="neu"
            type="password"
            required
            minLength={10}
            className="eingabe"
            autoComplete="new-password"
          />
        </label>
        <label className="etikett">
          Neues noch einmal
          <input
            name="wiederholung"
            type="password"
            required
            minLength={10}
            className="eingabe"
            autoComplete="new-password"
          />
        </label>
      </div>
      <FehlerHinweis text={fehler} />
      {meldung && (
        <p role="status" className="text-sm">
          {meldung}
        </p>
      )}
      <div>
        <button type="submit" className="knopf-zweit" disabled={laeuft}>
          {laeuft ? "Einen Moment …" : "Passwort ändern"}
        </button>
      </div>
    </form>
  );
}

/**
 * Passkeys: Anmelden mit Face ID, Touch ID oder Windows Hello statt Passwort und Code.
 * Hinzufügen geht nur kurz nach der Anmeldung (Server: `freshAge`, siehe packages/api/src/auth.ts).
 */
function PasskeysVerwalten() {
  const { data: passkeys } = authClient.useListPasskeys();
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function ausfuehren(
    aktion: () => Promise<{ error: Parameters<typeof authFehler>[0] | null }>,
    erfolg: string,
    danach?: () => void,
  ) {
    setFehler(null);
    setMeldung(null);
    setLaeuft(true);
    const { error } = await aktion();
    setLaeuft(false);
    if (error) return setFehler(authFehler(error));
    setMeldung(erfolg);
    danach?.();
  }

  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">Anmelden mit Face ID</h3>
      <p className="text-muted text-sm">
        Auf diesem Gerät meldest du dich dann mit Face ID, Touch ID oder Windows Hello an, ohne
        Passwort und Code. Richte es auf jedem Gerät ein, das du verwendest; am iPhone in der App
        vom Home-Bildschirm. Das iPhone nennt es „Passkey“ und fragt, ob es ihn sichern soll:
        „Fortfahren“, dann Face ID.
      </p>
      {passkeys && passkeys.length > 0 && (
        <ul aria-label="Eingerichtete Geräte" className="flex flex-col gap-2 text-sm">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3">
              <span>
                {p.name || "Gerät"}
                {p.createdAt && (
                  <span className="text-muted">
                    {" "}
                    · seit {formatDatum(datumIso(new Date(p.createdAt)))}
                  </span>
                )}
              </span>
              <button
                type="button"
                className="verweis"
                disabled={laeuft}
                onClick={() =>
                  ausfuehren(
                    () => authClient.passkey.deletePasskey({ id: p.id }),
                    "Entfernt. Mit diesem Gerät geht die Anmeldung nur mehr mit Passwort und Code.",
                    // Letzter Passkey weg: Die Anmeldeseite bietet Face ID nicht mehr an.
                    passkeys.length === 1 ? () => faceIdMerken(false) : undefined,
                  )
                }
              >
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      <FehlerHinweis text={fehler} />
      {meldung && (
        <p role="status" className="text-sm">
          {meldung}
        </p>
      )}
      <div>
        <button
          type="button"
          className="knopf-zweit"
          disabled={laeuft}
          onClick={() =>
            ausfuehren(
              () => authClient.passkey.addPasskey(),
              "Eingerichtet. Beim nächsten Mal meldest du dich hier mit Face ID an.",
              () => faceIdMerken(true),
            )
          }
        >
          {laeuft ? "Einen Moment …" : "Face ID auf diesem Gerät einrichten"}
        </button>
      </div>
    </div>
  );
}

function ZweiFaktorVerwalten() {
  const router = useRouter();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const aktion = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    const password = String(new FormData(e.currentTarget).get("passwort"));
    setFehler(null);
    setCodes(null);
    setLaeuft(true);
    if (aktion === "umziehen") {
      // Ausschalten und gleich neu einrichten: Die Seiten leiten zum Einrichten weiter,
      // ohne zweiten Faktor gibt es bis dahin keinen Zugriff.
      const { error } = await authClient.twoFactor.disable({ password });
      setLaeuft(false);
      if (error) return setFehler(authFehler(error));
      router.replace("/zwei-faktor");
      router.refresh();
      return;
    }
    const { data, error } = await authClient.twoFactor.generateBackupCodes({ password });
    setLaeuft(false);
    if (error || !data) return setFehler(error ? authFehler(error) : null);
    setCodes(data.backupCodes);
  }

  return (
    <form onSubmit={absenden} className="flex flex-col gap-4">
      <h3 className="font-medium">Zwei-Faktor-Anmeldung</h3>
      <p className="text-muted text-sm">
        Eingeschaltet. Neue Wiederherstellungscodes machen die alten ungültig. Für ein neues Handy
        richtest du die Authenticator-App neu ein; die alte gilt danach nicht mehr.
      </p>
      <label className="etikett sm:max-w-xs">
        Passwort zur Bestätigung
        <input
          name="passwort"
          type="password"
          required
          className="eingabe"
          autoComplete="current-password"
        />
      </label>
      <FehlerHinweis text={fehler} />
      {codes && (
        <ul
          aria-label="Neue Wiederherstellungscodes"
          className="grid grid-cols-2 gap-2 rounded-lg bg-line/40 p-3 font-mono text-sm sm:grid-cols-5"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" value="codes" className="knopf-zweit" disabled={laeuft}>
          Neue Wiederherstellungscodes
        </button>
        <button type="submit" value="umziehen" className="knopf-zweit" disabled={laeuft}>
          Auf neues Handy umziehen
        </button>
      </div>
    </form>
  );
}
