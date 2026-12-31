import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AuthoringInventory, authoringIntent } from "../src/authoring-inventory.mjs";
import { Checkpoints } from "../src/checkpoints.mjs";
import { bindFhir } from "../src/fhir-authoring-evidence.mjs";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const response = (result) => ({ structuredContent: { success: true, result } });
const args = (action, input = {}) => ({ projectId: "clinical", action, arguments: JSON.stringify(input) });
function fixture() {
    const state = new Map(),
        conversation = { id: "synthetic", repository: "git", folder: "bank", attachments: [] };
    const inv = new AuthoringInventory(
        { get: (id, kind) => state.get(id + kind), put: (id, v, kind) => state.set(id + kind, structuredClone(v)) },
        conversation,
    );
    inv.checkpoints = new Checkpoints({}, "alice", "synthetic");
    inv.begin([{ role: "user", content: "Create all FHIR profiles and save them in the repository" }]);
    inv.call({
        action: "define",
        items: ["one", "two"].map((id) => ({
            id,
            standard: "FHIR",
            projectId: "clinical",
            artifactId: id,
            name: id,
            path: "bank/fsh-generated/resources/" + id + ".json",
            requirements: [{ id: "required", text: "Synthetic source requirement", locator: "request" }],
        })),
    });
    return { inv, conversation };
}
const profile = (id) => ({
    resourceType: "StructureDefinition",
    id,
    name: id,
    url: "https://example.org/" + id,
    snapshot: { element: [{ id: "Patient.active", path: "Patient.active", min: 1, max: "1" }] },
});
const validation = (p) => ({
    valid: true,
    artifactHash: hash(JSON.stringify(p)),
    terminology: { status: "valid", serverQualification: "SCOPED_VALIDATION_PASSED" },
    counts: { errors: 0, warnings: 0 },
    scope: "Synthetic fixture",
});
function finish(inv, id) {
    inv.call({ action: "select", id });
    const p = profile(id),
        content = JSON.stringify(p),
        draftId = inv.checkpoints.draft(content, id + ".json");
    inv.call({ action: "bind", draftId });
    inv.observe("fhir_artifact", args("validate", { draftId }), response(validation(p)));
    inv.call({ action: "cover", coverage: [{ requirement: "required", paths: ["Patient.active"] }] });
    inv.assertSave({ repository: "git", path: "bank/fsh-generated/resources/" + id + ".json", content });
    inv.observe(
        "personal_repository_save",
        { repository: "git", path: "bank/fsh-generated/resources/" + id + ".json" },
        response({ saved: true, sha256: hash(content), commit: "revision-" + id }),
    );
    inv.observe(
        "personal_repository_get",
        { repository: "git", path: "bank/fsh-generated/resources/" + id + ".json" },
        response({ sha256: hash(content), ref: "revision-" + id }),
    );
    return { p, content, draftId };
}
test("FHIR bulk intent activates the durable per-artifact workflow", () =>
    assert.equal(authoringIntent([{ role: "user", content: "Create all FHIR profiles and save them" }]).bulk, true));
test("each FHIR artifact needs its own exact validation, covered paths and Git readback", () => {
    const { inv } = fixture();
    finish(inv, "one");
    assert.equal(inv.status().complete, false);
    finish(inv, "two");
    assert.equal(inv.status().complete, true);
    assert.equal(inv.status().clinicalApproval, false);
});
test("wrong project, unqualified terminology, changed content and incorrect readback never complete a FHIR item", () => {
    const { inv } = fixture();
    inv.call({ action: "select", id: "one" });
    assert.throws(
        () =>
            inv.assertFhirCall("fhir_profile", {
                ...args("generate", { id: "one", name: "one" }),
                projectId: "different",
            }),
        /exact FHIR/,
    );
    const p = profile("one"),
        draftId = inv.checkpoints.draft(JSON.stringify(p), "one.json");
    inv.call({ action: "bind", draftId });
    inv.observe(
        "fhir_artifact",
        args("validate", { draftId }),
        response({
            ...validation(p),
            terminology: { status: "valid", serverQualification: "UNQUALIFIED_RESEARCH_ONLY" },
        }),
    );
    assert.equal(inv.status().items[0].validation.qualified, false);
    assert.equal(inv.status().items[0].complete, false);
    inv.observe("fhir_artifact", { ...args("validate", { draftId }), projectId: "different" }, response(validation(p)));
    assert.equal(inv.status().items[0].validation.qualified, false);
});
test("FSH completion requires validation of every exact compiled resource, not SUSHI success alone", () => {
    const { inv } = fixture();
    const plan = inv.get();
    plan.items[0].path = "bank/input/fsh/one.fsh";
    plan.items[0].name = "Patient identity and demographics";
    inv.put(plan);
    inv.call({ action: "select", id: "one" });
    const content = "Profile: ResearchPatientIdentity\nParent: Patient\nId: one\n",
        draftId = inv.checkpoints.draft(content, "one.fsh");
    inv.assertFhirCall("fhir_profile", args("generate", { id: "one", name: "ResearchPatientIdentity" }));
    inv.observe(
        "fhir_profile",
        args("generate", { id: "one", name: "ResearchPatientIdentity" }),
        response({ files: [{ path: "input/fsh/one.fsh", content, draftId }] }),
    );
    assert.equal(inv.status().items[0].draft.id, draftId);
    assert.equal(inv.status().items[0].name, "Patient identity and demographics");
    inv.call({ action: "bind", draftId });
    const p = profile("one"),
        other = profile("auxiliary"),
        files = [p, other].map((r) => ({
            path: "fsh-generated/resources/" + r.id + ".json",
            content: JSON.stringify(r),
        }));
    inv.observe(
        "fhir_fsh_compile",
        args(undefined, { files: [{ path: "input/fsh/one.fsh", draftId }] }),
        response({ success: true, files }),
    );
    assert.equal(inv.status().items[0].validation.valid, false);
    inv.observe("fhir_artifact", args("validate", { content: files[0].content }), response(validation(p)));
    assert.equal(inv.status().items[0].validation.valid, false);
    inv.observe("fhir_artifact", args("validate", { content: files[1].content }), response(validation(other)));
    assert.equal(inv.status().items[0].validation.valid, true);
    assert.equal(inv.status().items[0].validation.qualified, true);
    inv.call({ action: "cover", coverage: [{ requirement: "required", paths: ["Patient.active"] }] });
    const path = "bank/input/fsh/one.fsh";
    inv.assertSave({ repository: "git", path, content });
    inv.observe(
        "personal_repository_save",
        { repository: "git", path },
        response({ saved: true, sha256: hash(content), commit: "fsh-revision" }),
    );
    assert.equal(inv.status().items[0].complete, false);
    inv.observe(
        "personal_repository_get",
        { repository: "git", path },
        response({ sha256: hash(content), ref: "fsh-revision" }),
    );
    assert.equal(inv.status().items[0].complete, false);
    assert.equal(inv.status().items[0].stage, "compiled-delivery");
    const revision = "a".repeat(40);
    for (const file of files) {
        const path = "bank/" + file.path;
        assert.throws(
            () => inv.assertSave({ repository: "git", path, content: file.content + " " }),
            /current draft must pass validation/,
        );
        inv.assertSave({ repository: "git", path, content: file.content });
        inv.observe(
            "personal_repository_save",
            { repository: "git", path },
            response({ saved: true, sha256: hash(file.content), commit: revision }),
        );
        assert.equal(inv.status().items[0].complete, false);
        inv.observe(
            "personal_repository_get",
            { repository: "git", path },
            response({ sha256: hash(file.content), ref: "b".repeat(40) }),
        );
        assert.equal(inv.status().items[0].complete, false);
        inv.observe(
            "personal_repository_get",
            { repository: "git", path },
            response({ sha256: hash(file.content), ref: revision }),
        );
    }
    assert.equal(inv.status().items[0].complete, true);
    assert.equal(inv.status().items[0].name, "Patient identity and demographics");
    assert.throws(
        () =>
            inv.assertSave({
                repository: "git",
                path: "bank/fsh-generated/resources/unrelated.json",
                content: files[0].content,
            }),
        /exact validated compiled outputs/,
    );
});
test("a local project save cannot substitute for the selected Git destination", () => {
    const { inv } = fixture();
    finish(inv, "one");
    assert.throws(
        () =>
            inv.assertFhirCall(
                "fhir_artifact",
                args("save", { path: "fsh-generated/resources/one.json", content: JSON.stringify(profile("one")) }),
            ),
        /selected Git/,
    );
});

test("FHIR source findings leave other profiles runnable and never qualify an unresolved draft", () => {
    const { inv } = fixture();
    inv.call({ action: "select", id: "one" });
    inv.call({
        action: "block",
        id: "one",
        code: "SOURCE_INCOMPLETE",
        reason: "Synthetic clinical code system is unspecified.",
    });
    assert.equal(inv.status().next, "two");
    finish(inv, "two");
    assert.equal(inv.status().next, "one");
    finish(inv, "one");
    assert.equal(inv.status().completed, 1);
    assert.equal(inv.status().complete, false);
    assert.equal(inv.status().items[0].stage, "draft-review");
    assert.equal(inv.issues()[0].code, "AUTHORING_OPEN_FINDINGS");
    assert.equal(inv.status().clinicalApproval, false);
});

test("FHIR generation uses stable artifact identity independently of inventory labels and FSH names", () => {
    const { inv } = fixture();
    const plan = inv.get();
    plan.items[0].name = "Patient identity and demographics";
    plan.items[0].artifactId = "PhdPatient";
    inv.put(plan);
    inv.assertFhirCall("fhir_profile", args("generate", { id: "PhdPatient", name: "PhdResearchPatient" }));
    assert.equal(inv.get().selected, "one");
    assert.equal(inv.get().items[0].name, "Patient identity and demographics");
    assert.throws(
        () => inv.assertFhirCall("fhir_profile", args("generate", { id: "Unknown", name: "PhdResearchPatient" })),
        (error) => error.code === "AUTHORING_FAMILY_MISMATCH",
    );
});
test("duplicate FHIR identities cannot be hidden behind different output paths", () => {
    const { inv } = fixture();
    assert.throws(
        () =>
            inv.call({
                action: "extend",
                items: [
                    {
                        id: "duplicate",
                        standard: "FHIR",
                        projectId: "clinical",
                        artifactId: "one",
                        name: "Different display name",
                        path: "bank/input/fsh/another.fsh",
                        requirements: [{ id: "source", text: "A requirement", locator: "request" }],
                    },
                ],
            }),
        (error) => error.code === "AUTHORING_ITEM_DUPLICATE",
    );
});
test("completed FHIR artifacts are not automatically regenerated or retargeted", () => {
    const { inv } = fixture();
    finish(inv, "one");
    inv.call({ action: "select", id: "two" });
    assert.throws(
        () => inv.assertFhirCall("fhir_profile", args("generate", { id: "one", name: "ChangedName" })),
        (error) => error.code === "AUTHORING_FAMILY_MISMATCH",
    );
    assert.equal(inv.get().selected, "two");
});

test("FSH binds declared artifact IDs rather than display labels or unrelated declarations", () => {
    const item = {
        standard: "FHIR",
        path: "bank/input/fsh/research.fsh",
        artifactId: "research-patient",
        name: "Friendly clinical label",
    };
    for (const kind of ["Profile", "Extension", "Logical", "Resource", "CodeSystem", "ValueSet", "Instance"]) {
        assert.doesNotThrow(() => bindFhir(item, { content: kind + ": ResearchPatient\nId: research-patient\n" }));
    }
    assert.doesNotThrow(() =>
        bindFhir(
            { ...item, artifactId: "ResearchPatient" },
            { content: "Profile: ResearchPatient\nParent: Patient\n" },
        ),
    );
    assert.doesNotThrow(() =>
        bindFhir(item, { content: "Profile: Other\nId: other\n\nProfile: ResearchPatient\nId: research-patient\n" }),
    );
    for (const content of [
        "Profile: Friendly clinical label\nId: other\n",
        "Profile: ResearchPatient\nId: other\n",
        "/*\nProfile: ResearchPatient\nId: research-patient\n*/\nProfile: Other\nId: other\n",
        'Profile: Other\nId: other\nDescription: """\nProfile: ResearchPatient\nId: research-patient\n"""\n',
        "Profile: ResearchPatient\nId: research-patient\nId: other\n",
        "Profile: First\nId: research-patient\nProfile: Second\nId: research-patient\n",
        "// Profile: ResearchPatient\n// Id: research-patient\nProfile: Other\nId: other\n",
    ]) {
        assert.throws(
            () => bindFhir(item, { content }),
            (error) => error.code === "AUTHORING_FAMILY_MISMATCH",
        );
    }
});

function compiledFixture() {
    const { inv } = fixture();
    const plan = inv.get();
    plan.items[0].path = "bank/input/fsh/one.fsh";
    plan.items[0].name = "Clinical display label";
    inv.put(plan);
    inv.call({ action: "select", id: "one" });
    assert.throws(
        () => inv.assertSave({ repository: "git", path: "bank/fsh-generated/resources/one.json", content: "{}" }),
        /exact validated compiled outputs/,
    );
    const content = "Profile: ResearchPatient\nParent: Patient\nId: one\n";
    const draftId = inv.checkpoints.draft(content, "one.fsh");
    inv.call({ action: "bind", draftId });
    const resource = profile("one");
    const file = { path: "fsh-generated/resources/one.json", content: JSON.stringify(resource) };
    inv.observe(
        "fhir_fsh_compile",
        args(undefined, { files: [{ path: "input/fsh/one.fsh", draftId }] }),
        response({ success: true, files: [file] }),
    );
    inv.observe("fhir_artifact", args("validate", { content: file.content }), response(validation(resource)));
    inv.call({ action: "cover", coverage: [{ requirement: "required", paths: ["Patient.active"] }] });
    return { inv, file, path: "bank/" + file.path, content, draftId };
}
test("compiled FHIR output saves preserve exact review failures and require current source evidence", () => {
    const { inv, file, path } = compiledFixture();
    inv.assertSave({ repository: "git", path, content: file.content });
    inv.observeFailure(
        "personal_repository_save",
        { repository: "git", path },
        { code: "APPROVAL_EXPIRED", message: "Review expired before any write." },
    );
    assert.equal(inv.status().items[0].pendingSave.path, path);
    assert.equal(inv.status().items[0].pendingSave.sha256, hash(file.content));
    assert.equal(inv.status().items[0].pendingSave.writeAttempted, false);
    const receipt = { saved: true, sha256: hash(file.content), commit: "a".repeat(40) };
    inv.observe("personal_repository_save", { repository: "other", path }, response(receipt));
    assert.equal(inv.status().items[0].compilation.outputs[0].saved, undefined);
    inv.observe("personal_repository_save", { repository: "git", path }, response(receipt));
    assert.equal(inv.status().items[0].pendingSave, undefined);
    const plan = inv.get();
    plan.items[0].draft.sha256 = hash("changed source");
    inv.put(plan);
    assert.throws(
        () => inv.assertSave({ repository: "git", path, content: file.content }),
        /exact validated compiled outputs/,
    );
});
test("verified-existing compiled FHIR exports need current branch and exact hash proof", () => {
    const { inv, file, path } = compiledFixture();
    const receipt = {
        repository: "git",
        path,
        verified: true,
        currentBranchVerified: false,
        sha256: hash(file.content),
        ref: "a".repeat(40),
    };
    inv.observe("personal_repository_verify", { repository: "git", path }, response(receipt));
    assert.equal(inv.status().items[0].compilation.outputs[0].saved, undefined);
    inv.observe(
        "personal_repository_verify",
        { repository: "git", path },
        response({ ...receipt, currentBranchVerified: true }),
    );
    const output = inv.status().items[0].compilation.outputs[0];
    assert.equal(output.saved.writePerformed, false);
    assert.equal(output.readback.sha256, hash(file.content));
    assert.equal(inv.status().items[0].complete, false);
});

test("saving an FSH source does not hide outstanding terminology qualification", () => {
    const { inv, file, content } = compiledFixture();
    const path = "bank/input/fsh/one.fsh";
    inv.observe(
        "personal_repository_save",
        { repository: "git", path },
        response({ saved: true, sha256: hash(content), commit: "a".repeat(40) }),
    );
    inv.observe(
        "personal_repository_get",
        { repository: "git", path },
        response({ sha256: hash(content), ref: "a".repeat(40) }),
    );
    inv.observe(
        "fhir_artifact",
        args("validate", { content: file.content }),
        response({
            ...validation(profile("one")),
            terminology: { status: "valid", serverQualification: "UNQUALIFIED_RESEARCH_ONLY" },
        }),
    );
    assert.equal(inv.status().items[0].complete, false);
    assert.equal(inv.status().items[0].stage, "terminology");
});

test("a shared compiled export review failure stays with the selected FHIR family", () => {
    const { inv, file, path } = compiledFixture();
    const plan = inv.get();
    plan.items[1].path = "bank/input/fsh/two.fsh";
    inv.put(plan);
    inv.call({ action: "select", id: "two" });
    const content = "Profile: SecondResearchPatient\nParent: Patient\nId: two\n";
    const draftId = inv.checkpoints.draft(content, "two.fsh");
    inv.call({ action: "bind", draftId });
    const second = { path: "fsh-generated/resources/two.json", content: JSON.stringify(profile("two")) };
    inv.observe(
        "fhir_fsh_compile",
        args(undefined, { files: [{ path: "input/fsh/two.fsh", draftId }] }),
        response({ success: true, files: [file, second] }),
    );
    for (const resource of [profile("one"), profile("two")])
        inv.observe(
            "fhir_artifact",
            args("validate", { content: JSON.stringify(resource) }),
            response(validation(resource)),
        );
    inv.call({ action: "cover", coverage: [{ requirement: "required", paths: ["Patient.active"] }] });
    inv.assertSave({ repository: "git", path, content: file.content });
    inv.observeFailure(
        "personal_repository_save",
        { repository: "git", path },
        { code: "APPROVAL_EXPIRED", message: "Review expired before any write." },
    );
    assert.equal(inv.status().items[0].pendingSave, undefined);
    assert.equal(inv.status().items[1].pendingSave.path, path);
});
