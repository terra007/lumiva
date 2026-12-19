"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { Zeichen, type ZeichenName } from "@/components/zeichen";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";
import { faceIdMerken, useFaceIdEingerichtet } from "@/lib/face-id-merker";

type Modus = "anmelden" | "registrieren" | "code" | "wiederherstellung";

/** Eingabefeld mit Symbol vorne; beim Passwort hinten ein Auge zum Anzeigen. */
function Eingabe({
  symbol,
  passwort = false,
  ...rest
}: { symbol: ZeichenName; passwort?: boolean } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [sichtbar, setSichtbar] = useState(false);
  return (
    <span className="relative flex items-center">
      <Zeichen
        name={symbol}
        className="pointer-events-none absolute left-3.5 size-[1.1rem] text-muted"
      />
      <input
        {...rest}
        type={passwort ? (sichtbar ? "text" : "password") : rest.type}
        className={`eingabe h-12 rounded-xl pl-11 ${passwort ? "pr-12" : ""}`}
      />
      {passwort && (
        <button
          type="button"
          onClick={() => setSichtbar((v) => !v)}
          aria-label={sichtbar ? "Zeichen verbergen" : "Zeichen anzeigen"}
          aria-pressed={sichtbar}
          className="absolute right-1.5 flex size-9 items-center justify-center rounded-lg text-muted transition hover:text-foreground"
        >
          <Zeichen name={sichtbar ? "augeZu" : "auge"} className="size-[1.1rem]" />
        </button>
      )}
    </span>
  );
}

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
  const weiterRef = useRef<() => void>(() => {});

  // Face ID ohne Rückfrage-Fenster: Der Browser bietet vorhandene Passkeys beim E-Mail-Feld an
  // (am iPhone über der Tastatur). Ohne Passkey auf dem Gerät erscheint nichts. So geht Face ID
  // auch dort, wo sich das Gerät nicht gemerkt hat, dass es eingerichtet ist (z. B. Home-Bildschirm).
  useEffect(() => {
    let aktiv = true;
    (async () => {
      const pk = typeof window === "undefined" ? undefined : window.PublicKeyCredential;
      if (!(await pk?.isConditionalMediationAvailable?.().catch(() => false))) return;
      const antwort = await authClient.signIn.passkey({ autoFill: true });
      if (!aktiv || antwort.error) return;
      faceIdMerken(true);
      weiterRef.current();
    })();
    return () => {
      aktiv = false;
    };
  }, []);

  function weiter() {
    // Die Seiten leiten selbst weiter: zum Einrichten der Zwei-Faktor-Anmeldung oder der Praxis.
    router.replace("/");
    router.refresh();
  }
  weiterRef.current = weiter;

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
    <div className="karte flex flex-col gap-5 rounded-3xl p-6 shadow-hoch sm:p-7">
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
          <button
            type="button"
            className="knopf h-12 rounded-xl text-base"
            disabled={laeuft}
            onClick={mitPasskey}
          >
            <Zeichen name="gesicht" className="size-5" />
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
              className="eingabe h-12 rounded-xl text-center text-lg tabular-nums tracking-[0.3em]"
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
                  className="eingabe h-12 rounded-xl"
                  placeholder="Mag. Maria Muster"
                  autoComplete="name"
                />
              </label>
            )}
            <div className="etikett">
              <label htmlFor="email">E-Mail</label>
              <Eingabe
                id="email"
                symbol="brief"
                name="email"
                type="email"
                required
                autoComplete="email webauthn"
                placeholder="name@praxis.at"
              />
            </div>
            <div className="etikett">
              <label htmlFor="passwort">Passwort</label>
              <Eingabe
                id="passwort"
                symbol="schloss"
                passwort
                name="passwort"
                required
                minLength={modus === "registrieren" ? 10 : undefined}
                autoComplete={modus === "anmelden" ? "current-password" : "new-password"}
              />
              {modus === "registrieren" && (
                <span className="font-normal text-muted text-xs">Mindestens 10 Zeichen.</span>
              )}
            </div>
          </>
        )}
        <FehlerHinweis text={fehler} />
        <button
          type="submit"
          className={`h-12 rounded-xl text-base ${modus === "anmelden" && faceId ? "knopf-zweit" : "knopf"}`}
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
      {modus === "anmelden" && passwortVergessen && (
        <Link href="/passwort-vergessen" className="verweis self-center text-muted text-sm">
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
