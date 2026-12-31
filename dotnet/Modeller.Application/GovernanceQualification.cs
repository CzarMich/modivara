using System.Text.Json.Nodes;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Server-owned native execution. Clinical policy and expert assessment are never inferred from native execution.</summary>
public static class GovernanceQualification
{
    public const string Policy="native-evidence-v1-clinical-release-unqualified";
    private static string S(JsonObject o,string key)=>KnowledgeCorpus.Text(o,key,"");
    public static JsonObject Manifest(SnapshotRepository repository,string project,string standard){
        var files=new JsonArray();
        foreach(var a in repository.Artifacts(project).OfType<JsonObject>().OrderBy(a=>S(a,"path"),StringComparer.Ordinal)){
            var hash=a["content"] is JsonValue?Data.Hash(S(a,"content")):Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Convert.FromBase64String(S(a,"content_base64"))));
            if(hash!=S(a,"sha256"))throw new ProcessingException("GOVERNANCE_SOURCE_INTEGRITY_FAILED");
            files.Add(new JsonObject{["path"]=S(a,"path"),["revision"]=S(a,"revision"),["sha256"]=hash,["metadata_sha256"]=Data.Hash(Data.Canonical(a["metadata"]))});
        }
        var assembly=typeof(GovernanceQualification).Assembly.Location;
        return new JsonObject{["schema"]=1,["standard"]=standard,["project"]=project,["project_sha256"]=Data.Hash(Data.Canonical(repository.Project(project))),["files"]=files,["policy"]=Policy,["executor_sha256"]=Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(assembly))),["native_scope"]=standard=="FHIR"?"R4 4.0.1; SUSHI and HL7 Validator; external terminology not assumed":"RM 1.0.2; ADL/OET/OPT 1.4 bounded legacy; not full AOM"};
    }
    public static string Digest(JsonObject manifest)=>Data.Hash(Data.Canonical(manifest));
    public static JsonObject Retain(JsonObject report){
        var root=Environment.GetEnvironmentVariable("GOVERNANCE_RECEIPT_PATH")??Path.Combine(Path.GetDirectoryName(Environment.GetEnvironmentVariable("GOVERNANCE_DATABASE_PATH")??"/data/governance/audit.sqlite")!,"native-receipts");
        if(!Path.IsPathFullyQualified(root))throw new ProcessingException("GOVERNANCE_RECEIPT_PATH_INVALID");SnapshotRepository.Safe(root);Directory.CreateDirectory(root);
        var bytes=System.Text.Encoding.UTF8.GetBytes(report.ToJsonString());var hash=Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(bytes));var file=Path.Combine(root,hash+".json");SnapshotRepository.Safe(file);
        if(!File.Exists(file)){try{EncryptedCdrStore.WritePrivate(file,bytes);}catch(IOException)when(File.Exists(file)){}}
        if(Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(file)))!=hash)throw new ProcessingException("GOVERNANCE_RECEIPT_INTEGRITY_FAILED");
        var summary=(JsonObject)report.DeepClone();summary.Remove("native_receipts");summary.Remove("manifest");summary["native_receipt_sha256"]=hash;summary["native_receipt_id"]=hash+".json";summary["native_receipt_count"]=(report["native_receipts"] as JsonArray)?.Count??0;return summary;
    }
    public static async Task<JsonObject> Execute(SnapshotRepository repository,JsonObject source,JsonObject manifest,StandardsGateway gateway,string tenant,CancellationToken cancellation){
        var project=S(source,"project");var path=S(source,"path");var standard=KnowledgeCorpus.Text(source,"standard","openEHR");var artifact=repository.Artifact(project,path,S(source,"revision"));var artifacts=repository.Artifacts(project).OfType<JsonObject>().ToArray();var checks=new JsonArray();var receipts=new JsonArray();
        void Check(string name,bool ok,string reason,bool invalid=false)=>checks.Add(new JsonObject{["name"]=name,["status"]=ok?"PASS":invalid?"FAIL":"INCOMPLETE",["reason"]=reason});
        async Task<JsonObject?> Native(string operation,string content,JsonArray? dependencies){try{var r=await gateway.Native(operation,content,dependencies,cancellation);receipts.Add(new JsonObject{["operation"]=operation,["report"]=r.DeepClone()});Check(operation,r["valid"]?.GetValue<bool>()==true,"Actual native engine receipt retained.",true);return r;}catch(ProcessingException e){Check(operation,false,e.Code);return null;}}
        async Task<JsonObject?> Fhir(string operation,JsonObject parameters){try{var r=await gateway.Fhir(operation,parameters,tenant,cancellation);receipts.Add(new JsonObject{["operation"]=operation,["report"]=r.DeepClone()});return r;}catch(ProcessingException e){Check(operation,false,e.Code);return null;}}
        if(standard=="FHIR"){
            var config=FhirWorkspace.Configuration(Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(repository.Artifact(project,FhirWorkspace.ProjectPath),"content"))) as JsonObject??throw new ProcessingException("FHIR_PROJECT_FIELD_REQUIRED"));
            var outputs=artifacts.Where(a=>S(a,"path").StartsWith("fhir/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".json",StringComparison.Ordinal)&&S(a,"content").Contains("StructureDefinition",StringComparison.Ordinal)).ToArray();
            var profiles=new JsonArray(outputs.Select(a=>(JsonNode)JsonValue.Create(S(a,"content"))!).ToArray());
            if(path.EndsWith(".fsh",StringComparison.Ordinal)){
                var files=new JsonArray(artifacts.Where(a=>S(a,"path").StartsWith("fhir/input/fsh/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".fsh",StringComparison.Ordinal)).Select(a=>(JsonNode)new JsonObject{["path"]=S(a,"path")[5..],["content"]=S(a,"content")}).ToArray());
                var compiled=await Fhir("fsh.compile",new JsonObject{["project"]=config.DeepClone(),["files"]=files});Check("native_compile",compiled?["success"]?.GetValue<bool>()==true,"Actual SUSHI execution, not imported caller evidence.",true);
                var produced=(compiled?["files"] as JsonArray??[]).OfType<JsonObject>().Where(f=>S(f,"content").Contains("\"StructureDefinition\"",StringComparison.Ordinal)).ToArray();
                Check("compiled_outputs",produced.Length>0&&produced.All(f=>outputs.Count(a=>S(a,"path")=="fhir/"+S(f,"path")&&Data.Hash(S(a,"content"))==Data.Hash(S(f,"content")))==1)&&outputs.Length==produced.Length,"Every generated StructureDefinition must match a stored output at its exact native output path and raw SHA-256; no normalization.",true);
            }else Check("import_representation",artifact["metadata"]?["representation"]?.GetValue<string>()=="imported","Direct native imports require explicit immutable imported representation; no fictitious FSH regeneration.");
            Check("profile_inventory",outputs.Length>0,"At least one exact native StructureDefinition required.");
            foreach(var output in outputs){var validated=await Fhir("artifact.validate",new JsonObject{["project"]=config.DeepClone(),["content"]=S(output,"content"),["profiles"]=profiles.DeepClone()});Check("native_validation:"+S(output,"path"),validated?["structuralValid"]?.GetValue<bool>()==true,"Native structural validity is separate from terminology qualification and publication readiness.",true);}
        }else{
            var deps=new JsonArray(artifacts.Where(a=>S(a,"path").StartsWith("archetypes/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".adl",StringComparison.Ordinal)).Select(a=>(JsonNode)new JsonObject{["identifier"]=Path.GetFileNameWithoutExtension(S(a,"path")),["content"]=S(a,"content")}).ToArray());
            if(path.EndsWith(".oet",StringComparison.Ordinal)){
                var compiled=await Native("compile/template",S(artifact,"content"),deps);var opt=compiled?["output"] as JsonObject;var matches=opt is null?[]:artifacts.Where(a=>S(a,"path").EndsWith(".opt",StringComparison.Ordinal)&&Data.Hash(S(a,"content"))==S(opt,"sha256")).ToArray();Check("compiled_outputs",matches.Length==1,"Exactly one stored OPT must equal the actual compiler output byte-for-byte; raw builds retained.",true);
                if(matches.Length==1){await Native("inspect/opt",S(matches[0],"content"),null);var template=Imports.Xml(S(matches[0],"content")).Descendants().FirstOrDefault(e=>e.Name.LocalName=="template_id")?.Value;var instances=artifacts.Where(a=>S(a,"path").StartsWith("tests/compositions/",StringComparison.Ordinal)&&S(a,"path").EndsWith(".json",StringComparison.Ordinal)).ToArray();Check("instance_inventory",instances.Length>0,"Canonical synthetic instance checks are required; missing evidence is incomplete.");foreach(var i in instances)await Native("validate/composition",S(i,"content"),new JsonArray(new JsonObject{["identifier"]=template,["content"]=S(matches[0],"content")}));}
            }else if(path.EndsWith(".adl",StringComparison.Ordinal))await Native("validate/archetype",S(artifact,"content"),deps);
            else Check("source_format",false,"Qualification supports OET/ADL source, not a standalone unbound OPT.");
        }
        // No server contract yet establishes clinical semantics, expert assessment or
        // complete external terminology qualification. Retain the existing release gate.
        Check("requirements_traceability",false,"Clinical requirement satisfaction NOT_ASSESSED; graph assertions alone are not clinical evidence.");
        Check("terminology",false,"Required terminology-source qualification is not established by this executor.");
        return new JsonObject{["schema"]=1,["origin"]="SERVER_NATIVE_EXECUTOR",["receipt_id"]=Guid.NewGuid().ToString(),["completed_at"]=DateTimeOffset.UtcNow.ToString("O"),["policy"]=Policy,["status"]=checks.OfType<JsonObject>().Any(c=>S(c,"status")=="FAIL")?"INVALID":"INCOMPLETE",["release_eligible"]=false,["qualification_reason"]="NATIVE_EVIDENCE_RETAINED_RELEASE_PREREQUISITES_INCOMPLETE",["clinical_approval"]=false,["clinical_semantic_assessment"]="NOT_ASSESSED",["content_sha256"]=S(source,"sha256"),["manifest"]=manifest.DeepClone(),["manifest_sha256"]=Digest(manifest),["steps"]=checks,["native_receipts"]=receipts};
    }
}
