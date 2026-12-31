using Modeller.Core;
using System.Text.Json.Nodes;
using Microsoft.Data.Sqlite;
using Modeller.Application;
internal static class OrganisationMailTests
{
    internal static async Task Run()
    {
        var path=Path.Combine(Path.GetTempPath(),"modivara-mail-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(path);
        try{
            var directory=new OrganisationDirectory(Path.Combine(path,"organisations.sqlite"));
            var alice=new OrganisationActor(Data.Hash("alice"),"alice@hospital.example",true,"Alice",false);
            var bob=new OrganisationActor(Data.Hash("bob"),"bob@hospital.example",true,"Bob",false);
            var org=directory.Execute(alice,"create",new JsonObject{["name"]="Synthetic notification team"})["organisation"]!.GetValue<string>();
            directory.Execute(bob,"request-join",new JsonObject{["organisation"]=org});
            var invitation=directory.Execute(alice,"invite",new JsonObject{["organisation"]=org,["email"]="colleague@partner.example",["role"]="contributor"});
            if(invitation["emailQueued"]?.GetValue<bool>()!=true)throw new Exception("Invitation mail was not queued.");
            var owner=new OrganisationActor(Data.Hash("owner"),"owner@platform.example",true,"Owner",true);
            var onboarding=directory.Execute(owner,"invite-organisation",new JsonObject{["name"]="New partner organisation",["email"]="firstadmin@partner.example"});
            if(onboarding["emailQueued"]?.GetValue<bool>()!=true)throw new Exception("Organisation onboarding mail was not queued.");
            await directory.DrainNotifications(OrganisationMail.Send,new CancellationTokenSource(TimeSpan.FromSeconds(45)).Token);
            using var db=new SqliteConnection("Data Source="+Path.Combine(path,"organisations.sqlite"));db.Open();using var cmd=db.CreateCommand();cmd.CommandText="SELECT body FROM organisation_state WHERE id=1";
            var state=JsonNode.Parse((string)cmd.ExecuteScalar()!)!.AsObject();var notifications=state["notifications"]!.AsArray();
            if(notifications.Count!=3||notifications.Any(n=>n!["status"]!.GetValue<string>()!="sent"||n["protectedToken"] is not null))throw new Exception("SMTP notifications were not acknowledged and cleared.");
            var duplicate=0;await directory.DrainNotifications((notice,stop)=>{duplicate++;return Task.CompletedTask;},default);
            if(duplicate!=0)throw new Exception("Acknowledged notifications were sent again.");
            Console.WriteLine(System.Text.Json.JsonSerializer.Serialize(new{suite="organisation-mail",status="PASS",checks=5,onboardingTokenHash=Data.Hash(onboarding["token"]!.GetValue<string>()),invitationTokenHash=Data.Hash(invitation["token"]!.GetValue<string>()),clinicalData=false}));
        }finally{SqliteConnection.ClearAllPools();Directory.Delete(path,true);}
    }
}
