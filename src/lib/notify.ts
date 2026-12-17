import fs from "node:fs";
import { createTransport, type Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { renderActionEmail } from "./email-template";
import type { Run } from "./schema";

export type FailedRun = { run: Run; appName: string; action: "deploy" | "stop" };
export type Notifier = (event: FailedRun) => Promise<void>;

const LOG_LINES = 40;

export function readLogTail(logPath: string, lines = LOG_LINES): string {
  try {
    return fs.readFileSync(logPath, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "(log unavailable)";
  }
}

export function buildMessage({ run, appName, action }: FailedRun, baseUrl: string | undefined) {
  const verb = action === "stop" ? "Stop" : "Deploy";
  const exit = run.exitCode === null ? "no exit code" : `exit code ${run.exitCode}`;
  const root = baseUrl?.replace(/\/+$/, "");
  const link = root ? `\n\nOpen Shipyard: ${root}` : "";
  const tail = readLogTail(run.logPath);
  const subject = `Shipyard: ${verb.toLowerCase()} failed for ${appName}`;
  return {
    subject,
    text: `${verb} of ${appName} failed (${exit}).\n\nLast log lines:\n${tail}${link}`,
    html: renderActionEmail({
      preheader: `${verb} of ${appName} failed (${exit}).`,
      heading: `${verb} failed for ${appName}`,
      paragraphs: [`${verb} of ${appName} failed (${exit}). Last log lines:`],
      details: tail,
      buttonLabel: root ? "Open Shipyard" : undefined,
      url: root,
      footnote: "You receive this because failure emails are enabled for this Shipyard instance.",
      webUrl: root,
    }),
  };
}

// Mail is optional: without SHIPYARD_SMTP_HOST, SHIPYARD_SMTP_USER and SHIPYARD_NOTIFY_EMAIL nothing is sent.
export type Mail = { subject: string; text: string; html: string };
export type Mailer = (mail: Mail) => Promise<void>;

export function createMailer(
  env: Record<string, string | undefined> = process.env,
  makeTransport: (options: SMTPTransport.Options) => Pick<Transporter, "sendMail"> = createTransport,
): Mailer | undefined {
  const host = env.SHIPYARD_SMTP_HOST;
  const user = env.SHIPYARD_SMTP_USER;
  const to = env.SHIPYARD_NOTIFY_EMAIL;
  if (!host || !user || !to) return undefined;

  const port = Number(env.SHIPYARD_SMTP_PORT) || 465;
  const transport = makeTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: env.SHIPYARD_SMTP_PASS },
  });

  return async (mail) => {
    try {
      await transport.sendMail({ from: env.SHIPYARD_MAIL_FROM || user, to, ...mail });
    } catch (err) {
      console.error("Failed to send notification email", err instanceof Error ? err.message : err);
    }
  };
}

export function createNotifier(
  env: Record<string, string | undefined> = process.env,
  makeTransport: (options: SMTPTransport.Options) => Pick<Transporter, "sendMail"> = createTransport,
): Notifier | undefined {
  const mailer = createMailer(env, makeTransport);
  if (!mailer) return undefined;
  return (event) => mailer(buildMessage(event, env.AUTH_URL));
}
