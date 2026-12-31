// Read-only views of the supplied resource. No inferred constraints or narrative HTML.
const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const value = (item) => (item === undefined ? "—" : typeof item === "string" ? item : JSON.stringify(item));
function pagedTable(host, columns, rows, label) {
    const toolbar = el("div", undefined, "fhir-view-toolbar");
    const search = el("input");
    search.type = "search";
    search.placeholder = "Filter " + label.toLowerCase();
    search.setAttribute("aria-label", "Filter " + label.toLowerCase());
    const previous = el("button", "Previous"),
        next = el("button", "Next"),
        count = el("span");
    for (const button of [previous, next]) button.type = "button";
    count.setAttribute("role", "status");
    toolbar.append(search, previous, count, next);
    const wrapper = el("div", undefined, "fhir-table-scroll"),
        table = el("table");
    table.append(el("caption", label));
    const head = el("thead"),
        headings = el("tr"),
        body = el("tbody");
    for (const column of columns) {
        const th = el("th", column);
        th.scope = "col";
        headings.append(th);
    }
    head.append(headings);
    table.append(head, body);
    wrapper.append(table);
    host.append(toolbar, wrapper);
    let offset = 0;
    const render = () => {
        const query = search.value.toLowerCase();
        const filtered = rows.filter((row) => row.some((cell) => value(cell).toLowerCase().includes(query)));
        const last = Math.max(0, Math.ceil(filtered.length / 50) - 1) * 50;
        offset = Math.min(offset, last);
        body.replaceChildren();
        for (const row of filtered.slice(offset, offset + 50)) {
            const tr = el("tr");
            for (const cell of row) tr.append(el("td", value(cell)));
            body.append(tr);
        }
        count.textContent = filtered.length
            ? offset + 1 + "–" + Math.min(offset + 50, filtered.length) + " of " + filtered.length
            : "No matching items";
        previous.disabled = offset === 0;
        next.disabled = offset + 50 >= filtered.length;
    };
    search.oninput = () => {
        offset = 0;
        render();
    };
    previous.onclick = () => {
        offset -= 50;
        render();
    };
    next.onclick = () => {
        offset += 50;
        render();
    };
    render();
}
function badge(types = []) {
    const name = types.map((type) => type.code).join(" | ") || "Element";
    const symbols = {
        string: "T",
        markdown: "T",
        integer: "123",
        decimal: "123",
        positiveInt: "123",
        unsignedInt: "123",
        Quantity: "QTY",
        boolean: "Y/N",
        code: "#",
        Coding: "#",
        CodeableConcept: "#",
        Reference: "↗",
        date: "DATE",
        dateTime: "TIME",
    };
    const node = el("span", types.length === 1 ? symbols[name] || "◇" : "◇", "fhir-type-badge");
    node.title = name;
    node.setAttribute("aria-label", name);
    return node;
}
function constraints(row) {
    return Object.fromEntries(
        Object.entries(row).filter(([key]) =>
            /^(binding|slicing|constraint|condition|mustSupport|isModifier|fixed|pattern|sliceName|contentReference)/.test(
                key,
            ),
        ),
    );
}
function outline(host, rows, label) {
    host.append(
        el(
            "p",
            label +
                ". Omitted differential values are inherited, not unconstrained. Expand an element to inspect its declared details.",
        ),
    );
    const entries = rows.map((row, index) => ({ row, id: row.id || row.path || String(index), children: [] }));
    const byId = new Map(entries.map((entry) => [entry.id, entry])),
        roots = [];
    for (const entry of entries) {
        const id = entry.id,
            colon = id.lastIndexOf(":"),
            dot = id.lastIndexOf(".");
        let parent = colon > dot ? id.slice(0, colon) : dot >= 0 ? id.slice(0, dot) : "";
        while (parent && !byId.has(parent))
            parent = parent.includes(".") ? parent.slice(0, parent.lastIndexOf(".")) : "";
        const found = byId.get(parent);
        if (found && found !== entry) found.children.push(entry);
        else roots.push(entry);
    }
    const show = (parent, items, depth = 0) => {
        const list = el("ul", undefined, "fhir-outline");
        parent.append(list);
        let offset = 0;
        const more = el("button", "Show more elements");
        more.type = "button";
        const append = () => {
            more.remove();
            for (const entry of items.slice(offset, offset + 50)) {
                const { row } = entry,
                    li = el("li"),
                    details = el("details"),
                    summary = el("summary");
                summary.append(badge(row.type), el("strong", row.path?.split(".").at(-1) || entry.id));
                if (row.sliceName) summary.append(el("span", "slice: " + row.sliceName));
                summary.append(
                    el("span", (row.min ?? "inherited") + ".." + (row.max ?? "inherited"), "fhir-cardinality"),
                );
                if (row.mustSupport) summary.append(el("span", "MS"));
                if (row.isModifier) summary.append(el("span", "Modifier"));
                if (row.short) summary.append(el("span", row.short, "fhir-element-description"));
                details.append(summary);
                let loaded = false;
                details.ontoggle = () => {
                    if (!details.open || loaded) return;
                    loaded = true;
                    const definition = el("dl", undefined, "fhir-metadata");
                    for (const [key, data] of Object.entries({
                        id: entry.id,
                        definition: row.definition,
                        types: row.type,
                        ...constraints(row),
                    })) {
                        if (data === undefined) continue;
                        definition.append(el("dt", key), el("dd", value(data)));
                    }
                    details.append(definition);
                    if (entry.children.length && depth < 40) show(details, entry.children, depth + 1);
                    else if (entry.children.length)
                        details.append(el("p", "Further nesting is available in the exact source view."));
                };
                li.append(details);
                list.append(li);
            }
            offset += 50;
            if (offset < items.length) parent.append(more);
        };
        more.onclick = append;
        append();
    };
    show(host, roots);
}
function sections(resource) {
    const views = [];
    for (const representation of ["differential", "snapshot"]) {
        const elements = resource[representation]?.element;
        if (!Array.isArray(elements) || !elements.length) continue;
        views.push({
            name: representation === "differential" ? "Differential" : "Snapshot",
            draw: (host) => {
                outline(
                    host,
                    elements,
                    representation === "differential" ? "Declared differential" : "Resolved snapshot",
                );
            },
        });
        views.push({
            name: (representation === "differential" ? "Differential" : "Snapshot") + " table",
            draw: (host) =>
                pagedTable(
                    host,
                    ["Element", "Cardinality", "Types and profiles", "Terminology and constraints"],
                    elements.map((row) => [
                        row.id || row.path,
                        (row.min ?? "inherited") + ".." + (row.max ?? "inherited"),
                        row.type,
                        constraints(row),
                    ]),
                    representation + " elements",
                ),
        });
    }
    if (resource.resourceType === "ValueSet")
        views.push({
            name: "Membership",
            draw: (host) => {
                const rows = [];
                for (const mode of ["include", "exclude"])
                    for (const part of resource.compose?.[mode] || [])
                        rows.push([
                            mode,
                            part.system,
                            part.version,
                            part.concept || [],
                            part.filter || [],
                            part.valueSet || [],
                        ]);
                pagedTable(
                    host,
                    ["Rule", "System", "Version", "Concepts", "Filters", "Value sets"],
                    rows,
                    "Value set membership",
                );
                if (resource.expansion) {
                    host.append(
                        el(
                            "p",
                            "Expansion total: " +
                                value(resource.expansion.total) +
                                " · offset: " +
                                value(resource.expansion.offset) +
                                ". Returned entries may represent a partial expansion.",
                        ),
                    );
                    const expanded = [],
                        walk = (items, parent = "") => {
                            for (const concept of items || []) {
                                expanded.push([
                                    parent,
                                    concept.system,
                                    concept.code,
                                    concept.display,
                                    concept.inactive,
                                    concept.abstract,
                                ]);
                                walk(concept.contains, concept.code || parent);
                            }
                        };
                    walk(resource.expansion.contains);
                    pagedTable(
                        host,
                        ["Parent", "System", "Code", "Display", "Inactive", "Abstract"],
                        expanded,
                        "Returned expansion concepts",
                    );
                }
            },
        });
    if (resource.resourceType === "CodeSystem")
        views.push({
            name: "Concepts",
            draw: (host) => {
                const rows = [],
                    walk = (items, parent = "") => {
                        for (const concept of items || []) {
                            rows.push([
                                parent,
                                concept.code,
                                concept.display,
                                concept.definition,
                                concept.property,
                                concept.designation,
                            ]);
                            walk(concept.concept, concept.code);
                        }
                    };
                walk(resource.concept);
                pagedTable(
                    host,
                    ["Parent", "Code", "Display", "Definition", "Properties", "Designations"],
                    rows,
                    "Code system concepts",
                );
            },
        });
    if (resource.resourceType === "Questionnaire")
        views.push({
            name: "Items",
            draw: (host) => {
                const rows = [],
                    walk = (items, parent = "") => {
                        for (const item of items || []) {
                            rows.push([
                                parent,
                                item.linkId,
                                item.text,
                                item.type,
                                item.required,
                                item.repeats,
                                item.answerValueSet || item.answerOption,
                                item.enableWhen,
                            ]);
                            walk(item.item, item.linkId);
                        }
                    };
                walk(resource.item);
                pagedTable(
                    host,
                    ["Parent", "Link ID", "Question", "Type", "Required", "Repeats", "Answers", "Enable when"],
                    rows,
                    "Questionnaire items",
                );
            },
        });
    if (resource.resourceType === "ConceptMap")
        views.push({
            name: "Mappings",
            draw: (host) => {
                const rows = [];
                for (const group of resource.group || [])
                    for (const item of group.element || [])
                        for (const target of item.target?.length ? item.target : [{}])
                            rows.push([
                                group.source,
                                group.sourceVersion,
                                item.code,
                                group.target,
                                group.targetVersion,
                                target.code,
                                target.equivalence,
                                target.comment,
                                target.dependsOn,
                            ]);
                pagedTable(
                    host,
                    ["Source", "Version", "Code", "Target", "Version", "Code", "Equivalence", "Comment", "Depends on"],
                    rows,
                    "Declared concept mappings",
                );
            },
        });
    if (resource.resourceType === "ImplementationGuide")
        views.push({
            name: "Contents",
            draw: (host) => {
                pagedTable(
                    host,
                    ["Reference", "Name", "Description", "Example"],
                    (resource.definition?.resource || []).map((item) => [
                        item.reference?.reference,
                        item.name,
                        item.description,
                        item.exampleBoolean ?? item.exampleCanonical,
                    ]),
                    "Implementation guide resources",
                );
                pagedTable(
                    host,
                    ["Package", "Version", "URI"],
                    (resource.dependsOn || []).map((item) => [item.packageId, item.version, item.uri]),
                    "Package dependencies",
                );
            },
        });
    if (resource.resourceType === "OperationOutcome")
        views.push({
            name: "Findings",
            draw: (host) =>
                pagedTable(
                    host,
                    ["Severity", "Code", "Details", "Diagnostics", "Paths"],
                    (resource.issue || []).map((item) => [
                        item.severity,
                        item.code,
                        item.details?.text,
                        item.diagnostics,
                        item.expression || item.location,
                    ]),
                    "Validation findings",
                ),
        });
    if (!views.length)
        views.push({
            name: "Content",
            draw: (host) => {
                const rows = [],
                    walk = (object, path = "", depth = 0) => {
                        if (rows.length >= 10000 || depth > 30) return;
                        if (object && typeof object === "object")
                            for (const [key, data] of Object.entries(object))
                                walk(data, path ? path + "." + key : key, depth + 1);
                        else rows.push([path, object]);
                    };
                walk(resource);
                pagedTable(host, ["Path", "Value"], rows, resource.resourceType + " content");
                if (rows.length >= 10000)
                    host.append(el("p", "The view is bounded at 10,000 values. The exact source remains available."));
            },
        });
    return views;
}
export function renderFhirViews(host, resource) {
    const views = sections(resource),
        nav = el("div", undefined, "fhir-view-tabs");
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", "FHIR artifact representations");
    const panels = [],
        buttons = [],
        prefix = "fhir-view-" + crypto.randomUUID();
    views.forEach((view, index) => {
        const button = el("button", view.name),
            panel = el("section");
        button.type = "button";
        button.id = prefix + "-tab-" + index;
        panel.id = prefix + "-panel-" + index;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-controls", panel.id);
        panel.setAttribute("role", "tabpanel");
        panel.setAttribute("aria-labelledby", button.id);
        let loaded = false;
        const select = () => {
            buttons.forEach((item, n) => {
                item.setAttribute("aria-selected", String(n === index));
                item.tabIndex = n === index ? 0 : -1;
                panels[n].hidden = n !== index;
            });
            if (!loaded) {
                loaded = true;
                view.draw(panel);
            }
        };
        button.onclick = select;
        button.onkeydown = (event) => {
            const next =
                event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? views.length - 1
                      : event.key === "ArrowRight"
                        ? (index + 1) % views.length
                        : event.key === "ArrowLeft"
                          ? (index + views.length - 1) % views.length
                          : null;
            if (next === null) return;
            event.preventDefault();
            buttons[next].click();
            buttons[next].focus();
        };
        buttons.push(button);
        panels.push(panel);
        nav.append(button);
    });
    host.append(nav, ...panels);
    buttons[0]?.click();
}
