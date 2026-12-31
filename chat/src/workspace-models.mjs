import { createHash, randomUUID } from "node:crypto";
import { readModels } from "./models.mjs";
import { RepositoryModels } from "./repository-models.mjs";
import { inspectModel } from "./model-viewer.mjs";
import { problem } from "./personal-http.mjs";

// Never reuse native inspection reports across a browser-backend image rollout.
const inspectionCohort = randomUUID();
const inspectionTtl = 5 * 60 * 1000;
const uuid = "[a-f0-9-]{36}";
const remoteId = new RegExp("^(chat|repo)_(" + uuid + ")$");
const modelPath = /\.(?:oet(?:\.xml)?|opt(?:\.xml)?|adlt|adl|adls|adlf|xml)$/i;
const inFolder = (path, folder) => !folder || path.startsWith(folder + "/");

// Resolve destinations with the same workspace identity and precedence as chat.
// No connection secrets, writes, inferred clinical approval or source fallback.
export async function readWorkspaceModels(client, requestUrl, context) {
    const { store, connections, identity, signal } = context;
    const url = new URL(requestUrl, "http://workspace");
    const route = url.pathname.slice("/chat/api/models/".length);
    if (route === "projects" && !url.search) {
        const projects = store.projects(identity).map((project) => {
            const destination = store.destination(identity, project.id);
            return {
                id: "chat_" + project.id,
                name: project.name,
                source: "remote",
                repository: destination.repository,
                folder: destination.folder,
                configured: !!destination.repository,
            };
        });
        for (const repo of connections.list(identity).filter((item) => ["github", "gitlab"].includes(item.kind)))
            projects.push({
                id: "repo_" + repo.id,
                name: repo.label,
                source: "remote",
                kind: repo.kind,
                configured: true,
            });
        const warnings = [];
        try {
            const internal = await readModels(client, requestUrl);
            projects.unshift(...internal.projects.map((project) => ({ ...project, source: "local" })));
        } catch {
            if (!projects.length)
                throw problem(
                    "Workspace model storage is unavailable. Refresh to retry; connected repositories can be added in workspace settings.",
                    503,
                );
            warnings.push("Workspace model storage could not be loaded. Remote repositories remain available.");
        }
        return { projects, warnings };
    }
    const params = url.searchParams;
    if (
        !["project", "artifact", "structure"].includes(route) ||
        [...params.keys()].some(
            (key) => !["project", "path", "revision", "ref"].includes(key) || params.getAll(key).length !== 1,
        )
    )
        throw problem("Invalid model request.");
    const id = params.get("project") || "";
    const match = id.match(remoteId);
    if (!match) {
        if (route !== "structure") return readModels(client, requestUrl);
        const sourceUrl = new URL(url);
        sourceUrl.pathname = "/chat/api/models/artifact";
        sourceUrl.searchParams.delete("ref");
        const file = await readModels(client, sourceUrl.toString());
        const format = formatFor(file.path),
            dependencies = [];
        const verify = (item) => {
            if (
                typeof item.content !== "string" ||
                createHash("sha256").update(item.content).digest("hex") !== item.sha256
            )
                throw problem("The workspace source does not match its stored hash. Reload the model.", 409);
            return item;
        };
        verify(file);
        if (["oet", "adlt"].includes(format)) {
            const projectUrl = new URL("/chat/api/models/project", "http://workspace");
            projectUrl.searchParams.set("project", id);
            const listing = await readModels(client, projectUrl.toString());
            const sources = listing.artifacts.filter((item) => /\.(adl|adls|adlf)$/i.test(item.path));
            if (sources.length > 64)
                throw problem(
                    "This project has more than 64 archetype dependencies. Open an exact template package or its OPT instead.",
                    413,
                );
            for (const item of sources) {
                const dependencyUrl = new URL("/chat/api/models/artifact", "http://workspace");
                dependencyUrl.search = new URLSearchParams({
                    project: id,
                    path: item.path,
                    revision: item.revision,
                }).toString();
                const dependency = verify(await readModels(client, dependencyUrl.toString()));
                dependencies.push({
                    identifier: item.path
                        .split("/")
                        .at(-1)
                        .replace(/\.(adl|adls|adlf)$/i, ""),
                    content: dependency.content,
                });
            }
        }
        const view = await inspectModel(client, { content: file.content, format, dependencies });
        return { ...view, source: "local", revision: file.revision, path: file.path };
    }
    let repository,
        folder = "";
    if (match[1] === "chat") {
        store.project(identity, match[2]); // enforce current workspace membership
        const destination = store.destination(identity, match[2]);
        repository = destination.repository;
        folder = destination.folder || "";
        if (!repository)
            throw problem(
                "This project has no repository selected. Choose its repository in the chat project settings, then refresh Models.",
                409,
            );
    } else repository = match[2];
    const connection = connections.get(identity, repository);
    if (!["github", "gitlab"].includes(connection.kind)) throw problem("Choose a Git repository.");
    const models = new RepositoryModels(connections, identity, signal);
    const origin = {
        source: "remote",
        repository: {
            id: connection.id,
            label: connection.label,
            kind: connection.kind,
            url: connection.url,
            branch: connection.branch,
        },
        folder,
    };
    if (route === "project") {
        if ([...params.keys()].some((key) => key !== "project")) throw problem("Invalid project request.");
        const listing = await models.list({ repository });
        return {
            project: { id, ...origin },
            ref: listing.ref,
            artifacts: listing.items
                .filter((item) => inFolder(item.path, folder))
                .map((item) => ({ ...item, source: "remote", status: "SAVED · review not assessed" })),
        };
    }
    const path = params.get("path"),
        ref = params.get("ref"),
        revision = params.get("revision");
    if (
        !path ||
        path.length > 1024 ||
        !modelPath.test(path) ||
        !inFolder(path, folder) ||
        path.split("/").some((part) => !part || part === "." || part === "..") ||
        /[\\\x00-\x1f\x7f]/.test(path) ||
        !/^[a-f0-9]{40,64}$/.test(ref || "") ||
        (revision !== null && !/^[a-f0-9]{40,64}$/.test(revision))
    )
        throw problem("Reload the project and choose an exact model revision.");
    const args = { repository, path, ref };
    const file = await models.get(args);
    if (!file.exists) throw problem("This model is missing at the selected revision. Refresh the project.", 404);
    if (revision && file.revision !== revision) throw problem("The file revision changed. Refresh the project.", 409);
    if (route === "artifact")
        return {
            ...file,
            ...origin,
            status: "SAVED · review not assessed",
            metadata: { ...origin, ref },
            content_encoding: "utf8",
        };
    const packageFile = await models.package(args);
    const input = {
        content: packageFile.content,
        dependencies: packageFile.dependencies,
        format: formatFor(path),
    };
    const exactInputs = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const inspectionKey = models.cache.key(
        identity,
        connection,
        ref,
        "inspection:" + inspectionCohort,
        path + ":" + exactInputs,
    );
    // Access and every package byte/hash have been rechecked above. Cache neither
    // permissions nor failures; successful reports keep their original diagnostics.
    const retained = models.cache.get(inspectionKey);
    const reusable =
        retained && retained.inspectedAt > Date.now() - inspectionTtl && retained.view?.validation?.valid === true;
    const view = reusable ? retained.view : await inspectModel(client, input);
    const inspectedAt = reusable ? retained.inspectedAt : Date.now();
    if (!reusable && view.validation?.valid === true) models.cache.set(inspectionKey, { inspectedAt, view });
    return {
        ...view,
        ...origin,
        path,
        revision: file.revision,
        ref,
        dependencySource: packageFile.dependencySource,
        inspectionCache: { reused: !!reusable, inspectedAt: new Date(inspectedAt).toISOString() },
        authoringFindings: packageFile.authoringFindings || null,
    };
}
export function formatFor(path) {
    if (/\.oet(?:\.xml)?$/i.test(path)) return "oet";
    if (/\.adlt$/i.test(path)) return "adlt";
    if (/\.(?:opt(?:\.xml)?|xml)$/i.test(path)) return "opt14";
    return "adl2";
}
