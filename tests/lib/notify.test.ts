import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildMessage, createNotifier } from "@/lib/notify";
import type { Run } from "@/lib/schema";
import { tmpDir } from "../helpers";

const env = {
  SHIPYARD_SMTP_HOST: "smtp.example.com",
  SHIPYARD_SMTP_USER: "me@example.com",
  SHIPYARD_SMTP_PASS: "pw",
  SHIPYARD_NOTIFY_EMAIL: "to@example.com",
  AUTH_URL: "https://shipyard.example.com/",
};

function failedRun(lines: number): Run {
  const logPath = path.join(tmpDir(), "run.log");
  fs.writeFileSync(logPath, Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  return { id: "r", appId: "a", batchId: "b", status: "failed", exitCode: 1, startedAt: 1, finishedAt: 2, logPath, createdAt: 1 };
}

describe("createNotifier", () => {
  it("is disabled unless host, user and recipient are set", () => {
    expect(createNotifier({})).toBeUndefined();
    expect(createNotifier({ ...env, SHIPYARD_NOTIFY_EMAIL: undefined })).toBeUndefined();
  });

  it("emails the app, action, exit code, log tail and a link", async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const notify = createNotifier(env, () => ({ sendMail }))!;
    await notify({ run: failedRun(100), appName: "Dream Car", action: "deploy" });
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe("to@example.com");
    expect(mail.from).toBe("me@example.com");
    expect(mail.subject).toBe("Shipyard: deploy failed for Dream Car");
    expect(mail.text).toContain("exit code 1");
    expect(mail.text).toContain("line 100");
    expect(mail.text).not.toContain("line 59\n");
    expect(mail.text).toContain("https://shipyard.example.com");
  });

  it("does not throw when sending fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const notify = createNotifier(env, () => ({ sendMail: vi.fn().mockRejectedValue(new Error("boom")) }))!;
    await expect(notify({ run: failedRun(1), appName: "A", action: "stop" })).resolves.toBeUndefined();
    error.mockRestore();
  });
});

describe("buildMessage", () => {
  it("renders an escaped HTML version with link, logo and preheader", () => {
    const run = failedRun(1);
    fs.writeFileSync(run.logPath, "<script>alert(1)</script>\n");
    const mail = buildMessage({ run, appName: "A & <b>", action: "deploy" }, "https://s.example.com/");
    expect(mail.html).toContain('href="https://s.example.com"');
    expect(mail.html).toContain("https://s.example.com/logo.png");
    expect(mail.html).toContain("display:none;max-height:0");
    expect(mail.html).toContain("A &amp; &lt;b&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mail.text).toContain("<script>alert(1)</script>");
    expect(mail.text).toContain("https://s.example.com");
  });

  it("omits the button and logo without a base URL", () => {
    const mail = buildMessage({ run: failedRun(1), appName: "A", action: "deploy" }, undefined);
    expect(mail.html).not.toContain("logo.png");
    expect(mail.html).not.toContain("Open Shipyard");
  });

  it("labels stop failures", () => {
    expect(buildMessage({ run: failedRun(1), appName: "A", action: "stop" }, undefined).subject).toBe(
      "Shipyard: stop failed for A",
    );
  });
});
