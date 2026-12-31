using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;

static class GovernanceAssessmentTests
{
    public static async Task Run(string root,Action<bool,string> check)
    {
        var required=JsonNode.Parse("""{"binding":{"strength":"required","valueSet":"urn:local:set|1"},"fixedCodeableConcept":{"coding":[{"system":"urn:local:code","version":"1","code":"A"},{"system":"urn:local:code","version":"1","code":"B"}]}}""");
        var bindings=GovernanceTerminology.RequiredBindings(required);
        check(bindings.Count==1&&((JsonArray)bindings[0]!["codings"]!).Count==2,"required CodeableConcept membership preserves alternative supplied codings");
        required!["binding"]!["strength"]="preferred";
        check(GovernanceTerminology.RequiredBindings(required).Count==0,"preferred binding is not treated as an absolute exclusion");
        var separateChecks=new JsonArray(new JsonObject{["name"]="native_validation:fixture",["status"]="PASS"},new JsonObject{["name"]="group_instance_inventory",["status"]="INCOMPLETE"});
        check(GovernanceQualification.NativeChecksPassed(separateChecks),"missing group design evidence does not falsify actual native success");
        separateChecks[0]!["status"]="FAIL";separateChecks[1]!["status"]="PASS";
        check(!GovernanceQualification.NativeChecksPassed(separateChecks),"passing group design checks cannot hide a native validation failure");
        check(!GovernanceQualification.NativeChecksPassed(new JsonArray(new JsonObject{["name"]="group_instance_inventory",["status"]="PASS"})),"group evidence alone does not establish native execution");
        var repo=new SnapshotRepository(Path.Combine(root,"assessment"));repo.Create("study","Synthetic requirement evidence","");
        var artifact=repo.Save("study","templates/test.json","{\"element\":{\"min\":1}}",new JsonObject(),null);
        var source=new JsonObject{["project"]="study",["path"]=artifact["path"]!.DeepClone(),["revision"]=artifact["revision"]!.DeepClone(),["sha256"]=artifact["sha256"]!.DeepClone()};
        var contract=new JsonObject{["schema"]=1,["requirements"]=new JsonArray(new JsonObject{["id"]="R1",["text"]="WORKFLOW_TEST exact declared requirement",["anchors"]=new JsonArray(new JsonObject{["path"]=artifact["path"]!.DeepClone(),["revision"]=artifact["revision"]!.DeepClone(),["sha256"]=artifact["sha256"]!.DeepClone(),["kind"]="json_pointer",["value"]="/element/min"})})};
        repo.Save("study",GovernanceAssessment.ContractPath("openEHR"),contract.ToJsonString(),new JsonObject(),null);
        using var engine=new StandardsGateway();
        var result=await GovernanceAssessment.Evaluate(repo,source,null,engine,CancellationToken.None);
        check(result["steps"]![0]!["status"]!.GetValue<string>()=="PASS"&&result["semantic_assessment"]!.GetValue<string>()=="NOT_ASSESSED","exact requirement anchors do not invent semantic assessment");
        var assessment=new JsonObject{["manifestHash"]=new string('a',64),["terminologyRationale"]="WORKFLOW_TEST no external terminology in this synthetic constraint",["requirements"]=new JsonArray(new JsonObject{["id"]="R1",["decision"]="satisfied",["rationale"]="WORKFLOW_TEST independent review of the exact anchor"})};
        var view=new JsonObject{["manifest_sha256"]=new string('a',64),["source"]=source.DeepClone(),["author"]="author",["state"]="REVIEWED",["events"]=new JsonArray(new JsonObject{["type"]="TRANSITION",["new_state"]="REVIEWED",["actor"]=new JsonObject{["id"]="reviewer",["human"]=true},["assessment"]=assessment.DeepClone(),["hash"]=new string('b',64)})};
        GovernanceAssessment.Confirm(assessment,view,repo);
        result=await GovernanceAssessment.Evaluate(repo,source,view,engine,CancellationToken.None);
        check(result["semantic_assessment"]!.GetValue<string>()=="INDEPENDENT_REVIEW_RECORDED","protected exact independent review is distinguished from declared coverage");
        view["manifest_sha256"]=new string('c',64);
        result=await GovernanceAssessment.Evaluate(repo,source,view,engine,CancellationToken.None);
        check(result["semantic_assessment"]!.GetValue<string>()=="NOT_ASSESSED","review for a different manifest never qualifies current source");
        repo.Save("study","templates/test.json","{\"element\":{\"min\":0}}",new JsonObject(),artifact["revision"]!.GetValue<string>());
        result=await GovernanceAssessment.Evaluate(repo,source,null,engine,CancellationToken.None);
        check(result["steps"]![0]!["status"]!.GetValue<string>()=="INCOMPLETE","changed referenced requirement source fails exact-anchor freshness");
        foreach(var standard in new[]{"openEHR","FHIR"}){
            var steps=new JsonArray();foreach(var name in new[]{"source_integrity","native_conformance","compiled_outputs","dependencies","repository_policy","requirements_traceability","independent_semantic_review","terminology"})steps.Add(new JsonObject{["name"]=name,["status"]="PASS",["reason"]="UNIT_FIXTURE only; not native integration evidence"});
            var report=new JsonObject{["schema"]=2,["origin"]="SERVER_NATIVE_EXECUTOR",["standard"]=standard,["status"]="PASS",["release_eligible"]=true,["content_sha256"]=new string('a',64),["review_event_hash"]=new string('b',64),["steps"]=steps};
            check(ReviewGovernance.Qualified(report,new string('a',64)),"standard-aware qualification predicate does not require openEHR stage labels for "+standard);
            ((JsonObject)steps[^1]!)["status"]="INCOMPLETE";
            check(!ReviewGovernance.Qualified(report,new string('a',64)),"unqualified terminology cannot obtain eligibility for "+standard);
        }
    }
}
