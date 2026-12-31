#!/usr/bin/env python3
"""Exercise real C# STARTTLS/AUTH delivery into a local synthetic SMTP sink."""
import argparse,base64,email,hashlib,json,os,re,socketserver,ssl,subprocess,tempfile,threading
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument("--sdk-image");p.add_argument("--dll",type=Path);args=p.parse_args()
with tempfile.TemporaryDirectory(prefix="modivara-smtp-") as directory:
    tmp=Path(directory);cert=tmp/"server.crt";key=tmp/"server.key"
    subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-days","1","-keyout",str(key),"-out",str(cert),"-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1","-addext","basicConstraints=critical,CA:TRUE"],check=True,capture_output=True)
    messages=[];authentications=[];commands=[]
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key)
    class Sink(socketserver.StreamRequestHandler):
        def send(self,value):self.wfile.write(value+b"\r\n");self.wfile.flush()
        def handle(self):
            self.send(b"220 fixture ESMTP");secure=False;recipient=None
            while True:
                line=self.rfile.readline(65537)
                if not line:return
                command=line.rstrip(b"\r\n");verb=command.split(b" ",1)[0].upper();commands.append(verb.decode())
                if verb in [b"EHLO",b"HELO"]:
                    self.send(b"250-fixture")
                    self.send(b"250-AUTH LOGIN" if secure else b"250-STARTTLS")
                    self.send(b"250 SIZE 1048576")
                elif verb==b"STARTTLS":
                    self.send(b"220 Ready for TLS")
                    self.connection=context.wrap_socket(self.connection,server_side=True)
                    self.rfile=self.connection.makefile("rb");self.wfile=self.connection.makefile("wb");secure=True
                elif verb==b"AUTH":
                    assert secure
                    chunks=command.split(b" ")
                    if len(chunks)>2:user=base64.b64decode(chunks[2]).decode()
                    else:
                        self.send(b"334 VXNlcm5hbWU6");user=base64.b64decode(self.rfile.readline().strip()).decode()
                    self.send(b"334 UGFzc3dvcmQ6");password=base64.b64decode(self.rfile.readline().strip()).decode()
                    assert user=="fixture-user" and password=="fixture-password"
                    authentications.append(True);self.send(b"235 Authentication successful")
                elif verb==b"MAIL":assert secure;self.send(b"250 Sender accepted")
                elif verb==b"RCPT":recipient=command.decode();self.send(b"250 Recipient accepted")
                elif verb==b"DATA":
                    self.send(b"354 End with dot");data=b""
                    while True:
                        row=self.rfile.readline(65537)
                        if row==b".\r\n":break
                        assert row and len(data)<1048576
                        data+=row[1:] if row.startswith(b"..") else row
                    messages.append((recipient,data));self.send(b"250 Message accepted")
                elif verb==b"QUIT":self.send(b"221 Goodbye");return
                else:self.send(b"250 OK")
    server=socketserver.ThreadingTCPServer(("127.0.0.1",0),Sink);server.daemon_threads=True
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    password_file=tmp/"smtp-password";password_file.write_text("fixture-password")
    invitation_key=tmp/"invitation.key";invitation_key.write_bytes(os.urandom(32))
    env={"PLATFORM_SMTP_HOST":"127.0.0.1","PLATFORM_SMTP_PORT":str(server.server_address[1]),"PLATFORM_SMTP_FROM":"platform@fixture.example","PLATFORM_SMTP_USERNAME":"fixture-user","PLATFORM_SMTP_PASSWORD_FILE":str(password_file),"ORGANISATION_MAIL_ENCRYPTION_KEY_FILE":str(invitation_key),"GOVERNANCE_BROWSER_ORIGIN":"https://modivara.example.invalid","SSL_CERT_FILE":str(cert)}
    if args.dll:
        command=["dotnet",str(args.dll.resolve()),"--organisation-mail-fixture"];process_env={**os.environ,**env}
    else:
        assert args.sdk_image
        command=["docker","run","--rm","--network","host","--user",f"{os.getuid()}:{os.getgid()}","-v",f"{ROOT}:{ROOT}:ro","-v",f"{tmp}:{tmp}"]
        for k,v in env.items():command+=["-e",k+"="+v]
        command+=[args.sdk_image,"dotnet",str(ROOT/"dotnet/Modeller.Application.Tests/bin/Release/net10.0/Modeller.Application.Tests.dll"),"--organisation-mail-fixture"];process_env=None
    try:
        run=subprocess.run(command,text=True,capture_output=True,timeout=60,env=process_env)
        assert run.returncode==0,(run.stdout[-2000:],run.stderr[-2000:])
        report=json.loads(next(row for row in run.stdout.splitlines() if row.startswith("{")))
        assert report["suite"]=="organisation-mail",report
        assert len(messages)==3 and len(authentications)>=1, (len(messages),len(authentications),commands,report)
        decoded=[email.message_from_bytes(data) for _,data in messages]
        text=[m.get_payload(decode=True).decode(m.get_content_charset() or "utf-8") for m in decoded]
        invite=next(t for t in text if "#invite=" in t);token=re.search(r"#invite=([a-f0-9]{64})",invite).group(1)
        assert hashlib.sha256(token.encode()).hexdigest()==report["invitationTokenHash"]
        assert any("alice@hospital.example" in recipient for recipient,_ in messages)
        assert any("colleague@partner.example" in recipient for recipient,_ in messages)
        onboarding=next(t for t in text if "first organisation administrator" in t)
        onboarding_token=re.search(r"#invite=([a-f0-9]{64})",onboarding).group(1)
        assert hashlib.sha256(onboarding_token.encode()).hexdigest()==report["onboardingTokenHash"]
        assert "no membership or workspace access" in onboarding and "New partner organisation" in onboarding
        assert any("firstadmin@partner.example" in recipient for recipient,_ in messages)
        print(json.dumps({"suite":"organisation-smtp-sink","status":"PASS","checks":11,"syntheticMessages":3,"externalEmailsSent":0,"tls":True,"authentication":True}))
    finally:server.shutdown();server.server_close()
