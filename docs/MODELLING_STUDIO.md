# Read-only model repository

The Models workspace browses local workspace storage and the current workspace's
connected GitHub/GitLab repositories. Chat projects use the same selected repository
and folder as chat; an explicit personal destination takes precedence over shared
defaults. Repository-wide entries are also available. The Show selector offers
both sources, local/workspace only or remote repositories only. Artifact type
independently selects All types, Templates or Archetypes; OET and OPT remain
distinct template files, and counts describe files rather than logical templates.

Select a project, then an archetype, template or OPT. Tree and Mind map show the
native engine's hierarchy, RM types, labels and constraints without editing.
Tree includes the full RM hierarchy. Mind map presents clinical nodes joined
through their actual native ancestors, with intermediate RM containers retained
in Tree and exact paths in node details. Its initial collapsed overview expands
to the clinical fields; no model relationships or constraints are invented. Node search retains ancestors; branches expand/collapse, and
the map supports zoom and fit across both viewport dimensions. Large expanded hierarchies are bounded to 2,000
visible nodes; collapse branches or search to explore more. Details retain exact
paths, occurrences, attribute constraints and reported ancestor requiredness.
Unknown constraints are not guessed. Native inspection is technical evidence,
not clinical approval; open package findings remain open.

Remote lists pin a Git commit. File reads and package inspection use that exact
commit and verify file revisions, hashes and saved dependency manifests through
the existing repository reader. Access is checked live even for cached bytes.
A missing or revoked personal destination is reported; it is never silently
replaced by another repository. Workspace/organisation identities remain isolated.

Open local files explicitly selects modelling files from the user's computer.
UTF-8 bytes, including any BOM, are preserved; other encodings are rejected without
silent conversion. Files are sent to Modivara for native inspection and held in the browser as unsaved
sources, without a repository write. Select the OET and its exact ADL dependencies
together. Local/workspace and remote labels distinguish storage from opened files;
these files are not offline validation or automatically published artifacts.

Exact source, revision/hash metadata, download and artifact pagination remain.
Sources with unavailable native inspection stay readable with an explanatory
diagnostic instead of an invented tree. Repository browsing does not establish a
governance review record. The full editing studio, form authoring and studio
analytics remain withdrawn. The existing FHIR workspace remains separate.

## Datatypes and findings

Clinical RM classes retain distinct icons. Value symbols come from the actual
ELEMENT.value constraint: T for text, CODE for coded text, 123 for counts, QTY for
quantities, and separate date/time, ordinal, boolean and identifier symbols.
Multiple allowed value types use ALT; absent constraints are not inferred from
a clinical name. Category and name attributes do not become Element value types.

The same findings summary is used in the inspection status and detail panel.
Errors, warning groups and review items stay separate. Incomplete secondary
translations are grouped per archetype, with every language, term code, missing
field and original diagnostic available in paginated details. Native severity is
preserved, so missing primary-language terms remain errors. Complete primary
terms permit continued inspection while secondary gaps stay open. Exact repeated
diagnostics retain their reported multiplicity. Download diagnostics preserves the
full original validation and authoring findings, including unexecuted checks;
presentation grouping does not rewrite source models or confer approval.


Repeated repository viewing reuses successful native inspections for at most five minutes in the current browser-backend image cohort. Each request still verifies current repository access, exact Git revision, source bytes and dependency hashes before reuse. Inspection time and reuse are reported; engine errors and authorisation decisions are not cached. A rollout starts a new cache cohort. Source and OPT exports remain separate artifact files, so file counts are distinct from logical template counts.
