using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
static class NativeGovernanceTests
{
 public static async Task Run(string root,Action<bool,string> check){
  var fh=new SnapshotRepository(Path.Combine(root,"native-governance-fh"));fh.Create("native","Native FHIR fixture","");
  fh.Save("native",FhirWorkspace.ProjectPath,new JsonObject{["name"]="Synthetic",["fhirVersion"]="4.0.1",["canonical"]="https://example.invalid/research",["packageId"]="org.example.research",["version"]="0.1.0",["publisher"]="Synthetic"}.ToJsonString(),new JsonObject(),null);
  var a=fh.Save("native","fhir/profile.json","{\"resourceType\":\"StructureDefinition\"}",new JsonObject(),null);
  var actor=new ModellingIdentity("native-author","shared",true,[],false,["modeller"]);using var engine=new StandardsGateway();
  var service=new ReviewGovernance(st=>st=="FHIR"?fh:throw new ProcessingException("GENERIC_GIT_MUST_NOT_BE_USED"),actor,engine);
  var v=await service.Execute("governance_prepare",new JsonObject{["project"]="native",["path"]=a["path"]!.DeepClone(),["modelRevision"]=a["revision"]!.DeepClone(),["comment"]="Synthetic native registration"},CancellationToken.None);
  check(v["source"]?["standard"]?.GetValue<string>()=="FHIR"&&v["current_source"]?.GetValue<bool>()==true,"native FHIR governance avoids generic Git");
  using var ledger=new AuditLedger();var content=service.View(ledger,v["subject"]!.GetValue<string>(),true);check(content["content"]?.GetValue<string>()==a["content"]?.GetValue<string>(),"governance reads exact native snapshot revision");
  fh.Save("native","fhir/profile.json","{\"resourceType\":\"StructureDefinition\",\"description\":\"changed\"}",new JsonObject(),a["revision"]!.GetValue<string>());
  check(service.View(ledger,v["subject"]!.GetValue<string>())["current_source"]?.GetValue<bool>()==false,"native FHIR edits do not retarget registered revision");
 }
}
