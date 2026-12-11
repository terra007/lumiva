# LUMIVA-App (iOS und Android)

Entwickeln: siehe `AGENTS.md` und `npx expo start`. Diese Seite beschreibt, wie die App als
eigene App auf dein iPhone kommt, mit Face ID.

## Auf das eigene iPhone

iOS-Apps baut nur ein Mac. Ohne Mac übernimmt das EAS Build von Expo in der Cloud.

**Einmal vorbereiten**

1. **Apple Developer Program** (99 € im Jahr, https://developer.apple.com/programs/). Apple
   verlangt es auch dann, wenn die App nur auf dein eigenes iPhone soll. Nach der Anmeldung
   kann es 1–3 Tage dauern, bis neue Geräte installierbar sind.
2. **Expo-Konto** (kostenlos, https://expo.dev/signup).
3. Im Ordner `apps/mobile` anmelden und das Projekt bei Expo anlegen:

   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init
   ```

   `init` trägt die Projektkennung in `app.json` ein; diese Änderung committen.
4. **Server-Adresse** der App mitgeben (deine Domain aus `deploy/ionos`, mit https):

   ```bash
   npx eas-cli@latest env:set --name EXPO_PUBLIC_API_URL --value https://deine-domain.at --environment preview --visibility plaintext
   ```
5. **iPhone anmelden:** `npx eas-cli@latest device:create`, den Link oder QR-Code am iPhone
   öffnen und das Profil installieren (Einstellungen → Allgemein → VPN und Geräteverwaltung).

**Bauen und installieren**

```bash
npx eas-cli@latest build --platform ios --profile iphone
```

Beim ersten Mal fragt EAS nach deiner Apple-ID und legt Zertifikat und Profil selbst an.
Nach etwa 15–30 Minuten kommt ein Link mit QR-Code: am iPhone öffnen und installieren.
iOS verlangt dann einmal den **Entwicklermodus** (Einstellungen → Datenschutz & Sicherheit →
Entwicklermodus, danach Neustart).

**Anmelden:** beim ersten Start mit E-Mail, Passwort und Zwei-Faktor-Code. Danach sperrt sich
die App mit Face ID: bei jedem Start und wenn sie länger als eine Minute im Hintergrund war.
Ein neues iPhone muss vor dem nächsten Bauen mit `device:create` angemeldet werden.
