import test from "node:test";
import assert from "node:assert/strict";
import * as oidc from "openid-client";
import { Auth } from "../src/auth.mjs";
const config = {
    origin: "https://modeller.example",
    issuer: "https://identity.example",
    clientId: "browser",
    clientSecret: "synthetic-client-secret",
    sessionSeconds: 1800,
};
function fixture() {
    const auth = new Auth(config);
    auth.client = async () =>
        new oidc.Configuration(
            {
                issuer: config.issuer,
                authorization_endpoint: config.issuer + "/auth",
                token_endpoint: config.issuer + "/token",
                end_session_endpoint: config.issuer + "/logout",
            },
            config.clientId,
            config.clientSecret,
        );
    return auth;
}
test("explicit logout revokes the local session and requires an interactive next sign-in", async () => {
    const auth = fixture(),
        session = {
            identity: "issuer\nalice",
            csrf: "csrf",
            refreshToken: "synthetic-refresh",
            idTokenHint: "synthetic-id-token",
            expires: Date.now() + 60000,
        };
    auth.sessions.set("current", session);
    const headers = {},
        res = {
            setHeader: (k, v) => (headers[k] = v),
            writeHead: (status, h) => {
                headers.status = status;
                Object.assign(headers, h);
            },
            end: () => {},
        };
    auth.logout(
        { headers: { cookie: "ModellingSession=current", origin: config.origin, "x-csrf-token": "csrf" } },
        res,
    );
    assert.equal(auth.sessions.has("current"), false);
    assert.equal(session.refreshToken, undefined);
    assert.equal(session.idTokenHint, undefined);
    assert(headers["Set-Cookie"].some((value) => value.startsWith("ModellingRequireLogin=1;")));
    await auth.login({ url: "/chat/auth/login", headers: { cookie: "ModellingRequireLogin=1" } }, res);
    const location = new URL(headers.Location);
    assert.equal(location.searchParams.get("prompt"), "login");
    assert.equal(location.searchParams.get("max_age"), "0");
});
test("provider logout uses the discovered endpoint and a POST-ready ID-token hint without refresh tokens or secrets", async () => {
    const auth = fixture();
    const logout = await auth.providerLogout({ idTokenHint: "synthetic-id-token", refreshToken: "synthetic-refresh" });
    assert.equal(logout.url, "https://identity.example/logout");
    assert.deepEqual(logout.parameters, {
        client_id: "browser",
        post_logout_redirect_uri: "https://modeller.example/chat/",
        id_token_hint: "synthetic-id-token",
    });
    assert(!JSON.stringify(logout).includes("synthetic-client-secret"));
    assert(!JSON.stringify(logout).includes("synthetic-refresh"));
    assert.equal(await auth.providerLogout({ user: { id: "native-user" } }), null);
});
test("renewal returns to the modelling workspace and requests a fresh provider login", async () => {
    const auth = fixture(),
        headers = {};
    await auth.login(
        { url: "/chat/auth/login?workspace=modelling&prompt=login", headers: {} },
        { setHeader: (k, v) => (headers[k] = v), writeHead: (s, h) => Object.assign(headers, h), end: () => {} },
    );
    assert.equal(new URL(headers.Location).searchParams.get("prompt"), "login");
    assert.equal([...auth.transactions.values()][0].resumeWorkspace, true);
});

test("invited account creation opens provider registration with the normal state and PKCE safeguards", async () => {
    const auth = fixture(),
        headers = {};
    await auth.login(
        { url: "/chat/auth/register?workspace=organisations", headers: { cookie: "ModellingRequireLogin=1" } },
        { setHeader: (k, v) => (headers[k] = v), writeHead: (status, h) => Object.assign(headers, h), end: () => {} },
    );
    const target = new URL(headers.Location);
    assert.equal(target.searchParams.get("prompt"), "create");
    assert.equal(target.searchParams.has("max_age"), false);
    assert.equal(target.searchParams.get("redirect_uri"), config.origin + "/chat/auth/callback");
    assert.equal(target.searchParams.get("code_challenge_method"), "S256");
    assert(target.searchParams.get("state"));
    assert(target.searchParams.get("nonce"));
    assert.equal([...auth.transactions.values()][0].destination, "/chat/organisations/");
});
