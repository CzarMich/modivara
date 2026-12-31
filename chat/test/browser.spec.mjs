import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import sharp from "sharp";
const imagePng = await sharp({ create: { width: 200, height: 120, channels: 3, background: "#005eb8" } })
    .png()
    .toBuffer();
const imageJpeg = await sharp(imagePng).jpeg().toBuffer();
let browserErrors;
test.beforeEach(async ({ page }) => {
    browserErrors = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
});

test("administrator accounts workspace is role-gated and usable on mobile", async ({ page }) => {
    await page.route("**/chat/api/session", async (route) =>
        route.fulfill({
            json: {
                enabled: false,
                authenticated: true,
                user: { id: "owner-id", name: "Workspace Owner", roles: ["modelling-administrator"] },
                csrf: "fixture-csrf",
                reviewEnabled: true,
                identityEnabled: true,
                identitySetupRequired: false,
                oidcEnabled: false,
            },
        }),
    );
    await page.route("**/chat/api/identity/users", async (route) =>
        route.fulfill({ json: { users: [], serviceAccounts: [], audit: { events: [] } } }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/");
    await page.getByRole("tab", { name: "Accounts" }).click();
    await expect(page.getByRole("heading", { name: "Accounts and access" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Invite a user" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Service credential", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test.afterEach(async () => {
    expect(browserErrors).toEqual([]);
});
async function login(page) {
    await page.goto("/chat/");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
}
async function settings(page, open = true) {
    const dialog = page.locator("#chat-settings-dialog");
    if (open && !(await dialog.isVisible()))
        await page.getByRole("button", { name: "Chat settings", exact: true }).click();
    if (!open && (await dialog.isVisible()))
        await page.getByRole("button", { name: "Close settings", exact: true }).click();
}
async function send(page, message) {
    await settings(page, false);
    await settings(page, false);
    await page.getByRole("textbox", { name: "Message the modelling assistant" }).fill(message);
    const response = page.waitForResponse(
        (response) => response.request().method() === "POST" && response.url().endsWith("/messages"),
    );
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    expect((await response).status()).toBe(200);
}
async function addRepository(page) {
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Connection type").selectOption("github");
    await page.getByLabel("Connection name", { exact: true }).fill("My models");
    await page.getByLabel("HTTPS URL", { exact: true }).fill("https://github.com/example/personal-models");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.getByRole("button", { name: "Remove My models" })).toBeVisible();
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
}

test("Copilot Studio can be connected, checked and selected from the browser with in-app setup help", async ({
    page,
}) => {
    let connected = false,
        signingIn = false,
        received;
    await page.route("**/chat/api/session", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        if (data.authenticated)
            data.providers = [
                { id: "codex", name: "Codex", connected: true },
                { id: "claude", name: "Claude", connected: false },
                { id: "copilot", name: "Copilot Studio", connected, signingIn },
            ];
        await route.fulfill({ response, json: data });
    });
    await page.route("**/chat/api/providers/copilot", async (route) => {
        if (route.request().method() === "DELETE") {
            connected = false;
            signingIn = false;
            return route.fulfill({ json: { success: true } });
        }
        received = route.request().postDataJSON();
        signingIn = true;
        await route.fulfill({ json: { verificationUrl: "https://microsoft.com/devicelogin", userCode: "TEST-CODE" } });
    });
    await page.route("**/chat/api/providers/copilot/test", (route) =>
        route.fulfill({
            json: {
                verified: true,
                message: "Published agent and workspace tools verified. No patient data was accessed.",
            },
        }),
    );
    await login(page);
    await settings(page);
    await page.getByRole("tab", { name: "AI providers", exact: true }).click();
    await page.locator("#chat-provider").selectOption("copilot");
    await page.locator("#copilot-tenant").fill("11111111-1111-1111-1111-111111111111");
    await page.locator("#copilot-client").fill("22222222-2222-2222-2222-222222222222");
    await page.locator("#copilot-environment").fill("33333333-3333-3333-3333-333333333333");
    await page.locator("#copilot-schema").fill("cr123_Modelling");
    await page.locator("#connect-copilot").click();
    await expect(page.locator("#copilot-device")).toBeVisible();
    await expect(page.locator("#copilot-code")).toHaveText("TEST-CODE");
    expect(received.schemaName).toBe("cr123_Modelling");
    connected = true;
    signingIn = false;
    await expect(page.locator("#copilot-status")).toHaveText("Connected", { timeout: 10000 });
    await page.locator("#test-copilot").click();
    await expect(page.locator("#copilot-test-status")).toContainText("workspace tools verified");
    await send(page, "List the available CKM sources");
    await expect(page.locator("#chat-provider")).toHaveValue("copilot");
    await settings(page);
    await page.locator("#disconnect-copilot").click();
    await expect(page.locator("#copilot-status")).toHaveText("Not connected");
    await settings(page, false);
    await page.goto("/chat/#help-copilot-browser");
    await expect(page.getByRole("heading", { name: "Use Copilot Studio in this browser" })).toBeVisible();
    await expect(page.locator("#copilot-tool-definition")).toHaveValue(/System.ClientPluginActions/);
    await expect(page.locator("#copilot-agent-instructions")).toHaveValue(/Never fetch CDR patient records/);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    await settings(page);
    await expect(page.locator("#copilot-connection")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await settings(page, false);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.locator("#copilot-tenant")).toHaveValue("");
    await expect(page.locator("#copilot-code")).toHaveText("");
});

test("repository selection must finish saving before the assistant can receive a message", async ({ page }) => {
    await login(page);
    await send(page, "Start a modelling conversation");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await addRepository(page);
    let releaseSelection;
    const waiting = new Promise((resolve) => (releaseSelection = resolve));
    await page.route("**/settings", async (route) => {
        await waiting;
        await route.continue();
    });
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await settings(page, false);
    await page.getByRole("textbox", { name: "Message the modelling assistant" }).fill("inspect repository");
    await settings(page);
    await expect(page.locator("#save-destination-status")).toContainText("Not active yet");
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    try {
        await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
        await expect(page.getByRole("button", { name: "New conversation", exact: true })).toBeDisabled();
        await expect(page.locator("#save-destination-status")).toContainText("Saving repository choice");
    } finally {
        releaseSelection();
    }
    await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeEnabled();
    await send(page, "inspect repository");
    await expect(page.locator(".message.assistant").last()).toContainText(
        "Save destination: https://github.com/example/personal-models · main. Personal save available.",
    );
});

test("a new chat saves its repository with creation before uploading or sending", async ({ page }) => {
    await login(page);
    await addRepository(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    const repository = await page.getByLabel("Save artifacts to").inputValue();
    const created = page.waitForRequest(
        (request) => request.method() === "POST" && request.url().endsWith("/conversations"),
    );
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    expect((await created).postDataJSON().repository).toBe(repository);
    await expect(page.locator("#save-destination-status")).toContainText("Active:");
    await page.getByLabel("Attach files", { exact: true }).setInputFiles({
        name: "requirements.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("concept\ncreatinine\n"),
    });
    await expect(page.locator("#attachment-list")).toContainText("Text ready");
    await send(page, "inspect repository");
    await expect(page.locator(".message.assistant").last()).toContainText(
        "Save destination: https://github.com/example/personal-models · main. Personal save available.",
    );
    await page.reload();
    await page.getByRole("button", { name: "inspect repository", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(repository);
    await expect(page.locator("#save-destination-status")).toContainText("https://github.com/example/personal-models");
});

test("a repository changed in another tab preserves the unsent instructions and refreshes the destination", async ({
    page,
}) => {
    await login(page);
    await addRepository(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await expect(page.locator("#save-destination-status")).toContainText("Active:");
    await send(page, "inspect repository");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    const session = await (await page.request.get("/chat/api/session")).json();
    const { conversations } = await (await page.request.get("/chat/api/conversations")).json();
    const changed = await page.request.put("/chat/api/conversations/" + conversations[0].id + "/settings", {
        headers: { Origin: "http://127.0.0.1:8359", "X-CSRF-Token": session.csrf },
        data: { repository: null },
    });
    expect(changed.status()).toBe(200);
    await settings(page, false);
    await page.getByRole("textbox", { name: "Message the modelling assistant" }).fill("Save my reviewed AKI drafts");
    const response = page.waitForResponse(
        (response) => response.request().method() === "POST" && response.url().endsWith("/messages"),
    );
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    expect((await response).status()).toBe(409);
    await expect(page.getByRole("alert")).toContainText("repository choice changed");
    await expect(page.getByLabel("Save artifacts to")).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "Message the modelling assistant" })).toHaveValue(
        "Save my reviewed AKI drafts",
    );
    await expect(page.locator(".message.user")).toHaveCount(1);
});

test("personal CKMs and repository destinations persist, while enterprise duplicates are ignored", async ({ page }) => {
    await login(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Connection name", { exact: true }).fill("Already provided");
    await page.getByLabel("HTTPS URL", { exact: true }).fill("https://ckm.example.org/ckm/rest/");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("No duplicate was added");
    await expect(page.getByRole("button", { name: "Remove Already provided" })).toHaveCount(0);
    await page.getByLabel("Connection type").selectOption("github");
    await page.getByLabel("Connection name", { exact: true }).fill("Personal models");
    await page.getByLabel("HTTPS URL", { exact: true }).fill("https://github.com/example/personal-models");
    await page.getByLabel("Target branch", { exact: true }).fill("drafts");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.getByRole("button", { name: "Remove Personal models" })).toBeVisible();
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "Personal models · drafts" });
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await expect(page.locator("#save-destination-status")).toContainText("Active:");
    await send(page, "Use my personal repository");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await page.reload();
    await page.getByRole("button", { name: "Use my personal repository", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(/^[a-f0-9-]{36}$/);
});

test("CKM discovery errors stay inside source settings and can be retried", async ({ page }) => {
    let unavailable = true;
    await page.route("**/api/connections", (route) =>
        route.fulfill({
            json: {
                enterprise: unavailable
                    ? []
                    : [
                          {
                              id: "default",
                              label: "Default CKM",
                              kind: "ckm",
                              scope: "enterprise",
                              url: "https://ckm.example/rest/",
                          },
                      ],
                personal: [],
                enterpriseUnavailable: unavailable,
            },
        }),
    );
    const initialConnections = page.waitForResponse("**/api/connections");
    await login(page);
    await initialConnections;
    await expect(page.locator("#enterprise-ckm-status")).toBeHidden();
    await expect(page.getByRole("alert")).toBeHidden();
    const settingsConnections = page.waitForResponse("**/api/connections");
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await settingsConnections;
    await expect(page.locator("#enterprise-ckm-status")).toBeVisible();
    unavailable = false;
    await page.getByRole("button", { name: "Retry CKM sources", exact: true }).click();
    await expect(page.locator("#enterprise-ckm-status")).toBeHidden();
    await expect(page.locator("#connection-list")).toContainText("Default CKM");
});

test("an existing repository can gain a token without losing its selected identity", async ({ page }) => {
    await login(page);
    await addRepository(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await expect(page.locator("#save-destination-status")).toContainText("Active:");
    const repository = await page.getByLabel("Save artifacts to").inputValue();
    await expect(page.locator("#repository-token-status")).toContainText("Read-only");
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByRole("button", { name: "Update access for My models", exact: true }).click();
    await page.getByLabel("Personal access token (optional for public reads)").fill("synthetic-browser-token");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Repository access updated");
    await expect(page.getByLabel("Personal access token (optional for public reads)")).toHaveValue("");
    await expect(page.locator("#repository-token-status")).toBeHidden();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(repository);
    await expect(page.locator("#connection-list")).not.toContainText("synthetic-browser-token");
});

test("upload source files, share a snapshot within the organisation and revoke its link", async ({ page, context }) => {
    await page.goto("/chat/auth/login?organisation=fixture");
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
    await page.getByLabel("Attach files", { exact: true }).setInputFiles({
        name: "renal.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("requirement,unit\nurine volume,mL\n"),
    });
    await expect(page.locator("#attachment-list")).toContainText("ready");
    await expect(page.getByRole("link", { name: "renal.csv", exact: true })).toBeVisible();
    await send(page, "Model the source requirements");
    await expect(page.getByRole("button", { name: "Share chat", exact: true })).toBeEnabled();
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: "Share chat", exact: true }).click();
    await page.getByRole("button", { name: "Create link", exact: true }).click();
    await expect(page.getByLabel("Share link", { exact: true })).toHaveValue(/#share=/);
    const link = await page.getByLabel("Share link", { exact: true }).inputValue();
    const viewer = await context.newPage();
    await viewer.goto(link);
    await expect(viewer.getByRole("alert")).toContainText("Shared snapshot");
    await expect(viewer.getByRole("textbox", { name: "Message the modelling assistant" })).toBeDisabled();
    await expect(viewer.locator("#attachment-list")).toBeEmpty();
    await expect(viewer.locator(".message.user")).toContainText("Participant");
    await page.getByRole("button", { name: "Revoke link", exact: true }).click();
    await expect(page.locator("#share-status")).toHaveText("Link revoked.");
    await viewer.reload();
    await expect(viewer.getByRole("alert")).toContainText("not found or expired");
    await viewer.close();
});

test("sign in, tool-backed chat, code rendering, history and sign out", async ({ page }) => {
    await login(page);
    await send(page, "Which CKMs are configured?");
    await expect(page.locator(".message.assistant")).toContainText("Terminology binding is optional.");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".tool-chip")).toContainText("CKM sources");
    await expect(page.locator(".message-content strong")).toHaveText("default");
    await expect(page.locator("pre code")).toContainText("<draft/>");
    await page.reload();
    await page
        .getByRole("navigation", { name: "Your conversations" })
        .getByRole("button", { name: "Which CKMs are configured?", exact: true })
        .click();
    await expect(page.locator(".message.assistant")).toContainText("default");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.locator(".message")).toHaveCount(0);
});

test("model writes wait for an explicit browser confirmation", async ({ page }) => {
    await login(page);
    await send(page, "save");
    await expect(page.getByRole("heading", { name: "Save draft" })).toBeVisible();
    await expect(page.locator(".approval pre")).toContainText("revision-one");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
});

test("save confirmations retain readable contrast and contained content in both themes", async ({ page }) => {
    await login(page);
    await send(page, "save");
    const approval = page.locator(".approval");
    await expect(approval.getByRole("heading", { name: "Save draft" })).toBeVisible();
    await expect(approval.locator("pre")).toContainText("revision-one");
    await approval.locator("pre").evaluate((node) => {
        node.textContent += "\n" + JSON.stringify({ content: "Profile: ResearchServiceRequest\n".repeat(90) });
    });
    for (const width of [1440, 420]) {
        await page.setViewportSize({ width, height: 1000 });
        for (const theme of ["light", "dark"]) {
            await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
            for (const selector of ["h3", "p", "pre", "button"]) {
                for (const node of await approval.locator(selector).all()) {
                    const ratio = await node.evaluate((element) => {
                        const rgb = (value) => value.match(/[\d.]+/g).map(Number);
                        const luminance = (color) =>
                            rgb(color)
                                .slice(0, 3)
                                .map((value) => {
                                    const channel = value / 255;
                                    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                                })
                                .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
                        let background = element;
                        while (background && rgb(getComputedStyle(background).backgroundColor)[3] === 0)
                            background = background.parentElement;
                        const ink = luminance(getComputedStyle(element).color);
                        const surface = luminance(getComputedStyle(background).backgroundColor);
                        return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
                    });
                    expect(ratio, theme + " " + selector).toBeGreaterThanOrEqual(4.5);
                }
            }
            expect(await approval.locator("pre").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(
                true,
            );
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await approval.screenshot({
                path: test.info().outputPath("save-confirmation-" + theme + "-" + width + ".png"),
            });
        }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await approval.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.assistant").last()).toContainText("saved after your confirmation");
    // Completed reviews disappear when the final answer reloads. Retain the same
    // rendered status in this synthetic fixture for both palette measurements.
    await page.locator("#thread").evaluate((node) => {
        node.insertAdjacentHTML(
            "beforeend",
            '<div class="approval" data-outcome="completed"><p>Repository action completed. Save receipts and source readback determine verified completion.</p></div>',
        );
    });
    await page.locator("#thread").evaluate((node) => {
        node.insertAdjacentHTML(
            "beforeend",
            '<div class="tool-list"><span class="tool-chip" data-status="completed">Verified source readback</span><span class="tool-chip" data-status="failed">Retained diagnostic requires inspection</span></div>',
        );
    });
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        for (const selector of [".approval p", ".tool-list:last-child .tool-chip"]) {
            expect(await page.locator(selector).count()).toBeGreaterThan(0);
            for (const element of await page.locator(selector).all()) {
                const contrast = await element.evaluate((node) => {
                    const rgb = (value) => value.match(/[\d.]+/g).map(Number);
                    const luminance = (color) =>
                        rgb(color)
                            .slice(0, 3)
                            .map((value) => {
                                const channel = value / 255;
                                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                            })
                            .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
                    let surface = node;
                    while (surface && rgb(getComputedStyle(surface).backgroundColor)[3] === 0)
                        surface = surface.parentElement;
                    const ink = luminance(getComputedStyle(node).color);
                    const background = luminance(getComputedStyle(surface).backgroundColor);
                    return {
                        ratio: (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05),
                        background,
                    };
                });
                expect(contrast.ratio, theme + " " + selector).toBeGreaterThanOrEqual(4.5);
                if (theme === "dark") expect(contrast.background).toBeLessThan(0.12);
            }
        }
        await page.locator("#thread").screenshot({ path: test.info().outputPath("save-completed-" + theme + ".png") });
    }
});

test("stopping a turn allows another message", async ({ page }) => {
    await login(page);
    await send(page, "wait");
    await expect(page.locator("#chat-form")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#activity")).toHaveAttribute("data-working", "true");
    expect(await page.locator("#activity").evaluate((node) => getComputedStyle(node, "::before").animationName)).toBe(
        "working-ring",
    );
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Stop response", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.assistant")).toContainText("Response stopped");
    await expect(page.locator("#chat-form")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#activity")).toBeEmpty();
    await send(page, "Which sources?");
    await expect(page.locator(".message.assistant").last()).toContainText("default");
});

test("mobile layout and untrusted markup remain safe", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await send(page, '<img src=x onerror="window.__executed=true"> [unsafe](javascript:alert(1))');
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.user")).toContainText("<img");
    expect(await page.evaluate(() => window.__executed)).toBeUndefined();
    await expect(page.locator(".message img")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Toggle conversations", exact: true }).click();
    await expect(page.locator("#new-chat")).toBeVisible();
});

test("hosted draft reviews require an explicit review confirmation", async ({ page }) => {
    await login(page);
    await send(page, "review");
    await expect(page.getByRole("button", { name: "Confirm review request", exact: true })).toBeVisible();
    await expect(page.locator(".approval")).toContainText("draft/model");
    await page.getByRole("button", { name: "Confirm review request", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText(
        "draft review was requested after your confirmation",
    );
});

test("terminology saves present the exact version and revision for confirmation", async ({ page }) => {
    await login(page);
    await send(page, "terminology");
    await expect(page.getByRole("heading", { name: "Save draft terminology" })).toBeVisible();
    await expect(page.locator(".approval pre")).toContainText("terminology-revision");
    await expect(page.locator(".approval pre")).toContainText("https://example.org/sets/feeding");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
});

test("binding plan confirmation includes both source and plan revisions", async ({ page }) => {
    await login(page);
    await send(page, "bindings");
    await expect(page.getByRole("heading", { name: "Save draft binding plan" })).toBeVisible();
    await expect(page.locator(".approval pre")).toContainText("source-revision");
    await expect(page.locator(".approval pre")).toContainText("plan-revision");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
});

test("human review shows exact evidence, confirms the decision, and blocks incomplete approval", async ({ page }) => {
    await login(page);
    await page.goto("/chat/reviews");
    await expect(page.locator("#review-signed-in-user")).toContainText("Signed in as");
    await page.getByRole("button", { name: "templates/review.oet · REVIEW_REQUESTED" }).click();
    await expect(page.locator("#review-identity")).toContainText("source-review-revision");
    await expect(page.locator("#review-validation-status")).toContainText("approval and publication are blocked");
    await expect(page.locator("#review-source")).toContainText("<script>");
    expect(await page.evaluate(() => window.__reviewInjected)).toBeUndefined();
    await expect(page.getByRole("option", { name: "Approve exact revision" })).toHaveCount(0);
    await page.getByLabel("Review comment").fill("Reviewed the exact synthetic revision; technical gates remain open.");
    await page.getByRole("button", { name: "Review decision", exact: true }).click();
    await expect(page.getByRole("region", { name: "Confirm model decision" })).toBeVisible();
    await expect(page.locator("#review-confirmation-details")).toContainText("source-review-revision");
    await expect(page.locator("#review-confirmation-details")).toContainText('"expectedSequence": 3');
    await expect(page.locator("#review-state")).toHaveText("REVIEW_REQUESTED");
    await page.getByRole("button", { name: "Confirm decision", exact: true }).click();
    await expect(page.locator("#review-state")).toHaveText("REVIEWED");
    await expect(page.locator("#review-notice")).toContainText("recorded for the displayed revision");
    await expect(page.getByRole("button", { name: "Review decision", exact: true })).toBeDisabled();
});

test("review workspace fits mobile and cancellation does not submit a decision", async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/reviews");
    await page.getByRole("button", { name: "templates/review.oet · REVIEW_REQUESTED" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByLabel("Review comment").fill("Do not submit this decision.");
    await page.getByRole("button", { name: "Review decision", exact: true }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByRole("region", { name: "Confirm model decision" })).toBeHidden();
    await expect(page.locator("#review-state")).toHaveText("REVIEW_REQUESTED");
});

test("requirements graph writes require exact graph and revision confirmation", async ({ page }) => {
    await login(page);
    await send(page, "traceability");
    await expect(page.getByRole("heading", { name: "Save requirements traceability" })).toBeVisible();
    await expect(page.locator(".approval pre")).toContainText("R-023");
    await expect(page.locator(".approval pre")).toContainText("graph-revision");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
});

test("one workspace preserves chat and exact model context across tabs", async ({ page, context }) => {
    await login(page);
    await expect(page.locator(".context-badge")).toHaveCount(0);
    await expect(page.locator("#section-title")).toHaveText("Clinical modelling");
    await send(page, "Which CKMs are configured?");
    await expect(page.locator(".message.assistant")).toContainText("Terminology binding is optional.");
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: /admission.oet/ }).click();
    await expect(page.locator("#model-source")).toContainText("<script>");
    expect(await page.evaluate(() => window.__modelInjected)).toBeUndefined();
    await expect(page.locator("#model-revision")).toContainText("d".repeat(40));
    await page.getByRole("button", { name: "Discuss in chat", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Message the modelling assistant" })).toHaveValue(
        /admission.oet.*exact revision/,
    );
    await expect(page.locator(".message.assistant")).toContainText("Terminology binding is optional.");
    await page.getByRole("tab", { name: "Governance", exact: true }).click();
    await expect(page.locator("#review-signed-in-user")).toContainText("Test Modeller");
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.locator("#model-source")).toContainText("<template>");
    expect(context.pages()).toHaveLength(1);
    await page.screenshot({ path: "test-results/unified-workspace-desktop.png", fullPage: true });
});

test("original binary source downloads with exact bytes and stays in the workspace", async ({ page, context }) => {
    await login(page);
    const bytes = Buffer.from([0x50, 0x4b, 0, 0xff]),
        artifact = {
            path: "originals/" + "a".repeat(64) + "/Original ü.zip",
            revision: "b".repeat(40),
            sha256: "c".repeat(64),
            content: null,
            content_base64: bytes.toString("base64"),
            content_encoding: "base64",
            size_bytes: bytes.length,
            metadata: { kind: "original_source" },
            status: "DRAFT",
        };
    await page.route("**/chat/api/models/project?*", (route) =>
        route.fulfill({ json: { project: { id: "default" }, artifacts: [artifact] } }),
    );
    await page.route("**/chat/api/models/artifact?*", (route) => route.fulfill({ json: artifact }));
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.getByRole("button", { name: /Original ü.zip/ }).click();
    await expect(page.locator("#model-source")).toContainText("Original binary file · 4 bytes");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download source", exact: true }).click();
    const download = await downloadPromise,
        stream = await download.createReadStream(),
        chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(Buffer.concat(chunks)).toEqual(bytes);
    expect(download.suggestedFilename()).toBe("Original ü.zip");
    expect(context.pages()).toHaveLength(1);
});

test("workspace tabs support keyboard navigation and fit a narrow viewport", async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "Chat", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Models", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: /admission.oet/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByLabel("Filter models").fill("no-match");
    await expect(page.locator("#model-list")).toContainText("No models match");
    await page.getByRole("tab", { name: "Governance", exact: true }).click();
    await expect(page.locator("#review-project")).toHaveValue("default");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/unified-workspace-mobile.png", fullPage: true });
});

test("repository outage has a recoverable error and keeps navigation available", async ({ page }) => {
    await login(page);
    await page.route("**/chat/api/models/projects", (route) =>
        route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Repository is temporarily unavailable." }),
        }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.locator("#model-notice")).toContainText("temporarily unavailable");
    await expect(page.getByRole("button", { name: "Refresh projects" })).toBeEnabled();
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Message the modelling assistant" })).toBeEnabled();
});

test("help is available before sign-in and topic links survive reload on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/#help-files");
    await expect(page.getByRole("tab", { name: "Help", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: "2. Upload documents" })).toBeFocused();
    await expect(page.locator("#panel-help")).toContainText("10 files");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "2. Upload documents" })).toBeFocused();
    await page.getByRole("tab", { name: "Help", exact: true }).click();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("tab", { name: "Governance", exact: true })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Help", exact: true })).toBeFocused();
});

test("contextual help stays in the workspace and preserves a draft message", async ({ page }) => {
    await login(page);
    await settings(page, false);
    await page.locator("#message").fill("Review the requirements in my publication");
    await page.getByRole("link", { name: "Help with uploads", exact: true }).click();
    await expect(page.getByRole("heading", { name: "2. Upload documents" })).toBeFocused();
    await page.getByRole("link", { name: "Add sources and repositories", exact: true }).click();
    await expect(page.getByRole("heading", { name: "3. Add sources and repositories" })).toBeFocused();
    await page.getByRole("link", { name: "Return to Chat", exact: true }).click();
    await expect(page.locator("#message")).toHaveValue("Review the requirements in my publication");
    await expect(page.getByRole("link", { name: "User guide", exact: true })).toHaveAttribute("href", "#help");
});

test("workspace has no detected WCAG AA accessibility violations in its primary views", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await login(page);
    for (const name of ["Chat", "Models", "Governance", "Help"]) {
        await page.getByRole("tab", { name, exact: true }).click();
        if (name === "Models") await page.getByRole("button", { name: /admission.oet/ }).click();
        if (name === "Governance")
            await page.getByRole("button", { name: "templates/review.oet · REVIEW_REQUESTED" }).click();
        const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
        expect(
            result.violations.map(({ id, description, nodes }) => ({
                id,
                description,
                targets: nodes.map((n) => n.target),
            })),
        ).toEqual([]);
    }
});

test("saved compilation confirms exact template and dependency revisions", async ({ page }) => {
    await login(page);
    await send(page, "compile");
    await expect(page.getByRole("heading", { name: "Compile and save OPT draft" })).toBeVisible();
    await expect(page.locator(".approval pre")).toContainText("template-revision");
    await expect(page.locator(".approval pre")).toContainText("dependency-revision");
    await expect(page.locator(".approval pre")).toContainText("openEHR-EHR-COMPOSITION.engine_fixture.v1.0.0");
    await expect(page.locator(".message.assistant")).not.toContainText("saved after your confirmation");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
});

test("provider choice is retained per conversation and connection controls explain personal accounts", async ({
    page,
}) => {
    await page.goto("/chat/");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await settings(page);
    await page.locator("#chat-provider").selectOption("claude");
    await settings(page, false);
    await page.locator("#message").fill("List sources");
    await settings(page, false);
    await page.locator("#send").click();
    await expect(page.locator("#thread")).toContainText("configured source");
    await expect(page.locator("#chat-provider")).toBeDisabled();
    await expect(page.locator("#chat-provider")).toHaveValue("claude");
    await settings(page);
    await page.getByRole("tab", { name: "AI providers", exact: true }).click();
    await expect(page.locator("#claude-connection")).toContainText("billed separately from a Claude subscription");
    await settings(page, false);
    await page.locator("#new-chat").click();
    await expect(page.locator("#chat-provider")).toBeEnabled();
    await settings(page);
    await page.locator("#chat-provider").selectOption("codex");
    await settings(page, false);
    await page.locator("#conversations button", { hasText: "List sources" }).click();
    await expect(page.locator("#chat-provider")).toHaveValue("claude");
});

test("disconnected users connect a personal Claude key before chatting", async ({ page }) => {
    let connected = false;
    await page.route("**/chat/api/session", async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        data.providers = [
            { id: "codex", name: "Codex", connected: false },
            { id: "claude", name: "Claude", connected },
        ];
        await route.fulfill({ response, json: data });
    });
    await page.route("**/chat/api/providers/claude", async (route) => {
        if (route.request().method() === "POST") {
            expect(route.request().postDataJSON().apiKey).toBe("sk-ant-browser-fixture");
            connected = true;
        } else connected = false;
        await route.fulfill({ json: { success: true } });
    });
    await page.goto("/chat/");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await settings(page);
    await page.locator("#chat-provider").selectOption("claude");
    await settings(page, false);
    await page.locator("#message").fill("List sources");
    await expect(page.locator("#send")).toBeDisabled();
    await settings(page);
    await page.getByRole("tab", { name: "AI providers", exact: true }).click();
    await page.locator("#claude-key").fill("sk-ant-browser-fixture");
    await page.locator("#connect-claude").click();
    await expect(page.locator("#claude-key")).toHaveValue("");
    await expect(page.locator("#claude-status")).toHaveText("Connected");
    await expect(page.locator("#send")).toBeEnabled();
    await page.locator("#disconnect-claude").click();
    await expect(page.locator("#claude-status")).toHaveText("Not connected");
    await expect(page.locator("#send")).toBeDisabled();
});

test("composer attachment icon opens the picker and keeps the draft editable during upload", async ({ page }) => {
    await login(page);
    await settings(page, false);
    await page.locator("#message").fill("Start my instructions");
    let releaseUpload;
    const gate = new Promise((resolve) => {
        releaseUpload = resolve;
    });
    await page.route("**/attachments", async (route) => {
        await gate;
        await route.continue();
    });
    const picker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add files and images", exact: true }).click();
    await (await picker).setFiles({ name: "notes.png", mimeType: "image/png", buffer: imagePng });
    await expect(page.locator("#attachment-list")).toContainText("Uploading");
    await expect(page.locator("#message")).toBeEnabled();
    await settings(page, false);
    await page.locator("#message").fill("Finish my instructions while the file uploads");
    await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
    releaseUpload();
    await expect(page.locator("#attachment-list")).toContainText("Image ready");
    await expect(page.locator("#message")).toHaveValue("Finish my instructions while the file uploads");
    await page.getByRole("button", { name: "Preview notes.png", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "notes.png", exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: "Preview of notes.png", exact: true })).toBeVisible();
    await expect
        .poll(() => page.locator("#attachment-preview-image").evaluate((image) => image.naturalWidth))
        .toBe(200);
    await page.getByRole("button", { name: "Close preview", exact: true }).click();
    await page.getByRole("button", { name: "Remove notes.png", exact: true }).click();
    await expect(page.locator("#attachment-list .attachment-card")).toHaveCount(0);
});

test("image cards follow sent messages, survive reload and remain available to later turns", async ({ page }) => {
    await login(page);
    await page.getByLabel("Attach files", { exact: true }).setInputFiles([
        { name: "note.png", mimeType: "image/png", buffer: imagePng },
        { name: "chart.jpg", mimeType: "image/jpeg", buffer: imageJpeg },
    ]);
    await expect(page.locator("#upload-status")).toContainText("2 files added");
    await send(page, "inspect images");
    await expect(page.locator(".message.assistant")).toContainText("Image inputs: 2");
    await expect(page.locator("#attachment-list .attachment-card")).toHaveCount(0);
    await expect(page.locator(".message.user .attachment-card")).toHaveCount(2);
    await page.reload();
    await page.getByRole("button", { name: "inspect images", exact: true }).click();
    await expect(page.locator(".message.user .attachment-card")).toHaveCount(2);
    await page.locator("#conversation-files-title").click();
    await page.getByRole("button", { name: "Remove chart.jpg", exact: true }).click();
    await expect(page.locator("#conversation-file-list .attachment-card")).toHaveCount(1);
    await send(page, "inspect images");
    await expect(page.locator(".message.assistant").last()).toContainText("Image inputs: 1");
    await expect(page.locator(".message.user").last().locator(".attachment-card")).toHaveCount(0);
});

test("files can be dropped and images pasted into the composer without losing typed instructions", async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await settings(page, false);
    await page.locator("#message").fill("Keep my clinical modelling instructions");
    await page.locator("#chat-form").evaluate((form) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(["concept,unit\nvolume,mL"], "evidence.csv", { type: "text/csv" }));
        form.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(page.locator("#attachment-list")).toContainText("Text ready");
    await page.locator("#message").evaluate((textarea, base64) => {
        const clipboardData = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
        clipboardData.items.add(new File([bytes], "pasted-note.png", { type: "image/png" }));
        textarea.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
    }, imagePng.toString("base64"));
    await expect(page.locator("#attachment-list")).toContainText("Image ready");
    await expect(page.locator("#message")).toHaveValue("Keep my clinical modelling instructions");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.getByRole("button", { name: "Add files and images", exact: true })).toBeInViewport();
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect(
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations,
    ).toEqual([]);
});

test("a malformed image reports its limitation and a later valid file still uploads", async ({ page }) => {
    await login(page);
    await page.getByLabel("Attach files", { exact: true }).setInputFiles([
        { name: "broken.png", mimeType: "image/png", buffer: Buffer.from("not an image") },
        { name: "valid.jpg", mimeType: "image/jpeg", buffer: imageJpeg },
    ]);
    await expect(page.locator("#upload-status")).toContainText("2 files added");
    await expect(page.locator("#attachment-list")).toContainText("Needs attention");
    await expect(page.locator("#attachment-list")).toContainText("Image ready");
    await expect(page.getByRole("button", { name: "Preview broken.png" })).toHaveCount(0);
    await page.getByRole("button", { name: "Remove broken.png", exact: true }).click();
    await expect(page.locator("#attachment-list .attachment-card")).toHaveCount(1);
});

test("single-click decisions pause the assistant and persist the selected answer", async ({ page }) => {
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await send(page, "choose intended use");
    const card = page.getByRole("group", { name: "What is the intended use?" });
    await expect(card).toBeVisible();
    expect(await page.locator("#thread").evaluate((node) => node.clientHeight)).toBeGreaterThan(180);
    await page.getByRole("button", { name: "Chat settings", exact: true }).click();
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toBeVisible();
    await page.getByRole("button", { name: "Close settings", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toBeHidden();
    await expect(page.locator("#activity")).toHaveAttribute("data-waiting", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect(
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations,
    ).toEqual([]);
    await card.getByRole("button", { name: "Clinical documentation", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.assistant")).toContainText("Modelling for: Clinical documentation");
    await expect(page.locator(".message.user").last()).toContainText("My choice");
    await page.reload();
    await page.getByRole("button", { name: "Toggle conversations" }).click();
    await page.getByRole("button", { name: "choose intended use", exact: true }).click();
    await expect(page.locator(".message.user").last()).toContainText("Clinical documentation");
});

test("multiple decisions support checkboxes, custom answers and skipping", async ({ page }) => {
    await login(page);
    await send(page, "choose multiple");
    let card = page.getByRole("group", { name: "What is the intended use?" });
    await card.getByRole("checkbox", { name: "Clinical documentation" }).check();
    await card.getByRole("checkbox", { name: "AKI detection/staging" }).check();
    await card.getByText("Write another answer", { exact: true }).click();
    await card.getByRole("textbox", { name: "Your own answer" }).fill("For adults only");
    await card.getByRole("button", { name: "Use selected options" }).click();
    await expect(page.locator(".message.assistant").last()).toContainText(
        "Clinical documentation; AKI detection/staging; For adults only",
    );
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await send(page, "choose intended use");
    card = page.getByRole("group", { name: "What is the intended use?" });
    await card.getByRole("button", { name: "Skip question" }).click();
    await expect(page.locator(".message.assistant").last()).toContainText("The question was skipped");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await send(page, "choose intended use");
    card = page.getByRole("group", { name: "What is the intended use?" });
    await card.getByText("Write another answer", { exact: true }).click();
    await card.getByRole("textbox", { name: "Your own answer" }).fill("Education");
    await card.getByRole("button", { name: "Use my answer" }).click();
    await expect(page.locator(".message.assistant").last()).toContainText("Modelling for: Education");
});

test("two PDFs and an Excel workbook upload together and reach the modelling tools", async ({ page }) => {
    const { sourcePdf } = await import("./fixtures/pdf.mjs");
    const XLSX = await import("xlsx");
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Requirement"], ["Urine volume"]]), "Evidence");
    await login(page);
    await page.getByLabel("Attach files", { exact: true }).setInputFiles([
        { name: "publication.pdf", mimeType: "application/pdf", buffer: sourcePdf() },
        {
            name: "guidance.PDF",
            mimeType: "application/pdf",
            buffer: Buffer.concat([Buffer.from("\ufeff"), sourcePdf()]),
        },
        {
            name: "requirements.xlsx",
            mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
        },
    ]);
    await expect(page.locator("#upload-status")).toContainText("3 files added");
    await expect(page.locator("#attachment-list .attachment-card")).toHaveCount(3);
    await expect(page.locator("#attachment-list")).not.toContainText("Needs attention");
    await send(page, "inspect sources");
    await expect(page.locator(".message.assistant")).toContainText(
        "publication.pdf: [Page 1] Renal publication evidence",
    );
    await expect(page.locator(".message.assistant")).toContainText("guidance.PDF: [Page 1] Renal publication evidence");
    await expect(page.locator(".message.assistant")).toContainText("Urine volume");
});

test("empty and non-JSON upload failures show actionable messages and preserve the draft", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Keep these clinical modelling instructions");
    const cases = [
        { status: 408, body: "", expected: "The upload timed out" },
        { status: 413, body: "<html>Too large</html>", expected: "The server rejected the file size" },
        { status: 502, body: "", expected: "The server connection was interrupted" },
        { status: 504, body: "Gateway Timeout", expected: "The server took too long" },
        { status: 201, body: "", expected: "The upload response was incomplete" },
    ];
    let currentCase;
    await page.route("**/api/conversations/*/attachments", (route) => route.fulfill(currentCase));
    for (const { expected, ...response } of cases) {
        currentCase = response;
        await page.getByLabel("Attach files", { exact: true }).setInputFiles({
            name: "publication.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.alloc(Math.floor(5.8 * 1024 * 1024)),
        });
        await expect(page.locator("#upload-status")).toContainText("Some files need attention");
        await expect(page.locator("#attachment-list")).toContainText(expected);
        await expect(page.locator("#attachment-list")).not.toContainText("JSON");
        await expect(page.locator("#message")).toHaveValue("Keep these clinical modelling instructions");
    }
    await page.unroute("**/api/conversations/*/attachments");
    const { sourcePdf } = await import("./fixtures/pdf.mjs");
    await page.getByLabel("Attach files", { exact: true }).setInputFiles({
        name: "publication.pdf",
        mimeType: "application/pdf",
        buffer: sourcePdf(Math.floor(5.8 * 1024 * 1024)),
    });
    await expect(page.locator("#upload-status")).toContainText("1 file added");
    await expect(page.locator("#attachment-list")).toContainText("Text ready");
});

test("signed-out users have a visible header sign-in on every workspace view and after logout", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/#help-files");
    const signIn = page.getByRole("link", { name: "Sign in", exact: true });
    for (const name of ["Help", "Models", "Governance", "Chat"]) {
        await page.getByRole("tab", { name, exact: true }).click();
        await expect(signIn).toBeInViewport();
        if (name !== "Help")
            expect(await page.locator("body").innerText()).not.toMatch(/Sign in to|Sign in for|Sign in and/);
        await expect(page.getByRole("link", { name: /sign in/i })).toHaveCount(1);
    }
    await signIn.click();
    await expect(signIn).toBeHidden();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(signIn).toBeInViewport();
});

test("expired sessions reveal header sign-in and preserve unsent instructions", async ({ page }) => {
    await login(page);
    await settings(page, false);
    await page.locator("#message").fill("Keep this modelling request");
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: true,
                authenticated: false,
                reviewEnabled: true,
                identityEnabled: false,
                oidcEnabled: true,
                providers: [],
            },
        }),
    );
    await page.route("**/chat/api/conversations", (route) =>
        route.fulfill({ status: 401, json: { error: "Sign in to continue." } }),
    );
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeInViewport();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeHidden();
    await expect(page.locator("#message")).toHaveValue("Keep this modelling request");
    await expect(page.locator("#message")).toBeDisabled();
});

test("header sign-in reveals native sign-in from another workspace tab", async ({ page }) => {
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: true,
                authenticated: false,
                identityEnabled: true,
                identitySetupRequired: false,
                oidcEnabled: false,
                providers: [],
            },
        }),
    );
    await page.goto("/chat/#help");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page.locator("#local-login")).toBeVisible();
    await expect(page.locator("#local-username")).toBeFocused();
});

test("chat projects group new and existing conversations and removal preserves their messages", async ({ page }) => {
    await login(page);
    await send(page, "Existing renal conversation");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await settings(page, false);
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    let dialog = page.getByRole("dialog", { name: "Create chat project" });
    await dialog.getByLabel("Project name").fill("Kidney care");
    await dialog.getByRole("button", { name: "Create project", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("#chat-project-context")).toContainText("Kidney care");
    await send(page, "Plan a kidney template");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    let group = page.locator(".chat-project").filter({ has: page.locator("summary", { hasText: "Kidney care" }) });
    await expect(group.getByRole("button", { name: "Plan a kidney template", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Move Existing renal conversation to a project", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Move conversation" });
    await dialog.getByLabel("Chat project").selectOption({ label: "Kidney care" });
    await expect(dialog.getByLabel("Also move saved repository files into the project folder")).not.toBeChecked();
    expect(
        await dialog
            .getByLabel("Also move saved repository files into the project folder")
            .evaluate((e) => e.getBoundingClientRect().width),
    ).toBeLessThan(32);
    await dialog.getByRole("button", { name: "Move chat", exact: true }).click();
    await expect(group.locator(".conversation-row")).toHaveCount(2);
    await group.getByRole("button", { name: "Settings for Kidney care", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Project settings" });
    await dialog.getByLabel("Project name").fill("Renal care");
    await dialog.getByRole("button", { name: "Save project", exact: true }).click();
    await expect(page.locator("#chat-project-context")).toContainText("Renal care");
    await page.reload();
    group = page.locator(".chat-project");
    await expect(group.locator("summary")).toHaveText("Renal care (2)");
    await expect(group.getByRole("button", { name: "Existing renal conversation", exact: true })).toBeHidden();
    await group.locator("summary").click();
    await group.getByRole("button", { name: "Existing renal conversation", exact: true }).click();
    await expect(page.locator(".message.user")).toContainText("Existing renal conversation");
    const deleteChat = group.getByRole("button", { name: "Delete Plan a kidney template", exact: true });
    await expect(deleteChat).toHaveCSS("opacity", "1");
    page.once("dialog", (dialog) => dialog.dismiss());
    await deleteChat.click();
    await expect(group.locator(".conversation-row")).toHaveCount(2);
    page.once("dialog", (dialog) => dialog.accept());
    await deleteChat.click();
    await expect(group.locator(".conversation-row")).toHaveCount(1);
    page.once("dialog", (dialog) => dialog.accept());
    await group.getByRole("button", { name: "Delete project Renal care", exact: true }).click();
    await expect(page.locator(".chat-project")).toHaveCount(0);
    await expect(page.locator(".conversation-row")).toHaveCount(1);
    await expect(page.locator(".message.user")).toContainText("Existing renal conversation");
});

test("chat projects are usable with keyboard navigation on phones", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await page.getByRole("button", { name: "Toggle conversations", exact: true }).click();
    await settings(page, false);
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create chat project" });
    await expect(dialog.getByLabel("Project name")).toBeFocused();
    await dialog.getByLabel("Project name").fill("Kidney care");
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect(
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations,
    ).toEqual([]);
    await dialog.getByLabel("Project name").press("Enter");
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Toggle conversations", exact: true }).click();
    await page.getByRole("button", { name: "New chat in Kidney care", exact: true }).click();
    await expect(page.locator("#message")).toBeFocused();
    await expect(page.locator("#chat-project-context")).toContainText("Kidney care");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Copilot setup stays in Help and only administrators can reveal the connection key", async ({ page }) => {
    await page.goto("/chat/#help-copilot");
    await expect(page.getByRole("heading", { name: "Connect Microsoft Copilot Studio", exact: true })).toBeVisible();
    await expect(page.getByLabel("Server address", { exact: true })).toHaveValue("http://127.0.0.1:8359/mcp");
    await expect(page.getByRole("button", { name: "Get connection key" })).toBeHidden();
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                authenticated: true,
                enabled: false,
                identityEnabled: true,
                user: { name: "Owner", roles: ["modelling-administrator"] },
                csrf: "fixture",
                mcpConnection: { url: "https://models.example/mcp", header: "X-Workspace-Key" },
            },
        }),
    );
    await page.route("**/chat/api/identity/users", (route) =>
        route.fulfill({ json: { users: [], serviceAccounts: [], audit: { events: [] } } }),
    );
    await page.route("**/chat/api/identity/mcp-connection", (route) => {
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["x-csrf-token"]).toBe("fixture");
        return route.fulfill({ json: { key: "synthetic-workspace-key" } });
    });
    await page.reload();
    await expect(page.getByLabel("API key header", { exact: true })).toHaveValue("X-Workspace-Key");
    await page.getByRole("button", { name: "Get connection key" }).click();
    const key = page.getByLabel("Workspace connection key", { exact: true });
    await expect(key).toHaveValue("synthetic-workspace-key");
    await expect(key).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Hide key", exact: true }).click();
    await expect(key).toHaveValue("");
    await expect(key).toBeHidden();
    await page.getByRole("button", { name: "Get connection key" }).click();
    await expect(key).toHaveValue("synthetic-workspace-key");
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    await expect(key).toHaveValue("");
});

test("project repository folders and saved destinations survive new chats and reloads", async ({ page }) => {
    await login(page);
    await addRepository(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Repository folder", { exact: true }).fill("AKI");
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await expect(page.locator("#save-destination-status")).toContainText("AKI/");
    const repository = await page.getByLabel("Save artifacts to").inputValue();
    await settings(page, false);
    await page.locator("#new-chat").click();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(repository);
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("AKI");
    await send(page, "inspect repository");
    await expect(page.locator(".message.assistant")).toContainText("Personal save available");
    await page.reload();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(repository);
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("AKI");
    await settings(page, false);
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create chat project" });
    await dialog.getByLabel("Project name", { exact: true }).fill("Renal care");
    await dialog.getByLabel("Use separate openEHR and FHIR folders beneath this project root").uncheck();
    await expect(dialog.getByLabel("Default repository", { exact: true })).toHaveValue(repository);
    await dialog.getByRole("button", { name: "Create project", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("Renal-care");
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Repository folder", { exact: true }).fill("Renal/Reviewed");
    await expect(page.getByRole("button", { name: "Send message", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await settings(page, false);
    await page.locator("#new-chat").click();
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("Renal/Reviewed");
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Repository folder", { exact: true }).fill("Temporary");
    await page.getByRole("button", { name: "Use project folder", exact: true }).click();
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("Renal/Reviewed");
    await settings(page, false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Chat settings", exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("chat waits for saved destination metadata before allowing a new conversation", async ({ page }) => {
    let release;
    const pending = new Promise((resolve) => (release = resolve));
    await page.route("**/api/conversations", async (route) => {
        if (route.request().method() === "GET") await pending;
        await route.continue();
    });
    await login(page);
    await expect(page.locator("#new-chat")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Add files and images", exact: true })).toBeDisabled();
    release();
    await expect(page.locator("#new-chat")).toBeEnabled();
});

test("settings gear opens an accessible overlay and leaves the composer unobstructed when closed", async ({ page }) => {
    await login(page);
    for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        const gear = page.getByRole("button", { name: "Chat settings", exact: true });
        await expect(gear).toBeInViewport();
        await expect(page.getByLabel("Save artifacts to")).toBeHidden();
        const before = await page.locator("#message").boundingBox();
        await gear.click();
        const overlay = page.getByRole("dialog", { name: "Workspace settings", exact: true });
        await expect(overlay).toBeVisible();
        await page.getByRole("tab", { name: "AI providers", exact: true }).click();
        await expect(overlay.getByLabel("Save artifacts to")).toBeHidden();
        await expect(overlay.locator("#provider-settings > summary")).toBeVisible();
        await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
        await expect(overlay.getByLabel("Save artifacts to")).toBeVisible();
        await expect(overlay.locator("#provider-settings > summary")).toBeHidden();
        await expect(overlay.locator("#personal-settings > summary")).toBeVisible();
        expect(await overlay.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        await page.keyboard.press("Escape");
        await expect(overlay).toBeHidden();
        await expect(gear).toBeFocused();
        expect(await page.locator("#message").boundingBox()).toEqual(before);
    }
});

test("moving a chat previews artefact paths, requires confirmation and adopts the project destination", async ({
    page,
}) => {
    await login(page);
    await addRepository(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Repository folder", { exact: true }).fill("Old");
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    await expect(page.locator("#save-destination-status")).toContainText("Old/");
    await send(page, "Move my renal models");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    let dialog = page.getByRole("dialog", { name: "Create chat project" });
    await dialog.getByLabel("Project name").fill("AKI");
    await dialog.getByRole("button", { name: "Create project", exact: true }).click();
    await expect(dialog).toBeHidden();
    let commits = 0;
    await page.route("**/move-preview", async (route) => {
        const response = await route.fetch(),
            data = await response.json();
        // The service's remote transaction is covered separately. Exercise the
        // actual confirmation UI with a synthetic file list and real chat storage.
        await route.fulfill({
            response,
            json: {
                ...data,
                moves: [
                    { from: "Old/model.adl", to: "AKI/archetypes/model.adl" },
                    { from: "Old/model.oet", to: "AKI/templates/oet/model.oet" },
                ],
            },
        });
    });
    await page.route("**/move", async (route) => {
        commits++;
        await route.continue();
    });
    await page.getByRole("button", { name: "Move Move my renal models to a project", exact: true }).click();
    dialog = page.getByRole("dialog", { name: "Move conversation" });
    await dialog.getByLabel("Chat project").selectOption({ label: "AKI" });
    await dialog.getByLabel("Also move saved repository files into the project folder").check();
    await dialog.getByRole("button", { name: "Move chat", exact: true }).click();
    await expect(dialog.locator("#move-chat-preview")).toContainText("AKI/templates/oet/model.oet");
    expect(commits).toBe(0);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(commits).toBe(0);
    await page.getByRole("button", { name: "Move Move my renal models to a project", exact: true }).click();
    await dialog.getByLabel("Chat project").selectOption({ label: "AKI" });
    await dialog.getByLabel("Also move saved repository files into the project folder").check();
    await dialog.getByRole("button", { name: "Move chat", exact: true }).click();
    await dialog.getByRole("button", { name: "Move chat and artefacts", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(commits).toBe(1);
    await page.getByRole("button", { name: "Move my renal models", exact: true }).click();
    await settings(page);
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("AKI");
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(/^[a-f0-9-]{36}$/);
});

test("saved artefacts expose current paths and exact-version links after reload and moves", async ({
    page,
    context,
}) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await login(page);
    await addRepository(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    const repository = await page.getByLabel("Save artifacts to").inputValue();
    await send(page, "Link my saved files");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    let path = "AKI/data/json/terminology/codes.json",
        commit = "a".repeat(40);
    await page.route(/\/api\/conversations\/[a-f0-9-]{36}$/, async (route) => {
        const response = await route.fetch(),
            data = await response.json();
        await route.fulfill({
            response,
            json: {
                ...data,
                artifacts: [
                    {
                        repository,
                        path,
                        folder: "AKI",
                        commit,
                        destination: {
                            kind: "github",
                            url: "https://github.com/example/personal-models",
                            branch: "main",
                        },
                    },
                ],
            },
        });
    });
    await page.reload();
    await page.getByRole("button", { name: "Link my saved files", exact: true }).click();
    const files = page.locator("#conversation-artifacts");
    await files.locator("summary").click();
    await expect(files.getByRole("link", { name: "Version history", exact: true })).toHaveAttribute(
        "href",
        /\/commits\/main\//,
    );
    await expect(files).toContainText(path);
    await expect(files.getByRole("link", { name: "Open file", exact: true })).toHaveAttribute(
        "href",
        "https://github.com/example/personal-models/blob/main/" + path,
    );
    await expect(files.getByRole("link", { name: "Saved version", exact: true })).toHaveAttribute(
        "href",
        "https://github.com/example/personal-models/blob/" + commit + "/" + path,
    );
    await files.getByRole("button", { name: "Copy path", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(path);
    await files.getByRole("button", { name: "Copy version link", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        "https://github.com/example/personal-models/blob/" + commit + "/" + path,
    );
    await page.route("**/api/connections", (route) =>
        route.fulfill({ json: { personal: [], enterprise: [], enterpriseUnavailable: false } }),
    );
    await page.reload();
    await page.getByRole("button", { name: "Link my saved files", exact: true }).click();
    await files.locator("summary").click();
    await expect(files.getByRole("link", { name: "Open file", exact: true })).toHaveAttribute(
        "href",
        "https://github.com/example/personal-models/blob/main/" + path,
    );
    path = "Renal/data/json/terminology/codes.json";
    commit = "b".repeat(40);
    await page.getByRole("button", { name: "Link my saved files", exact: true }).click();
    await expect(files).toContainText(path);
    await expect(files.getByRole("link", { name: "Saved version", exact: true })).toHaveAttribute(
        "href",
        "https://github.com/example/personal-models/blob/" + commit + "/" + path,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Toggle conversations", exact: true }).click();
    await page.locator("#new-chat").click();
    await expect(files).toBeHidden();
});

test("AQL workspace configures a private CDR, validates, runs and displays safe results", async ({ page }) => {
    await page.goto("/chat/auth/login");
    await page.getByRole("tab", { name: "AQL workspace" }).click();
    await page.getByRole("button", { name: "Manage connections" }).click();
    await page.getByRole("button", { name: "Add CDR connection" }).click();
    await page.locator("#cdr-name").fill("Development CDR");
    await page.locator("#cdr-baseUrl").fill("https://cdr.example");
    await page.locator("#cdr-auth").selectOption("bearer");
    await page.locator("#cdr-token").fill("fixture-private-token");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.locator("#cdr-form")).toBeHidden();
    await page.locator("#cdr-connection-list").getByRole("button", { name: "Test", exact: true }).click();
    await expect(page.locator("#cdr-settings-status")).toContainText("Connection ready");
    await expect(page.locator("#cdr-token")).toHaveValue("");
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.locator("#aql-editor").fill("SELECT e/ehr_id/value FROM EHR e LIMIT 10");
    await page.getByRole("button", { name: "Validate", exact: true }).click();
    await expect(page.locator("#aql-findings")).toContainText("PASS");
    await page.getByRole("button", { name: "Run query", exact: true }).click();
    await expect(page.locator("#aql-result-summary")).toContainText("1 rows");
    await expect(page.locator("#aql-result-body")).toContainText("<img src=x");
    expect(await page.evaluate(() => window.__cdrInjected)).toBeUndefined();
    await page.locator("#aql-result-view").selectOption("json");
    await expect(page.locator("#aql-result-body pre")).toContainText('"columns"');
    await page.locator("#aql-save-name").fill("Example query");
    await page.getByRole("button", { name: "Save query", exact: true }).click();
    await expect(page.locator("#aql-saved-list")).toContainText("Example query");
    await expect(page.locator("#aql-history-list")).toContainText("SUCCEEDED");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "/tmp/aql-workspace-mobile.png", fullPage: true });
});

test("AQL cancellation and model paths remain separate from chat", async ({ page }) => {
    await page.goto("/chat/auth/login");
    await page.getByRole("tab", { name: "AQL workspace" }).click();
    await page.getByRole("button", { name: "Manage connections" }).click();
    await page.getByRole("button", { name: "Add CDR connection" }).click();
    await page.locator("#cdr-name").fill("Sandbox");
    await page.locator("#cdr-baseUrl").fill("https://cdr.example");
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.locator("#cdr-form")).toBeHidden();
    await page.getByRole("button", { name: "Close settings" }).click();
    await page.locator("#aql-editor").fill("SELECT e FROM EHR e WHERE e/name/value = 'slow'");
    await page.getByRole("button", { name: "Run query", exact: true }).click();
    await expect(page.locator("#aql-progress")).toBeVisible();
    await page.getByRole("button", { name: "Cancel query", exact: true }).click();
    await expect(page.locator("#aql-notice")).toContainText("Query cancelled");
    await expect(page.locator("#aql-results")).toBeHidden();
    await page.locator("#aql-model-section summary").click();
    await page
        .locator("#aql-files")
        .setInputFiles({ name: "fixture.opt.xml", mimeType: "application/xml", buffer: Buffer.from("<template/>") });
    await page.getByRole("button", { name: "Inspect paths", exact: true }).click();
    await expect(page.locator("#aql-use-template")).toBeChecked();
    await page.locator("#aql-paths").getByRole("checkbox").nth(1).check();
    await page.getByRole("button", { name: "Generate query from selected paths" }).click();
    await expect(page.locator("#aql-editor")).toContainText("SELECT");
    await expect(page.locator("#aql-editor")).toHaveValue(/content\[at0001\]/);
    await page.getByRole("button", { name: "Validate", exact: true }).click();
    await expect(page.locator("#aql-findings")).toContainText("selected-template paths");
    await page.screenshot({ path: "/tmp/aql-workspace-desktop.png", fullPage: true });
});

test("AQL loads a package, clears selections and drafts directly in its sole query editor without leaking results", async ({
    page,
}) => {
    const ref = "a".repeat(40),
        path = "AKI/templates/oet/aki.oet";
    let compiled = false;
    await page.route("**/chat/api/cdr/connections", (route) =>
        route.fulfill({ json: { items: [{ id: "synthetic-cdr", name: "Synthetic CDR", enabled: true }] } }),
    );
    await page.route("**/chat/api/cdr/execute", (route) => {
        expect(route.request().postDataJSON().parameters).toEqual({ ehr: "synthetic-private-parameter" });
        const result = { columns: [{ name: "patient" }], rows: [["synthetic-private-result"]] };
        return route.fulfill({
            json: { ...result, json: result, raw: JSON.stringify(result), count: 1, duration_ms: 10, has_more: false },
        });
    });
    await page.route("**/chat/api/aql-repository/list", (route) =>
        route.fulfill({
            json: {
                ref,
                items: [
                    { path: "AKI/archetypes/encounter.adl", type: "blob", ref },
                    { path, type: "blob", ref },
                ],
            },
        }),
    );
    await page.route("**/chat/api/aql-repository/package", (route) => {
        expect(route.request().postDataJSON()).toMatchObject({ path, ref });
        return route.fulfill({
            json: {
                exists: true,
                path,
                ref,
                content: "<template/>",
                dependencySource: "verified_manifest",
                dependencies: [{ identifier: "openEHR-EHR-COMPOSITION.encounter.v1", content: "exact fixture ADL" }],
            },
        });
    });
    await page.route("**/chat/api/cdr/compile", (route) => {
        expect(route.request().postDataJSON().dependencies).toEqual([
            { identifier: "openEHR-EHR-COMPOSITION.encounter.v1", content: "exact fixture ADL" },
        ]);
        compiled = true;
        return route.fulfill({ json: { valid: true, output: { format: "opt14_xml", content: "<compiled/>" } } });
    });
    await login(page);
    await addRepository(page);
    await settings(page, false);
    await page.getByRole("tab", { name: "AQL workspace" }).click();
    await page.locator("#aql-model-section summary").click();
    await expect(page.locator("#aql-source option").filter({ hasText: "My models" })).toHaveCount(1);
    await page.locator("#aql-source").selectOption({ label: "My models" });
    await page.getByRole("button", { name: "Load source", exact: true }).click();
    await expect(page.locator("#aql-model option:checked")).toHaveText(path);
    await page.getByRole("button", { name: "Inspect paths", exact: true }).click();
    await expect(page.locator("#aql-model-status")).toContainText("1 archetypes loaded · package hashes verified");
    await page.locator("#aql-paths").getByRole("checkbox").nth(1).check();
    await expect(page.locator("#aql-paths")).toContainText("1 selected");
    await page.locator("#aql-path-filter").fill("no-match");
    await page.getByRole("button", { name: "Clear selection", exact: true }).click();
    await page.locator("#aql-path-filter").fill("");
    await expect(page.locator("#aql-paths input:checked")).toHaveCount(0);
    await expect(page.locator("#aql-paths")).toContainText("0 selected");
    await expect(page.locator("#aql-generate")).toBeDisabled();
    expect(compiled).toBe(true);
    await page.locator("#aql-editor").fill("SELECT m/ FROM COMPOSITION m");
    await page.locator("#aql-editor").evaluate((node) => {
        node.focus();
        node.setSelectionRange(9, 9);
    });
    await page.locator("#aql-editor").press("Control+Space");
    await expect(page.getByRole("option", { name: "m/content[at0001]", exact: true })).toBeVisible();
    await page.locator("#aql-editor").press("Enter");
    await expect(page.locator("#aql-editor")).toHaveValue("SELECT m/content[at0001] FROM COMPOSITION m");
    await expect(page.locator("#aql-suggestions")).toBeHidden();
    await page.locator("#aql-editor").fill("SELECT m/missing FROM COMPOSITION m");
    await page.locator("#aql-editor").evaluate((node) => node.setSelectionRange(16, 16));
    await page.locator("#aql-editor").press("Control+Space");
    await expect(page.locator("#aql-suggestions")).toBeHidden();
    await page.locator("#aql-connection").selectOption("synthetic-cdr");
    await page
        .locator("#aql-editor")
        .fill("SELECT m/name/value FROM COMPOSITION m WHERE m/name/value = 'synthetic-private-literal'");
    await page.getByText("Parameters and pagination", { exact: true }).click();
    await page.locator("#aql-parameters").fill('{"ehr":"synthetic-private-parameter"}');
    await page.getByRole("button", { name: "Run query", exact: true }).click();
    await expect(page.locator("#aql-result-body")).toContainText("synthetic-private-result");
    await page.locator("#aql-intent").fill("Return body weight and laboratory results");
    const drafting = page.waitForRequest("**/chat/api/aql-draft");
    await page.getByRole("button", { name: "Ask assistant to write AQL" }).click();
    const payload = (await drafting).postData();
    expect(payload).not.toContain("synthetic-private-");
    expect(JSON.parse(payload).intent).toBe("Return body weight and laboratory results");
    await expect(page.locator("#panel-aql")).toBeVisible();
    await expect(page.locator("#aql-editor")).toHaveValue(/SELECT m\/content\[at0001\]/);
    await expect(page.locator("#aql-notice")).toContainText("Draft placed in the AQL query box");
    await expect(page.locator("#message")).not.toHaveValue(/synthetic-private-/);
    expect(browserErrors).toEqual([]);
});

test("repository settings show a specific write refusal and preserve selection while access is repaired", async ({
    page,
}) => {
    let blocked = true;
    await page.route("**/chat/api/connections", async (route) => {
        if (route.request().method() === "POST") {
            blocked = false;
            return route.continue();
        }
        const response = await route.fetch();
        const data = await response.json();
        if (blocked)
            for (const item of data.personal)
                if (item.kind === "github")
                    item.lastWriteError = {
                        code: "GITHUB_CONTENTS_WRITE_REQUIRED",
                        message: "GitHub refused this token. Grant Contents: Read and write, then Save connection.",
                    };
        await route.fulfill({ response, json: data });
    });
    await login(page);
    await addRepository(page);
    blocked = true;
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    const selected = await page.getByLabel("Save artifacts to").inputValue();
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await expect(page.locator("#connection-list")).toContainText("Contents: Read and write");
    await page.getByRole("button", { name: "Update access for My models", exact: true }).click();
    await page.getByRole("button", { name: "Save connection", exact: true }).click();
    await expect(page.locator("#connection-list")).not.toContainText("Last save failed");
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(selected);
});

test("template package confirmation lists every dependency and escapes source contents", async ({ page }) => {
    await login(page);
    let finish;
    const pending = new Promise((resolve) => {
        finish = resolve;
    });
    await page.route("**/chat/api/conversations/*", async (route) => {
        if (route.request().method() === "GET") await pending;
        await route.fallback();
    });
    await page.route("**/chat/api/conversations/*/messages", async (route) =>
        route.fulfill({
            contentType: "text/event-stream",
            body:
                "data: " +
                JSON.stringify({
                    type: "approval",
                    id: "package-review",
                    expiresAt: new Date(Date.now() + 900000).toISOString(),
                    tool: "personal_repository_save",
                    arguments: {
                        path: "AKI/templates/oet/renal.oet",
                        package: {
                            files: [
                                { path: "AKI/templates/oet/renal.oet", changed: true, content: "<template/>" },
                                {
                                    path: "AKI/archetypes/openEHR-EHR-COMPOSITION.encounter.v1.adl",
                                    changed: false,
                                    content: "<script>window.packageInjected=true</script>",
                                },
                                {
                                    path: "AKI/data/json/template-packages/renal.oet.json",
                                    changed: true,
                                    content: "{}",
                                },
                            ],
                        },
                    },
                }) +
                "\n\ndata: " +
                JSON.stringify({ type: "done" }) +
                "\n\n",
        }),
    );
    await send(page, "Save the complete template package");
    await expect(page.locator(".approval-deadline")).toContainText("No files are saved until you confirm.");
    await expect(page.locator(".package-files li")).toHaveCount(3);
    await expect(page.locator(".package-files")).toContainText("COMPOSITION.encounter.v1.adl · already present");
    await expect(page.locator(".approval pre")).toContainText("<script>");
    expect(await page.evaluate(() => window.packageInjected)).toBeUndefined();
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toBeVisible();
    finish();
});

test("reload reconnects to pending confirmation without repeating the write", async ({ page }) => {
    await login(page);
    await send(page, "save");
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toBeVisible();
    await page.reload();
    await page
        .getByRole("navigation", { name: "Your conversations" })
        .getByRole("button", { name: "save", exact: true })
        .click();
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toBeVisible();
    await expect(page.locator("#chat-form")).toHaveAttribute("aria-busy", "true");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator(".message.assistant")).toContainText("saved after your confirmation");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.user")).toHaveCount(1);
});

test("stopped response retains progress through the ordinary composer without a resume control", async ({ page }) => {
    await login(page);
    await send(page, "wait");
    await page.getByRole("button", { name: "Stop response", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Continue from saved progress", exact: true })).toHaveCount(0);
    await send(page, "Continue the unfinished task using retained drafts.");
    await expect(page.locator(".message.assistant").last()).toContainText("default");
    await expect(page.locator(".message.user").last()).toContainText("retained drafts");
});

test("independent review selection reaches the task API and resets after the accepted message", async ({ page }) => {
    await login(page);
    await settings(page);
    await page.getByRole("tab", { name: "Task context", exact: true }).click();
    await page.getByLabel("Context for next message").selectOption("independent");
    await settings(page, false);
    const request = page.waitForRequest(
        (request) => request.method() === "POST" && request.url().endsWith("/messages"),
    );
    await send(page, "Review this template independently");
    expect((await request).postDataJSON().sessionMode).toBe("independent");
    await expect(page.locator(".message.assistant").last()).toContainText("default");
    await expect(page.getByLabel("Context for next message")).toHaveValue("auto");
    expect(browserErrors).toEqual([]);
});

test("session renewal follows user activity rather than an idle open tab", async ({ page }) => {
    await page.clock.install();
    await login(page);
    const expectedCsrf = (await (await page.request.get("/chat/api/session")).json()).csrf;
    let renewals = 0;
    await page.route("**/chat/auth/keepalive", async (route) => {
        renewals++;
        expect(route.request().method()).toBe("POST");
        expect(route.request().headers()["x-csrf-token"]).toBe(expectedCsrf);
        await route.fulfill({ json: { expires: Date.now() + 3600000 } });
    });
    await page.locator("#message").fill("Unsent work");
    await page.clock.fastForward(60000);
    await expect.poll(() => renewals).toBe(1);
    await page.clock.fastForward(180000);
    expect(renewals).toBe(1);
    await page.locator("#message").fill("Still working");
    await page.clock.fastForward(60000);
    await expect.poll(() => renewals).toBe(2);
    await expect(page.locator("#message")).toHaveValue("Still working");
});

test("native sign-in exposes signup, failure counts and email-free recovery on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                authenticated: false,
                enabled: true,
                identityEnabled: true,
                identitySetupRequired: false,
                signupEnabled: true,
                oidcEnabled: false,
                providers: [],
            },
        }),
    );
    await page.route("**/chat/auth/local", (route) =>
        route.fulfill({
            status: 401,
            json: {
                error: "Sign-in failed. 1 of 5 attempts used; 4 attempts remain. Check your username, password and authenticator code, or use account recovery.",
                login: { failedAttempts: 1, remainingAttempts: 4, locked: false },
            },
        }),
    );
    await page.route("**/chat/auth/recovery-code", async (route) => {
        expect(route.request().postDataJSON().username).toBe("member");
        await route.fulfill({
            json: {
                mfaSetupRequired: true,
                csrf: "synthetic",
                totpSecret: "SYNTHETIC",
                otpAuthUrl: "otpauth://totp/synthetic",
            },
        });
    });
    await page.goto("/chat/#chat");
    await expect(page.locator("#account-dialog")).toBeHidden();
    await page.locator("#sign-in").click();
    await expect(page.locator("#show-signup")).toBeVisible();
    await page.locator("#show-signup").click();
    await expect(page.locator("#signup-form")).toBeVisible();
    await page.locator("#back-to-signin").click();
    await page.locator("#local-username").fill("member");
    await page.locator("#local-password").fill("incorrect-password");
    await page.locator("#local-login button[type=submit]").click();
    await expect(page.locator("#identity-auth-notice")).toContainText("4 attempts remain");
    await page.locator("#show-code-recovery").click();
    await expect(page.locator("#code-recovery-username")).toHaveValue("member");
    await page.locator("#code-recovery-code").fill("saved-synthetic-code");
    await page.locator("#code-recovery-password").fill("A-new-password-2026!");
    await page.locator("#code-recovery-form button[type=submit]").click();
    await expect(page.locator("#mfa-enrollment")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const failedImage of [false, true]) {
    test(`authenticator enrollment offers a private QR and manual fallback (image failure: ${failedImage})`, async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.route("**/chat/api/session", (route) =>
            route.fulfill({
                json: {
                    authenticated: false,
                    enabled: true,
                    identityEnabled: true,
                    mfaSetupRequired: true,
                    csrf: "synthetic-csrf",
                    totpSecret: "JBSWY3DPEHPK3PXP",
                    otpAuthUrl: "otpauth://totp/test?secret=JBSWY3DPEHPK3PXP",
                    providers: [],
                },
            }),
        );
        await page.route("**/chat/auth/mfa-qr", (route) => {
            expect(new URL(route.request().url()).search).toBe("");
            return failedImage
                ? route.fulfill({ status: 503, body: "Unavailable" })
                : route.fulfill({ contentType: "image/png", body: imagePng });
        });
        await page.route("**/chat/auth/mfa", (route) => {
            expect(route.request().postDataJSON()).toEqual({ code: "123456" });
            return route.fulfill({ json: { csrf: "next-csrf", recoveryCodes: ["synthetic-recovery"] } });
        });
        await page.goto("/chat/");
        await expect(page.locator("#mfa-enrollment")).toBeVisible();
        if (failedImage) {
            await expect(page.locator("#mfa-qr-error")).toBeVisible();
            await expect(page.locator("#mfa-qr")).toBeHidden();
        } else {
            await expect(page.locator("#mfa-qr")).toBeVisible();
            await expect.poll(() => page.locator("#mfa-qr").evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
            await expect(page.locator("#totp-secret")).toBeHidden();
            await page.locator("#mfa-manual summary").click();
        }
        await expect(page.locator("#totp-secret")).toHaveText("JBSWY3DPEHPK3PXP");
        await expect(page.locator("#totp-secret")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (!failedImage) {
            await page.locator("#close-account-dialog").click();
            await expect(page.locator("#mfa-qr")).not.toHaveAttribute("src");
            await page.locator("#sign-in").click();
            await expect(page.locator("#mfa-qr")).toBeVisible();
        }
        await page.locator("#mfa-code").fill("123456");
        await page.evaluate(async () => {
            const detail = await (await fetch("/chat/api/session")).json();
            document.dispatchEvent(new CustomEvent("workspace:session", { detail }));
        });
        await expect(page.locator("#mfa-code")).toHaveValue("123456");
        await page.locator("#mfa-form button").click();
        await expect(page.locator("#recovery-codes")).toBeVisible();
        await expect(page.locator("#mfa-qr")).not.toHaveAttribute("src");
        await expect(page.locator("#otp-auth-link")).not.toHaveAttribute("href");
        await expect(page.locator("#totp-secret")).toBeEmpty();
    });
}

test("account overlay keeps the workspace clear and offers owner setup without leaving the current tab", async ({
    page,
}) => {
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                authenticated: false,
                enabled: true,
                identityEnabled: true,
                identitySetupRequired: true,
                signupEnabled: false,
                oidcEnabled: false,
                providers: [],
            },
        }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/#help");
    await expect(page.locator("#account-dialog")).toBeHidden();
    await expect(page.locator("#owner-bootstrap")).toBeHidden();
    await page.locator("#sign-in").click();
    await expect(page.getByRole("dialog", { name: "Welcome to your workspace", exact: true })).toBeVisible();
    await expect(page.locator("#oidc-login")).toBeHidden();
    await expect(page.locator("#signup-prompt")).toBeHidden();
    await page.locator("#show-owner-setup").click();
    await expect(page.locator("#owner-bootstrap")).toBeVisible();
    await expect(page.locator("#oidc-login")).toBeHidden();
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    const accessibility = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
    expect(accessibility.violations).toEqual([]);
    await page.locator("#bootstrap-password").fill("Synthetic-private-password");
    expect(await page.locator("#account-dialog").evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(
        true,
    );
    await page.keyboard.press("Escape");
    await expect(page.locator("#account-dialog")).toBeHidden();
    await expect(page.locator("#sign-in")).toBeFocused();
    await expect(page.locator("#bootstrap-password")).toHaveValue("");
    await expect(page.locator("#panel-help")).toBeVisible();
});

test("FHIR workspace separates modelling, exact source validation and reviewed changes", async ({ page }) => {
    const requests = [];
    const project = {
        id: "fhir-demo",
        name: "FHIR demonstration",
        fhirVersion: "4.0.1",
        canonical: "https://example.test/fhir",
        packageId: "test.clinical",
        version: "0.1.0",
        publisher: "Test",
        repository: { provider: "github", url: "https://github.com/example/fhir", branch: "review", rootPath: "" },
        dependencies: [{ id: "hl7.fhir.r4.core", version: "4.0.1" }],
        sources: [],
        connections: {},
    };
    const resource = {
        resourceType: "StructureDefinition",
        id: "clinical-observation",
        name: "ClinicalObservation",
        title: '<img src=x onerror="window.fhirInjected=true">',
        url: "https://example.test/fhir/StructureDefinition/clinical-observation",
        version: "0.1.0",
        fhirVersion: "4.0.1",
        type: "Observation",
        baseDefinition: "http://hl7.org/fhir/StructureDefinition/Observation",
        differential: {
            element: [{ id: "Observation.status", path: "Observation.status", min: 1, max: "1", mustSupport: true }],
        },
    };
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        requests.push(input);
        const { tool, args } = input;
        let result;
        if (tool === "fhir_project")
            result =
                args.action === "list"
                    ? { items: [project] }
                    : { project, revision: "project-revision", artifacts: [] };
        else if (tool === "fhir_profile")
            result =
                args.action === "discover"
                    ? {
                          recommendation: "derive",
                          candidates: [
                              {
                                  canonical: resource.baseDefinition,
                                  packageId: "hl7.fhir.r4.core",
                                  packageVersion: "4.0.1",
                                  reason: "Retrieved configured dependency",
                              },
                          ],
                      }
                    : {
                          files: [
                              {
                                  path: "input/fsh/ClinicalObservation.fsh",
                                  content: "Profile: ClinicalObservation\nParent: Observation\n* status 1..1 MS",
                              },
                          ],
                          provenance: { parent: resource.baseDefinition },
                      };
        else if (tool === "fhir_fsh_compile")
            result = {
                success: true,
                files: [
                    {
                        path: "fsh-generated/resources/StructureDefinition-clinical-observation.json",
                        content: JSON.stringify(resource),
                    },
                ],
                evidence: { tool: "SUSHI", fixture: true },
            };
        else if (tool === "fhir_example_generate")
            result = {
                resource: {
                    resourceType: "Observation",
                    id: "synthetic-example",
                    status: "final",
                    meta: { profile: [resource.url] },
                },
                files: [
                    {
                        path: "input/examples/synthetic-example.json",
                        content: JSON.stringify({
                            resourceType: "Observation",
                            id: "synthetic-example",
                            status: "final",
                            meta: { profile: [resource.url] },
                        }),
                    },
                ],
                gaps: [{ path: "Observation.code", message: "Provide required synthetic code" }],
                synthetic: true,
                provenance: { kind: "synthetic-draft" },
            };
        else if (tool === "fhir_artifact" && args.action === "inspect")
            result = { resource, provenance: { packageId: "hl7.fhir.r4.core" } };
        else if (tool === "fhir_artifact" && args.action === "validate")
            result = {
                status: "FAIL",
                valid: false,
                diagnostics: [{ severity: "error", message: "Missing required field" }],
                evidence: { tool: "fixture-validator" },
            };
        else if (tool === "fhir_artifact" && args.action === "save") {
            if (!input.confirmation)
                return route.fulfill({
                    json: { confirmationRequired: true, confirmation: "fixture-ticket", tool, args },
                });
            result = { path: JSON.parse(args.arguments).path, revision: "saved-revision" };
        } else result = { items: [] };
        return route.fulfill({ json: { result } });
    });
    await login(page);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#fhir-context")).toContainText("FHIR demonstration · FHIR 4.0.1");
    await expect(page.locator("#panel-models")).toBeHidden();
    await page.locator("#fhir-requirement").fill("Require status for a synthetic research observation.");
    await page.locator("#fhir-profile-id").fill("clinical-observation");
    await page.locator("#fhir-profile-name").fill("ClinicalObservation");
    await page.getByRole("button", { name: "Discover reusable profiles", exact: true }).click();
    await expect(page.locator("#fhir-candidates")).toContainText("hl7.fhir.r4.core");
    await page.getByRole("button", { name: "Generate draft FSH", exact: true }).click();
    await expect(page.locator("#fhir-source")).toHaveValue(/Profile: ClinicalObservation/);
    await page.getByRole("button", { name: "Compile FSH with SUSHI", exact: true }).click();
    await expect(page.locator("#fhir-validation-state")).toContainText("Generated resources require FHIR validation");
    await page
        .locator("#fhir-artifact-select")
        .selectOption("draft:fsh-generated/resources/StructureDefinition-clinical-observation.json");
    await expect(page.locator("#fhir-format")).toHaveValue("json");
    await page.getByRole("button", { name: "Inspect artifact", exact: true }).click();
    await page.locator("#fhir-artifact-inspector summary").filter({ hasText: "status" }).first().click();
    await expect(page.locator("#fhir-artifact-inspector")).toContainText("Observation.status");
    await expect(page.locator("#fhir-artifact-inspector")).toContainText(resource.title);
    expect(await page.evaluate(() => window.fhirInjected)).toBeUndefined();
    await page.getByRole("button", { name: "Validate exact artifact", exact: true }).click();
    await expect(page.locator("#fhir-validation-state")).toContainText("Validation result: FAIL");
    await page.locator("#fhir-source").fill(JSON.stringify({ ...resource, description: "Draft revised" }));
    await expect(page.locator("#fhir-validation-state")).toContainText("Not validated for current editor contents");
    await page.getByRole("button", { name: "Review draft save", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Review FHIR change" })).toBeVisible();
    expect(requests.filter((r) => r.confirmation)).toHaveLength(0);
    await page.getByRole("button", { name: "Cancel change", exact: true }).click();
    await expect(page.locator("#fhir-notice")).toContainText("Change cancelled");
    expect(requests.filter((r) => r.confirmation)).toHaveLength(0);
    await page.getByRole("button", { name: "Review draft save", exact: true }).click();
    await page.getByRole("button", { name: "Confirm exact change", exact: true }).click();
    await expect(page.locator("#fhir-artifact-revision")).toContainText("saved-revision");
    expect(requests.filter((r) => r.confirmation)).toHaveLength(1);
    await page.getByText("Synthetic example generation", { exact: true }).click();
    await page.locator("#fhir-example-values").fill(JSON.stringify({ "Observation.status": "final" }));
    await page.getByRole("button", { name: "Generate synthetic example", exact: true }).click();
    await expect(page.locator("#fhir-artifact-path")).toHaveValue("input/examples/synthetic-example.json");
    await expect(page.locator("#fhir-validation-state")).toContainText("Review reported gaps");
    await expect(page.locator("#fhir-validation-profile")).toHaveValue(resource.url);
    await page.getByRole("button", { name: "Validate exact artifact", exact: true }).click();
    await expect(page.locator("#fhir-validation-state")).toContainText("FAIL");
    const exampleValidation = requests.filter((r) => r.tool === "fhir_artifact" && r.args.action === "validate").at(-1);
    expect(JSON.parse(exampleValidation.args.arguments).profiles).toHaveLength(1);
    expect(JSON.parse(exampleValidation.args.arguments).content.resourceType).toBe("Observation");
    await page.getByRole("tab", { name: "Cross-standard mappings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Cross-standard mappings", exact: true })).toBeVisible();
    await expect(page.locator("#mapping-project")).toHaveValue(project.id);
    await expect(page.locator("#panel-mappings")).toContainText("matching names do not establish equivalence");
});

test("FHIR project controls wait for pending loads before starting a new draft", async ({ page }) => {
    let finishLoad;
    const pending = new Promise((resolve) => {
        finishLoad = resolve;
    });
    await page.route("**/chat/api/fhir/execute", async (route) => {
        if (route.request().postDataJSON().args.action === "list") await pending;
        await route.fulfill({ json: { result: { items: [] } } });
    });
    await login(page);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#panel-fhir")).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#fhir-new-project")).toBeDisabled();
    await expect(page.locator("#fhir-project")).toBeDisabled();
    finishLoad();
    await expect(page.locator("#fhir-new-project")).toBeEnabled();
    await page.locator("#fhir-new-project").click();
    await page.locator('#fhir-project-form [name="name"]').fill("Draft after load");
    await expect(page.locator('#fhir-project-form [name="name"]')).toHaveValue("Draft after load");
});

test("FHIR project configuration is explicit, confirmed and usable on a small viewport", async ({ page }) => {
    let current = null;
    const writes = [];
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        if (input.args.action === "create") {
            if (!input.confirmation)
                return route.fulfill({ json: { confirmationRequired: true, confirmation: "create-ticket", ...input } });
            writes.push(input);
            current = { ...JSON.parse(input.args.document), id: input.args.projectId };
        }
        await route.fulfill({
            json: {
                result:
                    input.args.action === "list"
                        ? { items: current ? [current] : [] }
                        : { project: current, revision: "revision", artifacts: [] },
            },
        });
    });
    await login(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await page.getByRole("button", { name: "New FHIR project", exact: true }).click();
    const form = page.locator("#fhir-project-form");
    await form.getByLabel("Project identifier", { exact: true }).fill("dev-fhir");
    await form.getByLabel("Project name", { exact: true }).fill("Development FHIR");
    await form.getByRole("combobox", { name: "FHIR release", exact: true }).fill("4.3.0");
    await form.getByLabel("Canonical base URL", { exact: true }).fill("https://example.test/dev-fhir");
    await form.getByLabel("Package ID", { exact: true }).fill("test.development.fhir");
    await form.getByLabel("Publisher", { exact: true }).fill("Synthetic test publisher");
    await form.getByLabel("FHIR Git repository", { exact: true }).fill("https://github.com/example/development-models");
    await form.getByLabel("Repository branch", { exact: true }).fill("dev");
    await form.getByRole("button", { name: "Review project changes", exact: true }).click();
    await expect(page.locator("#fhir-confirm-request")).toContainText("4.3.0");
    expect(writes).toHaveLength(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Confirm exact change", exact: true }).click();
    await expect(page.locator("#fhir-context")).toContainText("Development FHIR · FHIR 4.3.0");
    expect(writes).toHaveLength(1);
    expect(current.repository.url).toBe("https://github.com/example/development-models");
    expect(current.repository.branch).toBe("dev");
    expect(current.connections).toEqual({});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("FHIR imported XML download preserves original CRLF bytes until the source is edited", async ({ page }) => {
    const original =
        '<?xml version="1.0" encoding="UTF-8"?>\r\n<Patient xmlns="http://hl7.org/fhir">\r\n  <id value="synthetic-original"/>\r\n</Patient>\r\n';
    const project = {
        id: "xml-original",
        name: "XML original",
        fhirVersion: "4.0.1",
        canonical: "https://example.org/dev",
        packageId: "org.example.dev",
        version: "0.1.0",
        repository: {},
        connections: {},
    };
    const file = {
        path: "fhir/input/resources/original.xml",
        content: original,
        revision: "original-revision",
        metadata: { format: "xml", representation: "imported" },
    };
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const { tool, args } = route.request().postDataJSON();
        const result =
            tool === "fhir_project"
                ? args.action === "list"
                    ? { items: [project] }
                    : { project, revision: "configuration-revision", artifacts: [file] }
                : file;
        await route.fulfill({ json: { result } });
    });
    await login(page);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await page.locator("#fhir-artifact-select").selectOption("saved:" + file.path);
    await expect(page.locator("#fhir-format")).toHaveValue("xml");
    const readFile = (await import("node:fs/promises")).readFile;
    const download = page.waitForEvent("download");
    await page.locator("#fhir-download").click();
    expect(await readFile(await (await download).path(), "utf8")).toBe(original);
    const revised = '<Patient xmlns="http://hl7.org/fhir"><id value="edited-copy"/></Patient>';
    await page.locator("#fhir-source").fill(revised);
    const editedDownload = page.waitForEvent("download");
    await page.locator("#fhir-download").click();
    expect(await readFile(await (await editedDownload).path(), "utf8")).toBe(revised);
});

test("FHIR external definitions are inspected before a hash-bound import and cancellation makes no changes", async ({
    page,
}) => {
    const project = {
        id: "external",
        name: "External definitions",
        fhirVersion: "4.0.1",
        canonical: "https://example.org/fhir",
        packageId: "test.external",
        version: "1.0.0",
    };
    const original = {
        resourceType: "ValueSet",
        id: "codes",
        url: "https://example.org/codes",
        version: "1.0.0",
        copyright: "Upstream licence",
    };
    const source = {
        kind: "resource",
        sha256: "a".repeat(64),
        resource: original,
        content: JSON.stringify(original),
        identity: original,
        provenance: { sourceUrl: "https://example.org/codes.json", sha256: "a".repeat(64) },
    };
    const mutations = [];
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        if (input.tool === "fhir_project")
            return route.fulfill({
                json: {
                    result:
                        input.args.action === "list"
                            ? { items: [project] }
                            : { project, revision: "configuration-revision", artifacts: [] },
                },
            });
        if (input.args.action === "import") {
            if (!input.confirmation)
                return route.fulfill({
                    json: {
                        confirmationRequired: true,
                        confirmation: "reviewed-source",
                        tool: input.tool,
                        args: input.args,
                    },
                });
            mutations.push(input);
        }
        return route.fulfill({ json: { result: source } });
    });
    await login(page);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#fhir-context")).toContainText(project.name);
    await page.locator("#fhir-external-url").fill("https://example.org/codes.json");
    await page.getByRole("button", { name: "Inspect URL", exact: true }).click();
    await expect(page.locator("#fhir-external-result")).toContainText("Upstream licence");
    await expect(page.locator("#fhir-external-path")).toHaveValue("imported/ValueSet-codes.json");
    await page.getByRole("button", { name: "Review and import inspected source", exact: true }).click();
    await expect(page.locator("#fhir-confirm-request")).toContainText("configuration-revision");
    expect(mutations).toHaveLength(0);
    await page.getByRole("button", { name: "Cancel change", exact: true }).last().click();
    expect(mutations).toHaveLength(0);
    await expect(page.locator("#fhir-notice")).toContainText("cancelled");
    await page.getByRole("button", { name: "Review and import inspected source", exact: true }).click();
    await page.getByRole("button", { name: "Confirm exact change", exact: true }).click();
    await expect(page.locator("#fhir-external-import")).toBeDisabled();
    expect(mutations).toHaveLength(1);
    expect(JSON.parse(mutations[0].args.arguments).expectedSha256).toBe(source.sha256);
});

test("mapping selection displays both exact models and requires a human acknowledgement before a decision", async ({
    page,
}) => {
    let decisions = 0;
    const subject = "c".repeat(64);
    const view = {
        subject,
        project: "synthetic",
        sequence: 1,
        state: "PENDING",
        current: true,
        mappingConfirmed: false,
        clinicalApproval: false,
        items: [
            {
                pin: {
                    standard: "openEHR",
                    path: "templates/lab.oet",
                    revision: "template-revision",
                    sha256: "a".repeat(64),
                    version: "1",
                    origin: "agent-modelled",
                },
                content: "<template><script>window.__selectionInjected=true</script></template>",
                current: true,
            },
            {
                pin: {
                    standard: "FHIR",
                    path: "fhir/lab.json",
                    revision: "profile-revision",
                    sha256: "b".repeat(64),
                    version: "1",
                    origin: "externally-provided",
                },
                content: '{"resourceType":"StructureDefinition"}',
                current: true,
            },
        ],
    };
    await page.route("**/chat/api/reviews/confirmations/*", async (route) => {
        if (route.request().method() === "POST") {
            const input = route.request().postDataJSON();
            expect(input).toEqual({
                decision: "CONFIRMED",
                expectedSequence: 1,
                comment: "I inspected both exact synthetic models.",
            });
            expect(route.request().headers()["x-csrf-token"]).toBeTruthy();
            decisions++;
            view.sequence = 2;
            view.state = "CONFIRMED";
            view.mappingConfirmed = true;
        }
        return route.fulfill({ json: view });
    });
    await login(page);
    await page.getByRole("tab", { name: "Cross-standard mappings" }).click();
    await page.getByLabel("Confirmation request identifier").fill(subject);
    await page.getByRole("button", { name: "Inspect model selections" }).click();
    await expect(page.locator("#mapping-confirmation-state")).toContainText("PENDING");
    await expect(page.locator("#mapping-confirmation-models summary")).toHaveCount(2);
    await page.getByRole("button", { name: "Confirm these model revisions" }).click();
    await expect(page.locator("#mapping-confirmation-notice")).toContainText("Inspect both models");
    expect(decisions).toBe(0);
    await page.locator("#mapping-confirmation-models details").first().locator("summary").click();
    await expect(page.locator("#mapping-confirmation-models")).toContainText("template-revision");
    expect(await page.evaluate(() => window.__selectionInjected)).toBeUndefined();
    await page.getByLabel("I have inspected the exact templates and profiles shown.").check();
    await page.getByLabel("Decision comment", { exact: true }).fill("I inspected both exact synthetic models.");
    await page.getByRole("button", { name: "Confirm these model revisions" }).click();
    await expect(page.locator("#mapping-confirmation-state")).toContainText("CONFIRMED");
    expect(decisions).toBe(1);
    await expect(page.locator("#mapping-confirmation-reviewed")).not.toBeChecked();
});

test("Leticia can be restored after hiding and reloading in either workspace", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
        if (localStorage.getItem("modeller.michael.hidden") === null)
            localStorage.setItem("modeller.michael.hidden", "true");
        localStorage.setItem("modeller.michael.seen", "true");
    });
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({ json: { authenticated: true, integrationReady: false } }),
    );
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const path of ["/chat/"]) {
            await page.goto(path);
            const restore = page.locator("#michael-restore");
            const character = page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true });
            await expect(restore).toBeVisible();
            await expect(character).toBeHidden();
            await restore.click();
            await expect(restore).toBeHidden();
            await expect(character).toBeFocused();
            await expect(page.getByRole("region", { name: "Leticia's guidance", exact: true })).toBeVisible();
            await page.getByRole("button", { name: "Hide Leticia", exact: true }).click();
            await expect(character).toBeHidden();
            await expect(restore).toBeFocused();
            expect(await restore.evaluate((button) => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(
                44,
            );
            await page.reload();
            await expect(restore).toBeVisible();
            await expect(character).toBeHidden();
            await restore.click();
            await expect(character).toBeVisible();
            expect(await page.evaluate(() => localStorage.getItem("modeller.michael.hidden"))).toBe("false");
            await page.getByRole("button", { name: "Hide Leticia", exact: true }).click();
        }
    }
});

test("Help names Leticia and omits the personal copyright line", async ({ page }) => {
    await page.goto("/chat/#help");
    await expect(
        page.getByRole("heading", { name: "Leticia, your optional workspace guide", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Show Leticia", exact: true })).toBeVisible();
    await expect(page.getByLabel("Keep Leticia still", { exact: true })).toBeVisible();
    await expect(page.locator("#panel-help")).not.toContainText("Michael");
    await expect(page.locator("#panel-help")).not.toContainText("Copyright");
    await page.getByRole("button", { name: "Show Leticia", exact: true }).click();
    await expect(
        page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true }),
    ).toBeVisible();
});

test("Leticia can be dragged without opening tips and her position survives hide and reload", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("modeller.michael.seen", "true"));
    await page.goto("/chat/");
    const character = page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true });
    const panel = page.getByRole("region", { name: "Leticia's guidance", exact: true });
    const before = await character.boundingBox();
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(120 + before.width / 2, 100 + before.height / 2, { steps: 20 });
    await page.mouse.up();
    const moved = await character.boundingBox();
    expect(Math.abs(moved.x - 120)).toBeLessThan(2);
    expect(Math.abs(moved.y - 100)).toBeLessThan(2);
    await expect(panel).toBeHidden();
    await character.click();
    await expect(panel).toBeVisible();
    await page.getByRole("button", { name: "Hide Leticia", exact: true }).click();
    await page.locator("#michael-restore").click();
    expect(Math.abs((await character.boundingBox()).x - moved.x)).toBeLessThan(2);
    await page.reload();
    await expect(character).toBeVisible();
    expect(Math.abs((await character.boundingBox()).x - moved.x)).toBeLessThan(2);
    expect(Math.abs((await character.boundingBox()).y - moved.y)).toBeLessThan(2);
    await expect(panel).toBeHidden();
    expect((await page.request.get("/chat/companion-position.js")).ok()).toBe(true);
});

test("dragged Leticia and her open tips stay within the viewport at every corner and after resize", async ({
    page,
}) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("modeller.michael.seen", "true"));
    await page.goto("/chat/");
    const character = page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true });
    const panel = page.getByRole("region", { name: "Leticia's guidance", exact: true });
    await character.click();
    for (const [x, y] of [
        [1, 1],
        [1439, 1],
        [1, 999],
        [1439, 999],
    ]) {
        const box = await character.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, y, { steps: 12 });
        await page.mouse.up();
        await expect(panel).toBeVisible();
        for (const target of [character, panel]) {
            const placed = await target.boundingBox();
            expect(placed.x).toBeGreaterThanOrEqual(0);
            expect(placed.y).toBeGreaterThanOrEqual(0);
            expect(placed.x + placed.width).toBeLessThanOrEqual(1440);
            expect(placed.y + placed.height).toBeLessThanOrEqual(1000);
        }
    }
    await page.setViewportSize({ width: 320, height: 740 });
    await expect
        .poll(async () => (await character.boundingBox()).x + (await character.boundingBox()).width)
        .toBeLessThanOrEqual(320);
    const tip = await panel.boundingBox();
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.y).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(320);
    expect(tip.y + tip.height).toBeLessThanOrEqual(740);
    await page.screenshot({ path: "test-results/leticia-movable-mobile.png" });
});

test("Leticia supports keyboard movement and resetting the saved position", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => localStorage.setItem("modeller.michael.seen", "true"));
    await page.goto("/chat/");
    const character = page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true });
    await character.focus();
    const before = await character.boundingBox();
    await page.keyboard.press("Alt+ArrowLeft");
    expect(Math.abs((await character.boundingBox()).x - (before.x - 16))).toBeLessThan(2);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "Leticia's guidance", exact: true })).toBeVisible();
    await page.getByLabel("Leticia settings", { exact: true }).click();
    await page.getByRole("button", { name: "Reset position", exact: true }).click();
    await expect(character).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("modeller.leticia.position"))).toBeNull();
    expect(await page.locator("#michael-companion").evaluate((root) => root.style.left)).toBe("");
});

test("account types stay compact and organisation administration uses server-authorised links", async ({ page }) => {
    let invitation;
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: false,
                authenticated: true,
                user: { id: "owner-id", name: "Owner", roles: ["modelling-administrator"] },
                csrf: "fixture-csrf",
                reviewEnabled: true,
                identityEnabled: true,
                identitySetupRequired: false,
                oidcEnabled: true,
                organisation: {
                    accountUrl: "https://identity.example.org/realms/openfhir/account/",
                    administrationUrl: "https://identity.example.org/admin/openfhir/console/",
                },
            },
        }),
    );
    await page.route("**/chat/api/identity/users", (route) =>
        route.fulfill({
            json: {
                users: [
                    {
                        id: "11111111-1111-4111-8111-111111111111",
                        displayName: "Synthetic User",
                        username: "synthetic",
                        roles: ["modelling-modeller"],
                        userType: "user",
                        status: "active",
                        mfaEnabled: true,
                    },
                ],
                serviceAccounts: [],
                audit: { events: [] },
                signupAllowedByInstallation: false,
            },
        }),
    );
    await page.route("**/chat/api/identity/invitations", (route) => {
        invitation = route.request().postDataJSON();
        return route.fulfill({ status: 201, json: { token: "synthetic-invitation" } });
    });
    await page.goto("/chat/#accounts");
    await expect(page.getByLabel("Account type for synthetic")).toHaveValue("user");
    await expect(page.locator("#new-user-type option")).toHaveText(["User", "Administrator"]);
    await page.locator("#new-user-email").fill("synthetic@example.test");
    await page.locator("#new-user-type").selectOption("user");
    await page.getByRole("button", { name: "Create invitation link", exact: true }).click();
    await expect.poll(() => invitation).toEqual({ email: "synthetic@example.test", userType: "user" });
    await expect(page.locator("#allow-signup")).toBeDisabled();
    await page
        .getByRole("navigation", { name: "Application menu", exact: true })
        .locator("summary", { hasText: "Project" })
        .click();
    await expect(page.getByRole("link", { name: "Manage organisation users" })).toHaveAttribute(
        "href",
        "https://identity.example.org/admin/openfhir/console/",
    );
});

test("mapping prompt brings narrative constraints and optional safe sample into agent chat without sending", async ({
    page,
}) => {
    await page.goto("/chat/#mappings");
    await page.locator("#mapping-prompt-direction").selectOption("fhir-to-openehr");
    await page
        .locator("#mapping-prompt-narrative")
        .fill("Keep the original laboratory units; hold observations without a verified patient.");
    await page.locator("#mapping-prompt-sample").fill('{"synthetic":true,"value":12}');
    await page.locator("#mapping-prompt-open").click();
    await expect(page.locator("#mapping-prompt-status")).toContainText("Confirm");
    await page.locator("#mapping-prompt-safe").check();
    await page.locator("#mapping-prompt-open").click();
    await expect(page.locator("#message")).toHaveValue(/fhir-to-openehr/);
    await expect(page.locator("#message")).toHaveValue(/Keep the original laboratory units/);
    await expect(page.locator("#message")).toHaveValue(/Never confirm as the human/);
    expect(browserErrors).toEqual([]);
});

test("settings tabs support keyboard navigation and multiple CKMs can be added, removed and capped at five", async ({
    page,
}) => {
    await login(page);
    await settings(page);
    const providers = page.getByRole("tab", { name: "AI providers", exact: true });
    await providers.click();
    await providers.focus();
    await page.keyboard.press("ArrowRight");
    const sources = page.getByRole("tab", { name: "Sources & repositories", exact: true });
    await expect(sources).toBeFocused();
    await expect(sources).toHaveAttribute("aria-selected", "true");
    expect(await sources.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe(
        await providers.evaluate((node) => getComputedStyle(node).backgroundColor),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of ["AI providers", "Sources & repositories", "CDR connections", "Task context"])
        await expect(page.getByRole("tab", { name, exact: true })).toBeInViewport();

    await expect(page.locator("#ckm-source-count")).toContainText("1 of 5");
    for (let i = 1; i <= 4; i++) {
        await page.getByRole("button", { name: "+ Add CKM", exact: true }).click();
        await expect(page.getByLabel("Connection type")).toHaveValue("ckm");
        await page.getByLabel("Connection name", { exact: true }).fill("Extra CKM " + i);
        await page.getByLabel("HTTPS URL", { exact: true }).fill(`https://ckm-${i}.example/ckm/rest`);
        await page.getByRole("button", { name: "Save connection", exact: true }).click();
        await expect(page.getByRole("button", { name: "Remove CKM Extra CKM " + i, exact: true })).toBeVisible();
    }
    await expect(page.locator("#ckm-source-count")).toContainText("5 of 5");
    await expect(page.getByRole("button", { name: "+ Add CKM", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Remove CKM Extra CKM 2", exact: true }).click();
    await expect(page.locator("#ckm-source-count")).toContainText("4 of 5");
    await expect(page.getByRole("button", { name: "+ Add CKM", exact: true })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Remove CKM Extra CKM 1", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "+ Add Git repository", exact: true }).click();
    await expect(page.getByLabel("Connection type")).toHaveValue("github");
    await page.getByLabel("Connection name", { exact: true }).fill("Unsaved Git draft");
    await sources.focus();
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Task context", exact: true })).toBeFocused();
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await expect(page.getByLabel("Connection name", { exact: true })).toHaveValue("Unsaved Git draft");
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("a configured workspace artifact default is visible and a personal repository takes precedence after reload", async ({
    page,
}) => {
    const shared = {
        id: "88888888-8888-4888-8888-888888888888",
        kind: "github",
        label: "Workspace artifacts",
        url: "https://github.com/example/workspace-models",
        branch: "main",
        scope: "global",
        workspaceDefault: true,
        authenticated: false,
    };
    await page.route("**/chat/api/connections", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const data = await response.json();
        data.personal.push(shared);
        await route.fulfill({ response, json: data });
    });
    await page.route("**/chat/api/conversations", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const data = await response.json();
        if (!data.destination?.repository) data.destination = { repository: shared.id, folder: "" };
        await route.fulfill({ response, json: data });
    });
    await login(page);
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(shared.id);
    await expect(page.locator("#save-destination-status")).toContainText("Workspace default:");
    await expect(page.locator("#repository-token-status")).toContainText("administrator");
    await addRepository(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await page.getByLabel("Save artifacts to").selectOption({ label: "My models · main" });
    await page.getByLabel("Repository folder", { exact: true }).fill("Personal-models");
    await page.getByRole("button", { name: "Save repository selection", exact: true }).click();
    const selected = await page.getByLabel("Save artifacts to").inputValue();
    expect(selected).not.toBe(shared.id);
    await page.reload();
    await settings(page);
    await page.getByRole("tab", { name: "Sources & repositories", exact: true }).click();
    await expect(page.getByLabel("Save artifacts to")).toHaveValue(selected);
    await expect(page.getByLabel("Repository folder", { exact: true })).toHaveValue("Personal-models");
    await expect(page.locator("#save-destination-status")).toContainText("Active:");
});

test("configured organisation sign-in takes precedence over stale local flags", async ({ page }) => {
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: true,
                authenticated: false,
                identityEnabled: true,
                identitySetupRequired: true,
                signupEnabled: true,
                oidcEnabled: true,
                providers: [],
            },
        }),
    );
    await page.route("**/chat/auth/login", (route) =>
        route.fulfill({
            contentType: "text/html",
            body: "<title>Organisation identity provider</title><h1>Organisation sign-in</h1>",
        }),
    );
    await page.goto("/chat/");
    await expect(page.locator("#local-login")).toBeHidden();
    await expect(page.locator("#show-owner-setup")).toBeHidden();
    await expect(page.locator("#signup-prompt")).toBeHidden();
    await page.locator("#sign-in").click();
    await expect(page).toHaveURL(/\/chat\/auth\/login$/);
    await expect(page.getByRole("heading", { name: "Organisation sign-in" })).toBeVisible();
});
test("standalone sign-in does not offer an unconfigured organisation provider", async ({ page }) => {
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: true,
                authenticated: false,
                identityEnabled: true,
                identitySetupRequired: false,
                signupEnabled: false,
                oidcEnabled: false,
                providers: [],
            },
        }),
    );
    await page.goto("/chat/");
    await page.locator("#sign-in").click();
    await expect(page.locator("#local-login")).toBeVisible();
    await expect(page.locator("#oidc-login")).toBeHidden();
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect(
        (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations,
    ).toEqual([]);
});
test("expired organisation session renews in the same tab and restores unsent work", async ({ page }) => {
    await login(page);
    await send(page, "A saved synthetic conversation before renewal");
    await expect(page.locator("#stop")).toBeHidden();
    await page.locator("#message").fill("Preserve these unsent modelling instructions");
    await page
        .locator("#fhir-source")
        .evaluate((field) => (field.value = '{"resourceType":"StructureDefinition","id":"unsaved-source"}'));
    await page.locator("#aql-editor").evaluate((field) => (field.value = "SELECT e/ehr_id/value FROM EHR e"));
    await page.locator("#cdr-token").evaluate((field) => (field.value = "credential-must-not-be-retained"));
    const pages = page.context().pages().length;
    await page.route("**/chat/auth/login?workspace=modelling&prompt=login", (route) =>
        route.continue({ url: route.request().url() + "&resume=1" }),
    );
    await page.context().clearCookies();
    await page.locator("#send").click();
    await expect(page.getByRole("dialog", { name: "Organisation sign-in", exact: true })).toBeVisible();
    await page.locator("#oidc-login").click();
    await expect(page.locator("#sign-out")).toBeVisible();
    await expect(page.locator("#message")).toHaveValue("Preserve these unsent modelling instructions");
    await expect(page.locator("#fhir-source")).toHaveValue(
        '{"resourceType":"StructureDefinition","id":"unsaved-source"}',
    );
    await expect(page.locator("#aql-editor")).toHaveValue("SELECT e/ehr_id/value FROM EHR e");
    await expect(page.locator("#cdr-token")).toHaveValue("");
    await expect(page.locator("#thread")).toContainText("A saved synthetic conversation before renewal");
    expect(page.context().pages()).toHaveLength(pages);
    expect(await page.evaluate(() => sessionStorage.getItem("modivara-signin-recovery"))).toBeNull();
});
test("expired standalone session returns to its local form without an SSO choice", async ({ page }) => {
    let expired = false;
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                enabled: true,
                authenticated: !expired,
                user: expired ? null : { name: "Synthetic local user" },
                identityEnabled: true,
                identitySetupRequired: false,
                signupEnabled: false,
                oidcEnabled: false,
                providers: [],
            },
        }),
    );
    await page.goto("/chat/");
    expired = true;
    await page.evaluate(() => document.dispatchEvent(new Event("workspace:session-expired")));
    await expect(page.locator("#local-login")).toBeVisible();
    await expect(page.locator("#oidc-login")).toBeHidden();
});

test("a fresh human sign-in retains the draft in the same tab", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Keep this draft during fresh sign-in");
    await page.route("**/chat/auth/login?workspace=modelling&prompt=login", (route) =>
        route.continue({ url: route.request().url() + "&resume=1" }),
    );
    await page.evaluate(() => document.dispatchEvent(new Event("workspace:session-expired")));
    await expect(page.getByRole("dialog", { name: "Organisation sign-in", exact: true })).toBeVisible();
    await page.locator("#oidc-login").click();
    await expect(page.locator("#account-dialog")).toBeHidden();
    await expect(page.locator("#message")).toHaveValue("Keep this draft during fresh sign-in");
    expect(page.context().pages()).toHaveLength(1);
});

test("artifact pages filter the full list and stay compact on desktop and mobile", async ({ page }) => {
    await login(page);
    const artifacts = Array.from({ length: 53 }, (_, index) => ({
        path: "templates/model_" + String(index + 1).padStart(3, "0") + ".opt",
        revision: "a".repeat(64),
        sha256: "b".repeat(64),
        status: "DRAFT",
    }));
    await page.route("**/chat/api/models/project?*", (route) =>
        route.fulfill({ json: { project: { id: "default" }, artifacts } }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.locator("#model-list button")).toHaveCount(10);
    await expect(page.locator("#model-page-status")).toContainText("1–10 of 53");
    await expect(page.locator("#model-page-previous")).toBeDisabled();
    await page.locator("#model-page-next").click();
    await expect(page.locator("#model-list button").first()).toContainText("model_011.opt");
    await expect(page.locator("#model-page-status")).toContainText("Page 2 of 6");
    await page.locator("#model-filter").fill("model_053");
    await expect(page.locator("#model-list button")).toHaveCount(1);
    await expect(page.locator("#model-page-status")).toContainText("1–1 of 1");
    await expect(page.locator("#model-page-next")).toBeDisabled();
    await page.locator("#model-filter").fill("");
    await page.locator("#model-page-size").selectOption("25");
    await expect(page.locator("#model-list button")).toHaveCount(25);
    await page.locator("#model-page-next").click();
    await page.locator("#model-page-next").click();
    await expect(page.locator("#model-list button")).toHaveCount(3);
    await expect(page.locator("#model-page-status")).toContainText("51–53 of 53");
    await expect(page.locator("#model-page-next")).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("#model-page-size").selectOption("10");
    await expect(page.locator("#model-list button")).toHaveCount(10);
    expect(
        await page.locator("#model-list").evaluate((node) => node.getBoundingClientRect().height),
    ).toBeLessThanOrEqual(241);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/artifact-pagination-mobile.png", fullPage: true });
});

test("model repository shows exact source without the withdrawn studio", async ({ page }) => {
    await login(page);
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Your models", exact: true })).toBeVisible();
    await expect(page.locator("#viewer-upload,#viewer-create-model,#native-model-viewer")).toHaveCount(0);
    expect(await page.locator('script[src*="model-viewer.js"]').count()).toBe(0);
    await page.locator("#model-list button").first().click();
    await expect(page.locator("#model-detail")).toBeVisible();
    await expect(page.locator("#model-source")).not.toBeEmpty();
    await page.locator("#model-detail").getByText("Original source", { exact: true }).click();
    await expect(page.locator("#model-source")).toBeVisible();
    const source = await page.locator("#model-source").innerText();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download source", exact: true }).click();
    const bytes = await (await import("node:fs/promises")).readFile(await (await download).path(), "utf8");
    expect(bytes).toBe(source);
    await page.evaluate(() => document.dispatchEvent(new Event("workspace:session-expired")));
    await expect(page.locator("#model-detail")).toBeHidden();
    await expect(page.locator("#model-source")).toBeEmpty();
});
test("secondary text uses a readable foreground in both themes", async ({ page }) => {
    await page.goto("/chat/");
    const color = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--muted").trim(),
    );
    expect(color).toBe("#354b3f");
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    const hint = await page
        .locator(".revision-note")
        .first()
        .evaluate((n) => getComputedStyle(n).color);
    expect(hint).toBe("rgb(208, 223, 211)");
});

test("failed draft diagnostics remain visible after reload without claiming completion", async ({ page }) => {
    await login(page);
    await send(page, "simulate a failed draft build");
    await expect(page.locator(".tool-chip[data-status=failed]")).toContainText("MCP_TOOL_TIMEOUT");
    await expect(page.locator(".tool-chip[data-status=failed]")).toContainText("result is unconfirmed");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await page.reload();
    await page
        .getByRole("navigation", { name: "Your conversations" })
        .getByRole("button", { name: "simulate a failed draft build", exact: true })
        .click();
    await expect(page.locator(".tool-chip[data-status=failed]")).toContainText("MCP_TOOL_TIMEOUT");
    await expect(page.locator(".message.assistant").last()).toContainText("blocked");
    await expect(page.getByRole("button", { name: "Continue from saved progress", exact: true })).toHaveCount(0);
});

test("Modivara branding remains readable without opening a studio", async ({ page }) => {
    await page.goto("/chat/");
    await expect(page).toHaveTitle(/Modivara/);
    await expect(page.locator("a.brand")).toHaveAccessibleName("Modivara");
    await expect(
        page.getByText("An openEHR and FHIR Clinical Modelling platform", { exact: true }).first(),
    ).toBeVisible();
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
});

test("chat follows growing messages, pauses for reading and jumps back to latest", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await login(page);
    await send(page, "Synthetic scroll behaviour test");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    const grow = () =>
        page.evaluate(() => {
            const node = document.createElement("article");
            node.className = "message";
            node.textContent = "Synthetic streaming content for scroll verification. ".repeat(1200);
            document.getElementById("thread").append(node);
        });
    const gap = () => page.locator("#thread").evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight);
    await grow();
    await expect.poll(gap).toBeLessThan(100);
    await page.locator("#thread").evaluate((e) => e.replaceChildren(...[...e.children].map((c) => c.cloneNode(true))));
    await expect.poll(gap).toBeLessThan(100);
    await page.locator("#thread").hover();
    await page.mouse.wheel(0, -900);
    await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.getByRole("button", { name: "Jump to latest" })).toBeHidden();
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
    await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
    const before = await page.locator("#thread").evaluate((e) => e.scrollTop);
    await grow();
    await expect.poll(() => page.locator("#thread").evaluate((e) => e.scrollTop)).toBe(before);
    await page.getByRole("button", { name: "Jump to latest" }).click();
    await expect.poll(gap).toBeLessThan(100);
    await grow();
    await expect.poll(gap).toBeLessThan(100);
});

test("information can be added while the agent works without pressing Stop or showing a resume button", async ({
    page,
}) => {
    await login(page);
    let stops = 0;
    page.on("request", (r) => {
        if (r.url().endsWith("/stop")) stops++;
    });
    await page.getByRole("textbox", { name: "Message the modelling assistant" }).fill("live update test");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeVisible();
    const input = page.getByRole("textbox", { name: "Message the modelling assistant" });
    await expect(input).toBeEnabled();
    await input.fill("Include this additional requirement");
    await page.getByRole("button", { name: "Send update", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await expect(page.locator(".message.assistant").last()).toContainText(
        "Incorporated: Include this additional requirement",
    );
    expect(stops).toBe(0);
    await expect(page.getByRole("button", { name: "Continue from saved progress", exact: true })).toHaveCount(0);
});

test("icon action labels appear immediately on hover and keyboard focus, including disabled actions", async ({
    page,
}) => {
    await page.goto("/chat/");
    const models = page.getByRole("tab", { name: "Models", exact: true }),
        tooltip = page.getByRole("tooltip");
    await models.hover();
    await expect(tooltip).toBeVisible({ timeout: 500 });
    await expect(tooltip).toContainText("Models");
    await models.focus();
    await expect(models).toHaveAttribute("aria-describedby", /workspace-action-tooltip/);
    await page.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await page.locator("#new-chat").hover();
    await expect(tooltip).toContainText("New conversation", { timeout: 500 });
    await expect(tooltip).toContainText("currently unavailable");
});

test("Leticia explains current warnings and guides locally without sending model or API requests", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("modeller.michael.seen", "true"));
    await login(page);
    const character = page.getByRole("button", { name: "Ask Leticia for prompt and token tips", exact: true });
    await character.click();
    const panel = page.getByRole("region", { name: "Leticia's guidance", exact: true });
    await expect(panel).toBeVisible();
    await page.evaluate(() => {
        const message = document.createElement("article"),
            tool = document.createElement("span");
        message.className = "message assistant";
        tool.className = "tool-chip";
        tool.dataset.status = "failed";
        tool.dataset.toolName = "model_inspect";
        tool.dataset.failureCode = "MODEL_INSPECTION_FAILED";
        tool.textContent = "Model inspection failed";
        message.append(tool);
        document.getElementById("thread").append(message);
    });
    await panel.getByLabel("Leticia settings", { exact: true }).click();
    await panel.getByLabel("Reduce Leticia’s motion", { exact: true }).check();
    await panel.getByLabel("Leticia settings", { exact: true }).click();
    const requests = [];
    page.on("request", (r) => {
        if (r.method() !== "GET") requests.push(r.url());
    });
    await panel.getByRole("button", { name: "Explain warnings", exact: true }).click();
    await expect(panel.getByRole("log")).toContainText("Template sources need native compilation");
    await panel.getByLabel("Ask Leticia about this workspace").fill("How many tokens do you use?");
    await panel.getByRole("button", { name: "Ask Leticia", exact: true }).click();
    await expect(panel.getByRole("log")).toContainText("without model calls");
    await panel.getByRole("button", { name: "Guide me", exact: true }).click();
    await expect(page.locator("#message")).toHaveClass(/leticia-highlight/);
    expect(requests).toEqual([]);
    await expect(page.locator("#michael-companion")).not.toHaveClass(/leticia-responding/);
    await page.setViewportSize({ width: 390, height: 844 });
    const box = await panel.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
});

test("expired save review explains no write occurred and removes stale confirmation", async ({ page }) => {
    await login(page);
    let finish;
    const pending = new Promise((resolve) => {
        finish = resolve;
    });
    await page.route("**/chat/api/conversations/*", async (route) => {
        if (route.request().method() === "GET") await pending;
        await route.fallback();
    });
    const message =
        "The save review expired before confirmation. No repository write was attempted. The draft is retained; request a fresh save review when ready.";
    await page.route("**/chat/api/conversations/*/messages", async (route) =>
        route.fulfill({
            contentType: "text/event-stream",
            body: [
                { type: "tool", id: "expired-save", name: "personal_repository_save", status: "running" },
                {
                    type: "approval",
                    id: "expired-review",
                    toolCallId: "expired-save",
                    tool: "personal_repository_save",
                    expiresAt: new Date().toISOString(),
                    arguments: { path: "draft/templates/oet/test.oet" },
                },
                {
                    type: "tool",
                    id: "expired-save",
                    name: "personal_repository_save",
                    status: "failed",
                    failure: { code: "APPROVAL_EXPIRED", stage: "approval", message },
                },
                { type: "done" },
            ]
                .map((event) => "data: " + JSON.stringify(event) + "\n\n")
                .join(""),
        }),
    );
    await send(page, "Review the retained draft save");
    await expect(page.locator(".approval")).toContainText(message);
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toHaveCount(0);
    await expect(page.locator(".approval")).not.toContainText("Applying");
    finish();
});

test("duplicate and late review events cannot leave stale confirmation controls", async ({ page }) => {
    await login(page);
    let finish;
    const pending = new Promise((resolve) => {
        finish = resolve;
    });
    await page.route("**/chat/api/conversations/*", async (route) => {
        if (route.request().method() === "GET") await pending;
        await route.fallback();
    });
    const review = {
        type: "approval",
        id: "replayed-review",
        toolCallId: "replayed-save",
        tool: "personal_repository_save",
        arguments: { path: "draft/templates/oet/test.oet" },
    };
    const failure = {
        code: "APPROVAL_DECLINED",
        stage: "approval",
        message: "The change was cancelled before execution. No repository write was attempted. The draft is retained.",
    };
    await page.route("**/chat/api/conversations/*/messages", async (route) =>
        route.fulfill({
            contentType: "text/event-stream",
            body: [
                { type: "tool", id: "replayed-save", name: "personal_repository_save", status: "running" },
                review,
                review,
                { type: "tool", id: "replayed-save", name: "personal_repository_save", status: "failed", failure },
                { ...review, id: "late-review" },
                { type: "done" },
            ]
                .map((event) => "data: " + JSON.stringify(event) + "\n\n")
                .join(""),
        }),
    );
    await send(page, "Review the retained draft");
    await expect(page.locator(".approval")).toHaveCount(2);
    await expect(page.locator(".approval[data-approval-id='replayed-review']")).toHaveCount(1);
    for (const card of await page.locator(".approval").all()) await expect(card).toContainText(failure.message);
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toHaveCount(0);
    await expect(page.locator(".approval-deadline")).toHaveCount(0);
    finish();
});

test("rejected stale confirmation refreshes status and restores the composer without replaying a write", async ({
    page,
}) => {
    await login(page);
    let release,
        reads = 0,
        posts = 0,
        recovering = false;
    const pending = new Promise((resolve) => {
        release = resolve;
    });
    const failure = {
        code: "APPROVAL_DECLINED",
        stage: "approval",
        message: "The change was cancelled before execution. No repository write was attempted. The draft is retained.",
    };
    await page.route("**/chat/api/conversations/*", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        reads++;
        if (!recovering) {
            await pending;
            return route.fallback();
        }
        const id = route.request().url().split("/").at(-1);
        await route.fulfill({
            json: {
                id,
                provider: "codex",
                running: false,
                pending: null,
                repository: null,
                folder: "",
                attachments: [],
                messages: [
                    { role: "user", content: "Save" },
                    {
                        role: "assistant",
                        content: "Draft retained.",
                        tools: [{ id: "stale-save", name: "personal_repository_save", status: "failed", failure }],
                    },
                ],
            },
        });
    });
    await page.route("**/chat/api/conversations/*/messages", async (route) =>
        route.fulfill({
            contentType: "text/event-stream",
            body: [
                { type: "tool", id: "stale-save", name: "personal_repository_save", status: "running" },
                {
                    type: "approval",
                    id: "stale-review",
                    toolCallId: "stale-save",
                    tool: "personal_repository_save",
                    arguments: { path: "draft/templates/oet/test.oet" },
                },
                { type: "done" },
            ]
                .map((event) => "data: " + JSON.stringify(event) + "\n\n")
                .join(""),
        }),
    );
    await page.route("**/chat/api/conversations/*/approval", async (route) => {
        posts++;
        recovering = true;
        await route.fulfill({ status: 409, json: { error: "This request is no longer awaiting confirmation." } });
    });
    await send(page, "Save");
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toBeVisible();
    await page.locator("#message").fill("Keep this unsent clarification");
    await page.getByRole("button", { name: "Confirm save", exact: true }).click();
    await expect(page.locator("#thread")).toContainText(failure.message);
    await expect(page.getByRole("button", { name: "Confirm save", exact: true })).toHaveCount(0);
    await expect(page.locator("#chat-form")).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#message")).toHaveValue("Keep this unsent clarification");
    expect(reads).toBeGreaterThan(1);
    expect(posts).toBe(1);
    release();
});

test("upload wording resumes authoring and keeps the same inventory after refresh", async ({ page }) => {
    await login(page);
    await send(page, "PLease upload all the created templates now.");
    const reply = page.locator(".message.assistant").last();
    await expect(reply).toContainText("Resumed authoring inventory");
    const id = (await reply.innerText()).match(/Resumed authoring inventory ([0-9a-f-]+)/)[1];
    await expect(reply).not.toContainText("inspection only");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await page.reload();
    await page.getByRole("button", { name: "PLease upload all the created templates now.", exact: true }).click();
    await expect(page.locator(".message.assistant").last()).toContainText("Resumed authoring inventory " + id);
    await send(page, "Continue authoring where it stopped.");
    await expect(page.locator(".message.assistant").last()).toContainText("Resumed authoring inventory " + id);
    await expect(page.locator(".message.assistant").last()).not.toContainText("TOOL_RESULT_UNCONFIRMED");
});

test("an active modelling task renews its session in a background tab beyond thirty minutes", async ({ page }) => {
    await page.clock.install();
    await login(page);
    let renewals = 0,
        finish;
    const held = new Promise((resolve) => (finish = resolve));
    await page.route("**/chat/auth/keepalive", (route) => {
        renewals++;
        return route.fulfill({ json: { expires: Date.now() + 1800000 } });
    });
    await page.route("**/chat/api/conversations/*/messages", async (route) => {
        await held;
        await route.fulfill({ contentType: "text/event-stream", body: 'data: {"type":"done"}\n\n' });
    });
    await page
        .getByRole("textbox", { name: "Message the modelling assistant" })
        .fill("Continue building the remaining templates");
    await page.getByRole("button", { name: "Send message", exact: true }).click();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeVisible();
    await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => true }));
    for (let i = 0; i < 31; i++) await page.clock.fastForward(60000);
    await expect.poll(() => renewals).toBe(31);
    finish();
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toHaveCount(0);
    await page.clock.fastForward(120000);
    expect(renewals).toBe(31);
});

async function organisationBrowserFixture(page, owner = false) {
    const id = "11111111-1111-4111-8111-111111111111",
        requests = [];
    const current = {
        id,
        name: "Synthetic hospital",
        domain: "hospital.example",
        status: "active",
        membership: { role: "admin", status: "active" },
        members: [
            {
                identity: "a".repeat(64),
                name: "Alice",
                email: "alice@hospital.example",
                role: "admin",
                status: "active",
            },
            {
                identity: "b".repeat(64),
                name: "Bob",
                email: "bob@hospital.example",
                role: "contributor",
                status: "active",
            },
        ],
        requests: [{ id: "request-b", name: "Candidate", email: "candidate@hospital.example" }],
    };
    const state = {
        platformOwner: owner,
        emailVerified: true,
        notificationsConfigured: true,
        organisations: [
            current,
            ...Array.from({ length: 12 }, (_, i) => ({
                id: "other-" + i,
                name: "Other organisation " + i,
                domain: "other.example",
                status: "active",
            })),
        ],
        suggestions: [{ id: "suggestion", name: "Hospital education", domain: "hospital.example" }],
        blockedDomains: [],
    };
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: { authenticated: true, organisationsEnabled: true, csrf: "fixture", activeOrganisation: null },
        }),
    );
    await page.route("**/chat/api/organisations**", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (route.request().method() === "GET") return route.fulfill({ json: state });
        const operation = path.split("/").at(-1),
            input = route.request().postDataJSON();
        requests.push({ operation, input });
        if (operation === "invite") return route.fulfill({ json: { token: "c".repeat(64), emailQueued: false } });
        if (operation === "invite-organisation") {
            state.organisationInvitations = [
                {
                    id: "onboarding",
                    name: input.name,
                    email: input.email,
                    status: "pending",
                    expires: Math.floor(Date.now() / 1000) + 604800,
                },
            ];
            return route.fulfill({ json: { token: "d".repeat(64), emailQueued: false } });
        }
        if (operation === "revoke-organisation-invitation") state.organisationInvitations[0].status = "revoked";
        if (operation === "suspend-member")
            current.members.find((m) => m.identity === input.member).status = input.suspended ? "suspended" : "active";
        if (operation === "decide-join") current.requests = [];
        if (operation === "block-domain")
            state.blockedDomains = input.suspended ? [{ domain: input.domain, reason: input.reason }] : [];
        return route.fulfill({ json: operation === "select" ? { selected: input.organisation } : state });
    });
    return { id, requests, state };
}
test("organisation workspace requests membership without granting access and creates separate organisations", async ({
    page,
}) => {
    const fixture = await organisationBrowserFixture(page);
    await page.goto("/chat/organisations/");
    await expect(page.getByRole("heading", { name: "Organisation and team", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Platform administration", exact: true })).toBeHidden();
    await page.getByRole("button", { name: "Request to join", exact: true }).click();
    expect(fixture.requests.at(-1)).toEqual({ operation: "request-join", input: { organisation: "suggestion" } });
    await page.getByLabel("Organisation name", { exact: true }).fill("A separate hospital team");
    await page.getByRole("button", { name: "Create organisation", exact: true }).click();
    expect(fixture.requests.at(-1)).toEqual({ operation: "create", input: { name: "A separate hospital team" } });
    expect(browserErrors).toEqual([]);
});
test("organisation administrators review join roles, suspend members and generate recipient-bound invitation links", async ({
    page,
}) => {
    const fixture = await organisationBrowserFixture(page);
    await page.goto("/chat/organisations/");
    await page.getByRole("button", { name: "Team", exact: true }).click();
    const candidate = page.getByRole("row").filter({ hasText: "candidate@hospital.example" });
    await candidate.getByRole("combobox").selectOption("viewer");
    await candidate.getByRole("button", { name: "Approve", exact: true }).click();
    expect(fixture.requests.at(-1)).toEqual({
        operation: "decide-join",
        input: { organisation: fixture.id, request: "request-b", approve: true, role: "viewer" },
    });
    const bob = page.getByRole("row").filter({ hasText: "bob@hospital.example" });
    await bob.getByRole("button", { name: "Suspend membership", exact: true }).click();
    await expect(bob).toContainText("suspended");
    await page.getByLabel("Invite by email", { exact: true }).fill("colleague@partner.example");
    await page.getByRole("button", { name: "Create invitation", exact: true }).click();
    expect(fixture.requests.at(-1)).toEqual({
        operation: "invite",
        input: { organisation: fixture.id, email: "colleague@partner.example", role: "contributor" },
    });
    await expect(page.getByLabel("Invitation link", { exact: true })).toHaveValue(/#invite=c{64}$/);
    await expect(
        page.getByText("Invitation link created. Share it directly with the named recipient.", { exact: true }),
    ).toBeVisible();
    expect(browserErrors).toEqual([]);
});
test("Keycloak owners get a paginated directory and explicit domain suspension controls on mobile", async ({
    page,
}) => {
    const fixture = await organisationBrowserFixture(page, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/chat/organisations/");
    await page.getByRole("button", { name: "Platform administration", exact: true }).click();
    await expect(page.locator("#platform-list")).toContainText("1–10 of 13");
    await page.locator("#platform-list").getByRole("button", { name: "Next", exact: true }).click();
    await expect(page.locator("#platform-list")).toContainText("11–13 of 13");
    await page.getByLabel("Domain", { exact: true }).fill("hospital.example");
    await page.locator("#domain-block").getByLabel("Reason", { exact: true }).fill("Synthetic access suspension");
    await page.getByRole("button", { name: "Block domain", exact: true }).click();
    expect(fixture.requests.at(-1)).toEqual({
        operation: "block-domain",
        input: { domain: "hospital.example", reason: "Synthetic access suspension", suspended: true },
    });
    await expect(page.locator("#blocked-domains")).toContainText("hospital.example");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(browserErrors).toEqual([]);
});
test("organisation page has no detected WCAG AA violations in workspace and team views", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await organisationBrowserFixture(page, true);
    await page.goto("/chat/organisations/");
    for (const name of ["Workspaces", "Team", "Platform administration"]) {
        await page.getByRole("button", { name, exact: true }).click();
        const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
        expect(results.violations).toEqual([]);
    }
});

test("owners invite a first organisation administrator without creating a workspace membership", async ({ page }) => {
    const fixture = await organisationBrowserFixture(page, true);
    await page.goto("/chat/organisations/");
    await page.getByRole("button", { name: "Platform administration", exact: true }).click();
    await page
        .locator("#invite-organisation")
        .getByRole("textbox", { name: "Invited organisation name", exact: true })
        .fill("Independent partner");
    await page.getByLabel("First administrator email", { exact: true }).fill("admin@partner.example");
    await page.getByRole("button", { name: "Create organisation invitation", exact: true }).click();
    await expect(page.getByLabel("Organisation invitation link", { exact: true })).toHaveValue(/#invite=d{64}$/);
    expect(fixture.requests.at(-1)).toEqual({
        operation: "invite-organisation",
        input: { name: "Independent partner", email: "admin@partner.example" },
    });
    await expect(page.locator("#organisation-invitations")).toContainText("pending");
    await page.getByRole("button", { name: "Revoke invitation", exact: true }).click();
    await page.locator("#decision").getByLabel("Reason", { exact: true }).fill("Replace the intended recipient");
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.locator("#organisation-invitations")).toContainText("revoked");
    await page.getByRole("button", { name: "Workspaces", exact: true }).click();
    await expect(page.locator("#workspace-list")).not.toContainText("Independent partner");
    expect(browserErrors).toEqual([]);
});

test("visual guide combines openEHR and FHIR without duplicate standard-specific workflows", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.setViewportSize({ width: 1920, height: 1200 });
    await page.goto("/chat/#help-flow");
    const guide = page.locator(".guide-flow");

    await expect(guide.getByRole("heading", { name: "From clinical need to reviewed models", level: 2 })).toBeVisible();
    await expect(guide.getByRole("heading", { name: "Your modelling workflow", exact: true })).toHaveCount(0);
    await expect(guide.getByRole("list", { name: "Modelling overview" })).toBeVisible();
    expect(
        await guide
            .locator(".mi-stages")
            .evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(" ").length),
    ).toBe(4);
    await expect(guide).toContainText("Optional · when needed");
    await expect(guide).toContainText("Choose either standard.");
    await expect(guide.locator(".mi-caption")).toContainText(
        "A technical pass or repository save is not clinical approval.",
    );
    await guide
        .locator(".modelling-infographic")
        .screenshot({ path: test.info().outputPath("guide-overview-desktop.png") });
    expect(
        await guide.locator(".mi-hero h2").evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
    ).toBeGreaterThanOrEqual(29);
    await expect(guide.getByRole("radio")).toHaveCount(2);
    await expect(guide.getByRole("radio", { name: "openEHR", exact: true })).toHaveCount(0);
    await expect(guide.getByRole("radio", { name: "FHIR", exact: true })).toHaveCount(0);
    await expect(guide.getByRole("link", { name: "Open Archetype Designer", exact: true })).toHaveAttribute(
        "href",
        "https://tools.openehr.org/designer/",
    );
    for (const [choice, title] of [
        ["Modelling", "Modelling overview"],
        ["Organisations", "Organisation onboarding workflow"],
    ]) {
        await guide.getByRole("radio", { name: choice, exact: true }).check();
        await expect(guide.getByRole("list", { name: title })).toBeVisible();
        const results = await new AxeBuilder({ page }).include(".guide-flow").withTags(["wcag2a", "wcag2aa"]).analyze();
        expect(results.violations).toEqual([]);
    }
    await guide.getByRole("radio", { name: "Modelling", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(guide.getByRole("radio", { name: "Organisations", exact: true })).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    await guide.getByRole("radio", { name: "Modelling", exact: true }).check();
    await guide.screenshot({ path: test.info().outputPath("guide-overview-mobile.png") });
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await expect(guide).toContainText("A technical pass or repository save is not clinical approval.");
    const dark = await new AxeBuilder({ page }).include(".guide-flow").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(dark.violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(browserErrors).toEqual([]);
});

test("Gmail accounts are shown invitation-only guidance without domain-based organisation suggestions", async ({
    page,
}) => {
    const fixture = await organisationBrowserFixture(page, true);
    fixture.state.personalEmailDomain = true;
    fixture.state.suggestions = [];
    fixture.state.organisations[0].domain = "gmail.com";
    fixture.state.organisations[0].domainMatching = false;
    await page.goto("/chat/organisations/");
    await expect(page.getByRole("heading", { name: "Join by invitation", exact: true })).toBeVisible();
    await expect(page.locator("#domain-suggestions-hint")).toContainText("Gmail do not connect you to an organisation");
    await expect(page.getByRole("button", { name: "Request to join", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Platform administration", exact: true }).click();
    await expect(
        page.locator("#platform-list").getByRole("row").filter({ hasText: "Synthetic hospital" }),
    ).toContainText("Invitation only");
    expect(browserErrors).toEqual([]);
});

test("platform links keep a consistent active state across modelling and organisation pages", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.goto("/chat/#help-flow");
    let nav = page.getByRole("navigation", { name: "Platform workspaces", exact: true });
    await expect(nav.getByRole("link", { name: "Modelling", exact: true })).toHaveAttribute("aria-current", "page");
    await page
        .locator(".application-titlebar")
        .screenshot({ path: test.info().outputPath("platform-switch-modelling.png") });
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await nav.evaluate(async (node) => {
            await Promise.all(
                node.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})),
            );
        });
        const result = await new AxeBuilder({ page })
            .include(".workspace-switcher")
            .withTags(["wcag2a", "wcag2aa"])
            .analyze();
        expect(result.violations).toEqual([]);
    }
    await nav.getByRole("link", { name: "Organisation", exact: true }).click();
    await expect(page).toHaveURL(/\/chat\/organisations\/$/);
    nav = page.getByRole("navigation", { name: "Platform workspaces", exact: true });
    await expect(nav.getByRole("link", { name: "Organisation", exact: true })).toHaveAttribute("aria-current", "page");
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await nav.evaluate(async (node) => {
            await Promise.all(
                node.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => {})),
            );
        });
        const result = await new AxeBuilder({ page })
            .include(".workspace-switcher")
            .withTags(["wcag2a", "wcag2aa"])
            .analyze();
        expect(result.violations).toEqual([]);
    }
    await page.locator("header").screenshot({ path: test.info().outputPath("platform-switch-organisation.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await nav.getByRole("link", { name: "Modelling", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/chat\/$/);
    await expect(
        page
            .getByRole("navigation", { name: "Platform workspaces", exact: true })
            .getByRole("link", { name: "Modelling", exact: true }),
    ).toHaveAttribute("aria-current", "page");
});

test("help deep links keep headings inside the visible pane after direct load and refresh", async ({ page }) => {
    for (const viewport of [
        { width: 1440, height: 1000 },
        { width: 390, height: 844 },
    ]) {
        await page.setViewportSize(viewport);
        for (const target of ["help-flow", "help-save"]) {
            await page.goto("/chat/#" + target);
            for (const refresh of [false, true]) {
                if (refresh) await page.reload();
                await expect
                    .poll(() =>
                        page.evaluate((id) => {
                            const heading = document.getElementById(id).getBoundingClientRect();
                            const pane = document.getElementById("panel-help").getBoundingClientRect();
                            const bars = document.querySelector(".application-menu").getBoundingClientRect();
                            return (
                                heading.height > 0 &&
                                heading.top >= Math.max(pane.top, bars.bottom) &&
                                heading.bottom <= pane.bottom
                            );
                        }, target),
                    )
                    .toBe(true);
                await expect(page.locator("#" + target)).toBeFocused();
            }
        }
    }
});

test("read-only models distinguish local and remote sources and preserve real hierarchy in tree and mind map", async ({
    page,
}) => {
    await login(page);
    let unrelatedGovernanceReads = 0;
    await page.route("**/chat/api/reviews?project=chat_*", async (route) => {
        unrelatedGovernanceReads++;
        await route.fulfill({ json: { items: [] } });
    });
    const file = {
        path: "PhD/templates/opt/scales.opt",
        revision: "c".repeat(40),
        ref: "d".repeat(40),
        sha256: "e".repeat(64),
        content: "<template/>",
        source: "remote",
        repository: { id: "repo-id" },
        status: "DRAFT",
        metadata: {},
    };
    const nodes = [
        { index: 0, parent_index: null, path: "/", rm_type: "COMPOSITION", label: "Assessment encounter" },
        {
            index: 1,
            parent_index: 0,
            path: "/content[at0001]",
            rm_type: "OBSERVATION",
            label: "Reported movement assessment",
            occurrences: "0..*",
            node_id: "at0001",
        },
        { index: 2, parent_index: 1, path: "/content[at0001]/data", rm_type: "HISTORY", label: "Assessment history" },
        {
            index: 3,
            parent_index: 2,
            path: "/content[at0001]/data/items[at0002]",
            rm_type: "ELEMENT",
            label: "Reported item score",
            occurrences: "1..1",
            effective_required: false,
            optional_ancestors: ["/content[at0001]"],
        },
        { index: 4, parent_index: 0, path: "/category", rm_type: "DV_CODED_TEXT", label: "Category" },
        {
            index: 5,
            parent_index: 3,
            path: "/content[at0001]/data/items[at0002]/name",
            rm_type: "DV_TEXT",
            label: "Name",
        },
        {
            index: 6,
            parent_index: 3,
            path: "/content[at0001]/data/items[at0002]/value",
            rm_type: "DV_COUNT",
            label: "Score value",
        },
    ];
    await page.route("**/chat/api/models/projects", (route) =>
        route.fulfill({
            json: {
                projects: [
                    { id: "local", name: "Local work", source: "local" },
                    { id: "chat_project", name: "PhD", source: "remote" },
                ],
            },
        }),
    );
    await page.route("**/chat/api/models/project?*", (route) => route.fulfill({ json: { artifacts: [file] } }));
    await page.route("**/chat/api/models/artifact?*", (route) => route.fulfill({ json: file }));
    await page.route("**/chat/api/models/structure?*", (route) =>
        route.fulfill({
            json: {
                nodes,
                validation: {
                    valid: true,
                    checks: { clinical_review: "NOT_EXECUTED" },
                    findings: Array.from({ length: 12 }, (_, index) => ({
                        code: "OPEN_" + index,
                        message: "Unresolved modelling finding " + index,
                    })),
                },
            },
        }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.getByLabel("Show", { exact: true }).selectOption("remote");
    await expect(page.locator("#model-project").locator("option")).toHaveCount(2);
    await expect(page.locator("#model-project")).toHaveValue("chat_project");
    expect(unrelatedGovernanceReads).toBe(0);
    await page.getByRole("button", { name: /scales.opt/ }).click();
    await expect(page.getByRole("tree", { name: "Model hierarchy" })).toBeVisible();
    await expect(page.getByRole("treeitem", { name: "Category Coded text", exact: true })).toBeVisible();
    await expect(page.locator("#model-node-detail dt").filter({ hasText: "Value types" })).toHaveCount(0);
    await page.locator("#model-findings-summary").click();
    await expect(page.locator("#model-findings-summary")).toContainText("12 review items");
    await page.locator("#model-findings-next").click();
    await expect(page.locator("#model-findings-list")).toContainText("Unresolved modelling finding 11");
    await expect(page.locator("#model-findings-page")).toHaveText("Page 2 of 2");
    await page.getByRole("treeitem", { name: /Reported item score/ }).click();
    await expect(page.locator("#model-node-detail")).toContainText("Count (DV_COUNT)");
    await expect(
        page.getByRole("treeitem", { name: /Reported item score/ }).locator(".model-datatype-icon"),
    ).toHaveText("123");
    await expect(page.locator("#model-node-detail")).not.toContainText("Text (DV_TEXT)");
    await expect(page.locator("#model-node-detail")).toContainText("Required through ancestors");
    await expect(page.locator("#model-node-detail")).toContainText("No");
    await page.getByRole("button", { name: "Mind map", exact: true }).click();
    await expect(page.getByRole("group", { name: "Model mind map" })).toBeVisible();
    await page.getByRole("button", { name: "Expand all", exact: true }).click();
    await expect(page.locator(".model-map-branch")).toHaveCount(3);
    await expect(
        page.getByRole("button", { name: /^Reported item score Element/ }).locator(".model-datatype-icon"),
    ).toHaveText("123");
    await expect(page.locator(".model-map-branch")).not.toContainText(["Assessment history"]);
    await expect(page.locator("#application-context .application-pane-heading > span")).toHaveText("Node details");
    expect(
        await page
            .locator("#model-tree")
            .evaluate((element) => element.getBoundingClientRect().bottom < innerHeight - 80),
    ).toBe(true);
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await expect
            .poll(async () =>
                page.locator('[data-model-view="map"]').evaluate((button) => {
                    const style = getComputedStyle(button);
                    const luminance = (color) => {
                        const values = color
                            .match(/\d+/g)
                            .slice(0, 3)
                            .map((value) => {
                                const channel = Number(value) / 255;
                                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                            });
                        return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
                    };
                    const front = luminance(style.color),
                        back = luminance(style.backgroundColor);
                    return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
                }),
            )
            .toBeGreaterThanOrEqual(4.5);
    }
    await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
    await expect(page.locator(".model-map-layer > svg > path")).toHaveCount(2);
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await page.getByLabel("Search model nodes").fill("item score");
    await expect(page.locator(".model-map-branch")).toHaveCount(3);
    await page.getByLabel("Search model nodes").fill("<script>not a node</script>");
    await expect(page.locator("#model-tree")).toContainText("No nodes match");
    await page.getByLabel("Search model nodes").fill("");
    await page.getByRole("button", { name: "Tree", exact: true }).click();
    await page.getByRole("button", { name: "Collapse Reported movement assessment", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: /Reported item score/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Expand Reported movement assessment", exact: true }).click();
    await page.getByRole("treeitem", { name: /Reported item score/ }).focus();
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("treeitem", { name: /Assessment history/ })).toBeFocused();
    await page.getByLabel("Show", { exact: true }).selectOption("local");
    await expect(page.locator("#model-project").locator("option")).toHaveCount(2);
    await expect(page.locator("#model-project")).toHaveValue("local");
    await page.getByLabel("Show", { exact: true }).selectOption("both");
    await expect(page.locator("#model-project").locator("option")).toHaveCount(3);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(browserErrors).toEqual([]);
});

test("local file inspection is explicitly opened, unsaved and read-only", async ({ page }) => {
    const original = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("archetype original local draft")]);
    let inspections = 0;
    await login(page);
    await page.route("**/chat/model-map.mjs", async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await route.continue();
    });
    await page.reload();
    await page.route("**/chat/api/model-viewer", async (route) => {
        expect(await route.request().headerValue("x-csrf-token")).toBeTruthy();
        expect(route.request().postDataJSON().content).toBe(original.toString("utf8"));
        inspections++;
        return route.fulfill({
            json: {
                nodes: [
                    {
                        index: 0,
                        parent_index: null,
                        path: "/",
                        rm_type: "OBSERVATION",
                        label: "Local reported assessment",
                    },
                ],
                validation: { valid: true },
            },
        });
    });
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.getByRole("button", { name: "Open local files", exact: true })).toBeEnabled();
    await page.locator("#local-model-input").setInputFiles({
        name: "assessment.adl",
        mimeType: "text/plain",
        buffer: original,
    });
    await expect(page.locator("#model-state")).toHaveText("LOCAL · UNSAVED");
    await expect(page.getByRole("treeitem", { name: /Local reported assessment/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Discuss in chat", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: /Save|Create archetype|Edit model/ })).toHaveCount(0);
    const pendingDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download source", exact: true }).click();
    const localDownload = await pendingDownload;
    expect(await (await import("node:fs/promises")).readFile(await localDownload.path())).toEqual(original);
    await page
        .locator("#local-model-input")
        .setInputFiles({ name: "unsupported.adl", mimeType: "text/plain", buffer: Buffer.from([0xff, 0xfe, 0x00]) });
    await expect(page.locator("#model-structure-status")).toContainText("UTF-8");
    expect(inspections).toBe(1);
    await page.getByLabel("Show", { exact: true }).selectOption("remote");
    await expect(page.locator("#model-local-area")).toBeHidden();
    expect(browserErrors).toEqual([]);
});

test("model type filter separates template formats from archetype sources and resets pagination", async ({ page }) => {
    await login(page);
    const artifacts = [
        { path: "templates/oet/assessment.oet", revision: "a".repeat(40) },
        { path: "templates/opt/assessment.opt", revision: "b".repeat(40) },
        { path: "archetypes/openEHR-EHR-OBSERVATION.assessment.v0.adl", revision: "c".repeat(40) },
        { path: "requirements/brief.md", revision: "d".repeat(40) },
    ];
    await page.route("**/chat/api/models/project?*", (route) => route.fulfill({ json: { artifacts } }));
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await expect(page.locator("#model-count")).toHaveText("4");
    await page.getByLabel("Artifact type", { exact: true }).selectOption("templates");
    await expect(page.locator("#model-count")).toHaveText("2");
    await expect(page.locator("#model-list")).toContainText("assessment.oet");
    await expect(page.locator("#model-list")).toContainText("assessment.opt");
    await expect(page.locator("#model-list")).not.toContainText("assessment.v0.adl");
    await page.getByLabel("Artifact type", { exact: true }).selectOption("archetypes");
    await expect(page.locator("#model-count")).toHaveText("1");
    await expect(page.locator("#model-list")).toContainText("assessment.v0.adl");
    await expect(page.locator("#model-list")).not.toContainText("assessment.oet");
    await expect(page.locator("#model-page-status")).toContainText("Page 1 of 1");
    await page.getByLabel("Artifact type", { exact: true }).selectOption("all");
    await expect(page.locator("#model-count")).toHaveText("4");
    expect(browserErrors).toEqual([]);
});

test("model findings group secondary translations while preserving errors, review items and exact diagnostics", async ({
    page,
}) => {
    await login(page);
    const translations = Array.from({ length: 12 }, (_, index) => ({
        severity: "warning",
        code: "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
        message: "Incomplete secondary translation",
        evidence: {
            source: "openEHR-EHR-OBSERVATION.assessment.v0",
            language: "fr",
            code: "at" + String(index).padStart(4, "0"),
        },
        missing_fields: ["text", "description"],
        location: "/ontology/fr/at" + String(index).padStart(4, "0"),
    }));
    const findings = [...translations, { ...translations[0] }];
    const authoring = [
        { severity: "error", code: "SOURCE_DECISION", message: "Source decision needs resolution" },
        { id: "edition", description: "Edition remains unverified" },
    ];
    await page.route("**/chat/api/models/structure?*", (route) =>
        route.fulfill({
            json: {
                nodes: [
                    { index: 0, parent_index: null, path: "/", rm_type: "COMPOSITION", label: "Assessment encounter" },
                ],
                validation: {
                    valid: true,
                    findings,
                    language_validation: { primary_language: "en", primary_language_terms: "PASS" },
                    checks: { clinical_review: "NOT_EXECUTED" },
                },
                authoringFindings: { unresolved: authoring },
            },
        }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.locator("#model-list button").first().click();
    await expect(page.locator("#model-findings-summary")).toHaveText("1 error · 1 warning group · 1 review item");
    await page.locator("#model-findings-summary").click();
    await expect(page.locator("#model-findings-context")).toContainText("15 original diagnostic details");
    await expect(page.locator("#model-findings-context")).toContainText("Primary-language terms are complete (en)");
    await page.getByLabel("Show findings", { exact: true }).selectOption("warning");
    await expect(page.locator("#model-findings-list > article")).toHaveCount(1);
    await expect(page.locator("#model-findings-list")).toContainText("12 distinct language/code diagnostics");
    await page.getByText("Exact diagnostic details (12)", { exact: true }).click();
    await expect(page.locator("#model-findings-list")).toContainText("Missing: text, description");
    await expect(page.locator("#model-findings-list")).toContainText("at0000");
    await page.getByRole("button", { name: "Next diagnostic details", exact: true }).click();
    await expect(page.locator("#model-findings-list")).toContainText("at0011");
    await page.getByLabel("Show findings", { exact: true }).selectOption("error");
    await expect(page.locator("#model-findings-list")).toContainText("Source decision needs resolution");
    await page.getByLabel("Show findings", { exact: true }).selectOption("review");
    await expect(page.locator("#model-findings-list")).toContainText("Edition remains unverified");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download diagnostics", exact: true }).click();
    const file = await downloaded;
    const raw = JSON.parse(await (await import("node:fs/promises")).readFile(await file.path(), "utf8"));
    expect(raw.validation.findings).toEqual(findings);
    expect(raw.authoringFindings.unresolved).toEqual(authoring);
    expect(raw.validation.checks.clinical_review).toBe("NOT_EXECUTED");
    expect(browserErrors).toEqual([]);
});

test("failed inspection keeps a compact error summary instead of expanding translation messages into the workspace", async ({
    page,
}) => {
    await login(page);
    const findings = [
        {
            severity: "error",
            code: "PRIMARY_TERM_MISSING",
            message: "Primary English term at0001 is missing",
            evidence: { language: "en", code: "at0001" },
        },
        ...Array.from({ length: 60 }, (_, index) => ({
            severity: "warning",
            code: "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
            message: "Incomplete secondary translation " + index,
            evidence: { source: "openEHR-EHR-OBSERVATION.assessment.v0", language: "fr", code: "at" + index },
            missing_fields: ["text"],
        })),
    ];
    await page.route("**/chat/api/models/structure?*", (route) =>
        route.fulfill({ json: { nodes: [], validation: { valid: false, findings } } }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.locator("#model-list button").first().click();
    await expect(page.locator("#model-structure-status")).toContainText("1 error");
    expect(
        await page.locator("#model-structure-status").evaluate((element) => element.textContent.length),
    ).toBeLessThan(260);
    await expect(page.locator("#model-structure-controls")).toBeHidden();
    await page.locator("#model-findings-summary").click();
    await page.getByLabel("Show findings", { exact: true }).selectOption("error");
    await expect(page.locator("#model-findings-list")).toContainText("Primary English term at0001 is missing");
    expect(browserErrors).toEqual([]);
});

test("mind-map Fit brings every branch inside both viewport dimensions", async ({ page }) => {
    await login(page);
    const nodes = [
        { index: 0, parent_index: null, path: "/", rm_type: "CLUSTER", label: "Assessment" },
        ...Array.from({ length: 12 }, (_, index) => ({
            index: index + 1,
            parent_index: 0,
            path: "/items[at" + index + "]",
            rm_type: "ELEMENT",
            label: "Assessment field " + (index + 1),
        })),
    ];
    await page.route("**/chat/api/models/structure?*", (route) =>
        route.fulfill({ json: { nodes, validation: { valid: true } } }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.locator("#model-list button").first().click();
    await page.getByRole("button", { name: "Mind map", exact: true }).click();
    await expect(page.locator(".model-map-branch")).toHaveCount(13);
    const fit = () =>
        page.locator("#model-tree").evaluate((host) => {
            const bounds = host.getBoundingClientRect();
            return [...host.querySelectorAll(".model-map-branch")].every((branch) => {
                const rect = branch.getBoundingClientRect();
                return (
                    rect.left >= bounds.left - 1 &&
                    rect.top >= bounds.top - 1 &&
                    rect.right <= bounds.right + 1 &&
                    rect.bottom <= bounds.bottom + 1
                );
            });
        });
    expect(await fit()).toBe(false);
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect.poll(fit).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect.poll(fit).toBe(true);
    await page.getByLabel("Search model nodes").fill("no matching node");
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect(page.locator("#model-tree")).toContainText("No nodes match");
    expect(browserErrors).toEqual([]);
});

test("model inspection keeps the exact source available after an empty gateway timeout", async ({ page }) => {
    await login(page);
    await page.route("**/chat/api/models/structure?*", (route) =>
        route.fulfill({ status: 504, body: "", contentType: "text/plain" }),
    );
    await page.getByRole("tab", { name: "Models", exact: true }).click();
    await page.locator("#model-list button").first().click();
    await expect(page.locator("#model-structure-status")).toContainText("incomplete response (HTTP 504)");
    await expect(page.locator("#model-structure-status")).toContainText("original source remains available");
    await expect(page.getByRole("button", { name: "Download source", exact: true })).toBeEnabled();
    await expect(page.locator("#model-tree")).toBeEmpty();
    expect(browserErrors).toEqual([]);
});

test("same-tab recovery never opens the previous draft for another account", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Private draft belonging to the first synthetic account");
    await page.context().clearCookies();
    await page.locator("#send").click();
    await expect(page.locator("#account-dialog")).toBeVisible();
    await page.locator("#oidc-login").click();
    await expect(page.locator("#notice")).toContainText("account or workspace changed");
    await expect(page.locator("#message")).toHaveValue("");
    expect(await page.evaluate(() => sessionStorage.getItem("modivara-signin-recovery"))).toBeNull();
});
test("same-tab sign-in stays on the draft when temporary storage is unavailable", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Keep this draft when storage fails");
    await page.context().clearCookies();
    await page.locator("#send").click();
    await expect(page.locator("#account-dialog")).toBeVisible();
    await page.evaluate(() =>
        Object.defineProperty(window, "indexedDB", {
            get() {
                throw Error("Storage unavailable");
            },
        }),
    );
    await page.locator("#oidc-login").click();
    await expect(page.locator("#identity-auth-notice")).toContainText("Storage unavailable");
    await expect(page.locator("#message")).toHaveValue("Keep this draft when storage fails");
    expect(page.context().pages()).toHaveLength(1);
});
test("same-tab recovery encrypts temporary drafts and consumes them after sign-in", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Synthetic recovery content must not be stored as plaintext");
    await page.context().clearCookies();
    await page.locator("#send").click();
    await page.route("**/chat/auth/login?workspace=modelling&prompt=login", (route) =>
        route.fulfill({ status: 200, body: "Synthetic provider checkpoint", contentType: "text/html" }),
    );
    await page.locator("#oidc-login").click();
    await expect(page.locator("body")).toHaveText("Synthetic provider checkpoint");
    const stored = await page.evaluate(async () => {
        const pointer = JSON.parse(sessionStorage.getItem("modivara-signin-recovery"));
        const db = await new Promise((resolve) => {
            const r = indexedDB.open("modivara-signin-recovery", 1);
            r.onsuccess = () => resolve(r.result);
        });
        const entry = await new Promise((resolve) => {
            const r = db.transaction("drafts").objectStore("drafts").get(pointer.id);
            r.onsuccess = () => resolve(r.result);
        });
        db.close();
        return {
            keys: Object.keys(entry).sort(),
            plaintext: new TextDecoder().decode(entry.ciphertext).includes("Synthetic recovery content"),
        };
    });
    expect(stored.keys).toEqual(["ciphertext", "expires", "id", "iv"]);
    expect(stored.plaintext).toBe(false);
    await page.goto("/chat/auth/login?resume=1");
    await expect(page.locator("#message")).toHaveValue("Synthetic recovery content must not be stored as plaintext");
    await expect(page.locator("#notice")).toContainText("Unsent text is back in its input fields");
    await expect(page.locator("#notice")).not.toContainText("nothing was sent or saved");
    expect(await page.evaluate(() => sessionStorage.getItem("modivara-signin-recovery"))).toBeNull();
});

test("same-tab recovery does not restore a personal draft in a different organisation", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Personal workspace draft");
    await page.route("**/chat/auth/login?workspace=modelling&prompt=login", (route) =>
        route.continue({ url: route.request().url() + "&resume=1&organisation=fixture" }),
    );
    await page.context().clearCookies();
    await page.locator("#send").click();
    await expect(page.locator("#account-dialog")).toBeVisible();
    await page.locator("#oidc-login").click();
    await expect(page.locator("#notice")).toContainText("account or workspace changed");
    await expect(page.locator("#message")).toHaveValue("");
});
test("same-tab recovery expires its temporary copy", async ({ page }) => {
    await login(page);
    await page.locator("#message").fill("Expired temporary synthetic draft");
    await page.context().clearCookies();
    await page.locator("#send").click();
    await page.route("**/chat/auth/login?workspace=modelling&prompt=login", (route) =>
        route.fulfill({ status: 200, body: "Synthetic provider checkpoint", contentType: "text/html" }),
    );
    await page.locator("#oidc-login").click();
    await expect(page.locator("body")).toHaveText("Synthetic provider checkpoint");
    await page.evaluate(() => {
        const pointer = JSON.parse(sessionStorage.getItem("modivara-signin-recovery"));
        pointer.expires = Date.now() - 1;
        sessionStorage.setItem("modivara-signin-recovery", JSON.stringify(pointer));
    });
    await page.goto("/chat/auth/login?resume=1");
    await expect(page.locator("#notice")).toContainText("temporary sign-in draft expired");
    await expect(page.locator("#message")).toHaveValue("");
    expect(await page.evaluate(() => sessionStorage.getItem("modivara-signin-recovery"))).toBeNull();
});

test("explicit sign-out posts provider logout in the same tab without a token in its URL", async ({ page }) => {
    await login(page);
    let received;
    await page.route("**/chat/auth/logout", async (route) => {
        const response = await route.fetch();
        await route.fulfill({
            response,
            json: {
                success: true,
                logout: {
                    url: "https://identity.fixture.invalid/logout",
                    parameters: {
                        client_id: "browser",
                        post_logout_redirect_uri: "http://127.0.0.1:8359/chat/",
                        id_token_hint: "synthetic-id-token",
                    },
                },
            },
        });
    });
    await page.route("https://identity.fixture.invalid/logout", async (route) => {
        received = { method: route.request().method(), url: route.request().url(), body: route.request().postData() };
        await route.fulfill({ status: 200, body: "Synthetic provider session ended", contentType: "text/html" });
    });
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.locator("body")).toHaveText("Synthetic provider session ended");
    expect(received.method).toBe("POST");
    expect(received.url).not.toContain("synthetic-id-token");
    expect(new URLSearchParams(received.body).get("id_token_hint")).toBe("synthetic-id-token");
    expect(page.context().pages()).toHaveLength(1);
    await page.goto("/chat/");
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
});

test("invitation email status distinguishes SMTP acceptance from retryable failure", async ({ page }) => {
    const fixture = await organisationBrowserFixture(page, true);
    fixture.state.organisationInvitations = [
        {
            id: "failed",
            name: "Retry organisation",
            email: "admin@retry.example",
            status: "pending",
            expires: Math.floor(Date.now() / 1000) + 3600,
            delivery: { status: "failed", code: "MAIL_DELIVERY_TIMEOUT", retryAt: Math.floor(Date.now() / 1000) + 60 },
        },
        {
            id: "sent",
            name: "Accepted organisation",
            email: "admin@accepted.example",
            status: "pending",
            expires: Math.floor(Date.now() / 1000) + 3600,
            delivery: { status: "sent", sentAt: new Date().toISOString() },
        },
    ];
    await page.goto("/chat/organisations/");
    await page.getByRole("button", { name: "Platform administration", exact: true }).click();
    const invitations = page.locator("#organisation-invitations");
    await expect(invitations).toContainText("Mail server did not respond in time");
    await expect(invitations).toContainText("retry after");
    await expect(invitations).toContainText("Accepted by mail server");
    await expect(invitations).not.toContainText("Delivered");
});

test("an organisation invitation leads with account creation and retains its token through registration navigation", async ({
    page,
}) => {
    const invitation = "e".repeat(64),
        pages = page.context().pages().length;
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({ json: { authenticated: false, organisationsEnabled: true, oidcEnabled: true } }),
    );
    await page.route("**/chat/auth/register?workspace=organisations", (route) =>
        route.fulfill({ contentType: "text/html", body: "<h1>Create your account</h1>" }),
    );
    await page.goto("/chat/organisations/#invite=" + invitation);
    const entry = page.getByRole("navigation", { name: "Account access" });
    await expect(entry.getByRole("link").first()).toHaveText("Create your account");
    await expect(page.locator("#notice")).toContainText("email address that received this invitation");
    await expect(entry.getByRole("link", { name: "Already registered? Sign in" })).toHaveAttribute(
        "href",
        "/chat/auth/login?workspace=organisations",
    );
    await entry.getByRole("link", { name: "Create your account", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
    expect(page.context().pages()).toHaveLength(pages);
    expect(await page.evaluate(() => sessionStorage.getItem("modivara-invitation"))).toBe(invitation);
    expect(page.url()).not.toContain(invitation);
});

test("FHIR projects reuse workspace Git access and keep their own folder", async ({ page }) => {
    const shared = {
        id: "25f33de4-3b5d-4362-9c9a-5d901477651f",
        kind: "github",
        label: "Clinical models",
        url: "https://github.com/example/clinical-models",
        branch: "main",
        authenticated: true,
    };
    const changes = [];
    let saved = null;
    let accessible = [shared];
    await page.route("**/chat/api/session", (route) =>
        route.fulfill({
            json: {
                authenticated: true,
                allowWrites: true,
                csrf: "synthetic-csrf",
                user: { id: "synthetic-author", name: "Author" },
            },
        }),
    );
    await page.route("**/chat/api/connections", (route) =>
        route.fulfill({ json: { personal: accessible, enterprise: [] } }),
    );
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        const { tool, args } = input;
        if (tool !== "fhir_project") return route.fulfill({ json: { result: {} } });
        if (args.action === "list") return route.fulfill({ json: { result: { items: saved ? [saved] : [] } } });
        if (args.action === "get")
            return route.fulfill({
                json: { result: { project: saved, revision: "synthetic-revision", artifacts: [] } },
            });
        changes.push(input);
        if (!input.confirmation)
            return route.fulfill({
                json: { confirmationRequired: true, confirmation: "synthetic-review", tool, args },
            });
        saved = { ...JSON.parse(args.document), id: args.projectId };
        return route.fulfill({ json: { result: { project: saved, revision: "synthetic-revision", artifacts: [] } } });
    });
    await page.goto("/chat/#fhir");
    await page.getByRole("button", { name: "New FHIR project", exact: true }).click();
    const form = page.locator("#fhir-project-form");
    for (const [field, value] of Object.entries({
        id: "phd-fhir",
        name: "PhD project",
        canonical: "https://example.test/fhir/phd",
        packageId: "org.example.phd",
        publisher: "Research team",
        repositoryRoot: "fhir/phd_project",
    }))
        await form.locator('[name="' + field + '"]').fill(value);
    await form.getByRole("combobox", { name: "Workspace Git connection", exact: true }).selectOption(shared.id);
    await expect(form.locator('[name="repositoryUrl"]')).toHaveValue(shared.url);
    await expect(form.locator('[name="repositoryBranch"]')).toHaveValue("main");
    await expect(form.locator('[name="repositoryRoot"]')).toHaveValue("fhir/phd_project");
    await expect(page.locator("#fhir-repository-status")).toContainText("shared with openEHR");
    await form.getByRole("button", { name: "Review project changes" }).click();
    await expect(page.getByRole("dialog", { name: "Review FHIR change" })).toBeVisible();
    const document = JSON.parse(changes[0].args.document);
    expect(document.repository).toMatchObject({
        connectionId: shared.id,
        url: shared.url,
        branch: "main",
        rootPath: "fhir/phd_project",
    });
    expect(document).not.toHaveProperty("token");
    await page.getByRole("button", { name: "Cancel change", exact: true }).click();
    expect(saved).toBeNull();
    await form.locator('[name="repositoryUrl"]').fill("https://github.com/example/unselected");
    await form.getByRole("button", { name: "Review project changes" }).click();
    await expect(page.locator("#fhir-notice")).toContainText("must match the selected workspace connection");
    expect(changes).toHaveLength(1);
    await form.locator('[name="repositoryUrl"]').fill(shared.url);
    await form.getByRole("button", { name: "Review project changes" }).click();
    await page.getByRole("button", { name: "Confirm exact change", exact: true }).click();
    await expect(page.locator("#fhir-project")).toHaveValue("phd-fhir");
    expect(saved.repository.connectionId).toBe(shared.id);
    expect(saved.repository.rootPath).toBe("fhir/phd_project");
    accessible = [];
    saved = null;
    await page.evaluate(() =>
        document.dispatchEvent(
            new CustomEvent("workspace:session", {
                detail: {
                    authenticated: true,
                    allowWrites: true,
                    csrf: "synthetic-csrf",
                    activeOrganisation: "another-workspace",
                    user: { id: "synthetic-author", name: "Author" },
                },
            }),
        ),
    );
    await page.getByRole("button", { name: "New FHIR project", exact: true }).click();
    await expect(form.locator('[name="repositoryConnection"] option[value="' + shared.id + '"]')).toHaveCount(0);
    await expect(form.locator('[name="repositoryUrl"]')).toHaveValue("");
});

test("chat code and composer guidance retain readable contrast in both themes", async ({ page }) => {
    await login(page);
    await send(page, "show a saved draft");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await page.locator("#thread").evaluate((node) => {
        node.insertAdjacentHTML(
            "beforeend",
            '<div class="message assistant"><div class="message-content"><p>Saved revision <code>123e4567-e89b-42d3-a456-426614174000</code></p><pre><code>{ "resourceType": "Patient" }</code></pre></div></div>',
        );
    });
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        for (const selector of [".message-content p code", ".message-content pre code", "#composer-hint", "#message"]) {
            const ratio = await page
                .locator(selector)
                .last()
                .evaluate((node) => {
                    const rgb = (value) => value.match(/[\d.]+/g).map(Number);
                    const luminance = (color) =>
                        rgb(color)
                            .slice(0, 3)
                            .map((value) => {
                                const channel = value / 255;
                                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
                            })
                            .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
                    let background = node;
                    while (background && rgb(getComputedStyle(background).backgroundColor)[3] === 0)
                        background = background.parentElement;
                    const ink = luminance(getComputedStyle(node).color);
                    const surface = luminance(getComputedStyle(background).backgroundColor);
                    return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05);
                });
            expect(ratio, theme + " " + selector).toBeGreaterThanOrEqual(4.5);
        }
        await page
            .locator(".message-content")
            .last()
            .screenshot({ path: test.info().outputPath("chat-code-" + theme + ".png") });
    }
});

test("FHIR handoff starts a separate chat and requires explicit source linking", async ({ page }) => {
    await login(page);
    await send(page, "Original openEHR work");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    const previous = await page.locator("#thread").innerText();
    await page.evaluate(() =>
        document.dispatchEvent(
            new CustomEvent("workspace:discuss", {
                detail: {
                    standard: "FHIR",
                    prompt: "Model synthetic Patient",
                    clinicalProjectId: null,
                    repository: { rootPath: "project/fhir" },
                },
            }),
        ),
    );
    const dialog = page.getByRole("dialog", { name: "Start a FHIR conversation", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Related openEHR conversation")).toHaveValue("");
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await page.locator("#thread").innerText()).toBe(previous);
    await page.evaluate(() =>
        document.dispatchEvent(
            new CustomEvent("workspace:discuss", {
                detail: {
                    standard: "FHIR",
                    prompt: "Model synthetic Patient",
                    clinicalProjectId: null,
                    repository: { rootPath: "project/fhir" },
                },
            }),
        ),
    );
    await page.getByRole("button", { name: "Start FHIR chat", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Message the modelling assistant" })).toHaveValue(
        /independent FHIR task/,
    );
    await expect(page.locator("#thread")).not.toContainText("Original openEHR work");
    const response = await page.request.get("/chat/api/conversations");
    const data = await response.json();
    expect(data.conversations.some((chat) => chat.modellingStandard === "FHIR")).toBe(true);
    expect(data.conversations.some((chat) => chat.title === "Original openEHR work")).toBe(true);
});

test("read-only FHIR views retain slices, inherited constraints and artifact-specific content", async ({ page }) => {
    await page.goto("/chat/");
    await page.evaluate(async () => {
        const { renderFhirViews } = await import("/chat/fhir-view.js");
        const host = document.createElement("section");
        host.id = "fixture-fhir-view";
        document.body.append(host);
        renderFhirViews(host, {
            resourceType: "StructureDefinition",
            type: "Patient",
            differential: {
                element: [
                    { id: "Patient", path: "Patient" },
                    {
                        id: "Patient.identifier",
                        path: "Patient.identifier",
                        min: 1,
                        max: "*",
                        type: [{ code: "Identifier" }],
                    },
                    {
                        id: "Patient.identifier:synthetic",
                        path: "Patient.identifier",
                        sliceName: "synthetic",
                        min: 1,
                        max: "1",
                    },
                    {
                        id: "Patient.identifier:synthetic.system",
                        path: "Patient.identifier.system",
                        type: [{ code: "uri" }],
                        fixedUri: "https://example.org/synthetic",
                    },
                ],
            },
            snapshot: {
                element: [
                    { id: "Patient", path: "Patient", min: 0, max: "*" },
                    { id: "Patient.active", path: "Patient.active", min: 0, max: "1", type: [{ code: "boolean" }] },
                ],
            },
        });
    });
    const view = page.locator("#fixture-fhir-view");
    await expect(view.getByRole("tab", { name: "Differential", exact: true })).toHaveAttribute("aria-selected", "true");
    await view.locator("summary").filter({ hasText: "Patient" }).first().click();
    await view.locator("summary").filter({ hasText: "identifier" }).first().click();
    await expect(view.locator("summary").filter({ hasText: "slice: synthetic" })).toBeVisible();
    await view.locator("summary").filter({ hasText: "slice: synthetic" }).click();
    await view.locator("summary").filter({ hasText: "system" }).click();
    await expect(view).toContainText("https://example.org/synthetic");
    await expect(view).toContainText("inherited..inherited");
    await view.getByRole("tab", { name: "Snapshot", exact: true }).click();
    await view.locator('[role="tabpanel"]:visible summary').first().click();
    await expect(view.getByLabel("boolean", { exact: true })).toBeVisible();
    await view.getByRole("tab", { name: "Snapshot", exact: true }).press("ArrowRight");
    await expect(view.getByRole("tab", { name: "Snapshot table", exact: true })).toBeFocused();
    await expect(view.getByRole("table")).toContainText("Patient.active");
    await page.evaluate(async () => {
        const { renderFhirViews } = await import("/chat/fhir-view.js");
        const host = document.querySelector("#fixture-fhir-view");
        host.replaceChildren();
        renderFhirViews(host, {
            resourceType: "ValueSet",
            compose: {
                include: [
                    {
                        system: "https://example.org/codes",
                        filter: [{ property: "concept", op: "is-a", value: "parent" }],
                    },
                ],
            },
            expansion: {
                total: 150,
                offset: 50,
                contains: Array.from({ length: 75 }, (_, n) => ({
                    code: "code-" + n,
                    display: n === 0 ? "<img src=x onerror=alert(1)>" : "Concept " + n,
                })),
            },
        });
    });
    await expect(view).toContainText("partial expansion");
    await expect(view.getByRole("table", { name: "Returned expansion concepts" }).locator("tbody tr")).toHaveCount(50);
    await view.getByRole("button", { name: "Next", exact: true }).last().click();
    await expect(view.getByRole("table", { name: "Returned expansion concepts" }).locator("tbody tr")).toHaveCount(25);
    await view.getByRole("searchbox", { name: "Filter returned expansion concepts" }).fill("code-74");
    await expect(view.getByRole("table", { name: "Returned expansion concepts" }).locator("tbody tr")).toHaveCount(1);
    expect(await view.locator("img,textarea,[contenteditable=true]").count()).toBe(0);
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await view.screenshot({ path: test.info().outputPath("fhir-readonly-" + theme + ".png") });
    }
});

test("FHIR artifact views expose terminology, questionnaire, mapping and guide content without editing", async ({
    page,
}) => {
    await page.goto("/chat/");
    const cases = [
        [
            {
                resourceType: "CodeSystem",
                concept: [{ code: "parent", concept: [{ code: "child", display: "Child concept" }] }],
            },
            "Concepts",
            "Child concept",
        ],
        [
            {
                resourceType: "Questionnaire",
                item: [
                    {
                        linkId: "group",
                        type: "group",
                        item: [{ linkId: "score", type: "integer", text: "Reported score", required: true }],
                    },
                ],
            },
            "Items",
            "Reported score",
        ],
        [
            {
                resourceType: "ConceptMap",
                group: [
                    {
                        source: "https://example.org/a",
                        target: "https://example.org/b",
                        element: [
                            { code: "a", target: [{ code: "b", equivalence: "relatedto", comment: "Review needed" }] },
                        ],
                    },
                ],
            },
            "Mappings",
            "relatedto",
        ],
        [
            {
                resourceType: "ImplementationGuide",
                dependsOn: [{ packageId: "hl7.fhir.r4.core", version: "4.0.1" }],
                definition: { resource: [{ reference: { reference: "StructureDefinition/local" } }] },
            },
            "Contents",
            "hl7.fhir.r4.core",
        ],
        [
            {
                resourceType: "OperationOutcome",
                issue: [
                    {
                        severity: "error",
                        code: "required",
                        diagnostics: "Missing subject",
                        expression: ["Observation.subject"],
                    },
                ],
            },
            "Findings",
            "Missing subject",
        ],
        [{ resourceType: "Patient", id: "synthetic", active: true }, "Content", "synthetic"],
    ];
    for (const [resource, tab, text] of cases) {
        await page.evaluate(async (data) => {
            const { renderFhirViews } = await import("/chat/fhir-view.js");
            let host = document.querySelector("#fixture-fhir-kinds");
            if (!host) {
                host = document.createElement("section");
                host.id = "fixture-fhir-kinds";
                document.body.append(host);
            }
            host.replaceChildren();
            renderFhirViews(host, data);
        }, resource);
        const host = page.locator("#fixture-fhir-kinds");
        await expect(host.getByRole("tab", { name: tab, exact: true })).toHaveAttribute("aria-selected", "true");
        await expect(host.getByRole("tabpanel")).toContainText(text);
        expect(await host.locator("textarea,[contenteditable=true]").count()).toBe(0);
    }
});

test("a new shared-root project starts openEHR work without an unsaved-destination blocker", async ({ page }) => {
    await login(page);
    await page.getByRole("button", { name: "Create project", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Create chat project" });
    await dialog.getByLabel("Project name", { exact: true }).fill("Shared study");
    await expect(dialog.getByLabel("Use separate openEHR and FHIR folders beneath this project root")).toBeChecked();
    await dialog.getByRole("button", { name: "Create project", exact: true }).click();
    await expect(dialog).toBeHidden();
    await send(page, "Build a synthetic assessment draft");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    const listing = await (await page.request.get("/chat/api/conversations")).json();
    const chat = listing.conversations.find((item) => item.title === "Build a synthetic assessment draft");
    const saved = await (await page.request.get("/chat/api/conversations/" + chat.id)).json();
    expect(saved.folder).toBe("Shared-study/openehr");
    expect(saved.modellingStandard).toBe("openEHR");
    const projects = await (await page.request.get("/chat/api/projects")).json();
    expect(projects.projects.find((item) => item.id === saved.project).folder).toBe("Shared-study");
});

test("workspace settings retain readable surfaces and text on every tab in both themes", async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await login(page);
    await send(page, "Check settings contrast");
    await expect(page.getByRole("button", { name: "Stop response", exact: true })).toBeHidden();
    await settings(page);
    const dialog = page.getByRole("dialog", { name: "Workspace settings", exact: true });
    await page.locator("#settings-notice").evaluate((node) => {
        node.hidden = false;
        node.textContent = "Your draft was restored.";
    });
    for (const theme of ["light", "dark"]) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        for (const name of ["AI providers", "Sources & repositories", "Task context"]) {
            await dialog.getByRole("tab", { name, exact: true }).click();
            if (name === "AI providers") {
                const details = dialog.locator("#provider-settings");
                if (!(await details.evaluate((node) => node.open))) await details.locator("summary").click();
            }
            const result = await new AxeBuilder({ page })
                .include("#chat-settings-dialog")
                .withTags(["wcag2a", "wcag2aa"])
                .analyze();
            expect(result.violations).toEqual([]);
            if (theme === "dark") {
                const colors = await dialog.evaluate((node) => ({
                    surface: getComputedStyle(node).backgroundColor,
                    header: getComputedStyle(node.querySelector(".settings-heading")).backgroundColor,
                    tab: getComputedStyle(node.querySelector('[aria-selected="true"]')).backgroundColor,
                }));
                expect(colors.surface).toBe("rgb(41, 56, 47)");
                expect(colors.header).toBe(colors.surface);
                expect(colors.tab).not.toBe("rgb(255, 255, 255)");
            }
            await dialog.screenshot({
                path: test.info().outputPath("settings-" + theme + "-" + name.split(" ")[0] + ".png"),
            });
        }
    }
});
test("FHIR panels clear sign-in notices when projects load through the mapping view", async ({ page }) => {
    const project = {
        id: "status-fixture",
        name: "Status fixture",
        fhirVersion: "4.0.1",
        canonical: "https://example.org/fhir",
        packageId: "test.status",
        version: "0.1.0",
        publisher: "Synthetic",
    };
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        await route.fulfill({
            json: {
                result:
                    input.args.action === "list"
                        ? { items: [project] }
                        : { project, revision: "revision", artifacts: [] },
            },
        });
    });
    await login(page);
    await page.getByRole("tab", { name: "Cross-standard mappings", exact: true }).click();
    await expect(page.locator("#mapping-project")).toHaveValue(project.id);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#fhir-context")).toContainText(project.name);
    await expect(page.locator("#fhir-notice")).toBeEmpty();
    await expect(page.locator("#mapping-notice")).toBeEmpty();
});
test("switching modelling panels during a request clears the originating loading message", async ({ page }) => {
    const project = {
        id: "loading-fixture",
        name: "Loading fixture",
        fhirVersion: "4.0.1",
        canonical: "https://example.org/fhir",
        packageId: "test.loading",
        version: "0.1.0",
        publisher: "Synthetic",
    };
    let releaseList;
    const pending = new Promise((resolve) => (releaseList = resolve));
    await page.route("**/chat/api/fhir/execute", async (route) => {
        const input = route.request().postDataJSON();
        if (input.args.action === "list") await pending;
        await route.fulfill({
            json: {
                result:
                    input.args.action === "list"
                        ? { items: [project] }
                        : { project, revision: "revision", artifacts: [] },
            },
        });
    });
    await login(page);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#fhir-notice")).toContainText("Working");
    await page.getByRole("tab", { name: "Cross-standard mappings", exact: true }).click();
    releaseList();
    await expect(page.locator("#mapping-project")).toHaveValue(project.id);
    await expect(page.locator("#fhir-notice")).toBeEmpty();
    await expect(page.locator("#mapping-notice")).not.toContainText(/Sign in|Working/);
    await page.getByRole("tab", { name: "FHIR modelling", exact: true }).click();
    await expect(page.locator("#fhir-notice")).toBeEmpty();
});
