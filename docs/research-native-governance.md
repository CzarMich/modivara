# Native governance revision routing

FHIR review registration resolves the authoritative native FHIR snapshot store. It never requires a generic Git mirror. Optional `standard` selects openEHR or FHIR; omitted preparation infers FHIR only from a `fhir/` path. Lists default to historical openEHR behavior and filter the standard before pagination. FHIR registrations retain immutable artifact revision, raw source hash and native store identity. Old registrations without a standard remain openEHR.

This change repairs repository resolution, not clinical release qualification. Independent human decisions remain behind the authenticated browser route; MCP provides draft, validation and review-request operations only. The original qualification limitations remain unless separately evidenced. Research evidence and original evaluation results are outside the source tree.

## Native evidence and bundle freshness

New registrations retain a server-computed schema-1 manifest: standard, project metadata digest, sorted paths, immutable revisions, raw SHA-256, canonical metadata digest, policy identifier, application assembly digest and bounded native scope. Aggregate identity is SHA-256 of `Data.Canonical` JSON (sorted property names, UTF-8); file hashes use raw stored bytes. Original imports are not normalized. Changing even a non-target dependency, output or project configuration creates a different subject on fresh registration. Historical subjects remain readable and stale; old registrations without a manifest require fresh registration.

Normal local snapshot/Git writes share a project mutation lease with registration, qualification and decision operations. Unrelated projects have independent leases. This prevents a local edit from interleaving with a protected decision. Native network calls hold that lease; this favours safety over authoring throughput. This does not claim distributed locking over external Git writers or external terminology/cache replacement. Such runtime dependency/policy qualification remains incomplete.

The executor calls actual private native services with server-loaded source/dependency bytes. OET compilation binds a unique exact stored OPT and available canonical instances. FSH compilation binds all generated SDs to exact stored output paths and raw hashes, followed by real HL7 validation. Direct SD imports require imported representation. Complete native reports persist inside immutable validation ledger events, with receipt UUID, timestamp, manifest and digest. No client receipt or success flag is accepted.

**Release remains ineligible.** Native checks do not establish clinical semantics, required terminology qualification or expert assessment. The executor explicitly records those missing checks and retains `release_eligible=false`; `APPROVED`/`PUBLISHED` remain denied. This is a partial executor improvement, not closure of the positive-workflow defect. A future clinical-release policy requires author confirmation and actual qualifying evidence. No synthetic review is a clinical assessment.

## Designer OET metadata

The bounded legacy importer accepts schema-defined `description/other_details` and typed `integrity_checks`. Description key/value metadata is preserved in OPT description metadata. Integrity records are retained verbatim in source plus explicit build actions marked `OET_SOURCE_INTEGRITY_UNVERIFIED`; dependency SHA-256 remains the authoritative transport identity. A supplied legacy checksum is not an approval or a substituted dependency hash. Unknown metadata structure, duplicate identifiers/keys and missing archetype dependencies fail closed. No clinical constraint is stripped to accept a Designer export.

Rejected protected transitions produce a separate immutable DENIAL audit stream with actor, reason, requested state and source manifest reference. The model decision sequence remains unchanged. Full native reports live in private content-addressed receipt files; bounded ledger events retain their raw receipt hash and exact manifest reference. This avoids silently truncating native reports at the ledger event size limit.

## OPT-bound ACTION transition alternatives

ISM_TRANSITION is not LOCATABLE. Its template alternative node identifiers cannot be used as if they were runtime archetype node identifiers. The closed-code check now compares a complete standard transition code combination against each permitted alternative and accepts a matching branch. It does not union each field independently: a careflow code from one branch paired with a state from another remains invalid. Unknown nested constraints continue through the existing strict validation path; zero-occurrence alternatives are excluded. This correction concerns canonical synthetic compositions and the exact OPT only, without clinical semantics or external terminology claims.

## Explicit FHIR group validation

`fhir_artifact` action `validate-group` runs a separate, optional `repeated-observations-v1` engineering contract. Arguments contain a Bundle, `seriesProfiles` and optional `inpatientProfiles`, all resolved against actual saved project StructureDefinitions. The server requires common resolved Patient references, at least two distinct recorded instants per selected Observation series, and a resolved IMP Encounter belonging to that subject for inpatient series. Incomplete timestamp precision is reported; timezone-equivalent strings represent one instant. Contained Encounter references and Bundle fullUrl references are resolved. Existing individual profiles are unchanged.

The operation also calls the actual native HL7 Bundle validator with the exact server-loaded profiles. The response exposes group and native results separately; neither grants publication readiness or clinical approval. It introduces no treatment threshold, duration window, prediction rule, automatic profile alteration or required use of this optional contract. Actual clinical grouping suitability remains for review. This explicit engineering contract must not be described as a constraint intrinsically enforced by an individual Observation profile.


## Further remediation: independently reviewed native qualification

The new v2 executor evaluates real native source/output checks and a versioned requirements contract (`requirements/qualification.json`, or `fhir/requirements/qualification.json`). Each requirement carries an exact current artifact revision/hash and a resolvable model anchor. Anchor existence is not semantic satisfaction. A protected independent reviewer must explicitly assess every requirement and terminology rationale against the exact registered manifest; model coverage flags never substitute for this decision. The authenticated Review page can record that assessment, then an authorised modeller reruns native qualification before a separate independent approval/promotion.

Terminology work is derived from actual native model constraints. Selected editions must resolve through a current project catalogue, complete local membership or actual configured-server confirmations. Operator-owned local namespaces are explicit; arbitrary local copies cannot impersonate external terminology authority. Provider and local-namespace policy hashes plus bundled openEHR support terminology are included in bundle identity. Unknown editions, bindings, incomplete expansion, stale anchors or missing assessments remain ineligible with specific reasons. The FHIR catalogue lives in the native FHIR project, not a generic Git mirror. Reserved requirements/catalogue documents are application policy inputs, not FHIR resources.

The v2 qualification predicate is standard-aware rather than requiring openEHR-labelled stages on FHIR reports. Technical eligibility, authenticated reviewer judgement and final clinical approval remain separate. Synthetic WORKFLOW_TEST role decisions establish only the isolated workflow; actual clinical model review and all earlier study outcomes remain unchanged. Current source/runtime test evidence is recorded separately from the prior frozen evaluation.

### Exact cross-resource instance contracts

A project may retain `fhir/validation/group-contracts.json` with schema 1 and
`contracts`. Each contract names `repeated-observations-v1`, `seriesProfiles`,
optional `inpatientProfiles`, and `models` with exact path, revision, SHA-256,
canonical URL and version. The latter must identify stored Observation profiles.
The ordinary artifact validation action automatically applies matching contracts;
a single Observation cannot demonstrate repeated measurements or resolved Bundle
context. Findings include paths, expected content and remediation. Native resource
conformance is retained separately. Qualification also requires actual synthetic
instances under `fhir/tests/instances/` covering every contracted profile and runs
both the native validator and group checks. A stale contract cannot silently use a
newer model. These explicit contracts do not infer clinical thresholds or suitability.

Required Coding/CodeableConcept fixed or pattern values are checked against the
bound versioned ValueSet as well as against their CodeSystem. Multiple codings in
one CodeableConcept are alternatives for required-set membership. Preferred
bindings are not absolute exclusions. Missing editions and unconfirmed provider
responses remain incomplete qualification. Synthetic local catalogue checks do
not establish that an external terminology service was contacted.

### Designer event constraints and the published OET schema

An actual Designer 1.25.17 browser export with “Point in time” selected and
“Set offset” unchecked omits `eventConstraint/widthOrOffset`. The pinned upstream
schema requires this element. The original schema remains unchanged. A separately
bundled `DesignerCompositionTemplate.xsd` differs only by allowing that element to
be absent. Document inspection reports this compatibility profile explicitly;
it does not claim that the source passes the unchanged published schema.

The native bounded compiler supports the observed point-event refinement:
`EVENT` may narrow to `POINT_EVENT`, preserving occurrences and leaving an absent
offset unset. It does not invent a zero duration or discard the constraint.
Explicit offsets, widths, aggregations and other event refinements remain
unsupported with an explicit error. An incompatible target also fails. This is
engineering interoperability evidence, independent of clinical approval and of
the original frozen evaluation's five-out-of-six result.

Ordinary native FHIR artifact/profile validation now defaults to the current
project's stored StructureDefinitions as dependency context. Previously this
context was supplied by qualification but omitted by ordinary validation, causing
stored cross-profile references to appear unresolved. An unsaved SD draft
replaces only its own canonical/version in the validation context; its dependent
profiles remain included. Explicit caller-supplied contexts remain visible native
validation inputs and do not assert governed eligibility.

Application-level group failures and absent group examples remain blocking qualification findings, but do not change a successful native-conformance result into a native failure. The overall qualification still requires every mandatory check to pass; a native pass alone cannot grant release eligibility.

The manifest also binds the configured native-engine endpoints and an optional operator-controlled `GOVERNANCE_NATIVE_TOOLCHAIN_IDENTITY` deployment pin. Deployments should set the latter from their immutable native image/JAR/dependency identities and update it whenever a native toolchain changes. It is never a modelling-tool argument or caller success flag. A changed endpoint or deployment pin makes existing registered bundles historical. This configuration binding does not claim remote live binary attestation: replacing a service behind an unchanged URL without updating its deployment pin remains outside this application-level guarantee.
