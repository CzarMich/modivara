using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
static class FhirRevisionIdentityTests
{
    public static void Run(Action<bool,string> check,string root)
    {
        var repository=new SnapshotRepository(Path.Combine(root,"fhir-revision-identity"));
        repository.Create("project","Synthetic project","");
        const string path="fhir/authored/profile.json";
        const string body="""{"resourceType":"StructureDefinition","id":"stable-profile","url":"https://example.org/StructureDefinition/stable-profile"}""";
        var metadata=new JsonObject{["standard"]="FHIR",["representation"]="authored",["clinicalApproval"]=false};
        var first=FhirRevisionIdentity.Metadata(repository,"tenant","project",path,body,metadata);
        var saved=repository.Save("project",path,body,first,null);
        var uuid=first["revisionUuid"]!.GetValue<string>();
        check(Guid.TryParse(uuid,out _),"FHIR technical revisions have UUIDs");
        var same=FhirRevisionIdentity.Metadata(repository,"tenant","project",path,body,metadata);
        check(JsonNode.DeepEquals(same,first),"unchanged FHIR save retains revision UUID");
        var changedBody=JsonNode.Parse(body)!;changedBody["status"]="draft";var edited=changedBody.ToJsonString();
        var changed=FhirRevisionIdentity.Metadata(repository,"tenant","project",path,edited,metadata);
        check(changed["revisionUuid"]!.GetValue<string>()!=uuid && changed["previousRevisionUuid"]!.GetValue<string>()==uuid,"changed FHIR draft allocates a fresh linked UUID");
        repository.Save("project",path,edited,changed,saved["revision"]!.GetValue<string>());
        var reopened=new SnapshotRepository(Path.Combine(root,"fhir-revision-identity"));
        check(JsonNode.DeepEquals(FhirRevisionIdentity.Metadata(reopened,"tenant","project",path,edited,metadata),changed),"FHIR revision UUID survives repository restart");
        check(reopened.Artifact("project",path)["content"]!.GetValue<string>()==edited,"UUID metadata never rewrites FHIR logical identity");
        var changedMetadata=(JsonObject)metadata.DeepClone();changedMetadata["reviewNote"]="updated";
        check(FhirRevisionIdentity.Metadata(reopened,"tenant","project",path,edited,changedMetadata)["revisionUuid"]!.GetValue<string>()!=changed["revisionUuid"]!.GetValue<string>(),"metadata edit creates a fresh revision UUID");
        try{DraftUuids.Record(uuid,body,"another-artifact");check(false,"UUID cannot be rebound");}catch(ProcessingException e){check(e.Code=="DRAFT_UUID_REUSED","UUID reservations reject a different artifact");}
    }
}
