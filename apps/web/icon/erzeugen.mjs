// Erzeugt alle Symbole aus icon/lumiva.svg, für die Web-App und die App (apps/mobile):
// `node icon/erzeugen.mjs` im Ordner apps/web.
// Das „L.“ greift die Wortmarke „LUMIVA.“ auf, der Punkt ist das warme Licht.
import { readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const voll = readFileSync(new URL("lumiva.svg", import.meta.url), "utf8");
// Mit runden Ecken für Browser und Android; iOS rundet das apple-icon selbst.
const rund = voll.replace(
  '<rect width="512" height="512"',
  '<rect width="512" height="512" rx="112"',
);
const png = (svg, groesse) =>
  sharp(Buffer.from(svg))
    .resize(groesse, groesse)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
const ziel = (pfad) => new URL(`../${pfad}`, import.meta.url);

writeFileSync(ziel("src/app/icon.svg"), rund);
writeFileSync(ziel("src/app/apple-icon.png"), await png(voll, 180));
writeFileSync(ziel("public/icons/icon-192.png"), await png(rund, 192));
writeFileSync(ziel("public/icons/icon-512.png"), await png(rund, 512));
// „maskable“: Android schneidet selbst zu; das Motiv liegt innerhalb der sicheren Zone (80 %).
writeFileSync(ziel("public/icons/icon-maskable-512.png"), await png(voll, 512));

// favicon.ico mit einem eingebetteten 48-px-PNG (von allen gängigen Browsern unterstützt).
const bild = await png(rund, 48);
const kopf = Buffer.alloc(22);
kopf.writeUInt16LE(0, 0); // reserviert
kopf.writeUInt16LE(1, 2); // Typ: Symbol
kopf.writeUInt16LE(1, 4); // ein Bild
kopf.writeUInt8(48, 6); // Breite
kopf.writeUInt8(48, 7); // Höhe
kopf.writeUInt16LE(1, 10); // Farbebenen
kopf.writeUInt16LE(32, 12); // Bit je Pixel
kopf.writeUInt32LE(bild.length, 14);
kopf.writeUInt32LE(22, 18); // Beginn der Bilddaten
writeFileSync(ziel("src/app/favicon.ico"), Buffer.concat([kopf, bild]));
// App (Expo, apps/mobile/assets/images). Vorgaben: https://docs.expo.dev/develop/user-interface/app-icons/
const app = (name) => new URL(`../../mobile/assets/images/${name}`, import.meta.url);
// iOS: 1024 px, randlos und ohne Transparenz; die Ecken rundet iOS selbst.
writeFileSync(
  app("icon.png"),
  await sharp(Buffer.from(voll)).resize(1024, 1024).flatten().removeAlpha().png().toBuffer(),
);
// Android (adaptives Symbol): Grund und Motiv getrennt, das Motiv auf 85 % verkleinert,
// damit es in jeder Maske (Kreis, Tropfen, Quadrat) im sicheren Kreis (66 von 108 dp) bleibt.
const motiv = voll.replace(/<rect [^>]*\/>/, "");
const verkleinert = (svg) =>
  svg
    .replace(
      "</defs>",
      '</defs><g transform="translate(256 256) scale(0.85) translate(-256 -256)">',
    )
    .replace("</svg>", "</g></svg>");
const grund = voll.replace(/<circle [^>]*\/>|<path [^>]*\/>/g, "");
// Einfarbig für „Designfarben“ ab Android 13: nur „L.“, ohne Schein; die Farbe setzt Android.
const einfarbig = motiv
  .replace(/<circle [^>]*url\(#schein\)[^>]*\/>/, "")
  .replace(/url\(#(buchstabe|punkt)\)/g, "#ffffff");
writeFileSync(app("android-icon-background.png"), await png(grund, 512));
writeFileSync(app("android-icon-foreground.png"), await png(verkleinert(motiv), 512));
writeFileSync(app("android-icon-monochrome.png"), await png(verkleinert(einfarbig), 432));
// Startbild: das Motiv ohne Grund auf dunklem Hintergrund (app.json, expo-splash-screen).
writeFileSync(app("splash-icon.png"), await png(motiv, 1024));
writeFileSync(app("favicon.png"), await png(rund, 48));
console.log("Symbole erzeugt.");
