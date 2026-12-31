import { oidcRoles } from "./user-types.mjs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { unlinkSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as oidc from "openid-client";
import { IdentityStore } from "./identity-store.mjs";
import { ProviderStore } from "./provider-store.mjs";

export function equal(a, b) {
    return (
        typeof a === "string" &&
        typeof b === "string" &&
        Buffer.byteLength(a) === Buffer.byteLength(b) &&
        timingSafeEqual(Buffer.from(a), Buffer.from(b))
    );
}
function token() {
    return randomBytes(32).toString("hex");
}
export function cookies(req) {
    return Object.fromEntries(
        (req.headers.cookie || "")
            .split(";")
            .map((v) => v.trim().split(/=(.*)/s).slice(0, 2))
            .filter((v) => v.length === 2),
    );
}
export class Auth {
    constructor(config) {
        this.config = config;
        this.sessions = new Map();
        this.sessionStore = config.providerEncryptionKey
            ? new ProviderStore(join(config.dataDir, "browser-sessions"), config.providerEncryptionKey, ["session"])
            : null;
        if (this.sessionStore) {
            for (const name of readdirSync(this.sessionStore.directory)) {
                if (!/^[a-f0-9]{64}-session\.json$/.test(name)) continue;
                const path = join(this.sessionStore.directory, name);
                if (statSync(path).mtimeMs < Date.now() - 8 * 3600000) unlinkSync(path);
            }
        }
        this.workspacePreferences = config.providerEncryptionKey
            ? new ProviderStore(join(config.dataDir, "workspace-preferences"), config.providerEncryptionKey, [
                  "selection",
              ])
            : null;
        this.transactions = new Map();
        this.discovery = null;
        this.refreshes = new Map();
        this.identityStore =
            config.identityEnabled && !config.issuer
                ? new IdentityStore(config.dataDir + "/identity", {
                      issuer: config.localIssuer,
                      sessionSeconds: config.sessionSeconds,
                      encryptionKey: config.identityEncryptionKey,
                  })
                : null;
    }
    cookie(name, value, maxAge) {
        return `${this.config.secure ? "__Host-" : ""}${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.config.secure ? "; Secure" : ""}`;
    }
    value(req, name) {
        return cookies(req)[`${this.config.secure ? "__Host-" : ""}${name}`];
    }
    cleanup() {
        for (const map of [this.sessions, this.transactions])
            for (const [id, data] of map) if (data.expires < Date.now()) map.delete(id);
    }
    async client() {
        if (!this.discovery)
            this.discovery = oidc
                .discovery(new URL(this.config.issuer), this.config.clientId, this.config.clientSecret, undefined, {
                    execute: [oidc.enableNonRepudiationChecks],
                })
                .catch((error) => {
                    this.discovery = null;
                    throw error;
                });
        return this.discovery;
    }
    async login(req, res) {
        this.cleanup();
        if (!this.config.issuer || !this.config.clientId || !this.config.clientSecret)
            throw Object.assign(new Error("Organisation sign-in is not configured. Use local account sign-in."), {
                status: 503,
            });
        if (this.transactions.size >= 1000) throw Object.assign(new Error("Please try again later"), { status: 429 });
        const client = await this.client(),
            id = token(),
            state = oidc.randomState(),
            nonce = oidc.randomNonce(),
            verifier = oidc.randomPKCECodeVerifier();
        const destination =
            !this.config.enabled || new URL(req.url, this.config.origin).searchParams.get("review") === "1"
                ? "/chat/reviews"
                : "/chat/";
        this.transactions.set(id, {
            state,
            nonce,
            verifier,
            destination:
                new URL(req.url, this.config.origin).searchParams.get("workspace") === "organisations"
                    ? "/chat/organisations/"
                    : destination,
            resumeWorkspace: new URL(req.url, this.config.origin).searchParams.get("workspace") === "modelling",
            expires: Date.now() + 300000,
        });
        res.setHeader("Set-Cookie", this.cookie("ModellingLogin", id, 300));
        res.writeHead(302, {
            Location: oidc.buildAuthorizationUrl(client, {
                redirect_uri: this.config.origin + "/chat/auth/callback",
                scope: "openid profile email",
                ...(new URL(req.url, this.config.origin).pathname === "/chat/auth/register"
                    ? { prompt: "create" }
                    : this.value(req, "ModellingRequireLogin") === "1" ||
                        new URL(req.url, this.config.origin).searchParams.get("prompt") === "login"
                      ? { prompt: "login", max_age: "0" }
                      : {}),
                state,
                nonce,
                code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
                code_challenge_method: "S256",
            }).href,
        });
        res.end();
    }
    async callback(req, res) {
        this.cleanup();
        const id = this.value(req, "ModellingLogin"),
            transaction = this.transactions.get(id);
        this.transactions.delete(id);
        if (!transaction || this.sessions.size >= 1000)
            throw Object.assign(new Error("Sign-in expired. Please try again."), { status: 401 });
        const tokens = await oidc.authorizationCodeGrant(await this.client(), new URL(req.url, this.config.origin), {
            pkceCodeVerifier: transaction.verifier,
            expectedState: transaction.state,
            expectedNonce: transaction.nonce,
            idTokenExpected: true,
        });
        const claims = tokens.claims();
        if (!claims?.sub) throw Object.assign(new Error("Sign-in failed"), { status: 401 });
        if (
            this.config.allowedGroups.length &&
            !this.config.allowedGroups.some((group) => Array.isArray(claims.groups) && claims.groups.includes(group))
        )
            throw Object.assign(new Error("Access is not enabled for this account."), { status: 403 });
        const claim = (path) =>
            path
                .split(".")
                .reduce((value, key) => (value && Object.hasOwn(value, key) ? value[key] : undefined), claims);
        const mappedRoles =
            this.config.oidcRoleScheme === "platform" ||
            this.config.reviewEnabled ||
            this.config.cdrEnabled ||
            this.config.organisationsEnabled
                ? oidcRoles(claim(this.config.reviewRolesClaim) ?? [], this.config.oidcRoleScheme)
                : [];
        let reviewIdentity;
        if (this.config.reviewEnabled || this.config.cdrEnabled || this.config.organisationsEnabled) {
            const roles = mappedRoles;
            const tenant = this.config.reviewTenantClaim
                ? claim(this.config.reviewTenantClaim)
                : this.config.identityIssuer || claims.iss;
            const projectScopes = claim(this.config.reviewProjectScopesClaim) ?? [];
            if (
                !Array.isArray(roles) ||
                roles.length > 100 ||
                roles.some((role) => typeof role !== "string" || role.length > 200) ||
                !Array.isArray(projectScopes) ||
                projectScopes.length > 100 ||
                projectScopes.some(
                    (scope) =>
                        typeof scope !== "string" ||
                        !/^(?:projects:admin|projects:create|project:[A-Za-z0-9._-]{1,100}:(?:read|write))$/.test(
                            scope,
                        ),
                ) ||
                typeof tenant !== "string" ||
                !tenant ||
                tenant.length > 300
            )
                throw Object.assign(new Error("Review identity claims are not configured correctly."), { status: 403 });
            reviewIdentity = {
                issuer: this.config.identityIssuer || claims.iss,
                authenticationIssuer: claims.iss,
                subject: claims.sub,
                tenant,
                roles,
                projectScopes,
                started: Math.floor(Date.now() / 1000),
                method: "interactive_oidc",
            };
        }
        const sessionId = token();
        this.sessions.set(sessionId, {
            identity: (this.config.identityIssuer || claims.iss) + "\n" + claims.sub,
            authenticationIssuer: claims.iss,
            ...(this.config.organisationsEnabled
                ? {
                      activeOrganisation:
                          this.workspacePreferences?.get(
                              (this.config.identityIssuer || claims.iss) + "\n" + claims.sub,
                              "selection",
                          )?.credential.activeOrganisation || null,
                  }
                : {}),
            refreshToken: tokens.refresh_token,
            idTokenHint: tokens.id_token,
            rolesVerifiedAt: Date.now(),
            organisationProfile: {
                email: typeof claims.email === "string" ? claims.email : "",
                emailVerified: claims.email_verified === true,
                platformRoles: claim(this.config.reviewRolesClaim) || [],
            },
            name: String(claims.name || claims.preferred_username || "User").slice(0, 160),
            csrf: token(),
            reviewIdentity,
            started: Date.now(),
            expires: Date.now() + this.config.sessionSeconds * 1000,
        });
        this.sessionStore?.set(sessionId, "session", this.sessions.get(sessionId));
        res.setHeader("Set-Cookie", [
            this.cookie("ModellingSession", sessionId, this.config.sessionSeconds),
            this.cookie("ModellingLogin", "", 0),
            this.cookie("ModellingRequireLogin", "", 0),
        ]);
        res.writeHead(302, {
            Location:
                transaction.destination === "/chat/reviews" || !this.config.enabled
                    ? "/chat/reviews"
                    : transaction.resumeWorkspace
                      ? "/chat/"
                      : this.config.organisationsEnabled || transaction.destination === "/chat/organisations/"
                        ? "/chat/organisations/"
                        : "/chat/",
        });
        res.end();
    }
    selectOrganisation(req, id) {
        const session = this.session(req);
        if (!session) throw Object.assign(new Error("Sign in again."), { status: 401 });
        session.activeOrganisation = id || null;
        this.workspacePreferences?.set(session.identity, "selection", { activeOrganisation: id || null });
        const token = this.value(req, "ModellingSession");
        this.sessions.set(token, session);
        this.sessionStore?.set(token, "session", session);
    }
    organisation(session) {
        if (
            this.config.oidcRoleScheme !== "platform" ||
            !session?.reviewIdentity ||
            (session.reviewIdentity.authenticationIssuer || session.reviewIdentity.issuer) !== this.config.issuer
        )
            return null;
        const issuer = new URL(this.config.issuer),
            match = issuer.pathname.match(/^\/realms\/([A-Za-z0-9._-]+)\/?$/);
        if (issuer.protocol !== "https:" || !match) return null;
        return {
            accountUrl: issuer.origin + "/realms/" + match[1] + "/account/",
            administrationUrl: null,
        };
    }
    session(req) {
        this.cleanup();
        const sessionToken = this.value(req, "ModellingSession");
        if (this.identityStore) {
            const local = this.identityStore.localSession(sessionToken);
            if (local) return local;
            const setup = this.identityStore.createSessionForSetup(sessionToken);
            if (setup)
                return {
                    identity: this.config.localIssuer + "\n" + setup.user.id,
                    name: setup.user.displayName,
                    csrf: setup.csrf,
                    expires: setup.expires,
                    user: setup.user,
                    mfaSetupRequired: true,
                    totpSecret: setup.totpSecret,
                    otpAuthUrl: this.otpAuthUrl(setup.totpSecret, setup.user.username),
                };
        }
        if (!sessionToken) return undefined;
        const session = this.sessions.get(sessionToken) || this.sessionStore?.get(sessionToken, "session")?.credential;
        const staleIssuer =
            this.config.identityIssuer &&
            this.config.identityIssuer !== this.config.issuer &&
            session &&
            (session.authenticationIssuer || session.reviewIdentity?.issuer) !== this.config.issuer;
        if (session && (session.expires <= Date.now() || staleIssuer)) {
            this.sessions.delete(sessionToken);
            this.sessionStore?.delete(sessionToken, "session");
            return undefined;
        }
        if (session) this.sessions.set(sessionToken, session);
        return session;
    }
    async localLogin(input, req, res) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = await this.identityStore.login(
            input.username,
            input.password,
            input.otp,
            input.recoveryCode,
            req.socket.remoteAddress || "unknown",
        );
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return { user: result.user, csrf: result.csrf };
    }
    signup(input, req, res) {
        if (!this.identityStore || this.config.signupEnabled === false)
            throw Object.assign(new Error("Self-registration is unavailable."), { status: 403 });
        const result = this.identityStore.signup(
            input.username,
            input.displayName,
            input.password,
            req.socket.remoteAddress || "unknown",
        );
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return {
            user: result.user,
            csrf: result.csrf,
            totpSecret: result.totpSecret,
            otpAuthUrl: this.otpAuthUrl(result.totpSecret, result.user.username),
            mfaSetupRequired: true,
        };
    }
    bootstrap(input, res) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = this.identityStore.bootstrap(input.token, input.username, input.displayName, input.password);
        try {
            unlinkSync(this.config.dataDir + "/owner-bootstrap.token");
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return {
            user: result.user,
            csrf: result.csrf,
            totpSecret: result.totpSecret,
            otpAuthUrl: this.otpAuthUrl(result.totpSecret, result.user.username),
            mfaSetupRequired: true,
        };
    }
    acceptInvite(input, res) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = this.identityStore.acceptInvite(input.token, input.username, input.displayName, input.password);
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return {
            user: result.user,
            csrf: result.csrf,
            totpSecret: result.totpSecret,
            otpAuthUrl: this.otpAuthUrl(result.totpSecret, result.user.username),
            mfaSetupRequired: true,
        };
    }
    recoverWithCode(input, res) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = this.identityStore.recoverWithCode(input.username, input.recoveryCode, input.password);
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return {
            user: result.user,
            csrf: result.csrf,
            totpSecret: result.totpSecret,
            otpAuthUrl: this.otpAuthUrl(result.totpSecret, result.user.username),
            mfaSetupRequired: true,
        };
    }
    completeAccountRecovery(input, res) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = this.identityStore.completeAccountRecovery(input.token, input.password);
        res.setHeader("Set-Cookie", this.cookie("ModellingSession", result.sessionToken, this.config.sessionSeconds));
        return {
            user: result.user,
            csrf: result.csrf,
            totpSecret: result.totpSecret,
            otpAuthUrl: this.otpAuthUrl(result.totpSecret, result.user.username),
            mfaSetupRequired: true,
        };
    }
    finishMfa(req, input) {
        if (!this.identityStore) throw Object.assign(new Error("Local identity is not enabled."), { status: 503 });
        const result = this.identityStore.verifyMfaSetup(this.value(req, "ModellingSession"), input.code);
        return { user: result.user, csrf: result.csrf, recoveryCodes: result.recoveryCodes };
    }
    otpAuthUrl(secret, username) {
        const label = encodeURIComponent("Modivara:" + username);
        return `otpauth://totp/${label}?secret=${secret}&issuer=Modivara&algorithm=SHA1&digits=6&period=30`;
    }
    require(req, mutation = false, allowMfaSetup = false) {
        const session = this.session(req);
        if (!session) throw Object.assign(new Error("Please sign in to continue."), { status: 401 });
        if (session.mfaSetupRequired && !allowMfaSetup)
            throw Object.assign(new Error("Complete multi-factor setup before continuing."), { status: 403 });
        if (
            mutation &&
            (req.headers.origin !== this.config.origin || !equal(req.headers["x-csrf-token"], session.csrf))
        )
            throw Object.assign(new Error("Request could not be verified"), { status: 403 });
        return session;
    }
    logout(req, res) {
        const session = this.require(req, true);
        session.expires = 0;
        session.refreshToken = undefined;
        session.idTokenHint = undefined;
        const sessionToken = this.value(req, "ModellingSession");
        this.sessions.delete(sessionToken);
        this.sessionStore?.delete(sessionToken, "session");
        if (this.identityStore) this.identityStore.revokeSession(sessionToken);
        res.setHeader(
            "Set-Cookie",
            this.config.issuer
                ? [this.cookie("ModellingSession", "", 0), this.cookie("ModellingRequireLogin", "1", 2592000)]
                : this.cookie("ModellingSession", "", 0),
        );
    }
    async providerLogout(session) {
        if (!this.config.issuer || session.user) return null;
        const endpoint = (await this.client()).serverMetadata().end_session_endpoint;
        if (
            !endpoint ||
            new URL(endpoint).protocol !== "https:" ||
            new URL(endpoint).origin !== new URL(this.config.issuer).origin
        )
            throw Error("Provider sign-out is unavailable.");
        return {
            url: endpoint,
            parameters: {
                client_id: this.config.clientId,
                post_logout_redirect_uri: this.config.origin + "/chat/",
                ...(session.idTokenHint ? { id_token_hint: session.idTokenHint } : {}),
            },
        };
    }
    async refreshSession(session, id) {
        if (!this.config.issuer || !session.refreshToken || Date.now() - (session.rolesVerifiedAt || 0) < 60000) return;
        if (this.refreshes.has(id)) return this.refreshes.get(id);
        const pending = (async () => {
            try {
                const tokens = await this.refreshTokens(session.refreshToken);
                if (session.expires <= Date.now() || this.sessions.get(id) !== session)
                    throw Object.assign(new Error("Session ended"), { code: "SESSION_IDENTITY_CHANGED" });
                const claims = tokens.claims();
                const claim = (path) =>
                    path?.split(".").reduce((v, k) => (v && Object.hasOwn(v, k) ? v[k] : undefined), claims);
                const identity = session.reviewIdentity;
                if (
                    !claims?.sub ||
                    claims.iss !== session.authenticationIssuer ||
                    (this.config.identityIssuer || claims.iss) + "\n" + claims.sub !== session.identity ||
                    (this.config.allowedGroups.length &&
                        !this.config.allowedGroups.some(
                            (g) => Array.isArray(claims.groups) && claims.groups.includes(g),
                        ))
                )
                    throw Object.assign(new Error("Identity changed"), { code: "SESSION_IDENTITY_CHANGED" });
                const rawRoles = claim(this.config.reviewRolesClaim) || [];
                const roles = oidcRoles(rawRoles, this.config.oidcRoleScheme);
                const tenant = this.config.reviewTenantClaim
                    ? claim(this.config.reviewTenantClaim)
                    : this.config.identityIssuer || claims.iss;
                const scopes = claim(this.config.reviewProjectScopesClaim) || [];
                if (
                    !Array.isArray(rawRoles) ||
                    rawRoles.length > 100 ||
                    rawRoles.some((r) => typeof r !== "string" || r.length > 200) ||
                    (identity &&
                        (tenant !== identity.tenant ||
                            JSON.stringify(scopes) !== JSON.stringify(identity.projectScopes || [])))
                )
                    throw Object.assign(new Error("Identity changed"), { code: "SESSION_IDENTITY_CHANGED" });
                if (identity) identity.roles = roles;
                session.organisationProfile = {
                    email: typeof claims.email === "string" ? claims.email : "",
                    emailVerified: claims.email_verified === true,
                    platformRoles: rawRoles,
                };
                session.name = String(claims.name || claims.preferred_username || "User").slice(0, 160);
                session.refreshToken = tokens.refresh_token || session.refreshToken;
                session.idTokenHint = tokens.id_token || session.idTokenHint;
                session.rolesVerifiedAt = Date.now();
            } catch (error) {
                if (
                    error.code === "SESSION_IDENTITY_CHANGED" ||
                    error.error === "invalid_grant" ||
                    error.cause?.error === "invalid_grant"
                ) {
                    session.expires = 0;
                    session.refreshToken = undefined;
                    this.sessions.delete(id);
                    this.sessionStore?.delete(id, "session");
                    throw Object.assign(new Error("Please sign in again to continue your saved work."), {
                        status: 401,
                    });
                }
                throw Object.assign(new Error("Keycloak could not refresh your session. Please try again."), {
                    status: 503,
                });
            }
        })();
        this.refreshes.set(id, pending);
        try {
            await pending;
        } finally {
            this.refreshes.delete(id);
        }
    }
    async refreshTokens(refreshToken) {
        return oidc.refreshTokenGrant(await this.client(), refreshToken);
    }
    async renew(req, res) {
        const session = this.require(req, true);
        const token = this.value(req, "ModellingSession");
        await this.refreshSession(session, token);
        if (!session.user && (session.expires <= Date.now() || this.sessions.get(token) !== session))
            throw Object.assign(new Error("Please sign in again to continue your saved work."), { status: 401 });
        let expires;
        if (session.user) expires = this.identityStore.renewSession(token);
        else {
            session.started ??= session.expires - this.config.sessionSeconds * 1000;
            expires = Math.min(Date.now() + this.config.sessionSeconds * 1000, session.started + 8 * 3600000);
            if (expires > Date.now()) session.expires = expires;
            this.sessionStore?.set(token, "session", session);
        }
        if (!expires || expires <= Date.now())
            throw Object.assign(new Error("Please sign in again to continue your saved work."), { status: 401 });
        res.setHeader(
            "Set-Cookie",
            this.cookie("ModellingSession", token, Math.max(1, Math.floor((expires - Date.now()) / 1000))),
        );
        return { expires };
    }
}
