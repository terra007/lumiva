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
    // Passkeys (Face ID, Touch ID, Windows Hello)
    case "AUTH_CANCELLED":
    case "REGISTRATION_CANCELLED":
    case "ERROR_CEREMONY_ABORTED":
      return "Abgebrochen. Du kannst es gleich noch einmal versuchen.";
    // Safari meldet so den Abbruch, aber auch: auf diesem Gerät gibt es noch keinen Passkey.
    case "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY":
      return "Abgebrochen, oder Face ID ist auf diesem Gerät noch nicht eingerichtet. Dann melde dich mit Passwort an und richte es in den Einstellungen ein.";
    case "PREVIOUSLY_REGISTERED":
    case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
      return "Dieses Gerät ist schon eingerichtet.";
    case "ZWEI_FAKTOR_FUER_PASSKEY":
      return "Richte zuerst die Zwei-Faktor-Anmeldung ein.";
    case "SESSION_NOT_FRESH":
      return "Melde dich zur Sicherheit kurz ab und wieder an, dann richte Face ID ein.";
    case "PASSKEY_NOT_FOUND":
    case "AUTHENTICATION_FAILED":
      return "Diese Anmeldung kennt LUMIVA nicht (mehr). Melde dich mit Passwort an und richte Face ID neu ein.";
    default:
      return "Das hat nicht geklappt. Bitte versuche es erneut.";
  }
}
