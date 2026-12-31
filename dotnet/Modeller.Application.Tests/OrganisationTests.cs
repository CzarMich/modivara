using System.Text.Json.Nodes;
using Modeller.Application;
using Modeller.Core;
internal static class OrganisationTests
{
    public static void Run()
    {
        var path = Path.Combine(Path.GetTempPath(), "modivara-org-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path); var checks = 0;
        void Check(bool ok, string description) { if (!ok) throw new Exception(description); checks++; }
        void Reject(Action work, string code) { try { work(); throw new Exception("Accepted " + code); } catch (ProcessingException e) { Check(e.Code == code, code + " vs " + e.Code); } }
        OrganisationActor Actor(string id, string email, bool owner = false, bool verified = true) => new(Data.Hash(id), email, verified, id, owner);
        OrganisationActor alice = Actor("alice", "alice@hospital.example"), bob = Actor("bob", "bob@hospital.example"), outside = Actor("outside", "outside@partner.example");
        OrganisationActor owner = Actor("owner", "owner@platform.example", true), owner2 = Actor("owner2", "owner2@platform.example", true);
        var dir = new OrganisationDirectory(Path.Combine(path, "organisations.sqlite"));
        JsonObject Call(OrganisationActor actor, string operation, JsonObject? input = null) => dir.Execute(actor, operation, input ?? new());
        JsonObject In(string org) => new() { ["organisation"] = org };
        try
        {
            Reject(() => Call(Actor("noemail", "x@hospital.example", verified: false), "create", new() { ["name"] = "Unauthorised" }), "VERIFIED_EMAIL_REQUIRED");
            var first = Call(alice, "create", new() { ["name"] = "Hospital research" })["organisation"]!.GetValue<string>();
            var second = Call(bob, "create", new() { ["name"] = "Hospital education" })["organisation"]!.GetValue<string>();
            Check(first != second, "same-domain organisations remain distinct");
            Check(((JsonArray)Call(bob, "status")["suggestions"]!).Count == 1, "verified domain suggests but does not grant access");
            Reject(() => Call(bob, "authorise", In(first)), "ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            Call(bob, "request-join", In(first)); Call(bob, "request-join", In(first));
            var org = ((JsonArray)Call(alice, "status")["organisations"]!).OfType<JsonObject>().First(o => o["id"]!.GetValue<string>() == first);
            Check(((JsonArray)org["requests"]!).Count == 1, "join retries do not duplicate requests");
            var request = org["requests"]![0]!["id"]!.GetValue<string>();
            Reject(() => Call(bob, "decide-join", new() { ["organisation"] = first, ["request"] = request, ["approve"] = true, ["role"] = "admin" }), "ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            Call(alice, "decide-join", new() { ["organisation"] = first, ["request"] = request, ["approve"] = true, ["role"] = "contributor" });
            Check(Call(bob, "authorise", new() { ["organisation"] = first, ["write"] = true })["active"]!.GetValue<bool>(), "approved contributor can author");
            Reject(() => Call(bob, "invite", new() { ["organisation"] = first, ["email"] = outside.Email, ["role"] = "admin" }), "ORGANISATION_ROLE_PERMISSION_REQUIRED");
            var invite = Call(alice, "invite", new() { ["organisation"] = first, ["email"] = outside.Email, ["role"] = "viewer" });
            var token = invite["token"]!.GetValue<string>();
            Reject(() => Call(bob, "accept-invitation", new() { ["token"] = token }), "INVITATION_EMAIL_PERMISSION_REQUIRED");
            Reject(() => Call(outside with { EmailVerified = false }, "accept-invitation", new() { ["token"] = token }), "VERIFIED_EMAIL_REQUIRED");
            Call(outside, "accept-invitation", new() { ["token"] = token });
            Reject(() => Call(outside, "accept-invitation", new() { ["token"] = token }), "INVITATION_NOT_FOUND");
            Check(Call(outside, "authorise", In(first))["active"]!.GetValue<bool>(), "email-bound invitation supports another domain");
            Reject(() => Call(outside, "authorise", new() { ["organisation"] = first, ["write"] = true }), "ORGANISATION_ROLE_PERMISSION_REQUIRED");
            Reject(() => Call(alice, "suspend-member", new() { ["organisation"] = first, ["member"] = alice.Identity, ["suspended"] = true }), "LAST_ORGANISATION_ADMIN_REQUIRED");
            Reject(() => Call(alice, "set-role", new() { ["organisation"] = first, ["member"] = alice.Identity, ["role"] = "viewer" }), "LAST_ORGANISATION_ADMIN_REQUIRED");
            Call(alice, "suspend-member", new() { ["organisation"] = first, ["member"] = bob.Identity, ["suspended"] = true });
            Reject(() => Call(bob, "authorise", In(first)), "ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            Check(Call(bob, "authorise", In(second))["active"]!.GetValue<bool>(), "membership suspension preserves another organisation");
            Call(alice, "suspend-member", new() { ["organisation"] = first, ["member"] = bob.Identity, ["suspended"] = false });
            Reject(() => Call(alice, "suspend-organisation", new() { ["organisation"] = first, ["suspended"] = true, ["reason"] = "Owner-only action" }), "PLATFORM_OWNER_PERMISSION_REQUIRED");
            Check(((JsonArray)Call(owner, "status")["organisations"]!).Count == 2, "Keycloak owner sees all organisations");
            Check(((JsonArray)Call(owner2, "status")["organisations"]!).Count == 2, "multiple Keycloak owners work without singleton restrictions");
            Reject(() => Call(owner with { PlatformOwner = false }, "suspend-organisation", new() { ["organisation"] = first, ["suspended"] = true, ["reason"] = "Role revoked" }), "PLATFORM_OWNER_PERMISSION_REQUIRED");
            Call(owner, "suspend-organisation", new() { ["organisation"] = first, ["suspended"] = true, ["reason"] = "Synthetic suspension" });
            Reject(() => Call(alice, "authorise", In(first)), "ORGANISATION_SUSPENDED");
            Reject(() => Call(outside, "authorise", In(first)), "ORGANISATION_SUSPENDED");
            Check(Call(bob, "authorise", In(second))["active"]!.GetValue<bool>(), "organisation suspension does not silently block other same-domain organisations");
            Call(owner2, "suspend-organisation", new() { ["organisation"] = first, ["suspended"] = false, ["reason"] = "Synthetic reinstatement" });
            Call(owner, "block-domain", new() { ["domain"] = "hospital.example", ["suspended"] = true, ["reason"] = "Explicit domain restriction" });
            Reject(() => Call(bob, "authorise", In(second)), "EMAIL_DOMAIN_SUSPENDED");
            Reject(() => Call(alice, "create", new() { ["name"] = "Bypass attempt" }), "EMAIL_DOMAIN_SUSPENDED");
            Check(Call(outside, "authorise", In(first))["active"]!.GetValue<bool>(), "domain restriction follows user identity without blocking unrelated invitees");
            Call(owner, "block-domain", new() { ["domain"] = "hospital.example", ["suspended"] = false, ["reason"] = "Restriction lifted" });
            Check(Call(alice, "authorise", In(first))["active"]!.GetValue<bool>(), "reinstatement preserves membership");
            var resumed = new OrganisationDirectory(Path.Combine(path, "organisations.sqlite"));
            Check(((JsonArray)resumed.Execute(owner, "status", new())["organisations"]!).Count == 2, "restart preserves exact directory");
            var prior=new[]{"CKM_SOURCES","CKM_AUTH","CKM_ACCESS","FHIR_CONNECTIONS_FILE"}.ToDictionary(k=>k,Environment.GetEnvironmentVariable);
            try{
                var tenantA=new string('a',64);
                Environment.SetEnvironmentVariable("CKM_SOURCES","{\"default\":\"https://ckm.openehr.org/ckm/rest/\",\"private\":\"https://ckm.private.invalid/rest/\"}");
                Environment.SetEnvironmentVariable("CKM_AUTH","{\"private\":{\"method\":\"bearer\",\"secret_file\":\"/nonexistent/synthetic-secret\"}}");
                Environment.SetEnvironmentVariable("CKM_ACCESS",new JsonObject{["private"]=new JsonObject{["allowedTenants"]=new JsonArray(tenantA)}}.ToJsonString());
                var connections=Path.Combine(path,"private-fhir-connections.json");
                File.WriteAllText(connections,new JsonObject{["private"]=new JsonObject{["type"]="ig",["name"]="Synthetic private repository",["baseUrl"]="https://ig.private.invalid",["credentialFile"]="/nonexistent/synthetic-secret",["allowedTenants"]=new JsonArray(tenantA)}}.ToJsonString());
                Environment.SetEnvironmentVariable("FHIR_CONNECTIONS_FILE",connections);
                var permitted=new ModellingIdentity("synthetic-a",tenantA,true,[],Organisation:"organisation-a");
                using var permittedRemote=new RemoteDefinitions(permitted);
                using var deniedRemote=new RemoteDefinitions(permitted with {Id="synthetic-b",Tenant=new string('b',64),Organisation="organisation-b"});
                using var personalRemote=new RemoteDefinitions(permitted with {Tenant=new string('c',64),Organisation="personal"});
                using var legacyRemote=new RemoteDefinitions();
                Check(permittedRemote.Connections().Count==1&&deniedRemote.Connections().Count==0&&personalRemote.Connections().Count==0,"deployment FHIR connections require exact workspace grants");
                Check(legacyRemote.Connections().Count==1,"operator service access retains configured profiles");
                Reject(()=>deniedRemote.Connection("private","get",new(),default).GetAwaiter().GetResult(),"FHIR_CONNECTION_NOT_FOUND");
                Check(permittedRemote.Connection("private","get",new(),default).GetAwaiter().GetResult()["id"]!.GetValue<string>()=="private","authorised FHIR profile metadata remains available");
                var permittedCkm=permittedRemote.Ckm("ckm_sources",new(),default).GetAwaiter().GetResult();
                var deniedCkm=deniedRemote.Ckm("ckm_sources",new(),default).GetAwaiter().GetResult();
                Check(permittedCkm["sources"]!["private"] is not null&&deniedCkm["sources"]!["private"] is null,"private CKM profiles do not cross workspace boundaries");
                Check(deniedCkm["sources"]!["default"] is not null,"standard public CKM remains available");
                Reject(()=>deniedRemote.Ckm("ckm_archetype_get",new JsonObject{["ckm"]="private",["identifier"]="123"},default).GetAwaiter().GetResult(),"CKM_SOURCE_NOT_FOUND");
                Check(personalRemote.Ckm("ckm_sources",new(),default).GetAwaiter().GetResult()["sources"]!["private"] is null,"personal workspaces do not inherit private CKM profiles");
            }finally{foreach(var (key,value) in prior)Environment.SetEnvironmentVariable(key,value);}
            var sent=new List<JsonObject>();
            dir.DrainNotifications((notice,stop)=>{sent.Add((JsonObject)notice.DeepClone());return Task.CompletedTask;},default).GetAwaiter().GetResult();
            Check(sent.Count==1&&sent[0]["recipient"]!.GetValue<string>()==alice.Email,"join notification targets the organisation administrator");
            dir.DrainNotifications((notice,stop)=>{sent.Add(notice);return Task.CompletedTask;},default).GetAwaiter().GetResult();
            Check(sent.Count==1,"acknowledged notification is not sent again");
            var authority=new OrganisationDirectory(Path.Combine(path,"invitation-authority.sqlite"));
            var managed=authority.Execute(alice,"create",new JsonObject{["name"]="Invitation authority fixture"})["organisation"]!.GetValue<string>();
            authority.Execute(bob,"request-join",new JsonObject{["organisation"]=managed});
            var pending=authority.Execute(alice,"status",new JsonObject())["organisations"]![0]!["requests"]![0]!["id"]!.GetValue<string>();
            authority.Execute(alice,"decide-join",new JsonObject{["organisation"]=managed,["request"]=pending,["approve"]=true,["role"]="admin"});
            var delegated=authority.Execute(bob,"invite",new JsonObject{["organisation"]=managed,["email"]=outside.Email,["role"]="admin"});
            authority.Execute(alice,"suspend-member",new JsonObject{["organisation"]=managed,["member"]=bob.Identity,["suspended"]=true});
            Reject(()=>authority.Execute(outside,"accept-invitation",new JsonObject{["token"]=delegated["token"]!.GetValue<string>()}),"INVITATION_ISSUER_PERMISSION_REQUIRED");
            using var db = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=" + Path.Combine(path, "organisations.sqlite")); db.Open();
            using var cmd = db.CreateCommand(); cmd.CommandText = "SELECT COUNT(*) FROM organisation_audit"; Check(Convert.ToInt32(cmd.ExecuteScalar()) >= 12, "mutations audited durably");
            cmd.CommandText = "SELECT COUNT(*) FROM organisation_audit WHERE operation='decide-join' AND json_extract(details,'$.role')='contributor'";
            Check(Convert.ToInt32(cmd.ExecuteScalar())==1,"membership decision audit retains its exact assigned role");
            cmd.CommandText = "SELECT COUNT(*) FROM organisation_state WHERE body LIKE '%' || $token || '%'"; cmd.Parameters.AddWithValue("$token", token); Check(Convert.ToInt32(cmd.ExecuteScalar()) == 0, "invitation bearer token never stored as plaintext");
            var personalMail=new OrganisationDirectory(Path.Combine(path,"personal-mail.sqlite"));
            var gmailCreator=Actor("gmail-creator","creator@gmail.com");var gmailPeer=Actor("gmail-peer","peer@gmail.com");
            var gmailOrg=personalMail.Execute(gmailCreator,"create",new(){["name"]="Invitation-only team"})["organisation"]!.GetValue<string>();
            var gmailStatus=personalMail.Execute(gmailCreator,"status",new());
            Check(gmailStatus["personalEmailDomain"]!.GetValue<bool>()&&!gmailStatus["organisations"]![0]!["domainMatching"]!.GetValue<bool>(),"personal mailbox domains are classified as invitation only");
            Check(personalMail.Execute(gmailPeer,"status",new())["suggestions"]!.AsArray().Count==0,"another Gmail account receives no organisation suggestion");
            Reject(()=>personalMail.Execute(gmailPeer,"request-join",new(){["organisation"]=gmailOrg}),"ORGANISATION_INVITATION_REQUIRED");
            Reject(()=>personalMail.Execute(gmailPeer,"authorise",new(){["organisation"]=gmailOrg}),"ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            var gmailInvite=personalMail.Execute(gmailCreator,"invite",new(){["organisation"]=gmailOrg,["email"]=gmailPeer.Email,["role"]="contributor"});
            personalMail.Execute(gmailPeer,"accept-invitation",new(){["token"]=gmailInvite["token"]!.DeepClone()});
            Check(personalMail.Execute(gmailPeer,"authorise",new(){["organisation"]=gmailOrg})["active"]!.GetValue<bool>(),"a named verified Gmail invitation still grants intended membership");
            var onboarding=new OrganisationDirectory(Path.Combine(path,"onboarding.sqlite"));
            var invitationInput=new JsonObject{["name"]="Invited partner",["email"]=outside.Email};
            Reject(()=>onboarding.Execute(alice,"invite-organisation",invitationInput),"PLATFORM_OWNER_PERMISSION_REQUIRED");
            var onboardingInvite=onboarding.Execute(owner,"invite-organisation",invitationInput);
            var onboardingToken=onboardingInvite["token"]!.GetValue<string>();
            Check(onboarding.Execute(owner,"status",new())["organisations"]!.AsArray().Count==0,"invitation does not create an organisation or owner membership");
            var directoryView=onboarding.Execute(owner2,"status",new());
            Check(directoryView["organisationInvitations"]![0]!["status"]!.GetValue<string>()=="pending"&&!directoryView.ToJsonString().Contains(onboardingToken),"owners see invitation metadata without bearer tokens");
            Check(onboarding.Execute(alice,"status",new())["organisationInvitations"] is null,"ordinary accounts cannot list platform invitations");
            Reject(()=>onboarding.Execute(owner,"invite-organisation",invitationInput),"ORGANISATION_INVITATION_PENDING");
            Reject(()=>onboarding.Execute(alice,"accept-invitation",new(){["token"]=onboardingToken}),"INVITATION_EMAIL_PERMISSION_REQUIRED");
            Reject(()=>onboarding.Execute(outside with{EmailVerified=false},"accept-invitation",new(){["token"]=onboardingToken}),"VERIFIED_EMAIL_REQUIRED");
            var accepted=onboarding.Execute(outside,"accept-invitation",new(){["token"]=onboardingToken});
            var onboarded=accepted["organisation"]!.GetValue<string>();
            Check(accepted["organisations"]![0]!["membership"]!["role"]!.GetValue<string>()=="admin","verified invitee becomes first organisation administrator");
            Check(onboarding.Execute(outside,"authorise",new(){["organisation"]=onboarded,["admin"]=true})["active"]!.GetValue<bool>(),"new admin can manage the team");
            Reject(()=>onboarding.Execute(owner,"authorise",new(){["organisation"]=onboarded}),"ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            Reject(()=>onboarding.Execute(owner2,"authorise",new(){["organisation"]=onboarded}),"ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
            onboarding.Execute(owner2,"suspend-organisation",new(){["organisation"]=onboarded,["suspended"]=true,["reason"]="Synthetic suspension"});
            Reject(()=>onboarding.Execute(outside,"authorise",new(){["organisation"]=onboarded}),"ORGANISATION_SUSPENDED");
            Reject(()=>onboarding.Execute(outside,"accept-invitation",new(){["token"]=onboardingToken}),"INVITATION_NOT_FOUND");
            var revoked=onboarding.Execute(owner,"invite-organisation",new(){["name"]="Revoked partner",["email"]=outside.Email});
            Reject(()=>onboarding.Execute(alice,"revoke-organisation-invitation",new(){["invitation"]=revoked["invitation"]!.DeepClone()}),"PLATFORM_OWNER_PERMISSION_REQUIRED");
            onboarding.Execute(owner2,"revoke-organisation-invitation",new(){["invitation"]=revoked["invitation"]!.DeepClone()});
            Reject(()=>onboarding.Execute(outside,"accept-invitation",new(){["token"]=revoked["token"]!.DeepClone()}),"INVITATION_NOT_FOUND");
            var expiring=onboarding.Execute(owner,"invite-organisation",new(){["name"]="Expired partner",["email"]=outside.Email});
            using(var expiryDb=new Microsoft.Data.Sqlite.SqliteConnection("Data Source="+Path.Combine(path,"onboarding.sqlite"))){
                expiryDb.Open();using var readExpiry=expiryDb.CreateCommand();readExpiry.CommandText="SELECT body FROM organisation_state WHERE id=1";
                var expiryState=JsonNode.Parse((string)readExpiry.ExecuteScalar()!)!.AsObject();
                expiryState["invitations"]!.AsArray().OfType<JsonObject>().First(i=>i["id"]!.GetValue<string>()==expiring["invitation"]!.GetValue<string>())["expires"]=0;
                using var writeExpiry=expiryDb.CreateCommand();writeExpiry.CommandText="UPDATE organisation_state SET body=$body WHERE id=1";writeExpiry.Parameters.AddWithValue("$body",expiryState.ToJsonString());writeExpiry.ExecuteNonQuery();
            }
            Reject(()=>onboarding.Execute(outside,"accept-invitation",new(){["token"]=expiring["token"]!.DeepClone()}),"INVITATION_NOT_FOUND");
            onboarding.Execute(owner,"block-domain",new(){["domain"]="partner.example",["suspended"]=true,["reason"]="Synthetic domain restriction"});
            Reject(()=>onboarding.Execute(owner,"invite-organisation",new(){["name"]="Blocked partner",["email"]=outside.Email}),"EMAIL_DOMAIN_SUSPENDED");
            var retryPath=Path.Combine(path,"mail-retry.sqlite");
            var retries=new OrganisationDirectory(retryPath);
            var retryOrg=retries.Execute(alice,"create",new(){["name"]="Retry fixtures"})["organisation"]!.GetValue<string>();
            retries.Execute(bob,"request-join",new(){["organisation"]=retryOrg});
            var attempts=0;
            retries.DrainNotifications((notice,stop)=>{attempts++;throw new OperationCanceledException("private transport canary");},default).GetAwaiter().GetResult();
            using(var retryDb=new Microsoft.Data.Sqlite.SqliteConnection("Data Source="+retryPath)){
                retryDb.Open();using var retryRead=retryDb.CreateCommand();retryRead.CommandText="SELECT body FROM organisation_state WHERE id=1";
                var retryState=JsonNode.Parse((string)retryRead.ExecuteScalar()!)!.AsObject();
                var retryNotice=retryState["notifications"]![0]!.AsObject();
                Check(attempts==1&&retryNotice["status"]!.GetValue<string>()=="failed","mail failures record a bounded retry instead of remaining sending");
                Check(retryNotice["lastError"]!.GetValue<string>()=="MAIL_DELIVERY_TIMEOUT"&&!retryState.ToJsonString().Contains("private transport canary"),"mail diagnostics retain a safe reason without raw exception data");
                retries.DrainNotifications((notice,stop)=>{attempts++;return Task.CompletedTask;},default).GetAwaiter().GetResult();
                Check(attempts==1,"backoff prevents immediate duplicate mail attempts");
                retryNotice["leaseUntil"]=0;
                using var retryWrite=retryDb.CreateCommand();retryWrite.CommandText="UPDATE organisation_state SET body=$body WHERE id=1";retryWrite.Parameters.AddWithValue("$body",retryState.ToJsonString());retryWrite.ExecuteNonQuery();
            }
            retries.DrainNotifications((notice,stop)=>{attempts++;return Task.CompletedTask;},default).GetAwaiter().GetResult();
            retries.DrainNotifications((notice,stop)=>{attempts++;return Task.CompletedTask;},default).GetAwaiter().GetResult();
            Check(attempts==2,"successful retry is acknowledged once and not replayed");
            Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new { suite = "organisation-workspaces", status = "PASS", checks, clinicalData = false }));
        }
        finally { Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools(); Directory.Delete(path, true); }
    }
}
