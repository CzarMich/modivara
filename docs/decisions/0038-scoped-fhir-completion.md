# 0038: Scoped FHIR completion

Status: accepted

FHIR model authoring uses an explicit inventory with project, artifact identity, exact draft hashes and required source coverage. Compilation, native validation, terminology qualification, save and readback remain distinct stages. Every compiled output must be validated before an FSH inventory item completes. A local save cannot satisfy a selected Git destination. Examples must be explicitly synthetic. One successful artifact never completes another artifact.

Generate missing StructureDefinition narrative from the exact profile metadata and element constraints, escaping XHTML and preserving authored text. Record before/after hashes; retain unrelated validator warnings.

The configured terminology adapter can be qualified for explicit operator-owned CodeSystem editions and operations with real positive, negative and unsupported-edition controls. Evidence includes response hashes, software identity and policy hashes. This permits scoped compatibility without claiming global HL7 certification or clinical approval. Unknown editions, systems and failed qualification remain publication-ineligible. Research compatibility remains explicitly unqualified. The policy is private deployment configuration, never supplied by model-generated tool arguments.
