// Erzeugt src/schriften/carlito.ts aus @fontsource/carlito (Latin-Teil, normal).
// Carlito: SIL Open Font License 1.1, metrisch gleich wie Calibri. Aufruf: node scripts/schrift-erzeugen.mjs
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const woff = fs.readFileSync(
  require.resolve("@fontsource/carlito/files/carlito-latin-400-normal.woff"),
);
fs.writeFileSync(
  new URL("../src/schriften/carlito.ts", import.meta.url),
  `// Erzeugt mit scripts/schrift-erzeugen.mjs, nicht von Hand ändern.
// Carlito (Latin, normal) von tyPoland Łukasz Dziedzic, SIL Open Font License 1.1 (siehe OFL.txt).
export const CARLITO_WOFF_BASE64 =\n  "${woff.toString("base64")}";\n`,
);
