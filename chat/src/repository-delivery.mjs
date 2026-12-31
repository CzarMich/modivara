import { createHash } from "node:crypto";
import { problem } from "./personal-http.mjs";

const MODEL_RESOURCES = new Set([
    "StructureDefinition",
    "ValueSet",
    "CodeSystem",
    "ConceptMap",
    "ImplementationGuide",
    "Questionnaire",
    "SearchParameter",
    "OperationDefinition",
    "CapabilityStatement",
    "NamingSystem",
]);

export function automaticRepositoryDelivery(workspace, name, args) {
    if (name !== "personal_repository_save" || args.standard === "mappings") return null;
    // Patient/example payloads and other writes retain their existing review boundary.
    if (!/\.(oet|adlt|adl|adls|adlf|fsh|json)$/i.test(args.path || "")) return null;
    if (/\.json$/i.test(args.path || "")) {
        let resource;
        try {
            resource = JSON.parse(args.content);
        } catch {
            return null;
        }
        if (!MODEL_RESOURCES.has(resource?.resourceType)) return null;
    }
    workspace.checkWrite(name, args);
    const evidence = workspace.execution?.authoring?.assertSave(args);
    if (!evidence || evidence.artifactSha256 !== createHash("sha256").update(args.content).digest("hex")) return null;
    return {
        mode: "automatic_draft",
        policy: "validated-model-to-selected-repository-v1",
        repository: args.repository,
        path: args.path,
        ...evidence,
    };
}

export async function verifyRepositoryDelivery(workspace, args, saved, capture) {
    if (!saved?.saved || !/^[a-f0-9]{64}$/.test(saved.sha256 || ""))
        throw problem(
            "Repository delivery returned no confirmed saved artifact. Inspect its checkpoint before retrying.",
            409,
        );
    const request = {
        repository: args.repository,
        path: args.path,
        expectedSha256: saved.sha256,
        ...(saved.commit ? { ref: saved.commit } : {}),
    };
    try {
        const response = await workspace.call("personal_repository_verify", request);
        capture(request, response);
        const receipt = response?.structuredContent;
        if (!receipt?.verified || receipt.sha256 !== saved.sha256 || (saved.commit && receipt.ref !== saved.commit))
            throw Error("Readback did not confirm the saved bytes.");
        return receipt;
    } catch {
        throw Object.assign(
            problem(
                "The draft was saved to Git, but exact readback did not finish. Inspect the retained save receipt and retry verification, not the write.",
                409,
            ),
            {
                code: "REPOSITORY_READBACK_UNCONFIRMED",
                stage: "readback",
                savedReceipt: {
                    repository: args.repository,
                    path: args.path,
                    sha256: saved.sha256,
                    commit: saved.commit || null,
                },
            },
        );
    }
}
