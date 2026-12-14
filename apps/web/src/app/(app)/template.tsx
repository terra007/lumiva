import type { ReactNode } from "react";

/** Wird bei jedem Seitenwechsel neu eingehängt: Der Inhalt blendet sanft ein (`.seite-ein`). */
export default function Vorlage({ children }: { children: ReactNode }) {
  return <div className="seite-ein">{children}</div>;
}
