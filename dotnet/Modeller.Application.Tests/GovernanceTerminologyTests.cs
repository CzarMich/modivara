using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;

static class GovernanceTerminologyTests
{
    public static async Task Run(string root,Action<bool,string> check)
    {
        var repository=new SnapshotRepository(Path.Combine(root,"term-qualification"));repository.Create("study","Synthetic terminology checks","");
        var actor=new ModellingIdentity("unit-author","shared",true,[],false,["modeller"]);
        using var remote=new RemoteDefinitions();
        var service=new TerminologyWorkspace(repository,actor,remote,"fhir/terminology/catalogue/");
        async Task Save(JsonObject resource)=>await service.Execute("terminology_catalogue_save",new JsonObject{["project"]="study",["record"]=resource},CancellationToken.None);
        const string system="urn:local:qualification-code";const string set="urn:local:qualification-set";
        await Save(new JsonObject{["kind"]="code_system",["canonical"]=system,["version"]="1",["name"]="Synthetic codes",["source"]="local",["provenance"]=new JsonObject{["source"]="UNIT_FIXTURE"},["concepts"]=new JsonArray(new JsonObject{["code"]="A",["display"]="A"},new JsonObject{["code"]="B",["display"]="B"})});
        await Save(new JsonObject{["kind"]="value_set",["canonical"]=set,["version"]="1",["name"]="Synthetic required set",["source"]="local",["provenance"]=new JsonObject{["source"]="UNIT_FIXTURE"},["concepts"]=new JsonArray(new JsonObject{["system"]=system,["version"]="1",["code"]="A",["display"]="A"})});
        var source=new JsonObject{["project"]="study",["standard"]="FHIR"};
        JsonObject Model(string code,string version="1")=>new(){["path"]="fhir/profile.json",["content"]=new JsonObject{["resourceType"]="StructureDefinition",["differential"]=new JsonObject{["element"]=new JsonArray(new JsonObject{["path"]="Observation.code",["binding"]=new JsonObject{["strength"]="required",["valueSet"]=set+"|1"},["fixedCoding"]=new JsonObject{["system"]=system,["version"]=version,["code"]=code}})}}.ToJsonString()};
        async Task<JsonObject> Evaluate(string code,string version="1")=>await GovernanceTerminology.Evaluate(repository,source,[Model(code,version)],actor,remote,CancellationToken.None);
        check((await Evaluate("A"))["status"]!.GetValue<string>()=="PASS","exact local code and required ValueSet membership qualify together");
        var outside=await Evaluate("B");
        check(outside["status"]!.GetValue<string>()=="INCOMPLETE"&&outside["unresolved"]!.ToJsonString().Contains("GOVERNANCE_CODE_OUTSIDE_REQUIRED_VALUESET",StringComparison.Ordinal),"valid system code outside required set is not qualified");
        check((await Evaluate("unknown"))["status"]!.GetValue<string>()=="INCOMPLETE","unknown system code cannot qualify");
        check((await Evaluate("A",""))["status"]!.GetValue<string>()=="INCOMPLETE","missing code edition without an exact lock cannot qualify");
        check((await Evaluate("A","2"))["status"]!.GetValue<string>()=="INCOMPLETE","unavailable code edition cannot qualify");
    }
}
