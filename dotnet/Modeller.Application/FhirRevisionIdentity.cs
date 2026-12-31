using System.Text.Json.Nodes;
using Modeller.Core;
namespace Modeller.Application;

/// <summary>Technical revision UUIDs do not replace FHIR logical IDs or canonical URLs.</summary>
public static class FhirRevisionIdentity
{
    private static JsonObject Claims(JsonObject metadata)
    {
        var copy=(JsonObject)metadata.DeepClone();copy.Remove("revisionUuid");copy.Remove("previousRevisionUuid");return copy;
    }
    public static JsonObject Metadata(SnapshotRepository repository,string tenant,string project,string path,string content,JsonObject metadata)
    {
        var claims=Claims(metadata);JsonObject? previous=null;
        try{previous=repository.Artifact(project,path);}catch(ProcessingException e)when(e.Code=="ARTIFACT_NOT_FOUND"){}
        var old=previous?["metadata"] as JsonObject;
        if(old is not null && Guid.TryParse(old["revisionUuid"]?.GetValue<string>(),out _) &&
           previous?["content"]?.GetValue<string>()==content && Data.Canonical(Claims(old))==Data.Canonical(claims))
            return (JsonObject)old.DeepClone();
        var logicalId=Data.Hash(new JsonArray(tenant,project,path).ToJsonString());
        var uid=DraftUuids.Next("fhir:"+logicalId,previous?["sha256"]?.GetValue<string>());
        DraftUuids.Record(uid,content,"fhir:"+logicalId);
        claims["revisionUuid"]=uid;
        if(old?["revisionUuid"] is JsonValue before)claims["previousRevisionUuid"]=before.DeepClone();
        return claims;
    }
}
