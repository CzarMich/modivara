const $ = (id) => document.getElementById(id);
let session,
    directory,
    busy = false;
function element(tag, text, props = {}) {
    return Object.assign(document.createElement(tag), { textContent: text, ...props });
}
function notice(text, error = false) {
    $("notice").textContent = text;
    $("notice").dataset.error = String(error);
}
async function api(path, input) {
    const response = await fetch("/chat/api/" + path, {
        method: input === undefined ? "GET" : "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": session?.csrf || "" },
        body: input === undefined ? undefined : JSON.stringify(input),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || data.error || "The action failed. Refresh and retry.");
    return data;
}
async function run(work) {
    if (busy) return;
    busy = true;
    document.body.setAttribute("aria-busy", "true");
    try {
        await work();
    } catch (error) {
        notice(error.message, true);
    } finally {
        busy = false;
        document.body.removeAttribute("aria-busy");
    }
}
function button(label, work) {
    const b = element("button", label, { type: "button" });
    b.onclick = () => run(work);
    return b;
}
function roleSelect(value = "contributor") {
    const select = element("select", "");
    for (const role of ["viewer", "contributor", "admin"])
        select.append(element("option", role[0].toUpperCase() + role.slice(1), { value: role }));
    select.value = value;
    select.setAttribute("aria-label", "Organisation role");
    return select;
}
function table(container, headers, rows) {
    let page = 0;
    const size = 10;
    const render = () => {
        container.replaceChildren();
        if (!rows.length) {
            container.append(element("p", "No items to show."));
            return;
        }
        const wrapper = element("div", "", { className: "table-wrap" }),
            t = element("table", ""),
            head = element("thead", ""),
            hr = element("tr", "");
        headers.forEach((h) => hr.append(element("th", h, { scope: "col" })));
        head.append(hr);
        t.append(head);
        const body = element("tbody", "");
        for (const row of rows.slice(page * size, (page + 1) * size)) {
            const tr = element("tr", "");
            for (const value of row) {
                const cell = element("td", "");
                cell.append(value instanceof Node ? value : document.createTextNode(String(value ?? "")));
                tr.append(cell);
            }
            body.append(tr);
        }
        t.append(body);
        wrapper.append(t);
        container.append(wrapper);
        const pager = element("div", "", { className: "pager" }),
            prev = button("Previous", async () => {
                page--;
                render();
            }),
            next = button("Next", async () => {
                page++;
                render();
            });
        prev.disabled = page === 0;
        next.disabled = (page + 1) * size >= rows.length;
        pager.append(
            prev,
            element("span", page * size + 1 + "–" + Math.min((page + 1) * size, rows.length) + " of " + rows.length),
            next,
        );
        container.append(pager);
    };
    render();
}
async function operation(name, input) {
    const result = await api("organisations/" + name, input);
    await load();
    notice("Changes saved.");
    return result;
}
async function selectOrganisation(id) {
    await api("organisations/select", { organisation: id });
    location.href = "/chat/";
}
async function reason(title) {
    $("decision-title").textContent = title;
    $("decision-reason").value = "";
    const dialog = $("decision");
    dialog.showModal();
    return new Promise((resolve) =>
        dialog.addEventListener(
            "close",
            () => resolve(dialog.returnValue === "confirm" ? $("decision-reason").value.trim() : null),
            { once: true },
        ),
    );
}
function actions(...items) {
    const node = element("div", "", { className: "actions" });
    node.append(...items);
    return node;
}
function deliveryLabel(invitation) {
    const delivery = invitation.delivery;
    if (!delivery) return "Not reported";
    if (delivery.status === "sent") return "Accepted by mail server";
    if (delivery.status === "failed")
        return (
            "Failed: " +
            ({
                MAIL_DELIVERY_TIMEOUT: "Mail server did not respond in time",
                MAIL_TRANSPORT_FAILED: "Email transfer failed",
                SMTP_GENERALFAILURE: "Mail server connection or authentication failed",
            }[delivery.code] ||
                delivery.code ||
                "Email transfer failed") +
            " · retry after " +
            new Date(delivery.retryAt * 1000).toLocaleString()
        );
    if (delivery.status === "cancelled") return "Not sent: invitation no longer active";
    if (delivery.status === "not-queued") return "Email not queued";
    return delivery.status === "sending" ? "Connecting to mail server" : "Queued";
}
function renderTeam() {
    const org = directory.organisations.find((o) => o.id === $("team-selection").value),
        content = $("team-content");
    content.replaceChildren();
    if (!org) {
        content.append(element("p", "You need an active administrator membership to manage a team."));
        return;
    }
    content.append(element("h2", org.name));
    if (org.invitations?.length) {
        content.append(element("h3", "Invitations"));
        const invitations = element("div");
        content.append(invitations);
        table(
            invitations,
            ["Recipient", "Role", "Status", "Email"],
            org.invitations.map((i) => [i.email, i.role, i.status, deliveryLabel(i)]),
        );
    }

    if (org.status !== "active") {
        content.append(element("p", "This organisation is suspended. Its data is retained."));
        return;
    }
    const form = element("form", ""),
        email = element("input", "", { type: "email", required: true, name: "email" }),
        emailLabel = element("label", "Invite by email"),
        role = roleSelect(),
        invite = element("button", "Create invitation");
    emailLabel.append(email);
    form.append(emailLabel, role, invite);
    form.onsubmit = (e) => {
        e.preventDefault();
        run(async () => {
            const result = await api("organisations/invite", {
                organisation: org.id,
                email: email.value,
                role: role.value,
            });
            const link = new URL("/chat/organisations/", location.origin);
            link.hash = "invite=" + result.token;
            const output = element("input", "", { value: link.href, readOnly: true });
            output.setAttribute("aria-label", "Invitation link");
            const message = element(
                "p",
                result.emailQueued
                    ? "Invitation email queued."
                    : "Invitation link created. Share it directly with the named recipient.",
            );
            const copy = button("Copy invitation link", async () => {
                await navigator.clipboard.writeText(link.href);
                notice("Invitation link copied.");
            });
            form.replaceChildren(message, output, copy);
            output.select();
        });
    };
    content.append(form);
    content.append(element("h2", "Join requests"));
    const requests = element("div", "");
    content.append(requests);
    table(
        requests,
        ["Name", "Email", "Role and decision"],
        (org.requests || []).map((r) => {
            const roles = roleSelect();
            return [
                r.name,
                r.email,
                actions(
                    roles,
                    button("Approve", () =>
                        operation("decide-join", {
                            organisation: org.id,
                            request: r.id,
                            approve: true,
                            role: roles.value,
                        }),
                    ),
                    button("Decline", () =>
                        operation("decide-join", { organisation: org.id, request: r.id, approve: false }),
                    ),
                ),
            ];
        }),
    );
    content.append(element("h2", "Members"));
    const members = element("div", "");
    content.append(members);
    table(
        members,
        ["Name", "Email", "Status", "Role", "Access"],
        (org.members || []).map((m) => {
            const roles = roleSelect(m.role);
            return [
                m.name,
                m.email,
                m.status,
                actions(
                    roles,
                    button("Save role", () =>
                        operation("set-role", { organisation: org.id, member: m.identity, role: roles.value }),
                    ),
                ),
                button(m.status === "active" ? "Suspend membership" : "Reinstate", () =>
                    operation("suspend-member", {
                        organisation: org.id,
                        member: m.identity,
                        suspended: m.status === "active",
                    }),
                ),
            ];
        }),
    );
}
function render() {
    $("signed-in").hidden = false;
    $("signin").hidden = true;
    const workspaces = directory.organisations.filter((o) => o.membership);
    $("domain-suggestions-title").textContent = directory.personalEmailDomain
        ? "Join by invitation"
        : "Organisations with your email domain";
    $("domain-suggestions-hint").textContent = directory.personalEmailDomain
        ? "Personal email providers such as Gmail do not connect you to an organisation. Accept an invitation addressed to you, or create your own organisation."
        : "A matching company domain only suggests a team. Joining requires approval; you can also create a separate organisation.";
    table(
        $("workspace-list"),
        ["Workspace", "Role", "Status", "Open"],
        [
            [
                "Personal workspace",
                "Personal",
                "Active",
                button(!session.activeOrganisation ? "Current workspace" : "Open personal workspace", () =>
                    selectOrganisation(null),
                ),
            ],
            ...workspaces.map((o) => [
                o.name,
                o.membership.role,
                o.status + " / " + o.membership.status,
                button(session.activeOrganisation === o.id ? "Current workspace" : "Open workspace", () =>
                    selectOrganisation(o.id),
                ),
            ]),
        ],
    );
    table(
        $("suggestions"),
        ["Organisation", "Domain", "Membership"],
        directory.suggestions.map((o) => [
            o.name,
            o.domain,
            button("Request to join", () => operation("request-join", { organisation: o.id })),
        ]),
    );
    const selected = $("team-selection").value;
    $("team-selection").replaceChildren();
    for (const org of workspaces.filter((o) => o.membership.role === "admin" && o.membership.status === "active"))
        $("team-selection").append(element("option", org.name, { value: org.id }));
    if ([...$("team-selection").options].some((o) => o.value === selected)) $("team-selection").value = selected;
    renderTeam();
    if (!directory.notificationsConfigured)
        notice(
            "Platform email is not configured. Join requests remain visible to administrators; invitation links can still be generated.",
            true,
        );
    document.querySelector('[data-tab="platform"]').hidden = !directory.platformOwner;
    if (directory.platformOwner) {
        table(
            $("platform-list"),
            ["Organisation", "Domain", "Status", "Access"],
            directory.organisations.map((o) => [
                o.name,
                o.domainMatching === false ? "Invitation only" : o.domain,
                o.status,
                button(o.status === "active" ? "Suspend organisation" : "Reinstate organisation", async () => {
                    const text = await reason(o.status === "active" ? "Suspend " + o.name : "Reinstate " + o.name);
                    if (text)
                        await operation("suspend-organisation", {
                            organisation: o.id,
                            suspended: o.status === "active",
                            reason: text,
                        });
                }),
            ]),
        );
        table(
            $("organisation-invitations"),
            ["Organisation", "First administrator", "Status", "Email", "Expires", "Action"],
            (directory.organisationInvitations || []).map((i) => [
                i.name,
                i.email,
                i.status,
                deliveryLabel(i),
                new Date(i.expires * 1000).toLocaleString(),
                i.status === "pending"
                    ? button("Revoke invitation", async () => {
                          const text = await reason("Revoke invitation for " + i.name);
                          if (text)
                              await operation("revoke-organisation-invitation", { invitation: i.id, reason: text });
                      })
                    : "—",
            ]),
        );
        table(
            $("blocked-domains"),
            ["Blocked domain", "Reason", "Access"],
            (directory.blockedDomains || []).map((d) => [
                d.domain,
                d.reason,
                button("Unblock domain", async () => {
                    const text = await reason("Unblock " + d.domain);
                    if (text) await operation("block-domain", { domain: d.domain, suspended: false, reason: text });
                }),
            ]),
        );
    }
}
async function load() {
    directory = await api("organisations");
    render();
}
$("team-selection").onchange = renderTeam;
$("tabs").onclick = (e) => {
    const tab = e.target.closest("[data-tab]");
    if (!tab) return;
    for (const name of ["workspaces", "team", "platform"]) {
        $(name).hidden = name !== tab.dataset.tab;
        document
            .querySelector('[data-tab="' + name + '"]')
            .setAttribute("aria-pressed", String(name === tab.dataset.tab));
    }
};
$("create").onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
        const data = new FormData(e.target);
        const result = await operation("create", { name: data.get("name") });
        e.target.reset();
        if (result.organisation) await selectOrganisation(result.organisation);
    });
};
$("invite-organisation").onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
        const data = new FormData(e.target);
        const result = await operation("invite-organisation", { name: data.get("name"), email: data.get("email") });
        const link = new URL("/chat/organisations/", location.origin);
        link.hash = "invite=" + result.token;
        const output = element("input", "", { value: link.href, readOnly: true });
        output.setAttribute("aria-label", "Organisation invitation link");
        $("organisation-invitation-result").replaceChildren(
            element(
                "p",
                result.emailQueued
                    ? "Organisation invitation email queued."
                    : "Invitation created. Share this link with the named recipient.",
            ),
            output,
            button("Copy organisation invitation link", async () => {
                await navigator.clipboard.writeText(link.href);
                notice("Invitation link copied.");
            }),
        );
        e.target.reset();
    });
};
$("domain-block").onsubmit = (e) => {
    e.preventDefault();
    run(async () => {
        const data = new FormData(e.target);
        await operation("block-domain", { domain: data.get("domain"), reason: data.get("reason"), suspended: true });
        e.target.reset();
    });
};
run(async () => {
    const token = new URLSearchParams(location.hash.slice(1)).get("invite");
    if (token && /^[a-f0-9]{64}$/.test(token)) {
        sessionStorage.setItem("modivara-invitation", token);
        history.replaceState(null, "", location.pathname);
    }
    session = await api("session");
    if (!session.organisationsEnabled) {
        notice("Organisation workspaces are not enabled on this deployment.", true);
        return;
    }
    if (!session.authenticated) {
        $("account-entry").hidden = false;
        notice(
            sessionStorage.getItem("modivara-invitation")
                ? "Create your account using the email address that received this invitation. Verify your email in Keycloak, then return to accept the invitation. Already registered? Use Sign in."
                : "Create your account in Keycloak to get started, or sign in if you already have one.",
        );
        return;
    }
    const invitation = sessionStorage.getItem("modivara-invitation");
    let invitationIssue = null;
    if (invitation) {
        try {
            const joined = await api("organisations/accept-invitation", { token: invitation });
            sessionStorage.removeItem("modivara-invitation");
            if (joined.organisation) {
                await selectOrganisation(joined.organisation);
                return;
            }
            notice("Invitation accepted. Your organisation workspace is ready.");
        } catch (error) {
            invitationIssue = error.message;
        }
    }
    await load();
    if (invitationIssue) {
        notice(invitationIssue, true);
        const signin = element("a", "Use a different Keycloak account", {
            href: "/chat/auth/login?workspace=organisations&prompt=login",
        });
        $("notice").append(
            actions(
                button("Dismiss invitation", async () => {
                    sessionStorage.removeItem("modivara-invitation");
                    notice("Invitation dismissed. Your workspaces remain available.");
                }),
                signin,
            ),
        );
    }
    if (location.hash === "#team") document.querySelector('[data-tab="team"]').click();
});
