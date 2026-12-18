"use client";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function AbmeldenKnopf() {
  const router = useRouter();
  return (
    <button
      type="button"
      className="knopf-zweit"
      onClick={async () => {
        await authClient.signOut();
        router.replace("/anmelden");
        router.refresh();
      }}
    >
      Abmelden
    </button>
  );
}
