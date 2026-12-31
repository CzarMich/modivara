package org.openehr.modelling.engine;

import com.nedap.archie.adl14.ADL14ConversionConfiguration;
import com.nedap.archie.adl14.ADL14Parser;
import com.nedap.archie.adl14.aom14.ArchetypeOntology;
import com.nedap.archie.aom.Archetype;
import com.nedap.archie.rminfo.MetaModelProvider;

/** Original ADL 1.4 identifiers and ontology, never the converter's inferred binding URLs. */
record LegacyArchetype(Archetype model, ArchetypeOntology ontology, String identifier, String sourceSha256,
        com.nedap.archie.adlparser.antlr.Adl14Parser.ArchetypeContext syntax, boolean inherited) {

    static void checkHeader(String content) {
        var matcher = java.util.regex.Pattern.compile(
                "\\A[\\s\\uFEFF]*(?:--[^\\r\\n]*(?:\\r?\\n|\\r)\\s*)*archetype\\s*\\(([^)]*)\\)",
                java.util.regex.Pattern.DOTALL).matcher(content);
        if (!matcher.find()) return;
        for (String part : matcher.group(1).replaceAll("--[^\\r\\n]*", "").split(";")) {
            String key = part.strip().split("\\s*=", 2)[0].strip();
            if (!key.isEmpty() && !java.util.Set.of("adl_version", "uid", "controlled", "uncontrolled").contains(key))
                throw new EngineException("ENGINE_ADL14_HEADER_UNSUPPORTED");
        }
    }

    // Archie also accepts omitted bodies from later ADL syntax. ADL 1.4 importers
    // require explicit constraints; inspect parsed nodes, never clinical strings/comments.
    private static void checkExplicitBodies(org.antlr.v4.runtime.tree.ParseTree tree) {
        if (tree instanceof com.nedap.archie.adlparser.antlr.Adl14Parser.C_complex_objectContext object
                && object.SYM_MATCHES() == null) {
            var token = object.getStart();
            String type = object.type_id().getText();
            throw new EngineException("ENGINE_ADL14_CONSTRAINT_BODY_REQUIRED", java.util.List.of(java.util.Map.of(
                    "severity", "error", "code", "ADL14_CONSTRAINT_BODY_REQUIRED",
                    "line", token.getLine(), "column", token.getCharPositionInLine() + 1,
                    "rm_type", type,
                    "message", "ADL 1.4 requires an explicit constraint body after " + type
                            + ". For an unconstrained object use " + type + " matches {*}; retain intended constraints.")));
        }
        for (int i = 0; i < tree.getChildCount(); i++) checkExplicitBodies(tree.getChild(i));
    }

    static LegacyArchetype parse(String content) { return parse(content, true); }
    static LegacyArchetype parseGrammar(String content) { return parse(content, false); }

    private static LegacyArchetype parse(String content, boolean checkProfile) {
        if (checkProfile) checkHeader(content);
        var configuration = new ADL14ConversionConfiguration();
        configuration.setAllowDuplicateFieldNames(false);
        var parser = new ADL14Parser((MetaModelProvider) null);
        parser.setLogEnabled(false);
        try {
            Archetype model = parser.parse(content.startsWith("\ufeff") ? content.substring(1) : content, configuration);
            if (parser.getErrors().hasErrors()) throw new EngineException("ENGINE_ADL14_PARSE_ERROR");
            var tree = parser.getTree().archetype();
            if (checkProfile) {
                checkExplicitBodies(tree);
                OriginalCaptureReview.check(model);
            }
            // The maintained parser creates generic binding URLs during its ADL2 preparation.
            // Keep the original typed ontology separately and remove those inferred URLs.
            var ontology = LegacyOdin.parse(
                    tree.terminology_section().odin_text().getText(), ArchetypeOntology.class);
            model.getTerminology().getTermBindings().clear();
            return new LegacyArchetype(model, ontology, tree.ARCHETYPE_HRID().getText(), NativeEngine.sha256(content), tree, false);
        } catch (EngineException e) { throw e; }
        catch (Exception e) { throw new EngineException("ENGINE_ADL14_PARSE_ERROR"); }
    }
}
