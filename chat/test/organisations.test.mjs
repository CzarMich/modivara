import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OrganisationClient, organisationIdentity } from "../src/organisations.mjs";
import { PersonalConnections } from "../src/personal-connections.mjs";
import { GLOBAL_IDENTITY } from "../src/access.mjs";
import { Store } from "../src/store.mjs";
import { Shares } from "../src/shares.mjs";
import { WorkspaceTools } from "../src/workspace-tools.mjs";
const org = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const config = {
    organisationsEnabled: true,
    origin: "https://modivara.example",
    reviewApiOrigin: "https://internal.example",
    reviewSigningKey: "s".repeat(64),
    reviewKeyId: "browser",
    sessionSeconds: 1800,
};
const session = () => ({
    name: "Synthetic Alice",
    activeOrganisation: org,
    organisationProfile: { email: "alice@hospital.example", emailVerified: true, platformRoles: ["platform-owner"] },
    reviewIdentity: {
        issuer: "https://identity.example/realms/modivara",
        subject: "alice",
        tenant: "https://identity.example/realms/modivara",
        method: "interactive_oidc",
        roles: ["modelling-modeller"],
        projectScopes: [],
        started: Math.floor(Date.now() / 1000),
    },
});
test("organisation assertions bind verified identity, roles, workspace and exact request bytes", async () => {
    const client = new OrganisationClient(config);
    const token = client.sign(session(), "organisation-mcp", "POST", "/mcp", '{"method":"tools/call"}');
    const [header, payload, signature] = token.split(".");
    const claims = JSON.parse(Buffer.from(payload, "base64url"));
    assert.equal(JSON.parse(Buffer.from(header, "base64url")).typ, "openehr-organisation-mcp+jwt");
    assert.equal(
        signature,
        createHmac("sha256", config.reviewSigningKey)
            .update(header + "." + payload)
            .digest("base64url"),
    );
    assert.equal(claims.body_sha256, createHash("sha256").update('{"method":"tools/call"}').digest("hex"));
    assert.equal(claims.workspace_organisation, org);
    assert.deepEqual(claims.platform_roles, ["platform-owner"]);
    assert.equal(claims.email_verified, true);
    assert.equal(claims.sub, "alice");
    assert.equal(claims.target, "/mcp");
    assert.notEqual(client.sign(session(), "organisation-mcp", "POST", "/mcp", "{}"), token);
    assert.throws(
        () =>
            client.sign(
                { ...session(), organisationProfile: undefined },
                "organisation",
                "POST",
                "/api/v1/organisations/status",
                "{}",
            ),
        /Refresh Keycloak/,
    );
    const active = session();
    active.reviewIdentity.started -= 7200;
    assert(
        client.sign(active, "organisation", "POST", "/api/v1/organisations/status", "{}"),
        "active ordinary work respects the existing absolute lifetime",
    );
});
test("organisation requests propagate actionable permission reasons and recheck each access", async () => {
    const calls = [];
    let suspended = false;
    const client = new OrganisationClient(config, async (url, input) => {
        calls.push({ url, input });
        return new Response(
            JSON.stringify(
                suspended ? { error: { code: "ORGANISATION_SUSPENDED" } } : { active: true, role: "contributor" },
            ),
            { status: suspended ? 403 : 200 },
        );
    });
    await client.authorise(session(), true);
    assert.deepEqual(JSON.parse(calls[0].input.body), { organisation: org, write: true, admin: false });
    suspended = true;
    await assert.rejects(() => client.authorise(session(), true), { code: "ORGANISATION_SUSPENDED", status: 403 });
    assert.equal(calls.length, 2);
});
test("organisation repositories and defaults stay separate from personal and platform connections", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "modivara-org-connections-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const connections = new PersonalConnections({ dataDir: dir, providerEncryptionKey: "ab".repeat(32) });
    const input = {
        kind: "github",
        label: "Platform repository",
        url: "https://github.com/example/platform",
        branch: "main",
        token: "synthetic",
    };
    const shared = connections.add(GLOBAL_IDENTITY, input).connection;
    connections.setWorkspaceDefault(GLOBAL_IDENTITY, shared.id);
    assert.equal(connections.list("personal").length, 1);
    const identity = organisationIdentity(org),
        otherIdentity = organisationIdentity(other);
    assert.deepEqual(connections.list(identity), []);
    assert.throws(() => connections.get(identity, shared.id), /not found/);
    const own = connections.add(identity, {
        ...input,
        label: "Organisation repository",
        url: "https://github.com/example/organisation",
    }).connection;
    connections.setWorkspaceDefault(identity, own.id);
    assert.equal(connections.workspaceDefault(identity).id, own.id);
    assert.equal(connections.workspaceDefault(identity).scope, "organisation");
    assert.equal(connections.workspaceDefault(otherIdentity), null);
    assert.equal(connections.workspaceDefault("personal").id, shared.id);
    const store = new Store(join(dir, "conversations"));
    store.workspaceDestination = (who) => connections.workspaceDefault(who);
    assert.equal(store.destination(identity).repository, own.id);
    assert.equal(store.destination(otherIdentity).repository, null);
    assert.equal(store.destination("personal").repository, shared.id);
    connections.config.organisationsEnabled = true;
    assert.deepEqual(connections.list("new-personal-user"), []);
    assert.equal(connections.workspaceDefault("new-personal-user"), null);
    assert.throws(() => connections.get("new-personal-user", shared.id), /not found/);
    assert.equal(connections.workspaceDefault(identity).id, own.id);
});
test("chat snapshots require the same organisation and legacy personal links cannot open", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "modivara-org-shares-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const store = new Store(dir),
        shares = new Shares(store),
        identity = organisationIdentity(org);
    const conversation = store.create(identity);
    conversation.messages = [{ role: "user", content: "Synthetic modelling requirements" }];
    store.save(identity, conversation);
    const link = shares.create(identity, conversation, org);
    assert.equal(shares.get(link.token, org).messages.length, 1);
    assert.throws(() => shares.get(link.token, other), /not found/);
    assert.throws(() => shares.get(link.token), /not found/);
    assert.throws(() => shares.create("personal", store.create("personal")), /Select an organisation/);
});
test("tool execution rechecks access before any backend call or repository action", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "modivara-org-tools-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    let calls = 0;
    const workspace = new WorkspaceTools(
        {
            call: async () => {
                calls++;
                return {};
            },
        },
        { config: { dataDir: dir, providerEncryptionKey: "ab".repeat(32) } },
        null,
        organisationIdentity(org),
        { id: "synthetic" },
        null,
        false,
    );
    workspace.authorise = async () => {
        throw Object.assign(new Error("Membership suspended"), { status: 403 });
    };
    await assert.rejects(() => workspace.call("template_build_oet", { name: "Synthetic" }), /Membership suspended/);
    await assert.rejects(
        () => workspace.call("personal_repository_save", { content: "synthetic" }),
        /Membership suspended/,
    );
    assert.equal(calls, 0);
});

test("a platform-owner role does not itself grant clinical governance roles", async () => {
    const { oidcRoles } = await import("../src/user-types.mjs");
    assert.deepEqual(oidcRoles(["platform-owner"], "platform"), ["modelling-modeller"]);
});

test("organisation authentication failures explain refresh and retain the exact diagnostic code", async () => {
    const client = new OrganisationClient(
        config,
        async () =>
            new Response(JSON.stringify({ error: { code: "INTERACTIVE_REVIEW_AUTHENTICATION_REQUIRED" } }), {
                status: 401,
            }),
    );
    await assert.rejects(
        () => client.authorise(session()),
        (error) =>
            error.code === "INTERACTIVE_REVIEW_AUTHENTICATION_REQUIRED" &&
            error.status === 401 &&
            /Refresh Keycloak sign-in/.test(error.message),
    );
    const expired = session();
    expired.reviewIdentity.started -= 28801;
    assert.throws(
        () => client.sign(expired, "organisation", "POST", "/api/v1/organisations/status", "{}"),
        /Refresh Keycloak sign-in/,
    );
});
