/** Rote Fehlermeldung unter einem Formular, für Screenreader als Alarm. */
export function FehlerHinweis({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      role="alert"
      className="rounded-lg bg-red-50 px-3 py-2 text-red-800 text-sm dark:bg-red-950 dark:text-red-200"
    >
      {text}
    </p>
  );
}
