import fs from "node:fs";
import { encode } from "next-auth/jwt";
import { expect, test } from "@playwright/test";

const secret = "e2e-secret-e2e-secret-e2e-secret-1234";
const cookieName = "authjs.session-token";

test.beforeEach(async ({ context }) => {
  const token = await encode({
    token: { name: "E2E", sub: "1", githubId: "1", login: "e2e-user" },
    secret,
    salt: cookieName,
  });
  await context.addCookies([{ name: cookieName, value: token, url: "http://localhost:3100" }]);
});

test("redirects to login without a session", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("http://localhost:3100/");
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});

test("shows the log only while a deploy is running", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("app-slow");
  await expect(card.getByRole("button", { name: "Logs" })).toHaveCount(0);
  await card.getByRole("button", { name: "Add to queue" }).click();
  await expect(card.getByTestId("status")).toHaveText("Deployment: running", { timeout: 10_000 });
  await card.getByRole("button", { name: "Logs" }).click();
  await expect(card.locator("pre")).toContainText("slow started");
  await card.getByRole("button", { name: "Stop deployment" }).click();
  await expect(card.getByTestId("status")).toHaveText("Deployment: cancelled", { timeout: 15_000 });
  await expect(card.getByRole("button", { name: "Logs", exact: true })).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Close logs" })).toBeVisible();
});

test("runs selected apps in sequence", async ({ page }) => {
  fs.rmSync("tests/e2e/fixtures/out.txt", { force: true });
  await page.goto("/");
  await page.getByLabel("Select Fast A").check();
  await page.getByLabel("Select Fast B").check();
  await page.getByRole("radio", { name: "Sequence" }).click();
  await page.getByRole("button", { name: "Deploy selected" }).click();
  await expect(page.getByTestId("app-fast-a").getByTestId("status")).toHaveText("Deployment: success", { timeout: 20_000 });
  await expect(page.getByTestId("app-fast-b").getByTestId("status")).toHaveText("Deployment: success", { timeout: 20_000 });
  const lines = fs.readFileSync("tests/e2e/fixtures/out.txt", "utf8").trim().split("\n");
  expect(lines).toEqual(["fast-a start", "fast-a end", "fast-b start", "fast-b end"]);
});

test("shows an open-app link only for apps with a url", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Fast A more actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Open app" })).toHaveAttribute("target", "_blank");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Fast B more actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Open app" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Under construction: Fast B" })).toBeDisabled();
});

test("stops a running deploy", async ({ page }) => {
  await page.goto("/");
  const card = page.getByTestId("app-slow");
  await card.getByRole("button", { name: "Add to queue" }).click();
  await expect(card.getByTestId("status")).toHaveText("Deployment: running", { timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Stop deployments" })).toHaveCount(0);
  await card.getByLabel("Select Slow").check();
  await page.getByRole("button", { name: "Stop deployments" }).click();
  await expect(card.getByTestId("status")).toHaveText("Deployment: cancelled", { timeout: 15_000 });
  await expect(card.getByText("Cancelled, state unknown")).toBeVisible();
});
