# Validated model draft delivery and complete-language exports

Status: accepted design; deployment and live acceptance tracked separately.

## Context

The selected Git destination is the durable engineering source for authored model drafts. Repeated per-file save reviews interrupt a user-authorised modelling task and can expire before delivery. Sign-in recovery wording also conflated unsent browser input with repository artifacts.

A compiled OPT that declares incomplete component translations can be rejected by downstream importers despite a complete primary language.

## Decision

Automatically commit exact validated inventory model drafts to the selected repository and branch, preserving current access, source coverage, UUID, path and revision checks. Immediately verify the commit and SHA-256 and retain that readback as separate task evidence. If the readback fails, preserve the successful save receipt and retry only verification.

Keep the review boundary for executable mappings, publication, patient/example payloads and writes without the required model evidence. Git delivery is not clinical approval. Source database restrictions and identity isolation are unchanged.

Compile OPTs using languages complete across all included archetypes. Primary-language completeness remains mandatory. Preserve complete secondary languages, report incomplete source translations explicitly and retain every original dependency source unchanged. Record the output language profile in the native report and template-package manifest.

Restore unsent inputs without transmitting them, using a notice that does not make claims about repository delivery.

## Consequences

Selected-destination write access and technically valid retained artifacts remain prerequisites. Native acceptance, exact Git readback, downstream CDR admission, semantic mapping validation and clinical review are distinct checks. A successful export or commit does not establish full scenario coverage or clinical readiness.

Provide bounded native-path lookup from retained exact-draft evidence for requirement coverage. This is inspection metadata, not an automatic assertion of semantic completeness or clinical approval. It remains available during read-only diagnostics and cannot cross a changed repository/workspace scope.

Treat explicit modification requests as authoring and repair intent, including short acknowledgements followed by update, modify, revise or improve. Reopen the existing inventory item and stable source path rather than manufacture a duplicate model; renewed validation and revision-conditional delivery remain required. Diagnostic questions, inspection-only instructions and negated changes do not activate revisions.

Revision guidance requires comparison with the previous exact source and dependencies, preservation of unaffected fields and constraints, and explicit reporting of unavoidable semantic changes. The continuation classifier does not prove semantic equivalence; native validation and model review remain separate evidence.
