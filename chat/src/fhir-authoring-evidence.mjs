import { createHash } from "node:crypto";
import { problem } from "./personal-http.mjs";
const hash = (content) => createHash("sha256").update(content).digest("hex");
export const fhirModelTypes = new Set([
    "StructureDefinition",
    "ValueSet",
    "CodeSystem",
    "ConceptMap",
    "ImplementationGuide",
    "CapabilityStatement",
    "OperationDefinition",
    "SearchParameter",
    "StructureMap",
    "NamingSystem",
    "MessageDefinition",
    "GraphDefinition",
    "CompartmentDefinition",
    "Questionnaire",
]);
export const qualified = (report) =>
    report?.terminology?.status === "valid" &&
    ["QUALIFIED_SERVER", "SCOPED_VALIDATION_PASSED"].includes(report.terminology.serverQualification);
export function fhirInput(args, checkpoints) {
    const input = JSON.parse(args.arguments || "{}");
    const content = (value) =>
        typeof value.content === "string"
            ? value.content
            : value.content && typeof value.content === "object"
              ? JSON.stringify(value.content)
              : value.draftId
                ? checkpoints.getDraft(value.draftId).content
                : null;
    return {
        ...input,
        content: content(input),
        files: input.files?.map((file) => ({ ...file, content: content(file) })),
    };
}
export function fhirPaths(resource) {
    if (resource.resourceType === "StructureDefinition")
        return (resource.snapshot?.element || resource.differential?.element || [])
            .flatMap((e) => [e.id, e.path])
            .filter(Boolean);
    const paths = [];
    const walk = (value, path) => {
        if (paths.length >= 20000) return;
        if (value && typeof value === "object")
            for (const [key, child] of Object.entries(value)) {
                const p = path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
                paths.push(p);
                walk(child, p);
            }
    };
    walk(resource, "");
    return paths;
}
export function bindFhir(item, draft) {
    if (item.standard !== "FHIR") return;
    if (item.path.endsWith(".fsh")) {
        // This is an identity check; SUSHI remains the authority for FSH conformance.
        // Ignore literals and comments so examples inside descriptions cannot bind a model.
        const structural = draft.content.replace(
            /"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
            (literal) => literal.replace(/[^\r\n]/g, " "),
        );
        const definitions = [];
        let current;
        for (const raw of structural.split(/\r?\n/)) {
            const line = raw.trim();
            const header =
                /^(Alias|Profile|Extension|Logical|Resource|ValueSet|CodeSystem|Instance|Invariant|RuleSet|Mapping):\s*(\S+)\s*$/.exec(
                    line,
                );
            if (header) {
                current = [
                    "Profile",
                    "Extension",
                    "Logical",
                    "Resource",
                    "ValueSet",
                    "CodeSystem",
                    "Instance",
                ].includes(header[1])
                    ? { name: header[2], ids: [] }
                    : null;
                if (current) definitions.push(current);
            } else {
                const id = /^Id:\s*([A-Za-z0-9.-]{1,64})\s*$/.exec(line);
                if (current && id) current.ids.push(id[1]);
            }
        }
        const matches = definitions.filter((definition) =>
            definition.ids.length ? definition.ids.includes(item.artifactId) : definition.name === item.artifactId,
        );
        if (matches.length !== 1 || matches[0].ids.length > 1)
            throw Object.assign(
                problem(
                    "The selected FSH draft must declare exactly one model with artifact ID " +
                        item.artifactId +
                        " (Id, or the FSH declaration name when Id is omitted). The inventory display label is independent.",
                ),
                { code: "AUTHORING_FAMILY_MISMATCH", retryable: true },
            );
        return;
    }
    let resource;
    try {
        resource = JSON.parse(draft.content);
    } catch {
        throw problem("Bind an exact JSON FHIR artifact.");
    }
    if (!fhirModelTypes.has(resource.resourceType) && !item.syntheticDrafts?.includes(draft.sha256))
        throw problem(
            "Instance examples must come from the synthetic example generator; patient records cannot be inventory artifacts.",
        );
    if (resource.id !== item.artifactId) throw problem("The artifact ID does not match the selected inventory item.");
    item.resourceHash = hash(JSON.stringify(resource));
    item.paths = fhirPaths(resource);
}
export function compiledFhirPath(plan, output) {
    const path = output.path;
    if (
        typeof path !== "string" ||
        !/^fsh-generated\/resources\/[A-Za-z0-9_./-]+\.json$/.test(path) ||
        path.split("/").some((part) => !part || part === "." || part === "..")
    )
        return null;
    return [plan.folder, path].filter(Boolean).join("/");
}
export function compiledFhirOutput(plan, item, path) {
    if (
        item?.standard !== "FHIR" ||
        !item.path.endsWith(".fsh") ||
        !item.draft?.sha256 ||
        !Array.isArray(item.compilation?.outputs) ||
        item.compilation.sourceSha256 !== item.draft.sha256
    )
        return null;
    const matches = item.compilation.outputs.filter((output) => compiledFhirPath(plan, output) === path);
    return matches.length === 1 ? matches[0] : null;
}
export function fhirExportsDelivered(item) {
    if (item.standard !== "FHIR" || !item.path.endsWith(".fsh")) return true;
    return (
        !!item.draft?.sha256 &&
        Array.isArray(item.compilation?.outputs) &&
        item.compilation.sourceSha256 === item.draft.sha256 &&
        item.compilation.outputs.length > 0 &&
        item.compilation.outputs.every(
            (output) =>
                output.saved?.sha256 === output.sha256 &&
                output.readback?.sha256 === output.sha256 &&
                output.readback.revision === output.saved.revision,
        )
    );
}
export function observeFhirExportDelivery(plan, item, name, args, data) {
    if (
        args.repository !== plan.repository ||
        !["personal_repository_save", "personal_repository_get", "personal_repository_verify"].includes(name)
    )
        return false;
    const output = compiledFhirOutput(plan, item, args.path);
    if (
        !output ||
        !item.validation?.valid ||
        item.validation.sha256 !== item.draft?.sha256 ||
        !output.validation?.valid
    )
        return false;
    const artifact = data.artifact || data;
    if (
        name === "personal_repository_save" &&
        data.saved === true &&
        data.sha256 === output.sha256 &&
        /^[a-f0-9]{40,64}$/.test(data.commit || "")
    ) {
        output.saved = { repository: args.repository, path: args.path, sha256: data.sha256, revision: data.commit };
        delete output.readback;
        if (item.pendingSave?.path === args.path) delete item.pendingSave;
        return true;
    }
    if (
        name === "personal_repository_verify" &&
        artifact.verified === true &&
        artifact.currentBranchVerified === true &&
        artifact.sha256 === output.sha256 &&
        /^[a-f0-9]{40,64}$/.test(artifact.ref || "") &&
        (!item.pendingSave || item.pendingSave.code === "APPROVAL_EXPIRED")
    ) {
        output.saved = {
            repository: args.repository,
            path: args.path,
            sha256: artifact.sha256,
            revision: artifact.ref,
            origin: "verified_existing_compilation",
            writePerformed: false,
        };
        if (item.pendingSave?.path === args.path) delete item.pendingSave;
    }
    if (
        ["personal_repository_get", "personal_repository_verify"].includes(name) &&
        (name !== "personal_repository_verify" || artifact.verified === true) &&
        output.saved?.repository === args.repository &&
        artifact.sha256 === output.saved.sha256 &&
        artifact.ref === output.saved.revision
    ) {
        output.readback = { sha256: artifact.sha256, revision: artifact.ref };
        return true;
    }
    return false;
}
export function fhirReady(item) {
    return item.standard !== "FHIR" || item.validation?.qualified === true;
}
function fileDraft(file, checkpoints) {
    const content =
        typeof file.content === "string"
            ? file.content
            : file.draftId
              ? checkpoints.getDraft(file.draftId).content
              : null;
    return content ? { content, id: file.draftId || null, sha256: hash(content), path: file.path } : null;
}
function replaceDraft(item, draft) {
    if (item.draft?.sha256 !== draft.sha256) {
        delete item.validation;
        delete item.compilation;
        item.coverage = {};
        delete item.saved;
        delete item.readback;
        item.paths = [];
    }
    item.draft = { id: draft.id, sha256: draft.sha256 };
    bindFhir(item, draft);
}
export function observeFhir(plan, item, name, args, data, checkpoints) {
    if (item.standard !== "FHIR" || args.projectId !== item.projectId) return false;
    const input = fhirInput(args, checkpoints);
    if (
        ["fhir_profile", "fhir_example_generate"].includes(name) &&
        (name === "fhir_example_generate" || args.action === "generate")
    ) {
        if (name === "fhir_example_generate" && data.synthetic !== true) return false;
        for (const file of data.files || []) {
            const draft = fileDraft(file, checkpoints);
            if (!draft) continue;
            if (name === "fhir_example_generate")
                item.syntheticDrafts = [...new Set([...(item.syntheticDrafts || []), draft.sha256])];
            if (item.path.endsWith("/" + file.path) || item.path === file.path) replaceDraft(item, draft);
        }
        return true;
    }
    if (name === "fhir_fsh_compile") {
        if (data.success !== true) return false;
        const inputs = (input.files || []).filter((f) => f.content).map((f) => hash(f.content));
        if (item.path.endsWith(".fsh") && !inputs.includes(item.draft?.sha256)) return false;
        const outputs = (data.files || [])
            .map((f) => fileDraft(f, checkpoints))
            .filter(Boolean)
            .map((d) => {
                const r = JSON.parse(d.content);
                return {
                    ...d,
                    resourceHash: hash(JSON.stringify(r)),
                    resourceType: r.resourceType,
                    resourceId: r.id,
                    paths: fhirPaths(r),
                };
            });
        if (item.path.endsWith(".fsh")) {
            if (!outputs.some((o) => o.resourceId === item.artifactId)) return false;
            item.compilation = { sourceSha256: item.draft.sha256, outputs: outputs.map(({ content, ...d }) => d) };
            item.validation = {
                sha256: item.draft.sha256,
                valid: false,
                qualified: false,
                scope: "Compiled; native validation of every generated resource is required.",
            };
            item.paths = [...new Set(outputs.flatMap((d) => d.paths))];
            return true;
        }
        const output = outputs.find((d) => d.resourceId === item.artifactId);
        if (output) {
            replaceDraft(item, output);
            return true;
        }
    }
    if (name === "fhir_artifact" && ["get", "save"].includes(args.action) && !plan.repository) {
        if (String(input.path || "").replace(/^fhir\//, "") !== item.path) return false;
        if (args.action === "save" && data.sha256 === item.draft?.sha256 && typeof data.revision === "string") {
            item.saved = { projectId: args.projectId, path: item.path, sha256: data.sha256, revision: data.revision };
            delete item.readback;
            return true;
        }
        if (
            args.action === "get" &&
            item.saved?.projectId === args.projectId &&
            data.sha256 === item.saved.sha256 &&
            data.revision === item.saved.revision
        ) {
            item.readback = { sha256: data.sha256, revision: data.revision };
            return true;
        }
    }
    if (
        ["fhir_profile", "fhir_artifact"].includes(name) &&
        args.action === "validate" &&
        input.content &&
        typeof data.valid === "boolean"
    ) {
        const resource = JSON.parse(input.content),
            resourceHash = hash(JSON.stringify(resource));
        if (data.artifactHash !== resourceHash) return false;
        const validation = {
            valid: data.valid && data.counts?.errors === 0,
            qualified: qualified(data),
            scope: data.scope,
            counts: data.counts,
            terminology: data.terminology,
            evidence: data.evidence
                ? {
                      tool: data.evidence.tool,
                      version: data.evidence.version,
                      inputHashes: data.evidence.inputHashes,
                      dependencies: data.evidence.dependencies,
                      completedAt: data.evidence.completedAt,
                  }
                : null,
        };
        if (item.path.endsWith(".fsh")) {
            const output = item.compilation?.outputs.find((o) => o.resourceHash === resourceHash);
            if (!output || item.compilation.sourceSha256 !== item.draft?.sha256) return false;
            output.validation = validation;
            const outputs = item.compilation.outputs;
            item.validation = {
                sha256: item.draft.sha256,
                valid: outputs.length > 0 && outputs.every((o) => o.validation?.valid),
                qualified: outputs.every((o) => o.validation?.qualified),
                scope: "Native validation of every exact compiled resource",
            };
            item.openFindingCount = outputs.reduce((n, o) => n + (o.validation?.counts?.warnings || 0), 0);
            item.terminology = data.terminology;
            return true;
        }
        if (resourceHash !== item.resourceHash || hash(input.content) !== item.draft?.sha256) return false;
        // Exact profile context is required for synthetic examples, not base-only validation.
        if (!fhirModelTypes.has(resource.resourceType)) {
            const profiles =
                input.profileDraftIds?.map((id) => JSON.parse(checkpoints.getDraft(id).content)) ||
                input.profiles ||
                [];
            if (
                !input.profile ||
                !profiles.some(
                    (p) =>
                        resource.meta?.profile?.some((c) => c.split("|")[0] === p.url) &&
                        input.profile.split("|")[0] === p.url,
                )
            )
                return false;
        }
        item.validation = { ...validation, sha256: item.draft.sha256 };
        item.terminology = data.terminology;
        item.openFindingCount = data.counts?.warnings || 0;
        return true;
    }
    return false;
}
