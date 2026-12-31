package org.openehr.modelling.engine;

import com.nedap.archie.aom.Archetype;
import java.util.*;

/** Checks declared data capture against real archetype paths, not its name or prose. */
final class OriginalCaptureReview {
    private static final Set<String> NUMERIC = Set.of("DV_COUNT", "DV_ORDINAL", "DV_QUANTITY", "DV_PROPORTION");
    static Map<String, Object> check(Archetype model) {
        String raw = model.getDescription() == null || model.getDescription().getOtherDetails() == null
                ? null : model.getDescription().getOtherDetails().get("modivara_original_draft");
        if (raw == null) return Map.of("status", "NOT_REQUESTED");
        try {
            var metadata = Json.MAPPER.readTree(raw);
            String mode = metadata.path("intendedRepresentation").asText("unspecified");
            var requirements = metadata.path("captureRequirements");
            if (!Set.of("unspecified", "narrative", "structured", "quantitative").contains(mode)
                    || !requirements.isMissingNode() && !requirements.isArray())
                throw new EngineException("ENGINE_ORIGINAL_CAPTURE_METADATA_INVALID");
            if (mode.equals("unspecified") && requirements.isEmpty()) return Map.of("status", "NOT_REQUESTED");
            var paths = (List<?>) NativeEngine.inspect(model).get("paths");
            Map<String, Set<String>> types = new LinkedHashMap<>();
            for (Object value : paths) {
                var node = (Map<?, ?>) value;
                types.computeIfAbsent(Objects.toString(node.get("path"), ""), ignored -> new HashSet<>())
                        .add(Objects.toString(node.get("rm_type"), ""));
            }
            List<Map<String, Object>> findings = new ArrayList<>();
            if (mode.equals("quantitative")) {
                if (requirements.isEmpty()) findings.add(finding("CAPTURE_CONTRACT_REQUIRED", "/",
                        "Declare the required reported-value paths and RM types before claiming quantitative capture."));
                if (types.values().stream().flatMap(Set::stream).noneMatch(NUMERIC::contains))
                    findings.add(finding("QUANTITATIVE_CAPTURE_MISSING", "/",
                            "The requested quantitative model contains no numeric RM value. Narrative fields do not capture reported scores."));
            }
            for (var requirement : requirements) {
                String path = requirement.path("path").asText("");
                var expected = requirement.path("rmTypes");
                if (!path.startsWith("/") || !expected.isArray() || expected.isEmpty())
                    throw new EngineException("ENGINE_ORIGINAL_CAPTURE_METADATA_INVALID");
                var actual = types.get(path);
                if (actual == null) findings.add(finding("CAPTURE_PATH_MISSING", path,
                        "The required data path is absent: " + requirement.path("description").asText("")));
                else {
                    boolean matches = false;
                    for (var type : expected) if (actual.contains(type.asText())) matches = true;
                    if (!matches) findings.add(finding("CAPTURE_TYPE_MISMATCH", path,
                            "Expected " + expected + " but the authored path contains " + actual + "."));
                }
            }
            if (!findings.isEmpty()) throw new EngineException("ENGINE_ORIGINAL_CAPTURE_INCOMPLETE", findings);
            return Map.of("status", "PASS", "representation", mode, "requirements_checked", requirements.size(),
                    "clinical_review", "NOT_EXECUTED", "instrument_equivalence", "NOT_ESTABLISHED");
        } catch (EngineException e) { throw e; }
        catch (Exception e) { throw new EngineException("ENGINE_ORIGINAL_CAPTURE_METADATA_INVALID"); }
    }
    private static Map<String, Object> finding(String code, String path, String message) {
        return Map.of("severity", "error", "code", code, "location", path, "message", message);
    }
}

