import test from "node:test";
import assert from "node:assert/strict";
import { modelFindings } from "../../public/chat/model-findings.mjs";
const translation = (language, code, source = "openEHR-EHR-OBSERVATION.assessment.v0") => ({
    severity: "warning",
    code: "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
    message: "Incomplete secondary translation",
    evidence: { language, code, source },
    missing_fields: ["text", "description"],
    location: "/ontology/" + language + "/" + code,
    remediation: "Complete only the translations needed; do not invent terms.",
});
test("secondary translation findings are grouped without losing language, code, fields or original diagnostics", () => {
    const originals = [translation("fr", "at0001"), translation("de", "at0001"), translation("fr", "at0002")];
    const report = {
        validation: {
            valid: true,
            findings: originals,
            language_validation: { primary_language: "en", primary_language_terms: "PASS" },
        },
    };
    const before = JSON.stringify(report);
    const result = modelFindings(report);
    assert.deepEqual(result.counts, { error: 0, warning: 1, review: 0 });
    assert.equal(result.reportedCount, 3);
    assert.equal(result.primaryTermsComplete, true);
    assert.deepEqual(result.groups[0].languages, ["de", "fr"]);
    assert.deepEqual(
        result.groups[0].items.map((item) => item.term),
        ["at0001", "at0001", "at0002"],
    );
    assert.deepEqual(result.groups[0].items[0].missing, ["text", "description"]);
    assert.deepEqual(
        result.groups[0].items.map((item) => item.original),
        originals,
    );
    assert.equal(JSON.stringify(report), before);
});
test("primary-language errors and explicit authoring errors stay errors, and different archetypes stay distinct", () => {
    const result = modelFindings({
        validation: {
            valid: false,
            findings: [
                { ...translation("en", "at0001"), severity: "error", message: "Primary term missing" },
                translation("fr", "at0001"),
                translation("fr", "at0001", "openEHR-EHR-EVALUATION.other.v0"),
            ],
        },
        authoringFindings: {
            unresolved: [
                { severity: "error", code: "SOURCE_DECISION", message: "Source decision unresolved" },
                { id: "edition", description: "Edition remains unverified" },
            ],
        },
    });
    assert.deepEqual(result.counts, { error: 2, warning: 2, review: 1 });
    assert.equal(result.groups[0].severity, "error");
    assert.equal(result.groups[0].translation, false);
    assert.equal(result.groups.at(-1).title, "Edition remains unverified");
});
test("exact duplicate diagnostics retain their reported multiplicity", () => {
    const item = translation("fr", "at0001");
    const result = modelFindings({ validation: { valid: true, findings: [item, { ...item }] } });
    assert.equal(result.reportedCount, 2);
    assert.equal(result.distinctCount, 1);
    assert.equal(result.groups[0].reportedCount, 2);
    assert.equal(result.groups[0].items[0].copies, 2);
});
test("failed native inspection without a diagnostic stays an explicit technical error", () => {
    const result = modelFindings({
        validation: { valid: false, findings: [], checks: { adl14_parse: "NOT_EXECUTED" } },
    });
    assert.equal(result.counts.error, 1);
    assert.equal(result.groups[0].items[0].original.derived_from, "validation.valid");
    const withoutLevel = modelFindings({
        validation: { valid: false, findings: [{ code: "BLOCKED", message: "Inspection unavailable" }] },
    });
    assert.equal(withoutLevel.counts.error, 1);
    assert.equal(withoutLevel.derivedCount, 0);
});
