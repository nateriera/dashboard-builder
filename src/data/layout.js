import { ROW_HEIGHT } from '../tiles/geometry.js';
import { TILE_TYPES, DATASETS } from '../tiles/registry.js';
import { THEMES, currentThemeId } from '../themes/themes.js';
import { LIMITS, assertRows } from './limits.js';
import { filterFieldType, validateFilters } from './filters.js';
import { validateParameters } from './parameters.js';
import { validateParameterBindings } from './parameterBindings.js';
import { checkedChainFields } from './queryChain.js';
import { validateDetachedParameterConsumers } from './parameterConsumers.js';
import { validateLayoutMeta } from './layoutMeta.js';

const own = (o,k) => Object.hasOwn(o,k);
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = msg => { throw new Error(msg); };
const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;
const text = (v, name, max = 500) => typeof v === 'string' && v.length <= max ? v : fail(`Invalid ${name}.`);
function ref(v, query = true) {
  if (v === null) return null;
  if (typeof v !== 'string') fail('Invalid data reference.');
  if (own(DATASETS,v)) return v;
  const m = /^(upload|query):([a-zA-Z0-9_-]{1,100})$/.exec(v);
  if (!m || (!query && m[1] === 'query')) fail(`Invalid data reference: ${v}`);
  return v;
}
function strings(v, name) {
  if (!Array.isArray(v) || v.length > LIMITS.columns || v.some(s => typeof s !== 'string' || s.length > 200 || ['__proto__','constructor','prototype'].includes(s)) || new Set(v).size !== v.length) fail(`Invalid ${name}.`);
  return [...v];
}
function mapping(v, columns) {
  if (!object(v)) fail('Invalid column mapping.');
  const out = {};
  for (const [k,c] of Object.entries(v)) {
    if (!['label','value','date','series','x','y','group','id','facet','delta','deltaDir','parent'].includes(k) || !columns.includes(c)) fail('Invalid column mapping.');
    out[k] = c;
  }
  return out;
}
function records(v, kind) {
  if (v === undefined) return {};
  if (!object(v) || Object.keys(v).length > 100) fail(`Invalid ${kind} records.`);
  const out = {};
  for (const [id,e] of Object.entries(v)) {
    if (!idPattern.test(id) || ['__proto__','constructor','prototype'].includes(id) || !object(e)) fail(`Invalid ${kind} id or record.`);
    const columns = strings(e.columns || [], 'columns');
    const fieldKeys = strings(e.fieldKeys || [], 'field keys');
    const name = text(e.name || id, 'record name');
    const map = mapping(e.mapping || {}, columns);
    if (kind === 'dataset') {
      assertRows(e.rows);
      if (e.raw != null) {
        if (!object(e.raw)) fail('Invalid raw data.');
        strings(e.raw.columns, 'raw columns'); assertRows(e.raw.rows);
      }
      out[id] = { name, columns, fieldKeys, mapping: map, rows: e.rows, raw: e.raw || null };
    } else {
      const sql = text(e.sql, 'SQL', 100000);
      const dependencies = e.dependencies === undefined ? null : e.dependencies;
      if (dependencies !== null && (!Array.isArray(dependencies) || dependencies.some(r => ref(r, false) === null))) fail('Invalid query dependencies.');
      out[id] = { name, sql, columns, fieldKeys, mapping: map, dependencies, ...checkedChainFields(e), ...(e.detachedParameterConsumers!==undefined?{detachedParameterConsumers:validateDetachedParameterConsumers(e.detachedParameterConsumers)}:{}) };
    }
  }
  return out;
}

// Only datasets become SQL tables. Query IDs identify saved statements in a
// separate store and cannot replace a dataset's DuckDB registration.
function assertDatasetIdCase(ids) {
  const seen = new Map();
  for (const id of ids) {
    const folded = id.toLowerCase();
    const previous = seen.get(folded);
    if (previous !== undefined && previous !== id) fail(`Conflicting dataset IDs ${previous} and ${id} (case-insensitive SQL table names). Import cancelled; existing data retained.`);
    seen.set(folded, id);
  }
}

/** Side-effect-free validation/migration. V1 references always remain explicit:
 * the old format cannot distinguish intent, so guessing a follower is unsafe. */
export function validateLayout(input) {
  if (!object(input) || input.app !== 'dashboard-builder' || ![1,2,3,4,5].includes(input.version)) fail('Unsupported layout app or version.');
  if (new TextEncoder().encode(JSON.stringify(input)).length > LIMITS.layoutBytes) fail('Layout exceeds the 32 MiB limit.');
  if (!Array.isArray(input.tiles) || input.tiles.length > LIMITS.tiles) fail('Invalid tiles or too many tiles (limit 100).');
  const data = structuredClone(input);
  if (data.version >= 3 && data.rowHeight !== ROW_HEIGHT) fail("Unsupported grid row height.");
  const rawPages = data.pages === undefined ? [{ id:'page-1', name:'Page 1' }] : data.pages;
  if (!Array.isArray(rawPages) || rawPages.length < 1 || rawPages.length > 50) fail('Invalid dashboard pages.');
  const pageIds = new Set();
  const pages = rawPages.map(page => {
    if (!object(page) || !idPattern.test(page.id || '') || pageIds.has(page.id)) fail('Invalid dashboard page.');
    pageIds.add(page.id);
    return { id:page.id, name:text(page.name, 'page name', 80).trim() || fail('Page name cannot be empty.') };
  });
  const currentPageId = data.currentPageId ?? pages[0].id;
  if (!pageIds.has(currentPageId)) fail('Invalid current dashboard page.');
  const scale = data.version < 3 ? 3 : 1;
  const dd = data.defaultDataset || { kind: 'samples' };
  if (!object(dd) || !['samples','dataset'].includes(dd.kind)) fail('Invalid dashboard default.');
  const defaultDataset = dd.kind === 'samples' ? { kind: 'samples' } : { kind: 'dataset', ref: ref(dd.ref, false) };
  if (defaultDataset.kind === 'dataset' && defaultDataset.ref === null) fail('Dashboard data reference required.');
  const theme = currentThemeId(data.theme || 'paper');
  if (!THEMES.some(t => t.id === theme)) fail('Unknown theme.');
  const ids = new Set();
  const tiles = data.tiles.map((t,i) => {
    if (!object(t) || !own(TILE_TYPES,t.type)) fail(`Unknown tile type: ${t?.type}`);
    const e = TILE_TYPES[t.type];
    const id = t.id ?? `import-${i}`;
    if (!idPattern.test(id) || ids.has(id)) fail('Invalid or duplicate tile id.');
    ids.add(id);
    const geometry = { x: t.x ?? 0, y: t.y ?? i * 18 / scale, w: t.w ?? e.defaultSize.w, h: t.h ?? e.defaultSize.h / scale };
    for (const [k,n] of Object.entries(geometry)) if (!Number.isInteger(n) || n < (['w','h'].includes(k) ? 1 : 0) || n > (['x','w'].includes(k) ? 12 : (data.version >= 3 ? 3000 : 1000))) fail('Invalid tile geometry.');
    geometry.y *= scale; geometry.h *= scale;
    const sizing = t.sizing ?? 'manual';
    if (!['auto','manual'].includes(sizing)) fail('Invalid sizing intent.');
    if (geometry.x + geometry.w > 12) fail('Tile exceeds grid width.');
    const dataset = ref(t.dataset ?? null);
    const binding = e.noData
      ? (data.version >= 2 ? t.binding : {mode:'none'})
      : data.version >= 2 ? t.binding : { mode: dataset === null ? 'dashboard' : 'explicit', ...(dataset === null ? {} : { ref: dataset }) };
    if (e.noData) {
      if (!object(binding) || binding.mode !== 'none' || dataset !== null || Object.keys(binding).length !== 1) fail('Invalid no-data tile binding.');
    } else if (!object(binding) || !['dashboard','explicit'].includes(binding.mode) || (binding.mode === 'explicit' && (ref(binding.ref) === null || binding.ref !== dataset)) || (binding.mode === 'dashboard' && dataset !== null)) fail('Invalid or inconsistent binding.');
    const opts = t.tileOptions ?? {};
    if (!object(opts)) fail('Invalid chart options.');
    const tileOptions = {};
    for (const [k,v] of Object.entries(opts)) {
      if (['xLabel','yLabel'].includes(k)) tileOptions[k] = text(v, 'axis label', 120);
      else if (['trend','diverging','includeZero'].includes(k) && typeof v === 'boolean') tileOptions[k] = v;
      else if (k === 'crossfilterMode' && ['filter','highlight','none'].includes(v) && e.crossfilterField) tileOptions[k] = v;
      else if (k === 'clickAction' && ['filter-and-inspect','filter-only','inspect-only'].includes(v) && e.crossfilterField) tileOptions[k] = v;
      else if (k === 'clickDestinationPageId' && typeof v === 'string' && pageIds.has(v) && e.crossfilterField) tileOptions[k] = v;
      else if(k==='crossfilterFieldMappings'&&object(v)&&e.crossfilterFields?.length){
        const allowedSources=new Set(Object.values(TILE_TYPES).map(tile=>tile.crossfilterField).filter(Boolean)),allowedTargets=new Set(e.crossfilterFields),mappings={};
        if(Object.keys(v).length>10)fail('Too many cross-filter field mappings.');
        for(const [source,target] of Object.entries(v)){if(!allowedSources.has(source)||!allowedTargets.has(target))fail('Invalid cross-filter field mapping.');mappings[source]=target;}
        tileOptions[k]=mappings;
      }
      else if (k === 'body' && e.noData) tileOptions.body = text(v,'annotation',10000);
      else if (k === 'size' && ['body','large','heading','display'].includes(v) && t.type === 'text') tileOptions.size = v;
      else if (k === 'emphasis' && ['normal','muted','strong'].includes(v) && t.type === 'text') tileOptions.emphasis = v;
      else if (k === 'align' && ['left','center'].includes(v) && t.type === 'text') tileOptions.align = v;
      else if (k === 'mode' && ['stacked','grouped'].includes(v) && ['stackedBar','stackedColumn'].includes(t.type)) tileOptions.mode = v;
      else if (k === 'binCount' && Number.isInteger(v) && v >= 5 && v <= 100 && t.type === 'histogram') tileOptions.binCount = v;
      else if (k === 'sort' && ['desc','asc','data'].includes(v) && ['bar','column','dot','smallMultiples'].includes(t.type)) tileOptions.sort = v;
      else if (k === 'topN' && Number.isInteger(v) && v >= 1 && v <= 100 && ['bar','column','dot','stackedBar','stackedColumn'].includes(t.type)) tileOptions.topN = v;
      else if (k === 'referenceValue' && typeof v === 'number' && Number.isFinite(v) && ['bar','column','dot','line','area','scatter','histogram','boxplot'].includes(t.type)) tileOptions.referenceValue = v;
      else if (k === 'referenceLabel' && ['bar','column','dot','line','area','scatter','histogram','boxplot'].includes(t.type)) tileOptions.referenceLabel = text(v,'reference label',120);
      else fail(`Unsupported chart option: ${k}`);
    }
    const pageId = t.pageId ?? pages[0].id;
    if (!pageIds.has(pageId)) fail('Tile references an unknown dashboard page.');
    if (tileOptions.clickDestinationPageId === pageId) fail('Drill-through destination must be a different page.');
    // Selected-mark values backing the "Inspect N" action. Restored on load so
    // the inspect button reappears alongside the persisted crossfilter banner
    // (UI pass 2026-10-09). Donut remainders can cover every source category;
    // keep their membership within the dataset row budget on reload too.
    let drillValues = null;
    if (t.drillValues !== undefined && t.drillValues !== null) {
      if (!Array.isArray(t.drillValues) || t.drillValues.length > (t.type === 'donut' ? LIMITS.rows : 100) ||
          !t.drillValues.every((v) => v === null || ['string','number','boolean'].includes(typeof v)))
        fail('Invalid selected-mark values.');
      drillValues = t.drillValues.slice();
    }
    return { id, type: t.type, title: text(t.title ?? e.defaultTitle,'title'), source: text(t.source ?? 'Sample data','source'), dataset, binding, tileOptions, sizing, pageId, drillValues, ...geometry };
  });
  const datasets = records(data.datasets,'dataset'), queries = records(data.queries,'query');
  assertDatasetIdCase(Object.keys(datasets));
  for (const t of tiles) {
    const fields = TILE_TYPES[t.type].fields;
    const q = t.dataset?.startsWith('query:') ? queries[t.dataset.slice(6)] : null;
    if (q && fields.some(f => !f.optional && !q.mapping[f.key])) fail(`Query mapping is incomplete for ${t.type}.`);
    const ds = t.dataset?.startsWith('upload:') ? datasets[t.dataset.slice(7)] : null;
    if (ds) for (const row of ds.rows) {
      for (const f of fields) {
        if (!f.optional && !own(row,f.key)) fail(`Uploaded rows are missing ${f.key} for ${t.type}.`);
        if (f.numeric && row[f.key] != null && typeof row[f.key] !== 'number') fail(`Uploaded ${f.key} must be a finite number for ${t.type}.`);
      }
    }
  }
  const filters = validateFilters(data.filters);
  const tileIds = new Set(tiles.map(tile => tile.id));
  if (filters.some(filter => filter.scope === 'page' && !pageIds.has(filter.pageId))) fail('Page-scoped filter references a missing page.');
  if (filters.some(filter => filter.targets?.some(target => !tileIds.has(target.tileId)))) fail('Filter connection references a missing tile.');
  const validateParameterVersion = parameters => {
    if (!Array.isArray(parameters)) return;
    for (const parameter of parameters || []) {
      if (!object(parameter)) continue;
      const v5Only = !['number','text'].includes(parameter.type) || parameter.type === 'number' && (own(parameter,'step') || own(parameter,'integer')) || own(parameter,'bindings');
      if (data.version < 5 && v5Only) fail(`Layout v${data.version} cannot use v5-only parameter type ${own(parameter,'bindings')?'bindings':parameter.type} (${parameter.name}).`);
    }
  };
  validateParameterVersion(data.parameters);
  const parameters = validateParameters(data.parameters);
  const layoutTileRows = tile => {
    if (tile.dataset?.startsWith('query:')) return null;
    if (tile.dataset?.startsWith('upload:')) return datasets[tile.dataset.slice(7)]?.rows || null;
    if (tile.dataset && own(DATASETS,tile.dataset)) return DATASETS[tile.dataset];
    if (defaultDataset.kind==='dataset') {
      const source=defaultDataset.ref;
      if (source.startsWith('upload:')) return datasets[source.slice(7)]?.rows || null;
      if (own(DATASETS,source)) return DATASETS[source];
      return null;
    }
    const source=TILE_TYPES[tile.type].datasets?.[0];
    return source&&own(DATASETS,source)?DATASETS[source]:null;
  };
  const bindingFieldInfos = filter => {
    const scoped=tiles.filter(tile=>filter.targets
      ? filter.targets.some(target=>target.tileId===tile.id)
      : (!filter.pageId||tile.pageId===filter.pageId));
    const infos=[];
    for(const tile of scoped){
      const target=filter.targets?.find(item=>item.tileId===tile.id);
      const field=target?.field||filter.field;
      const rows=layoutTileRows(tile);
      if(!rows){
        const query=tile.dataset?.startsWith('query:')?queries[tile.dataset.slice(6)]:null;
        if(filter.targets||query?.columns?.includes(field))infos.push({field,type:'unknown',checkable:false});
        continue;
      }
      if(!rows.some(row=>own(row,field))){if(filter.targets)infos.push({field,type:'unknown',checkable:false});continue;}
      const values=rows.map(row=>row[field]).filter(value=>value!==null&&value!=='');
      infos.push({field,type:filterFieldType(rows,field),checkable:true,valueTypes:[...new Set(values.map(value=>typeof value))],numericCompatible:values.every(value=>typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&value.trim()!==''&&Number.isFinite(Number(value))),dateCompatible:values.every(value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))});
    }
    return infos;
  };
  validateParameterBindings(parameters,filters,bindingFieldInfos);
  const validateSelectSources = parameterList => {
    for (const parameter of parameterList) {
      if (!['single-select','multi-select'].includes(parameter.type)) continue;
      const { dataset, column } = parameter.source;
      if (dataset.startsWith('query:')) fail(`Select parameter ${parameter.name} source must be an explicit sample or uploaded dataset, not a query.`);
      if (defaultDataset.kind === 'dataset' && dataset === defaultDataset.ref) fail(`Select parameter ${parameter.name} cannot use the dashboard default dataset; choose an explicit source.`);
      let columns;
      if (own(DATASETS, dataset)) columns = [...new Set(DATASETS[dataset].flatMap(row => Object.keys(row)))];
      else {
        const match = /^upload:([a-zA-Z0-9_-]{1,100})$/.exec(dataset);
        if (!match || !own(datasets, match[1])) fail(`Select parameter ${parameter.name} source must name an explicit sample or uploaded dataset.`);
        columns = datasets[match[1]].columns;
      }
      if (!columns.includes(column)) fail(`Select parameter ${parameter.name} source column ${column} does not exist in ${dataset}.`);
    }
  };
  validateSelectSources(parameters);
  for(const query of Object.values(queries)) if(query.chain) checkedChainFields(query,{parameters});
  const savedViews = data.savedViews === undefined ? [] : data.savedViews;
  if (!Array.isArray(savedViews) || savedViews.length > 50) fail('Invalid saved views.');
  const viewIds = new Set();
  const views = savedViews.map(view => {
    if (!object(view) || !idPattern.test(view.id || '') || viewIds.has(view.id)) fail('Invalid saved view.');
    viewIds.add(view.id);
    const name = text(view.name, 'saved view name', 80).trim();
    if (!name) fail('Saved view name cannot be empty.');
    const viewTheme = currentThemeId(view.theme ?? theme);
    if (!THEMES.some(t => t.id === viewTheme)) fail('Unknown saved view theme.');
    const viewPage = view.currentPageId ?? currentPageId;
    if (!pageIds.has(viewPage)) fail('Saved view references a missing page.');
    const viewFilters=validateFilters(view.filters);
    if(viewFilters.some(filter=>filter.scope==='page'&&!pageIds.has(filter.pageId)))fail('Saved view filter references a missing page.');
    const brokenParameters=view.brokenParameters===undefined?[]:view.brokenParameters;
    if(!Array.isArray(brokenParameters)||brokenParameters.length>100||brokenParameters.some(name=>typeof name!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))||new Set(brokenParameters).size!==brokenParameters.length) fail('Invalid saved view broken parameters.');
    validateParameterVersion(view.parameters);
    const viewParameters=validateParameters(view.parameters);
    if(viewParameters.some(parameter=>Object.hasOwn(parameter,'bindings')))fail('Saved views store parameter values, not filter bindings.');
    validateSelectSources(viewParameters);
    return { id: view.id, name, theme: viewTheme, currentPageId:viewPage, filters:viewFilters, parameters: viewParameters, ...(brokenParameters.length?{brokenParameters:[...brokenParameters]}:{}) };
  });
  const meta = validateLayoutMeta(data.meta);
  return { app: 'dashboard-builder', version: 5, rowHeight: ROW_HEIGHT, ...(meta ? { meta } : {}), theme, defaultDataset, filters, parameters, savedViews: views, pages, currentPageId, tiles, datasets, queries };
}

export function assertNoCollisions(candidate, getDataset, getQuery, existingDatasetIds = []) {
  assertDatasetIdCase([...existingDatasetIds, ...Object.keys(candidate.datasets)]);
  for (const [kind,get] of [['datasets',getDataset],['queries',getQuery]]) {
    for (const [id,e] of Object.entries(candidate[kind])) {
      const old = get(id);
      if (!old) continue;
      // Persistence-only fields do not affect identity.
      if (Object.keys(e).some(k => JSON.stringify(old[k] ?? null) !== JSON.stringify(e[k] ?? null))) fail(`Conflicting ${kind} id ${id}. Import cancelled; existing data retained.`);
    }
  }
}
