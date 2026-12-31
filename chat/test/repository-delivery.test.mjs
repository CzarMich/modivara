import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { automaticRepositoryDelivery, verifyRepositoryDelivery } from "../src/repository-delivery.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const content = JSON.stringify({ resourceType: "StructureDefinition", id: "synthetic-diagnosis" });
const args = { repository: "selected", standard: "FHIR", path: "bank/fsh-generated/resources/profile.json", content };
function workspace({ validated = true, writable = true } = {}) {
    return {
        checkWrite(name, input) {
            assert.equal(name, "personal_repository_save");
            if (!writable || input.repository !== "selected") throw Error("Destination is not writable.");
        },
        execution: {
            authoring: {
                assertSave(input) {
                    if (!validated) throw Error("Current model has not passed validation.");
                    return {
                        itemId: "diagnosis",
                        artifactSha256: hash(input.content),
                        sourceSha256: hash("source"),
                        clinicalApproval: false,
                    };
                },
            },
        },
    };
}

test("validated generated model drafts use selected-repository delivery without clinical approval", () => {
    const policy = automaticRepositoryDelivery(workspace(), "personal_repository_save", args);
    assert.equal(policy.mode, "automatic_draft");
    assert.equal(policy.repository, "selected");
    assert.equal(policy.clinicalApproval, false);
    assert.equal(policy.artifactSha256, hash(content));
});

test("automatic delivery retains exact destination and current-model validation checks", () => {
    assert.throws(
        () => automaticRepositoryDelivery(workspace({ writable: false }), "personal_repository_save", args),
        /writable/,
    );
    assert.throws(
        () => automaticRepositoryDelivery(workspace(), "personal_repository_save", { ...args, repository: "other" }),
        /writable/,
    );
    assert.throws(
        () => automaticRepositoryDelivery(workspace({ validated: false }), "personal_repository_save", args),
        /validation/,
    );
    const stale = workspace();
    stale.execution.authoring.assertSave = () => ({ artifactSha256: hash("old source") });
    assert.equal(automaticRepositoryDelivery(stale, "personal_repository_save", args), null);
});

test("executable mappings, patient payloads and unproven drafts retain their review boundary", () => {
    assert.equal(
        automaticRepositoryDelivery(workspace(), "personal_repository_save", { ...args, standard: "mappings" }),
        null,
    );
    assert.equal(
        automaticRepositoryDelivery(workspace(), "personal_repository_save", {
            ...args,
            content: '{"resourceType":"Patient"}',
        }),
        null,
    );
    assert.equal(automaticRepositoryDelivery(workspace(), "fhir_publish", args), null);
    const unproven = workspace();
    unproven.execution.authoring.assertSave = () => undefined;
    assert.equal(automaticRepositoryDelivery(unproven, "personal_repository_save", args), null);
});

test("automatic delivery verifies the exact saved commit and hash before confirming readback", async () => {
    const commit = "a".repeat(40),
        sha256 = hash(content),
        observed = [];
    const receipt = { verified: true, sha256, ref: commit, clinicalApproval: false };
    const ws = {
        async call(name, request) {
            observed.push({ name, request });
            return { structuredContent: receipt };
        },
    };
    const captured = [];
    assert.equal(
        await verifyRepositoryDelivery(ws, args, { saved: true, sha256, commit }, (...event) => captured.push(event)),
        receipt,
    );
    assert.deepEqual(observed, [
        {
            name: "personal_repository_verify",
            request: {
                repository: "selected",
                path: args.path,
                expectedSha256: sha256,
                ref: commit,
            },
        },
    ]);
    assert.equal(captured.length, 1);
});

test("failed readback retains the saved receipt and never repeats the repository write", async () => {
    const saved = { saved: true, sha256: hash(content), commit: "a".repeat(40) },
        calls = [];
    const ws = {
        async call(name) {
            calls.push(name);
            throw Error("Synthetic read outage");
        },
    };
    await assert.rejects(
        verifyRepositoryDelivery(ws, args, saved, () => {}),
        (error) => {
            assert.equal(error.code, "REPOSITORY_READBACK_UNCONFIRMED");
            assert.equal(error.savedReceipt.commit, saved.commit);
            assert.equal(error.stage, "readback");
            return true;
        },
    );
    assert.deepEqual(calls, ["personal_repository_verify"]);
});

test("mismatched readback cannot become a green delivery result", async () => {
    const saved = { saved: true, sha256: hash(content), commit: "a".repeat(40) };
    const ws = {
        async call() {
            return { structuredContent: { verified: true, sha256: hash("wrong"), ref: saved.commit } };
        },
    };
    await assert.rejects(
        verifyRepositoryDelivery(ws, args, saved, () => {}),
        { code: "REPOSITORY_READBACK_UNCONFIRMED" },
    );
});
