/** Fehler von better-auth als deutsche Meldung für die Oberfläche. */
export function authFehler(error: { code?: string; status: number }): string {
  if (error.status === 429)
    return "Zu viele Versuche. Bitte warte eine Minute und versuche es dann erneut.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "E-Mail oder Passwort stimmt nicht.";
    case "INVALID_PASSWORD":
      return "Das Passwort stimmt nicht.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "Mit dieser E-Mail gibt es schon ein Konto. Bitte melde dich an.";
    case "REGISTRIERUNG_GESCHLOSSEN":
      return "Neue Konten legt nur der Betreiber an.";
    case "PASSWORD_TOO_SHORT":
      return "Das Passwort braucht mindestens 10 Zeichen.";
    case "INVALID_CODE":
      return "Der Code stimmt nicht. Prüfe, ob die Uhrzeit am Handy stimmt, und nimm den aktuellen Code.";
    case "INVALID_BACKUP_CODE":
      return "Dieser Wiederherstellungscode stimmt nicht oder wurde schon verwendet.";
    case "INVALID_TOKEN":
      return "Der Link ist abgelaufen oder wurde schon verwendet. Fordere einen neuen an.";
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return "Zu viele falsche Codes. Die Anmeldung ist für 15 Minuten gesperrt.";
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
    case "INVALID_TWO_FACTOR_COOKIE":
      return "Die Anmeldung ist abgelaufen. Bitte gib E-Mail und Passwort noch einmal ein.";
    default:
      return "Das hat nicht geklappt. Bitte versuche es erneut.";
  }
}
