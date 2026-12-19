import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { View } from "react-native";
import { Spacing } from "@/constants/theme";
import { fehlerText } from "@/lib/format";
import { type Termin, termineNeuLaden } from "@/lib/termine";
import { useTRPC } from "@/lib/trpc";
import { Kassieren } from "./kassieren";
import { ThemedText } from "./themed-text";
import { Fehler, Knopf } from "./ui";

/**
 * Honorarnote eines Termins, wie in der Web-App: nach „Sitzung beendet“ eine Note je Sitzung ausstellen,
 * danach ihre Nummer und, wenn noch offen, über die Note kassieren. Die PDF öffnet die Web-App,
 * damit keine Datei mit Gesundheitsdaten auf dem Gerät liegt. Nur für Therapeuten (Diagnose).
 */
export function TerminHonorarnote({ termin: t }: { termin: Termin }) {
  const trpc = useTRPC();
  const qc = useQueryClient();
  const ich = useQuery({ ...trpc.praxis.ich.queryOptions(), staleTime: 5 * 60_000 });
  const rolle = ich.data?.praxis?.rolle;
  const darfAusstellen = rolle !== undefined && rolle !== "assistenz";
  const ausstellen = useMutation(
    trpc.honorarnoten.ausstellen.mutationOptions({
      onSuccess: () =>
        Promise.all([
          termineNeuLaden(qc, trpc),
          qc.invalidateQueries(trpc.honorarnoten.pathFilter()),
        ]),
    }),
  );

  const note = t.honorarnote;
  if (note)
    return (
      <View style={{ gap: Spacing.two }}>
        <ThemedText type="small" themeColor="textSecondary">
          Honorarnote {note.nummer}
          {darfAusstellen ? " · PDF in der Web-App unter Honorarnoten" : ""}
        </ThemedText>
        {note.offenCent > 0 && (
          <Kassieren ziel={{ honorarnoteId: note.id }} betragCent={note.offenCent} />
        )}
      </View>
    );
  if (!t.abrechenbar || !darfAusstellen) return null;
  return (
    <View style={{ gap: Spacing.two }}>
      <Knopf
        text={ausstellen.isPending ? "Einen Moment …" : "Honorarnote ausstellen"}
        art="zweit"
        deaktiviert={ausstellen.isPending}
        onPress={() => ausstellen.mutate({ patientId: t.patientId, terminIds: [t.id] })}
      />
      {ausstellen.error && <Fehler text={fehlerText(ausstellen.error)} />}
    </View>
  );
}
