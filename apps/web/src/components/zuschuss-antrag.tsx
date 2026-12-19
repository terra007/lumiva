import { AktionsKnopf } from "@/components/formular";
import { Zeichen } from "@/components/zeichen";
import { zuschussAntragGestellt } from "@/server/aktionen";

/**
 * Erinnerung ab der 6. Sitzung (SITZUNG_ZUSCHUSSANTRAG in @lumiva/domain): Antrag als PDF,
 * vorausgefüllt aus der Akte, und „Antrag gestellt“, danach verschwindet die Erinnerung.
 */
export function ZuschussAntrag({
  patientId,
  sitzungen,
  name,
}: {
  patientId: string;
  sitzungen: number;
  /** Auf der Startseite mit Namen, in der Akte ohne. */
  name?: string;
}) {
  return (
    <div className="hinweis-box flex-col gap-3" role="note">
      <span className="flex gap-2">
        <Zeichen name="hinweis" className="mt-0.5 size-4 shrink-0" />
        <span>
          <strong>Antrag auf Zuschuss Psychotherapie</strong>
          {name ? ` für ${name}` : ""}: {sitzungen} Sitzungen. Jetzt den Antrag stellen, damit die
          Kasse rechtzeitig bewilligt.
        </span>
      </span>
      <span className="flex flex-wrap gap-2">
        <a
          href={`/patienten/${patientId}/zuschussantrag`}
          target="_blank"
          rel="noopener"
          className="knopf"
        >
          Antrag als PDF
        </a>
        <AktionsKnopf
          aktion={zuschussAntragGestellt}
          felder={{ id: patientId }}
          text="Antrag gestellt"
        />
      </span>
    </div>
  );
}
