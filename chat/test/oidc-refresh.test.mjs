import test from "node:test";
import assert from "node:assert/strict";
import { Auth } from "../src/auth.mjs";

const fixture = () => {
    const auth = new Auth({
        issuer: "https://identity.example",
        identityIssuer: "https://stable.example",
        allowedGroups: [],
        reviewRolesClaim: "platform_roles",
        oidcRoleScheme: "platform",
    });
    const session = {
        identity: "https://stable.example\nalice",
        authenticationIssuer: "https://identity.example",
        refreshToken: "synthetic-refresh",
        rolesVerifiedAt: 0,
        started: Date.now() - 120000,
        expires: Date.now() + 1800000,
        reviewIdentity: {
            tenant: "https://stable.example",
            projectScopes: [],
            started: Math.floor(Date.now() / 1000) - 120,
            roles: ["modelling-modeller"],
        },
    };
    auth.sessions.set("session", session);
    return { auth, session };
};
test("parallel refresh rotates once, updates Keycloak roles and preserves authentication age", async () => {
    const { auth, session } = fixture();
    const started = session.started,
        identityStarted = session.reviewIdentity.started;
    let calls = 0;
    auth.refreshTokens = async () => {
        calls++;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
            refresh_token: "synthetic-rotated",
            claims: () => ({
                iss: "https://identity.example",
                sub: "alice",
                email: "alice@hospital.example",
                email_verified: true,
                platform_roles: ["platform-owner"],
            }),
        };
    };
    await Promise.all([auth.refreshSession(session, "session"), auth.refreshSession(session, "session")]);
    assert.equal(calls, 1);
    assert.equal(session.refreshToken, "synthetic-rotated");
    assert.deepEqual(session.organisationProfile.platformRoles, ["platform-owner"]);
    assert.equal(session.started, started);
    assert.equal(session.reviewIdentity.started, identityStarted);
    assert.ok(session.rolesVerifiedAt > Date.now() - 1000);
    await auth.refreshSession(session, "session");
    assert.equal(calls, 1);
});
test("revoked refresh invalidates retained session references and does not expose token", async () => {
    const { auth, session } = fixture();
    auth.refreshTokens = async () => {
        throw { error: "invalid_grant" };
    };
    await assert.rejects(auth.refreshSession(session, "session"), { status: 401 });
    assert.equal(session.expires, 0);
    assert.equal(session.refreshToken, undefined);
    assert.equal(auth.sessions.has("session"), false);
});
test("changed identity cannot inherit a workspace; temporary identity outage preserves saved session", async () => {
    const first = fixture();
    first.auth.refreshTokens = async () => ({ claims: () => ({ iss: "https://identity.example", sub: "another" }) });
    await assert.rejects(first.auth.refreshSession(first.session, "session"), { status: 401 });
    const second = fixture(),
        before = second.session.expires;
    second.auth.refreshTokens = async () => {
        throw new Error("synthetic transport outage");
    };
    await assert.rejects(second.auth.refreshSession(second.session, "session"), { status: 503 });
    assert.equal(second.session.expires, before);
    assert.equal(second.session.rolesVerifiedAt, 0);
});

test("logging out during refresh cannot restore a session or issue a renewed cookie", async () => {
    const { auth, session } = fixture();
    auth.config.origin = "https://modivara.example";
    session.csrf = "fixture";
    const req = {
        headers: { cookie: "ModellingSession=session", origin: auth.config.origin, "x-csrf-token": "fixture" },
    };
    const headers = [];
    const res = { setHeader: (key, value) => headers.push(value) };
    let finish;
    auth.refreshTokens = () =>
        new Promise((resolve) => {
            finish = resolve;
        });
    const renewing = auth.renew(req, res);
    auth.logout(req, res);
    finish({
        refresh_token: "synthetic-rotated",
        claims: () => ({ iss: "https://identity.example", sub: "alice", platform_roles: ["platform-owner"] }),
    });
    await assert.rejects(renewing, { status: 401 });
    assert.equal(auth.sessions.has("session"), false);
    assert.equal(session.expires, 0);
    assert.equal(headers.length, 1);
    assert.match(headers.flat()[0], /Max-Age=0/);
});
