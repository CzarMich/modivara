package org.openehr.modelling.engine;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class LegacyArchetypeTest {
    @Test void keepsOriginalCodesLanguagesAndBindingIdentityWithoutInventingUrls() throws Exception {
        String content = NativeEngineTest.fixture("legacy/cluster.adl");
        var source = LegacyArchetype.parse(content);
        assertEquals("openEHR-EHR-CLUSTER.engine_fixture.v1", source.identifier());
        assertEquals("at0000", source.model().getDefinition().getNodeId());
        assertEquals("at0001", source.model().getDefinition().getAttribute("items").getChildren().getFirst().getNodeId());
        assertEquals("Textelement", source.ontology().getTermDefinitions().get("de").getItems().get("at0001").getText());
        var binding = source.ontology().getTermBindings().get("fixture").getItems().get("at0001");
        assertEquals("fixture", binding.getTerminologyId());
        assertEquals("EXAMPLE", binding.getCodeString());
        assertNull(binding.getUri());
        assertTrue(source.model().getTerminology().getTermBindings().isEmpty());
        assertEquals(NativeEngine.sha256(content), source.sourceSha256());
        var withBom = LegacyArchetype.parse("\ufeff" + content);
        assertEquals(source.identifier(), withBom.identifier());
        assertEquals(NativeEngine.sha256("\ufeff" + content), withBom.sourceSha256());
    }
    @Test void routesLegacyVersionDeclarationsToTheirExplicitCompatibilityProfile() throws Exception {
        for (String version : new String[] { "1.0", "1.1", "1.2", "1.3", "1.4", "1.5", "1.91.37", "9.8.7" }) {
            String source = NativeEngineTest.fixture("legacy/cluster.adl").replace("adl_version=1.4", "adl_version=" + version);
            for (String operation : new String[] { "validate/archetype", "inspect/archetype" }) {
                var report = NativeEngineTest.run(operation, source, java.util.List.of());
                assertEquals(true, report.get("valid"), report.toString());
                assertEquals(version, report.get("adl_version"));
                assertEquals("ADL14_PARSE_RM_STRUCTURE", report.get("profile"));
                assertEquals("NOT_EXECUTED", ((java.util.Map<?, ?>) report.get("checks")).get("full_aom_semantics"));
            }
        }
    }
    @Test void rejectsParseRecoveryDuplicateCodesAndDifferentLanguageVersions() throws Exception {
        String content = NativeEngineTest.fixture("legacy/cluster.adl");
        for (String invalid : new String[] { content + " garbage", content.replace("adl_version=1.4", "adl_version=not_a_version"),
                content.replace("[\"at0001\"] = <text = <\"Text element\">", "[\"at0000\"] = <text = <\"Text element\">") }) {
            assertThrows(EngineException.class, () -> LegacyArchetype.parse(invalid));
        }
    }

    @Test void declaredAdl14RejectsAdl2HeaderMetadataBeforeNativeConversion() throws Exception {
        var content = NativeEngineTest.fixture("legacy/evaluation.adl");
        for (String field : java.util.List.of("rm_release=1.0.2", "build_uid=1f23ff55-1f12-4ca3-990e-e4794c195571")) {
            var broken = content.replaceFirst("\\)", "; " + field + ")");
            var error = assertThrows(EngineException.class, () -> LegacyArchetype.parse(broken));
            assertEquals("ENGINE_ADL14_HEADER_UNSUPPORTED", error.getMessage());
            var publicError = assertThrows(EngineException.class,
                    () -> NativeEngineTest.run("inspect/archetype", broken, java.util.List.of()));
            assertEquals("ENGINE_ADL14_HEADER_UNSUPPORTED", publicError.code);
        }
        LegacyArchetype.parse(content);
    }
    @Test void adl14RequiresExplicitBodiesForEveryComplexObjectIncludingNumericLeaves() throws Exception {
        var fixture = NativeEngineTest.fixture("legacy/cluster.adl");
        for (String type : java.util.List.of("DV_TEXT", "DV_COUNT", "DV_QUANTITY")) {
            String explicit = fixture.replace("DV_TEXT matches {*}", type + " matches {*}");
            LegacyArchetype.parse(explicit);
            String omitted = fixture.replace("DV_TEXT matches {*}", type);
            // Grammar detection must still route the source to the legacy profile.
            LegacyArchetype.parseGrammar(omitted);
            for (String operation : java.util.List.of("inspect/archetype", "validate/archetype")) {
                var report = NativeEngineTest.run(operation, omitted, java.util.List.of());
                assertEquals(false, report.get("valid"));
                assertEquals("adl14_syntax_compatibility", report.get("completed_stage"));
                var findings = (java.util.List<java.util.Map<String, Object>>) report.get("findings");
                assertEquals("ADL14_CONSTRAINT_BODY_REQUIRED", findings.getFirst().get("code"));
                assertEquals(type, findings.getFirst().get("rm_type"));
                assertTrue((Integer) findings.getFirst().get("line") > 0);
                assertTrue(findings.getFirst().get("message").toString().contains(type + " matches {*}"));
            }
        }
        LegacyArchetype.parse(fixture.replace("\ndefinition", "\n-- DV_TEXT without a body in a comment\ndefinition")
                .replace("Text element", "DV_COUNT is narrative metadata"));
    }
    @Test void templateDependencySyntaxFailureIsNotReportedAsMissingTranslations() throws Exception {
        var dependencies = LegacyTemplateCompilerTest.replace(LegacyTemplateCompilerTest.dependencies(),
                3, "DV_TEXT matches {*}", "DV_TEXT");
        for (String operation : java.util.List.of("validate/template", "compile/template")) {
            assertTrue(Request.OPERATIONS.contains(operation));
            var report = NativeEngineTest.run(operation, NativeEngineTest.fixture("legacy/nested.oet"), dependencies);
            assertEquals(false, report.get("valid"));
            assertEquals("adl14_syntax_compatibility", report.get("completed_stage"));
            var checks = (java.util.Map<?, ?>) report.get("checks");
            assertEquals("FAIL", checks.get("adl14_syntax"));
            assertEquals("NOT_EXECUTED", checks.get("primary_language_terms"));
            assertFalse(report.containsKey("output"));
            assertTrue(report.get("findings").toString().contains("ADL14_CONSTRAINT_BODY_REQUIRED"));
            assertFalse(report.get("limitations").toString().contains("term validation failed"));
        }
    }
}
