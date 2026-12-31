using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Explicit cross-resource engineering contract; never an individual-profile or clinical approval assertion.</summary>
public static class FhirGroupValidation
{
    public const string Contract="repeated-observations-v1";
    private static string S(JsonNode? n,string key)=>n?[key]?.GetValue<string>()??"";
    public static JsonObject Check(JsonObject bundle,JsonObject args,IEnumerable<JsonObject> profiles){
        Data.Keys(args,"content","contract","seriesProfiles","inpatientProfiles");
        if(S(args,"contract")!=Contract||S(bundle,"resourceType")!="Bundle"||bundle["entry"] is not JsonArray entries||entries.Count>500)throw new ProcessingException("FHIR_GROUP_CONTRACT_REQUIRED");
        var available=profiles.Select(p=>S(p,"url")).ToHashSet(StringComparer.Ordinal);
        string[] List(string key,bool required){if(args[key] is null&&!required)return [];if(args[key] is not JsonArray a||a.Count is <1 or >20||a.Any(x=>x is not JsonValue))throw new ProcessingException("FHIR_GROUP_PROFILE_REQUIRED");var list=a.Select(x=>x!.GetValue<string>()).ToArray();if(list.Distinct(StringComparer.Ordinal).Count()!=list.Length||list.Any(p=>!available.Contains(p)))throw new ProcessingException("FHIR_GROUP_PROFILE_UNRESOLVED");return list;}
        var series=List("seriesProfiles",true);var inpatient=List("inpatientProfiles",false);if(inpatient.Any(p=>!series.Contains(p,StringComparer.Ordinal)))throw new ProcessingException("FHIR_GROUP_PROFILE_UNRESOLVED");
        var findings=new JsonArray();void Issue(string code,string path)=>findings.Add(new JsonObject{["code"]=code,["path"]=path});
        var index=new Dictionary<string,JsonObject>(StringComparer.Ordinal);
        foreach(var e in entries.OfType<JsonObject>()){var url=S(e,"fullUrl");if(url==""||e["resource"] is not JsonObject resource||!index.TryAdd(url,resource))Issue("GROUP_REFERENCE_IDENTITY_INVALID","/entry");}
        var times=series.ToDictionary(p=>p,_=>new HashSet<DateTimeOffset>(),StringComparer.Ordinal);var subjects=new HashSet<string>(StringComparer.Ordinal);
        foreach(var entry in index){var o=entry.Value;if(S(o,"resourceType")!="Observation")continue;var declared=(o["meta"]?["profile"] as JsonArray??[]).Select(p=>p?.GetValue<string>()??"").Intersect(series,StringComparer.Ordinal).ToArray();if(declared.Length==0)continue;var location=entry.Key;
            var subject=S(o["subject"],"reference");subjects.Add(subject);if(!index.TryGetValue(subject,out var patient)||S(patient,"resourceType")!="Patient")Issue("SUBJECT_REFERENCE_UNRESOLVED_OR_WRONG_TARGET",location+"/subject");
            foreach(var p in declared){var time=S(o,"effectiveDateTime");if(!Regex.IsMatch(time,"^\\d{4}-\\d{2}-\\d{2}T.+(?:Z|[+-]\\d{2}:\\d{2})$")||!DateTimeOffset.TryParse(time,CultureInfo.InvariantCulture,DateTimeStyles.None,out var instant))Issue("MEASUREMENT_TIME_PRECISION_REQUIRED",location+"/effectiveDateTime");else times[p].Add(instant.ToUniversalTime());
                if(!inpatient.Contains(p,StringComparer.Ordinal))continue;var reference=S(o["encounter"],"reference");JsonObject? encounter=null;if(reference.StartsWith('#'))encounter=(o["contained"] as JsonArray??[]).OfType<JsonObject>().FirstOrDefault(r=>S(r,"id")==reference[1..]);else index.TryGetValue(reference,out encounter);
                if(encounter is null||S(encounter,"resourceType")!="Encounter")Issue("ENCOUNTER_REFERENCE_UNRESOLVED_OR_WRONG_TARGET",location+"/encounter");
                else {if(S(encounter["class"],"system")!="http://terminology.hl7.org/CodeSystem/v3-ActCode"||S(encounter["class"],"code")!="IMP")Issue("INPATIENT_CONTEXT_REQUIRED",location+"/encounter/class");if(S(encounter["subject"],"reference")!=subject)Issue("ENCOUNTER_SUBJECT_MISMATCH",location+"/encounter/subject");}
            }
        }
        if(subjects.Count!=1)Issue("COMMON_SUBJECT_REQUIRED","/entry");foreach(var pair in times)if(pair.Value.Count<2)Issue("REPEATED_MEASUREMENT_REQUIRED",pair.Key);
        return new JsonObject{["contract"]=Contract,["groupValid"]=findings.Count==0,["findings"]=findings,["scope"]="Explicit group contract: resolved common Patient, at least two distinct recorded instants per selected Observation profile; resolved IMP Encounter for selected inpatient series. No time window, threshold, treatment rule or inferred clinical suitability.",["clinicalApproval"]=false,["clinicalAssessment"]="NOT_ASSESSED"};
    }
}
