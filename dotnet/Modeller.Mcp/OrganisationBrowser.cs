using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
namespace Modeller.Mcp;
internal static class OrganisationBrowser
{
    internal static OrganisationActor Profile(JsonObject claims)
    {
        if(KnowledgeCorpus.Text(claims,"identity_method")!="interactive_oidc")throw new ProcessingException("ORGANISATION_AUTHENTICATION_REQUIRED");
        var roles=claims["platform_roles"] as JsonArray??[];
        if(roles.Count>100||roles.Any(r=>r is not JsonValue||r.GetValue<string>().Length>200))throw new ProcessingException("ORGANISATION_AUTHENTICATION_REQUIRED");
        var ownerRole=ApplicationAuthentication.Env("KEYCLOAK_PLATFORM_OWNER_ROLE","platform-owner");
        var verified=(claims["roles_verified_at"]??claims["session_started"])!.GetValue<long>();
        var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var owner=roles.Any(r=>r!.GetValue<string>()==ownerRole)&&verified>=now-1800&&verified<=now+5;
        return new OrganisationActor(Data.Hash(KnowledgeCorpus.Text(claims,"identity_issuer")+"\n"+KnowledgeCorpus.Text(claims,"sub")),KnowledgeCorpus.Text(claims,"email"),claims["email_verified"]?.GetValue<bool>()==true,KnowledgeCorpus.Text(claims,"display_name"),owner);
    }
    internal static ModellingIdentity Scope(ModellingIdentity actor,JsonObject claims)
    {
        var org=KnowledgeCorpus.Text(claims,"workspace_organisation");
        if(org==""&&claims["workspace_personal"]?.GetValue<bool>()!=true)return actor;
        if(ApplicationAuthentication.Env("ORGANISATIONS_ENABLED")!="true")throw new ProcessingException("ORGANISATIONS_NOT_CONFIGURED");
        if(org==""){
            var profile=Profile(claims);
            new OrganisationDirectory().Execute(profile,"authorise-personal",new JsonObject());
            return actor with { Tenant=Data.Hash("modivara-personal:"+profile.Identity),Organisation="personal",ProjectScopes=[],EnforceProjects=false };
        }
        var membership=new OrganisationDirectory().Execute(Profile(claims),"authorise",new JsonObject{["organisation"]=org});
        var role=KnowledgeCorpus.Text(membership,"role");
        return actor with { Tenant=Data.Hash("modivara-organisation:"+org),Organisation=org,CanWrite=actor.CanWrite&&role!="viewer",ProjectScopes=[],EnforceProjects=false,Roles=role=="viewer"?[]:actor.Roles };
    }
}
