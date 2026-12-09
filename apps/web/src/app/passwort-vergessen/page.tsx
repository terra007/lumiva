import { PASSWORT_LINK_MINUTEN } from "@lumiva/api";
import { notFound } from "next/navigation";
import { AuthRahmen } from "@/components/auth-rahmen";
import { passwortPerMail } from "@/server/lumiva";
import { LinkAnfordern } from "./formular";

export default async function PasswortVergessen() {
  // Ohne Mailversand gibt es nichts anzufordern.
  if (!(await passwortPerMail())) notFound();
  return (
    <AuthRahmen
      titel="Passwort vergessen"
      text={`Gib die E-Mail deines Kontos ein. Du bekommst einen Link, mit dem du ein neues Passwort festlegst. Er gilt ${PASSWORT_LINK_MINUTEN} Minuten.`}
    >
      <LinkAnfordern />
    </AuthRahmen>
  );
}
