const POINTER = "modivara-signin-recovery";
const MAX_AGE = 60 * 60 * 1000;
const adapters = new Map();
const fields = [
    "message",
    "fhir-requirement",
    "fhir-base-resource",
    "fhir-profile-id",
    "fhir-profile-name",
    "fhir-profile-title",
    "fhir-constraints",
    "fhir-artifact-path",
    "fhir-representation",
    "fhir-format",
    "fhir-source",
    "fhir-validation-profile",
    "fhir-example-id",
    "fhir-example-values",
    "fhir-diff-before",
    "mapping-prompt-narrative",
    "mapping-prompt-sample",
    "mapping-source",
    "mapping-requirement",
    "mapping-base-resource",
    "mapping-document",
    "aql-editor",
    "aql-parameters",
];
let principal = null,
    snapshot = null,
    restoring = false;
function owner(session) {
    return session?.authenticated && session.user?.id
        ? JSON.stringify([session.user.id, session.activeOrganisation || null])
        : null;
}
export function registerRecovery(name, adapter) {
    adapters.set(name, adapter);
}
function collect() {
    return {
        owner: principal,
        path: location.pathname,
        hash: location.hash,
        at: Date.now(),
        fields: Object.fromEntries(
            fields.map((id) => [id, document.getElementById(id)?.value]).filter(([, v]) => v !== undefined),
        ),
        adapters: Object.fromEntries([...adapters].map(([name, adapter]) => [name, adapter.capture()])),
    };
}
document.addEventListener("workspace:session-expired", () => {
    if (principal && !snapshot) snapshot = collect();
});
document.addEventListener("workspace:session", (event) => {
    const next = owner(event.detail);
    if (!next && principal && !snapshot) snapshot = collect();
    if (next) {
        if (principal && principal !== next) snapshot = null;
        principal = next;
    }
});
function database() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open("modivara-signin-recovery", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "id" });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(Error("Temporary draft storage is unavailable."));
        request.onblocked = () => reject(Error("Close older sign-in recovery windows and retry."));
    });
}
async function record(mode, action) {
    const db = await database();
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction("drafts", mode);
            const request = action(transaction.objectStore("drafts"));
            transaction.oncomplete = () => resolve(request?.result);
            transaction.onerror = transaction.onabort = () =>
                reject(Error("The temporary draft could not be retained."));
        });
    } finally {
        db.close();
    }
}
function bytes64(bytes) {
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 32768)
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(binary);
}
const from64 = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
async function pack(value) {
    if (value instanceof File)
        return {
            recoveryFile: true,
            name: value.name,
            type: value.type,
            modified: value.lastModified,
            bytes: bytes64(new Uint8Array(await value.arrayBuffer())),
        };
    if (Array.isArray(value)) return Promise.all(value.map(pack));
    if (value && typeof value === "object")
        return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([k, v]) => [k, await pack(v)])));
    return value;
}
function unpack(value) {
    if (value?.recoveryFile === true && typeof value.bytes === "string")
        return new File([from64(value.bytes)], value.name, { type: value.type, lastModified: value.modified });
    if (Array.isArray(value)) return value.map(unpack);
    if (value && typeof value === "object")
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unpack(v)]));
    return value;
}
async function forget(pointer) {
    sessionStorage.removeItem(POINTER);
    if (pointer?.id) await record("readwrite", (store) => store.delete(pointer.id));
}
export async function checkpointForSignIn() {
    if (!principal) return;
    if (restoring) throw Error("Wait for draft recovery to finish before signing in again.");
    const latest = collect();
    const draft = snapshot
        ? {
              ...snapshot,
              fields: { ...snapshot.fields, message: latest.fields.message },
              adapters: { ...snapshot.adapters, chat: latest.adapters.chat },
          }
        : latest;
    draft.at = Date.now();
    const plaintext = new TextEncoder().encode(JSON.stringify(await pack(draft)));
    if (plaintext.length > 64 * 1024 * 1024)
        throw Error("This draft is too large for temporary recovery. Download your unsaved sources before signing in.");
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    const id = crypto.randomUUID(),
        expires = Date.now() + MAX_AGE;
    await record("readwrite", (store) => {
        const request = store.openCursor();
        request.onsuccess = () => {
            const cursor = request.result;
            if (cursor) {
                if (cursor.value.expires < Date.now()) cursor.delete();
                cursor.continue();
            }
        };
        return store.put({ id, expires, iv, ciphertext });
    });
    try {
        const old = JSON.parse(sessionStorage.getItem(POINTER) || "null");
        sessionStorage.setItem(
            POINTER,
            JSON.stringify({ id, expires, key: bytes64(new Uint8Array(await crypto.subtle.exportKey("raw", key))) }),
        );
        if (old?.id) await record("readwrite", (store) => store.delete(old.id));
    } catch (error) {
        await record("readwrite", (store) => store.delete(id));
        throw Error(
            "The draft could not be retained in this tab. Keep this page open and copy unsaved work before signing in.",
        );
    }
}
export async function restoreAfterSignIn(session) {
    if (!session?.authenticated || restoring) return null;
    let pointer;
    try {
        pointer = JSON.parse(sessionStorage.getItem(POINTER) || "null");
    } catch {
        sessionStorage.removeItem(POINTER);
        return null;
    }
    if (!pointer) return null;
    restoring = true;
    try {
        if (pointer.expires < Date.now()) {
            await forget(pointer);
            return "The temporary sign-in draft expired. Saved conversations remain available.";
        }
        const saved = await record("readonly", (store) => store.get(pointer.id));
        if (saved?.expires < Date.now()) {
            await forget(pointer);
            return "The temporary sign-in draft expired. Saved conversations remain available.";
        }
        if (!saved) {
            await forget(pointer);
            return "Temporary recovery was unavailable. Reopen your saved conversation.";
        }
        const key = await crypto.subtle.importKey("raw", from64(pointer.key), "AES-GCM", false, ["decrypt"]);
        const draft = unpack(
            JSON.parse(
                new TextDecoder().decode(
                    await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.iv }, key, saved.ciphertext),
                ),
            ),
        );
        if (draft.owner !== owner(session)) {
            await forget(pointer);
            return "The sign-in account or workspace changed. The previous unsent draft was not opened.";
        }
        if (draft.path !== location.pathname || Date.now() - draft.at > MAX_AGE) {
            await forget(pointer);
            return null;
        }
        for (const [name, value] of Object.entries(draft.adapters || {})) await adapters.get(name)?.restore(value);
        for (const id of fields) {
            const field = document.getElementById(id);
            if (field && typeof draft.fields?.[id] === "string") {
                field.value = draft.fields[id];
                field.dispatchEvent(new Event("input", { bubbles: true }));
            }
        }
        if (/^#(?:chat|models|fhir|mappings|aql|governance|help(?:-[a-z0-9-]+)?)$/.test(draft.hash))
            location.hash = draft.hash;
        await forget(pointer);
        snapshot = null;
        const hasUnsentText = Object.values(draft.fields || {}).some(
            (value) => typeof value === "string" && value.trim(),
        );
        return hasUnsentText
            ? "Workspace restored. Unsent text is back in its input fields; repository delivery is unchanged."
            : "Workspace restored. Repository delivery is unchanged.";
    } catch {
        return "Your temporary draft could not be restored. Keep this tab open and retry signing in with the same account.";
    } finally {
        restoring = false;
    }
}

export async function finishSignOut(result) {
    snapshot = null;
    principal = null;
    try {
        await forget(JSON.parse(sessionStorage.getItem(POINTER) || "null"));
    } catch {}
    if (result.logout) {
        const form = document.createElement("form");
        form.method = "POST";
        form.action = result.logout.url;
        form.hidden = true;
        for (const name of ["client_id", "post_logout_redirect_uri", "id_token_hint"]) {
            if (typeof result.logout.parameters?.[name] !== "string") continue;
            const input = document.createElement("input");
            input.type = "hidden";
            input.name = name;
            input.value = result.logout.parameters[name];
            form.append(input);
        }
        document.body.append(form);
        form.submit();
    } else location.assign("/chat/" + (result.providerLogoutUnavailable ? "?provider-signout=unavailable" : ""));
}
