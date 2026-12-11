"use client";
import { useSyncExternalStore } from "react";

/*
 * Merkt sich auf diesem Gerät, ob hier Face ID (ein Passkey) eingerichtet ist. Nur ein Ja/Nein,
 * keine Daten. Ohne Passkey zeigt iOS beim Anmelden nur ein Passkey-Fenster mit QR-Code statt
 * Face ID; die Anmeldeseite bietet den Knopf deshalb erst an, wenn hier eingerichtet ist.
 * Am iPhone haben Safari und die App vom Home-Bildschirm getrennte Speicher.
 */
const SCHLUESSEL = "lumiva.face-id";
const hoerer = new Set<() => void>();

export function faceIdMerken(eingerichtet: boolean) {
  try {
    if (eingerichtet) localStorage.setItem(SCHLUESSEL, "1");
    else localStorage.removeItem(SCHLUESSEL);
  } catch {
    // Privater Modus ohne Speicher: dann eben ohne Merker.
  }
  for (const h of hoerer) h();
}

function lesen(): boolean {
  try {
    return localStorage.getItem(SCHLUESSEL) === "1";
  } catch {
    return false;
  }
}

export function useFaceIdEingerichtet(): boolean {
  return useSyncExternalStore(
    (h) => {
      hoerer.add(h);
      return () => hoerer.delete(h);
    },
    lesen,
    () => false,
  );
}
