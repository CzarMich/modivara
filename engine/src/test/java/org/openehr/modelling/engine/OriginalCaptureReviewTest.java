package org.openehr.modelling.engine;

import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class OriginalCaptureReviewTest {
    private String source(String valueType, String path) throws Exception {
        var contract = Map.of("intendedRepresentation", "quantitative", "captureRequirements",
                List.of(Map.of("id", "reported-value", "description", "Reported numeric result",
                        "path", path, "rmTypes", List.of("DV_COUNT"))));
        String metadata = Json.MAPPER.writeValueAsString(contract).replace("\\", "\\\\").replace("\"", "\\\"");
        return NativeEngineTest.fixture("legacy/cluster.adl").replace("DV_TEXT", valueType)
                .replace("\ndefinition", "\n    other_details = <[\"modivara_original_draft\"] = <\"" + metadata + "\">>\ndefinition");
    }
    @Test void narrativePlaceholderCannotSatisfyReportedNumericCapture() throws Exception {
        var source = source("DV_TEXT", "/items[at0001]/value");
        var error = assertThrows(EngineException.class, () -> LegacyArchetype.parse(source));
        assertEquals("ENGINE_ORIGINAL_CAPTURE_INCOMPLETE", error.code);
        assertTrue(error.findings.stream().anyMatch(f -> f.get("code").equals("QUANTITATIVE_CAPTURE_MISSING")));
        assertTrue(error.findings.stream().anyMatch(f -> f.get("code").equals("CAPTURE_TYPE_MISMATCH")));
    }
    @Test void publicInspectionRetainsActionableCaptureFindings() throws Exception {
        var result = NativeEngineTest.run("inspect/archetype",
                source("DV_TEXT", "/items[at0001]/value"), List.of());
        assertEquals(false, result.get("valid"));
        assertEquals("original_capture_validation", result.get("completed_stage"));
        var findings = (List<?>) result.get("findings");
        assertTrue(findings.stream().anyMatch(f -> ((Map<?, ?>) f).get("code").equals("CAPTURE_TYPE_MISMATCH")));
    }
    @Test void verifiesRealValuePathAndDatatypeWithoutInventingAFormulaOrClinicalApproval() throws Exception {
        var source = source("DV_COUNT", "/items[at0001]/value");
        var result = NativeEngineTest.run("inspect/archetype", source, List.of());
        assertEquals(true, result.get("valid"));
        var capture = (Map<?, ?>) result.get("data_capture_check");
        assertEquals("PASS", capture.get("status"));
        assertEquals(1, capture.get("requirements_checked"));
        assertEquals("NOT_EXECUTED", capture.get("clinical_review"));
        assertEquals(false, result.get("clinical_approval"));
    }
    @Test void unrelatedOrParentPathsDoNotProveCapture() throws Exception {
        for (String path : List.of("/items[at9999]/value", "/items[at0001]")) {
            var source = source("DV_COUNT", path);
            var error = assertThrows(EngineException.class, () -> LegacyArchetype.parse(source));
            assertEquals("ENGINE_ORIGINAL_CAPTURE_INCOMPLETE", error.code);
        }
    }
}

