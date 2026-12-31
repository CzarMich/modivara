#!/usr/bin/env python3
"""Real signed organisation HTTP/MCP isolation contracts; synthetic internal workspace data only."""
import argparse,base64,hashlib,hmac,json,os,socket,subprocess,tempfile,time,urllib.request,urllib.error
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument("--sdk-image");p.add_argument("--dll",type=Path);args=p.parse_args()
def compact(v):return json.dumps(v,separators=(",",":"),ensure_ascii=False)
def digest(v):return hashlib.sha256(v.encode()).hexdigest()
def enc(v):return base64.urlsafe_b64encode(v if isinstance(v,bytes) else compact(v).encode()).decode().rstrip("=")
with tempfile.TemporaryDirectory(prefix="modivara-org-contract-") as directory:
    tmp=Path(directory);api_key=os.urandom(32).hex();signing=os.urandom(32).hex()
    with socket.socket() as sock:sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    base=f"http://127.0.0.1:{port}";origin="https://modivara.example.invalid";issuer="https://identity.example.invalid/realms/modivara";checks=0
    env={"MODELLER_APPLICATION_ENABLED":"true","MODELLER_RESOURCE_ROOT":str(ROOT/"resources"),"AUTH_MODE":"api_key","AUTH_API_KEY":api_key,
         "MODEL_REPOSITORY_PATH":str(tmp/"models"),"FHIR_REPOSITORY_PATH":str(tmp/"fhir"),"MODEL_REPOSITORY_WRITE_ENABLED":"true",
         "GOVERNANCE_DATABASE_DRIVER":"sqlite","GOVERNANCE_DATABASE_PATH":str(tmp/"audit.sqlite"),"GOVERNANCE_ENABLED":"true",
         "ORGANISATIONS_ENABLED":"true","GOVERNANCE_BROWSER_SESSION_MAX_AGE":"3600","ORGANISATION_DATABASE_PATH":str(tmp/"organisations.sqlite"),
         "GOVERNANCE_BROWSER_KEYS":compact({"fixture":signing}),"GOVERNANCE_BROWSER_ORIGIN":origin,"GOVERNANCE_OIDC_ISSUER":issuer,
         "GOVERNANCE_AUTHENTICATION_ISSUER":issuer,"MCP_ALLOWED_HOSTS":"127.0.0.1,localhost","ASPNETCORE_URLS":base}
    profiles=tmp/"private-fhir-connections.json"
    profiles.write_text(compact({"private":{"type":"ig","name":"Synthetic private IG","baseUrl":"https://ig.private.invalid","credentialFile":str(tmp/"missing-secret")}}))
    env.update({"FHIR_CONNECTIONS_FILE":str(profiles),"CKM_SOURCES":compact({"default":"https://ckm.openehr.org/ckm/rest/","private":"https://ckm.private.invalid/rest/"}),
                "CKM_AUTH":compact({"private":{"method":"bearer","secret_file":str(tmp/"missing-secret")}})})
    command=["docker","run","--rm","--network","host","--user",f"{os.getuid()}:{os.getgid()}","-v",f"{ROOT}:{ROOT}:ro","-v",f"{tmp}:{tmp}"]
    for k,v in env.items():command+=["-e",k+"="+v]
    command+=[args.sdk_image,"dotnet",str(ROOT/"dotnet/Modeller.Mcp/bin/Release/net10.0/Modeller.Mcp.dll")]
    process_env=None
    if args.dll:
        command=["dotnet",str(args.dll.resolve())];process_env={**os.environ,**env}
    elif not args.sdk_image:raise ValueError("Choose --dll or --sdk-image")
    def proof(user,body,target,purpose="organisation",org=None,owner=False,email=None,session_age=0,roles_age=None):
        now=int(time.time())
        claims={"iss":origin,"aud":"openehr-modelling-"+purpose,"identity_issuer":issuer,"authentication_issuer":issuer,"identity_method":"interactive_oidc",
                "sub":user,"tenant":issuer,"roles":["modelling-modeller"],"platform_roles":["platform-owner"] if owner else ["platform-user"],
                "email":email or user+"@hospital.example","email_verified":True,"display_name":user,"workspace_organisation":org,"workspace_personal":org is None,
                "project_scopes":[],"session_started":now-session_age,"roles_verified_at":now-(session_age if roles_age is None else roles_age),"iat":now,"exp":now+60,"jti":os.urandom(32).hex(),"method":"POST","target":target,"body_sha256":digest(compact(body))}
        unsigned=enc({"alg":"HS256","typ":"openehr-"+purpose+"+jwt","kid":"fixture"})+"."+enc(claims)
        return unsigned+"."+enc(hmac.new(signing.encode(),unsigned.encode(),hashlib.sha256).digest())
    def post(path,body,headers,expected=200):
        nonlocal_dummy=None
        request=urllib.request.Request(base+path,data=compact(body).encode(),headers={"Content-Type":"application/json","Accept":"application/json, text/event-stream",**headers},method="POST")
        try:
            with urllib.request.urlopen(request,timeout=30)as r:status=r.status;raw=r.read().decode();response_headers=r.headers
        except urllib.error.HTTPError as error:status=error.code;raw=error.read().decode();response_headers=error.headers
        assert status==expected,(path,status,expected,raw[:1000])
        if not raw:return {},response_headers
        if raw.startswith("event:") or raw.startswith("data:"):
            raw="\n".join(line[5:].strip() for line in raw.splitlines() if line.startswith("data:"))
        return json.loads(raw),response_headers
    def org_call(user,operation,body=None,expected=200,owner=False,**proof_options):
        global checks
        body=body or {};target="/api/v1/organisations/"+operation
        value,_=post(target,body,{"Authorization":"Bearer "+proof(user,body,target,owner=owner,**proof_options)},expected);checks+=1;return value
    def rpc(user,org,method,params,session=None,expected=200,notify=False):
        global checks
        body={"jsonrpc":"2.0","method":method,"params":params}
        if not notify:body["id"]=os.urandom(4).hex()
        headers={"X-API-Key":api_key,"X-Modivara-Workspace-Assertion":"Bearer "+proof(user,body,"/mcp","organisation-mcp",org)}
        if session:headers.update({"Mcp-Session-Id":session,"MCP-Protocol-Version":"2025-11-25"})
        result,response=post("/mcp",body,headers,expected);checks+=1
        return result,response.get("Mcp-Session-Id") or session
    with (tmp/"runtime.log").open("w") as log:
        process=subprocess.Popen(command,stdout=log,stderr=log,env=process_env)
        try:
            for _ in range(120):
                try:
                    with urllib.request.urlopen(base+"/health",timeout=1) as r:
                        if r.status==200:break
                except (OSError,urllib.error.URLError):pass
                if process.poll() is not None:raise RuntimeError("Runtime failed: "+(tmp/"runtime.log").read_text())
                time.sleep(.25)
            else:raise RuntimeError("Runtime not ready")
            assert org_call("owner","status",owner=True,session_age=3600,roles_age=0)["platformOwner"] is True
            assert org_call("owner","status",owner=True,session_age=7200,roles_age=0)["platformOwner"] is True
            org_call("owner","status",owner=True,session_age=28801,roles_age=0,expected=401)
            assert org_call("owner","status",owner=True,session_age=3600,roles_age=1900)["platformOwner"] is False
            assert org_call("owner","status",owner=False,session_age=3600,roles_age=0)["platformOwner"] is False
            assert org_call("owner","status",owner=True,roles_age=-60)["platformOwner"] is False
            a=org_call("alice","create",{"name":"Synthetic research"})["organisation"]
            b=org_call("bob","create",{"name":"Synthetic education"})["organisation"]
            assert a!=b
            org_call("bob","authorise",{"organisation":a},403)
            org_call("alice","suspend-organisation",{"organisation":a,"suspended":True,"reason":"Not an owner"},403)
            target="/api/v1/organisations/status";body={}
            token=proof("alice",body,target)
            post(target,body,{"Authorization":"Bearer "+token})
            post(target,body,{"Authorization":"Bearer "+token},401);checks+=2
            changed={"organisation":a}
            post("/api/v1/organisations/authorise",changed,{"Authorization":"Bearer "+proof("alice",{},"/api/v1/organisations/authorise")},401);checks+=1
            org_call("bob","request-join",{"organisation":a})
            state=org_call("alice","status");r=next(o for o in state["organisations"] if o["id"]==a)["requests"][0]
            org_call("alice","decide-join",{"organisation":a,"request":r["id"],"approve":True,"role":"viewer"})
            _,sa=rpc("alice",a,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"org-contract","version":"1"}})
            rpc("alice",a,"notifications/initialized",{},sa,202,True)
            public,_=rpc("alice",a,"tools/call",{"name":"ckm_sources","arguments":{}},sa)
            assert not public["result"].get("isError") and "ckm.openehr.org" in compact(public) and "ckm.private.invalid" not in compact(public),public
            refused,_=rpc("alice",a,"tools/call",{"name":"ckm_archetype_get","arguments":{"ckm":"private","identifier":"123"}},sa)
            assert refused["result"].get("isError") and "CKM_SOURCE_NOT_FOUND" in compact(refused),refused
            fhir_project,_=rpc("alice",a,"tools/call",{"name":"fhir_project","arguments":{"action":"create","projectId":"synthetic","document":compact({"name":"Synthetic FHIR workspace","fhirVersion":"4.0.1","canonical":"https://synthetic.invalid/fhir","packageId":"org.modivara.synthetic","version":"0.1.0","publisher":"Synthetic fixture"})}},sa)
            assert not fhir_project["result"].get("isError"),fhir_project
            profiles,_=rpc("alice",a,"tools/call",{"name":"fhir_connection","arguments":{"action":"list","projectId":"synthetic"}},sa)
            assert not profiles["result"].get("isError") and "ig.private.invalid" not in compact(profiles),profiles
            refused,_=rpc("alice",a,"tools/call",{"name":"fhir_connection","arguments":{"action":"get","projectId":"synthetic","arguments":compact({"id":"private"})}},sa)
            assert refused["result"].get("isError") and "FHIR_CONNECTION_NOT_FOUND" in compact(refused),refused
            created,_=rpc("alice",a,"tools/call",{"name":"model_project_create","arguments":{"id":"synthetic","name":"Org A project","description":"Synthetic isolation proof"}},sa)
            assert not created.get("error") and not created["result"].get("isError"),created
            _,sb=rpc("bob",b,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"org-contract","version":"1"}})
            rpc("bob",b,"notifications/initialized",{},sb,202,True)
            created,_=rpc("bob",b,"tools/call",{"name":"model_project_create","arguments":{"id":"synthetic","name":"Org B project","description":"Synthetic isolation proof"}},sb)
            assert not created.get("error") and not created["result"].get("isError"),created
            result,_=rpc("alice",a,"tools/call",{"name":"model_projects","arguments":{}},sa)
            assert "Org A project" in compact(result) and "Org B project" not in compact(result)
            rpc("bob",b,"tools/list",{},sa,403)
            _,sv=rpc("bob",a,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"viewer","version":"1"}})
            rpc("bob",a,"notifications/initialized",{},sv,202,True)
            refused,_=rpc("bob",a,"tools/call",{"name":"model_project_create","arguments":{"id":"forbidden","name":"Must not save"}},sv)
            assert refused["result"].get("isError") is True,refused
            org_call("owner","suspend-organisation",{"organisation":a,"suspended":True,"reason":"Synthetic owner suspension"},owner=True)
            rpc("alice",a,"tools/list",{},sa,403)
            state=org_call("owner2","status",owner=True);assert len(state["organisations"])==2
            org_call("owner2","suspend-organisation",{"organisation":a,"suspended":False,"reason":"Synthetic reinstatement"},owner=True)
            org_call("alice","suspend-member",{"organisation":a,"member":digest(issuer+"\n"+"bob"),"suspended":True})
            rpc("bob",a,"tools/list",{},sv,403)
            rpc("bob",b,"tools/list",{},sb)
            _,pa=rpc("alice",None,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"personal-alice","version":"1"}})
            rpc("alice",None,"notifications/initialized",{},pa,202,True)
            public,_=rpc("alice",None,"tools/call",{"name":"ckm_sources","arguments":{}},pa)
            assert not public["result"].get("isError") and "ckm.private.invalid" not in compact(public),public
            result,_=rpc("alice",None,"tools/call",{"name":"model_project_create","arguments":{"id":"personal","name":"Alice private project"}},pa)
            assert not result["result"].get("isError"),result
            _,pb=rpc("bob",None,"initialize",{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"personal-bob","version":"1"}})
            rpc("bob",None,"notifications/initialized",{},pb,202,True)
            result,_=rpc("bob",None,"tools/call",{"name":"model_projects","arguments":{}},pb)
            assert "Alice private project" not in compact(result)
            org_call("owner","block-domain",{"domain":"hospital.example","suspended":True,"reason":"Synthetic domain block"},owner=True)
            rpc("alice",None,"tools/list",{},pa,403)
            org_call("alice","authorise-personal",{},403)
            org_call("owner","block-domain",{"domain":"hospital.example","suspended":False,"reason":"Synthetic domain unblock"},owner=True)
            org_call("alice","invite-organisation",{"name":"Invited organisation","email":"newadmin@partner.example"},403)
            invite=org_call("owner","invite-organisation",{"name":"Invited organisation","email":"newadmin@partner.example"},owner=True)
            assert "token" not in compact(org_call("owner2","status",owner=True)["organisationInvitations"])
            org_call("bob","accept-invitation",{"token":invite["token"]},403)
            accepted=org_call("newadmin","accept-invitation",{"token":invite["token"]},email="newadmin@partner.example")
            created=accepted["organisation"]
            org_call("newadmin","authorise",{"organisation":created,"admin":True},email="newadmin@partner.example")
            org_call("owner","authorise",{"organisation":created},403,owner=True)
            org_call("owner2","authorise",{"organisation":created},403,owner=True)
            org_call("newadmin","accept-invitation",{"token":invite["token"]},404,email="newadmin@partner.example")
            revoked=org_call("owner","invite-organisation",{"name":"Cancelled onboarding","email":"newadmin@partner.example"},owner=True)
            org_call("owner2","revoke-organisation-invitation",{"invitation":revoked["invitation"]},owner=True)
            org_call("newadmin","accept-invitation",{"token":revoked["token"]},404,email="newadmin@partner.example")
            print(json.dumps({"suite":"organisation-signed-http-and-mcp","status":"PASS","checks":checks,"clinicalData":False}))
        finally:
            process.terminate()
            try:process.wait(timeout=15)
            except subprocess.TimeoutExpired:process.kill();process.wait()
