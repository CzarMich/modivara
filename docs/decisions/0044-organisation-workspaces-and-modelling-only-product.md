# Organisation workspaces and the modelling-only product

Status: accepted

Keycloak handles login, registration, verified email and platform-owner role assignment. Multiple platform owners are supported; Modivara has no owner-grant or owner-transfer interface. KEYCLOAK_PLATFORM_OWNER_ROLE selects the trusted role (default platform-owner). Owner actions require Keycloak role claims verified within thirty minutes; active sessions refresh these claims without changing the authentication age for clinical review. Normal active work retains the established bounded eight-hour authentication lifetime and thirty-minute idle renewal.

Modivara manages organisations, memberships, invitations, approvals, routing and audit. Verified corporate domains suggest organisations but grant no access. Domains are not unique; users can create separate organisations with the same domain. Personal-email providers use explicit invitations instead of exposing unrelated organisations.

Admin, Contributor and Viewer memberships are scoped to each organisation. Protect the last active administrator. Invitations are expiring, one-use and bound to the exact verified login email. Retain acceptance digests, and encrypt optional invitation email delivery material with a separate stable operator key. Acknowledge durable notifications only after delivery. SMTP cannot guarantee exactly-once delivery after an uncertain network acknowledgement.

Owners can suspend organisations or explicitly block domains. Organisation suspension affects all members, including other-domain invitees, and preserves data. Membership suspension affects only that organisation. Recheck access in APIs, signed MCP requests, tools and active authoring. Pending approvals never override changed access. Owners see the organisation directory without implicitly gaining membership or private model/repository credentials.

Selecting an organisation opens a distinct storage namespace. Existing personal work is not silently moved or shared. Exact-request assertions bind identity, workspace and body hash. C# rechecks membership and derives the model tenant. Credentials and defaults remain scoped. Chat snapshots require authenticated membership in the same organisation; legacy unrestricted links are unavailable.

The internal transactional SQLite directory uses a retained application PVC and immutable audit rows. Run one application writer with Recreate deployment. Multi-writer storage requires a separately tested migration. AMCDR PostgreSQL remains unchanged.

The integration-capable snapshot is private, archived and undeployed at CzarMich/modivara-integration-archive, revision b81465281d8c5418962b02ce9877e514cd6c00f3. The standalone modeller is paused on Dev and production with persistent data retained. The active product removes Integration routes, executable workers, intake brokers and source-discovery drivers. Retired requirements and historical reports describe the archive, not current capabilities.

Owner-issued organisation onboarding is separate from inviting members into an existing workspace. A verified email-bound, expiring, single-use grant creates the organisation and recipient's first admin membership in one transaction. It grants no membership or content access to platform owners. Other owners may revoke the pending grant; accepted organisations are managed through existing suspension controls. Onboarding grants are durable platform decisions and are not invalidated merely by a later role change of the issuing owner; expiry and explicit revocation control their lifetime. Team invitations retain their existing current-issuer permission checks.
