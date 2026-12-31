# Native governance revision routing

FHIR review registration resolves the authoritative native FHIR snapshot store. It never requires a generic Git mirror. Optional `standard` selects openEHR or FHIR; omitted preparation infers FHIR only from a `fhir/` path. Lists default to historical openEHR behavior and filter the standard before pagination. FHIR registrations retain immutable artifact revision, raw source hash and native store identity. Old registrations without a standard remain openEHR.

This change repairs repository resolution, not clinical release qualification. Independent human decisions remain behind the authenticated browser route; MCP provides draft, validation and review-request operations only. The original qualification limitations remain unless separately evidenced. Research evidence and original evaluation results are outside the source tree.
