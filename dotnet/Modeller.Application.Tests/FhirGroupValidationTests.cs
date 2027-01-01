using System.Text.Json.Nodes;
using Modeller.Application;
static class FhirGroupValidationTests
{
 public static void Run(Action<bool,string> check){
  const string url="https://example.invalid/research/weight";
  var profiles=new[]{new JsonObject{["url"]=url}};
  var args=new JsonObject{["contract"]=FhirGroupValidation.Contract,["seriesProfiles"]=new JsonArray(url),["inpatientProfiles"]=new JsonArray(url)};
  JsonObject Observation(string time)=>new(){["resourceType"]="Observation",["meta"]=new JsonObject{["profile"]=new JsonArray(url)},["subject"]=new JsonObject{["reference"]="urn:uuid:patient"},["encounter"]=new JsonObject{["reference"]="urn:uuid:encounter"},["effectiveDateTime"]=time};
  var b=new JsonObject{["resourceType"]="Bundle",["entry"]=new JsonArray(new JsonObject{["fullUrl"]="urn:uuid:patient",["resource"]=new JsonObject{["resourceType"]="Patient"}},new JsonObject{["fullUrl"]="urn:uuid:encounter",["resource"]=new JsonObject{["resourceType"]="Encounter",["subject"]=new JsonObject{["reference"]="urn:uuid:patient"},["class"]=new JsonObject{["system"]="http://terminology.hl7.org/CodeSystem/v3-ActCode",["code"]="IMP"}}},new JsonObject{["fullUrl"]="urn:uuid:observation-1",["resource"]=Observation("2026-01-01T10:00:00Z")},new JsonObject{["fullUrl"]="urn:uuid:observation-2",["resource"]=Observation("2026-01-02T10:00:00Z")})};
  check(FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"explicit group same-subject repeated inpatient positive");
  b["entry"]![3]!["resource"]!["effectiveDateTime"]="2026-01-01T11:00:00+01:00";check(!FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"offset-equivalent timestamps do not create a second instant");
  b["entry"]![3]!["resource"]!["effectiveDateTime"]="2026-01-02T10:00:00Z";b["entry"]![1]!["resource"]!["class"]!["code"]="AMB";check(!FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"explicit inpatient group rejects outpatient encounter");
  b["entry"]![1]!["resource"]!["class"]!["code"]="IMP";
  b["entry"]![0]!["resource"]!["id"]="shared";
  b["entry"]![2]!["resource"]!["subject"]!["reference"]="Patient/shared";
  check(FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"relative and fullUrl references resolving to one Patient are equivalent");
  profiles[0]["version"]="1.0";
  b["entry"]![2]!["resource"]!["meta"]!["profile"]=new JsonArray(url+"|1.0");
  check(FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"version-qualified profile references match their exact stored edition");
  b["entry"]![2]!["resource"]!["meta"]!["profile"]=new JsonArray(url+"|2.0");
  check(!FhirGroupValidation.Check(b,args,profiles)["groupValid"]!.GetValue<bool>(),"wrong profile edition is an explicit group error");
  var contract=new JsonObject{["contract"]=FhirGroupValidation.Contract,["seriesProfiles"]=new JsonArray(url),["inpatientProfiles"]=new JsonArray()};
  var applied=FhirValidationContracts.Apply(Observation("2026-01-01T10:00:00Z"),new JsonObject(),new JsonArray(contract),profiles);
  check(applied["valid"]?.GetValue<bool>()==false&&applied["findings"]![0]!["code"]!.GetValue<string>()=="FHIR_CONTEXT_BUNDLE_REQUIRED","ordinary validation reports missing Bundle context for a contracted individual resource");
  b["entry"]![2]!["resource"]!["meta"]!["profile"]=new JsonArray(url+"|1.0");
  applied=FhirValidationContracts.Apply(b,new JsonObject(),new JsonArray(contract.DeepClone()),profiles);
  check(applied["valid"]?.GetValue<bool>()==true,"ordinary group contract accepts resolved repeated measurement context without an inpatient requirement");

 }
}
