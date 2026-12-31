import { registerRecovery } from "./session-recovery.js";
import { buildModelTree, typeInfo, clinicalTypes, elementValueNodes, nodeDatatypeInfo } from "./model-map.mjs";
import { modelFindings } from "./model-findings.mjs";
const $ = (id) => document.getElementById(id);
const make = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (cls) element.className = cls;
    return element;
};
const svgNS = "http://www.w3.org/2000/svg";
const paths = {
    document: "M5 3h10l4 4v14H5Z M14 3v5h5 M8 12h8 M8 16h8",
    folder: "M3 6h7l2 3h9v12H3Z",
    pulse: "M2 12h5l3-7 4 14 3-7h5",
    assessment: "M8 4H5v17h14V4h-3 M9 3h6v4H9Z m-1 11 2 2 5-5",
    instruction: "M4 5h10 M4 10h10 M4 15h6 m6-2 5 4-5 4 M12 17h9",
    action: "m13 3-9 12h7l-1 6 10-13h-7Z",
    blocks: "M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l4 2",
    field: "M3 5h18v14H3Z M7 10h2 M12 10h5 M7 14h10",
    identity: "M3 5h18v15H3Z M8 9a2 2 0 1 0 0 4 2 2 0 0 0 0-4 M5 17c0-3 6-3 6 0 M14 10h4 M14 14h4",
    timeline: "M5 3v18 M5 6h14 M5 12h10 M5 18h14",
    context: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 m4 5-3 5-5 3 3-5Z",
    tree: "M12 3v7 M4 10h16 M4 10v6 M12 10v6 M20 10v6 M2 16h4v5H2Z M10 16h4v5h-4Z M18 16h4v5h-4Z",
    list: "M8 6h13 M8 12h13 M8 18h13 M3 6h1 M3 12h1 M3 18h1",
    table: "M3 4h18v16H3Z M3 10h18 M10 4v16",
};
function nativeNode(node) {
    return graph?.nodes[node.index] || node;
}
function nodeTypeLabel(node) {
    const info = nodeDatatypeInfo(nativeNode(node));
    return typeInfo(node.rm_type).label + (node.rm_type === "ELEMENT" && info ? " · " + info.label : "");
}
function icon(node) {
    const info = nodeDatatypeInfo(nativeNode(node));
    if (info) {
        const glyph = make("span", info.glyph, "model-datatype-icon");
        glyph.setAttribute("aria-hidden", "true");
        glyph.dataset.glyph = info.glyph;
        glyph.title = info.label + " (" + info.types.join(" / ") + ")";
        return glyph;
    }
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", paths[typeInfo(node.rm_type).icon] || paths.field);
    svg.append(path);
    svg.classList.add("model-type-icon");
    return svg;
}
let graph,
    clinicalGraph,
    report,
    selected = 0,
    mode = "tree",
    collapsed = new Set(),
    mapCollapsed = new Set(),
    epoch = 0,
    abort,
    zoom = 1;
let findingPage = 0;
let localFiles = [],
    localNames = [],
    session;
function clear(message = "Choose a model to inspect its structure.") {
    epoch++;
    abort?.abort();
    graph = null;
    report = null;
    $("model-structure-status").textContent = message;
    $("model-tree").replaceChildren();
    $("model-node-detail").replaceChildren(make("p", "Choose a model and node to view its read-only constraints."));
    $("model-structure-controls").hidden = true;
    $("model-inspection-findings").hidden = true;
    $("model-findings-list").replaceChildren();
}
registerRecovery("localModels", {
    capture: () => ({ files: localFiles, selected: $("model-local-files").value }),
    restore: async (value) => {
        localFiles = value?.files || [];
        localNames = localFiles.filter((file) =>
            /\.(?:oet(?:\.xml)?|opt(?:\.xml)?|adlt|adl|adls|adlf|xml)$/i.test(file.name),
        );
        $("model-local-files").replaceChildren(...localNames.map((file, index) => new Option(file.name, index)));
        if (localNames.length) {
            $("model-local-files").value = value.selected || "0";
            $("model-local-area").hidden = false;
            $("model-origin").value = "local";
            await openLocal();
        }
    },
});
let sessionEvents = 0;
function applySession(value) {
    if (session?.user?.id !== value.user?.id || !value.authenticated) {
        clear();
        localFiles = [];
        localNames = [];
        $("model-local-files").replaceChildren();
        $("model-local-area").hidden = true;
    }
    session = value;
    $("open-local-models").disabled = !value.authenticated || $("panel-models").getAttribute("aria-busy") === "true";
}
$("open-local-models").disabled = true;
document.addEventListener("workspace:session", (event) => {
    sessionEvents++;
    applySession(event.detail);
});
// This module's dependency can load after workspace.js has already announced
// the session. Fetch an initial snapshot without overwriting a newer event.
fetch("/chat/api/session")
    .then((response) => response.json())
    .then((value) => {
        if (!sessionEvents) applySession(value);
    })
    .catch(() => {});
document.addEventListener("workspace:session-expired", () => {
    sessionEvents++;
    applySession({ ...session, authenticated: false });
});
document.addEventListener("models:clear", () => clear());
async function inspectionResponse(response) {
    if (response.status === 401) document.dispatchEvent(new Event("workspace:session-expired"));
    let data;
    try {
        data = await response.json();
    } catch {
        throw Error(
            "Native inspection returned an incomplete response (HTTP " +
                response.status +
                "). Retry after the service is available.",
        );
    }
    if (!response.ok) throw Error(data.error || "Native inspection could not complete (HTTP " + response.status + ").");
    return data;
}
async function inspect(input, token) {
    const response = await fetch("/chat/api/model-viewer", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": session?.csrf || "" },
        body: JSON.stringify(input),
        signal: abort.signal,
    });
    const data = await inspectionResponse(response);
    if (token !== epoch) return;
    return data;
}
function show(data) {
    report = data;
    findingPage = 0;
    $("model-findings-severity").value = "all";
    renderFindings();
    if (!data.nodes?.length) {
        $("model-structure-status").textContent =
            "Native structure unavailable · " +
            modelFindings(data).summary +
            ". Read the findings and checks below; the original source remains available.";
        return;
    }
    graph = buildModelTree(data.nodes);
    selected = 0;
    collapsed = new Set();
    zoom = 1;
    for (const node of graph.nodes) {
        const originalParent = data.nodes[node.parent_index];
        if (
            !clinicalTypes.has(node.rm_type) &&
            (node.rm_type.startsWith("DV_") ||
                (originalParent &&
                    typeof data.nodes[node.index].label === "string" &&
                    data.nodes[node.index].label === originalParent.label))
        ) {
            const attribute = node.path
                .split("/")
                .filter(Boolean)
                .at(-1)
                ?.replace(/\[[^\]]*\]/g, "")
                .replaceAll("_", " ");
            node.label = attribute ? attribute[0].toUpperCase() + attribute.slice(1) : typeInfo(node.rm_type).label;
        }
        node.depth = node.parent_index === null ? 0 : graph.nodes[node.parent_index].depth + 1;
        if (node.depth > 2 && node.children.length) collapsed.add(node.index);
    }
    const clinical = new Map(
        graph.nodes
            .filter((node) => node.index === 0 || clinicalTypes.has(node.rm_type))
            .map((node) => [node.index, { ...node, children: [] }]),
    );
    for (const node of clinical.values()) {
        let parent = graph.nodes[node.parent_index];
        while (parent && !clinical.has(parent.index)) parent = graph.nodes[parent.parent_index];
        node.parent_index = parent?.index ?? null;
        node.depth = parent ? clinical.get(parent.index).depth + 1 : 0;
        if (parent) clinical.get(parent.index).children.push(node);
    }
    clinicalGraph = { root: clinical.get(0), nodes: [...clinical.values()] };
    mapCollapsed = new Set(
        clinicalGraph.nodes.filter((node) => node.index !== 0 && node.children.length).map((node) => node.index),
    );
    $("model-node-filter").value = "";
    $("model-structure-controls").hidden = false;
    const archetypes = new Set(graph.nodes.map((node) => node.archetype).filter(Boolean));
    $("model-structure-status").textContent =
        "Read only · " +
        (data.inspectionCache?.reused
            ? "Reused inspection from " + new Date(data.inspectionCache.inspectedAt).toLocaleTimeString() + " · "
            : "") +
        (data.validation?.valid === true ? "Native structure inspected: " : "Inspection findings retained: ") +
        graph.nodes.length +
        " nodes · " +
        archetypes.size +
        " archetypes · " +
        modelFindings(data).summary +
        ". Clinical approval is not established.";
    render();
    details();
}
document.addEventListener("models:selected", async (event) => {
    clear("Inspecting the exact model and its dependencies…");
    const token = epoch,
        { project, file } = event.detail;
    if (!/\.(oet(?:\.xml)?|opt(?:\.xml)?|adlt|adl|adls|adlf|xml)$/i.test(file.path)) {
        clear("This file has no native openEHR hierarchy. Its exact source is available below.");
        return;
    }
    abort = new AbortController();
    try {
        const params = new URLSearchParams({ project, path: file.path, revision: file.revision });
        if (file.ref) params.set("ref", file.ref);
        const response = await fetch("/chat/api/models/structure?" + params, {
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(150000)]),
        });
        const data = await inspectionResponse(response);
        if (token !== epoch) return;
        show(data);
    } catch (error) {
        if (token === epoch && error.name !== "AbortError")
            $("model-structure-status").textContent =
                error.message +
                " The original source remains available. Refresh and retry, or discuss the model in chat.";
    }
});
function diagnosticDetails(group) {
    const disclosure = make("details");
    disclosure.append(make("summary", "Exact diagnostic details (" + group.items.length + ")"));
    const body = make("div", undefined, "model-finding-details");
    disclosure.append(body);
    let page = 0,
        loaded = false;
    function draw() {
        loaded = true;
        body.replaceChildren();
        const pages = Math.max(1, Math.ceil(group.items.length / 10));
        page = Math.max(0, Math.min(page, pages - 1));
        for (const item of group.items.slice(page * 10, page * 10 + 10)) {
            const row = make("section", undefined, "model-diagnostic-row");
            const facts = [
                item.language,
                item.term,
                item.missing.length ? "Missing: " + item.missing.join(", ") : "",
            ].filter(Boolean);
            if (facts.length) row.append(make("strong", facts.join(" · ")));
            row.append(make("p", item.message));
            if (item.location) row.append(make("p", item.location));
            if (item.remediation) row.append(make("p", item.remediation));
            if (item.copies > 1) row.append(make("p", "Repeated " + item.copies + " times in the source report."));
            const raw = make("details");
            raw.append(make("summary", "Original diagnostic"), make("pre", JSON.stringify(item.original, null, 2)));
            row.append(raw);
            body.append(row);
        }
        if (pages > 1) {
            const nav = make("nav");
            nav.setAttribute("aria-label", "Diagnostic detail pages");
            const previous = make("button", "Previous"),
                next = make("button", "Next");
            previous.type = next.type = "button";
            previous.setAttribute("aria-label", "Previous diagnostic details");
            next.setAttribute("aria-label", "Next diagnostic details");
            previous.disabled = page === 0;
            next.disabled = page + 1 >= pages;
            previous.onclick = () => {
                page--;
                draw();
            };
            next.onclick = () => {
                page++;
                draw();
            };
            nav.append(previous, make("span", "Page " + (page + 1) + " of " + pages), next);
            body.append(nav);
        }
    }
    disclosure.addEventListener("toggle", () => {
        if (disclosure.open && !loaded) draw();
    });
    return disclosure;
}
function renderFindings() {
    const result = modelFindings(report || {});
    const filter = $("model-findings-severity").value;
    const groups = result.groups.filter((group) => filter === "all" || group.severity === filter);
    $("model-inspection-findings").hidden = !report;
    $("model-findings-summary").textContent = result.summary;
    $("model-findings-context").textContent =
        result.reportedCount +
        " original diagnostic details retained." +
        (result.derivedCount ? " " + result.derivedCount + " inspection-status finding." : "") +
        (result.primaryTermsComplete && result.groups.some((group) => group.translation)
            ? " Primary-language terms are complete" +
              (result.primaryLanguage ? " (" + result.primaryLanguage + ")" : "") +
              "; incomplete secondary translations remain warnings."
            : "");
    $("model-inspection-checks").textContent = JSON.stringify(
        {
            source_sha256: report?.source_sha256 || null,
            checks: report?.validation?.checks || {},
            language_validation: report?.validation?.language_validation || null,
            limitations: report?.validation?.limitations || [],
            clinicalApproval: "Not established by browsing or native inspection",
        },
        null,
        2,
    );
    const pages = Math.max(1, Math.ceil(groups.length / 10));
    findingPage = Math.max(0, Math.min(findingPage, pages - 1));
    $("model-findings-page").textContent = "Page " + (findingPage + 1) + " of " + pages;
    $("model-findings-previous").disabled = findingPage === 0;
    $("model-findings-next").disabled = findingPage + 1 >= pages;
    const host = $("model-findings-list");
    host.replaceChildren();
    if (!groups.length)
        host.append(
            make(
                "p",
                filter === "all"
                    ? "No findings returned by this inspection. Unexecuted checks and clinical review remain separate."
                    : "No findings at this level.",
            ),
        );
    for (const group of groups.slice(findingPage * 10, findingPage * 10 + 10)) {
        const item = make("article");
        item.dataset.severity = group.severity;
        item.append(
            make(
                "strong",
                (group.severity === "error" ? "Error" : group.severity === "warning" ? "Warning" : "Review item") +
                    " · " +
                    group.title,
            ),
        );
        if (group.archetype) item.append(make("p", group.archetype));
        if (group.translation)
            item.append(
                make(
                    "p",
                    group.items.length +
                        " distinct language/code diagnostics · Languages: " +
                        (group.languages.join(", ") || "not reported"),
                ),
            );
        else if (group.items[0]?.remediation) item.append(make("p", group.items[0].remediation));
        item.append(diagnosticDetails(group));
        host.append(item);
    }
}
$("model-findings-severity").onchange = () => {
    findingPage = 0;
    renderFindings();
};
$("download-model-findings").onclick = () => {
    if (!report) return;
    const data = {
        source_sha256: report.source_sha256,
        path: report.path,
        ref: report.ref,
        validation: report.validation,
        authoringFindings: report.authoringFindings || null,
        presentationSummary: modelFindings(report).summary,
    };
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    link.href = url;
    link.download = "model-diagnostics.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$("model-findings-previous").onclick = () => {
    findingPage--;
    renderFindings();
};
$("model-findings-next").onclick = () => {
    findingPage++;
    renderFindings();
};
function visibleNodes() {
    const query = $("model-node-filter").value.trim().toLowerCase(),
        keep = new Set();
    if (query)
        for (const node of graph.nodes) {
            if (
                [node.label, node.path, node.rm_type, node.node_id, node.archetype].some((value) =>
                    String(value || "")
                        .toLowerCase()
                        .includes(query),
                )
            ) {
                let item = node;
                while (item && !keep.has(item.index)) {
                    keep.add(item.index);
                    item = graph.nodes[item.parent_index];
                }
            }
        }
    const visible = [];
    // Native indexes are not assumed to be depth-first.
    const visit = (node) => {
        if (query && !keep.has(node.index)) return;
        if (visible.length >= 2000) return;
        visible.push(node);
        if (query || !(mode === "map" ? mapCollapsed : collapsed).has(node.index)) node.children.forEach(visit);
    };
    visit(mode === "map" ? clinicalGraph.root : graph.root);
    return visible;
}
function choose(index) {
    const focused = $("model-tree").contains(document.activeElement);
    selected = index;
    render();
    details();
    if (focused)
        $("model-tree")
            .querySelector('[data-node-index="' + index + '"]')
            ?.focus({ preventScroll: true });
}
function toggle(index) {
    const focused = $("model-tree").contains(document.activeElement);
    const foldState = mode === "map" ? mapCollapsed : collapsed;
    if (foldState.has(index)) foldState.delete(index);
    else {
        foldState.add(index);
        let ancestor = graph.nodes[selected];
        while (ancestor) {
            if (ancestor.index === index) {
                selected = index;
                break;
            }
            ancestor = graph.nodes[ancestor.parent_index];
        }
    }
    render();
    details();
    if (focused)
        $("model-tree")
            .querySelector('[data-node-index="' + index + '"]')
            ?.focus({ preventScroll: true });
}
const localNodeHost = document.querySelector(".model-structure-layout");
function placeNodeDetails() {
    const active = document.body.dataset.section === "models";
    const context = document.querySelector("#application-context .application-inspector-content");
    const detail = $("model-node-detail");
    const destination = innerWidth >= 1101 && context ? context : localNodeHost;
    if (detail.parentElement !== destination) destination.append(detail);
    detail.hidden = !active;
    const heading = document.querySelector("#application-context .application-pane-heading > span");
    if (heading) heading.textContent = active ? "Node details" : "Context";
    requestAnimationFrame(sizeStructurePane);
}
new MutationObserver(placeNodeDetails).observe(document.body, { attributes: true, attributeFilter: ["data-section"] });
window.addEventListener("load", placeNodeDetails, { once: true });
window.addEventListener("resize", placeNodeDetails);
function sizeStructurePane() {
    if (!graph || $("model-structure-controls").hidden || !$("model-tree").getClientRects().length) return;
    const host = $("model-tree");
    const panel = $("panel-models");
    const contentOffset = host.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
    const height = Math.round(Math.max(220, Math.min(680, panel.clientHeight - contentOffset - 150)));
    if (host.style.height !== height + "px") host.style.height = height + "px";
    $("model-node-detail").style.maxHeight = height + "px";
}
window.addEventListener("resize", () => requestAnimationFrame(sizeStructurePane));
new ResizeObserver(() => requestAnimationFrame(sizeStructurePane)).observe($("model-detail"));
function render() {
    requestAnimationFrame(sizeStructurePane);
    if (!graph) return;
    const host = $("model-tree"),
        nodes = visibleNodes();
    host.replaceChildren();
    host.className = mode === "map" ? "readonly-model-map" : "readonly-model-tree";
    host.setAttribute("role", mode === "map" ? "group" : "tree");
    host.setAttribute("aria-label", mode === "map" ? "Model mind map" : "Model hierarchy");
    $("model-map-tools").hidden = mode !== "map";
    for (const button of document.querySelectorAll("[data-model-view]"))
        button.setAttribute("aria-pressed", String(button.dataset.modelView === mode));
    if (!nodes.length) {
        host.append(make("p", "No nodes match this search."));
        return;
    }
    if (mode === "map") {
        drawMap(nodes);
        return;
    }
    for (const node of nodes) {
        const row = make("div", undefined, "model-node-row");
        row.style.setProperty("--node-depth", node.depth);
        const fold = make("button", node.children.length ? (collapsed.has(node.index) ? "+" : "−") : "·", "model-fold");
        fold.type = "button";
        fold.disabled = !node.children.length;
        fold.setAttribute("aria-label", (collapsed.has(node.index) ? "Expand " : "Collapse ") + node.label);
        fold.onclick = () => toggle(node.index);
        const button = make("button", undefined, "model-node");
        button.type = "button";
        button.setAttribute("role", "treeitem");
        button.setAttribute("aria-level", node.depth + 1);
        button.setAttribute("aria-selected", String(node.index === selected));
        button.tabIndex =
            node.index === (nodes.some((item) => item.index === selected) ? selected : nodes[0].index) ? 0 : -1;
        if (node.children.length) button.setAttribute("aria-expanded", String(!collapsed.has(node.index)));
        button.dataset.nodeIndex = node.index;
        button.append(
            icon(node),
            make("span", node.label, "model-node-name"),
            make("span", nodeTypeLabel(node), "model-node-type"),
        );
        button.title = node.path + " · " + node.rm_type;
        button.onclick = () => choose(node.index);
        button.onkeydown = (event) => {
            const position = nodes.indexOf(node);
            let focusIndex = node.index;
            let target;
            if (event.key === "ArrowDown") target = nodes[position + 1];
            if (event.key === "ArrowUp") target = nodes[position - 1];
            if (event.key === "Home") target = nodes[0];
            if (event.key === "End") target = nodes.at(-1);
            if (event.key === "ArrowRight" && node.children.length) {
                if (collapsed.has(node.index)) toggle(node.index);
                else target = node.children[0];
            }
            if (event.key === "ArrowLeft") {
                if (node.children.length && !collapsed.has(node.index)) toggle(node.index);
                else target = graph.nodes[node.parent_index];
            }
            if (target) {
                focusIndex = target.index;
                choose(target.index);
                host.querySelector('[data-node-index="' + target.index + '"]')?.focus();
            }
            if (["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
                event.preventDefault();
                host.querySelector('[data-node-index="' + focusIndex + '"]')?.focus();
            }
        };
        row.append(fold, button);
        host.append(row);
    }
    if (nodes.length === 2000)
        host.append(make("p", "Showing up to 2,000 expanded nodes. Collapse branches or search for a node."));
}
function mapDimensions(nodes) {
    const included = new Set(nodes.map((node) => node.index));
    const leaves = nodes.filter((node) => !node.children.some((child) => included.has(child.index))).length;
    return { width: 300 + Math.max(...nodes.map((node) => node.depth)) * 280, height: Math.max(100, leaves * 64 + 40) };
}
function drawMap(nodes) {
    const host = $("model-tree"),
        canvas = make("div", undefined, "model-map-canvas"),
        positions = new Map(),
        included = new Set(nodes.map((n) => n.index));
    let nextRow = 0;
    const place = (node) => {
        const children = node.children.filter((child) => included.has(child.index));
        children.forEach(place);
        const y = children.length
            ? (positions.get(children[0].index).y + positions.get(children.at(-1).index).y) / 2
            : 32 + nextRow++ * 64;
        positions.set(node.index, { x: 24 + node.depth * 280, y });
    };
    place(nodes[0]);
    const { width, height } = mapDimensions(nodes);
    canvas.style.width = width * zoom + "px";
    canvas.style.height = height * zoom + "px";
    const layer = make("div", undefined, "model-map-layer");
    layer.style.width = width + "px";
    layer.style.height = height + "px";
    layer.style.transform = "scale(" + zoom + ")";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", width);
    svg.setAttribute("height", height);
    svg.setAttribute("aria-hidden", "true");
    for (const node of nodes.slice(1)) {
        const parent = positions.get(node.parent_index),
            point = positions.get(node.index);
        if (!parent) continue;
        const path = document.createElementNS(svgNS, "path");
        path.setAttribute(
            "d",
            "M" +
                (parent.x + 236) +
                " " +
                parent.y +
                " C" +
                (point.x - 22) +
                " " +
                parent.y +
                " " +
                (point.x - 22) +
                " " +
                point.y +
                " " +
                point.x +
                " " +
                point.y,
        );
        svg.append(path);
    }
    layer.append(svg);
    for (const node of nodes) {
        const point = positions.get(node.index),
            branch = make("div", undefined, "model-map-branch");
        branch.style.left = point.x + "px";
        branch.style.top = point.y - 22 + "px";
        const button = make("button", undefined, "model-node");
        button.type = "button";
        button.setAttribute("aria-pressed", String(node.index === selected));
        button.title = node.label + " · " + nodeTypeLabel(node) + " · " + node.path;
        button.setAttribute("aria-label", node.label + " " + nodeTypeLabel(node));
        button.dataset.nodeIndex = node.index;
        button.append(icon(node), make("span", node.label, "model-node-name"));
        button.onclick = () => choose(node.index);
        branch.append(button);
        if (node.children.length) {
            const fold = make("button", mapCollapsed.has(node.index) ? "+" : "−", "model-fold");
            fold.type = "button";
            fold.setAttribute("aria-label", (mapCollapsed.has(node.index) ? "Expand " : "Collapse ") + node.label);
            fold.onclick = () => toggle(node.index);
            branch.append(fold);
        }
        layer.append(branch);
    }
    canvas.append(layer);
    host.append(canvas);
}
function details() {
    const node = graph?.nodes[selected];
    if (!node) return;
    const host = $("model-node-detail");
    host.replaceChildren(make("h3", node.label));
    const list = make("dl");
    for (const [label, value] of [
        ["RM type", node.rm_type],
        [
            "Value types",
            elementValueNodes(node)
                .map((child) => typeInfo(child.rm_type).label + " (" + child.rm_type + ")")
                .join(", "),
        ],
        ["Node code", node.node_id],
        ["Path", node.path],
        ["Archetype", node.archetype],
        ["Occurrences", node.occurrences],
        [
            "Required through ancestors",
            node.effective_required === true ? "Yes" : node.effective_required === false ? "No" : "Not reported",
        ],
        ["Optional ancestors", node.optional_ancestors?.join(", ")],
        ["Description", node.description || node.terminology?.description],
    ])
        if (value !== undefined && value !== null && value !== "")
            list.append(make("dt", label), make("dd", String(value)));
    host.append(list);
    if (node.attributes?.length) {
        host.append(make("h4", "Attribute constraints"));
        for (const attribute of node.attributes)
            host.append(
                make(
                    "p",
                    attribute.name +
                        " · Existence: " +
                        (attribute.existence ?? "not reported") +
                        " · Cardinality: " +
                        (attribute.cardinality ?? "not reported"),
                ),
            );
    }
    const raw = make("details"),
        summary = make("summary", "Native node details");
    raw.append(summary, make("pre", JSON.stringify(report.nodes[node.index], null, 2)));
    host.append(raw);
}
for (const button of document.querySelectorAll("[data-model-view]"))
    button.onclick = () => {
        mode = button.dataset.modelView;
        render();
    };
$("model-node-filter").oninput = render;
$("model-expand-all").onclick = () => {
    (mode === "map" ? mapCollapsed : collapsed).clear();
    render();
};
$("model-collapse-all").onclick = () => {
    const activeGraph = mode === "map" ? clinicalGraph : graph;
    const folded = new Set(
        activeGraph?.nodes.filter((node) => node.index !== 0 && node.children.length).map((node) => node.index),
    );
    if (mode === "map") mapCollapsed = folded;
    else collapsed = folded;
    render();
};
$("model-zoom-in").onclick = () => {
    zoom = Math.min(2, zoom + 0.15);
    render();
};
$("model-zoom-out").onclick = () => {
    zoom = Math.max(0.25, zoom - 0.15);
    render();
};
$("model-zoom-fit").onclick = () => {
    if (!graph) return;
    const nodes = visibleNodes();
    if (!nodes.length) return;
    const host = $("model-tree"),
        { width, height } = mapDimensions(nodes);
    zoom = Math.max(
        0.000001,
        Math.min(1, Math.max(1, host.clientWidth - 24) / width, Math.max(1, host.clientHeight - 24) / height),
    );
    render();
    host.scrollTo({ left: 0, top: 0 });
};
$("open-local-models").onclick = () => $("local-model-input").click();
$("local-model-input").onchange = async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    if (!files.length) return;
    if (
        files.length > 65 ||
        files.some((file) => file.size > 2097152) ||
        files.reduce((sum, file) => sum + file.size, 0) > 8388608
    ) {
        clear("Select up to 65 modelling files, at most 2 MiB each and 8 MiB in total.");
        return;
    }
    try {
        localFiles = await Promise.all(
            files.map(async (file) => ({
                name: file.name,
                content: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()),
            })),
        );
    } catch {
        clear(
            "These files were not loaded: use UTF-8 encoded modelling sources. No bytes were silently converted or saved.",
        );
        return;
    }
    localNames = localFiles.filter((file) =>
        /\.(?:oet(?:\.xml)?|opt(?:\.xml)?|adlt|adl|adls|adlf|xml)$/i.test(file.name),
    );
    $("model-local-files").replaceChildren(...localNames.map((file, index) => new Option(file.name, index)));
    $("model-local-area").hidden = !localNames.length;
    $("model-origin").value = "local";
    await $("model-origin").onchange();
    if (localNames.length) await openLocal();
};
async function openLocal() {
    const file = localNames[Number($("model-local-files").value)];
    if (!file) return;
    clear("Inspecting local files · unsaved · no repository write.");
    const token = epoch;
    abort = new AbortController();
    $("model-detail").hidden = false;
    $("model-title").textContent = file.name;
    $("model-state").textContent = "LOCAL · UNSAVED";
    $("model-revision").textContent =
        "Local files sent to Modivara for native inspection · unsaved · no repository write.";
    $("model-source").textContent = file.content;
    $("model-metadata").textContent = "{}";
    document.dispatchEvent(new CustomEvent("models:local-selected", { detail: file }));
    const format = /\.oet(?:\.xml)?$/i.test(file.name)
        ? "oet"
        : /\.(?:opt(?:\.xml)?|xml)$/i.test(file.name)
          ? "opt14"
          : /\.adlt$/i.test(file.name)
            ? "adlt"
            : "adl2";
    const dependencies = ["oet", "adlt"].includes(format)
        ? localFiles
              .filter((item) => /\.(adl|adls|adlf)$/i.test(item.name))
              .map((item) => ({ identifier: item.name.replace(/\.(adl|adls|adlf)$/i, ""), content: item.content }))
        : [];
    try {
        const data = await inspect({ content: file.content, format, dependencies }, token);
        if (data && token === epoch) show(data);
    } catch (error) {
        if (token === epoch) $("model-structure-status").textContent = error.message;
    }
}
$("model-local-files").onchange = openLocal;
