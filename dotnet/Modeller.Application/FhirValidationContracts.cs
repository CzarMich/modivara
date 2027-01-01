using System.Text.Json.Nodes;
using Modeller.Core;

namespace Modeller.Application;

/// <summary>Version-bound group requirements automatically participate in ordinary instance validation.</summary>
public static class FhirValidationContracts
{
    public const string Path="fhir/validation/group-contracts.json";
    private static string S(JsonNode? n,string key)=>n?[key]?.GetValue<string>()??"";

    public static JsonArray Read(SnapshotRepository repository,string project)
    {
        JsonObject artifact;
        try{artifact=repository.Artifact(project,Path);}catch(ProcessingException e)when(e.Code=="ARTIFACT_NOT_FOUND"){return [];}
        var doc=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(artifact,"content"))) as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
        Data.Keys(doc,"schema","contracts");
        if(doc["schema"]?.GetValue<int>()!=1||doc["contracts"] is not JsonArray{Count:>0 and <=20} contracts)throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
        var names=new HashSet<string>(StringComparer.Ordinal);
        foreach(var n in contracts){
            var contract=n as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
            Data.Keys(contract,"contract","seriesProfiles","inpatientProfiles","models");
            if(S(contract,"contract")!=FhirGroupValidation.Contract||contract["models"] is not JsonArray{Count:>0 and <=20} models||contract["seriesProfiles"] is not JsonArray{Count:>0 and <=20} series)throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
            var urls=new HashSet<string>(StringComparer.Ordinal);
            foreach(var m in models){
                var pin=m as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
                Data.Keys(pin,"path","revision","sha256","url","version");
                Data.Required(pin,"version");
                var current=repository.Artifact(project,Data.Required(pin,"path"));
                if(S(current,"revision")!=S(pin,"revision")||S(current,"sha256")!=S(pin,"sha256")||Data.Hash(S(current,"content"))!=S(pin,"sha256"))throw new ProcessingException("FHIR_VALIDATION_CONTRACT_STALE");
                var profile=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(current,"content"))) as JsonObject??throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
                if(S(profile,"resourceType")!="StructureDefinition"||S(profile,"type")!="Observation"||S(profile,"url")!=S(pin,"url")||S(profile,"version")!=S(pin,"version")||!urls.Add(S(pin,"url")))throw new ProcessingException("FHIR_VALIDATION_CONTRACT_MODEL_MISMATCH");
            }
            bool Known(JsonNode? p)=>p is JsonValue v&&v.TryGetValue<string>(out var value)&&urls.Contains(value);
            if(series.Any(p=>!Known(p))||series.Count!=urls.Count||series.Select(p=>p!.GetValue<string>()).Distinct(StringComparer.Ordinal).Count()!=series.Count||contract["inpatientProfiles"] is not(null or JsonArray))throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
            if(contract["inpatientProfiles"] is JsonArray inpatient&&(inpatient.Count>20||inpatient.Any(p=>!Known(p))||inpatient.Select(p=>p!.GetValue<string>()).Distinct(StringComparer.Ordinal).Count()!=inpatient.Count))throw new ProcessingException("FHIR_VALIDATION_CONTRACT_INVALID");
            foreach(var p in series){if(!names.Add(p!.GetValue<string>()))throw new ProcessingException("FHIR_VALIDATION_CONTRACT_AMBIGUOUS");}
        }
        return (JsonArray)contracts.DeepClone();
    }

    public static JsonObject Apply(JsonObject resource,JsonObject arguments,JsonArray contracts,IEnumerable<JsonObject> profiles)
    {
        var findings=new JsonArray();var checks=new JsonArray();
        var declared=new HashSet<string>(StringComparer.Ordinal);
        void Profiles(JsonObject obj){foreach(var p in obj["meta"]?["profile"] as JsonArray??[])if(p is JsonValue value)declared.Add(value.GetValue<string>().Split('|')[0]);}
        Profiles(resource);
        if(arguments["profile"] is JsonValue selected)declared.Add(selected.GetValue<string>().Split('|')[0]);
        if(S(resource,"resourceType")=="Bundle")foreach(var entry in (resource["entry"] as JsonArray??[]).OfType<JsonObject>())if(entry["resource"] is JsonObject item)Profiles(item);
        foreach(var contract in contracts.OfType<JsonObject>()){
            var relevantContract=((JsonArray)contract["seriesProfiles"]!).Any(p=>declared.Contains(p!.GetValue<string>()));
            if(!relevantContract)continue;
            if(S(resource,"resourceType")!="Bundle"){
                findings.Add(new JsonObject{["severity"]="error",["code"]="FHIR_CONTEXT_BUNDLE_REQUIRED",["path"]="/",["message"]="This selected profile has a version-bound repeated-observation/context contract. A single Observation cannot demonstrate it.",["expected"]="Bundle containing the measurements, their common Patient and any required inpatient Encounter.",["remediation"]="Submit the complete synthetic Bundle for validation; do not omit references or count base resource acceptance as design compliance."});continue;
            }
            var args=(JsonObject)contract.DeepClone();args.Remove("models");args["content"]=resource.DeepClone();
            var checkedGroup=FhirGroupValidation.Check(resource,args,profiles);checks.Add(checkedGroup.DeepClone());
            foreach(var finding in (JsonArray)checkedGroup["findings"]!)findings.Add(finding!.DeepClone());
        }
        var relevant=checks.Count>0||findings.Count>0;
        return new JsonObject{["applicable"]=relevant,["valid"]=relevant?JsonValue.Create(findings.Count==0):null,["findings"]=findings,["checks"]=checks,["clinicalApproval"]=false,["scope"]=relevant?"Automatically applied exact project group contracts, separate from native resource conformance.":"No matching group contract claimed; this does not establish cross-resource clinical completeness."};
    }
}
