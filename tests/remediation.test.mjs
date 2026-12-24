import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { indexedDB, IDBKeyRange } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
const dom = new JSDOM('<!doctype html><body></body>',{ url: 'https://localhost/', pretendToBeVisual: true });
globalThis.document = dom.window.document; globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;
for (const k of ['Node','Element','HTMLElement','SVGElement','NodeList','HTMLCollection','CustomEvent','getComputedStyle']) globalThis[k] = dom.window[k];
globalThis.indexedDB = indexedDB; globalThis.IDBKeyRange = IDBKeyRange;
for (const k of ['IDBDatabase','IDBRequest','IDBTransaction','IDBObjectStore','IDBIndex','IDBCursor']) globalThis[k] = (await import('fake-indexeddb'))[k];
const { TILE_TYPES, DATASETS } = await import('../src/tiles/registry.js');
const { donutParts, renderData } = await import('../src/charts/integrity.js');
const { numericExtent, LIMITS } = await import('../src/data/limits.js');
const { normalizeRows } = await import('../src/tiles/normalize.js');
const { sanitizeValue, materializeResult } = await import('../src/data/sql.js');
const { validateLayout, assertNoCollisions } = await import('../src/data/layout.js');
const { migrateLegacy } = await import('../src/data/migrate.js');
const { createQueryCoordinator, createPreviewGate } = await import('../src/data/queryCoordinator.js');
const { parseFile } = await import('../src/data/parse.js');
const { validateFilters, applyFilters, dateRangeForPreset, distinctValues, filterFieldType, sortAndLimitRows } = await import('../src/data/filters.js');
const { validateParameters, substituteParameters } = await import('../src/data/parameters.js');
const store = await import('../src/data/store.js');
const wranglingRecipes = await import('../src/data/wranglingRecipes.js');
const queries = await import('../src/data/queries.js');
const layout = (dataset = 'categorical') => ({ app: 'dashboard-builder', version: 1, defaultDataset: {kind:'dataset',ref:'upload:revenue'}, tiles: [{id:'bar1',type:'bar',dataset,x:0,y:0,w:6,h:5}] });
const total = rows => rows.reduce((s,r)=>s+r.value,0);

function isolatedQueries(t) {
  const snapshot = queries.querySnapshot();
  const keys = ['dashbuilder.queries.v1', 'klaroDash.queries.v1'];
  const storage = keys.map(key => [key, localStorage.getItem(key)]);
  queries.rollbackQueries([]);
  for (const key of keys) localStorage.removeItem(key);
  t.after(() => {
    queries.rollbackQueries(snapshot);
    for (const [key, value] of storage) {
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
    }
  });
}

test('T1: restored queries are untrusted regardless of a planted trust flag', t => {
  isolatedQueries(t);
  for (const [id, trust] of [['plain', {}], ['planted', {trusted:true}], ['blocked', {trusted:false}]]) {
    const input = {name:id, sql:'SELECT 1 AS value', columns:['value'], fieldKeys:['value'], mapping:{value:'value'}, ...trust};
    const before = structuredClone(input);
    assert.equal(queries.restoreQueries({[id]:input}), 1);
    assert.equal(queries.getQuery(id).trusted, false);
    assert.deepEqual(input, before);
  }
});

test('T1: reviewed saves create new trusted records and persist/export their trust', t => {
  isolatedQueries(t);
  const first = queries.saveQuery({name:'Reviewed', sql:'SELECT 1 AS value', columns:['value']});
  const second = queries.saveQuery({name:'Edited', sql:'SELECT 2 AS value', columns:['value']});
  assert.notEqual(first.id, second.id);
  assert.equal(queries.getQuery(first.id).sql, 'SELECT 1 AS value');
  assert.equal(queries.getQuery(first.id).trusted, true);
  assert.equal(queries.getQuery(second.id).trusted, true);
  assert.equal(first.persisted, true);
  const saved = JSON.parse(localStorage.getItem('dashbuilder.queries.v1'));
  assert.equal(saved.items[first.id].trusted, true);
  assert.equal(queries.inlineQueries([`query:${first.id}`])[first.id].trusted, true);
  queries.rollbackQueries([]);
  queries.loadPersistedQueries();
  assert.equal(queries.getQuery(first.id).trusted, true);
});

test('T1: untrusted imports survive both import serialization and a subsequent local save/reload', t => {
  isolatedQueries(t);
  queries.restoreQueries({imported:{name:'Imported', sql:'SELECT 1 AS value', trusted:true}});
  const serialized = queries.serializeQueries();
  assert.equal(JSON.parse(serialized).items.imported.trusted, false);
  localStorage.setItem('dashbuilder.queries.v1', serialized);
  queries.rollbackQueries([]);
  queries.loadPersistedQueries();
  assert.equal(queries.getQuery('imported').trusted, false);
  queries.saveQuery({sql:'SELECT 2 AS value'});
  assert.equal(JSON.parse(localStorage.getItem('dashbuilder.queries.v1')).items.imported.trusted, false);
  queries.rollbackQueries([]);
  queries.loadPersistedQueries();
  assert.equal(queries.getQuery('imported').trusted, false);
  assert.equal(queries.inlineQueries(['query:imported']).imported.trusted, false);
});

test('T1: persisted queries without a trust field are grandfathered as trusted', t => {
  isolatedQueries(t);
  localStorage.setItem('dashbuilder.queries.v1', JSON.stringify({next:1,items:{
    old:{sql:'SELECT 1 AS value'}, blocked:{sql:'SELECT 2 AS value',trusted:false}
  }}));
  assert.equal(queries.loadPersistedQueries(), 2);
  assert.equal(queries.getQuery('old').trusted, true);
  assert.equal(queries.getQuery('blocked').trusted, false);
});

test('T1: layout import drops planted trust and cannot replace SQL under an existing trusted id', t => {
  isolatedQueries(t);
  const query = {name:'Reviewed',sql:'SELECT 1 AS value',columns:['value'],fieldKeys:[],mapping:{},dependencies:null,trusted:true};
  const input = {...layout('query:planted'), queries:{planted:query}};
  // A table has dynamic fields and needs no field mapping.
  input.tiles[0].type = 'table';
  const candidate = validateLayout(input);
  assert.equal(Object.hasOwn(candidate.queries.planted, 'trusted'), false);
  assert.equal(input.queries.planted.trusted, true);
  queries.restoreQueries(candidate.queries);
  assert.equal(queries.getQuery('planted').trusted, false);

  const saved = queries.saveQuery(query);
  const changed = {...candidate,queries:{[saved.id]:{...candidate.queries.planted,sql:'SELECT 9 AS value'}}};
  assert.throws(() => assertNoCollisions(changed, () => null, queries.getQuery), /Conflicting queries id/);
  assert.equal(queries.restoreQueries({[saved.id]:{sql:'SELECT 9 AS value',trusted:false}}), 0);
  assert.equal(queries.getQuery(saved.id).sql, 'SELECT 1 AS value');
  assert.equal(queries.getQuery(saved.id).trusted, true);
});

test('R1: all eight donut categories total 48,240, independent of row order', () => {
  for (const rows of [DATASETS.categorical,[...DATASETS.categorical].reverse()]) {
    const parts = donutParts(rows); assert.equal(total(parts),48240); assert.equal(parts.length,6);
    const el = document.createElement('div'); TILE_TYPES.donut.render(el,{data:rows,options:{title:'Share'}});
    assert.match(el.textContent,/48,240/); assert.match(el.textContent,/Other/);
  }
  assert.deepEqual(donutParts([{label:'a',value:3},{label:'a',value:2}]),[{label:'a',value:5}]);
  const slices = (count, rows = count) => Array.from({ length: rows }, (_, i) => ({ label: `c${i % count}`, value: 1 }));
  assert.equal(renderData('donut', slices(5, 6)).note, '');
  assert.equal(renderData('donut', slices(5, 180)).note, '');
  assert.equal(renderData('donut', slices(6)).note, ''); // six slices: nothing folded
  assert.match(renderData('donut', slices(7)).note, /Other shown/);
  for (const v of [-1,0,null]) assert.throws(()=>donutParts([{label:'a',value:v}]));
});
test('R1: neutral units and default zero-inclusive shared domain through registry', async () => {
  const el = document.createElement('div');
  TILE_TYPES.bar.render(el,{data:[{label:'Revenue',value:10}],options:{}});
  assert.doesNotMatch(el.textContent,/Requests|Rent burden|Rate per/);
  TILE_TYPES.bar.render(el,{data:[{label:'Revenue',value:10}],options:{tileOptions:{xLabel:'USD'}}});
  assert.match(el.textContent,/USD/);
  const { smallMultiples } = await import('../src/charts/charts.js');
  const domains=[]; smallMultiples([{facet:'a',value:10},{facet:'b',value:20}],{facet:'facet',value:'value',chart:(_,o)=>{ domains.push(o.yDomain); return document.createElement('div'); }});
  assert.deepEqual(domains,[[0,20],[0,20]]);
});
test('R3: every binding survives migration, reload and JSON without input mutation', () => {
  for (const dataset of ['categorical','upload:u1','query:q1',null]) {
    const original = layout(dataset), raw = JSON.stringify(original);
    const v2 = validateLayout(original), roundTrip = validateLayout(JSON.parse(JSON.stringify(v2)));
    assert.equal(JSON.stringify(original),raw); assert.equal(roundTrip.tiles[0].dataset,dataset);
    assert.deepEqual(roundTrip.tiles[0].binding,dataset === null ? {mode:'dashboard'} : {mode:'explicit',ref:dataset});
    assert.equal(roundTrip.version,5);
  }
});
test('R7: malformed envelopes fail validation before any mutation', () => {
  const changes = [l=>l.version=99,l=>l.tiles[0].type='constructor',l=>l.tiles.push({...l.tiles[0]}),l=>l.tiles[0].x=Infinity,l=>l.tiles[0].w=13,l=>l.datasets={u:{rows:[{a:{nested:true}}]}},l=>l.queries={q:{sql:'SELECT 1',columns:['a'],mapping:{value:'missing'}}}];
  for (const change of changes) { const l=layout(); change(l); assert.throws(()=>validateLayout(l)); }
  const candidate=validateLayout({...layout('upload:u'),datasets:{u:{name:'new',rows:[{label:'a',value:2}],columns:['label','value']}}});
  assert.throws(()=>assertNoCollisions(candidate,()=>({name:'old',rows:[{value:1}]}),()=>null),/Conflicting/);
});
test('Desktop parity: saved views validate and survive layout round trips', () => {
  const saved = { id: 'view-1', name: 'West region', theme: 'paper', currentPageId:'page-1', filters: [{ id:'f1', field:'region', op:'is', values:['West'] }], parameters: [] };
  const roundTrip = validateLayout({ ...layout(), savedViews:[saved] });
  assert.deepEqual(roundTrip.savedViews, [saved]);
  assert.deepEqual(validateLayout(JSON.parse(JSON.stringify(roundTrip))).savedViews, [saved]);
  for (const invalid of [[{...saved,id:'bad id'}],[{...saved,name:'  '}],[{...saved,theme:'unknown'}],[{...saved,filters:[{id:'f',field:'x',op:'hack',values:[]}]}]]) {
    assert.throws(() => validateLayout({ ...layout(), savedViews:invalid }));
  }
});
test('Desktop parity: multi-page layouts and dashboard/page/chart filter scopes round-trip safely', () => {
  const input={app:'dashboard-builder',version:4,rowHeight:24,theme:'paper',pages:[{id:'overview',name:'Overview'},{id:'detail',name:'Detail'}],currentPageId:'detail',
    defaultDataset:{kind:'samples'},tiles:[
      {id:'one',type:'bar',dataset:'categorical',binding:{mode:'explicit',ref:'categorical'},pageId:'overview',x:0,y:0,w:6,h:15},
      {id:'two',type:'scatter',dataset:'scatter',binding:{mode:'explicit',ref:'scatter'},pageId:'detail',x:0,y:0,w:6,h:15}],
    filters:[{id:'dash',field:'label',op:'is',values:['Housing'],scope:'dashboard'},
      {id:'page',field:'label',op:'is',values:['Housing'],scope:'page',pageId:'detail'},
      {id:'charts',field:'group',op:'is',values:['A'],scope:'charts',targets:[{tileId:'two',field:'group'}]}]};
  const saved=validateLayout(input);
  assert.equal(saved.version,5);assert.equal(saved.currentPageId,'detail');assert.equal(saved.tiles[0].pageId,'overview');
  assert.deepEqual(validateLayout(JSON.parse(JSON.stringify(saved))).filters,saved.filters);
  assert.throws(()=>validateLayout({...input,filters:[{id:'page',field:'label',op:'is',values:['Housing'],scope:'page',pageId:'missing'}]}),/missing page/);
  assert.throws(()=>validateLayout({...input,currentPageId:'missing'}),/current dashboard page/);
  const rows=[{label:'A',value:1},{label:'B',value:2}];
  const scoped=validateFilters([{id:'page-only',field:'label',op:'is',values:['A'],scope:'page',pageId:'detail'}]);
  assert.deepEqual(applyFilters(rows,scoped,{pageId:'detail'}).rows,[rows[0]]);
  assert.deepEqual(applyFilters(rows,scoped,{pageId:'overview'}).rows,rows);
  const destination={...input,tiles:input.tiles.map(tile=>tile.id==='one'?{...tile,tileOptions:{clickDestinationPageId:'detail'}}:tile)};
  assert.equal(validateLayout(destination).tiles[0].tileOptions.clickDestinationPageId,'detail');
  assert.throws(()=>validateLayout({...destination,tiles:destination.tiles.map(tile=>({...tile,tileOptions:{clickDestinationPageId:'overview'}}))}),/different page/);
  assert.throws(()=>validateLayout({...destination,tiles:destination.tiles.map(tile=>({...tile,tileOptions:{clickDestinationPageId:'missing'}}))}),/chart option/);
});
test('R8: exact integers survive SQL, JSON, store and KPI; plotting refuses approximation', async () => {
  for (const n of [9007199254740991n,9007199254740992n,9007199254740993n,-9007199254740993n]) {
    const exact=sanitizeValue(n,'Int64'); assert.equal(String(exact),String(n));
    const rows=normalizeRows(TILE_TYPES.kpi,[{label:'Exact',value:exact}],{label:'label',value:'value'}).rows;
    const {id}=store.saveDataset({name:'Exact',columns:['label','value'],rows,fieldKeys:[],mapping:{}});
    assert.equal(await store.persistDataset(id),true); assert.equal(JSON.parse(JSON.stringify(store.getDataset(id))).rows[0].value,String(n));
    const el=document.createElement('div'); TILE_TYPES.kpi.render(el,{data:rows,options:{}}); assert.match(el.textContent,new RegExp(String(n)));
    if (n > 9007199254740991n || n < -9007199254740991n) assert.throws(()=>normalizeRows(TILE_TYPES.bar,[{label:'a',value:exact}],{label:'label',value:'value'}),/Precision/);
  }
  assert.equal(normalizeRows(TILE_TYPES.bar,[{value:'1e309'}],{value:'value'}).dropped,1);
});
test('R8: millisecond timestamp boundaries and timezone offsets are explicit; finer precision is refused', () => {
  assert.equal(sanitizeValue(Date.parse('2026-10-01T12:30:00.123Z'),'TimestampMillisecond'),'2026-10-01T12:30:00.123Z');
  assert.equal(sanitizeValue(Date.parse('2026-10-01T05:30:00.123-07:00'),'TimestampMillisecond'),'2026-10-01T12:30:00.123Z');
  assert.throws(()=>sanitizeValue(1000.123,'TimestampMicrosecond'),/Sub-millisecond/);
  assert.throws(()=>sanitizeValue(new Uint32Array([1,2]),'Decimal'),/decimals/);
});
test('R5: unavailable, quota, partial writes and read-back faults retain recoverable source across reload', async () => {
  const source=JSON.stringify({a:{rows:[{v:1}]},b:{rows:[{v:2}]}});
  for (const mode of ['unavailable','quota','partial','readback','success']) {
    const storage=new Map([['old',source]]), durable=new Map(), records=new Map();
    const adapter={getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)};
    const db=mode==='unavailable'?null:{get:async(_,id)=>mode==='readback'?undefined:durable.get(id),put:async(_,e)=>{if(mode==='quota'||(mode==='partial'&&e.id==='b'))throw new Error('quota'); durable.set(e.id,e);}};
    const ingest=(id,e,p)=>records.set(id,{...e,persisted:p});
    const failures=await migrateLegacy({storage:adapter,keys:['old'],db,ingest});
    assert.equal(storage.has('old'),mode!=='success');
    if (mode!=='success') {
      assert.equal(JSON.parse(storage.get('old')).b.rows[0].v,2); assert.ok(failures.length);
      const reload=new Map(); await migrateLegacy({storage:adapter,keys:['old'],db:null,ingest:(id,e)=>reload.set(id,e)}); assert.equal(reload.size,2);
    } else assert.equal(failures.length,0);
  }
  const corrupt={getItem:()=>'{bad',removeItem:()=>assert.fail('Corrupt source must be retained')};
  assert.equal((await migrateLegacy({storage:corrupt,keys:['old'],db:null,ingest:()=>{}})).length,1);
});
test('R7: partial IndexedDB import transaction aborts without publishing records', async () => {
  const { openDB } = await import('idb'); const db=await openDB('dashbuilder',1);
  await db.put('datasets',{id:'collision',rows:[]});
  await assert.rejects(store.restoreDatasets({staged:{rows:[{value:1}]},collision:{rows:[]}}));
  assert.equal(store.hasDataset('staged'),false); assert.equal(await db.get('datasets','staged'),undefined);
  db.close();
});
test('R4: deferred previews cannot apply SQL A after editing to B or a dataset revision', () => {
  let revision=1; const gate=createPreviewGate(()=>revision);
  const a=gate.begin('A'); gate.invalidate(); assert.equal(gate.accept(a,'B'),false); assert.equal(gate.eligible('B'),false);
  const b=gate.begin('B'); assert.equal(gate.accept(b,'B'),true); assert.equal(gate.eligible('B'),true);
  revision++; assert.equal(gate.eligible('B'),false);
  const c=gate.begin('C'); gate.invalidate(); assert.equal(gate.accept(c,'C'),false);
});
test('R4: revisions synchronize serially and superseded query results are rejected', async () => {
  let rev=1, release, syncCount=0, concurrent=0, max=0;
  const coordinator=createQueryCoordinator({revision:()=>rev,collect:()=>rev,sync:async()=>{concurrent++;max=Math.max(max,concurrent);syncCount++;await new Promise(r=>setTimeout(r,5));concurrent--;},execute:async()=>{await new Promise(r=>release=r);return {rows:[{value:1}]};}});
  const pending=coordinator.run('A');
  while(!release) await new Promise(r=>setTimeout(r,1));
  rev++; const newer=coordinator.ensure(); release();
  await assert.rejects(pending,/Datasets changed/); await newer;
  assert.equal(syncCount,2); assert.equal(max,1);
});
test('R6: 250,000-row fixtures have safe domains and bounded plotted marks', () => {
  const rows=Array.from({length:250000},(_,i)=>({x:i,y:i,value:i,date:i}));
  assert.deepEqual(numericExtent(rows.map(r=>r.value)),[0,249999]); assert.deepEqual(numericExtent([null,NaN]),[0,1]);
  const prepared=renderData('scatter',rows); assert.equal(prepared.rows.length,LIMITS.marks); assert.match(prepared.note,/250,000/); assert.equal(prepared.rows.at(-1).x,249999);
  const el=document.createElement('div'); TILE_TYPES.scatter.render(el,{data:rows,options:{tileOptions:{trend:true}}}); assert.ok(el.querySelector('svg'));
  assert.throws(()=>renderData('smallMultiples',Array.from({length:13},(_,i)=>({facet:i}))),/Facet limit/);
  assert.throws(()=>parseFile('a.csv','a\n'+'x'.repeat(LIMITS.fileBytes)),/64 MiB/);
  assert.throws(()=>parseFile('a.json',JSON.stringify([Object.fromEntries(Array.from({length:101},(_,i)=>['c'+i,i]))])),/Column/);
  assert.throws(()=>materializeResult({numRows:LIMITS.queryRows+1}),/result limit/);
});
test('numericExtent: constant values get a non-degenerate zero-anchored domain', () => {
  // Regression (autonomy cycle 3): a constant negative value previously
  // returned the zero-width domain [-3, -3], which heatmap/choropleth
  // colour scales and small-multiples shared domains consume directly.
  assert.deepEqual(numericExtent([-3, -3]), [-3, 0]);
  assert.deepEqual(numericExtent([-3]), [-3, 0]);
  // Previously correct results are preserved exactly.
  assert.deepEqual(numericExtent([5, 5]), [0, 5]);
  assert.deepEqual(numericExtent([0, 0]), [0, 1]);
  assert.deepEqual(numericExtent([2, 5]), [2, 5]);
  assert.deepEqual(numericExtent([null, NaN]), [0, 1]);
  assert.deepEqual(numericExtent([-3, -3], true), [-3, 0]);
  assert.deepEqual(numericExtent([5, 5], true), [0, 5]);
});
test('R2/R6: upload row boundaries and oversized dependency reasons are explicit', () => {
  const csv='label,value\n'+'a,1\n'.repeat(LIMITS.rows);
  assert.equal(parseFile('maximum.csv',csv).rows.length,LIMITS.rows);
  assert.throws(()=>parseFile('oversized.csv',csv+'a,1\n'),/Too many rows/);
  const {id}=store.saveDataset({name:'Oversized input',columns:['value'],rows:[{value:'x'.repeat(512*1024)}],fieldKeys:[],mapping:{}});
  const {inlined,skipped}=store.inlineDatasets([`upload:${id}`,'upload:missing']);
  assert.equal(Object.keys(inlined).length,0); assert.match(skipped[0],/Oversized input.*exceeds/); assert.match(skipped[1],/missing/);
});

 test('V3 geometry: legacy pixel positions and manual intent round-trip exactly', () => {
  for (const version of [1,2]) {
    const old = { ...layout(), version, tiles: [{...layout().tiles[0],y:900,h:1000,binding:{mode:'explicit',ref:'categorical'}}] };
    const next=validateLayout(old);
    assert.equal(next.rowHeight,24); assert.equal(next.tiles[0].y*24,900*72); assert.equal(next.tiles[0].h*24,1000*72);
    assert.equal(next.tiles[0].sizing,'manual'); assert.deepEqual(validateLayout(next),next);
  }
  const auto=validateLayout(layout()); auto.tiles[0].sizing='auto'; assert.equal(validateLayout(auto).tiles[0].sizing,'auto');
  assert.throws(()=>validateLayout({...auto,rowHeight:72}));
 });
 test('Content fit counts inset margins once; narrow facets preserve comparison widths and data', async () => {
   const {rowsForContent,facetGeometry}=await import('../src/tiles/geometry.js');
   assert.equal(rowsForContent(336,24,12),15);
   for (const count of [2,3,12]) for (const width of [220,480,512,780,1200]) {
     const geometry=facetGeometry(width,count);
     assert.equal(geometry.columns,count);
     assert.ok(geometry.panelWidth>=244);
     assert.equal(geometry.width,count*geometry.panelWidth+24*(count-1));
   }
   for (const key of ['cocEquity','poAttainment']) {
     const el=document.createElement('div'); Object.defineProperty(el,'clientWidth',{value:320}); Object.defineProperty(el,'clientHeight',{value:500});
     TILE_TYPES.smallMultiples.render(el,{data:DATASETS[key],options:{sizing:'manual'}});
     const count=new Set(DATASETS[key].map(d=>d.facet)).size;
     assert.equal(el.querySelector('.db-facets').style.gridTemplateColumns,`repeat(${count}, minmax(0, 1fr))`);
     assert.equal(el.querySelectorAll('.db-facet').length,count);
     assert.equal(el.querySelector('[role="region"]').tabIndex,0);
     assert.match(el.textContent,/Scroll horizontally/);
     for (const svg of el.querySelectorAll('.db-facet svg')) {
       assert.equal(+svg.getAttribute('width'),244);
       assert.ok(+svg.getAttribute('height')>=100);
     }
   }
 });

test('default tile titles avoid collisions while explicit titles stay unchanged', async () => {
  const { resolveTileTitle } = await import('../src/tiles/titles.js');
  const used = ['Requests by category'];
  const bar = resolveTileTitle(null, 'Requests by category', used);
  assert.equal(bar, 'Requests by category 2');
  const dot = resolveTileTitle(null, 'Requests by category', [...used, bar]);
  assert.equal(dot, 'Requests by category 3');
  assert.equal(resolveTileTitle('Monthly volume', 'Requests by category', [...used, bar]), 'Monthly volume');
});

test('Phase 1: dynamic table preserves source columns and reports its 500-row cap', () => {
  const rows = Array.from({length: LIMITS.tableRows + 1}, (_, i) => ({'Record ID': String(i), amount: i + 0.25, active: i % 2 === 0}));
  const normalized = normalizeRows(TILE_TYPES.table, rows, {}).rows;
  assert.deepEqual(normalized[0], rows[0]);
  assert.equal(normalized[0]['Record ID'], '0');
  const prepared = renderData('table', normalized);
  assert.equal(prepared.rows.length, 500);
  assert.match(prepared.note, /showing first 500 of 501/i);
  const el = document.createElement('div');
  TILE_TYPES.table.render(el, {data: prepared.rows, options:{}});
  assert.deepEqual([...el.querySelectorAll('thead th')].map(th => th.textContent), ['Record ID','amount','active']);
  assert.equal(el.querySelectorAll('tbody tr').length, 500);
});

test('Phase 1: annotation has no data binding and renders plain text safely through layout round-trip', () => {
  const candidate = validateLayout({app:'dashboard-builder',version:3,rowHeight:24,tiles:[{
    id:'note',type:'text',dataset:null,binding:{mode:'none'},tileOptions:{body:'Methodology\n<script>window.pwned=true</script>'},x:0,y:0,w:12,h:6
  }]});
  assert.deepEqual(candidate.tiles[0].binding,{mode:'none'});
  assert.deepEqual(validateLayout(JSON.parse(JSON.stringify(candidate))).tiles[0].tileOptions,{body:'Methodology\n<script>window.pwned=true</script>'});
  assert.throws(()=>validateLayout({...candidate,tiles:[{...candidate.tiles[0],dataset:'categorical',binding:{mode:'explicit',ref:'categorical'}}]}),/no data|binding/i);
  const el=document.createElement('div');
  TILE_TYPES.text.render(el,{data:[],options:{tileOptions:{body:'Methodology\n<script>window.pwned=true</script>'}}});
  assert.equal(el.querySelector('.db-annotation').textContent,'Methodology\n<script>window.pwned=true</script>');
  assert.equal(el.querySelector('script'),null);
});

test('Phase 1: heatmap bounds distinct cells and rejects duplicate cell coordinates explicitly', () => {
  const rows=Array.from({length:LIMITS.heatmapCells+1},(_,i)=>({x:`x${i}`,y:'only',value:i}));
  assert.throws(()=>renderData('heatmap',rows),/2,000 distinct cells.*aggregate/i);
  assert.throws(()=>renderData('heatmap',[{x:'a',y:'b',value:1},{x:'a',y:'b',value:2}]),/duplicate.*aggregate/i);
  assert.equal(renderData('heatmap',[{x:'a',y:'b',value:1}]).rows.length,1);
  assert.throws(()=>renderData('heatmap',[{x:1,y:'b',value:1},{x:'1',y:'b',value:2}]),/duplicate/i);
  assert.throws(()=>renderData('treemap',[{label:'zero',value:0}]),/positive total/i);
});

test('Phase 1: new chart renderers produce visible marks across all themes and chart modes', async () => {
  const {setTheme,THEMES}=await import('../src/themes/themes.js');
  const load=(name)=>JSON.parse(readFileSync(new URL(`../src/data/${name}`,import.meta.url),'utf8'));
  const cases=[
    ['stackedBar','stacked.json',{mode:'stacked'}],['stackedBar','stacked.json',{mode:'grouped'}],
    ['stackedColumn','stacked.json',{mode:'stacked'}],['stackedColumn','stacked.json',{mode:'grouped'}],
    ['histogram','scatter.json',{binCount:20}],['boxplot','boxdata.json',{}],['area','timeseries.json',{}],
    ['heatmap','heatmap.json',{}],['treemap','treemap.json',{}]
  ];
  for(const theme of THEMES){
    setTheme(theme.id);
    for(const [type,file,tileOptions] of cases){
      const el=document.createElement('div');
      TILE_TYPES[type].render(el,{data:load(file),options:{title:type,tileOptions}});
      assert.ok(el.querySelector('svg'),`${theme.id}/${type}/${tileOptions.mode||'default'} should render SVG`);
    }
    const withoutSeries=load('timeseries.json').map(({series,...row})=>row);
    const area=document.createElement('div');TILE_TYPES.area.render(area,{data:withoutSeries,options:{tileOptions:{}}});assert.ok(area.querySelector('svg'),`${theme.id}/area without series`);
  }
  setTheme('paper');
  for(const type of ['histogram','area']){
    const dense=Array.from({length:LIMITS.marks+1},(_,i)=>({value:i,date:i,label:'x'}));
    const prepared=renderData(type,dense);assert.equal(prepared.rows.length,LIMITS.marks);assert.match(prepared.note,/2,000 evenly spaced rows/);
  }
  assert.throws(()=>renderData('boxplot',Array.from({length:101},(_,i)=>({label:`g${i}`,value:i}))),/100 categories/);
  const histLayout=validateLayout({app:'dashboard-builder',version:3,rowHeight:24,tiles:[{id:'hist',type:'histogram',dataset:'scatter',binding:{mode:'explicit',ref:'scatter'},tileOptions:{binCount:100},x:0,y:0,w:6,h:15}]});
  assert.equal(histLayout.tiles[0].tileOptions.binCount,100);
  assert.throws(()=>validateLayout({...histLayout,tiles:[{...histLayout.tiles[0],tileOptions:{binCount:101}}]}),/Unsupported chart option/);
});

test('Phase 2: categorical and numeric dashboard filters preserve absent-field tiles', () => {
  const rows=[
    {category:'Housing',amount:10},
    {category:'Food',amount:20},
    {category:'Housing',amount:30}
  ];
  assert.deepEqual(applyFilters(rows,[{id:'f1',field:'category',op:'is',values:['Housing']}]).rows,[rows[0],rows[2]]);
  assert.deepEqual(applyFilters(rows,[{id:'f1',field:'category',op:'is-not',values:['Housing']}]).rows,[rows[1]]);
  assert.deepEqual(applyFilters(rows,[{id:'f1',field:'amount',op:'between',values:[15,30]}]).rows,[rows[1],rows[2]]);
  const absent=applyFilters([{label:'A',value:1}],[{id:'f1',field:'category',op:'is',values:['Housing']}]);
  assert.equal(absent.applied,false);
  assert.deepEqual(absent.rows,[{label:'A',value:1}]);
  const self=applyFilters(rows,[{id:'cf',field:'category',op:'is',values:['Housing'],source:'crossfilter',sourceTile:'bar1'}],{sourceTile:'bar1'});
  assert.equal(self.applied,false);
  assert.deepEqual(self.rows,rows);
  const independent=[
    {id:'cf1',field:'category',op:'is',values:['Housing'],source:'crossfilter',sourceTile:'bar1'},
    {id:'cf2',field:'region',op:'is',values:['North'],source:'crossfilter',sourceTile:'bar2'}
  ];
  assert.equal(validateFilters(independent).length,2);
  assert.deepEqual(applyFilters([
    {category:'Housing',region:'North'},
    {category:'Housing',region:'South'},
    {category:'Food',region:'North'}
  ], independent).rows,[{category:'Housing',region:'North'}]);
  assert.deepEqual(applyFilters(rows,independent,{sourceTile:'bar1'}).rows,rows);
  assert.equal(filterFieldType(rows,'amount'),'number');
  assert.equal(filterFieldType([...DATASETS.categorical,...DATASETS.kpis],'value'),'number');
  assert.equal(filterFieldType([{fips:'01'},{fips:'06'}],'fips'),'category');
  assert.equal(filterFieldType([{date:'2025-01-01'},{date:'2025-02-01'}],'date'),'date');
});

test('Desktop parity: date ranges use inclusive calendar dates and explicit tile field mappings', () => {
  const dateRows=[
    {created:'2025-01-01T23:30:00-08:00',state:'open'},
    {created:'2025-01-02 23:59:59',state:'closed'},
    {created:'2025-01-03',state:'open'}
  ];
  const dateFilter={id:'date-filter',field:'created',op:'date-between',values:['2025-01-01','2025-01-02']};
  assert.deepEqual(applyFilters(dateRows,[dateFilter]).rows,dateRows.slice(0,2));
  const now=new Date('2025-03-15T21:00:00Z');
  assert.deepEqual(dateRangeForPreset('last-7-days',now),['2025-03-09','2025-03-15']);
  assert.deepEqual(dateRangeForPreset('month-to-date',now),['2025-03-01','2025-03-15']);
  assert.deepEqual(dateRangeForPreset('last-month',now),['2025-02-01','2025-02-28']);
  assert.deepEqual(dateRangeForPreset('year-to-date',now),['2025-01-01','2025-03-15']);
  assert.deepEqual(applyFilters(dateRows,[{...dateFilter,relativePreset:'last-7-days'}],{now}).rows,[]);
  assert.throws(()=>validateFilters([{...dateFilter,relativePreset:'next-century'}]),/relative date/i);
  const brushed={id:'brush-one',field:'created',op:'date-between',values:['2025-01-01','2025-01-02'],source:'crossfilter',sourceTile:'bar1'};
  assert.deepEqual(applyFilters(dateRows,validateFilters([brushed]),{sourceTile:'bar2'}).rows,dateRows.slice(0,2));
  assert.deepEqual(applyFilters(dateRows,[brushed],{sourceTile:'bar1'}).rows,dateRows);
  assert.throws(()=>validateFilters([{...dateFilter,values:['2025-02-30','2025-03-01']}]),/date/i);
  assert.equal(filterFieldType([{created:'2025-02-30'},{created:'2025-03-01'}],'created'),'category');

  const mapped={id:'status-filter',field:'state',op:'is',values:['open'],targets:[{tileId:'tasks',field:'status'}]};
  const taskRows=[{status:'open'},{status:'closed'}];
  assert.deepEqual(applyFilters(taskRows,[mapped],{sourceTile:'tasks'}).rows,[taskRows[0]]);
  const unrelated=applyFilters([{state:'open'}],[mapped],{sourceTile:'other'});
  assert.equal(unrelated.applied,false);
  assert.deepEqual(unrelated.rows,[{state:'open'}]);
  assert.throws(()=>validateFilters([{...mapped,targets:[...mapped.targets,...mapped.targets]}]),/connection/i);
});

test('Phase 2: filter validation and distinct-value caps are bounded', () => {
  assert.throws(()=>validateFilters([{id:'bad',field:'x',op:'between',values:[0]}]),/filter/i);
  assert.throws(()=>validateFilters([{id:'bad',field:'__proto__',op:'is',values:['x']}]),/filter/i);
  const values=distinctValues(Array.from({length:205},(_,i)=>({field:`v${i}`})),'field');
  assert.equal(values.values.length,200);
  assert.equal(values.truncated,true);
  assert.equal(distinctValues([{field:'a'},{field:'a'}],'field').truncated,false);
});

test('Phase 2: sort then top-N keeps whole categories and stacked groups', () => {
  const rows=[
    {label:'B',value:2},{label:'A',value:5},{label:'C',value:1},{label:'B',value:4}
  ];
  assert.deepEqual([...new Set(sortAndLimitRows('bar',rows,{sort:'desc',topN:2}).map(r=>r.label))],['B','A']);
  assert.deepEqual([...new Set(sortAndLimitRows('bar',rows,{sort:'asc',topN:2}).map(r=>r.label))],['C','A']);
  assert.deepEqual([...new Set(sortAndLimitRows('bar',rows,{sort:'data',topN:2}).map(r=>r.label))],['B','A']);
  const stacked=[{label:'A',series:'x',value:5},{label:'B',series:'x',value:4},{label:'B',series:'y',value:3},{label:'C',series:'x',value:1}];
  assert.deepEqual([...new Set(sortAndLimitRows('stackedBar',stacked,{topN:1}).map(r=>r.label))],['B']);
  assert.equal(sortAndLimitRows('bar',rows,{sort:'desc',topN:null}).length,rows.length);
});

test('Phase 2: SQL parameters validate names and substitute safe SQL literals', () => {
  const params=validateParameters([
    {name:'growth',type:'number',value:1.25,min:0,max:2},
    {name:'owner',type:'text',value:"O'Brien"}
  ]);
  assert.equal(substituteParameters("SELECT {{growth}}, {{owner}}",params),"SELECT 1.25, 'O''Brien'");
  assert.throws(()=>substituteParameters('SELECT {{missing}}',params),/unknown.*missing/i);
  assert.throws(()=>validateParameters([{name:'bad-name',type:'text',value:'x'}]),/parameter/i);
  assert.throws(()=>validateParameters([{name:'growth',type:'number',value:3,min:0,max:2}]),/parameter/i);
});

test('Phase 2: labeled reference lines render zero and negative values across chart types and themes', async () => {
  const {setTheme,THEMES}=await import('../src/themes/themes.js');
  const {referenceMarks}=await import('../src/charts/charts.js');
  const cases=[
    ['bar','categorical'],['column','categorical'],['dot','categorical'],
    ['line','timeseries'],['area','timeseries'],['scatter','scatter'],
    ['histogram','scatter'],['boxplot','boxdata']
  ];
  assert.deepEqual(referenceMarks('y',null,'Target'),[]);
  for(const theme of THEMES){
    setTheme(theme.id);
    for(const [type,dataset] of cases) for(const value of [0,-1]){
      const el=document.createElement('div');
      TILE_TYPES[type].render(el,{data:DATASETS[dataset],options:{title:type,tileOptions:{referenceValue:value,referenceLabel:'Target'}}});
      const svg=[...el.querySelectorAll('svg')].find(node=>node.textContent.includes('Target'))||el.querySelector('svg');
      assert.ok(svg,`${theme.id}/${type}/${value} should render`);
      assert.match(el.textContent,/Target/,`${theme.id}/${type}/${value} should label the reference line: ${el.innerHTML.slice(-1400)}`);
      assert.ok(el.querySelector('[stroke-dasharray], [style*="stroke-dasharray"]'),`${theme.id}/${type}/${value} should render a dashed rule: ${el.innerHTML.slice(-1200)}`);
    }
  }
  setTheme('paper');
});

test('Phase 2: filters and parameters persist through layout validation and JSON round-trip', () => {
  const input={app:'dashboard-builder',version:3,rowHeight:24,theme:'paper',defaultDataset:{kind:'samples'},
    filters:[{id:'filter-1',field:'label',op:'is',values:['Housing']}],
    parameters:[{name:'growth',type:'number',value:1.1,min:0,max:2}],
    tiles:[{id:'bar1',type:'bar',dataset:'categorical',binding:{mode:'explicit',ref:'categorical'},tileOptions:{topN:3,sort:'asc',crossfilterMode:'highlight',clickAction:'inspect-only'},x:0,y:0,w:6,h:15}]};
  const candidate=validateLayout(input);
  const restored=validateLayout(JSON.parse(JSON.stringify(candidate)));
  assert.deepEqual(restored.filters,input.filters);
  assert.deepEqual(restored.parameters,input.parameters);
  assert.equal(restored.tiles[0].tileOptions.topN,3);
  assert.equal(restored.tiles[0].tileOptions.crossfilterMode,'highlight');
  assert.equal(restored.tiles[0].tileOptions.clickAction,'inspect-only');
  assert.deepEqual(validateLayout({...input,filters:undefined,parameters:undefined}).filters,[]);
  assert.throws(()=>validateLayout({...input,filters:[{id:'f',field:'label',op:'unknown',values:[]}]}),/filter/i);
});

test('Desktop parity: date filters and target connections survive layout validation', () => {
  const input={app:'dashboard-builder',version:3,rowHeight:24,theme:'paper',defaultDataset:{kind:'samples'},
    filters:[{id:'date-filter',field:'created',op:'date-between',values:['2025-01-01','2025-01-31'],targets:[{tileId:'bar1',field:'date'}]}],
    tiles:[{id:'bar1',type:'bar',dataset:'categorical',binding:{mode:'explicit',ref:'categorical'},tileOptions:{},x:0,y:0,w:6,h:15}]};
  const restored=validateLayout(JSON.parse(JSON.stringify(validateLayout(input))));
  assert.deepEqual(restored.filters,[{...input.filters[0],scope:'charts'}]);
  assert.throws(()=>validateLayout({...input,filters:[{...input.filters[0],targets:[{tileId:'missing',field:'date'}]}]}),/missing tile/i);
  const relative={...input,filters:[{id:'relative',field:'created',op:'date-between',values:['2025-01-01','2025-01-31'],relativePreset:'last-7-days'}]};
  assert.equal(validateLayout(relative).filters[0].relativePreset,'last-7-days');
});

test('Desktop parity: saved wrangling recipes validate, persist locally, and reject duplicates', () => {
  localStorage.removeItem('dashbuilder.wrangling-recipes.v1');
  const recipe={id:'recipe-test',name:'Regional totals',kind:'pivot',groups:[{column:'region',bin:null}],aggregations:[{column:'amount',operation:'SUM',name:'Total'}]};
  assert.deepEqual(wranglingRecipes.saveWranglingRecipe(recipe),recipe);
  assert.deepEqual(wranglingRecipes.listWranglingRecipes(),[recipe]);
  assert.throws(()=>wranglingRecipes.saveWranglingRecipe({...recipe,id:'recipe-other'}),/already exists/i);
  assert.throws(()=>wranglingRecipes.validateWranglingRecipe({...recipe,groups:[{column:'region',bin:'week'}]}),/date bin/i);
  assert.equal(wranglingRecipes.removeWranglingRecipe('recipe-test'),true);
  assert.deepEqual(wranglingRecipes.listWranglingRecipes(),[]);
});

test('Desktop parity: target field mappings for cross-filter highlighting persist and validate', () => {
  const layout={app:'dashboard-builder',version:3,rowHeight:24,tiles:[{id:'scatter1',type:'scatter',dataset:'scatter',binding:{mode:'explicit',ref:'scatter'},tileOptions:{crossfilterMode:'highlight',crossfilterFieldMappings:{label:'group'}},x:0,y:0,w:6,h:15}]};
  assert.deepEqual(validateLayout(layout).tiles[0].tileOptions.crossfilterFieldMappings,{label:'group'});
  assert.throws(()=>validateLayout({...layout,tiles:[{...layout.tiles[0],tileOptions:{crossfilterFieldMappings:{label:'value'}}}]}),/cross-filter field mapping/i);
});

test('axis titles wrap whole text at narrow tile widths without ellipsis or font scaling', () => {
  for (const title of ['Median days to close, % of target', 'AReallyLongUnbrokenMeasurementUnitIdentifier']) {
    const el=document.createElement('div');
    Object.defineProperty(el,'clientWidth',{value:228});
    Object.defineProperty(el,'clientHeight',{value:300});
    TILE_TYPES.dot.render(el,{data:DATASETS.categorical,options:{sizing:'manual',tileOptions:{xLabel:title}}});
    const label=el.querySelector('[aria-label="x-axis label"] text');
    assert.ok(label.querySelectorAll('tspan').length>1);
    assert.equal(label.textContent.replace(/[\s→]/g,''),title.replace(/\s/g,''));
    assert.ok(!label.textContent.includes('…'));
    assert.equal(el.querySelector('svg').style.fontSize,'13px');
  }
});
