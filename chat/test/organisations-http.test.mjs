import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApplication } from "../src/server.mjs";
import { loadConfig } from "../src/config.mjs";
const org = "11111111-1111-4111-8111-111111111111",
    other = "22222222-2222-4222-8222-222222222222";
test("HTTP workspaces isolate personal/team chats, inherit team resources and enforce live suspension", async (t) => {
    const dataDir = mkdtempSync(join(tmpdir(), "modivara-org-http-"));
    t.after(() => rmSync(dataDir, { recursive: true, force: true }));
    const config = {
        ...loadConfig(),
        dataDir,
        enabled: true,
        reviewEnabled: true,
        organisationsEnabled: true,
        allowWrites: true,
        providerEncryptionKey: "ab".repeat(32),
        retentionDays: 30,
        maxConcurrentTurns: 4,
    };
    const sessions = new Map(
        ["alice", "bob", "viewer", "outside", "stale"].map((id) => [
            id,
            {
                identity: "https://identity.fixture/realms/stable\n" + id,
                name: id,
                csrf: "fixture",
                reviewIdentity: {
                    issuer: "https://identity.fixture/realms/stable",
                    subject: id,
                    tenant: "https://identity.fixture/realms/stable",
                    roles: ["modelling-modeller"],
                    projectScopes: [],
                    method: "interactive_oidc",
                    started: Math.floor(Date.now() / 1000),
                },
                ...(id === "stale"
                    ? {}
                    : {
                          organisationProfile: {
                              email: id + "@hospital.example",
                              emailVerified: true,
                              platformRoles: ["platform-user"],
                          },
                      }),
            },
        ]),
    );
    const memberships = new Map([
        ["alice:" + org, "admin"],
        ["bob:" + org, "contributor"],
        ["viewer:" + org, "viewer"],
        ["outside:" + other, "admin"],
    ]);
    let suspended = null,
        blocked = false;
    const failure = (message) => Object.assign(new Error(message), { status: 403, code: "ORGANISATION_SUSPENDED" });
    function check(session, id, write = false, admin = false) {
        if (blocked) throw failure("Email domain is suspended.");
        if (!id) return { active: true, role: "personal" };
        if (suspended === id) throw failure("Organisation is suspended.");
        const user = session.reviewIdentity.subject,
            role = memberships.get(user + ":" + id);
        if (!role || (write && role === "viewer") || (admin && role !== "admin"))
            throw failure("Organisation membership does not permit this action.");
        return { organisation: id, active: true, role };
    }
    const organisations = {
        authorise: async (s, write, admin) => check(s, s.activeOrganisation, write, admin),
        request: async (s, op, input = {}) => {
            if (op === "authorise") return check(s, input.organisation, input.write, input.admin);
            if (op === "authorise-personal") return check(s, null);
            if (op === "status") return { organisations: [], suggestions: [], platformOwner: false };
            throw new Error("Unexpected synthetic operation");
        },
    };
    const auth = {
        identityStore: null,
        session: (req) => sessions.get(req.headers["x-fixture-user"]),
        require(req, mutation) {
            const s = this.session(req);
            if (!s) throw Object.assign(new Error("Sign in"), { status: 401 });
            if (mutation && req.headers["x-csrf-token"] !== "fixture")
                throw Object.assign(new Error("CSRF"), { status: 403 });
            return s;
        },
        selectOrganisation(req, id) {
            this.session(req).activeOrganisation = id;
        },
        logout(req) {
            sessions.delete(req.headers["x-fixture-user"]);
        },
    };
    let markStarted;
    const started = new Promise((resolve) => {
        markStarted = resolve;
    });
    const provider = {
        status: () => [{ id: "codex", name: "Synthetic", connected: true }],
        assertConnected() {},
        close() {},
        run: async ({ signal }) => {
            markStarted();
            return new Promise((resolve, reject) =>
                signal.addEventListener(
                    "abort",
                    () => reject(Object.assign(new Error("Access changed"), { code: "USER_STOP" })),
                    { once: true },
                ),
            );
        },
    };
    const mcpFactory = () => ({
        tools: async () => [],
        call: async (name) => ({ structuredContent: { sources: {} } }),
        close: async () => {},
    });
    const server = createApplication(config, { auth, organisations, provider, mcpFactory });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    config.origin = "http://127.0.0.1:" + server.address().port;
    async function request(user, path, method = "GET", input) {
        return fetch(config.origin + "/chat/api/" + path, {
            method,
            headers: {
                "X-Fixture-User": user,
                "Content-Type": "application/json",
                "X-CSRF-Token": "fixture",
                Origin: config.origin,
            },
            body: input === undefined ? undefined : JSON.stringify(input),
        });
    }
    assert.equal((await request("stale", "conversations")).status, 401);
    const personalResponse = await request("alice", "conversations", "POST", { provider: "codex" });
    assert.equal(personalResponse.status, 201);
    const personal = await personalResponse.json();
    assert.equal((await request("alice", "organisations/select", "POST", { organisation: org })).status, 200);
    const teamResponse = await request("alice", "conversations", "POST", { provider: "codex" });
    assert.equal(teamResponse.status, 201);
    const team = await teamResponse.json();
    assert.notEqual(team.id, personal.id);
    assert.equal((await request("bob", "organisations/select", "POST", { organisation: org })).status, 200);
    const list = await (await request("bob", "conversations")).json();
    assert(JSON.stringify(list).includes(team.id));
    assert(!JSON.stringify(list).includes(personal.id));
    assert.equal((await request("outside", "organisations/select", "POST", { organisation: org })).status, 403);
    assert.equal((await request("outside", "conversations/" + team.id)).status, 404);
    assert.equal((await request("viewer", "organisations/select", "POST", { organisation: org })).status, 200);
    assert.equal((await request("viewer", "conversations", "POST", { provider: "codex" })).status, 403);
    const connected = await request("alice", "connections", "POST", {
        kind: "github",
        label: "Team repository",
        url: "https://github.com/example/team",
        branch: "main",
        token: "synthetic-private-token",
    });
    assert.equal(connected.status, 200);
    const visible = await (await request("bob", "connections")).text();
    assert(visible.includes("Team repository"));
    assert(!visible.includes("synthetic-private-token"));
    assert.equal(
        (
            await request("bob", "connections", "POST", {
                kind: "github",
                label: "Forbidden change",
                url: "https://github.com/example/other",
            })
        ).status,
        403,
    );
    const shared = await request("alice", "conversations/" + team.id + "/share", "POST", {});
    assert.equal(shared.status, 201);
    const link = await shared.json();
    assert.equal((await request("bob", "shares/" + link.token)).status, 200);
    assert.equal((await request("outside", "shares/" + link.token)).status, 404);
    await request("alice", "organisations/select", "POST", { organisation: null });
    assert.equal((await request("alice", "conversations/" + personal.id + "/share", "POST", {})).status, 403);
    blocked = true;
    assert.equal((await request("alice", "conversations")).status, 403);
    blocked = false;
    const running = request("bob", "conversations/" + team.id + "/messages", "POST", {
        content: "Synthetic retained-work suspension check.",
    });
    await Promise.race([
        started,
        new Promise((resolve, reject) => setTimeout(() => reject(new Error("Provider did not start")), 5000)),
    ]);
    suspended = org;
    const stream = await (await running).text();
    assert.match(stream, /"type":"done"|"type":"error"/);
    assert.equal((await request("bob", "conversations")).status, 403);
    // Sign-out remains available even when an organisation is suspended.
    const logout = await fetch(config.origin + "/chat/auth/logout", {
        method: "POST",
        headers: {
            "X-Fixture-User": "bob",
            "Content-Type": "application/json",
            "X-CSRF-Token": "fixture",
            Origin: config.origin,
        },
        body: "{}",
    });
    assert.equal(logout.status, 200);
});
