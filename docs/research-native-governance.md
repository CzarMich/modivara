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
