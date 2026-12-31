using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
static class GovernanceManifestTests
{
 public static async Task Run(string root,Action<bool,string> check){
  var repository=new SnapshotRepository(Path.Combine(root,"governance-manifest"));repository.Create("bundle","Synthetic bundle","");
  repository.Create("independent","Independent synthetic project","");
  Task<JsonObject> same;using(var lease=repository.MutationLease("bundle")){
   var other=Task.Run(()=>repository.Save("independent","templates/test.oet","independent",new JsonObject(),null));
   check(other.Wait(TimeSpan.FromSeconds(2)),"qualification lease does not block unrelated project writes");
   same=Task.Run(()=>repository.Save("bundle","templates/lease.oet","same project",new JsonObject(),null));
   await Task.Delay(50);check(!same.IsCompleted,"same-project writer waits for qualification lease");
  }
  await same;
  var a=repository.Save("bundle","templates/test.oet","not yet valid",new JsonObject(),null);
  var d=repository.Save("bundle","archetypes/dependency.adl","dependency A",new JsonObject(),null);
  var actor=new ModellingIdentity("bundle-author","shared",true,[],false,["modeller"]);using var engine=new StandardsGateway();var service=new ReviewGovernance(repository,actor,engine);
  var args=new JsonObject{["project"]="bundle",["path"]=a["path"]!.DeepClone(),["modelRevision"]=a["revision"]!.DeepClone(),["comment"]="Synthetic bundle registration"};
  var first=await service.Execute("governance_prepare",args,CancellationToken.None);check(first["current_bundle"]?.GetValue<bool>()==true,"new manifest binds current stored bundle");
  repository.Save("bundle","archetypes/dependency.adl","dependency B",new JsonObject(),d["revision"]!.GetValue<string>());
  using var ledger=new AuditLedger();var stale=service.View(ledger,first["subject"]!.GetValue<string>());check(stale["current_source"]?.GetValue<bool>()==true&&stale["current_bundle"]?.GetValue<bool>()==false,"same source with changed dependency becomes stale");
  try{await service.Execute("governance_request_review",new JsonObject{["subject"]=first["subject"]!.DeepClone(),["expectedSequence"]=first["sequence"]!.DeepClone(),["comment"]="Must reject stale bundle"},CancellationToken.None);throw new Exception("stale bundle accepted");}catch(ProcessingException e){check(e.Code=="GOVERNANCE_BUNDLE_CHANGED","stale bundle cannot advance review");}
  var endpoint=Environment.GetEnvironmentVariable("OPENEHR_ENGINE_URL");var pin=Environment.GetEnvironmentVariable("GOVERNANCE_NATIVE_TOOLCHAIN_IDENTITY");
  var currentManifest=GovernanceQualification.Digest(GovernanceQualification.Manifest(repository,"bundle","openEHR"));
  try{
   Environment.SetEnvironmentVariable("OPENEHR_ENGINE_URL","https://engine.example.invalid/changed");
   check(GovernanceQualification.Digest(GovernanceQualification.Manifest(repository,"bundle","openEHR"))!=currentManifest,"native engine endpoint/configuration changes invalidate existing manifests");
   Environment.SetEnvironmentVariable("OPENEHR_ENGINE_URL",endpoint);Environment.SetEnvironmentVariable("GOVERNANCE_NATIVE_TOOLCHAIN_IDENTITY","UNIT_FIXTURE changed operator deployment pin");
   check(GovernanceQualification.Digest(GovernanceQualification.Manifest(repository,"bundle","openEHR"))!=currentManifest,"operator toolchain deployment pin changes invalidate existing manifests");
  }finally{Environment.SetEnvironmentVariable("OPENEHR_ENGINE_URL",endpoint);Environment.SetEnvironmentVariable("GOVERNANCE_NATIVE_TOOLCHAIN_IDENTITY",pin);}
  var second=await service.Execute("governance_prepare",args,CancellationToken.None);check(second["subject"]!.GetValue<string>()!=first["subject"]!.GetValue<string>(),"same source new dependencies has distinct registration identity");
  check(service.View(ledger,first["subject"]!.GetValue<string>())["sequence"]?.GetValue<int>()==1,"denied stale request leaves decisions unchanged");
 }
}
