#!/usr/bin/env python3
"""Exercise the pinned HL7 client's real strict/research modes through a confined fixture.

This synthetic fixture makes no clinical or HL7 qualification declaration.
"""
import argparse
import hashlib
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--jar',type=Path,required=True);parser.add_argument('--report',type=Path,required=True)
    args=parser.parse_args()
    expected='1106b9d58f9e363e47bea7c4fc065841e5fc91fe9d062775c3bfdd212bd653cc'
    assert hashlib.sha256(args.jar.read_bytes()).hexdigest()==expected,'Pinned validator hash required'
    calls=[]
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def do_GET(self):
            calls.append(self.path)
            if 'mode=terminology' in self.path:
                value={'resourceType':'TerminologyCapabilities','status':'draft','date':'2026-12-13','kind':'instance','software':{'name':'synthetic-fixture','version':'1.0'},'codeSystem':[]}
            else:
                value={'resourceType':'CapabilityStatement','status':'draft','date':'2026-12-13','kind':'instance','fhirVersion':'4.0.1','format':['json'],'software':{'name':'synthetic-fixture','version':'1.0'},'rest':[{'mode':'server'}]}
            body=json.dumps(value).encode();self.send_response(200);self.send_header('Content-Type','application/fhir+json');self.end_headers();self.wfile.write(body)
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start();port=server.server_port
    root=Path(__file__).resolve().parents[1];results={}
    try:
        with tempfile.TemporaryDirectory(prefix='gag-tx-loopback-') as tmp:
            tmp=Path(tmp)
            source='''import org.hl7.fhir.r5.context.SimpleWorkerContext;
import org.hl7.fhir.convertors.txClient.TerminologyClientFactory;
import org.hl7.fhir.utilities.FhirPublication;
public class ResearchTerminologyProbe {
 public static void main(String[] args) throws Exception {
  var ucum=ValidationRunner.ucumService();
  if(ucum.validate("g")!=null || ucum.validate("mg")!=null || ucum.validate("NotAUnit")==null)
    throw new IllegalStateException("UCUM positive/negative controls failed");
  if(ucum.convert(new org.fhir.ucum.Decimal("0.025"),"g","mg").comparesTo(new org.fhir.ucum.Decimal("25"))!=0)
    throw new IllegalStateException("Independent UCUM mass conversion failed");
  System.out.println("UCUM_2.2: 0.025 g = 25 mg; invalid unit rejected");
  ValidationRunner.configureTerminologyBridge(args[0],args[1]);
  var context=new SimpleWorkerContext.SimpleWorkerContextBuilder().withDefaultParams().fromNothing();
  context.setCanRunWithoutTerminology(false);
  context.connectToTSServer(new TerminologyClientFactory(FhirPublication.R4),args[0],"synthetic-engineering-fixture",null,false);
  if(context.isNoTerminologyServer())throw new IllegalStateException("No actual terminology connection");
  System.out.println("CONNECTED_TO_SYNTHETIC_UNQUALIFIED_FIXTURE");
 }
}'''
            (tmp/'ResearchTerminologyProbe.java').write_text(source)
            subprocess.run(['javac','--release','21','-proc:none','-cp',str(args.jar),'-d',str(tmp),str(root/'fhir/java/ValidationRunner.java'),str(tmp/'ResearchTerminologyProbe.java')],check=True,capture_output=True)
            policy=subprocess.check_output(['node','--input-type=module','-e',"import {javaPolicy} from './fhir/lib/terminology.mjs'; process.stdout.write(javaPolicy(process.argv[1]));",f'127.0.0.1:{port}'],cwd=root,text=True)
            (tmp/'socket.policy').write_text(policy)
            for mode in ['strict','research']:
                r=subprocess.run(['java','-Djava.security.manager','-Djava.security.policy=='+str(tmp/'socket.policy'),'-cp',str(args.jar)+':'+str(tmp),'ResearchTerminologyProbe',f'http://127.0.0.1:{port}',mode],capture_output=True,text=True,timeout=45)
                results[mode]={'exit_code':r.returncode,'stdout':r.stdout,'stderr':r.stderr}
    finally:server.shutdown();server.server_close();thread.join()
    args.report.parent.mkdir(parents=True,exist_ok=True)
    args.report.write_text(json.dumps({'status':'PASS' if results['strict']['exit_code']!=0 and results['research']['exit_code']==0 else 'FAIL','validator_sha256':expected,'requests':calls,'modes':results,'scope':'Actual pinned HL7 client under exact loopback socket policy; synthetic fixture, not service or clinical qualification','clinical_approval':False},indent=2)+'\n')
    assert results['strict']['exit_code']!=0 and 'not approved for use' in (results['strict']['stdout'] + results['strict']['stderr']), 'Strict mode did not reject the unqualified fixture; inspect retained report'
    assert results['research']['exit_code']==0 and 'CONNECTED_TO_SYNTHETIC_UNQUALIFIED_FIXTURE' in results['research']['stdout'], 'Research connection failed; inspect retained report'
    print('Strict qualification rejection and explicit research connection passed with the real HL7 client.')


if __name__=='__main__':main()
