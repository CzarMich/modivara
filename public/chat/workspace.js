import { registerRecovery } from "./session-recovery.js";
("use strict");
const $ = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll("[data-tab]")];
let session,
    projectsLoaded = false,
    modelProjects = [],
    modelWarnings = [],
    projectPrincipal = null,
    artifacts = [],
    artifactPage = 0,
    artifactPageSize = 10,
    selected,
    loading = false;
registerRecovery("models", {
    capture: () => ({
        project: $("model-project").value,
        origin: $("model-origin").value,
        path: selected?.path,
        query: $("model-filter").value,
        kind: $("model-kind").value,
        page: artifactPage,
    }),
    restore: async (value) => {
        if (!value?.project) return;
        await run(async () => {
            $("model-origin").value = value.origin || "both";
            await loadProjects();
            if (![...$("model-project").options].some((option) => option.value === value.project)) return;
            $("model-project").value = value.project;
            await loadProject();
            $("model-filter").value = value.query || "";
            $("model-kind").value = value.kind || "all";
            artifactPage = value.page || 0;
            renderList();
        });
        const button = [...$("model-list").querySelectorAll("[data-model-path]")].find(
            (button) => button.dataset.modelPath === value.path,
        );
        if (button) await button.onclick();
    },
});
const headings = {
    chat: "Clinical modelling",
    models: "Model repository",
    fhir: "FHIR modelling",
    mappings: "Cross-standard mappings",
    aql: "AQL workspace",
    governance: "Model governance",
    accounts: "Accounts and access",
    help: "Workspace help",
};
function activate(name, update = true) {
    if (!headings[name]) name = "chat";
    document.body.dataset.section = name;
    for (const tab of tabs) {
        const active = tab.dataset.tab === name;
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
        $("panel-" + tab.dataset.tab).hidden = !active;
    }
    $("section-title").textContent = headings[name];
    document.title = headings[name] + " · Modivara";
    if (update && location.hash !== "#" + name) history.pushState(null, "", "#" + name);
    $("sidebar").classList.remove("open");
    document.dispatchEvent(new CustomEvent("workspace:" + name));
    if (name === "models" && session?.authenticated && !projectsLoaded) run(loadProjects);
}
for (const tab of tabs) {
    tab.onclick = () => activate(tab.dataset.tab);
    tab.onkeydown = (event) => {
        const available = tabs.filter((item) => !item.hidden);
        const index = available.indexOf(tab);
        let next;
        if (["ArrowRight", "ArrowDown"].includes(event.key)) next = (index + 1) % available.length;
        else if (["ArrowLeft", "ArrowUp"].includes(event.key)) next = (index + available.length - 1) % available.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = available.length - 1;
        else return;
        event.preventDefault();
        available[next].focus();
        activate(available[next].dataset.tab);
    };
}
function navigateHash(initial = false) {
    const name = location.hash.slice(1);
    const topic = name.startsWith("help-") ? $(name) : null;
    if (topic && $("panel-help").contains(topic)) {
        activate("help", false);
        requestAnimationFrame(() => {
            if (document.body.dataset.section !== "help" || location.hash.slice(1) !== topic.id) return;
            const panel = $("panel-help");
            // Scroll only the content pane. scrollIntoView also moves clipped frame
            // ancestors, which can hide the heading underneath the application bars.
            topic.focus({ preventScroll: true });
            if (document.body.classList.contains("application-workspace")) {
                for (let frame = panel.parentElement; frame && frame !== document.body; frame = frame.parentElement)
                    frame.scrollTop = 0;
                if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
            }
            panel.scrollTo({
                top: panel.scrollTop + topic.getBoundingClientRect().top - panel.getBoundingClientRect().top - 16,
                behavior: "auto",
            });
        });
    } else if (headings[name] || !name || initial) activate(name, false);
}
window.addEventListener("hashchange", () => navigateHash());
// The application frame is assembled by a later module; re-align initial
// deep links after that layout and native fragment restoration have completed.
window.addEventListener(
    "load",
    () => {
        if (location.hash.startsWith("#help-")) navigateHash();
    },
    { once: true },
);
$("share-help").addEventListener("click", () => $("share-dialog").close());

function status(message) {
    $("model-notice").textContent = message;
    $("model-notice").hidden = !message;
}
async function get(path) {
    const principal = session?.user?.id;
    const response = await fetch("/chat/api/models/" + path, { signal: AbortSignal.timeout(150000) });
    const data = await response.json();
    if (response.status === 401) document.dispatchEvent(new Event("workspace:session-expired"));
    if (!response.ok) throw new Error(data.error || "The repository is unavailable. Please retry.");
    if (!session?.authenticated || session.user?.id !== principal)
        throw new Error("The sign-in session changed. Refresh the repository to continue.");
    return data;
}
async function run(action) {
    if (loading) return;
    loading = true;
    $("panel-models").setAttribute("aria-busy", "true");
    $("refresh-models").disabled = true;
    $("model-project").disabled = true;
    $("model-origin").disabled = true;
    $("model-kind").disabled = true;
    $("open-local-models").disabled = true;
    status("Loading from the model repository…");
    try {
        await action();
        status(modelWarnings.join(" "));
    } catch (error) {
        status(
            error.name === "TimeoutError" ? "The repository took too long to respond. Please retry." : error.message,
        );
    } finally {
        loading = false;
        $("panel-models").setAttribute("aria-busy", "false");
        $("refresh-models").disabled = !session?.authenticated;
        $("model-project").disabled = !session?.authenticated;
        $("model-origin").disabled = !session?.authenticated;
        $("model-kind").disabled = !session?.authenticated;
        $("open-local-models").disabled = !session?.authenticated;
    }
}
async function loadProjects() {
    const result = await get("projects");
    modelProjects = result.projects;
    modelWarnings = result.warnings || [];
    projectsLoaded = true;
    await applyModelOrigin();
}
async function applyModelOrigin() {
    const current = $("model-project").value,
        origin = $("model-origin").value;
    const projects = modelProjects.filter((project) => origin === "both" || (project.source || "local") === origin);
    $("model-project").replaceChildren(new Option("Select a project", ""));
    for (const project of projects)
        $("model-project").append(
            new Option(
                (project.name || project.id) + " · " + (project.source === "remote" ? "Remote" : "Local workspace"),
                project.id,
            ),
        );
    if (projects.some((project) => project.id === current)) $("model-project").value = current;
    else if (projects.length) $("model-project").value = projects[0].id;
    $("model-local-area").hidden = origin === "remote" || !$("model-local-files").options.length;
    if ($("model-project").value) await loadProject();
    else {
        artifacts = [];
        selected = null;
        $("model-detail").hidden = true;
        renderList();
        document.dispatchEvent(new Event("models:clear"));
    }
}
$("model-origin").onchange = () => run(applyModelOrigin);
async function loadProject() {
    artifactPage = 0;
    selected = null;
    document.dispatchEvent(new Event("models:clear"));
    $("model-detail").hidden = true;
    artifacts = [];
    renderList();
    const project = $("model-project").value;
    if (!project) {
        artifacts = [];
        renderList();
        return;
    }
    const result = await get("project?project=" + encodeURIComponent(project));
    artifacts = result.artifacts;
    renderList();
    if (!project.startsWith("chat_") && !project.startsWith("repo_"))
        document.dispatchEvent(new CustomEvent("workspace:project", { detail: { project } }));
}
function artifactKind(item) {
    const path = item.path.toLowerCase();
    if (/\.(oet|opt|adlt)(\.xml)?$/.test(path)) return "templates";
    if (/(^|\/)archetypes\//.test(path)) return "archetypes";
    if (/(^|\/)templates\//.test(path)) return "templates";
    if (/\.(adl|adls|adlf)$/.test(path)) return "archetypes";
    return "other";
}
$("model-kind").onchange = () => {
    artifactPage = 0;
    selected = null;
    $("model-detail").hidden = true;
    document.dispatchEvent(new Event("models:clear"));
    renderList();
};
function renderList() {
    const query = $("model-filter").value.trim().toLowerCase();
    const kind = $("model-kind").value;
    const items = artifacts.filter(
        (item) => item.path.toLowerCase().includes(query) && (kind === "all" || artifactKind(item) === kind),
    );
    $("model-list").replaceChildren();
    $("model-count").textContent = String(items.length);
    const pages = Math.max(1, Math.ceil(items.length / artifactPageSize));
    artifactPage = Math.max(0, Math.min(artifactPage, pages - 1));
    const offset = artifactPage * artifactPageSize;
    $("model-page-status").textContent = items.length
        ? offset +
          1 +
          "–" +
          Math.min(offset + artifactPageSize, items.length) +
          " of " +
          items.length +
          " · Page " +
          (artifactPage + 1) +
          " of " +
          pages
        : "No artifacts";
    $("model-page-previous").disabled = artifactPage === 0;
    $("model-page-next").disabled = artifactPage + 1 >= pages;
    $("model-page-size").disabled = items.length === 0;

    if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = artifacts.length
            ? "No models match this filter."
            : $("model-project").value
              ? "No model files were found in this project folder."
              : "Choose a project or open local files. Use Show to switch between local and remote models.";
        $("model-list").append(empty);
    }
    for (const item of items.slice(offset, offset + artifactPageSize)) {
        const button = document.createElement("button");
        button.dataset.modelPath = item.path;
        button.className = "artifact-item";
        button.setAttribute("aria-pressed", String(selected?.path === item.path));
        const name = document.createElement("strong"),
            type = document.createElement("span");
        name.textContent = item.path.split("/").at(-1);
        const extension = item.path.split(".").at(-1).toUpperCase();
        type.textContent = extension + " · " + (item.source === "remote" ? "Remote" : "Local workspace");
        button.append(name, type);
        button.title = item.path;
        button.onclick = () =>
            run(async () => {
                selected = await get(
                    "artifact?project=" +
                        encodeURIComponent($("model-project").value) +
                        "&path=" +
                        encodeURIComponent(item.path) +
                        "&revision=" +
                        encodeURIComponent(item.revision) +
                        (item.ref ? "&ref=" + encodeURIComponent(item.ref) : ""),
                );
                $("model-detail").hidden = false;
                $("model-title").textContent = selected.path;
                $("model-state").textContent = selected.status;
                $("model-revision").textContent = "Revision " + selected.revision + " · SHA-256 " + selected.sha256;
                $("model-source").textContent =
                    selected.content_encoding === "base64"
                        ? "Original binary file · " +
                          selected.size_bytes +
                          " bytes. Download to inspect in a compatible application."
                        : selected.content;
                $("model-metadata").textContent = JSON.stringify(selected.metadata, null, 2);
                $("discuss-model").disabled = false;
                $("review-model").disabled = selected.source === "remote";
                $("review-model").title =
                    selected.source === "remote"
                        ? "Repository browsing does not establish a governance review record."
                        : "";
                renderList();
                document.dispatchEvent(
                    new CustomEvent("models:selected", {
                        detail: { project: $("model-project").value, file: selected },
                    }),
                );
                $("model-detail").setAttribute("tabindex", "-1");
                $("model-detail").focus({ preventScroll: true });
            });
        $("model-list").append(button);
    }
}
$("refresh-models").onclick = () => run(loadProjects);
$("model-project").onchange = () => run(loadProject);
$("model-filter").oninput = () => {
    artifactPage = 0;
    renderList();
};
$("model-page-previous").onclick = () => {
    artifactPage--;
    renderList();
    $("model-list").scrollTop = 0;
};
$("model-page-next").onclick = () => {
    artifactPage++;
    renderList();
    $("model-list").scrollTop = 0;
};
$("model-page-size").onchange = () => {
    const size = Number($("model-page-size").value);
    artifactPageSize = [10, 25, 50].includes(size) ? size : 10;
    artifactPage = 0;
    renderList();
    $("model-list").scrollTop = 0;
};
$("discuss-model").onclick = () => {
    if (!selected) return;
    activate("chat");
    document.dispatchEvent(
        new CustomEvent("workspace:discuss", {
            detail: {
                prompt:
                    "Help me review " +
                    selected.path +
                    (selected.source === "remote"
                        ? " in connected repository " + selected.repository.id + ", Git commit " + selected.ref
                        : " in project " + $("model-project").value) +
                    ", exact revision " +
                    selected.revision +
                    ". Retrieve the source and explain the modelling decisions and any unresolved validation findings. Keep changes as drafts.",
            },
        }),
    );
};
$("download-model").onclick = () => {
    if (!selected) return;
    const bytes =
        selected.content_encoding === "base64"
            ? Uint8Array.from(atob(selected.content_base64), (c) => c.charCodeAt(0))
            : new TextEncoder().encode(selected.content);
    const link = document.createElement("a"),
        url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
    link.href = url;
    link.download = selected.path.split("/").at(-1);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
};
$("review-model").onclick = () => activate("governance");
$("query-model").onclick = () => {
    if (!selected || typeof selected.content !== "string") return;
    activate("aql");
    document.dispatchEvent(new CustomEvent("workspace:query-model", { detail: selected }));
};
document.addEventListener("models:local-selected", (event) => {
    selected = { path: event.detail.name, content: event.detail.content, source: "local-file" };
    $("discuss-model").disabled = true;
    $("review-model").disabled = true;
});
function updateSession(value) {
    if (!value.authenticated || (projectPrincipal && value.user?.id && projectPrincipal !== value.user.id)) {
        selected = null;
        projectsLoaded = false;
        modelProjects = [];
        modelWarnings = [];
        artifacts = [];
        renderList();
        $("model-project").replaceChildren(new Option("Select a project", ""));
        $("model-detail").hidden = true;
        $("model-source").textContent = "";
        $("model-metadata").textContent = "";
    }
    if (value.authenticated && value.user?.id) {
        if (projectPrincipal && projectPrincipal !== value.user.id) {
            projectsLoaded = false;
            artifacts = [];
            selected = null;
            artifactPage = 0;
            $("model-project").replaceChildren(new Option("Select a project", ""));
            renderList();
        }
        projectPrincipal = value.user.id;
    }
    session = value;
    $("refresh-models").disabled = !session.authenticated;
    $("model-project").disabled = !session.authenticated;
    $("model-origin").disabled = !session.authenticated || loading;
    $("model-kind").disabled = !session.authenticated || loading;
    if (session.authenticated && document.body.dataset.section === "models" && !projectsLoaded) run(loadProjects);
}
document.addEventListener("workspace:session-expired", () => {
    session = { ...session, authenticated: false };
    projectsLoaded = false;
    modelProjects = [];
    artifacts = [];
    renderList();
    $("model-project").replaceChildren(new Option("Select a project", ""));
    selected = null;
    $("model-detail").hidden = true;
    $("model-source").textContent = "";
    $("model-metadata").textContent = "";
});
document.addEventListener("workspace:session", (event) => updateSession(event.detail));
fetch("/chat/api/session")
    .then((r) => r.json())
    .then(updateSession)
    .catch(() => status("Sign-in status could not be loaded. Refresh to retry."));
navigateHash(true);

// Immediate, local action labels; native title bubbles otherwise add a long browser delay.
const actionTooltip = document.createElement("div");
actionTooltip.id = "workspace-action-tooltip";
actionTooltip.setAttribute("role", "tooltip");
actionTooltip.hidden = true;
document.body.append(actionTooltip);
let tooltipControl = null;
const tooltipSelector =
    ".workspace-tabs button, .quiet-icon, #new-chat, #new-project, .leticia-header-actions button, .leticia-settings > summary";
function hideActionTooltip() {
    if (tooltipControl) {
        const ids = (tooltipControl.getAttribute("aria-describedby") || "")
            .split(" ")
            .filter((id) => id && id !== actionTooltip.id);
        if (ids.length) tooltipControl.setAttribute("aria-describedby", ids.join(" "));
        else tooltipControl.removeAttribute("aria-describedby");
    }
    tooltipControl = null;
    actionTooltip.hidden = true;
}
function showActionTooltip(control) {
    if (!control) return;
    if (tooltipControl !== control) hideActionTooltip();
    const label =
        control.title || control.dataset.actionHint || control.getAttribute("aria-label") || control.textContent.trim();
    if (!label) return;
    control.dataset.actionHint = label;
    control.removeAttribute("title");
    tooltipControl = control;
    actionTooltip.textContent =
        label +
        (control.disabled
            ? document.querySelector("#stop:not([hidden])")
                ? " — available when the current operation finishes."
                : " — currently unavailable; check sign-in and connection status."
            : "");
    actionTooltip.hidden = false;
    const rect = control.getBoundingClientRect(),
        box = actionTooltip.getBoundingClientRect();
    const sidebar = control.closest(".sidebar, .application-navigation");
    const x = sidebar ? rect.right + 8 : rect.left + rect.width / 2 - box.width / 2;
    const y = sidebar ? rect.top + rect.height / 2 - box.height / 2 : rect.top - box.height - 8;
    actionTooltip.style.left = Math.max(8, Math.min(innerWidth - box.width - 8, x)) + "px";
    actionTooltip.style.top = Math.max(8, Math.min(innerHeight - box.height - 8, y)) + "px";
    const ids = new Set((control.getAttribute("aria-describedby") || "").split(" ").filter(Boolean));
    ids.add(actionTooltip.id);
    control.setAttribute("aria-describedby", [...ids].join(" "));
}
document.addEventListener("pointerover", (event) => {
    const control = event.target.closest?.(tooltipSelector);
    if (control && !control.contains(event.relatedTarget)) showActionTooltip(control);
});
document.addEventListener("pointerout", (event) => {
    if (tooltipControl && !tooltipControl.contains(event.relatedTarget)) hideActionTooltip();
});
document.addEventListener("focusin", (event) => showActionTooltip(event.target.closest?.(tooltipSelector)));
document.addEventListener("focusout", hideActionTooltip);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideActionTooltip();
});
document.addEventListener(
    "scroll",
    (event) => {
        if (event.target === document || event.target.contains?.(tooltipControl)) hideActionTooltip();
    },
    true,
);
addEventListener("resize", hideActionTooltip);
