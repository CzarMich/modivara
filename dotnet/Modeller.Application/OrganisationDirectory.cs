using Microsoft.Data.Sqlite;
using Modeller.Core;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Modeller.Application;

public sealed record OrganisationActor(string Identity, string Email, bool EmailVerified, string Name, bool PlatformOwner);

/// <summary>Internal workspace directory. It never reads a clinical/source database.</summary>
public sealed class OrganisationDirectory
{
    private readonly string path;
    public OrganisationDirectory(string? databasePath = null)
    {
        path = databasePath ?? Environment.GetEnvironmentVariable("ORGANISATION_DATABASE_PATH")
            ?? Path.Combine(Path.GetDirectoryName(Environment.GetEnvironmentVariable("GOVERNANCE_DATABASE_PATH") ?? "/data/governance/audit.sqlite")!, "organisations.sqlite");
        if (!Path.IsPathFullyQualified(path)) throw new ProcessingException("INVALID_ORGANISATION_DATABASE_PATH");
        SnapshotRepository.Safe(path);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
    }
    private static string Text(JsonObject o, string key) => KnowledgeCorpus.Text(o, key);
    private static JsonArray Rows(JsonObject o, string key) => (JsonArray)o[key]!;
    private static string Email(string email)
    {
        var value = email.Trim().ToLowerInvariant();
        if (value.Length > 254 || !Regex.IsMatch(value, @"^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$"))
            throw new ProcessingException("VERIFIED_EMAIL_REQUIRED");
        return value;
    }
    private static string Domain(string email) => email[(email.LastIndexOf('@') + 1)..];
    private static void Verified(OrganisationActor actor)
    {
        if (!actor.EmailVerified) throw new ProcessingException("VERIFIED_EMAIL_REQUIRED");
        Email(actor.Email);
    }
    private static void Owner(OrganisationActor actor) { if (!actor.PlatformOwner) throw new ProcessingException("PLATFORM_OWNER_PERMISSION_REQUIRED"); }
    private static JsonObject Organisation(JsonObject state, string id) =>
        Rows(state, "organisations").OfType<JsonObject>().FirstOrDefault(o => Text(o, "id") == id)
        ?? throw new ProcessingException("ORGANISATION_NOT_FOUND");
    private static JsonObject? Member(JsonObject state, string org, string identity) =>
        Rows(state, "memberships").OfType<JsonObject>().FirstOrDefault(m => Text(m, "organisation") == org && Text(m, "identity") == identity);
    private static void Unblocked(JsonObject state, OrganisationActor actor)
    {
        Verified(actor);
        if (Rows(state, "blockedDomains").OfType<JsonObject>().Any(b => Text(b, "domain") == Domain(Email(actor.Email))))
            throw new ProcessingException("EMAIL_DOMAIN_SUSPENDED");
    }
    private static JsonObject Access(JsonObject state, OrganisationActor actor, string org, bool write = false, bool admin = false)
    {
        Unblocked(state, actor);
        if (Text(Organisation(state, org), "status") != "active") throw new ProcessingException("ORGANISATION_SUSPENDED");
        var member = Member(state, org, actor.Identity);
        if (member is null || Text(member, "status") != "active") throw new ProcessingException("ORGANISATION_MEMBERSHIP_PERMISSION_REQUIRED");
        var role = Text(member, "role");
        if (admin && role != "admin" || write && role == "viewer") throw new ProcessingException("ORGANISATION_ROLE_PERMISSION_REQUIRED");
        return member;
    }
    private static string Role(JsonObject input)
    {
        var role = Text(input, "role");
        if (role is not ("admin" or "contributor" or "viewer")) throw new ProcessingException("INVALID_ORGANISATION_ROLE");
        return role;
    }
    private static void LastAdmin(JsonObject state, JsonObject member)
    {
        if (Text(member, "role") == "admin" && Text(member, "status") == "active" &&
            Rows(state, "memberships").OfType<JsonObject>().Count(m => Text(m, "organisation") == Text(member, "organisation") && Text(m, "role") == "admin" && Text(m, "status") == "active") <= 1)
            throw new ProcessingException("LAST_ORGANISATION_ADMIN_REQUIRED");
    }
    private static void AddMember(JsonObject state, OrganisationActor actor, string org, string role)
    {
        var existing = Member(state, org, actor.Identity);
        if (existing is not null)
        {
            if (Text(existing, "status") != "active") throw new ProcessingException("ORGANISATION_MEMBERSHIP_SUSPENDED");
            return;
        }
        Rows(state, "memberships").Add(new JsonObject { ["organisation"] = org, ["identity"] = actor.Identity, ["email"] = Email(actor.Email), ["name"] = actor.Name[..Math.Min(actor.Name.Length, 160)], ["role"] = role, ["status"] = "active" });
    }
    private static readonly HashSet<string> PersonalDomains = new(StringComparer.Ordinal) { "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "proton.me", "protonmail.com" };
    private static JsonObject InvitationView(JsonObject state, JsonObject invitation)
    {
        var notice=Rows(state,"notifications").OfType<JsonObject>().LastOrDefault(n=>Text(n,"reference")==Text(invitation,"id"));
        return new JsonObject {
            ["id"]=Text(invitation,"id"),["name"]=Text(invitation,"name"),["email"]=Text(invitation,"email"),["role"]=Text(invitation,"role"),
            ["expires"]=invitation["expires"]!.DeepClone(),
            ["status"]=invitation["used"]?.GetValue<bool>()==true?"accepted":invitation["revoked"]?.GetValue<bool>()==true?"revoked":
                invitation["expires"]!.GetValue<long>()<=DateTimeOffset.UtcNow.ToUnixTimeSeconds()?"expired":"pending",
            ["delivery"]=new JsonObject {["status"]=notice is null?"not-queued":Text(notice,"status"),["code"]=notice?["lastError"]?.DeepClone(),
                ["sentAt"]=notice?["sentAt"]?.DeepClone(),["retryAt"]=notice?["leaseUntil"]?.DeepClone()}
        };
    }
    private static JsonObject View(JsonObject state, OrganisationActor actor)
    {
        var mine = Rows(state, "memberships").OfType<JsonObject>().Where(m => Text(m, "identity") == actor.Identity).ToArray();
        var organisations = Rows(state, "organisations").OfType<JsonObject>().Where(o => actor.PlatformOwner || mine.Any(m => Text(m, "organisation") == Text(o, "id"))).Select(o => {
            var copy = (JsonObject)o.DeepClone();
            copy["domainMatching"] = Text(o,"domain")!=""&&!PersonalDomains.Contains(Text(o,"domain"));
            var member = mine.FirstOrDefault(m => Text(m, "organisation") == Text(o, "id"));
            copy["membership"] = member?.DeepClone();
            if (member is not null && Text(member, "role") == "admin" && Text(member, "status") == "active")
            {
                copy["members"] = new JsonArray(Rows(state, "memberships").OfType<JsonObject>().Where(m => Text(m, "organisation") == Text(o, "id")).Select(m => (JsonNode)m.DeepClone()).ToArray());
                copy["invitations"] = new JsonArray(Rows(state,"invitations").OfType<JsonObject>().Where(i=>Text(i,"organisation")==Text(o,"id")).Select(i=>(JsonNode)InvitationView(state,i)).ToArray());
                copy["requests"] = new JsonArray(Rows(state, "requests").OfType<JsonObject>().Where(r => Text(r, "organisation") == Text(o, "id") && Text(r, "status") == "pending").Select(r => (JsonNode)r.DeepClone()).ToArray());
            }
            return (JsonNode)copy;
        }).ToArray();
        var suggestions = new JsonArray();
        if (actor.EmailVerified && !PersonalDomains.Contains(Domain(Email(actor.Email))))
            foreach (var o in Rows(state, "organisations").OfType<JsonObject>().Where(o => Text(o, "domain") == Domain(Email(actor.Email)) && Text(o, "status") == "active" && !mine.Any(m => Text(m, "organisation") == Text(o, "id"))))
                suggestions.Add(new JsonObject { ["id"] = Text(o, "id"), ["name"] = Text(o, "name"), ["domain"] = Text(o, "domain") });
        return new JsonObject { ["personalEmailDomain"] = actor.EmailVerified&&PersonalDomains.Contains(Domain(Email(actor.Email))), ["notificationsConfigured"] = OrganisationMail.Configured, ["platformOwner"] = actor.PlatformOwner, ["emailVerified"] = actor.EmailVerified, ["organisations"] = new JsonArray(organisations), ["suggestions"] = suggestions,
            ["blockedDomains"] = actor.PlatformOwner ? state["blockedDomains"]!.DeepClone() : null,
            ["organisationInvitations"] = actor.PlatformOwner ? new JsonArray(Rows(state,"invitations").OfType<JsonObject>()
                .Where(i=>Text(i,"kind")=="organisation").Select(i=>(JsonNode)InvitationView(state,i)).ToArray()) : null };
    }
    private static void Notify(JsonObject state, string org, string kind, string recipient, string reference)
    {
        Rows(state, "notifications").Add(new JsonObject { ["id"] = Guid.NewGuid().ToString(), ["organisation"] = org, ["kind"] = kind, ["recipient"] = recipient, ["reference"] = reference, ["status"] = "pending", ["created"] = DateTimeOffset.UtcNow.ToString("O") });
    }
    private static JsonObject Apply(JsonObject state, OrganisationActor actor, string operation, JsonObject input)
    {
        Data.Keys(input, "organisation", "name", "request", "approve", "role", "email", "token", "member", "suspended", "reason", "domain", "write", "admin", "invitation");
        if (actor.Identity.Length != 64 || !Regex.IsMatch(actor.Identity, "^[a-f0-9]{64}$")) throw new ProcessingException("ORGANISATION_AUTHENTICATION_REQUIRED");
        if (operation == "status") return View(state, actor);
        var org = Text(input, "organisation");
        if (operation == "authorise")
        {
            var member = Access(state, actor, org, input["write"]?.GetValue<bool>() == true, input["admin"]?.GetValue<bool>() == true);
            return new JsonObject { ["organisation"] = org, ["role"] = Text(member, "role"), ["name"] = Text(Organisation(state, org), "name"), ["active"] = true };
        }
        if (operation == "authorise-personal") {
            Unblocked(state,actor);
            return new JsonObject { ["active"]=true,["role"]="personal" };
        }
        if (operation == "create")
        {
            Unblocked(state, actor);
            var name = Text(input, "name").Trim();
            if (name.Length is < 2 or > 160 || name.Any(char.IsControl)) throw new ProcessingException("INVALID_ORGANISATION_NAME");
            org = Guid.NewGuid().ToString();
            Rows(state, "organisations").Add(new JsonObject { ["id"] = org, ["name"] = name, ["domain"] = Domain(Email(actor.Email)), ["status"] = "active", ["created"] = DateTimeOffset.UtcNow.ToString("O") });
            AddMember(state, actor, org, "admin");
        }
        else if (operation == "request-join")
        {
            Unblocked(state, actor);
            var organisation = Organisation(state, org);
            if (Text(organisation, "status") != "active") throw new ProcessingException("ORGANISATION_SUSPENDED");
            if (Text(organisation, "domain") != Domain(Email(actor.Email)) || PersonalDomains.Contains(Domain(Email(actor.Email)))) throw new ProcessingException("ORGANISATION_INVITATION_REQUIRED");
            var membership = Member(state, org, actor.Identity);
            if (membership is not null) throw new ProcessingException(Text(membership, "status") == "active" ? "ORGANISATION_ALREADY_JOINED" : "ORGANISATION_MEMBERSHIP_SUSPENDED");
            if (!Rows(state, "requests").OfType<JsonObject>().Any(r => Text(r, "organisation") == org && Text(r, "identity") == actor.Identity && Text(r, "status") == "pending"))
            {
                var id = Guid.NewGuid().ToString();
                Rows(state, "requests").Add(new JsonObject { ["id"] = id, ["organisation"] = org, ["identity"] = actor.Identity, ["email"] = Email(actor.Email), ["name"] = actor.Name, ["status"] = "pending" });
                foreach (var admin in Rows(state, "memberships").OfType<JsonObject>().Where(m => Text(m, "organisation") == org && Text(m, "role") == "admin" && Text(m, "status") == "active"))
                    Notify(state, org, "join-request", Text(admin, "email"), id);
            }
        }
        else if (operation == "decide-join")
        {
            Access(state, actor, org, admin: true);
            var request = Rows(state, "requests").OfType<JsonObject>().FirstOrDefault(r => Text(r, "id") == Text(input, "request") && Text(r, "organisation") == org && Text(r, "status") == "pending") ?? throw new ProcessingException("JOIN_REQUEST_NOT_FOUND");
            var approve = input["approve"]?.GetValue<bool>() ?? throw new ProcessingException("INVALID_JOIN_DECISION");
            if (approve)
            {
                var recipient = new OrganisationActor(Text(request, "identity"), Text(request, "email"), true, Text(request, "name"), false);
                Unblocked(state, recipient);
                AddMember(state, recipient, org, Role(input));
            }
            request["status"] = approve ? "approved" : "rejected";
        }
        else if (operation == "invite-organisation")
        {
            Owner(actor);Unblocked(state,actor);
            var name=Text(input,"name").Trim();
            if(name.Length is <2 or >160||name.Any(char.IsControl))throw new ProcessingException("INVALID_ORGANISATION_NAME");
            var email=Email(Data.Required(input,"email"));
            if(Rows(state,"blockedDomains").OfType<JsonObject>().Any(b=>Text(b,"domain")==Domain(email)))throw new ProcessingException("EMAIL_DOMAIN_SUSPENDED");
            if(Rows(state,"invitations").OfType<JsonObject>().Any(i=>Text(i,"kind")=="organisation"&&Text(i,"email")==email&&
                Text(i,"name").Equals(name,StringComparison.OrdinalIgnoreCase)&&i["used"]?.GetValue<bool>()==false&&i["revoked"]?.GetValue<bool>()!=true&&
                i["expires"]!.GetValue<long>()>DateTimeOffset.UtcNow.ToUnixTimeSeconds()))throw new ProcessingException("ORGANISATION_INVITATION_PENDING");
            var token=Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));var id=Guid.NewGuid().ToString();
            Rows(state,"invitations").Add(new JsonObject{["id"]=id,["kind"]="organisation",["name"]=name,["issuedBy"]=actor.Identity,
                ["email"]=email,["role"]="admin",["digest"]=Data.Hash(token),["expires"]=DateTimeOffset.UtcNow.AddDays(7).ToUnixTimeSeconds(),["used"]=false});
            var queued=OrganisationMail.CanQueueInvitation;
            if(queued){
                Notify(state,"","organisation-invitation",email,id);
                ((JsonObject)Rows(state,"notifications")[^1]!)["protectedToken"]=OrganisationMail.Protect(token);
                ((JsonObject)Rows(state,"notifications")[^1]!)["organisationName"]=name;
            }
            return new JsonObject{["invitation"]=id,["token"]=token,["email"]=email,["name"]=name,["expiresInSeconds"]=604800,["emailQueued"]=queued};
        }
        else if(operation=="revoke-organisation-invitation")
        {
            Owner(actor);
            var invitation=Rows(state,"invitations").OfType<JsonObject>().FirstOrDefault(i=>Text(i,"id")==Text(input,"invitation")&&Text(i,"kind")=="organisation")
                ??throw new ProcessingException("INVITATION_NOT_FOUND");
            if(invitation["used"]?.GetValue<bool>()==true)throw new ProcessingException("INVITATION_ALREADY_ACCEPTED");
            invitation["revoked"]=true;
        }
        else if (operation == "invite")
        {
            Access(state, actor, org, admin: true);
            var email = Email(Data.Required(input, "email")); var role = Role(input);
            if (Rows(state, "blockedDomains").OfType<JsonObject>().Any(b => Text(b, "domain") == Domain(email))) throw new ProcessingException("EMAIL_DOMAIN_SUSPENDED");
            var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32)); var id = Guid.NewGuid().ToString();
            Rows(state, "invitations").Add(new JsonObject { ["id"] = id, ["organisation"] = org, ["issuedBy"] = actor.Identity, ["email"] = email, ["role"] = role, ["digest"] = Data.Hash(token), ["expires"] = DateTimeOffset.UtcNow.AddDays(7).ToUnixTimeSeconds(), ["used"] = false });
            // The bearer token is returned once; only encrypted mail delivery material may be retained.
            var queued=OrganisationMail.CanQueueInvitation;
            if(queued){
                Notify(state,org,"invitation",email,id);
                ((JsonObject)Rows(state,"notifications")[^1]!)["protectedToken"]=OrganisationMail.Protect(token);
            }
            return new JsonObject { ["invitation"] = id, ["token"] = token, ["email"] = email, ["expiresInSeconds"] = 604800, ["emailQueued"] = queued };
        }
        else if (operation == "accept-invitation")
        {
            Unblocked(state, actor);
            var token = Text(input, "token");
            if (!Regex.IsMatch(token, "^[a-f0-9]{64}$")) throw new ProcessingException("INVITATION_NOT_FOUND");
            var invitation = Rows(state, "invitations").OfType<JsonObject>().FirstOrDefault(i => Text(i, "digest") == Data.Hash(token) && i["used"]?.GetValue<bool>() == false && i["revoked"]?.GetValue<bool>() != true && i["expires"]!.GetValue<long>() > DateTimeOffset.UtcNow.ToUnixTimeSeconds()) ?? throw new ProcessingException("INVITATION_NOT_FOUND");
            if (Text(invitation, "email") != Email(actor.Email)) throw new ProcessingException("INVITATION_EMAIL_PERMISSION_REQUIRED");
            if(Text(invitation,"kind")=="organisation"){
                org=Guid.NewGuid().ToString();
                Rows(state,"organisations").Add(new JsonObject{["id"]=org,["name"]=Text(invitation,"name"),["domain"]=Domain(Email(actor.Email)),
                    ["status"]="active",["created"]=DateTimeOffset.UtcNow.ToString("O")});
                AddMember(state,actor,org,"admin");
                invitation["organisation"]=org;
            }else{
            org = Text(invitation, "organisation");
            if (Text(Organisation(state, org), "status") != "active") throw new ProcessingException("ORGANISATION_SUSPENDED");
            var issuer=Member(state,org,Text(invitation,"issuedBy"));
            if(issuer is null||Text(issuer,"status")!="active"||Text(issuer,"role")!="admin"||
                Rows(state,"blockedDomains").OfType<JsonObject>().Any(b=>Text(b,"domain")==Domain(Text(issuer,"email"))))
                throw new ProcessingException("INVITATION_ISSUER_PERMISSION_REQUIRED");
            AddMember(state, actor, org, Text(invitation, "role"));
            }
            invitation["used"] = true;
        }
        else if (operation is "set-role" or "suspend-member")
        {
            Access(state, actor, org, admin: true);
            var member = Member(state, org, Data.Required(input, "member")) ?? throw new ProcessingException("MEMBERSHIP_NOT_FOUND");
            if (operation == "set-role")
            {
                var role = Role(input);
                if (role != "admin") LastAdmin(state, member);
                member["role"] = role;
            }
            else
            {
                var suspended = input["suspended"]?.GetValue<bool>() ?? throw new ProcessingException("INVALID_SUSPENSION");
                if (suspended) LastAdmin(state, member);
                member["status"] = suspended ? "suspended" : "active";
            }
        }
        else if (operation == "suspend-organisation")
        {
            Owner(actor);
            var suspended = input["suspended"]?.GetValue<bool>() ?? throw new ProcessingException("INVALID_SUSPENSION");
            if (Text(input, "reason").Trim().Length is < 3 or > 700) throw new ProcessingException("SUSPENSION_REASON_REQUIRED");
            Organisation(state, org)["status"] = suspended ? "suspended" : "active";
        }
        else if (operation == "block-domain")
        {
            Owner(actor);
            var domain = Text(input, "domain").Trim().ToLowerInvariant();
            if (Domain(Email("check@" + domain)) != domain) throw new ProcessingException("INVALID_EMAIL_DOMAIN");
            if (Text(input, "reason").Trim().Length is < 3 or > 700) throw new ProcessingException("SUSPENSION_REASON_REQUIRED");
            var rows = Rows(state, "blockedDomains");
            foreach (var row in rows.OfType<JsonObject>().Where(r => Text(r, "domain") == domain).ToArray()) rows.Remove(row);
            if (input["suspended"]?.GetValue<bool>() == true) rows.Add(new JsonObject { ["domain"] = domain, ["reason"] = Text(input, "reason") });
        }
        else throw new ProcessingException("ORGANISATION_OPERATION_NOT_FOUND");
        var result = View(state, actor); result["organisation"] = org; return result;
    }
    public JsonObject Execute(OrganisationActor actor, string operation, JsonObject input)
    {
        using var connection = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = path, DefaultTimeout = 5 }.ConnectionString);
        connection.Open();
        if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        using (var setup = connection.CreateCommand())
        {
            setup.CommandText = "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS organisation_state(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS organisation_audit(sequence INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, operation TEXT NOT NULL, organisation TEXT NOT NULL, reason TEXT NOT NULL, timestamp TEXT NOT NULL, details TEXT NOT NULL); CREATE TRIGGER IF NOT EXISTS organisation_audit_no_update BEFORE UPDATE ON organisation_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END; CREATE TRIGGER IF NOT EXISTS organisation_audit_no_delete BEFORE DELETE ON organisation_audit BEGIN SELECT RAISE(ABORT,'IMMUTABLE_AUDIT'); END;";
            setup.ExecuteNonQuery();
        }
        using var transaction = connection.BeginTransaction(deferred: false);
        using var read = connection.CreateCommand(); read.Transaction = transaction; read.CommandText = "SELECT body FROM organisation_state WHERE id=1";
        var raw = read.ExecuteScalar() as string;
        var state = raw is null ? new JsonObject { ["schema"]=1, ["organisations"] = new JsonArray(), ["memberships"] = new JsonArray(), ["requests"] = new JsonArray(), ["invitations"] = new JsonArray(), ["blockedDomains"] = new JsonArray(), ["notifications"] = new JsonArray() } : Data.ParseStrict(Encoding.UTF8.GetBytes(raw)) as JsonObject ?? throw new ProcessingException("ORGANISATION_STATE_INVALID");
        if(state["schema"]?.GetValue<int>()!=1)throw new ProcessingException("ORGANISATION_STATE_INVALID");
        if(Text(input,"reason").Length>700)throw new ProcessingException("SUSPENSION_REASON_REQUIRED");
        var result = Apply(state, actor, operation, input);
        if (operation is not ("status" or "authorise" or "authorise-personal"))
        {
            using var write = connection.CreateCommand(); write.Transaction = transaction; write.CommandText = "INSERT INTO organisation_state(id,body) VALUES(1,$body) ON CONFLICT(id) DO UPDATE SET body=excluded.body"; write.Parameters.AddWithValue("$body", state.ToJsonString()); write.ExecuteNonQuery();
            using var audit = connection.CreateCommand(); audit.Transaction = transaction; audit.CommandText = "INSERT INTO organisation_audit(actor,operation,organisation,reason,timestamp,details) VALUES($actor,$operation,$org,$reason,$time,$details)";
            audit.Parameters.AddWithValue("$actor", actor.Identity); audit.Parameters.AddWithValue("$operation", operation); audit.Parameters.AddWithValue("$org", Text(result, "organisation") is { Length: >0 } id ? id : Text(input, "organisation")); audit.Parameters.AddWithValue("$reason", Text(input, "reason")); audit.Parameters.AddWithValue("$time", DateTimeOffset.UtcNow.ToString("O"));
            var details=(JsonObject)input.DeepClone();
            if(details.ContainsKey("token")){
                var accepted=Rows(state,"invitations").OfType<JsonObject>().FirstOrDefault(i=>Text(i,"digest")==Data.Hash(Text(input,"token")));
                if(accepted is not null)details["invitation"]=Text(accepted,"id");
                details.Remove("token");
            }
            if(result["invitation"] is not null)details["invitation"]=result["invitation"]!.DeepClone();
            audit.Parameters.AddWithValue("$details",details.ToJsonString());audit.ExecuteNonQuery();
        }
        transaction.Commit(); return result;
    }
    public async Task DrainNotifications(Func<JsonObject,CancellationToken,Task> sender,CancellationToken cancellation)
    {
        for(var attempt=0;attempt<20&&!cancellation.IsCancellationRequested;attempt++){
            JsonObject? notification=null;
            using(var db=new SqliteConnection("Data Source="+path)){
                db.Open();using var tx=db.BeginTransaction(deferred:false);using var read=db.CreateCommand();read.Transaction=tx;read.CommandText="SELECT body FROM organisation_state WHERE id=1";
                if(read.ExecuteScalar() is not string raw)return;
                var state=Data.ParseStrict(Encoding.UTF8.GetBytes(raw)) as JsonObject??throw new ProcessingException("ORGANISATION_STATE_INVALID");
                var now=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                var row=Rows(state,"notifications").OfType<JsonObject>().FirstOrDefault(n=>Text(n,"status")!="sent"&&Text(n,"status")!="cancelled"&&(n["leaseUntil"]?.GetValue<long>()??0)<=now);
                if(row is null)return;
                var invitation=Rows(state,"invitations").OfType<JsonObject>().FirstOrDefault(i=>Text(i,"id")==Text(row,"reference"));
                if(invitation is not null&&(invitation["used"]?.GetValue<bool>()==true||invitation["revoked"]?.GetValue<bool>()==true||invitation["expires"]!.GetValue<long>()<=now)){
                    row["status"]="cancelled";row.Remove("protectedToken");row.Remove("leaseUntil");
                }else{
                    row["attempts"]=(row["attempts"]?.GetValue<int>()??0)+1;
                    row["leaseUntil"]=now+120;row["status"]="sending";notification=(JsonObject)row.DeepClone();
                }
                using var write=db.CreateCommand();write.Transaction=tx;write.CommandText="UPDATE organisation_state SET body=$body WHERE id=1";write.Parameters.AddWithValue("$body",state.ToJsonString());write.ExecuteNonQuery();tx.Commit();
            }
            if(notification is null)continue;
            try{await sender(notification,cancellation);}
            catch(OperationCanceledException)when(cancellation.IsCancellationRequested){throw;}
            catch(Exception error){
                using var failedDb=new SqliteConnection("Data Source="+path);failedDb.Open();using var failedTx=failedDb.BeginTransaction(deferred:false);
                using var failedRead=failedDb.CreateCommand();failedRead.Transaction=failedTx;failedRead.CommandText="SELECT body FROM organisation_state WHERE id=1";
                var failedState=JsonNode.Parse((string)failedRead.ExecuteScalar()!)!.AsObject();
                var failed=Rows(failedState,"notifications").OfType<JsonObject>().First(n=>Text(n,"id")==Text(notification,"id"));
                failed["status"]="failed";
                failed["lastError"]=error is OperationCanceledException?"MAIL_DELIVERY_TIMEOUT":error is System.Net.Mail.SmtpException smtp?"SMTP_"+smtp.StatusCode.ToString().ToUpperInvariant():"MAIL_TRANSPORT_FAILED";
                failed["failedAt"]=DateTimeOffset.UtcNow.ToString("O");
                failed["leaseUntil"]=DateTimeOffset.UtcNow.ToUnixTimeSeconds()+(long)Math.Min(3600,30*Math.Pow(2,Math.Min(7,failed["attempts"]?.GetValue<int>()??1)));
                using var failedWrite=failedDb.CreateCommand();failedWrite.Transaction=failedTx;failedWrite.CommandText="UPDATE organisation_state SET body=$body WHERE id=1";failedWrite.Parameters.AddWithValue("$body",failedState.ToJsonString());failedWrite.ExecuteNonQuery();failedTx.Commit();
                continue;
            }
            using(var db=new SqliteConnection("Data Source="+path)){
                db.Open();using var tx=db.BeginTransaction(deferred:false);using var read=db.CreateCommand();read.Transaction=tx;read.CommandText="SELECT body FROM organisation_state WHERE id=1";
                var state=Data.ParseStrict(Encoding.UTF8.GetBytes((string)read.ExecuteScalar()!)) as JsonObject??throw new ProcessingException("ORGANISATION_STATE_INVALID");
                var row=Rows(state,"notifications").OfType<JsonObject>().First(n=>Text(n,"id")==Text(notification,"id"));
                row["status"]="sent";row.Remove("lastError");row.Remove("failedAt");row["sentAt"]=DateTimeOffset.UtcNow.ToString("O");row.Remove("protectedToken");row.Remove("leaseUntil");
                using var write=db.CreateCommand();write.Transaction=tx;write.CommandText="UPDATE organisation_state SET body=$body WHERE id=1";write.Parameters.AddWithValue("$body",state.ToJsonString());write.ExecuteNonQuery();tx.Commit();
            }
        }
    }

}
