import json, os, sys, zipfile
from pathlib import Path
base=Path(sys.argv[1]).resolve()
os.environ['RESEARCHOS_HOME']=str(base/'state')
os.environ['RCE_ZOTERO_DATA_DIR']=str(base/'empty-zotero')
os.environ['RCE_ENGINE_PORT']='0'
sys.path.insert(0, str(Path(__file__).resolve().parents[2]/'tests'))
import pytest
from test_agents_manager import Scene, COMPLETE, init_step, finish_step
from researchos import outputs, research_records, workspace
from researchos.records import cards
from researchos.agents import profiles
from researchos.webapp import registry, server

monkey=pytest.MonkeyPatch()
fixture=base/'fixture'
fixture.mkdir(parents=True,exist_ok=True)
scene=Scene(fixture,monkey)
executable=scene.bins['codex']
executable.write_text(executable.read_text().replace('    elif op == "complete":', '''    elif op == "research_complete":
        from researchos import mcp_server
        print(mcp_server.agent_complete_task(Path.cwd(), scenario["project_id"],
              os.environ["RESEARCHOS_AGENT_RUN"], "The morning tray mean was 3. This is fictional test data.",
              outputs=[], research_context={"finding": "The fictional sample mean was 3.", "headline": "晨光组的演示均值为 3，仍需重复观察。", "variables": ["seedling-height"], "key_numbers": [{"what": "样本均值", "value": "3", "file": "data/phone-summary.csv"}], "undone": "第二次观察尚未完成。", "decide": ["是否延长观察时间？"], "suggested_assessment": {"status": "待定", "reason": "样本很少，需要重复观察。"}}), flush=True)
    elif op == "complete":'''))
root=scene.root
card=cards.new_card(root,'seedling-height')
card.write_text(card.read_text().replace("name    = ''", "name    = 'Seedling height'"))
from test_v8_phase2 import ATTEMPTS_TOML
(root/'research').mkdir(exist_ok=True)
(root/'.researchos/attempts.toml').write_text(ATTEMPTS_TOML.replace('file = "map.md"','file = "research/attempts.md"'))
(root/'research/attempts.md').write_text('# Garden pilot\n\n## Attempt timeline\n\n| # | Date | Path | Variables | Result | Verdict |\n|---|---|---|---|---|---|\n')
scene.write_tasks([])
profiles.set_agents([{'runner':'codex','model':'gpt-6.1-sol'}])
registry.register(root,scene.pid,label='Garden pilot')
for directory in ('research/results','references','figures'):
    (root/directory).mkdir(parents=True,exist_ok=True)
(root/'data').mkdir(exist_ok=True)
(root/'data/phone-summary.csv').write_text('group,mean\nmorning,3\n')
with zipfile.ZipFile(root/'references/field-guide.docx','w') as doc:
    doc.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Fictional field guide: count each tray twice.</w:t></w:r></w:p></w:body></w:document>')
(root/'research/overview.md').write_text('# Garden pilot\n\nDoes morning light affect seedling height?\n\nThese observations are fictional test data.\n')
(root/'references/pilot.bib').write_text('@article{pilot, title={A fictional guide to seedling observations}, author={Example, Alex}, year={2024}, abstract={This fictional abstract is used to verify reading on a small phone screen.}}')
(root/'figures/pilot.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="220"><rect width="360" height="220" fill="#f7f3e9"/><text x="16" y="28" font-size="15">Fictional seedling observations</text><rect x="70" y="70" width="70" height="120" fill="#9a6a4d"/><rect x="220" y="85" width="70" height="105" fill="#838b72"/></svg>')
report='research/results/'+'a'*32+'.md'
(root/report).write_text('# Pilot observations\n\nThe two trays differed slightly in height.\n\n[View the figure](../../figures/pilot.svg)\n')
research_records.save(root,{'report':report,'revision':None,'context':{'question':'Does morning light affect growth?','finding':'A small difference in this fictional pilot.','limits':'Only two trays were observed.','materials':['figures/pilot.svg','references/field-guide.docx'],'references':['references/pilot.bib'],'purposes':{'figures/pilot.svg':'Compare the pilot observations.'}}})
httpd=server.build_server(root,0,session='temporary-mobile-qa-session')
server.attempts_write_payload(root,{'op':'append','number':'1','fields':{'description':'比较晨光与遮阴','verdict':'🕒','date':'10-31'}},httpd.watcher)
manager=httpd.agents
original_start, original_reply=manager.start,manager.reply
def start(*args,**kwargs):
    scene.scenario([init_step(),{'op':'ask','question':'Which tray should I compare first?'},finish_step('Asked')],runner='codex',task_id=args[2])
    return original_start(*args,**kwargs)
def reply(*args,**kwargs):
    parent=manager._load(args[1],args[2])
    scene.scenario([init_step(),{'op':'research_complete'},finish_step()],runner='codex',task_id=parent['task_id'])
    return original_reply(*args,**kwargs)
manager.start,manager.reply=start,reply
server.agents_payload=lambda:{'agents':[{'runner':'codex','model':'gpt-6.1-sol','owner':'agent:codex:gpt-6.1-sol','label':'Codex · gpt-6.1-sol','available':True,'mcp':True}],'reasoning_efforts':{}}
server.agents_models_payload=lambda query:{'runner':'codex','models':['gpt-6.1-sol','gpt-6-sol'],'reasoning_efforts':{'gpt-6.1-sol':['low','medium','high'],'gpt-6-sol':['low','medium','high']}}
controller=httpd.mobile
controller.start('127.0.0.1',0)
config={'engine':httpd.server_address[1],'gateway':controller.status()['port'],'code':controller.pairing('127.0.0.1')['connection_code'],'certificate':str(controller.store.directory/'certificate.pem'),'fingerprint':controller.fingerprint,'project':str(root)}
path=base/'config.json'
path.write_text(json.dumps(config));path.chmod(0o600)
print('Mobile QA fixture ready',flush=True)
try:httpd.serve_forever()
finally:httpd.server_close();scene.manager.shutdown();monkey.undo()
