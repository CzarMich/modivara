using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Modeller.Core;

namespace Modeller.Application;

/// <summary>Exact requirement references and protected reviewer decisions, never model-supplied success flags.</summary>
public static class GovernanceAssessment
{
    private static string S(JsonObject o,string key)=>KnowledgeCorpus.Text(o,key,"");
    public static string ContractPath(string standard)=>standard=="FHIR"?"fhir/requirements/qualification.json":"requirements/qualification.json";

    public static JsonObject Contract(SnapshotRepository repository,JsonObject source)
    {
        var standard=KnowledgeCorpus.Text(source,"standard","openEHR");
        var file=repository.Artifact(S(source,"project"),ContractPath(standard));
        var contract=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(file,"content"))) as JsonObject??throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
        Data.Keys(contract,"schema","requirements");
        if(contract["schema"]?.GetValue<int>()!=1||contract["requirements"] is not JsonArray{Count:>0 and <=500} requirements)throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
        var ids=new HashSet<string>(StringComparer.Ordinal);
        foreach(var n in requirements){
            var requirement=n as JsonObject??throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
            Data.Keys(requirement,"id","text","anchors");
            if(!Regex.IsMatch(S(requirement,"id"),"^[A-Za-z][A-Za-z0-9_.:-]{0,99}$")||!ids.Add(S(requirement,"id"))||string.IsNullOrWhiteSpace(S(requirement,"text"))||S(requirement,"text").Length>8000||requirement["anchors"] is not JsonArray{Count:>0 and <=50} anchors)throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
            foreach(var a in anchors){
                var anchor=a as JsonObject??throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
                Data.Keys(anchor,"path","revision","sha256","kind","value");
                SnapshotRepository.ArtifactPath(Data.Required(anchor,"path"));
                if(string.IsNullOrWhiteSpace(S(anchor,"revision"))||!Regex.IsMatch(S(anchor,"sha256"),"^[a-f0-9]{64}$")||S(anchor,"kind") is not("json_pointer" or "xml_location" or "openehr_path")||!S(anchor,"value").StartsWith('/')||S(anchor,"value").Length>2000)throw new ProcessingException("GOVERNANCE_REQUIREMENTS_INVALID");
            }
        }
        return contract;
    }

    public static JsonObject Confirm(JsonObject assessment,JsonObject view,SnapshotRepository repository)
    {
        Data.Keys(assessment,"manifestHash","requirements","terminologyRationale");
        if(S(assessment,"manifestHash")!=S(view,"manifest_sha256")||string.IsNullOrWhiteSpace(S(assessment,"terminologyRationale"))||S(assessment,"terminologyRationale").Length>4000)throw new ProcessingException("GOVERNANCE_ASSESSMENT_MANIFEST_REQUIRED");
        var contract=Contract(repository,(JsonObject)view["source"]!);
        var expected=((JsonArray)contract["requirements"]!).OfType<JsonObject>().Select(r=>S(r,"id")).ToHashSet(StringComparer.Ordinal);
        if(assessment["requirements"] is not JsonArray reviewed||reviewed.Count!=expected.Count)throw new ProcessingException("GOVERNANCE_ASSESSMENT_REQUIREMENTS_REQUIRED");
        foreach(var n in reviewed){
            var row=n as JsonObject??throw new ProcessingException("GOVERNANCE_ASSESSMENT_REQUIREMENTS_REQUIRED");
            Data.Keys(row,"id","decision","rationale");
            if(!expected.Remove(S(row,"id"))||S(row,"decision") is not("satisfied" or "not_satisfied")||string.IsNullOrWhiteSpace(S(row,"rationale"))||S(row,"rationale").Length>4000)throw new ProcessingException("GOVERNANCE_ASSESSMENT_REQUIREMENTS_REQUIRED");
        }
        return (JsonObject)assessment.DeepClone();
    }

    public static async Task<JsonObject> Evaluate(SnapshotRepository repository,JsonObject source,JsonObject? view,StandardsGateway gateway,CancellationToken cancellation)
    {
        var checks=new JsonArray();var references=new JsonArray();JsonObject? contract=null;
        void Check(string name,bool valid,string reason)=>checks.Add(new JsonObject{["name"]=name,["status"]=valid?"PASS":"INCOMPLETE",["reason"]=reason});
        try{contract=Contract(repository,source);}catch(ProcessingException e){Check("requirements_traceability",false,e.Code);}
        var all=contract is not null;
        if(contract is not null){
            foreach(var requirement in ((JsonArray)contract["requirements"]!).OfType<JsonObject>())foreach(var pin in ((JsonArray)requirement["anchors"]!).OfType<JsonObject>()){
                var ok=false;string reason;
                try{
                    var artifact=repository.Artifact(S(source,"project"),S(pin,"path"));
                    if(S(artifact,"revision")!=S(pin,"revision")||S(artifact,"sha256")!=S(pin,"sha256")||Data.Hash(S(artifact,"content"))!=S(pin,"sha256"))throw new ProcessingException("GOVERNANCE_REQUIREMENT_ANCHOR_STALE");
                    var value=S(pin,"value");
                    switch(S(pin,"kind")){
                        case "json_pointer":
                            JsonNode? node=Data.ParseStrict(System.Text.Encoding.UTF8.GetBytes(S(artifact,"content")));ok=true;
                            foreach(var segment in value.Split('/').Skip(1)){
                                var key=segment.Replace("~1","/",StringComparison.Ordinal).Replace("~0","~",StringComparison.Ordinal);
                                if(node is JsonObject obj&&obj.TryGetPropertyValue(key,out var child))node=child;
                                else if(node is JsonArray array&&Regex.IsMatch(key,"^(0|[1-9][0-9]*)$")&&int.TryParse(key,out var index)&&index<array.Count)node=array[index];
                                else{ok=false;break;}
                            }
                            break;
                        case "xml_location":
                            if(!Regex.IsMatch(value,"^/1(?:/[1-9][0-9]*)*$"))throw new ProcessingException("GOVERNANCE_REQUIREMENT_ANCHOR_INVALID");
                            XElement? element=Imports.Xml(S(artifact,"content")).Root;
                            foreach(var part in value.Split('/').Skip(2))element=int.TryParse(part,out var index)?element?.Elements().Skip(index-1).FirstOrDefault():null;
                            ok=element is not null;break;
                        case "openehr_path":
                            var inspected=await gateway.Native(S(pin,"path").EndsWith(".opt",StringComparison.Ordinal)?"inspect/opt":"inspect/archetype",S(artifact,"content"),null,cancellation);
                            ok=(inspected["inspection"]?["paths"] as JsonArray??[]).OfType<JsonObject>().Any(p=>S(p,"path")==value);break;
                    }
                    reason=ok?"Exact current source reference and anchor resolved; semantic satisfaction requires the protected reviewer assessment.":"GOVERNANCE_REQUIREMENT_ANCHOR_NOT_FOUND";
                }catch(ProcessingException e){reason=e.Code;}
                all&=ok;references.Add(new JsonObject{["requirement"]=S(requirement,"id"),["anchor"]=pin.DeepClone(),["valid"]=ok,["reason"]=reason});
            }
            Check("requirements_traceability",all,"All declared requirements need current exact references and resolvable anchors; presence alone is not clinical adequacy.");
        }
        JsonObject? review=null;
        if(view is not null&&S(view,"state")=="REVIEWED"){
            var events=(view["events"] as JsonArray??[]).OfType<JsonObject>();
            review=events.LastOrDefault(e=>S(e,"type")=="TRANSITION");
            if(review is not null&&(S(review,"new_state")!="REVIEWED"||review["actor"]?["human"]?.GetValue<bool>()!=true||review["actor"]?["id"]?.GetValue<string>()==S(view,"author")))review=null;
        }
        var accepted=false;
        if(review?["assessment"] is JsonObject assessment&&contract is not null&&view is not null){
            try{Confirm(assessment,view,repository);accepted=((JsonArray)assessment["requirements"]!).OfType<JsonObject>().All(r=>S(r,"decision")=="satisfied");}catch(ProcessingException){}
        }
        Check("independent_semantic_review",accepted,"Requires an authenticated independent review of every requirement and terminology rationale bound to this exact manifest. Model-authored coverage flags are insufficient.");
        return new JsonObject{["steps"]=checks,["references"]=references,["review_event_hash"]=accepted?review?["hash"]?.DeepClone():null,["review_actor"]=accepted?review?["actor"]?.DeepClone():null,["semantic_assessment"]=accepted?"INDEPENDENT_REVIEW_RECORDED":"NOT_ASSESSED"};
    }
}
