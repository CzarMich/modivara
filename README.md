# Modivara

An openEHR and FHIR Clinical Modelling platform.

Modivara combines an AI-assisted browser workspace and client-neutral MCP tools to discover reusable models, author original drafts, validate openEHR archetypes/templates and FHIR artefacts, review terminology, and save reproducible model packages.

Clinical modelling, technical validation, repository delivery and clinical approval remain separate. Original local models retain provenance and open findings; a successful build never establishes equivalence to a named clinical instrument.

## Workspaces and access

Keycloak handles login, registration and verified identity. Modivara handles organisation workspaces, membership requests, invitations and Admin, Contributor and Viewer roles. Platform-owner roles are assigned only in Keycloak. Matching email domains suggest organisations without granting membership or preventing separate organisations.

Choose personal or organisation workspaces without moving existing personal work. Organisation resources are inherited by approved members, credentials remain private, and chat sharing stays within the organisation. Owners can suspend organisations or block email domains; organisation administrators can suspend memberships without deleting saved work.

See [organisation setup](docs/ORGANISATIONS.md).

## Modelling

- Discover archetypes and templates across configured CKM sources.
- Author openEHR drafts with exact dependencies, fresh revision UUIDs, native compilation and retained diagnostics.
- Create and validate FHIR artefacts using exact release/package versions and the retained FHIR engine.
- Review source coverage, terminology and model changes before confirmed repository saves.
- Export supported source and compiled artefacts with hashes, dependency pins and readback verification.

Keep patient records out of chat, model repositories and general MCP context. The active distribution does not include clinical integration workers, intake brokers or source-database drivers. Its integration-capable snapshot is preserved in a private, undeployed archive. Historical integration reports are not current product capabilities.

## Development and operation

Application services use C#/.NET 10, browser/session orchestration uses Node, and the specialised standards engines are retained. Build application images on hosted CI. Preserve persistent volumes, identity namespaces, approval records, keys and rollback evidence during delivery.

- [Development](docs/development.md)
- [Testing and acceptance](docs/testing.md)
- [Production delivery](docs/FHIR_PRODUCTION_DELIVERY.md)
- [Documentation index](docs/README.md)
- [Contributing](CONTRIBUTING.md)

Independently maintained and developed by Michael Anywar. Licensed under the [MIT License](LICENSE). Preserve [third-party notices](THIRD_PARTY_NOTICES.md), upstream model credits and historical commits.
