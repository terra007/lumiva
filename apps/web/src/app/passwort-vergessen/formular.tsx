"use client";
import Link from "next/link";
import { useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";

export function LinkAnfordern() {
  const [gesendet, setGesendet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFehler(null);
    setLaeuft(true);
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/passwort-neu`,
    });
    setLaeuft(false);
    if (error) return setFehler(authFehler(error));
    setGesendet(true);
  }

  if (gesendet) {
    return (
      <div className="karte flex flex-col gap-3">
        {/* Absichtlich gleich, ob es das Konto gibt: Niemand soll so E-Mails ausprobieren können. */}
        <p className="text-sm">
          Wenn es zu dieser E-Mail ein Konto gibt, ist der Link unterwegs. Schau auch im Spam-Ordner
          nach.
        </p>
        <Link href="/anmelden" className="verweis self-start text-sm">
          Zur Anmeldung
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={absenden} className="karte flex flex-col gap-4">
      <label className="etikett">
        E-Mail
        <input name="email" type="email" required className="eingabe" autoComplete="email" />
      </label>
      <FehlerHinweis text={fehler} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="knopf" disabled={laeuft}>
          {laeuft ? "Einen Moment …" : "Link senden"}
        </button>
        <Link href="/anmelden" className="verweis text-sm">
          Zurück zur Anmeldung
        </Link>
      </div>
    </form>
  );
}
