import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createApplication } from "../src/server.mjs";
import { loadConfig } from "../src/config.mjs";
test("retired integration routes cannot be restored by legacy configuration", async (t) => {
    const dataDir = mkdtempSync(join(tmpdir(), "modivara-retired-runtime-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = {
        ...loadConfig(),
        dataDir,
        enabled: true,
        reviewEnabled: false,
        identityEnabled: false,
        providerEncryptionKey: "ab".repeat(32),
        integrationEnabled: true,
    };
    const auth = {
        identityStore: null,
        session: () => ({ identity: "synthetic", name: "Synthetic", csrf: "fixture" }),
        require: () => ({ identity: "synthetic", name: "Synthetic", csrf: "fixture" }),
    };
    const server = createApplication(config, {
        auth,
        provider: { status: () => [], close() {} },
        mcpFactory: () => ({ tools: async () => [], close: async () => {} }),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    config.origin = "http://127.0.0.1:" + server.address().port;
    for (const path of [
        "/chat/integration/",
        "/chat/integration/mcp",
        "/chat/api/integration/projects",
        "/chat/api/integration/jobs",
        "/chat/api/managed/v1/channels/" + "a".repeat(64) + "/submissions",
    ])
        assert.equal((await fetch(config.origin + path)).status, 404, path);
    const session = await (await fetch(config.origin + "/chat/api/session")).json();
    assert.equal(session.integrationEnabled, false);
    assert.equal(session.integrationReady, false);
    const docker = readFileSync(new URL("../../chat/Dockerfile", import.meta.url), "utf8");
    assert.doesNotMatch(
        docker,
        /integration-build|Modeller\.Processing|Modeller\.Kafka|Modeller\.Extraction|\/app\/integration/,
    );
    const primary = readFileSync(new URL("../../dotnet/Modeller.Mcp/Program.cs", import.meta.url), "utf8");
    assert.doesNotMatch(primary, /WorkspaceProtocol|HumanProof|MODELLER_WORKSPACE_ENABLED/);
});

test("obsolete Integration configuration cannot block the modelling product", () => {
    assert.doesNotThrow(() =>
        loadConfig({ CHAT_INTEGRATION_ENABLED: "true", CHAT_INTEGRATION_APPROVAL_KEYS: "obsolete non-JSON value" }),
    );
});
test("organisation routing can use Keycloak without enabling clinical review screens", () => {
    const config = loadConfig({
        CHAT_PUBLIC_URL: "https://modivara.example",
        CHAT_ORGANISATIONS_ENABLED: "true",
        CHAT_OIDC_ISSUER: "https://identity.example/realms/Modivara",
        CHAT_OIDC_CLIENT_ID: "browser",
        CHAT_OIDC_CLIENT_SECRET: "synthetic-secret",
        CHAT_REVIEW_SIGNING_KEY: "cd".repeat(32),
        CHAT_PROVIDER_ENCRYPTION_KEY: "ab".repeat(32),
    });
    assert.equal(config.organisationsEnabled, true);
    assert.equal(config.reviewEnabled, false);
});
