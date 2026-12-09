"use client";
import Link from "next/link";
import { useState } from "react";
import { FehlerHinweis } from "@/components/fehler-hinweis";
import { authClient } from "@/lib/auth-client";
import { authFehler } from "@/lib/auth-fehler";

export function NeuesPasswort({ token }: { token: string }) {
  const [fertig, setFertig] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function absenden(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFehler(null);
    const d = new FormData(e.currentTarget);
    const newPassword = String(d.get("passwort"));
    if (newPassword !== String(d.get("wiederholung")))
      return setFehler("Die beiden Passwörter sind nicht gleich.");
    setLaeuft(true);
    const { error } = await authClient.resetPassword({ newPassword, token });
    setLaeuft(false);
    if (error) return setFehler(authFehler(error));
    setFertig(true);
  }

  if (fertig) {
    return (
      <div className="karte flex flex-col gap-3">
        <p className="text-sm">Dein Passwort ist geändert.</p>
        <Link href="/anmelden" className="knopf self-start">
          Jetzt anmelden
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={absenden} className="karte flex flex-col gap-4">
      <label className="etikett">
        Neues Passwort
        <input
          name="passwort"
          type="password"
          required
          minLength={10}
          className="eingabe"
          autoComplete="new-password"
        />
        <span className="font-normal text-muted text-xs">Mindestens 10 Zeichen.</span>
      </label>
      <label className="etikett">
        Noch einmal
        <input
          name="wiederholung"
          type="password"
          required
          minLength={10}
          className="eingabe"
          autoComplete="new-password"
        />
      </label>
      <FehlerHinweis text={fehler} />
      <div>
        <button type="submit" className="knopf" disabled={laeuft}>
          {laeuft ? "Einen Moment …" : "Passwort speichern"}
        </button>
      </div>
    </form>
  );
}
