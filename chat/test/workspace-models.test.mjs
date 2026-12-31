import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PersonalConnections } from "../src/personal-connections.mjs";
import { readWorkspaceModels } from "../src/workspace-models.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const blob = (value) =>
    createHash("sha1")
        .update("blob " + Buffer.byteLength(value) + "\0" + value)
        .digest("hex");
const ref = "a".repeat(40),
    project = "11111111-1111-4111-8111-111111111111";
function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), "workspace-models-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const files = { "PhD/templates/opt/scales.opt": "<template/>", "Other/templates/opt/private.opt": "<other/>" };
    let revoked = false;
    const reply = (data) => ({ status: 200, text: JSON.stringify(data) });
    const connections = new PersonalConnections(
        { dataDir: directory, providerEncryptionKey: "ab".repeat(32) },
        {
            request: async (url, options) => {
                assert.equal(options.method, undefined, "model browsing cannot write");
                if (revoked) return { status: 403, text: "{}" };
                const path = new URL(url).pathname;
                if (path.includes("/git/ref/")) return reply({ object: { sha: ref } });
                if (path.includes("/git/trees/"))
                    return reply({
                        tree: Object.entries(files).map(([path, text]) => ({
                            path,
                            sha: blob(text),
                            type: "blob",
                            mode: "100644",
                        })),
                    });
                if (path.includes("/git/blobs/"))
                    return {
                        status: 200,
                        text: Object.values(files).find((text) => blob(text) === path.split("/").at(-1)),
                    };
                throw Error("Unexpected request");
            },
        },
    );
    const repo = connections.add("alice", {
        kind: "github",
        label: "Research",
        url: "https://github.com/alice/models",
        branch: "main",
        token: "fixture-token",
    }).connection;
    const store = {
        projects: (identity) => {
            assert.equal(identity, "alice");
            return [{ id: project, name: "PhD" }];
        },
        project: (identity, id) => {
            assert.equal(identity, "alice");
            if (id !== project) throw Object.assign(Error("Chat project not found"), { status: 404 });
            return { id };
        },
        destination: (identity, id) => {
            store.project(identity, id);
            return { repository: repo.id, folder: "PhD" };
        },
    };
    const client = {
        tools: async () => [{ name: "model_projects" }, { name: "model_inspect" }],
        call: async (name, args) => ({
            structuredContent: {
                success: true,
                result:
                    name === "model_projects"
                        ? { projects: [{ id: "local", name: "Internal" }] }
                        : {
                              content_sha256: hash(args.content),
                              valid: true,
                              inspection: {
                                  paths: [
                                      {
                                          index: 0,
                                          parent_index: null,
                                          path: "/",
                                          rm_type: "COMPOSITION",
                                          label: "Scales",
                                      },
                                  ],
                              },
                          },
            },
        }),
    };
    return {
        client,
        context: { store, connections, identity: "alice" },
        repo,
        revoke: () => {
            revoked = true;
        },
    };
}
test("Models lists chat destinations, connected repositories and local storage with distinct origins", async (t) => {
    const { client, context, repo } = fixture(t);
    const result = await readWorkspaceModels(client, "/chat/api/models/projects", context);
    assert(result.projects.some((item) => item.id === "chat_" + project && item.source === "remote"));
    assert(result.projects.some((item) => item.id === "repo_" + repo.id && item.source === "remote"));
    assert(result.projects.some((item) => item.id === "local" && item.source === "local"));
    client.call = async () => {
        throw Error("private upstream error");
    };
    const partial = await readWorkspaceModels(client, "/chat/api/models/projects", context);
    assert.equal(partial.warnings.length, 1);
    assert(!JSON.stringify(partial).includes("private upstream"));
    assert(partial.projects.some((item) => item.id === "chat_" + project));
});
test("PhD model selection loads its folder and pins bytes and hierarchy to the listed Git commit", async (t) => {
    const { client, context } = fixture(t);
    const listing = await readWorkspaceModels(client, "/chat/api/models/project?project=chat_" + project, context);
    assert.equal(listing.artifacts.length, 1);
    const item = listing.artifacts[0];
    const query = new URLSearchParams({
        project: "chat_" + project,
        path: item.path,
        revision: item.revision,
        ref: item.ref,
    });
    const file = await readWorkspaceModels(client, "/chat/api/models/artifact?" + query, context);
    assert.equal(file.content, "<template/>");
    assert.equal(file.sha256, hash(file.content));
    assert.equal(file.ref, ref);
    const view = await readWorkspaceModels(client, "/chat/api/models/structure?" + query, context);
    assert.equal(view.nodes[0].label, "Scales");
    assert.equal(view.ref, ref);
    assert.equal(view.source_sha256, file.sha256);
});
test("Model reads reject cross-project paths, unknown workspace projects and stale revisions", async (t) => {
    const { client, context } = fixture(t);
    for (const [path, revision, commit] of [
        ["Other/templates/opt/private.opt", "b".repeat(40), ref],
        ["PhD/../Other/templates/opt/private.opt", "b".repeat(40), ref],
        ["PhD/templates/opt/scales.opt", "b".repeat(40), ref],
        ["PhD/templates/opt/scales.opt", "b".repeat(40), "HEAD"],
    ])
        await assert.rejects(
            readWorkspaceModels(
                client,
                "/chat/api/models/artifact?" +
                    new URLSearchParams({ project: "chat_" + project, path, revision, ref: commit }),
                context,
            ),
        );
    await assert.rejects(
        readWorkspaceModels(
            client,
            "/chat/api/models/project?project=chat_22222222-2222-4222-8222-222222222222",
            context,
        ),
        (error) => error.status === 404,
    );
    await assert.rejects(
        readWorkspaceModels(client, "/chat/api/models/project?project=chat_" + project + "&project=local", context),
    );
});
test("Cached remote models remain protected by live repository access", async (t) => {
    const { client, context, revoke } = fixture(t);
    const listing = await readWorkspaceModels(client, "/chat/api/models/project?project=chat_" + project, context);
    const item = listing.artifacts[0];
    const query = new URLSearchParams({
        project: "chat_" + project,
        path: item.path,
        revision: item.revision,
        ref: item.ref,
    });
    await readWorkspaceModels(client, "/chat/api/models/artifact?" + query, context);
    revoke();
    await assert.rejects(readWorkspaceModels(client, "/chat/api/models/artifact?" + query, context));
});

test("internal OET browsing checks exact stored hashes and uses versioned workspace archetypes", async () => {
    const source = "<template/>",
        dependency = "exact internal archetype";
    let corrupt = false;
    const client = {
        tools: async () => ["model_artifact_get", "model_project_get", "template_compile"].map((name) => ({ name })),
        call: async (name, args) => ({
            structuredContent: {
                success: true,
                result:
                    name === "model_project_get"
                        ? {
                              artifacts: [
                                  {
                                      path: "archetypes/openEHR-EHR-COMPOSITION.encounter.v1.adl",
                                      revision: "b".repeat(40),
                                  },
                              ],
                          }
                        : name === "model_artifact_get"
                          ? {
                                path: args.path,
                                revision: args.revision,
                                sha256: hash(args.path.endsWith(".adl") ? dependency : source),
                                status: "DRAFT",
                                content: args.path.endsWith(".adl") ? (corrupt ? "changed bytes" : dependency) : source,
                            }
                          : {
                                content_sha256: hash(source),
                                valid: true,
                                dependencies: args.dependencies.map((item) => ({
                                    identifier: item.identifier,
                                    sha256: hash(item.content),
                                })),
                                inspection: {
                                    paths: [{ index: 0, parent_index: null, path: "/", rm_type: "COMPOSITION" }],
                                },
                            },
            },
        }),
    };
    const route = "/chat/api/models/structure?project=local&path=templates/test.oet&revision=" + "a".repeat(40);
    const result = await readWorkspaceModels(client, route, {});
    assert.equal(result.nodes[0].rm_type, "COMPOSITION");
    corrupt = true;
    await assert.rejects(readWorkspaceModels(client, route, {}), /stored hash/);
});

test("unchanged native inspection is reused only after live repository access and exact package verification", async (t) => {
    const { client, context, repo, revoke } = fixture(t);
    const original = client.call;
    let inspections = 0;
    client.call = async (name, args) => {
        if (name === "model_inspect") inspections++;
        return original(name, args);
    };
    const listing = await readWorkspaceModels(client, "/chat/api/models/project?project=repo_" + repo.id, context);
    const file = listing.artifacts.find((item) => item.path.endsWith("scales.opt"));
    const query = new URLSearchParams({
        project: "repo_" + repo.id,
        path: file.path,
        ref: file.ref,
        revision: file.revision,
    });
    const first = await readWorkspaceModels(client, "/chat/api/models/structure?" + query, context);
    const second = await readWorkspaceModels(client, "/chat/api/models/structure?" + query, context);
    assert.equal(inspections, 1);
    assert.equal(first.inspectionCache.reused, false);
    assert.equal(second.inspectionCache.reused, true);
    assert.deepEqual(first.nodes, second.nodes);
    assert.deepEqual(first.validation, second.validation);
    revoke();
    await assert.rejects(() => readWorkspaceModels(client, "/chat/api/models/structure?" + query, context));
    assert.equal(inspections, 1);
});

test("failed native inspection is retried rather than cached as a successful view", async (t) => {
    const { client, context, repo } = fixture(t);
    const original = client.call;
    let inspections = 0;
    client.call = async (name, args) => {
        if (name !== "model_inspect") return original(name, args);
        inspections++;
        return {
            structuredContent: {
                success: true,
                result: {
                    content_sha256: hash(args.content),
                    valid: false,
                    errors: [{ code: "SOURCE_INVALID", message: "Synthetic invalid source" }],
                },
            },
        };
    };
    const listing = await readWorkspaceModels(client, "/chat/api/models/project?project=repo_" + repo.id, context);
    const file = listing.artifacts.find((item) => item.path.endsWith("scales.opt"));
    const query = new URLSearchParams({
        project: "repo_" + repo.id,
        path: file.path,
        ref: file.ref,
        revision: file.revision,
    });
    for (let i = 0; i < 2; i++) {
        const report = await readWorkspaceModels(client, "/chat/api/models/structure?" + query, context);
        assert.equal(report.validation.valid, false);
        assert.equal(report.inspectionCache.reused, false);
    }
    assert.equal(inspections, 2);
});
