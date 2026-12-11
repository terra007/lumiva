// Erzeugt alle App-Symbole aus icon/lumiva.svg: `node icon/erzeugen.mjs` im Ordner apps/web.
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
console.log("Symbole erzeugt.");
