# Modivara runtime boundaries

Modivara retains the C#/.NET 10 application and organisation services, the Node browser/session adapter, and specialised private openEHR and FHIR engines. Integration workers, extraction drivers and operational queues are retired from this product. Their original implementation is preserved in the private, undeployed integration archive.

## Current services

The primary C# application owns modelling repositories, exact model/dependency evidence, terminology operations, governance, organisation membership and access decisions. Keycloak owns registration, authentication and platform-owner role assignment. The browser backend retains encrypted sessions and connections, chat orchestration and exact-request signed assertions. Organisation roles are separate from clinical approval roles.

Internal organisation and governance storage is distinct from clinical/source connections. No clinical/source write is authorised. Patient data must never enter model-provider context, reusable model repositories or provider training.

## Preserved data and identity

Preserve model, governance, browser, CDR and engine volumes, stable identity issuers, subjects, encryption keys and access configuration. A renamed Keycloak realm uses the retained identity namespace; it does not recreate accounts. Existing personal chats remain personal.

Model repositories preserve source bytes, artifact history and concurrency semantics. New organisation workspaces use isolated tenants and explicit membership. Organisation suspension preserves data. See [organisation operations](ORGANISATIONS.md).

## Verification and release

Run domain, protocol, authentication, organisation, browser, real SMTP sink and applicable native standards-engine checks. Verify exact source/dependency hashes, save receipts and repository readback. Technical validation does not establish clinical approval.

Build application images only on hosted CI. Verify immutable images on Dev, promote the exact successful cohort to the existing production namespace, then verify runtime digests and public HTTPS behaviour. Never deploy the archive. Keep historical migration reports as evidence for their recorded revisions, not claims about the current product.
