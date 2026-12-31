const text = (value) => (typeof value === "string" ? value : "");
const secondaryTranslationCodes = new Set([
    "ENGINE_TEMPLATE_TRANSLATION_INCOMPLETE",
    "ENGINE_ARCHETYPE_TRANSLATION_INCOMPLETE",
]);
const plural = (number, noun) => number + " " + noun + (number === 1 ? "" : "s");

// Presentation only: retain original diagnostics and their native severity.
// Missing primary-language terms are never converted into secondary warnings.
export function modelFindings(report = {}) {
    const native = Array.isArray(report.validation?.findings) ? report.validation.findings : [];
    const authoring = Array.isArray(report.authoringFindings?.unresolved) ? report.authoringFindings.unresolved : [];
    const records = [],
        exact = new Map();
    const statusFindings =
        report.validation?.valid === false &&
        !native.some((item) => {
            const level = text(item?.severity || item?.level).toLowerCase();
            return !level || ["error", "fatal"].includes(level);
        })
            ? [
                  {
                      severity: "error",
                      code: "NATIVE_INSPECTION_INCOMPLETE",
                      message: "Native inspection did not pass or was not completed. Read the checks and scope.",
                      derived_from: "validation.valid",
                      reported_value: false,
                  },
              ]
            : [];
    for (const [source, findings] of [
        ["native", native],
        ["authoring", authoring],
        ["inspection-status", statusFindings],
    ]) {
        for (const original of findings) {
            const item = original && typeof original === "object" ? original : { message: String(original) };
            const level = text(item.severity || item.level).toLowerCase();
            const severity = ["error", "fatal"].includes(level)
                ? "error"
                : ["warning", "warn"].includes(level)
                  ? "warning"
                  : source === "native" && report.validation?.valid === false && !level
                    ? "error"
                    : "review";
            const identity = JSON.stringify([source, original]);
            if (exact.has(identity)) {
                exact.get(identity).copies++;
                continue;
            }
            const record = {
                source,
                severity,
                code: text(item.code || item.id),
                archetype: text(item.evidence?.source || item.evidence?.archetype || item.archetype),
                language: text(item.evidence?.language || item.language),
                term: text(item.evidence?.code || item.term_code),
                missing: Array.isArray(item.missing_fields) ? item.missing_fields.map(String) : [],
                location: text(item.location || item.path),
                message:
                    text(item.message || item.description || item.summary || item.reason || item.title) ||
                    "Unresolved modelling finding",
                remediation: text(item.remediation),
                original,
                copies: 1,
            };
            exact.set(identity, record);
            records.push(record);
        }
    }
    const grouped = new Map();
    for (const record of records) {
        const translation = record.severity === "warning" && secondaryTranslationCodes.has(record.code);
        const key = JSON.stringify(
            translation
                ? [record.severity, record.code, record.archetype]
                : [record.severity, record.code, record.archetype, record.location, record.message],
        );
        if (!grouped.has(key))
            grouped.set(key, {
                severity: record.severity,
                code: record.code,
                archetype: record.archetype,
                translation,
                title: translation ? "Incomplete secondary translations" : record.message,
                items: [],
                first: grouped.size,
            });
        grouped.get(key).items.push(record);
    }
    const rank = { error: 0, warning: 1, review: 2 };
    const groups = [...grouped.values()].sort((a, b) => rank[a.severity] - rank[b.severity] || a.first - b.first);
    for (const group of groups) {
        group.languages = [...new Set(group.items.map((item) => item.language).filter(Boolean))].sort();
        group.reportedCount = group.items.reduce((sum, item) => sum + item.copies, 0);
    }
    const counts = Object.fromEntries(
        ["error", "warning", "review"].map((kind) => [kind, groups.filter((group) => group.severity === kind).length]),
    );
    return {
        groups,
        counts,
        reportedCount: native.length + authoring.length,
        derivedCount: statusFindings.length,
        distinctCount: records.length,
        summary:
            plural(counts.error, "error") +
            " · " +
            plural(counts.warning, "warning group") +
            " · " +
            plural(counts.review, "review item"),
        primaryLanguage: text(report.validation?.language_validation?.primary_language || report.primary_language),
        primaryTermsComplete: report.validation?.language_validation?.primary_language_terms === "PASS",
    };
}
