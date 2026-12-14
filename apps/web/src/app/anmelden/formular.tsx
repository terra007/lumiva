"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";
import { faceIdMerken, useFaceIdEingerichtet } from "@/lib/face-id-merker";

type Modus = "anmelden" | "registrieren" | "code" | "wiederherstellung";

export function AnmeldeFormular({
  passwortVergessen,
  registrierung,
}: {
  passwortVergessen: boolean;
  /** „Konto erstellen“ nur bei der Ersteinrichtung des Servers, solange es noch kein Konto gibt. */
  registrierung: boolean;
}) {
  const router = useRouter();
  const [modus, setModus] = useState<Modus>("anmelden");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const faceId = useFaceIdEingerichtet();

  function weiter() {
    // Die Seiten leiten selbst weiter: zum Einrichten der Zwei-Faktor-Anmeldung oder der Praxis.
    router.replace("/");
    router.refresh();
  }

  async function absenden(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFehler(null);
    setLaeuft(true);
    const d = new FormData(e.currentTarget);
    try {
      if (modus === "code" || modus === "wiederherstellung") {
        const code = String(d.get("code")).trim();
        const { error } =
          modus === "code"
            ? await authClient.twoFactor.verifyTotp({ code: code.replace(/\s/g, "") })
            : await authClient.twoFactor.verifyBackupCode({ code });
        if (error) {
          setFehler(authFehler(error));
          if (error.code === "INVALID_TWO_FACTOR_COOKIE") setModus("anmelden");
          return;
        }
        return weiter();
      }
      const email = String(d.get("email"));
      const password = String(d.get("passwort"));
      if (modus === "registrieren") {
        const { error } = await authClient.signUp.email({
          email,
          password,
          name: String(d.get("name")),
        });
        if (error) return setFehler(authFehler(error));
        return weiter();
      }
      const { data, error } = await authClient.signIn.email({ email, password });
      if (error) return setFehler(authFehler(error));
      // Mit eingerichteter Zwei-Faktor-Anmeldung kommt hier noch keine Sitzung, sondern die Frage nach dem Code.
      if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) return setModus("code");
      weiter();
    } finally {
      setLaeuft(false);
    }
  }

  /** Passkey mit Face ID, Touch ID oder Windows Hello. Gilt allein als zwei Faktoren (siehe auth.ts). */
  async function mitPasskey() {
    setFehler(null);
    setLaeuft(true);
    try {
      const antwort = await authClient.signIn.passkey();
      if (antwort.error) {
        // Passkey am Server entfernt (Einstellungen oder Zurücksetzen): Knopf wieder ausblenden.
        if (
          "code" in antwort.error &&
          ["PASSKEY_NOT_FOUND", "AUTHENTICATION_FAILED"].includes(antwort.error.code)
        )
          faceIdMerken(false);
        return setFehler(authFehler(antwort.error));
      }
      faceIdMerken(true);
      weiter();
    } finally {
      setLaeuft(false);
    }
  }

  const zweiterFaktor = modus === "code" || modus === "wiederherstellung";
  return (
    <div className="karte flex flex-col gap-5">
      {zweiterFaktor ? (
        <div className="flex flex-col gap-1">
          <h2 className="karten-titel">Zwei-Faktor-Anmeldung</h2>
          <p className="text-muted text-sm">
            {modus === "code"
              ? "Gib den sechsstelligen Code aus deiner Authenticator-App ein."
              : "Gib einen deiner Wiederherstellungscodes ein. Jeder gilt nur einmal."}
          </p>
        </div>
      ) : registrierung ? (
        <div className="reiter flex">
          {(["anmelden", "registrieren"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setModus(m);
                setFehler(null);
              }}
              aria-pressed={modus === m}
              className="flex-1 font-medium"
            >
              {m === "anmelden" ? "Anmelden" : "Konto erstellen"}
            </button>
          ))}
        </div>
      ) : null}
      {modus === "anmelden" && faceId && (
        <>
          <button type="button" className="knopf" disabled={laeuft} onClick={mitPasskey}>
            Mit Face ID anmelden
          </button>
          <p className="flex items-center gap-3 text-muted text-xs before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
            oder mit Passwort
          </p>
        </>
      )}
      <form key={modus} onSubmit={absenden} className="flex flex-col gap-4">
        {zweiterFaktor ? (
          <label className="etikett">
            {modus === "code" ? "Code aus der App" : "Wiederherstellungscode"}
            <input
              name="code"
              required
              autoComplete="one-time-code"
              inputMode={modus === "code" ? "numeric" : "text"}
              className="eingabe tabular-nums tracking-widest"
            />
          </label>
        ) : (
          <>
            {modus === "registrieren" && (
              <label className="etikett">
                Name mit Titel
                <input
                  name="name"
                  required
                  className="eingabe"
                  placeholder="Mag. Maria Muster"
                  autoComplete="name"
                />
              </label>
            )}
            <label className="etikett">
              E-Mail
              <input name="email" type="email" required className="eingabe" autoComplete="email" />
            </label>
            <label className="etikett">
              Passwort
              <input
                name="passwort"
                type="password"
                required
                minLength={modus === "registrieren" ? 10 : undefined}
                className="eingabe"
                autoComplete={modus === "anmelden" ? "current-password" : "new-password"}
              />
              {modus === "registrieren" && (
                <span className="font-normal text-muted text-xs">Mindestens 10 Zeichen.</span>
              )}
            </label>
          </>
        )}
        <FehlerHinweis text={fehler} />
        <button
          type="submit"
          className={modus === "anmelden" && faceId ? "knopf-zweit" : "knopf"}
          disabled={laeuft}
        >
          {laeuft
            ? "Einen Moment …"
            : modus === "registrieren"
              ? "Konto erstellen"
              : zweiterFaktor
                ? "Bestätigen"
                : "Anmelden"}
        </button>
      </form>
      {modus === "anmelden" && !faceId && (
        <p className="text-muted text-xs">
          Face ID richtest du nach der Anmeldung ein: Einstellungen → Anmeldung und Sicherheit.{" "}
          <button type="button" className="verweis" disabled={laeuft} onClick={mitPasskey}>
            Schon eingerichtet?
          </button>
        </p>
      )}
      {modus === "anmelden" && passwortVergessen && (
        <Link href="/passwort-vergessen" className="verweis self-start text-sm">
          Passwort vergessen?
        </Link>
      )}
      {zweiterFaktor && (
        <button
          type="button"
          className="verweis self-start text-sm"
          onClick={() => {
            setModus(modus === "code" ? "wiederherstellung" : "code");
            setFehler(null);
          }}
        >
          {modus === "code"
            ? "Kein Zugriff auf die App? Wiederherstellungscode verwenden"
            : "Doch mit Code aus der App anmelden"}
        </button>
      )}
    </div>
  );
}
