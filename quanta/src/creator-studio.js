import * as THREE from 'three';
import { clampPlayCameraDistance, findSpawnHeight } from './creator-physics.js';
import { normalizePlaytestStats, updatePlaytestStats } from './creator-progress.js';
import { createHistory } from './creator-history.js';
import { createPastedDescriptor } from './creator-clipboard.js';
import { clampGroupTranslation } from './creator-selection.js';
import { traceTerrainCells, expandTerrainBrushCells, sculptTerrainHeights, computeTerrainCornerHeights } from './terrain-brush.js';
import { normalizeAtmosphere } from './creator-atmosphere.js';
import { createOperationGate } from './creator-operations.js';
import { filterCreatorWorlds, summarizeCreatorWorlds, removeCreatorWorld } from './creator-worlds.js';
import { validateWorldForPublishing, validatePlaytestEvidence } from './creator-publish-checks.js';
import { analyzeWorldPerformance } from './creator-performance.js';
import { validateCreatorImport, serializeCreatorProject, validateCreatorDraftList, validateCreatorCloudDraft } from './creator-import.js';
import { getDeviceRenderProfile } from './device-performance.js';
import { createCreatorPlaytestMotion, getCreatorPlaytestMotionPosition } from './creator-gameplay.js';
import { validateGameplayProgram, runGameplayEvent } from './creator-scripting.js';

const PROJECTS_KEY='quanta_creator_projects_v1';
const SHOWCASE_KEY='quanta_creator_showcase_v1';
const MAX_OBJECTS=120;
const TYPES=new Set(['box','sphere','cylinder','cone','torus','spawn','checkpoint','star','key','door','goal','hazard']);
const GENRES=new Set(['Adventure','Obby','Racing','Sandbox','Social','Puzzle','Other']);
const PALETTE=['#67dfff','#9d82ff','#ffb86b','#6ee7a8','#ff7ca8','#e9edf5','#5e7188','#252f45'];
const makeId=()=>globalThis.crypto?.randomUUID?.()||('q-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10));
const clean=(v,n)=>String(v==null?'':v).replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n);
const validHex=v=>typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v);
const read=(key,fallback)=>{try{const v=JSON.parse(localStorage.getItem(key)||'null');return v==null?fallback:v}catch{return fallback}};

export function createCreatorStudio({toast=()=>{},onOpen=()=>{},getSession=()=>null,getApiBase=()=>window.location.origin,requestApi=()=>Promise.reject(new Error('Account server unavailable'))}={}){
 const nav=document.querySelector('.nav');
 const launch=document.createElement('button');launch.type='button';launch.id='creatorStudioTab';launch.textContent='CREATE';launch.setAttribute('aria-label','Open QUANTA Creator Studio');
 if(nav)nav.insertBefore(launch,document.querySelector('#plusTab')||null);
 const style=document.createElement('style');
 style.textContent=[
 '.qs-panel{position:fixed;z-index:80;inset:0;background:radial-gradient(ellipse at 50% 0%,#213c5d,#06111f 68%);color:#edf7ff;display:none;overflow:auto;font-family:Inter,ui-sans-serif,system-ui,sans-serif}',
 '.qs-panel.qs-open{display:flex;flex-direction:column}.qs-panel.qs-testing .qs-side,.qs-panel.qs-testing .qs-toolbar{display:none}.qs-panel.qs-testing .qs-body{grid-template-columns:1fr}.qs-panel.qs-testing .qs-stage{height:calc(100dvh - 90px);min-height:0}.qs-panel.qs-testing .qs-head .qs-actions button:not([data-action=close]):not([data-action=test]){display:none}.qs-panel.qs-testing .qs-stage-wrap{height:calc(100dvh - 100px)}.qs-panel.qs-testing .qs-stage{height:100%;min-height:0}.qs-panel.qs-testing .qs-stage-hint{top:12px;bottom:auto}.qs-head{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:15px 20px;border-bottom:1px solid #ffffff20;background:#071522cc;position:sticky;top:0;z-index:3}',
 '.qs-brand{font-weight:950;letter-spacing:.13em}.qs-sub{font-size:10px;color:#91afc3;letter-spacing:.12em;margin-top:3px}.qs-actions,.qs-toolbar{display:flex;gap:7px;flex-wrap:wrap;align-items:center}',
 '.qs-panel button,.qs-panel input,.qs-panel select,.qs-panel textarea{font:inherit}.qs-panel button{border:1px solid #ffffff2a;background:#10243a;color:#eaf7ff;border-radius:10px;padding:9px 12px;cursor:pointer}.qs-panel button:hover{border-color:#75dcff;background:#173653}',
 '.qs-panel button.qs-primary{background:linear-gradient(110deg,#62ddff,#9381ff);color:#08111d;border:0;font-weight:900}.qs-panel button.qs-danger{border-color:#ff718044;color:#ffabb5}',
 '.qs-body{display:grid;grid-template-columns:minmax(0,1fr) 290px;gap:14px;padding:14px;min-height:0;flex:1}.qs-stage-wrap{min-width:0;display:flex;flex-direction:column;gap:10px}',
 '.qs-stage{position:relative;min-height:420px;flex:1;border:1px solid #ffffff24;border-radius:17px;overflow:hidden;background:linear-gradient(180deg,#152a43,#071522)}.qs-stage canvas{width:100%;height:100%;display:block;touch-action:none}',
 '.qs-stage-hint{position:absolute;left:12px;bottom:12px;padding:8px 11px;border:1px solid #ffffff20;border-radius:9px;background:#061321c9;color:#a9c8dc;font-size:10px;pointer-events:none}',
 '.qs-side{display:flex;flex-direction:column;gap:12px;min-width:0}.qs-card{padding:13px;border:1px solid #ffffff24;border-radius:15px;background:#0b1b2bdc}.qs-card h3{font-size:11px;letter-spacing:.14em;color:#8fdfff;margin:0 0 10px}',
 '.qs-field{display:flex;flex-direction:column;gap:5px;margin:8px 0}.qs-field label{font-size:10px;color:#9eb8ca;font-weight:800;letter-spacing:.08em}.qs-field input,.qs-field select,.qs-field textarea{width:100%;min-width:0;border:1px solid #ffffff2a;border-radius:9px;background:#061321;color:#effaff;padding:9px;outline:none}',
 '.qs-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.qs-palette{display:flex;gap:6px;flex-wrap:wrap}.qs-swatch{width:25px;height:25px;padding:0!important;border-radius:50%!important;border:2px solid #ffffff33!important}.qs-swatch[aria-pressed=true]{outline:2px solid #fff;outline-offset:2px}',
 '.qs-object-list{display:flex;flex-direction:column;gap:5px;max-height:170px;overflow:auto}.qs-object{display:flex;justify-content:space-between;gap:8px;text-align:left;font-size:11px;padding:8px 10px!important}.qs-object[aria-pressed=true]{border-color:#76dcff;background:#15364c}.qs-object small{color:#83abc1}.qs-play-controls{display:none;position:absolute;left:14px;right:14px;bottom:14px;align-items:flex-end;justify-content:space-between;pointer-events:none;z-index:5}.qs-panel.qs-testing .qs-play-controls{display:flex}.qs-play-pad{display:grid;grid-template-columns:42px 42px 42px;grid-template-rows:42px 42px;gap:4px;pointer-events:auto}.qs-play-pad button,.qs-play-jump{background:#071725cc!important;border:1px solid #7bdfff99!important;touch-action:none;user-select:none}.qs-play-pad button[data-play-key=w]{grid-column:2}.qs-play-pad button[data-play-key=a]{grid-column:1;grid-row:2}.qs-play-pad button[data-play-key=s]{grid-column:2;grid-row:2}.qs-play-pad button[data-play-key=d]{grid-column:3;grid-row:2}.qs-play-actions{display:flex;flex-direction:column;gap:8px;align-items:flex-end;pointer-events:auto}.qs-play-camera{display:flex;gap:6px;pointer-events:auto}.qs-play-zoom{width:38px;height:34px;padding:0!important;border:1px solid #79dfff99!important;background:#071725dd!important;color:#eaf8ff!important;font-size:17px!important;font-weight:900!important}.qs-play-respawn{font-size:10px!important;padding:8px 12px!important;background:#071725dd!important;border:1px solid #9d82ff99!important}.qs-play-jump{pointer-events:auto;border-radius:50%!important;width:68px;height:68px;font-size:11px;font-weight:900!important}.qs-status{color:#9db8c9;font-size:10px;line-height:1.5;min-height:15px}.qs-project-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px}',
 '@media(max-width:850px){.qs-body{grid-template-columns:minmax(0,1fr) 250px}.qs-stage{min-height:350px}}',
 '@media(max-width:680px){.qs-head{align-items:flex-start;padding:12px}.qs-head .qs-actions{justify-content:flex-end}.qs-head .qs-actions button{font-size:10px;padding:8px}.qs-body{display:flex;flex-direction:column;padding:9px}.qs-stage{height:42vh;min-height:280px;flex:none}.qs-side{display:grid;grid-template-columns:1fr 1fr}.qs-card:first-child{grid-column:1/-1}.qs-object-list{max-height:140px}.qs-sub{display:none}}'
 ].join('');
 document.head.appendChild(style);
 const panel=document.createElement('section');panel.className='qs-panel';panel.id='quantaCreatorStudio';panel.setAttribute('aria-label','QUANTA Creator Studio');
 panel.innerHTML='<div class="qs-head"><div><div class="qs-brand">QUANTA / CREATOR STUDIO</div><div class="qs-sub">BUILD A 3D SCENE · SAVE PROJECTS · SHARE A LOCAL SHOWCASE</div></div><div class="qs-actions"><button type="button" data-action="undo" disabled>↶ UNDO</button><button type="button" data-action="redo" disabled>↷ REDO</button><button type="button" data-action="new">＋ NEW</button><button type="button" data-action="save" class="qs-primary">SAVE PROJECT</button><button type="button" data-action="export">EXPORT</button><button type="button" data-action="import">IMPORT</button><button type="button" data-action="test" class="qs-primary">▶ PLAYTEST</button><button type="button" data-action="close">✕ CLOSE</button></div></div><div class="qs-body"><div class="qs-stage-wrap"><div class="qs-toolbar"><button type="button" data-add="box">＋ CUBE</button><button type="button" data-add="sphere">＋ SPHERE</button><button type="button" data-add="cylinder">＋ CYLINDER</button><button type="button" data-add="cone">＋ CONE</button><button type="button" data-add="torus">＋ RING</button><button type="button" data-add="spawn">＋ SPAWN</button><button type="button" data-add="checkpoint">＋ CHECKPOINT</button><button type="button" data-add="star">＋ STAR</button><button type="button" data-add="goal">＋ GOAL</button><button type="button" data-add="hazard">＋ RESET ZONE</button><button type="button" data-action="moving-platform">＋ MOVING PLATFORM</button><button type="button" data-action="moving-hazard">＋ MOVING HAZARD</button><button type="button" data-add="key">＋ KEY</button><button type="button" data-add="door">＋ LOCKED DOOR</button><button type="button" data-action="template-puzzle">PUZZLE KIT</button><button type="button" data-action="template-obby">OBBY KIT</button><button type="button" data-action="template-castle">CASTLE KIT</button><button type="button" data-action="template-race">RACE GATES</button><button type="button" data-action="template-forest">FOREST GROVE</button><button type="button" data-action="template-desert">DESERT RUINS</button><button type="button" data-action="template-snow">SNOWFIELD</button><button type="button" data-action="duplicate">DUPLICATE</button><button type="button" data-action="delete" class="qs-danger">DELETE</button><button type="button" data-action="reset-camera">RESET VIEW</button><button type="button" data-action="snap" aria-pressed="true">SNAP: ON</button><button type="button" data-action="move-axis">MOVE: XZ</button><button type="button" data-action="terrain-toggle">TERRAIN: OFF</button><select id="qsTerrainMaterial" aria-label="Terrain material"><option value="#4d9854">GRASS</option><option value="#c6a46a">SAND</option><option value="#777f8b">STONE</option><option value="#e4f3fa">SNOW</option><option value="#c95c37">LAVA ROCK</option></select><select id="qsTerrainLayer" aria-label="Terrain height layer"><option value="0">LAYER 0</option><option value="1">LAYER 1</option><option value="2">LAYER 2</option><option value="3">LAYER 3</option><option value="4">LAYER 4</option></select><select id="qsTerrainMode" aria-label="Terrain brush mode"><option value="paint">PAINT</option><option value="raise">RAISE</option><option value="lower">LOWER</option><option value="smooth">SMOOTH</option></select><label class="qs-terrain-size" for="qsTerrainRadius">BRUSH <output id="qsTerrainRadiusValue">1</output></label><input id="qsTerrainRadius" type="range" min="0" max="3" step="1" value="1" aria-label="Terrain brush radius"><label class="qs-terrain-size" for="qsTerrainStrength">STRENGTH <output id="qsTerrainStrengthValue">0.22</output></label><input id="qsTerrainStrength" type="range" min="0.05" max="0.6" step="0.01" value="0.22" aria-label="Terrain sculpt strength"></div><div class="qs-stage" id="qsStage"><div class="qs-stage-hint">DRAG TO ORBIT · SCROLL TO ZOOM · CTRL/⌘ OR SHIFT-CLICK TO MULTI-SELECT</div></div><div class="qs-toolbar"><button type="button" data-action="publish" class="qs-primary">PUBLISH TO LOCAL SHOWCASE</button><span class="qs-status" id="qsStatus" role="status">Ready to build.</span></div></div><aside class="qs-side"><div class="qs-card"><h3>PROJECT</h3><div class="qs-field"><label for="qsProjectName">WORLD NAME</label><input id="qsProjectName" maxlength="36" value="My First World"></div><div class="qs-field"><label for="qsDescription">DESCRIPTION</label><textarea id="qsDescription" rows="2" maxlength="180" placeholder="Describe your world"></textarea></div><div class="qs-field"><label for="qsGenre">WORLD GENRE</label><select id="qsGenre"><option>Adventure</option><option>Obby</option><option>Racing</option><option>Sandbox</option><option>Social</option><option>Puzzle</option><option>Other</option></select></div><div class="qs-field"><label for="qsSavedProjects">OPEN SAVED PROJECT</label><div class="qs-project-row"><select id="qsSavedProjects"><option value="">No saved projects</option></select><button type="button" data-action="open">OPEN</button></div></div><div class="qs-status" id="qsProjectInfo">Unsaved project · changes stay in this browser until saved.</div></div><div class="qs-card"><h3>OBJECT INSPECTOR</h3><div class="qs-field"><label for="qsObjectName">OBJECT NAME</label><input id="qsObjectName" maxlength="28" placeholder="Select an object" disabled></div><div class="qs-row"><div class="qs-field"><label for="qsX">X</label><input id="qsX" type="number" step=".25" min="-40" max="40" disabled></div><div class="qs-field"><label for="qsY">Y</label><input id="qsY" type="number" step=".25" min="0" max="40" disabled></div><div class="qs-field"><label for="qsZ">Z</label><input id="qsZ" type="number" step=".25" min="-40" max="40" disabled></div></div><div class="qs-field"><label for="qsScale">UNIFORM SCALE</label><input id="qsScale" type="number" min=".25" max="8" step=".25" disabled></div><div class="qs-field"><label for="qsRotationY">ROTATION Y (DEGREES)</label><input id="qsRotationY" type="number" min="-360" max="360" step="15" disabled></div><div class="qs-field"><label>COLOUR</label><div class="qs-palette" id="qsPalette"></div></div><div class="qs-status" id="qsInspectorStatus">Select an object in the 3D viewport or object list to edit it.</div></div><div class="qs-card"><h3>SCENE OBJECTS <small id="qsObjectCount"></small></h3><div class="qs-object-list" id="qsObjectList"></div></div><div class="qs-card"><h3>LOCAL SHOWCASE</h3><div class="qs-status" id="qsShowcaseList">No worlds published on this browser yet.</div><div class="qs-status">Local showcase is visible only on this device. Public publishing needs a hosted QUANTA server.</div></div></aside></div>';
 document.body.appendChild(panel);
 const $=s=>panel.querySelector(s),stage=$('#qsStage'),status=$('#qsStatus'),projectInfo=$('#qsProjectInfo'),nameInput=$('#qsProjectName'),descriptionInput=$('#qsDescription'),genreInput=$('#qsGenre'),projectSelect=$('#qsSavedProjects'),objectList=$('#qsObjectList'),objectCount=$('#qsObjectCount');
 const inspectorInputs=[$('#qsObjectName'),$('#qsX'),$('#qsY'),$('#qsZ'),$('#qsScale'),$('#qsRotationY')];
 let gameplayProgram={events:[]},gameplayState={flags:Object.create(null),score:0};
 let publishedWorldId=null,publishedWorldRevision=null,cloudProjectId=null,cloudProjectRevision=null,cloudDraftRefreshVersion=0,onlineCatalogRequestVersion=0,onlineCatalogWorlds=[],onlineCreatorWorlds=[],showingMyWorldsOnly=false;
 const cloudOperationGate=createOperationGate(),onlineMutationGate=createOperationGate();
 const showcaseCard=$('#qsShowcaseList').parentElement;
 const apiField=document.createElement('div');apiField.className='qs-field';const apiLabel=document.createElement('label');apiLabel.textContent='ACCOUNT SERVER ORIGIN';const apiInput=document.createElement('input');apiInput.type='url';apiInput.value=localStorage.getItem('quanta_account_api_v1')||getApiBase();apiInput.placeholder='https://your-quanta-server.example';apiField.append(apiLabel,apiInput);
 const onlineActions=document.createElement('div');onlineActions.className='qs-toolbar';const publishOnlineButton=document.createElement('button');publishOnlineButton.type='button';publishOnlineButton.textContent='PUBLISH ONLINE';publishOnlineButton.className='qs-primary';const refreshOnlineButton=document.createElement('button');refreshOnlineButton.type='button';refreshOnlineButton.textContent='REFRESH ONLINE';const myWorldsButton=document.createElement('button');myWorldsButton.type='button';myWorldsButton.textContent='MY WORLDS: 0/5';myWorldsButton.setAttribute('aria-pressed','false');const unpublishOnlineButton=document.createElement('button');unpublishOnlineButton.type='button';unpublishOnlineButton.textContent='UNPUBLISH';unpublishOnlineButton.className='qs-danger';unpublishOnlineButton.disabled=true;onlineActions.append(publishOnlineButton,refreshOnlineButton,myWorldsButton,unpublishOnlineButton);
 const creatorPreflight=document.createElement('div');creatorPreflight.className='qs-status';creatorPreflight.setAttribute('aria-live','polite');creatorPreflight.textContent='PUBLISH CHECK · Validation runs before every online publication.';onlineActions.after(creatorPreflight);
 const creatorAnalytics=document.createElement('div');creatorAnalytics.className='qs-status';creatorAnalytics.setAttribute('aria-live','polite');creatorAnalytics.textContent='CREATOR SNAPSHOT · refresh the catalog to calculate your published-world summary.';const onlineCatalog=document.createElement('div');onlineCatalog.className='qs-object-list';onlineCatalog.style.maxHeight='150px';onlineCatalog.textContent='Connect a hosted server to browse public worlds.';showcaseCard.append(apiField,onlineActions,creatorAnalytics,onlineCatalog);
 const scriptingCard=document.createElement('div');scriptingCard.className='qs-card';scriptingCard.innerHTML='<h3>GAMEPLAY RULES · SAFE SCRIPTING</h3><div class="qs-status">Use JSON events: start, checkpoint, collect, finish. Actions: set-flag, add-score, show-message. No JavaScript execution.</div><div class="qs-field"><label for="qsGameplayProgram">EVENT PROGRAM (JSON)</label><textarea id="qsGameplayProgram" rows="9" spellcheck="false"></textarea></div><div class="qs-toolbar"><button type="button" id="qsValidateGameplay">VALIDATE RULES</button><span class="qs-status" id="qsGameplayStatus" role="status"></span></div>';
 panel.querySelector('.qs-side').append(scriptingCard);
 const gameplayEditor=scriptingCard.querySelector('#qsGameplayProgram'),gameplayStatus=scriptingCard.querySelector('#qsGameplayStatus');
 const defaultGameplayText=JSON.stringify({events:[{on:'start',actions:[{type:'show-message',text:'Welcome to your world!'}]},{on:'collect',actions:[{type:'add-score',amount:10}]},{on:'finish',actions:[{type:'show-message',text:'Level complete!'}]}]},null,2);
 gameplayEditor.value=defaultGameplayText;gameplayProgram=JSON.parse(defaultGameplayText);gameplayStatus.textContent='Default rules ready · validate after editing.';
 scriptingCard.querySelector('#qsValidateGameplay').addEventListener('click',()=>{try{const parsed=JSON.parse(gameplayEditor.value);if(!validateGameplayProgram(parsed))throw new Error();gameplayProgram=parsed;gameplayStatus.textContent='Valid · '+parsed.events.length+' event rules. Saved with this local project.';setStatus('Gameplay rules validated.')}catch{gameplayStatus.textContent='Invalid rules. Check JSON, trigger names, and supported actions.';setStatus('Gameplay rules were not changed.')}});
 const cloudCard=document.createElement('div');cloudCard.className='qs-card';cloudCard.innerHTML='<h3>PRIVATE CLOUD DRAFTS</h3><div class="qs-field"><label for="qsCloudProjects">YOUR SAVED DRAFTS</label><select id="qsCloudProjects"><option value="">Sign in to see cloud drafts</option></select></div><div class="qs-toolbar"><button type="button" id="qsCloudSave" class="qs-primary">SAVE CLOUD DRAFT</button><button type="button" id="qsCloudLoad">OPEN DRAFT</button><button type="button" id="qsCloudDelete" class="qs-danger">DELETE DRAFT</button></div><div class="qs-status" id="qsCloudStatus">Private to your QUANTA account · up to 30 drafts.</div>';panel.querySelector('.qs-side').append(cloudCard);
 const cloudProjectSelect=cloudCard.querySelector('#qsCloudProjects'),cloudStatus=cloudCard.querySelector('#qsCloudStatus'),cloudSaveButton=cloudCard.querySelector('#qsCloudSave'),cloudLoadButton=cloudCard.querySelector('#qsCloudLoad'),cloudDeleteButton=cloudCard.querySelector('#qsCloudDelete');
 const cloudConflictPanel=document.createElement('section');cloudConflictPanel.className='qs-card';cloudConflictPanel.hidden=true;cloudConflictPanel.setAttribute('aria-live','polite');cloudConflictPanel.setAttribute('aria-atomic','true');cloudConflictPanel.innerHTML='<h3>SAVE CONFLICT COMPARISON</h3><div class="qs-status">Your local work and the latest cloud draft are shown separately. Neither copy is changed by this comparison.</div><div class="qs-row" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:9px"><div class="qs-card"><h3>LOCAL COPY</h3><div class="qs-status" data-conflict-local></div></div><div class="qs-card"><h3>CLOUD COPY</h3><div class="qs-status" data-conflict-cloud></div></div></div><div class="qs-status" data-conflict-diff style="margin-top:8px"></div><div class="qs-status" style="margin-top:8px">OPEN DRAFT replaces the editor with the cloud copy. Keep your local work by leaving this editor open.</div><div class="qs-toolbar"><button type="button" data-conflict-keep>KEEP LOCAL COPY OPEN</button></div>';
 cloudCard.append(cloudConflictPanel);
 const cloudConflictLocal=cloudConflictPanel.querySelector('[data-conflict-local]'),cloudConflictCloud=cloudConflictPanel.querySelector('[data-conflict-cloud]'),cloudConflictDiff=cloudConflictPanel.querySelector('[data-conflict-diff]'),cloudConflictKeepButton=cloudConflictPanel.querySelector('[data-conflict-keep]');
 cloudConflictKeepButton.addEventListener('click',()=>{hideCloudConflictComparison();cloudStatus.textContent='Local copy kept open. The cloud draft was not changed.'});
 function showCloudConflictComparison(local,cloud){
  cloudConflictLocal.textContent=[local.name,local.description||'No description',local.genre||'Other',(Array.isArray(local.objects)?local.objects.length:0)+' scene objects','Local editor copy'].join('\\n');
  cloudConflictCloud.textContent=[cloud.name,cloud.description||'No description',cloud.genre||'Other',cloud.objects.length+' scene objects','Cloud revision '+cloud.revision].join('\\n');
  cloudConflictLocal.style.whiteSpace='pre-line';cloudConflictCloud.style.whiteSpace='pre-line';cloudConflictDiff.textContent=JSON.stringify(local.objects)===JSON.stringify(cloud.objects)?'Scene data matches. The conflict is due to the cloud revision changing.':'Scene data differs between the local and cloud copies.';cloudConflictPanel.hidden=false;
 }
 function hideCloudConflictComparison(){cloudConflictPanel.hidden=true;cloudConflictLocal.textContent='';cloudConflictCloud.textContent=''}

 const playtestRecordCard=document.createElement('div');playtestRecordCard.className='qs-card';playtestRecordCard.innerHTML='<h3>PLAYTEST RECORD</h3><div class="qs-status" id="qsPlaytestRecord" role="status">Save or playtest a project to build a record.</div>';panel.querySelector('.qs-side').append(playtestRecordCard);
 const playtestRecordStatus=playtestRecordCard.querySelector('#qsPlaytestRecord');
 const performanceCard=document.createElement('div');performanceCard.className='qs-card';performanceCard.innerHTML='<h3>WORLD OPTIMISATION</h3><div class="qs-status" id="qsPerformanceAnalysis" role="status" aria-live="polite">Scene analysis will appear as you build.</div>';panel.querySelector('.qs-side').append(performanceCard);
 const performanceStatus=performanceCard.querySelector('#qsPerformanceAnalysis');
 function renderPerformanceAnalysis(){
  const report=analyzeWorldPerformance(objects.map(descriptorFor));
  const distribution=Object.entries(report.typeCounts).map(([type,count])=>type.toUpperCase()+' '+count).join(' · ')||'none';
  performanceStatus.textContent='STATIC ESTIMATE · '+report.level.toUpperCase()+' COMPLEXITY · '+report.objectCount+' OBJECTS · '+report.terrainTiles+' TERRAIN TILES · ~'+report.estimatedTriangles.toLocaleString()+' TRIANGLES · '+report.colorCount+' COLOURS · '+distribution+' · '+report.recommendations.join(' ');
 }
 const renderProfile=getDeviceRenderProfile({deviceMemory:navigator.deviceMemory,hardwareConcurrency:navigator.hardwareConcurrency,pixelRatio:window.devicePixelRatio||1});
 let renderer;
 try{renderer=new THREE.WebGLRenderer({antialias:renderProfile.antialias,alpha:false,powerPreference:'high-performance'})}catch{status.textContent='3D renderer unavailable. Enable WebGL to use Creator Studio.'}
 if(renderer){renderer.setPixelRatio(renderProfile.pixelRatio);renderer.setSize(800,540,false);renderer.shadowMap.enabled=renderProfile.shadows;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;stage.prepend(renderer.domElement)}
 const scene=new THREE.Scene();scene.background=new THREE.Color(0x91b9d1);scene.fog=new THREE.Fog(0x91b9d1,45,110);
 const camera=new THREE.PerspectiveCamera(52,1,.1,200);scene.add(new THREE.HemisphereLight(0xe1f5ff,0x53617b,2.2));
 const sun=new THREE.DirectionalLight(0xfff0d7,3);sun.position.set(-12,20,9);sun.castShadow=renderProfile.shadows;scene.add(sun);
 const lightingCard=document.createElement('div');lightingCard.className='qs-card';lightingCard.innerHTML='<h3>WORLD ATMOSPHERE</h3><div class="qs-field"><label for="qsLightingPreset">SKY & LIGHTING PRESET</label><select id="qsLightingPreset"><option value="day">Bright Day</option><option value="sunset">Warm Sunset</option><option value="night">Midnight</option><option value="mist">Misty Morning</option></select></div><div class="qs-field"><label for="qsSunIntensity">SUN INTENSITY · <output id="qsSunIntensityValue">3.0</output></label><input id="qsSunIntensity" type="range" min="0.1" max="4" step="0.1" value="3"></div><div class="qs-field"><label for="qsSunAzimuth">SUN DIRECTION · <output id="qsSunAzimuthValue">315°</output></label><input id="qsSunAzimuth" type="range" min="0" max="355" step="5" value="315"></div><div class="qs-field"><label for="qsSunElevation">SUN HEIGHT · <output id="qsSunElevationValue">55°</output></label><input id="qsSunElevation" type="range" min="10" max="85" step="5" value="55"></div><label class="qs-check"><input id="qsFogToggle" type="checkbox" checked> Enable distance fog</label><div class="qs-status" id="qsLightingStatus" role="status">Bright Day · clear blue sky</div>';panel.querySelector('.qs-side').append(lightingCard);
 const lightingPreset=lightingCard.querySelector('#qsLightingPreset'),fogToggle=lightingCard.querySelector('#qsFogToggle'),lightingStatus=lightingCard.querySelector('#qsLightingStatus'),sunIntensity=lightingCard.querySelector('#qsSunIntensity'),sunAzimuth=lightingCard.querySelector('#qsSunAzimuth'),sunElevation=lightingCard.querySelector('#qsSunElevation');
 const atmospherePresets={day:{sky:0x91b9d1,fog:0x91b9d1,near:45,far:110,hemi:2.2,sun:3,sunColor:0xfff0d7,label:'Bright Day · clear blue sky'},sunset:{sky:0xd88768,fog:0xd88768,near:32,far:95,hemi:1.35,sun:2.1,sunColor:0xffa66b,label:'Warm Sunset · golden lighting'},night:{sky:0x101b36,fog:0x182746,near:24,far:85,hemi:.55,sun:.35,sunColor:0x9bb8ff,label:'Midnight · cool low light'},mist:{sky:0xb8c8c5,fog:0xb8c8c5,near:12,far:62,hemi:2.5,sun:1.1,sunColor:0xe5f0e8,label:'Misty Morning · soft diffused light'}};
 const hemisphere=scene.children.find(child=>child.isHemisphereLight);
 function applyAtmosphere(){const preset=atmospherePresets[lightingPreset.value]||atmospherePresets.day;const intensity=Number(sunIntensity.value),azimuth=THREE.MathUtils.degToRad(Number(sunAzimuth.value)),elevation=THREE.MathUtils.degToRad(Number(sunElevation.value));scene.background.setHex(preset.sky);sun.color.setHex(preset.sunColor);sun.intensity=Number.isFinite(intensity)?THREE.MathUtils.clamp(intensity,.1,4):preset.sun;sun.position.set(-Math.cos(azimuth)*Math.cos(elevation)*24,Math.sin(elevation)*24,Math.sin(azimuth)*Math.cos(elevation)*24);hemisphere.intensity=preset.hemi;scene.fog=fogToggle.checked?new THREE.Fog(preset.fog,preset.near,preset.far):null;lightingCard.querySelector('#qsSunIntensityValue').textContent=sunIntensity.value;lightingCard.querySelector('#qsSunAzimuthValue').textContent=sunAzimuth.value+'°';lightingCard.querySelector('#qsSunElevationValue').textContent=sunElevation.value+'°';lightingStatus.textContent=preset.label+' · '+sunIntensity.value+' intensity · fog '+(fogToggle.checked?'on':'off')}
 [lightingPreset,fogToggle,sunIntensity,sunAzimuth,sunElevation].forEach(control=>control.addEventListener('input',applyAtmosphere));
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(100,100),new THREE.MeshStandardMaterial({color:0x243b4b,roughness:.92}));ground.rotation.x=-Math.PI/2;ground.position.y=-.08;ground.receiveShadow=true;scene.add(ground);
 const grid=new THREE.GridHelper(80,80,0x5dacc4,0x35556c);grid.position.y=-.045;scene.add(grid);
 const objectsRoot=new THREE.Group();scene.add(objectsRoot);
 const playAvatar=new THREE.Group();playAvatar.visible=false;scene.add(playAvatar);
 const avatarMat=new THREE.MeshStandardMaterial({color:0x49c9ee,roughness:.5,metalness:.15});const avatarDark=new THREE.MeshStandardMaterial({color:0x142d43,roughness:.7});
 const avatarBody=new THREE.Mesh(new THREE.CylinderGeometry(.38,.38,.98,16),avatarMat);avatarBody.position.y=1.02;avatarBody.castShadow=true;playAvatar.add(avatarBody);
 const avatarHead=new THREE.Mesh(new THREE.SphereGeometry(.29,16,12),new THREE.MeshStandardMaterial({color:0xffd0a5,roughness:.8}));avatarHead.position.y=1.78;avatarHead.castShadow=true;playAvatar.add(avatarHead);
 const avatarPack=new THREE.Mesh(new THREE.BoxGeometry(.46,.5,.2),avatarDark);avatarPack.position.set(0,1.04,.32);playAvatar.add(avatarPack);
 const playControls=document.createElement('div');playControls.className='qs-play-controls';playControls.innerHTML='<div class="qs-play-pad"><button type="button" data-play-key="w" aria-label="Move forward">▲</button><button type="button" data-play-key="a" aria-label="Move left">◀</button><button type="button" data-play-key="s" aria-label="Move backward">▼</button><button type="button" data-play-key="d" aria-label="Move right">▶</button></div><div class="qs-play-actions"><div class="qs-play-camera"><button type="button" class="qs-play-zoom" data-play-action="zoom-in" aria-label="Zoom camera in">+</button><button type="button" class="qs-play-zoom" data-play-action="zoom-out" aria-label="Zoom camera out">−</button></div><button type="button" class="qs-play-respawn" data-play-action="respawn">RESPAWN</button><button type="button" class="qs-play-jump" data-play-key="jump">JUMP</button></div>';
 stage.append(playControls);
 const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2(),center=new THREE.Vector3(0,1,0);
 let yaw=.72,pitch=.62,distance=18,open=false,frameRequest=0,activeProjectId=null,selected=null,selectedObjects=new Set(),pointerDown=null,moveState=null,snapEnabled=true,moveAxis='xz',playMode=false,playYaw=0,playPitch=.12,playCameraDistance=7,playVelocity=0,playGrounded=true,playSupportMesh=null,playSupportPosition=new THREE.Vector3(),playCheckpoint={x:0,y:0,z:8},playCheckpointId='',playStarsCollected=0,playStarTotal=0,playKeysCollected=0,playKeyTotal=0,playDoorHintId='',playComplete=false,playGoalPrompted=false,playStartedAt=0,playProjectId='',playBestTime=null,lastPlayHudAt=0,playHazardCooldown=0,clipboardDescriptors=[],terrainMode=false,terrainLastCell=null,terrainStrokeBaseline=null,terrainStrokeAdded=0,terrainStrokeChanged=false;
 const playKeys={},clock=new THREE.Clock();
 const markerTypes=new Set(['spawn','checkpoint','star','key','goal','hazard']);
 const playHint=stage.querySelector('.qs-stage-hint');
 const objects=[];
 const geometryFor=type=>type==='sphere'?new THREE.SphereGeometry(.75,24,16):type==='cylinder'?new THREE.CylinderGeometry(.65,.65,1.5,24):type==='cone'?new THREE.ConeGeometry(.8,1.6,24):type==='torus'?new THREE.TorusGeometry(.72,.22,12,28):type==='spawn'?new THREE.TorusGeometry(.85,.13,10,24):type==='checkpoint'?new THREE.TorusGeometry(1,.13,10,24):type==='star'?new THREE.OctahedronGeometry(.62,0):type==='key'?new THREE.TorusGeometry(.45,.14,10,24):type==='door'?new THREE.BoxGeometry(1.2,2.8,.35):type==='goal'?new THREE.TorusGeometry(1.6,.16,12,32):type==='hazard'?new THREE.CylinderGeometry(1.25,1.25,.16,24):new THREE.BoxGeometry(1.25,1.25,1.25);
 const descriptorFor=mesh=>({id:mesh.userData.objectId,type:mesh.userData.type,name:clean(mesh.userData.name,28)||'Object',x:Number(mesh.position.x.toFixed(3)),y:Number(mesh.position.y.toFixed(3)),z:Number(mesh.position.z.toFixed(3)),scale:Number(mesh.scale.x.toFixed(3)),rotationY:Number(THREE.MathUtils.radToDeg(mesh.rotation.y).toFixed(2)),color:'#'+mesh.material.color.getHexString()});
 const terrainFinish=color=>color==='#4d9854'?{roughness:.96,metalness:0}:color==='#c6a46a'?{roughness:.9,metalness:0}:color==='#777f8b'?{roughness:.78,metalness:.08}:color==='#e4f3fa'?{roughness:.38,metalness:.04}:color==='#c95c37'?{roughness:.48,metalness:.18}:null;
 const makeMesh=item=>{const terrain=item.type==='box'&&item.name==='Terrain Tile',finish=terrain?terrainFinish(item.color):null;const material=new THREE.MeshStandardMaterial({color:item.color,roughness:finish?.roughness??.55,metalness:finish?.metalness??.12,emissive:terrain&&item.color==='#c95c37'?item.color:['spawn','checkpoint','star','key','goal'].includes(item.type)?item.color:0x000000,emissiveIntensity:terrain&&item.color==='#c95c37'?.16:['spawn','checkpoint','star','key','goal'].includes(item.type)?.28:0});const mesh=new THREE.Mesh(geometryFor(item.type),material);mesh.position.set(item.x,item.y,item.z);mesh.scale.setScalar(item.scale);mesh.rotation.y=THREE.MathUtils.degToRad(Number(item.rotationY)||0);if(item.type==='spawn'||item.type==='checkpoint')mesh.rotation.x=Math.PI/2;mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.objectId=item.id||makeId();mesh.userData.type=item.type;mesh.userData.name=item.name||item.type;mesh.userData.terrainTile=item.type==='box'&&mesh.userData.name==='Terrain Tile';return mesh};
 const refreshTerrainGeometry=()=>{
  const tiles=objects.filter(mesh=>mesh.userData.terrainTile);
  const corners=computeTerrainCornerHeights(tiles.map(mesh=>({x:mesh.position.x,z:mesh.position.z,y:mesh.position.y})));
  const byCell=new Map(corners.map(tile=>[Math.round(tile.x)+','+Math.round(tile.z)+','+tile.y.toFixed(3),tile]));
  for(const mesh of tiles){
   const geometry=new THREE.BoxGeometry(1.25,1.25,1.25);
   const position=geometry.attributes.position;
   const corner=byCell.get(Math.round(mesh.position.x)+','+Math.round(mesh.position.z)+','+mesh.position.y.toFixed(3));
   if(corner){
    for(let i=0;i<position.count;i++){
     if(position.getY(i)<.62)continue;
     const positiveX=position.getX(i)>=0,positiveZ=position.getZ(i)>=0;
     const height=positiveX
      ?(positiveZ?corner.positiveXPositiveZ:corner.positiveXNegativeZ)
      :(positiveZ?corner.negativeXPositiveZ:corner.negativeXNegativeZ);
     position.setY(i,(height-mesh.position.y)/Math.max(.01,mesh.scale.y));
    }
   }
   position.needsUpdate=true;geometry.computeVertexNormals();
   mesh.geometry.dispose();mesh.geometry=geometry;
  }
 };
 const setStatus=s=>{status.textContent=s};
 function normalizeProject(data){
  if(!data||typeof data!=='object'||!Array.isArray(data.objects)||data.objects.length>MAX_OBJECTS)throw new Error('Invalid project');
  const cleanObjects=data.objects.map(item=>{if(!item||!TYPES.has(item.type)||!validHex(item.color))throw new Error('Invalid object');if(![item.x,item.y,item.z,item.scale].every(Number.isFinite)||Math.abs(item.x)>40||item.y<0||item.y>40||Math.abs(item.z)>40||item.scale<.25||item.scale>8||item.rotationY!==undefined&&(!Number.isFinite(item.rotationY)||Math.abs(item.rotationY)>360))throw new Error('Invalid transform');return{id:makeId(),type:item.type,name:clean(item.name,28)||item.type,x:item.x,y:item.y,z:item.z,scale:item.scale,rotationY:Number(item.rotationY)||0,color:item.color}});
  const gameplay=data.gameplay===undefined?{events:[]}:data.gameplay;if(!validateGameplayProgram(gameplay))throw new Error('Invalid gameplay rules');
  return{id:makeId(),name:clean(data.name,36)||'Imported World',description:clean(data.description,180),genre:GENRES.has(data.genre)?data.genre:'Other',atmosphere:normalizeAtmosphere(data.atmosphere),objects:cleanObjects,gameplay,updatedAt:new Date().toISOString()};
 }
 function readProjects(){const v=read(PROJECTS_KEY,[]);return Array.isArray(v)?v.filter(p=>p&&typeof p.id==='string'&&Array.isArray(p.objects)&&p.objects.length<=MAX_OBJECTS).slice(0,30):[]}
 function readShowcase(){const v=read(SHOWCASE_KEY,[]);return Array.isArray(v)?v.filter(p=>p&&typeof p.id==='string').slice(0,20):[]}
 function snapshot(){return{id:activeProjectId||makeId(),publishedWorldId:publishedWorldId,publishedWorldRevision:publishedWorldRevision,cloudProjectId:cloudProjectId,cloudProjectRevision:cloudProjectRevision,name:clean(nameInput.value,36)||'Untitled World',description:clean(descriptionInput.value,180),genre:GENRES.has(genreInput.value)?genreInput.value:'Other',atmosphere:{preset:['day','sunset','night','mist'].includes(lightingPreset.value)?lightingPreset.value:'day',fog:fogToggle.checked,sunIntensity:Number(sunIntensity.value),sunAzimuth:Number(sunAzimuth.value),sunElevation:Number(sunElevation.value)},objects:objects.map(descriptorFor),gameplay:gameplayProgram,updatedAt:new Date().toISOString()}}
 const editHistory=createHistory(50);let suppressHistory=false,inspectorBaseline=null,moveBaseline=null;
 function historySnapshot(){const state=snapshot();delete state.updatedAt;return state}
 function refreshHistoryButtons(){const undo=panel.querySelector('[data-action="undo"]'),redo=panel.querySelector('[data-action="redo"]');if(undo)undo.disabled=!editHistory.canUndo;if(redo)redo.disabled=!editHistory.canRedo}
 function recordHistoryState(state){if(suppressHistory||!state)return;editHistory.record(state);refreshHistoryButtons()}
 function undoEdit(){const previous=editHistory.undo(historySnapshot());if(!previous){refreshHistoryButtons();return}suppressHistory=true;try{loadProject(previous,true)}finally{suppressHistory=false}setStatus('UNDO · Previous Creator Studio state restored.');refreshHistoryButtons()}
 function redoEdit(){const next=editHistory.redo(historySnapshot());if(!next){refreshHistoryButtons();return}suppressHistory=true;try{loadProject(next,true)}finally{suppressHistory=false}setStatus('REDO · Change restored.');refreshHistoryButtons()}
 function recordCurrentEdit(){recordHistoryState(historySnapshot())}
 const metadataHistoryBaselines=new WeakMap();
 function beginMetadataEdit(event){metadataHistoryBaselines.set(event.currentTarget,historySnapshot())}
 function finishMetadataEdit(event){const baseline=metadataHistoryBaselines.get(event.currentTarget);metadataHistoryBaselines.delete(event.currentTarget);if(baseline)recordHistoryState(baseline)}
 function renderShowcase(){const list=readShowcase();$('#qsShowcaseList').textContent=list.length?list.map(p=>p.name+' · '+p.objectCount+' objects').join(' | '):'No worlds published on this browser yet.'}
 function refreshProjectList(){const projects=readProjects();projectSelect.replaceChildren();if(!projects.length){const o=document.createElement('option');o.value='';o.textContent='No saved projects';projectSelect.append(o)}else projects.forEach(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.name+' · '+p.objects.length+' objects';projectSelect.append(o)});if(activeProjectId&&projects.some(p=>p.id===activeProjectId))projectSelect.value=activeProjectId;renderShowcase()}
 function renderObjectList(){objectList.replaceChildren();objects.forEach(mesh=>{const b=document.createElement('button');b.type='button';b.className='qs-object';b.setAttribute('aria-pressed',String(selectedObjects.has(mesh)));const n=document.createElement('span');n.textContent=mesh.userData.name;const t=document.createElement('small');t.textContent=mesh.userData.type.toUpperCase();b.append(n,t);b.addEventListener('click',event=>selectObject(mesh,event.ctrlKey||event.metaKey||event.shiftKey));objectList.append(b)});objectCount.textContent=objects.length+'/'+MAX_OBJECTS;renderPerformanceAnalysis()}
 function renderInspector(){
  const count=selectedObjects.size,single=!!selected&&count===1;
  inspectorInputs.forEach(input=>input.disabled=!single);$('#qsPalette').replaceChildren();
  PALETTE.forEach(color=>{const b=document.createElement('button');b.type='button';b.className='qs-swatch';b.style.background=color;b.setAttribute('aria-label','Set selected object colour '+color);b.setAttribute('aria-pressed',String(count>0&&[...selectedObjects].every(mesh=>mesh.material.color.getHexString()===color.slice(1).toLowerCase())));b.disabled=count===0;b.addEventListener('click',()=>{if(selectedObjects.size){recordCurrentEdit();selectedObjects.forEach(mesh=>mesh.material.color.set(color));renderInspector()}});$('#qsPalette').append(b)});
  if(selected){$('#qsObjectName').value=count>1?count+' objects selected':selected.userData.name;if(single){$('#qsX').value=selected.position.x.toFixed(2);$('#qsY').value=selected.position.y.toFixed(2);$('#qsZ').value=selected.position.z.toFixed(2);$('#qsScale').value=selected.scale.x.toFixed(2);$('#qsRotationY').value=THREE.MathUtils.radToDeg(selected.rotation.y).toFixed(1)}else{['#qsX','#qsY','#qsZ','#qsScale','#qsRotationY'].forEach(s=>$(s).value='')}}
  else{$('#qsObjectName').value='';['#qsX','#qsY','#qsZ','#qsScale','#qsRotationY'].forEach(s=>$(s).value='')}
  $('#qsInspectorStatus').textContent=count>1?count+' objects selected · drag any highlighted object to move the group. Colour applies to all selected objects.':count===1?'Select additional objects with Ctrl/⌘-click or Shift-click.':'Select an object in the 3D viewport or object list.';
  renderObjectList();
 }
 function selectObject(mesh,additive=false){
  if(additive&&mesh){if(selectedObjects.has(mesh))selectedObjects.delete(mesh);else selectedObjects.add(mesh);const members=[...selectedObjects];selected=selectedObjects.has(mesh)?mesh:(members[members.length-1]||null)}
  else{selectedObjects.clear();if(mesh)selectedObjects.add(mesh);selected=mesh||null}
  renderInspector();
 }
 function syncInspector(){if(!selected)return;const before=inspectorBaseline;selected.userData.name=clean($('#qsObjectName').value,28)||selected.userData.type;selected.position.x=THREE.MathUtils.clamp(Number($('#qsX').value)||0,-40,40);selected.position.y=THREE.MathUtils.clamp(Number($('#qsY').value)||0,0,40);selected.position.z=THREE.MathUtils.clamp(Number($('#qsZ').value)||0,-40,40);selected.scale.setScalar(THREE.MathUtils.clamp(Number($('#qsScale').value)||1,.25,8));selected.rotation.y=THREE.MathUtils.degToRad(THREE.MathUtils.clamp(Number($('#qsRotationY').value)||0,-360,360));renderObjectList();inspectorBaseline=null;if(before)recordHistoryState(before)}
 inspectorInputs.forEach(input=>{input.addEventListener('focus',()=>{inspectorBaseline=historySnapshot()});input.addEventListener('change',syncInspector)});
 function addObject(type,data={}){
  if(!TYPES.has(type)||objects.length>=MAX_OBJECTS){setStatus(objects.length>=MAX_OBJECTS?'Object limit reached (120).':'Unsupported object type.');return}
  recordCurrentEdit();const marker=['spawn','checkpoint','star','key','goal','hazard'].includes(type);const defaultY=type==='door'?1.4:type==='goal'?2.1:type==='hazard'?.12:marker?1.1:.8;const defaultNames={spawn:'Player Spawn',checkpoint:'Checkpoint',star:'Collectible Star',key:'Puzzle Key',door:'Locked Door',goal:'Finish Gate',hazard:'Reset Zone'};const defaultColors={spawn:'#6ee7a8',checkpoint:'#9d82ff',star:'#ffb86b',key:'#ffe36b',door:'#68788e',goal:'#67dfff',hazard:'#ff7c8f'};const item={id:makeId(),type,name:clean(data.name||(defaultNames[type]||(type[0].toUpperCase()+type.slice(1)+' '+(objects.length+1))),28),x:THREE.MathUtils.clamp(Number(data.x)||0,-40,40),y:THREE.MathUtils.clamp(Number(data.y)||defaultY,0,40),z:THREE.MathUtils.clamp(Number(data.z)||0,-40,40),scale:THREE.MathUtils.clamp(Number(data.scale)||1,.25,8),color:validHex(data.color)?data.color:(defaultColors[type]||PALETTE[objects.length%PALETTE.length])};
  const mesh=makeMesh(item);objectsRoot.add(mesh);objects.push(mesh);selectObject(mesh);setStatus(item.name+' added.');
 }
 function addTemplate(kind){
  const templates={
   obby:{genre:'Obby',items:[
    {type:'box',name:'Start Platform',x:0,y:.65,z:0,scale:3,color:'#67dfff'},
    {type:'box',name:'Step 1',x:-2,y:.8,z:-4,scale:1.4,color:'#9d82ff'},
    {type:'box',name:'Step 2',x:1,y:1.1,z:-7,scale:1.3,color:'#ffb86b'},
    {type:'box',name:'Step 3',x:-1,y:1.4,z:-10,scale:1.2,color:'#6ee7a8'},
    {type:'box',name:'Step 4',x:2,y:1.7,z:-13,scale:1.2,color:'#ff7ca8'},
    {type:'box',name:'Step 5',x:0,y:2,z:-16,scale:1.25,color:'#67dfff'},
    {type:'box',name:'Goal Platform',x:0,y:2.2,z:-20,scale:2,color:'#e9edf5'},
    {type:'spawn',name:'Start Spawn',x:0,y:1,z:4,scale:1,color:'#6ee7a8'},
    {type:'star',name:'Star 1',x:0,y:1.2,z:-4,scale:1,color:'#ffb86b'},
    {type:'checkpoint',name:'Midpoint Checkpoint',x:0,y:1,z:-10,scale:1,color:'#9d82ff'},
    {type:'star',name:'Star 2',x:1,y:1.2,z:-14,scale:1,color:'#ffb86b'},
    {type:'star',name:'Star 3',x:0,y:1.2,z:-18,scale:1,color:'#ffb86b'},
    {type:'goal',name:'Finish Gate',x:0,y:2,z:-23,scale:1,color:'#67dfff'}
   ]},
   castle:{genre:'Adventure',items:[
    {type:'box',name:'Castle Courtyard',x:0,y:.65,z:-6,scale:6,color:'#5e7188'},
    {type:'box',name:'North Wall',x:0,y:2.2,z:-9,scale:3.2,color:'#e9edf5'},
    {type:'box',name:'South Wall',x:0,y:2.2,z:-3,scale:3.2,color:'#e9edf5'},
    {type:'box',name:'West Wall',x:-3,y:2.2,z:-6,scale:3.2,color:'#e9edf5'},
    {type:'box',name:'East Wall',x:3,y:2.2,z:-6,scale:3.2,color:'#e9edf5'},
    {type:'cone',name:'Tower A',x:-3,y:4.1,z:-9,scale:1.4,color:'#ffb86b'},
    {type:'cone',name:'Tower B',x:3,y:4.1,z:-9,scale:1.4,color:'#ffb86b'},
    {type:'cone',name:'Tower C',x:-3,y:4.1,z:-3,scale:1.4,color:'#ffb86b'},
    {type:'cone',name:'Tower D',x:3,y:4.1,z:-3,scale:1.4,color:'#ffb86b'},
    {type:'spawn',name:'Courtyard Spawn',x:0,y:1,z:-6,scale:1,color:'#6ee7a8'},
    {type:'star',name:'Treasure Star',x:0,y:1.4,z:-6,scale:1,color:'#ffb86b'},
    {type:'goal',name:'Castle Exit',x:0,y:2,z:-11,scale:1,color:'#67dfff'}
   ]},
   puzzle:{genre:'Puzzle',items:[
    {type:'box',name:'Puzzle Start',x:0,y:.65,z:0,scale:3,color:'#67dfff'},
    {type:'box',name:'Key Platform',x:0,y:.65,z:-4,scale:2,color:'#5e7188'},
    {type:'key',name:'First Door Key',x:0,y:2.5,z:-4,scale:1,color:'#ffe36b'},
    {type:'box',name:'Door Hall Platform',x:0,y:.65,z:-8,scale:2,color:'#5e7188'},
    {type:'door',name:'Locked Stone Door',x:0,y:3.3,z:-8,scale:1,color:'#68788e'},
    {type:'box',name:'Treasure Platform',x:0,y:.65,z:-12,scale:2,color:'#5e7188'},
    {type:'star',name:'Reward Star',x:0,y:2.5,z:-12,scale:1,color:'#ffb86b'},
    {type:'spawn',name:'Puzzle Spawn',x:0,y:1,z:2,scale:1,color:'#6ee7a8'},
    {type:'goal',name:'Puzzle Exit',x:0,y:2,z:-15,scale:1,color:'#67dfff'}
   ]},
   race:{genre:'Racing',items:[
    {type:'torus',name:'Start Gate',x:0,y:2,z:-4,scale:2.2,color:'#67dfff'},
    {type:'torus',name:'Gate 1',x:3,y:2.4,z:-10,scale:2,color:'#9d82ff'},
    {type:'torus',name:'Gate 2',x:-3,y:2.7,z:-16,scale:2,color:'#ffb86b'},
    {type:'torus',name:'Gate 3',x:2,y:3,z:-22,scale:2,color:'#6ee7a8'},
    {type:'torus',name:'Finish Gate',x:0,y:2,z:-28,scale:2.2,color:'#ff7ca8'},
    {type:'box',name:'Track Marker A',x:-5,y:.35,z:-10,scale:.6,color:'#e9edf5'},
    {type:'box',name:'Track Marker B',x:5,y:.35,z:-22,scale:.6,color:'#e9edf5'},
    {type:'spawn',name:'Race Spawn',x:0,y:1,z:0,scale:1,color:'#6ee7a8'},
    {type:'star',name:'Boost Token 1',x:3,y:1.2,z:-10,scale:1,color:'#ffb86b'},
    {type:'star',name:'Boost Token 2',x:-3,y:1.2,z:-16,scale:1,color:'#ffb86b'},
    {type:'star',name:'Boost Token 3',x:2,y:1.2,z:-22,scale:1,color:'#ffb86b'},
    {type:'goal',name:'Race Finish',x:0,y:2,z:-30,scale:1,color:'#67dfff'}
   ]},
   forest:{genre:'Adventure',items:[
    {type:'cylinder',name:'Forest Trunk A',x:-5,y:.9,z:-4,scale:1.25,color:'#80583d'},
    {type:'sphere',name:'Forest Canopy A',x:-5,y:2.55,z:-4,scale:1.85,color:'#3f9659'},
    {type:'cylinder',name:'Forest Trunk B',x:4,y:.9,z:-6,scale:1.25,color:'#80583d'},
    {type:'sphere',name:'Forest Canopy B',x:4,y:2.55,z:-6,scale:1.85,color:'#4b9f61'},
    {type:'cylinder',name:'Forest Trunk C',x:7,y:.9,z:2,scale:1.25,color:'#80583d'},
    {type:'sphere',name:'Forest Canopy C',x:7,y:2.55,z:2,scale:1.85,color:'#3f9659'},
    {type:'sphere',name:'Mossy Boulder A',x:-2,y:.35,z:3,scale:.8,color:'#687b65'},
    {type:'sphere',name:'Mossy Boulder B',x:2,y:.35,z:-10,scale:1.05,color:'#687b65'},
    {type:'sphere',name:'Fern Bush A',x:-7,y:.55,z:0,scale:1.1,color:'#56a66a'},
    {type:'sphere',name:'Fern Bush B',x:7,y:.55,z:-10,scale:1.1,color:'#56a66a'},
    {type:'spawn',name:'Forest Trail Spawn',x:0,y:1,z:5,scale:1,color:'#6ee7a8'},
    {type:'star',name:'Forest Hidden Star',x:0,y:1.5,z:-7,scale:1,color:'#ffb86b'}
   ]},
   desert:{genre:'Adventure',items:[
    {type:'cone',name:'Sandstone Spire A',x:-6,y:1.5,z:-5,scale:2.2,color:'#c58e58'},
    {type:'cone',name:'Sandstone Spire B',x:6,y:1.2,z:-8,scale:1.8,color:'#d4a66e'},
    {type:'box',name:'Ancient Ruin Wall A',x:-2,y:1.1,z:-8,scale:1.6,color:'#b9824d'},
    {type:'box',name:'Ancient Ruin Wall B',x:2,y:1.1,z:-8,scale:1.6,color:'#b9824d'},
    {type:'cylinder',name:'Oasis Palm Trunk A',x:-5,y:1.2,z:3,scale:1.6,color:'#80583d'},
    {type:'cone',name:'Oasis Palm Crown A',x:-5,y:2.7,z:3,scale:1.2,color:'#63a56a'},
    {type:'cylinder',name:'Oasis Palm Trunk B',x:5,y:1.2,z:3,scale:1.6,color:'#80583d'},
    {type:'cone',name:'Oasis Palm Crown B',x:5,y:2.7,z:3,scale:1.2,color:'#63a56a'},
    {type:'sphere',name:'Desert Boulder A',x:-8,y:.4,z:-1,scale:.9,color:'#a77c59'},
    {type:'sphere',name:'Desert Boulder B',x:8,y:.4,z:-3,scale:1.2,color:'#a77c59'},
    {type:'sphere',name:'Oasis Pool Marker',x:0,y:.18,z:4,scale:2.4,color:'#3cabc0'},
    {type:'spawn',name:'Desert Expedition Spawn',x:0,y:1,z:7,scale:1,color:'#6ee7a8'}
   ]},
   snow:{genre:'Adventure',items:[
    {type:'cylinder',name:'Pine Trunk A',x:-5,y:.8,z:-5,scale:1.1,color:'#76513b'},
    {type:'cone',name:'Snow Pine A',x:-5,y:2.25,z:-5,scale:1.9,color:'#e4f3fa'},
    {type:'cylinder',name:'Pine Trunk B',x:5,y:.8,z:-7,scale:1.1,color:'#76513b'},
    {type:'cone',name:'Snow Pine B',x:5,y:2.25,z:-7,scale:1.9,color:'#e4f3fa'},
    {type:'cylinder',name:'Pine Trunk C',x:7,y:.8,z:2,scale:1.1,color:'#76513b'},
    {type:'cone',name:'Snow Pine C',x:7,y:2.25,z:2,scale:1.9,color:'#e4f3fa'},
    {type:'sphere',name:'Snow Drift A',x:-2,y:.35,z:-2,scale:1.3,color:'#e4f3fa'},
    {type:'sphere',name:'Snow Drift B',x:2,y:.35,z:-11,scale:1.5,color:'#e4f3fa'},
    {type:'cone',name:'Ice Crystal A',x:-8,y:1.2,z:-1,scale:1.1,color:'#8bd8ed'},
    {type:'cone',name:'Ice Crystal B',x:8,y:1.4,z:-9,scale:1.25,color:'#8bd8ed'},
    {type:'spawn',name:'Snow Trail Spawn',x:0,y:1,z:5,scale:1,color:'#6ee7a8'},
    {type:'star',name:'Frozen Star',x:0,y:1.5,z:-8,scale:1,color:'#ffb86b'}
   ]}
  };
  const template=templates[kind];if(!template){setStatus('Unknown scene template.');return}
  const beforeTemplate=historySnapshot();let added=0;suppressHistory=true;try{template.items.forEach(item=>{const before=objects.length;addObject(item.type,item);if(objects.length>before)added++})}finally{suppressHistory=false}genreInput.value=template.genre;if(added)recordHistoryState(beforeTemplate);setStatus('Added '+kind.toUpperCase()+' KIT · '+added+' objects. Edit, save and playtest it.');
 }
 function clearObjects(){while(objects.length){const mesh=objects.pop();objectsRoot.remove(mesh);mesh.geometry.dispose();mesh.material.dispose()}selectedObjects.clear();selected=null;renderInspector()}
 function saveProject(){
  const project=snapshot(),stored=readProjects(),projects=stored.slice(),index=projects.findIndex(p=>p.id===activeProjectId);
  if(index>=0)projects[index]=project;else{projects.unshift(project);if(projects.length>30)projects.pop()}
  try{localStorage.setItem(PROJECTS_KEY,JSON.stringify(projects))}
  catch{setStatus('Save failed. Your current project remains open and the saved-project list was not changed. Browser storage may be full or disabled.');return false}
  activeProjectId=project.id;
  projectInfo.textContent='Saved locally · '+project.objects.length+' scene objects.';
  setStatus('Saved "'+project.name+'" on this browser.');
  refreshProjectList();renderPlaytestRecord();
  return true;
 }
 function loadProject(project,fromLocal=true){
  const cleanProject=normalizeProject(project);if(!suppressHistory){editHistory.clear();refreshHistoryButtons()}clearObjects();cleanProject.objects.forEach(item=>{const mesh=makeMesh(item);objectsRoot.add(mesh);objects.push(mesh)});refreshTerrainGeometry();
  gameplayProgram=cleanProject.gameplay;gameplayEditor.value=JSON.stringify(gameplayProgram,null,2);gameplayStatus.textContent='Loaded · '+gameplayProgram.events.length+' event rules.';
  activeProjectId=fromLocal?(project.id||cleanProject.id):null;publishedWorldId=fromLocal&&typeof project.publishedWorldId==='string'?project.publishedWorldId:null;publishedWorldRevision=fromLocal&&Number.isInteger(project.publishedWorldRevision)&&project.publishedWorldRevision>0?project.publishedWorldRevision:null;cloudProjectId=fromLocal&&typeof project.cloudProjectId==='string'?project.cloudProjectId:null;cloudProjectRevision=fromLocal&&Number.isInteger(project.cloudProjectRevision)&&project.cloudProjectRevision>0?project.cloudProjectRevision:null;unpublishOnlineButton.disabled=!publishedWorldId;lightingPreset.value=cleanProject.atmosphere.preset;fogToggle.checked=cleanProject.atmosphere.fog;sunIntensity.value=String(cleanProject.atmosphere.sunIntensity);sunAzimuth.value=String(cleanProject.atmosphere.sunAzimuth);sunElevation.value=String(cleanProject.atmosphere.sunElevation);applyAtmosphere();nameInput.value=cleanProject.name;descriptionInput.value=cleanProject.description;genreInput.value=cleanProject.genre;projectInfo.textContent=(fromLocal?'Opened local project':'Loaded online world copy')+' · '+objects.length+' scene objects.';renderInspector();renderPlaytestRecord();setStatus('Opened "'+cleanProject.name+'".');
 }
 function deleteSelected(){const targets=[...selectedObjects].filter(mesh=>objects.includes(mesh));if(!targets.length){setStatus('Select an object first.');return}recordCurrentEdit();targets.forEach(mesh=>{const i=objects.indexOf(mesh);if(i>=0)objects.splice(i,1);objectsRoot.remove(mesh);mesh.geometry.dispose();mesh.material.dispose()});selectedObjects.clear();selected=null;renderInspector();setStatus(targets.length+' object'+(targets.length===1?'':'s')+' deleted.')}
 function duplicateSelected(){const targets=[...selectedObjects].filter(mesh=>objects.includes(mesh));if(!targets.length){setStatus('Select an object first.');return}if(objects.length+targets.length>MAX_OBJECTS){setStatus('Not enough space: the scene limit is 120 objects.');return}let delta=clampGroupTranslation(targets.map(mesh=>({x:mesh.position.x,y:mesh.position.y,z:mesh.position.z})),{x:1.5,y:0,z:0});if(!delta||delta.x===0)delta=clampGroupTranslation(targets.map(mesh=>({x:mesh.position.x,y:mesh.position.y,z:mesh.position.z})),{x:0,y:0,z:1.5});if(!delta||(!delta.x&&!delta.z)){setStatus('The selected group cannot be duplicated any farther inside the build area.');return}recordCurrentEdit();const copies=targets.map(source=>{const item=descriptorFor(source);item.id=makeId();item.name=clean(item.name+' Copy',28);item.x+=delta.x;item.z+=delta.z;const mesh=makeMesh(item);objectsRoot.add(mesh);objects.push(mesh);return mesh});selectedObjects.clear();copies.forEach(mesh=>selectedObjects.add(mesh));selected=copies[copies.length-1];renderInspector();setStatus(copies.length+' object'+(copies.length===1?'':'s')+' duplicated as a group.')}
 function copySelected(){const targets=[...selectedObjects];if(!targets.length){setStatus('Select an object before copying.');return false}clipboardDescriptors=targets.map(descriptorFor);setStatus('Copied '+targets.length+' object'+(targets.length===1?'':'s')+' to the Creator Studio clipboard.');return true}
 function pasteClipboard(){if(!clipboardDescriptors.length){setStatus('Clipboard is empty. Select an object and press Ctrl/⌘+C first.');return false}if(objects.length+clipboardDescriptors.length>MAX_OBJECTS){setStatus('Not enough space: the scene limit is 120 objects.');return false}let delta=clampGroupTranslation(clipboardDescriptors,{x:1.5,y:0,z:0});if(!delta||delta.x===0)delta=clampGroupTranslation(clipboardDescriptors,{x:0,y:0,z:1.5});if(!delta||(!delta.x&&!delta.z)){setStatus('Clipboard group cannot be pasted farther inside the build area.');return false}const items=clipboardDescriptors.map(source=>{const item=createPastedDescriptor(source,{createId:makeId,offset:delta.x,bounds:40});if(!item)return null;item.z=source.z+delta.z;return item});if(items.some(item=>!item)){setStatus('Clipboard contains invalid object data.');return false}recordCurrentEdit();const pasted=items.map(item=>{const mesh=makeMesh(item);objectsRoot.add(mesh);objects.push(mesh);return mesh});selectedObjects.clear();pasted.forEach(mesh=>selectedObjects.add(mesh));selected=pasted[pasted.length-1];renderInspector();setStatus('Pasted '+pasted.length+' object'+(pasted.length===1?'':'s')+' as a group.');return true}
 function captureThumbnail(){if(!renderer)return '';try{const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;const context=canvas.getContext('2d');if(!context)return '';context.drawImage(renderer.domElement,0,0,canvas.width,canvas.height);const image=canvas.toDataURL('image/jpeg',.42);return image.length<=5000?image:''}catch{return ''}}
 function publishLocal(){saveProject();const p=snapshot(),list=readShowcase().filter(x=>x.id!==p.id);list.unshift({id:p.id,name:p.name,description:p.description,objectCount:p.objects.length,thumbnail:captureThumbnail(),publishedAt:new Date().toISOString(),project:p});try{localStorage.setItem(SHOWCASE_KEY,JSON.stringify(list.slice(0,20)));renderShowcase();setStatus('Saved to this browser’s local showcase. Not public online.')}catch{setStatus('Local publish failed. Browser storage may be full.' )}}
 function exportProject(){const p=snapshot(),serialized=serializeCreatorProject(p);if(!serialized){setStatus('Export rejected: project data is invalid or exceeds 200 KB.');return}const blob=new Blob([serialized],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(p.name.replace(/[^a-z0-9-_]+/gi,'-').slice(0,36)||'quanta-world')+'.quanta.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);setStatus('Project exported as a portable QUANTA file.')}
 const importInput=document.createElement('input');importInput.type='file';importInput.accept='.json,application/json';importInput.hidden=true;
 importInput.addEventListener('change',()=>{const file=importInput.files&&importInput.files[0];importInput.value='';if(!file)return;if(file.size>200000){setStatus('Import rejected: file exceeds 200 KB.');return}const reader=new FileReader();reader.onload=()=>{try{const data=JSON.parse(String(reader.result||''));const importedProject=validateCreatorImport(data);if(!importedProject)throw new Error('Invalid project data');loadProject(importedProject,false);activeProjectId=null;publishedWorldId=null;publishedWorldRevision=null;cloudProjectId=null;cloudProjectRevision=null;unpublishOnlineButton.disabled=true;setStatus('Imported. Save this project to add it to your local library.')}catch{setStatus('Import rejected: file is invalid or unsupported.')}};reader.onerror=()=>setStatus('Could not read the selected file.');reader.readAsText(file)});
 panel.append(importInput);
 async function renderOnlineCatalog(){
  const session=getSession(),ownedWorlds=filterCreatorWorlds(onlineCreatorWorlds,session?.username);
  const summary=summarizeCreatorWorlds(onlineCreatorWorlds,session?.username);
  const genreSummary=Object.entries(summary.genreCounts).map(([genre,count])=>genre+' '+count).join(' · ')||'none yet';
  const lastUpdated=summary.latestUpdatedAt?new Date(summary.latestUpdatedAt).toLocaleDateString():'not available';
  creatorAnalytics.textContent=session?.username?'CREATOR SNAPSHOT · '+summary.worldCount+'/5 PUBLIC WORLDS · '+summary.objectCount+' SCENE OBJECTS · '+summary.worldCount+' WORLDS ACROSS '+Object.keys(summary.genreCounts).length+' GENRES ('+genreSummary+') · LAST UPDATED '+lastUpdated:'CREATOR SNAPSHOT · sign in to view your published-world summary.';
  myWorldsButton.textContent='MY WORLDS: '+ownedWorlds.length+'/5';
  myWorldsButton.setAttribute('aria-pressed',String(showingMyWorldsOnly));
  onlineCatalog.replaceChildren();
  if(showingMyWorldsOnly&&(!session||typeof session.token!=='string')){onlineCatalog.textContent='Sign in from Avatar Studio to manage your published worlds.';return}
  const worlds=showingMyWorldsOnly?ownedWorlds:onlineCatalogWorlds;
  if(!worlds.length){onlineCatalog.textContent=showingMyWorldsOnly?'You have no public worlds yet.':'No public worlds yet. Be the first creator!';return}
  worlds.forEach(world=>{
   const row=document.createElement('div');row.className='qs-world-row';row.style.display='flex';row.style.alignItems='center';row.style.gap='6px';
   const b=document.createElement('button');b.type='button';b.className='qs-object';b.style.flex='1';b.textContent=world.name+' · '+world.ownerName+' · '+world.objectCount+' objects · v'+(Number.isInteger(world.revision)?world.revision:1);
   b.addEventListener('click',async()=>{
    const activeSession=getSession(),sessionToken=activeSession?.token??null,base=apiInput.value.trim(),requestVersion=onlineCatalogRequestVersion;
    try{
     const detail=await requestApi('/api/worlds/'+encodeURIComponent(world.id),{method:'GET',base});
     if(requestVersion!==onlineCatalogRequestVersion||(getSession()?.token??null)!==sessionToken||apiInput.value.trim()!==base)return;
     loadProject(detail.world,false);
     const currentSession=getSession();
     if(currentSession?.username?.toLowerCase()===detail.world.ownerName?.toLowerCase()){publishedWorldId=detail.world.id;publishedWorldRevision=detail.world.revision;unpublishOnlineButton.disabled=false}
     else{publishedWorldId=null;publishedWorldRevision=null;unpublishOnlineButton.disabled=true}
     setStatus('Online world copied into the editor. Save it to your local projects before making changes.');
    }catch(error){if(requestVersion===onlineCatalogRequestVersion&&(getSession()?.token??null)===sessionToken&&apiInput.value.trim()===base)setStatus(error.message||'Could not load this world.')}
   });
   row.append(b);
   if(showingMyWorldsOnly&&session?.token&&session.username?.toLowerCase()===world.ownerName?.toLowerCase()){
    const removeButton=document.createElement('button');removeButton.type='button';removeButton.className='qs-danger';removeButton.textContent='UNPUBLISH';removeButton.setAttribute('aria-label','Unpublish '+world.name);
    removeButton.addEventListener('click',async()=>{
     const activeSession=getSession(),base=apiInput.value.trim();
     if(!activeSession||activeSession.username?.toLowerCase()!==world.ownerName?.toLowerCase()){setStatus('Sign in as the world owner to unpublish it.');return}
     if(!window.confirm('Unpublish "'+world.name+'" from the public QUANTA catalog?'))return;
     if(!onlineMutationGate.acquire())return;
     removeButton.disabled=true;setOnlineMutationBusy(true);
     try{
      await requestApi('/api/worlds',{method:'DELETE',base,body:{id:world.id}});
      if(!isAccountContextCurrent(activeSession,base))return;
      onlineCatalogRequestVersion++;
      onlineCatalogWorlds=removeCreatorWorld(onlineCatalogWorlds,world.id,activeSession.username);
      onlineCreatorWorlds=removeCreatorWorld(onlineCreatorWorlds,world.id,activeSession.username);
      if(publishedWorldId===world.id){publishedWorldId=null;publishedWorldRevision=null;unpublishOnlineButton.disabled=true}
      renderOnlineCatalog();
      setStatus('Unpublished "'+world.name+'". Your local project remains saved.');
     }catch(error){
      if(isAccountContextCurrent(activeSession,base)){removeButton.disabled=false;setStatus(error.message||'Could not unpublish this world.')}
     }finally{setOnlineMutationBusy(false);onlineMutationGate.release()}
    });
    row.append(removeButton);
    const historyDetails=document.createElement('details');historyDetails.style.flexBasis='100%';
    const historySummary=document.createElement('summary');historySummary.textContent='PUBLISHED REVISION HISTORY';historySummary.style.cursor='pointer';
    const historyList=document.createElement('div');historyList.style.display='grid';historyList.style.gap='6px';historyList.style.padding='8px 0';
    historyDetails.append(historySummary,historyList);
    let historyLoaded=false;
    historyDetails.addEventListener('toggle',async()=>{
     if(!historyDetails.open||historyLoaded)return;
     const activeSession=getSession(),base=apiInput.value.trim();
     if(!activeSession?.token||activeSession.username?.toLowerCase()!==world.ownerName?.toLowerCase()){historyList.textContent='Sign in as the world owner to view revisions.';return}
     historyList.textContent='Loading published revisions…';
     try{
      const result=await requestApi('/api/worlds/'+encodeURIComponent(world.id)+'/revisions',{method:'GET',base});
      if(!isAccountContextCurrent(activeSession,base)||!historyDetails.isConnected)return;
      const versions=Array.isArray(result.revisions)?result.revisions:[];
      historyList.replaceChildren();historyLoaded=true;
      if(!versions.length){historyList.textContent='No saved revisions are available.';return}
      if(versions.every(version=>version.isCurrent)){historyList.textContent='No earlier published revisions yet.';return}
      versions.forEach(version=>{
       const versionRow=document.createElement('div');versionRow.style.display='flex';versionRow.style.alignItems='center';versionRow.style.gap='8px';versionRow.style.flexWrap='wrap';
       const label=document.createElement('span');label.style.flex='1';label.textContent='v'+version.revision+' · '+version.name+' · '+version.genre+' · '+version.objectCount+' objects · '+(version.updatedAt?new Date(version.updatedAt).toLocaleString():'date unavailable')+(version.isCurrent?' · CURRENT':'');
       versionRow.append(label);
       if(!version.isCurrent){
        const restoreButton=document.createElement('button');restoreButton.type='button';restoreButton.className='qs-object';restoreButton.textContent='RESTORE AS NEW REVISION';
        restoreButton.addEventListener('click',async()=>{
         const restoreSession=getSession(),restoreBase=apiInput.value.trim();
         if(!restoreSession?.token||restoreSession.username?.toLowerCase()!==world.ownerName?.toLowerCase()){setStatus('Sign in as the world owner to restore a revision.');return}
         if(!window.confirm('Restore revision v'+version.revision+'? This publishes its contents as a new revision and keeps the current version in history.'))return;
         if(!onlineMutationGate.acquire())return;
         restoreButton.disabled=true;setOnlineMutationBusy(true);
         try{
          const restored=await requestApi('/api/worlds/'+encodeURIComponent(world.id)+'/restore',{method:'POST',base:restoreBase,body:{revision:version.revision,expectedRevision:world.revision}});
          if(!isAccountContextCurrent(restoreSession,restoreBase))return;
          const updatedWorld=restored.world;
          onlineCatalogRequestVersion++;
          onlineCreatorWorlds=onlineCreatorWorlds.map(item=>item.id===world.id?updatedWorld:item);
          onlineCatalogWorlds=onlineCatalogWorlds.map(item=>item.id===world.id?updatedWorld:item);
          renderOnlineCatalog();
          setStatus('Restored v'+version.revision+' as new revision v'+updatedWorld.revision+'.');
         }catch(error){
          if(isAccountContextCurrent(restoreSession,restoreBase)){restoreButton.disabled=false;setStatus(error.message||'Could not restore this revision. Refresh the catalog and try again.')}
         }finally{setOnlineMutationBusy(false);onlineMutationGate.release()}
        });
        versionRow.append(restoreButton);
       }
       historyList.append(versionRow);
      });
     }catch(error){
      if(isAccountContextCurrent(activeSession,base)){historyLoaded=false;historyList.textContent=error.message||'Could not load revision history.'}
     }
    });
    row.append(historyDetails);
   }
   onlineCatalog.append(row);
  });
 }
 async function refreshOnlineCatalog(){
  const sessionToken=getSession()?.token??null,requestVersion=++onlineCatalogRequestVersion,base=apiInput.value.trim();
  onlineCatalog.textContent='Loading public worlds…';
  try{
   localStorage.setItem('quanta_account_api_v1',base);
   const publicRequest=requestApi('/api/worlds',{method:'GET',base});
   const creatorRequest=sessionToken
    ?requestApi('/api/worlds/mine',{method:'GET',base})
    :Promise.resolve({worlds:[]});
   const [result,mineResult]=await Promise.all([publicRequest,creatorRequest]);
   if(requestVersion!==onlineCatalogRequestVersion||(getSession()?.token??null)!==sessionToken||apiInput.value.trim()!==base)return;
   onlineCatalogWorlds=Array.isArray(result.worlds)?result.worlds:[];
   onlineCreatorWorlds=Array.isArray(mineResult.worlds)?mineResult.worlds:[];
   renderOnlineCatalog();
  }catch(error){
   if(requestVersion!==onlineCatalogRequestVersion||(getSession()?.token??null)!==sessionToken||apiInput.value.trim()!==base)return;
   onlineCatalogWorlds=[];onlineCreatorWorlds=[];onlineCatalog.textContent='Online catalog unavailable: '+(error.message||'check the server origin and CORS settings.');
  }
 }
 async function refreshCloudDrafts(){
  const session=getSession(),requestVersion=++cloudDraftRefreshVersion,base=apiInput.value.trim();
  cloudProjectSelect.replaceChildren();
  if(!session||typeof session.token!=='string'){const option=document.createElement('option');option.value='';option.textContent='Sign in to see cloud drafts';cloudProjectSelect.append(option);cloudStatus.textContent='Sign in from Avatar Studio to use private cloud drafts.';return}
  cloudStatus.textContent='Loading your private drafts…';
  const isCurrent=()=>requestVersion===cloudDraftRefreshVersion&&getSession()?.token===session.token&&apiInput.value.trim()===base;
  try{
   const result=await requestApi('/api/creator-projects',{method:'GET',base});
   if(!isCurrent())return;
   const projects=validateCreatorDraftList(result.projects);if(!projects)throw new Error('Cloud draft list returned invalid data.');
   if(!projects.length){const option=document.createElement('option');option.value='';option.textContent='No cloud drafts yet';cloudProjectSelect.append(option)}
   else projects.forEach(project=>{const option=document.createElement('option');option.value=project.id;option.textContent=project.name+' · '+project.objectCount+' objects · v'+(Number.isInteger(project.revision)?project.revision:1);cloudProjectSelect.append(option)});
   if(cloudProjectId&&projects.some(project=>project.id===cloudProjectId))cloudProjectSelect.value=cloudProjectId;
   cloudStatus.textContent=projects.length+' private draft'+(projects.length===1?'':'s')+' saved to your account.';
  }catch(error){if(!isCurrent())return;const option=document.createElement('option');option.value='';option.textContent='Cloud drafts unavailable';cloudProjectSelect.append(option);cloudStatus.textContent=error.message||'Could not load cloud drafts.'}
 }
  function isAccountContextCurrent(session,base){return getSession()?.token===session.token&&apiInput.value.trim()===base}
  function setCloudActionsBusy(busy){cloudSaveButton.disabled=busy;cloudLoadButton.disabled=busy;cloudDeleteButton.disabled=busy}
  function setOnlineMutationBusy(busy){publishOnlineButton.disabled=busy;unpublishOnlineButton.disabled=busy||!publishedWorldId}
  async function saveCloudDraft(){
   const session=getSession();
   if(!session||typeof session.token!=='string'){cloudStatus.textContent='Sign in from Avatar Studio before saving cloud drafts.';return}
   if(!cloudOperationGate.acquire())return;
   const base=apiInput.value.trim();setCloudActionsBusy(true);
   try{
    const current=snapshot(),project={id:cloudProjectId||undefined,revision:cloudProjectId?cloudProjectRevision:undefined,name:current.name,description:current.description,genre:current.genre,thumbnail:captureThumbnail(),atmosphere:current.atmosphere,objects:current.objects};
    const result=await requestApi('/api/creator-projects',{method:'PUT',base,body:{project}});
    if(!isAccountContextCurrent(session,base))return;
    if(!result?.project||typeof result.project.id!=='string'||!Number.isInteger(result.project.revision)||result.project.revision<1||!Number.isInteger(result.project.objectCount)||result.project.objectCount<0||result.project.objectCount>MAX_OBJECTS||typeof result.project.name!=='string'){throw new Error('Cloud save returned an invalid confirmation.');}
    cloudProjectId=result.project.id;cloudProjectRevision=result.project.revision;saveProject();
    cloudStatus.textContent='Private cloud draft saved · '+result.project.objectCount+' objects · '+result.project.name;
    hideCloudConflictComparison();
    await refreshCloudDrafts();
   }catch(error){if(isAccountContextCurrent(session,base)){if(error.message==='creator_draft_conflict'){
     const local=snapshot();
     await refreshCloudDrafts();
     try{
      const latestResult=await requestApi('/api/creator-projects/'+encodeURIComponent(cloudProjectId),{method:'GET',base});
      if(!isAccountContextCurrent(session,base))return;
      const latest=validateCreatorCloudDraft(latestResult.project);
      if(!latest)throw new Error('Latest cloud draft is invalid.');
      const localCount=Array.isArray(local.objects)?local.objects.length:0;
      const cloudCount=latest.objects.length;
      const localSummary='Local copy: '+local.name+' · '+localCount+' objects.';
      const cloudSummary='Cloud copy: '+latest.name+' · '+cloudCount+' objects · v'+latest.revision+'.';
      showCloudConflictComparison(local,latest);
      cloudStatus.textContent='Save conflict — neither copy was changed. '+localSummary+' '+cloudSummary+' Your local work is still open. Use OPEN CLOUD DRAFT only if you want to replace the editor with the cloud copy.';
     }catch(compareError){
      if(isAccountContextCurrent(session,base))cloudStatus.textContent='Save conflict — your local work is still open and unchanged. Could not compare the latest cloud copy: '+(compareError.message||'unknown error')+'. Refresh drafts before retrying.';
     }
    }else cloudStatus.textContent=error.message||'Could not save your cloud draft.'}}
   finally{setCloudActionsBusy(false);cloudOperationGate.release()}
  }
  async function openCloudDraft(){
   const session=getSession();
   if(!session||typeof session.token!=='string'){cloudStatus.textContent='Sign in from Avatar Studio before opening cloud drafts.';return}
   const id=cloudProjectSelect.value;
   if(!id){cloudStatus.textContent='Choose a cloud draft first.';return}
   if(!cloudOperationGate.acquire())return;
   const base=apiInput.value.trim();setCloudActionsBusy(true);
   try{
    const result=await requestApi('/api/creator-projects/'+encodeURIComponent(id),{method:'GET',base});
    if(!isAccountContextCurrent(session,base))return;
    const cloudDraft=validateCreatorCloudDraft(result.project);if(!cloudDraft)throw new Error('Cloud draft data is invalid or unsupported.');
    loadProject(cloudDraft,false);
    activeProjectId=null;cloudProjectId=result.project.id;cloudProjectRevision=result.project.revision;publishedWorldId=null;unpublishOnlineButton.disabled=true;
    projectInfo.textContent='Opened private cloud draft · '+result.project.objects.length+' scene objects.';
    cloudStatus.textContent='Draft opened. Save cloud draft again to update your account copy.';
    hideCloudConflictComparison();
   }catch(error){if(isAccountContextCurrent(session,base))cloudStatus.textContent=error.message||'Could not open the selected cloud draft.'}
   finally{setCloudActionsBusy(false);cloudOperationGate.release()}
  }
  async function deleteCloudDraft(){
   const session=getSession();
   if(!session||typeof session.token!=='string'){cloudStatus.textContent='Sign in from Avatar Studio before deleting cloud drafts.';return}
   const id=cloudProjectSelect.value;
   if(!id){cloudStatus.textContent='Choose a cloud draft first.';return}
   if(!window.confirm('Delete this private cloud draft from your account?'))return;
   if(!cloudOperationGate.acquire())return;
   const base=apiInput.value.trim();setCloudActionsBusy(true);
   try{
    await requestApi('/api/creator-projects',{method:'DELETE',base,body:{id}});
    if(!isAccountContextCurrent(session,base))return;
    if(cloudProjectId===id){cloudProjectId=null;cloudProjectRevision=null;}
    saveProject();cloudStatus.textContent='Private cloud draft deleted.';await refreshCloudDrafts();
   }catch(error){if(isAccountContextCurrent(session,base))cloudStatus.textContent=error.message||'Could not delete the selected cloud draft.'}
   finally{setCloudActionsBusy(false);cloudOperationGate.release()}
  }
  async function publishOnline(){
   const session=getSession();
   if(!session||typeof session.token!=='string'){setStatus('Sign in from the Avatar tab before publishing online.');return}
   if(!onlineMutationGate.acquire())return;
   const base=apiInput.value.trim();setOnlineMutationBusy(true);
   try{
    localStorage.setItem('quanta_account_api_v1',base);
    const current=snapshot();
    const validation=validateWorldForPublishing(current);
    const playtestRecord=activeProjectId?normalizePlaytestStats(read('quanta_creator_playtest_stats_v1',{}))[activeProjectId]:null;
    const playtestCheck=validatePlaytestEvidence(playtestRecord,current.objects.filter(item=>item.type==='star').length);
    const publishErrors=[...validation.errors,...playtestCheck.errors],publishWarnings=[...validation.warnings,...playtestCheck.warnings];
    creatorPreflight.textContent=(publishErrors.length?'PUBLISH CHECK · FIX '+publishErrors.length+' ISSUE(S)':'PUBLISH CHECK · READY')+(publishErrors.length?' · '+publishErrors.join(' · '):'')+(publishWarnings.length?' · WARNING: '+publishWarnings.join(' · '):'');
    if(publishErrors.length){setStatus('Publishing blocked: fix the pre-publish checklist and complete a playtest.');return}
    const project={id:publishedWorldId||undefined,revision:publishedWorldId?publishedWorldRevision:undefined,name:current.name,description:current.description,genre:current.genre,thumbnail:captureThumbnail(),atmosphere:current.atmosphere,objects:current.objects};
    const result=await requestApi('/api/worlds',{method:'POST',base,body:{project}});
    if(!isAccountContextCurrent(session,base))return;
    publishedWorldId=result.world.id;publishedWorldRevision=result.world.revision;saveProject();
    projectInfo.textContent='Public online world · '+result.world.objectCount+' objects · owner '+result.world.ownerName;
    setStatus('Published online as "'+result.world.name+'".');await refreshOnlineCatalog();
   }catch(error){if(isAccountContextCurrent(session,base)){if(error.message==='world_publish_conflict'){await refreshOnlineCatalog();setStatus('This world was updated elsewhere. Open the latest version from the online catalog before publishing again.')}else setStatus(error.message||'Online publishing failed.')}}
   finally{setOnlineMutationBusy(false);onlineMutationGate.release()}
  }
  async function unpublishOnline(){
   if(!publishedWorldId){setStatus('This project has no online publication.');return}
   if(!window.confirm('Remove this world from the public QUANTA catalog? Your local project will remain.'))return;
   const session=getSession();
   if(!session||typeof session.token!=='string'){setStatus('Sign in from the Avatar tab before unpublishing online.');return}
   if(!onlineMutationGate.acquire())return;
   const id=publishedWorldId,base=apiInput.value.trim();setOnlineMutationBusy(true);
   try{
    await requestApi('/api/worlds',{method:'DELETE',base,body:{id}});
    if(!isAccountContextCurrent(session,base)||publishedWorldId!==id)return;
    publishedWorldId=null;publishedWorldRevision=null;saveProject();setStatus('World unpublished. Your local project is still saved.');await refreshOnlineCatalog();
   }catch(error){if(isAccountContextCurrent(session,base))setStatus(error.message||'Could not unpublish this world.')}
   finally{setOnlineMutationBusy(false);onlineMutationGate.release()}
  }
 function updateCamera(){const c=Math.cos(pitch);camera.position.set(distance*c*Math.sin(yaw),1+distance*Math.sin(pitch),distance*c*Math.cos(yaw));camera.lookAt(center)}
 function collidesAt(x,z,y){const radius=.36,height=1.82;for(const mesh of objects){if(!mesh.visible||markerTypes.has(mesh.userData.type))continue;const box=new THREE.Box3().setFromObject(mesh);if(y+height>box.min.y&&y<box.max.y&&x+radius>box.min.x&&x-radius<box.max.x&&z+radius>box.min.z&&z-radius<box.max.z)return true}return false}
 function findSurfaceHeightAt(x,z,markerY){const platforms=[];for(const mesh of objects){if(!mesh.visible||markerTypes.has(mesh.userData.type))continue;const bounds=new THREE.Box3().setFromObject(mesh);platforms.push({minX:bounds.min.x,maxX:bounds.max.x,minZ:bounds.min.z,maxZ:bounds.max.z,top:bounds.max.y})}return findSpawnHeight(x,z,markerY,platforms)}
 function formatPlayTime(seconds){const safe=Math.max(0,Number(seconds)||0),minutes=Math.floor(safe/60),remainder=(safe%60).toFixed(1).padStart(4,'0');return String(minutes).padStart(2,'0')+':'+remainder;}
 function renderPlaytestRecord(){const projectId=activeProjectId;if(!projectId){playtestRecordStatus.textContent='No saved project selected yet. Playtest a new world to start a record.';return}const record=normalizePlaytestStats(read('quanta_creator_playtest_stats_v1',{}))[projectId];if(!record){playtestRecordStatus.textContent='No completed playtests for this project yet. Collect stars and reach the finish gate.';return}const best=record.bestTime===null?'—':formatPlayTime(record.bestTime);const last=record.lastTime===null?'—':formatPlayTime(record.lastTime);playtestRecordStatus.textContent='BEST TIME '+best+' · BEST STARS '+record.bestStars+' · COMPLETIONS '+record.completions+' · LAST RUN '+last;}
 function updatePlayHint(message){if(playHint)playHint.textContent=message+(playMode&&playStartedAt?' · TIME '+formatPlayTime((performance.now()-playStartedAt)/1000)+(playBestTime!==null?' · BEST '+formatPlayTime(playBestTime):''):'');}
 function updatePlayHud(){updatePlayHint('STARS '+playStarsCollected+'/'+playStarTotal+' · KEYS '+playKeysCollected+'/'+playKeyTotal+' · CHECKPOINT ACTIVE · R RESPAWN');}
 function recordPlaytestFinish(){const elapsed=(performance.now()-playStartedAt)/1000;const result=updatePlaytestStats(read('quanta_creator_playtest_stats_v1',{}),playProjectId,elapsed,playStarsCollected);try{localStorage.setItem('quanta_creator_playtest_stats_v1',JSON.stringify(result.records))}catch{}playBestTime=result.record.bestTime;renderPlaytestRecord();setStatus('LEVEL COMPLETE · '+playStarsCollected+' stars · '+formatPlayTime(elapsed)+(result.isBest?' · NEW PERSONAL BEST':' · BEST '+formatPlayTime(result.record.bestTime))+' · '+result.record.completions+' completions');updatePlayHint('LEVEL COMPLETE · '+playStarsCollected+'/'+playStarTotal+' STARS');}
 function respawnPlaytest(){playAvatar.position.set(playCheckpoint.x,Number.isFinite(playCheckpoint.y)?playCheckpoint.y:0,playCheckpoint.z);playVelocity=0;playGrounded=true;playSupportMesh=null;playComplete=false;Object.keys(playKeys).forEach(key=>playKeys[key]=false);setStatus('Returned to the latest checkpoint.');updatePlayHint('STARS '+playStarsCollected+'/'+playStarTotal+' · CHECKPOINT · Press R to respawn');}
 function runCreatorGameplayEvent(trigger){const result=runGameplayEvent(gameplayProgram,trigger,gameplayState);if(!result)return;gameplayState=result.state;for(const effect of result.effects){if(effect.type==='message'){setStatus('GAMEPLAY · '+effect.text)}else if(effect.type==='score-changed'){setStatus('GAMEPLAY SCORE · '+effect.score)}else if(effect.type==='flag-changed'){setStatus('GAMEPLAY FLAG · '+effect.key+' = '+effect.value)}}}
 function startPlaytest(){if(terrainMode){terrainMode=false;const terrainButton=panel.querySelector('[data-action="terrain-toggle"]');terrainButton.textContent='TERRAIN: OFF';terrainButton.setAttribute('aria-pressed','false')}playMode=true;panel.classList.add('qs-testing');const button=panel.querySelector('.qs-head [data-action="test"]');button.textContent='■ STOP PLAYTEST';button.dataset.testing='true';playKeys.w=playKeys.a=playKeys.s=playKeys.d=false;playKeys.jump=false;playVelocity=0;playGrounded=true;playSupportMesh=null;playStarsCollected=0;playKeysCollected=0;playDoorHintId='';playComplete=false;playGoalPrompted=false;playHazardCooldown=0;playStartedAt=performance.now();gameplayState={flags:Object.create(null),score:0};runCreatorGameplayEvent('start');playProjectId=activeProjectId||(activeProjectId=makeId());const savedStats=normalizePlaytestStats(read('quanta_creator_playtest_stats_v1',{}));playBestTime=Number.isFinite(savedStats?.[playProjectId]?.bestTime)?savedStats[playProjectId].bestTime:null;renderPlaytestRecord();lastPlayHudAt=0;const spawnMarker=objects.find(mesh=>mesh.userData.type==='spawn');playCheckpoint=spawnMarker?{x:spawnMarker.position.x,y:findSurfaceHeightAt(spawnMarker.position.x,spawnMarker.position.z,spawnMarker.position.y),z:spawnMarker.position.z}:{x:0,y:0,z:8};playCheckpointId=spawnMarker?.userData.objectId||'default';playStarTotal=objects.filter(mesh=>mesh.userData.type==='star').length;playKeyTotal=objects.filter(mesh=>mesh.userData.type==='key').length;objects.forEach((mesh,index)=>{const motion=createCreatorPlaytestMotion(mesh,index);if(motion)mesh.userData.playtestMotion=motion});objects.filter(mesh=>mesh.userData.type==='star'||mesh.userData.type==='key'||mesh.userData.type==='door').forEach(mesh=>{mesh.visible=true});const spawn=collidesAt(playCheckpoint.x,playCheckpoint.z,playCheckpoint.y)?{x:0,y:0,z:8}:playCheckpoint;playCheckpoint=spawn;playAvatar.position.set(spawn.x,spawn.y,spawn.z);playAvatar.visible=true;playYaw=0;playPitch=.12;playCameraDistance=7;setStatus('Playtest started · collect every star and reach the finish gate.');updatePlayHud();}
 function stopPlaytest(){for(const mesh of objects){const motion=mesh.userData.playtestMotion;if(motion){mesh.position.set(motion.origin.x,motion.origin.y,motion.origin.z);delete mesh.userData.playtestMotion}}playSupportMesh=null;playMode=false;playStartedAt=0;panel.classList.remove('qs-testing');const button=panel.querySelector('.qs-head [data-action="test"]');button.textContent='▶ PLAYTEST';button.dataset.testing='false';playAvatar.visible=false;objects.filter(mesh=>mesh.userData.type==='star'||mesh.userData.type==='key'||mesh.userData.type==='door').forEach(mesh=>{mesh.visible=true});Object.keys(playKeys).forEach(key=>playKeys[key]=false);updatePlayHint('DRAG TO ORBIT · SCROLL TO ZOOM · CTRL/⌘ OR SHIFT-CLICK TO MULTI-SELECT');updateCamera()}
 function updatePlaytest(dt){const p=playAvatar.position;if(!playComplete){if(performance.now()-lastPlayHudAt>250){updatePlayHud();lastPlayHudAt=performance.now()}const playElapsed=(performance.now()-playStartedAt)/1000;for(const mesh of objects){const motion=mesh.userData.playtestMotion;if(motion){const position=getCreatorPlaytestMotionPosition(motion.origin,playElapsed,motion);if(position)mesh.position.set(position.x,position.y,position.z)}}if(playSupportMesh){if(!playSupportMesh.visible){playSupportMesh=null}else{const dx=playSupportMesh.position.x-playSupportPosition.x,dy=playSupportMesh.position.y-playSupportPosition.y,dz=playSupportMesh.position.z-playSupportPosition.z,nx=p.x+dx,nz=p.z+dz;if(!collidesAt(nx,p.z,p.y)&&!collidesAt(p.x,nz,p.y)){p.x=nx;p.z=nz;p.y+=dy}else playSupportMesh=null;playSupportPosition.copy(playSupportMesh?.position||playSupportPosition)}}playHazardCooldown=Math.max(0,playHazardCooldown-dt);const forward=(playKeys.w||playKeys.arrowup?1:0)-(playKeys.s||playKeys.arrowdown?1:0),side=(playKeys.d||playKeys.arrowright?1:0)-(playKeys.a||playKeys.arrowleft?1:0),length=Math.hypot(forward,side);if(length){const f=forward/length,s=side/length,dx=Math.sin(playYaw)*f+Math.cos(playYaw)*s,dz=-Math.cos(playYaw)*f+Math.sin(playYaw)*s,speed=playKeys.shift?10:6,nx=THREE.MathUtils.clamp(p.x+dx*speed*dt,-46,46),nz=THREE.MathUtils.clamp(p.z+dz*speed*dt,-46,46);if(!collidesAt(nx,p.z,p.y))p.x=nx;if(!collidesAt(p.x,nz,p.y))p.z=nz;playAvatar.rotation.y=Math.atan2(-dx,-dz)}if(playKeys.jump&&playGrounded){playVelocity=9.5;playGrounded=false;playSupportMesh=null}const previousY=p.y;playVelocity-=18*dt;p.y+=playVelocity*dt;let landingHeight=0,landedOn=null;if(playVelocity<=0){for(const platform of objects){if(!platform.visible||markerTypes.has(platform.userData.type))continue;const bounds=new THREE.Box3().setFromObject(platform);const overlaps=p.x+.34>bounds.min.x&&p.x-.34<bounds.max.x&&p.z+.34>bounds.min.z&&p.z-.34<bounds.max.z;if(overlaps&&previousY>=bounds.max.y-.06&&p.y<=bounds.max.y&&bounds.max.y>=landingHeight){landingHeight=bounds.max.y;landedOn=platform}}}if(p.y<=landingHeight){p.y=landingHeight;playVelocity=0;playGrounded=true;playSupportMesh=landedOn;if(landedOn)playSupportPosition.copy(landedOn.position)}else{playGrounded=false;playSupportMesh=null}if(p.y<-6){respawnPlaytest()}
  const avatarPoint=new THREE.Vector3(p.x,p.y+1.05,p.z);
  for(const marker of objects){if(!marker.visible)continue;const type=marker.userData.type,distanceToMarker=avatarPoint.distanceTo(marker.position);if(type==='door'){if(distanceToMarker<2.3){if(playKeysCollected>0){playKeysCollected--;marker.visible=false;playDoorHintId='';setStatus('KEY USED · DOOR OPENED · '+playKeysCollected+' KEY(S) LEFT');updatePlayHint('DOOR OPEN · KEYS '+playKeysCollected+'/'+playKeyTotal+' · KEEP GOING')}else if(playDoorHintId!==marker.userData.objectId){playDoorHintId=marker.userData.objectId;setStatus('LOCKED DOOR · Find a key to open this door.');updatePlayHint('LOCKED DOOR · KEYS '+playKeysCollected+'/'+playKeyTotal)}}continue}if(!markerTypes.has(type))continue;
   if(type==='hazard'&&distanceToMarker<Math.max(1.4,marker.scale.x*1.65)&&playHazardCooldown<=0){playHazardCooldown=1.25;setStatus('RESET ZONE · returning to your checkpoint.');respawnPlaytest();break;}
   else if(type==='star'&&distanceToMarker<1.65){marker.visible=false;playStarsCollected++;runCreatorGameplayEvent('collect');setStatus('STAR COLLECTED · '+playStarsCollected+'/'+playStarTotal);updatePlayHint('STARS '+playStarsCollected+'/'+playStarTotal+' · KEEP GOING · R RESPAWN');}
   else if(type==='key'&&distanceToMarker<1.65){marker.visible=false;playKeysCollected++;playDoorHintId='';setStatus('KEY COLLECTED · '+playKeysCollected+'/'+playKeyTotal+' · A LOCKED DOOR MAY BE NEARBY.');updatePlayHint('KEYS '+playKeysCollected+'/'+playKeyTotal+' · FIND A LOCKED DOOR');}
   else if(type==='checkpoint'&&distanceToMarker<2.8&&playCheckpointId!==marker.userData.objectId){playCheckpoint={x:marker.position.x,y:findSurfaceHeightAt(marker.position.x,marker.position.z,marker.position.y),z:marker.position.z};playCheckpointId=marker.userData.objectId;runCreatorGameplayEvent('checkpoint');setStatus('CHECKPOINT ACTIVATED · progress saved for this playtest.');updatePlayHint('CHECKPOINT REACHED · STARS '+playStarsCollected+'/'+playStarTotal+' · R RESPAWN');}
   else if(type==='goal'&&distanceToMarker<2.25){if(playStarsCollected>=playStarTotal){playComplete=true;Object.keys(playKeys).forEach(key=>playKeys[key]=false);runCreatorGameplayEvent('finish');recordPlaytestFinish();}else if(!playGoalPrompted){playGoalPrompted=true;setStatus('The finish gate is locked. Collect '+(playStarTotal-playStarsCollected)+' more star(s).');updatePlayHint('FINISH LOCKED · '+playStarsCollected+'/'+playStarTotal+' STARS');}}
  }
 }
 camera.position.set(p.x-Math.sin(playYaw)*playCameraDistance,p.y+2.4+playCameraDistance*.15+playPitch*4,p.z+Math.cos(playYaw)*playCameraDistance);camera.lookAt(p.x,p.y+1.1,p.z);avatarBody.rotation.z=!playComplete&&Math.hypot(playKeys.w?1:0,playKeys.a?1:0,playKeys.s?1:0,playKeys.d?1:0)?Math.sin(performance.now()*.012)*.08:0}
 function resize(){if(!renderer)return;const r=stage.getBoundingClientRect();renderer.setSize(Math.max(1,r.width),Math.max(1,r.height),false);camera.aspect=Math.max(1,r.width)/Math.max(1,r.height);camera.updateProjectionMatrix()}
 function renderLoop(){if(!open||!renderer)return;const dt=Math.min(clock.getDelta(),.04);if(playMode)updatePlaytest(dt);else updateCamera();renderer.render(scene,camera);frameRequest=requestAnimationFrame(renderLoop)}
 function openStudio(){onOpen();panel.classList.add('qs-open');open=true;refreshProjectList();resize();refreshCloudDrafts();cancelAnimationFrame(frameRequest);renderLoop()}
 function closeStudio(){if(playMode)stopPlaytest();panel.classList.remove('qs-open');open=false;cancelAnimationFrame(frameRequest)}
 function newProject(){if(objects.length&&!window.confirm('Start a new world? Save your current project first to keep it.'))return;recordCurrentEdit();clearObjects();activeProjectId=null;publishedWorldId=null;publishedWorldRevision=null;cloudProjectId=null;cloudProjectRevision=null;unpublishOnlineButton.disabled=true;nameInput.value='My First World';descriptionInput.value='';genreInput.value='Adventure';projectInfo.textContent='New unsaved project.';renderPlaytestRecord();setStatus('New project created.')}
 function openSaved(){const p=readProjects().find(x=>x.id===projectSelect.value);if(!p){setStatus('Choose a saved project first.');return}loadProject(p)}
 function toggleTestView(){if(playMode){stopPlaytest();setStatus('Playtest stopped. Back in Creator Studio.')}else startPlaytest()}
 publishOnlineButton.addEventListener('click',publishOnline);refreshOnlineButton.addEventListener('click',refreshOnlineCatalog);myWorldsButton.addEventListener('click',()=>{showingMyWorldsOnly=!showingMyWorldsOnly;renderOnlineCatalog()});unpublishOnlineButton.addEventListener('click',unpublishOnline);cloudSaveButton.addEventListener('click',saveCloudDraft);cloudLoadButton.addEventListener('click',openCloudDraft);cloudDeleteButton.addEventListener('click',deleteCloudDraft);
 panel.addEventListener('click',event=>{
  const add=event.target.closest('[data-add]');if(add){addObject(add.dataset.add);return}
  const action=event.target.closest('[data-action]')?.dataset.action;if(!action)return;
  if(action==='close')closeStudio();else if(action==='undo')undoEdit();else if(action==='redo')redoEdit();else if(action==='new')newProject();else if(action==='save')saveProject();else if(action==='export')exportProject();else if(action==='import')importInput.click();else if(action==='open')openSaved();else if(action==='template-obby')addTemplate('obby');else if(action==='template-castle')addTemplate('castle');else if(action==='template-race')addTemplate('race');else if(action==='template-forest')addTemplate('forest');else if(action==='template-desert')addTemplate('desert');else if(action==='template-snow')addTemplate('snow');else if(action==='template-puzzle')addTemplate('puzzle');else if(action==='moving-platform')addObject('box',{name:'Moving Platform',x:0,y:.8,z:-6,scale:2,color:'#67dfff'});else if(action==='moving-hazard')addObject('hazard',{name:'Moving Hazard',x:3,y:.12,z:-9,scale:1,color:'#ff7c8f'});else if(action==='duplicate')duplicateSelected();else if(action==='delete')deleteSelected();else if(action==='publish')publishLocal();else if(action==='reset-camera'){yaw=.72;pitch=.62;distance=18;setStatus('Camera reset.')}else if(action==='snap'){snapEnabled=!snapEnabled;const snapButton=panel.querySelector('[data-action="snap"]');snapButton.textContent='SNAP: '+(snapEnabled?'ON':'OFF');snapButton.setAttribute('aria-pressed',String(snapEnabled));setStatus(snapEnabled?'Move snapping is on (0.5 unit grid).':'Move snapping is off.')}else if(action==='move-axis'){moveAxis=moveAxis==='xz'?'y':'xz';const axisButton=panel.querySelector('[data-action="move-axis"]');axisButton.textContent='MOVE: '+moveAxis.toUpperCase();setStatus(moveAxis==='xz'?'Drag objects across the ground plane.':'Drag up/down to change object height.')}else if(action==='terrain-toggle'){terrainMode=!terrainMode;const b=panel.querySelector('[data-action="terrain-toggle"]');b.textContent='TERRAIN: '+(terrainMode?'ON':'OFF');b.setAttribute('aria-pressed',String(terrainMode));playHint.textContent=terrainMode?'TERRAIN BRUSH · CLICK OR DRAG TO PAINT · CHANGE MATERIAL/LAYER ABOVE':'DRAG TO ORBIT · SCROLL TO ZOOM · CTRL/⌘ OR SHIFT-CLICK TO MULTI-SELECT';setStatus(terrainMode?'Terrain brush enabled. Click or drag on the ground to paint tiles.':'Terrain brush disabled.')}else if(action==='test')toggleTestView();
 });
 nameInput.addEventListener('focus',beginMetadataEdit);nameInput.addEventListener('blur',event=>{nameInput.value=clean(nameInput.value,36)||'Untitled World';finishMetadataEdit(event)});descriptionInput.addEventListener('focus',beginMetadataEdit);descriptionInput.addEventListener('blur',event=>{descriptionInput.value=clean(descriptionInput.value,180);finishMetadataEdit(event)});genreInput.addEventListener('focus',beginMetadataEdit);genreInput.addEventListener('change',event=>{if(!GENRES.has(genreInput.value))genreInput.value='Other';finishMetadataEdit(event)});
 if(renderer){
  const setPointer=(event)=>{const r=renderer.domElement.getBoundingClientRect();pointer.x=(event.clientX-r.left)/Math.max(1,r.width)*2-1;pointer.y=-(event.clientY-r.top)/Math.max(1,r.height)*2+1};
  const groundHit=(event,height)=>{setPointer(event);raycaster.setFromCamera(pointer,camera);const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-height),point=new THREE.Vector3();return raycaster.ray.intersectPlane(plane,point)};
  const paintTerrainCell=(x,z)=>{
   if(objects.length>=MAX_OBJECTS){setStatus('Terrain brush reached the 120-object scene limit.');return false}
   const layer=Number($('#qsTerrainLayer').value)||0,y=layer+.5;
   const exists=objects.some(mesh=>mesh.userData.terrainTile&&Math.abs(mesh.position.x-x)<.001&&Math.abs(mesh.position.z-z)<.001&&Math.abs(mesh.position.y-y)<.001);
   if(exists)return false;
   const item={id:makeId(),type:'box',name:'Terrain Tile',x,y,z,scale:.8,color:$('#qsTerrainMaterial').value};
   const mesh=makeMesh(item);mesh.userData.terrainTile=true;objectsRoot.add(mesh);objects.push(mesh);terrainStrokeAdded++;terrainStrokeChanged=true;return true;
  };
  const paintTerrainAt=event=>{
   const point=groundHit(event,0);if(!point)return;
   const target={x:Math.round(point.x),z:Math.round(point.z)};
   const path=traceTerrainCells(terrainLastCell||target,target);
   const radius=Number($('#qsTerrainRadius').value)||0;
   const mode=$('#qsTerrainMode').value;
   if(mode==='paint'){
    const cells=expandTerrainBrushCells(path,radius,{maxCells:Math.max(1,MAX_OBJECTS-objects.length+terrainStrokeAdded)});
    cells.forEach(cell=>paintTerrainCell(cell.x,cell.z));
   }else{
    const tiles=objects.filter(mesh=>mesh.userData.terrainTile).map(mesh=>({x:mesh.position.x,z:mesh.position.z,y:mesh.position.y}));
    for(const center of path){
     const changes=sculptTerrainHeights(tiles,center,Math.max(1,radius),mode,Number($('#qsTerrainStrength').value)||.22);
     for(const change of changes){
      const mesh=objects.find(item=>item.userData.terrainTile&&Math.abs(item.position.x-change.x)<.001&&Math.abs(item.position.z-change.z)<.001&&Math.abs(item.position.y-change.fromY)<.001);
      if(mesh&&Math.abs(mesh.position.y-change.y)>.0001){mesh.position.y=change.y;terrainStrokeChanged=true;const tile=tiles.find(item=>item.x===change.x&&item.z===change.z&&Math.abs(item.y-change.fromY)<.001);if(tile)tile.y=change.y;}
     }
    }
   }
   refreshTerrainGeometry();
   terrainLastCell=target;
  };
  const terrainRadius=$('#qsTerrainRadius'),terrainRadiusValue=$('#qsTerrainRadiusValue'),terrainStrength=$('#qsTerrainStrength'),terrainStrengthValue=$('#qsTerrainStrengthValue');terrainRadius.addEventListener('input',()=>{terrainRadiusValue.textContent=terrainRadius.value;});terrainStrength.addEventListener('input',()=>{terrainStrengthValue.textContent=Number(terrainStrength.value).toFixed(2);});
  const finishTerrainStroke=()=>{
   suppressHistory=false;
   if(terrainStrokeBaseline&&terrainStrokeChanged){recordHistoryState(terrainStrokeBaseline);renderInspector();setStatus($('#qsTerrainMode').value==='paint'?'Painted '+terrainStrokeAdded+' terrain tile'+(terrainStrokeAdded===1?'':'s')+'. Undo once to remove this brush stroke.':'Terrain '+$('#qsTerrainMode').value+' stroke complete. Undo once to reverse it.')}
   terrainStrokeBaseline=null;terrainLastCell=null;terrainStrokeAdded=0;terrainStrokeChanged=false;
  };
  renderer.domElement.addEventListener('pointerdown',event=>{
   if(playMode){pointerDown={x:event.clientX,y:event.clientY,moved:false,mode:'playLook'};renderer.domElement.setPointerCapture(event.pointerId);return}
   if(terrainMode){
    terrainStrokeBaseline=historySnapshot();terrainStrokeAdded=0;terrainStrokeChanged=false;terrainLastCell=null;suppressHistory=true;
    paintTerrainAt(event);pointerDown={x:event.clientX,y:event.clientY,moved:false,mode:'terrain'};
    renderer.domElement.setPointerCapture(event.pointerId);return;
   }
   setPointer(event);raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects(objects,false)[0];
   if(hit){
    const additive=event.shiftKey||event.ctrlKey||event.metaKey;
    if(additive){selectObject(hit.object,true);moveState=null;pointerDown={x:event.clientX,y:event.clientY,moved:false,mode:'select'};renderer.domElement.setPointerCapture(event.pointerId);return}
    if(!selectedObjects.has(hit.object))selectObject(hit.object);else{selected=hit.object;renderInspector()}
    const members=[...selectedObjects],point=groundHit(event,hit.object.position.y);
    moveBaseline=historySnapshot();
    moveState=point?{anchor:hit.object,items:members.map(mesh=>({mesh,x:mesh.position.x,y:mesh.position.y,z:mesh.position.z})),offsetX:hit.object.position.x-point.x,offsetZ:hit.object.position.z-point.z,height:hit.object.position.y,startClientY:event.clientY}:null;
    pointerDown={x:event.clientX,y:event.clientY,moved:false,mode:'move'};
   }else{selectObject(null);moveState=null;pointerDown={x:event.clientX,y:event.clientY,moved:false,mode:'orbit'}}
   renderer.domElement.setPointerCapture(event.pointerId);
  });
  renderer.domElement.addEventListener('pointermove',event=>{
   if(!pointerDown)return;
   const dx=event.clientX-pointerDown.x,dy=event.clientY-pointerDown.y;
   if(playMode&&pointerDown.mode==='playLook'){if(Math.abs(dx)+Math.abs(dy)>2)pointerDown.moved=true;if(pointerDown.moved){playYaw-=dx*.006;playPitch=THREE.MathUtils.clamp(playPitch+dy*.003,-.2,.5);pointerDown.x=event.clientX;pointerDown.y=event.clientY}return}
   if(Math.abs(dx)+Math.abs(dy)>3)pointerDown.moved=true;
   if(pointerDown.moved&&pointerDown.mode==='terrain'){paintTerrainAt(event)}
   else if(pointerDown.moved&&pointerDown.mode==='orbit'){yaw-=dx*.006;pitch=THREE.MathUtils.clamp(pitch+dy*.004,-.15,1.15);pointerDown.x=event.clientX;pointerDown.y=event.clientY}
   else if(pointerDown.moved&&pointerDown.mode==='move'&&moveState){
    let delta=null;
    if(moveAxis==='y'){
     let y=-(event.clientY-moveState.startClientY)*.04;if(snapEnabled)y=Math.round(y*2)/2;
     delta=clampGroupTranslation(moveState.items,{x:0,y,z:0});
    }else{
     const point=groundHit(event,moveState.height);
     if(point){let x=point.x+moveState.offsetX-moveState.anchor.x,z=point.z+moveState.offsetZ-moveState.anchor.z;if(snapEnabled){x=Math.round(x*2)/2;z=Math.round(z*2)/2}delta=clampGroupTranslation(moveState.items,{x,y:0,z})}
    }
    if(delta){moveState.items.forEach(item=>item.mesh.position.set(item.x+delta.x,item.y+delta.y,item.z+delta.z));if(selected){$('#qsX').value=selected.position.x.toFixed(2);$('#qsY').value=selected.position.y.toFixed(2);$('#qsZ').value=selected.position.z.toFixed(2)}setStatus('Moving '+moveState.items.length+' object'+(moveState.items.length===1?'':'s')+(moveAxis==='y'?' vertically.':' across the build area.'))}
   }
  });
  renderer.domElement.addEventListener('pointerup',event=>{
   if(playMode&&pointerDown?.mode==='playLook'){pointerDown=null;return}
   if(pointerDown?.mode==='terrain'){finishTerrainStroke();pointerDown=null;return}
   if(pointerDown&&!pointerDown.moved&&pointerDown.mode==='orbit'){setPointer(event);raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects(objects,false)[0];selectObject(hit?hit.object:null)}
   else if(pointerDown?.mode==='move'){setStatus('Object moved. Save the project to keep the change.');if(pointerDown.moved&&moveBaseline)recordHistoryState(moveBaseline)}
   pointerDown=null;moveState=null;moveBaseline=null;
  });
  const cancelCanvasPointer=()=>{if(pointerDown?.mode==='terrain')finishTerrainStroke();if(pointerDown?.mode==='move'&&pointerDown.moved&&moveBaseline)recordHistoryState(moveBaseline);pointerDown=null;moveState=null;moveBaseline=null};
  renderer.domElement.addEventListener('pointercancel',cancelCanvasPointer);
  renderer.domElement.addEventListener('lostpointercapture',cancelCanvasPointer);
  window.addEventListener('blur',()=>{if(pointerDown?.mode==='terrain'){finishTerrainStroke();pointerDown=null}});
  renderer.domElement.addEventListener('wheel',event=>{event.preventDefault();if(playMode)playCameraDistance=clampPlayCameraDistance(playCameraDistance+Math.sign(event.deltaY)*1.25);else distance=THREE.MathUtils.clamp(distance+Math.sign(event.deltaY)*1.5,7,45)},{passive:false});
 }
 playControls.querySelector('[data-play-action="respawn"]').addEventListener('click',respawnPlaytest);
 playControls.querySelector('[data-play-action="zoom-in"]').addEventListener('click',()=>{playCameraDistance=clampPlayCameraDistance(playCameraDistance-1.25)});
 playControls.querySelector('[data-play-action="zoom-out"]').addEventListener('click',()=>{playCameraDistance=clampPlayCameraDistance(playCameraDistance+1.25)});
 playControls.querySelectorAll('[data-play-key]').forEach(button=>{const key=button.dataset.playKey;button.addEventListener('pointerdown',event=>{event.preventDefault();button.setPointerCapture(event.pointerId);playKeys[key]=true});for(const eventName of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(eventName,()=>{playKeys[key]=false})});
 window.addEventListener('keydown',event=>{if(!open||!playMode||/input|textarea|select/i.test(event.target?.tagName||''))return;const key=event.key.toLowerCase();if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright','shift'].includes(key)){playKeys[key]=true;event.preventDefault()}if(event.code==='Space'){playKeys.jump=true;event.preventDefault()}if(key==='r'){respawnPlaytest();event.preventDefault()}});
 window.addEventListener('keyup',event=>{const key=event.key.toLowerCase();if(key in playKeys)playKeys[key]=false;if(event.code==='Space')playKeys.jump=false});window.addEventListener('blur',()=>Object.keys(playKeys).forEach(key=>playKeys[key]=false));
 refreshProjectList();renderInspector();refreshHistoryButtons();launch.addEventListener('click',openStudio);
 window.addEventListener('keydown',event=>{if(!open||playMode||/input|textarea|select/i.test(event.target?.tagName||''))return;const key=event.key.toLowerCase();if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();if(selected)deleteSelected();return}if(!(event.metaKey||event.ctrlKey))return;if(key==='z'){event.preventDefault();if(event.shiftKey)redoEdit();else undoEdit()}else if(key==='y'){event.preventDefault();redoEdit()}else if(key==='d'){event.preventDefault();duplicateSelected()}else if(key==='c'&&selected){event.preventDefault();copySelected()}else if(key==='v'&&clipboardDescriptors.length){event.preventDefault();pasteClipboard()}});
 window.addEventListener('keydown',event=>{if(event.key==='Escape'&&open)closeStudio()});window.addEventListener('resize',()=>{if(open)resize()});
 addObject('box',{x:0,y:.8,z:0,name:'Starter Cube',color:'#67dfff'});setStatus(renderer?'Studio ready. Add objects to start building.':'WebGL is required for 3D editing.');refreshOnlineCatalog();
 return{open:openStudio,close:closeStudio,save:saveProject,openPublishedWorld(world){loadProject(world,false);openStudio()},dispose(){closeStudio();renderer?.dispose();style.remove();panel.remove();launch.remove()}};
}
