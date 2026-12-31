# Testing and acceptance

Tests establish the behaviour and scope of the exact revision being checked. A source catalogue, schema-only test or saved historical report is not hospital acceptance or clinical approval.

## Functional checks

| Boundary | Entry point | Scope |
|---|---|---|
| Application build | `make compile` | Locked C# dependencies, compiler warnings as errors |
| Requirement drift | `python3 scripts/spec-check.py`; `python3 scripts/spec-check-test.py` | Current IDs, paths, ADRs and derived matrix |
| Application domain | `dotnet/Modeller.Application.Tests` through the pinned SDK | Repository revisions/concurrency, exact imports, governance, traceability, saved build evidence, staged document profiles, XML differences and terminology/binding-plan freshness |
| Primary MCP | `dotnet/tests/application-contracts.py` | Published tool/resource/prompt metadata, actual resource bytes and synthetic operations over HTTP; `--product-smoke` also runs the independent draft/catalogue/binding/traceability workflow |
| Human/authentication adapters | `dotnet/tests/application-auth-contracts.py` and `dotnet/tests/workspace-contracts.py` | Verified identity, project rights, request-bound human proof, fresh writes, exact confirmation and read-only reuse |
| Mapping/private worker | `dotnet/Modeller.Processing.Tests` | Exact arithmetic, source structure, executable examples, confirmation/revocation, reuse invalidation, export and delivery state |
| Durable integration | `chat/test/channel-inbox.test.mjs`, `chat/test/kafka-sources.test.mjs`, `dotnet/tests/worker-snapshot-fixture.py`, `dotnet/tests/kafka-fixture.py`, `OpenEhrDeliveryTests` and `DestinationLeaseTests` | Retained receipts/restart, FIFO/concurrency, private snapshots, actual TLS/SASL broker acknowledgment/crash replay/retention refusal, openEHR HTTP lookup/update/conflicts and persistent write fences; synthetic only |
| Internal audit cutover | `dotnet/tests/storage-contracts.py` | Consistent SQLite backup, exact PostgreSQL event/hash/nonce import, idempotence, conflict rollback and restart persistence |
| Source metadata/plans | `dotnet/Modeller.Database.Tests` | Vendor-neutral catalogues, fingerprints, bounded/parameterised structural plans; no hospital records |
| Terminology HTTPS | `dotnet/tests/terminology-contracts.py` | Actual MCP against disposable authenticated HTTPS fixture: code membership, versions, expansion, translation proposals and exact resource search |
| CDR HTTPS | `dotnet/tests/cdr-contracts.py` | Real C# connection, catalogue array and XML retrieval, credential redaction/encryption; optional installed native-engine query checks, with metadata-only history |
| CKM HTTPS | `dotnet/tests/ckm-contracts.py` | Actual MCP source-specific credentials, federated provenance/window totals, explicit failures and mounted credential rotation |
| SharePoint HTTPS | `dotnet/tests/sharepoint-contracts.py` | OAuth, schema-backed immutable snapshots, historical/binary bytes, revision conflicts and new-adapter readback against a synthetic Graph contract |
| Remote FHIR/IG HTTPS | `dotnet/tests/fhir-remote-contracts.py` | Actual IG login/health/project contracts, bounded definition summaries, original profile bytes, returned resource types and explicitly synthetic validation |
| Browser backend | `npm --prefix chat test` | Sessions, repositories, groups/teams, privacy boundaries and integration orchestration |
| Browser UI | `npm --prefix chat run test:browser` | User workflows, exact reviews, sharing, reuse and viewport behaviour using synthetic fixtures |
| Standards engines | `fhir` acceptance and `engine` test/fixture scripts on hosted CI | Actual compilation/validation with retained scope and exact source/dependency evidence |

Local C# checks use the pinned SDK container in the Makefile. The Python contract runners accept an already compiled service or a hosted-built image. SDK compilation is allowed on Dev; application-image builds belong on hosted CI. Fixtures create temporary synthetic keys/certificates and do not require a personal security key.

Browser workbench acceptance covers functional menus, pane resizing/visibility, theme persistence, dark/light contrast (including repository save reviews/completion messages, tool findings, rendered chat code and composer guidance at a minimum 4.5:1 ratio), compact Accounts controls and page/pane overflow at desktop and mobile widths. Public asset HTTP checks cover content-versioned immutable caching, changed-release invalidation, ETag revalidation and uncached private responses.

## Release gates

[PR validation](../.github/workflows/pr-validation.yml) invokes [.NET runtime validation](../.github/workflows/dotnet-migration.yml), checks deployment boundaries, runs browser tests and builds standards/primary images on hosted runners. Add affected adapter acceptance when changing external provider semantics. Qualification against a real CKM, repository, EHR, database or terminology server requires the permitted installation and its actual credentials/data contract; do not substitute mock results for that evidence.

Keep protocol contracts and original model bytes separate from generated output. Verify persistence and stable identities before/after upgrade. Confirm Dev image digests and health, then promote exactly those images to `deployment-production`. Recheck deployed functionality through the public edge. Do not report production upgraded merely because a branch compiled.

## Deferred security work

The user has deferred vulnerability scanning and attack/load testing. The optional source write-denial fixture and dependency scan jobs are gated by `MODELLER_RUN_SECURITY_VALIDATION`; leave that setting disabled until the user resumes the work. Ordinary functional authentication, permissions, immutable evidence and read-only enforcement still run. Never attack or write-test a real clinical database or production endpoint.

Historical evidence in Git is tied to its recorded revision. Current test counts, assertions and deployment state must come from a current run. Passing tests do not constitute clinical certification or a guarantee that all vulnerabilities have been found.

Keycloak two-type access adds signed platform-role claims and native account-type HTTP/browser acceptance. The separate `Keycloak registration provider` workflow builds the version-matched FormAction JAR and checks actual registration over verified disposable HTTPS, approved domains, default User roles, no account creation for disallowed domains and administrator provisioning outside the policy. It does not alter production or use real personal records.


Generated template and OPT acceptance: [scope, fixtures and semantic comparison](GENERATED_OPT_CONFORMANCE.md).

The native studio gateway is exercised by scripts/test-studio-ingress.py with the pinned Caddy image. It starts the prebuilt gateway with synthetic echo upstreams and verifies application/browser routing, unchanged body hashes, separate studio/model body limits, unrelated-route refusals and a native operation lasting beyond the ordinary 30-second browser timeout. Signed C#/native service acceptance remains in dotnet/tests/studio-contracts.py.


## Bulk authoring and DOCX evidence

Run node --test test/authoring-inventory.test.mjs from chat for durable
five-family workflow and structured DOCX fixtures. Set NATIVE_AUTHORING_ENGINE
to a previously hosted-built, digest-pinned engine image to run the optional
isolated native compilation test. It uses no network, user credentials or real
repository writes. The normal CI suite covers orchestration without requiring
a local image. Native-engine acceptance on hosted CI remains separate.

Do not describe a technical delivery result as clinical approval or proof that
all clinical concepts in an uploaded document were identified. Requirement-path
mapping is a reviewable proposal. Actual terminology, clinical and source-image
limitations remain open findings.

Live additions and planner recovery: run the live-updates, codex, providers, authoring-inventory and build-recovery Node tests. Browser acceptance verifies an enabled composer during execution, delivery receipts, no automatic Stop, and no repeated saved-progress button. These are synthetic workflow checks; clinical review and exact save confirmation remain separate.

Compact workspace actions retain native button semantics, readable labels and visible keyboard focus. Verify desktop/mouse and mobile/touch layouts, light/dark themes, project actions and composer operation; the shared shell applies the same visual treatment to both workspaces.

Durable/local guidance checks cover task-execution restart evidence, selected authoring continuation, native OET routing through WorkspaceTools, honest inspection failure status, immediate action labels, and Leticia's local dialogue/guidance with no API requests. Existing ownership, confirmation, source-isolation, reduced-motion and mobile layout checks remain required.

Family-selection recovery distinguishes rejected arguments from native compiler findings: a corrected selected-family build clears only the earlier selection rejection, while a genuine failed artifact remains unresolved if another artifact succeeds.

Save review outcomes: `chat/test/approval-wait.test.mjs` verifies expiry, late-confirmation refusal and distinct cancellation/interruption before execution. HTTP confirmation tests verify zero writes after cancellation and persisted public diagnostics; browser package review shows the deadline. Waiting does not consume the active modelling-turn budget.

Stale-review regression checks cover early provider completion with an unresolved tool, HTTP review lifetime through confirmation, duplicate/late approval events and rejected confirmation recovery. Browser checks preserve unsent composer text and assert a single explicit POST, with no automatic write replay.

Open findings: authoring-inventory regressions cover continued independent work, retained partial drafts, mandatory concrete options, explicit resolution history, short follow-up scope and enforced access/capability stops. FHIR inventory checks retain per-resource qualification. Template-package checks prove unresolved findings are included in the exact review manifest without changing source hashes or performing writes during preparation. Missing coverage and invalid drafts remain unsavable.

Saved-model readback preserves authoring findings and their resolution options through package loading and successful technical AQL inspection; an imported metadata claim cannot grant clinical approval.

Authoring recovery regressions cover oversized private reports with declared and streamed lengths, exact output hashes, unchanged ordinary response budgets, deferred exact-save reviews, independent inventory progression, durable review state, generated-output retention and immutable Git blob integrity. These synthetic checks do not establish clinical completeness or approve a repository write.

Authoring-intent regressions use the reported upload wording through authenticated HTTP and the browser, retain the same inventory across page refresh, apply live authoring continuations before plan operations, preserve active work through status questions, and enforce explicit inspection/no-save boundaries. Synthetic receipts remain distinct from real repository writes and clinical approval.

Model-build recovery tests exercise exact unique inventory alignment, completed/unknown/single-family refusal, HTTP trace item identity, retirement of repaired selection errors without hiding actual service failures, distinct JSON-RPC internal errors, and production memory-budget preservation. An isolated packaged replay of the retained four/seven-entry investigation request compares bounded application limits without repository or CDR writes.

Browser sessions default to a 30-minute idle expiry (operator setting `CHAT_SESSION_IDLE_SECONDS`, 300–28800 seconds). Active authoring renews the authenticated session even in a background tab; idle hidden tabs do not renew it. Renewal preserves the original authentication age and bounded absolute session lifetime. A disconnected model response is a transport finding, never successful compilation. Exact family recovery retains technical findings until verification and does not override genuine source or access restrictions. Runtime diagnostics retain exception types and stack frames only, excluding tool content, arguments and exception messages.

Recognised technical draft-status annotations are recorded separately from an exact selected model identity. Normalisation retains clinical/source findings and never guesses another family or removes a clinically meaningful qualifier. Diagnostic output uses a bounded non-blocking queue; the privacy and blocked-sink fixture runs in CI.

Saved repository artifacts expose their computed revision/hash metadata before large content. The read-only package verification tool verifies manifest source, pinned dependencies and declared outputs at one immutable commit, returns no artifact bytes, and never claims semantic validation or clinical approval. Its source-free receipts persist across context rotation; repeated pinned reads default to metadata after the first result, with explicit content retrieval available and access rechecked.

A complete package verified on the current branch can establish existing delivery/readback when it exactly matches the retained validated draft and covered requirements. The receipt records verified-existing origin and writePerformed=false, preserves source/clinical findings, and never fabricates a save operation. Historical-only, mismatched, unvalidated or uncovered artifacts cannot establish this delivery evidence. Mutable branch checks are never reused from turn-local receipt caches.

For openEHR existing-package reuse, the OPT hash must also match compilation evidence tied to the exact current draft source; a manifest's own hash assertions alone are insufficient. Missing compiled-output evidence requires one exact retained-draft compilation, not repeated repository reads.

Planning correction regression tests cover review-plus-resolution requests, exact-item audit history, unaffected source gaps, and rejection of authoring operations during a planning-only correction. Explicit read-only, pause, diagnostic and negative instructions remain protected.

Original-local-model checks: C# application tests exercise generated identifiers, primary-language terms, embedded provenance, unknown external editions and missing-engine honesty. UUID tests cover one-field/OET revisions, exact-source reuse, old UUID rejection and concurrent reservations. Browser-backend tests cover checkpoint restart, exact archetypeDraftIds hydration, protected review scope, local source update conflicts and source-incomplete draft delivery without a green compliance result. Run dotnet/tests/oet-contracts.py with --sdk-image and optional --engine-image set to previously hosted-built digests for actual ADL inspection, OET compilation, exact output hashes and invalid RM-attribute rejection. This is synthetic technical acceptance, not clinical or named-scale qualification.

Managed release smoke checks create an isolated synthetic local archetype proposal, validate a one-field revision with a new UUID, and assert rejection of edited bytes using the old UUID. These checks reserve internal UUID metadata but perform no repository or CDR writes.

Edit-path regressions exercise original local source, OET revision, binding, exact native dependency proof, coverage and save readiness. Invalid or stale dependency evidence remains unconfirmed; edited template caches preserve local-revision and CKM-upgrade pins.

Organisation fixtures exercise signed HTTP/MCP isolation, request/body binding, replay, Viewer refusal, multiple owners, suspension, durable notifications and retired runtime boundaries. Use synthetic identities, mail sinks and isolated repositories. Browser acceptance and production enablement remain separate from unit results.

Original archetype terms accept an explicit at0000 root or a generated root when omitted. Regression checks retain exact supplied root text, reject duplicate roots/codes and malformed term entries, and inspect real generated ADL with the native engine.

Structured-capture regressions reject ADL 2 header extensions in ADL 1.4, inspect C#-generated numeric originals and reject narrative-only replacements or missing/mistyped declared paths. The original-capture report explicitly separates mechanical path/type checks from clinical review and instrument equivalence. Designer repository reload and actual typed-node views are separate live importer acceptance; successful native parsing and Git readback alone do not prove a clinically complete model.

Organisation onboarding checks cover owner-only issue/revocation, verified recipient binding, expiry, one-use acceptance, atomic first-admin membership and owner denial of workspace access. Signed HTTP/MCP acceptance and a local authenticated TLS mail sink use synthetic identities only; no external emails are sent by the fixture. User-guide browser checks cover all three visual journeys, native keyboard controls, mobile overflow and WCAG AA in light/dark views.

Oversized gateway negatives use an HTTP/1.1 client that handles early responses during upload and asserts an actual 413. A connection reset alone is never accepted as a passing body-limit result. Positive routing still compares exact body hashes and long-operation behaviour.

Session-purpose acceptance sets the legacy governance browser limit to one hour and verifies that two-hour active organisation assertions still work with fresh role evidence, while assertions beyond eight hours fail. Browser-client checks preserve the absolute bound and provide a retained-draft sign-in recovery message. Clinical review freshness uses its existing separate limit.

Personal-email regression fixtures prove that another Gmail account gets no domain suggestions, cannot request membership by domain or enter the workspace, and can join only through an intended verified-email invitation. Browser acceptance checks the Invitation only directory label and explicit personal-email guidance.

Edited-local-source regressions reproduce the stale unvalidated flag and require matching native source hash, identifier and operation to renew it. Other identities, stale hashes and OPT inspection cannot certify that source. Save-ready continuation tests expose the exact retained-draft review request while proving that no save or clinical approval was performed.

ADL 1.4 compatibility checks reject bare complex RM types accepted by the maintained parser’s extended grammar. Inspection and validation report the exact line, column and type with an explicit-body repair, before original capture or template compilation. Regression fixtures cover text/count/quantity leaves and preserve narrative strings/comments. Actual target Designer import remains a separate check.

Template dependency syntax failures retain their syntax stage and precise repair findings across template validation and compilation. They do not report primary-language or translation checks as failed when those checks were not executed; no OPT is emitted.

The User Guide overview uses selectable HTML/SVG infographic content, parallel openEHR/FHIR authoring, optional semantic mapping and distinct human review/release decisions. Browser checks cover the combined modelling infographic and separate organisation workflow, absence of duplicate standard-specific selectors, keyboard selection, desktop/mobile layout, light/dark contrast and horizontal overflow.

Platform navigation checks cover shared Modelling/Organisation links, current-page state, keyboard navigation, mobile fit and dark/light contrast. Guide screenshots start with the actual infographic heading and retain no extra workflow-heading card.

Help deep-link regressions check the actual heading bounds against the content pane and application bars after fresh navigation and refresh on desktop and mobile. Help routing scrolls only its pane and keeps keyboard focus without moving clipped application-frame ancestors.

FHIR shared-repository browser checks select the existing workspace connection, preserve the project root, inspect the exact reviewed configuration, exercise cancellation and reject a mismatched repository before any project mutation. No Git credential is copied into project configuration.

FHIR authoring regression checks isolate inventories by selected repository folder, distinguish capacity and duplicate errors, and exclude project settings from profile discovery. Saved FHIR drafts retain stable logical IDs/canonicals and receive fresh durable technical revision UUIDs on content or metadata changes; unchanged saves and restart readback preserve their UUIDs. Synthetic example generation creates a new instance UUID unless an explicit existing logical ID is supplied.

FHIR chat handoff opens a separate conversation. Explicit same-project source links copy exact source documents and hashes with new attachment IDs, without importing replies, approval or delivery state. Independent chats inherit none of those sources. HTTP checks cover owner/project boundaries and unchanged project defaults; browser checks cover cancel and independent start.

Read-only FHIR representations show differential and snapshot separately, preserve slice identities and inherited omissions, and use native expandable outlines with datatype labels. Tables filter and page at 50 rows. Terminology expansions retain partial-result context; source strings are text, never executable XHTML. Questionnaire items, ConceptMap groups, guide resources/dependencies and validation findings retain their explicit source fields. An inspection finishing after a source edit is discarded.

Projects may use a shared repository root with separate openehr/ and fhir/ destinations. The layout setting applies to new conversations and never silently relocates existing artifacts. Changing a conversation destination cannot rewrite a shared project root.

Retained FHIR draft revisions deduplicate only unchanged retries of the same file/tool. Reverting to earlier bytes allocates a fresh revision UUID while historical drafts remain readable. FHIR logical IDs allow UUIDs, including digit-leading values; underscores are rejected independently of FSH naming.

Workspace settings checks open every settings tab in both themes and measure actual text/surface contrast, including provider rows, selected tabs, disabled provider selections and the sticky header. FHIR session-status checks load projects through either modelling panel, switch panels during a request, and verify that stale sign-in/loading messages cannot outlive successful authentication or leak across panels.

FHIR authoring guards use exact runtime project/artifact IDs independently of human labels and FSH names. Unique runnable IDs can align the selected unfinished item, while completed/blocked items are not retargeted. Duplicate FHIR identities in one runtime project are rejected even with distinct paths. Empty source searches return zero matches without asserting coverage.

FSH inventory identity regressions cover different display labels, FSH declaration names and logical IDs through generation, exact compilation/validation and Git save/readback. Direct binding rejects wrong, duplicate or comment-only identities while supporting Profile, Extension, Logical, Resource, ValueSet, CodeSystem and Instance declarations; SUSHI remains the FSH conformance authority.

FSH delivery regressions require every compiled JSON output to pass native validation and have its own exact Git save/readback; a source-only save, altered JSON, unrelated output path or stale readback cannot complete delivery. Expired compiled-output reviews retain their exact path and draft.
