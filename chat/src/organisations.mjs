import { createHash, createHmac, randomBytes } from "node:crypto";
import { problem } from "./personal-http.mjs";

export const organisationIdentity = (id) => {
    if (!/^[a-f0-9-]{36}$/.test(id || "")) throw problem("Choose an existing organisation.", 400);
    return "\0modivara/organisation/" + id;
};
const messages = {
    INTERACTIVE_REVIEW_AUTHENTICATION_REQUIRED:
        "Workspace authentication could not be verified. Refresh Keycloak sign-in. Your retained drafts are kept; if this continues, ask the operator to check the identity configuration.",
    VERIFIED_EMAIL_REQUIRED: "Verify your email in Keycloak, then refresh sign-in.",
    ORGANISATION_SUSPENDED: "This organisation is suspended. Contact the platform owner; its saved work is retained.",
    EMAIL_DOMAIN_SUSPENDED: "Access for your email domain is suspended. Contact the platform owner.",
    ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED: "You do not have active membership in this organisation.",
    ORGANISATION_MEMBERSHIP_SUSPENDED: "Your membership is suspended. Contact this organisation’s administrator.",
    ORGANISATION_ROLE_PERMISSION_REQUIRED:
        "This action requires an organisation administrator or a contributor with write access.",
    PLATFORM_OWNER_PERMISSION_REQUIRED: "This action requires the platform-owner role assigned in Keycloak.",
    LAST_ORGANISATION_ADMIN_REQUIRED: "Assign another active administrator before changing the last administrator.",
    INVITATION_EMAIL_PERMISSION_REQUIRED: "Sign in with the verified email address this invitation was sent to.",
    INVITATION_ISSUER_PERMISSION_REQUIRED:
        "This invitation’s issuer no longer has permission. Ask an active organisation administrator for a new invitation.",
    ORGANISATION_INVITATION_PENDING:
        "A pending invitation already exists for this organisation and email. Revoke it before issuing a replacement.",
    INVITATION_ALREADY_ACCEPTED:
        "This invitation has already created an organisation. Manage its access from the organisation directory.",
    INVITATION_NOT_FOUND: "This invitation is invalid, expired or already used.",
    ORGANISATION_INVITATION_REQUIRED: "Ask an administrator for an email invitation to join this organisation.",
};
export class OrganisationClient {
    constructor(config, fetcher = fetch) {
        this.config = config;
        this.fetcher = fetcher;
    }
    sign(session, purpose, method, target, body) {
        const identity = session.reviewIdentity,
            profile = session.organisationProfile,
            now = Math.floor(Date.now() / 1000);
        if (!this.config.organisationsEnabled) throw problem("Organisation workspaces are not enabled.", 503);
        if (
            (session.expires !== undefined && session.expires <= Date.now()) ||
            !identity ||
            identity.method !== "interactive_oidc" ||
            !profile ||
            now - identity.started > 8 * 3600
        )
            throw problem("Refresh Keycloak sign-in to use organisation workspaces.", 401);
        const claims = {
            iss: this.config.origin,
            aud: "openehr-modelling-" + purpose,
            identity_issuer: identity.issuer,
            authentication_issuer: identity.authenticationIssuer || identity.issuer,
            identity_method: identity.method,
            sub: identity.subject,
            tenant: identity.tenant,
            roles: identity.roles,
            project_scopes: identity.projectScopes || [],
            session_started: identity.started,
            roles_verified_at: Math.floor((session.rolesVerifiedAt || identity.started * 1000) / 1000),
            email: profile.email,
            email_verified: profile.emailVerified === true,
            platform_roles: profile.platformRoles || [],
            display_name: session.name,
            workspace_organisation: session.activeOrganisation || null,
            workspace_personal: !session.activeOrganisation,
            iat: now,
            exp: now + 60,
            jti: randomBytes(32).toString("hex"),
            method,
            target,
            body_sha256: createHash("sha256").update(body).digest("hex"),
        };
        const value = [{ alg: "HS256", typ: "openehr-" + purpose + "+jwt", kid: this.config.reviewKeyId }, claims]
            .map((v) => Buffer.from(JSON.stringify(v)).toString("base64url"))
            .join(".");
        return value + "." + createHmac("sha256", this.config.reviewSigningKey).update(value).digest("base64url");
    }
    async request(session, operation, input = {}) {
        if (!/^[a-z-]{1,40}$/.test(operation)) throw problem("Invalid organisation action.");
        const target = "/api/v1/organisations/" + operation,
            body = JSON.stringify(input);
        const response = await this.fetcher(new URL(target, this.config.reviewApiOrigin), {
            method: "POST",
            headers: {
                Authorization: "Bearer " + this.sign(session, "organisation", "POST", target, body),
                "Content-Type": "application/json",
            },
            body,
            redirect: "error",
            signal: AbortSignal.timeout(20000),
        });
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 4 * 1024 * 1024) throw problem("Organisation response exceeds its limit.", 503);
        const result = JSON.parse(Buffer.from(bytes).toString("utf8"));
        if (!response.ok) {
            const code = /^[A-Z_]{1,100}$/.test(result?.error?.code || "")
                ? result.error.code
                : "ORGANISATION_SERVICE_FAILED";
            throw Object.assign(
                problem(messages[code] || "The organisation action could not be completed. " + code, response.status),
                { code },
            );
        }
        return result;
    }
    async authorise(session, write = false, admin = false) {
        if (!session.activeOrganisation)
            return session.organisationProfile ? this.request(session, "authorise-personal", {}) : null;
        return this.request(session, "authorise", { organisation: session.activeOrganisation, write, admin });
    }
}

export const organisationClaims = (session) =>
    session.organisationProfile
        ? {
              roles_verified_at: Math.floor(
                  (session.rolesVerifiedAt || session.reviewIdentity?.started * 1000 || 0) / 1000,
              ),
              workspace_organisation: session.activeOrganisation || null,
              workspace_personal: !session.activeOrganisation,
              email: session.organisationProfile?.email || "",
              email_verified: session.organisationProfile?.emailVerified === true,
              platform_roles: session.organisationProfile?.platformRoles || [],
              display_name: session.name,
          }
        : {};
