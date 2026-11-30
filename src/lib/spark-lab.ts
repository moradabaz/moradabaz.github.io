export const SAMPLE_ROWS = 24;
export const sparkTables = {
  event_sessions: {columns:['session_id','event_id','capacity'], numeric:['session_id','event_id','capacity'], description:'Scheduled event sessions and their ticket capacity.'},
  orders: {columns:['order_id','customer_id','status'], numeric:['order_id','customer_id'], description:'Order versions, not deduplicated orders. Counts here count rows in the sample.'},
} as const;
export type SparkTable = keyof typeof sparkTables;
type Filter = {column:string; operator:string; value:string|number};
export type SparkPlan = {table:SparkTable; filter?:Filter; output:{kind:'select'; columns:string[]} | {kind:'aggregate'; key:string; fn:'sum'|'count'; value?:string; alias:string}; action:boolean};
export type InputRow = {id:number; values:Record<string,string|number|null>};
export type Config = {inputs:number; buckets:number; executors:number; cores:number};
export type Partial = {key:string|number|null; value:number|null; ids:number[]};
export type Edge = {from:number; to:number; partials:Partial[]};
export type Task = {stage:number; partition:number; executor:number; slot:number};
export type Frame = {kind:'planned'|'schedule'|'map'|'shuffle'|'reduce'|'complete'; title:string; detail:string; maps:number; reduces:number; running:Task[]};
export const sparkExamples = {
  shuffle:`from pyspark.sql import functions as F
df = spark.table("event_sessions")
filtered = df.filter("capacity >= 100")
result = filtered.groupBy("event_id").agg(F.sum("capacity").alias("total_capacity"))
result.collect()`,
  narrow:`df = spark.table("event_sessions")
filtered = df.filter("capacity >= 100")
result = filtered.select("session_id", "event_id", "capacity")
result.collect()`,
  lazy:`from pyspark.sql import functions as F
df = spark.table("event_sessions")
filtered = df.filter("capacity >= 100")
result = filtered.groupBy("event_id").agg(F.sum("capacity").alias("total_capacity"))
# Add result.collect() to trigger an action.`,
  orders:`df = spark.table("orders")
filtered = df.filter("status = 'paid'")
result = filtered.groupBy("customer_id").count()
result.collect()`,
};

export function parseSpark(source:string): SparkPlan {
  let table:SparkTable|undefined, filter:Filter|undefined, output:SparkPlan['output']|undefined, current='', action=false;
  const lines=source.split(/\r?\n/).map(line=>line.trim()).filter(line=>line && !line.startsWith('#'));
  const column=(name:string, numeric=false) => {
    if (!table || !(numeric ? sparkTables[table].numeric : sparkTables[table].columns).some(item=>item===name)) throw new Error(`Unsupported ${numeric ? 'numeric ' : ''}column: ${name}. Use the columns listed for this table.`);
    return name;
  };
  for (const line of lines) {
    if (action) throw new Error('collect() must be the final statement in this scenario.');
    if (line==='from pyspark.sql import functions as F') continue;
    if (line===`${current}.collect()` && output) {action=true; continue;}
    const assignment=/^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(line);
    if (!assignment) throw new Error('Use the supported assignment statements and a final result.collect(). Arbitrary Python is not executed.');
    const [,name,expr]=assignment;
    let m= /^spark\.table\((['"])([A-Za-z_]\w*)\1\)$/.exec(expr);
    if (m) {
      if (table || !(m[2] in sparkTables) || !Object.hasOwn(sparkTables,m[2])) throw new Error('Choose one supported source table: event_sessions or orders.');
      table=m[2] as SparkTable; current=name; continue;
    }
    if (!table || output) throw new Error('Use one source, an optional filter, then one select or groupBy aggregation.');
    m=/^(\w+)\.filter\((['"])(.*?)\2\)$/.exec(expr);
    if (m && m[1]===current) {
      if (filter) throw new Error('This first version supports one filter.');
      const number=/^(\w+)\s*(>=|<=|==|!=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/.exec(m[3]);
      const text=/^(\w+)\s*(==|!=|=)\s*(['"])([^'"]*)\3$/.exec(m[3]);
      if (number) filter={column:column(number[1],true),operator:number[2],value:Number(number[3])};
      else if (text && !sparkTables[table].numeric.some(item=>item===text[1])) filter={column:column(text[1]),operator:text[2],value:text[4]};
      else throw new Error('Use a numeric comparison or a string equality filter, as in the examples.');
      if (typeof filter.value==='number' && !Number.isFinite(filter.value)) throw new Error('Filter number must be finite.');
      current=name; continue;
    }
    m=/^(\w+)\.select\((.+)\)$/.exec(expr);
    if (m && m[1]===current) {
      const columns=m[2].split(',').map(part=>{const q=/^\s*(['"])(\w+)\1\s*$/.exec(part); if (!q) throw new Error('Select columns using quoted names.'); return column(q[2]);});
      if (new Set(columns).size!==columns.length) throw new Error('Select each column once.');
      output={kind:'select',columns}; current=name; continue;
    }
    m=/^(\w+)\.groupBy\((['"])(\w+)\2\)\.count\(\)$/.exec(expr);
    if (m && m[1]===current) {output={kind:'aggregate',key:column(m[3]),fn:'count',alias:'count'};current=name;continue;}
    m=/^(\w+)\.groupBy\((['"])(\w+)\2\)\.agg\(F\.sum\((['"])(\w+)\4\)\.alias\((['"])(\w+)\6\)\)$/.exec(expr);
    if (m && m[1]===current && m[7]!==m[3] && /^[A-Za-z_]\w*$/.test(m[7])) {output={kind:'aggregate',key:column(m[3]),fn:'sum',value:column(m[5],true),alias:m[7]};current=name;continue;}
    throw new Error('Unsupported statement. Start from an example: one optional filter, select(...) or groupBy(...).count()/agg(F.sum(...).alias(...)), then collect(). Joins, UDFs and other Python are outside this simulator.');
  }
  if (!table || !output) throw new Error('Build a source and a select or groupBy operation first.');
  return {table,filter,output,action};
}
const quote=(name:string)=>`"${name.replaceAll('"','""')}"`;
export function sampleSql(plan:SparkPlan) { return `SELECT ${sparkTables[plan.table].columns.map(quote).join(', ')} FROM ${quote(plan.table)} ORDER BY ALL LIMIT ${SAMPLE_ROWS}`; }
export function resultSql(plan:SparkPlan) {
  const o=plan.output;
  const select=o.kind==='select' ? o.columns.map(quote).join(', ') : `${quote(o.key)}, ${o.fn==='count' ? 'COUNT(*)' : `SUM(${quote(o.value!)})`} AS ${quote(o.alias)}`;
  const f=plan.filter;
  const where=f ? ` WHERE ${quote(f.column)} ${f.operator==='==' ? '=' : f.operator} ${typeof f.value==='number' ? f.value : `'${f.value.replaceAll("'","''")}'`}` : '';
  return `SELECT ${select} FROM (${sampleSql(plan)}) AS lab_input${where}${o.kind==='aggregate' ? ` GROUP BY ${quote(o.key)}` : ''} ORDER BY ALL`;
}
export function passes(row:InputRow, filter?:Filter) {
  if (!filter) return true;
  const value=row.values[filter.column];
  if (value==null) return false;
  switch(filter.operator) {
    case '=':case '==':return value===filter.value;
    case '!=':return value!==filter.value;
    case '>=':return value>=filter.value;
    case '<=':return value<=filter.value;
    case '>':return value>filter.value;
    case '<':return value<filter.value;
    default:return false;
  }
}
// Deliberately illustrative hashing; this is not Spark's Murmur3 partitioner.
export function bucket(key:string|number|null, count:number) {
  let hash=2166136261;
  for(const char of JSON.stringify([typeof key,key])) hash=Math.imul(hash^char.charCodeAt(0),16777619)>>>0;
  return hash%count;
}
export function simulateSpark(plan:SparkPlan, rows:InputRow[], config:Config) {
  for(const [key,max] of [['inputs',8],['buckets',8],['executors',3],['cores',2]] as const) if(!Number.isInteger(config[key]) || config[key]<1 || config[key]>max) throw new Error('Simulation settings are out of range.');
  const partitions=Array.from({length:config.inputs},()=>[] as InputRow[]);
  rows.forEach((row,i)=>partitions[i%config.inputs].push(row));
  const filtered=partitions.map(part=>part.filter(row=>passes(row,plan.filter)));
  const output=plan.output;
  const partials=filtered.map(part=>{
    const groups=new Map<string,Partial>();
    if(output.kind==='select') return [];
    for(const row of part) {
      const key=row.values[output.key]??null, token=JSON.stringify([typeof key,key]);
      const group=groups.get(token)??{key,value:null,ids:[]};
      group.ids.push(row.id);
      const value=output.fn==='count' ? 1 : row.values[output.value!];
      if(value!=null) group.value=(group.value??0)+Number(value);
      groups.set(token,group);
    }
    return [...groups.values()];
  });
  const edges:Edge[]=[];
  partials.forEach((part,from)=>{
    for(let to=0;to<config.buckets;to++) {const list=part.filter(p=>bucket(p.key,config.buckets)===to);if(list.length) edges.push({from,to,partials:list});}
  });
  let result:Record<string,unknown>[]=[];
  if(output.kind==='select') result=filtered.flat().map(row=>Object.fromEntries(output.columns.map(name=>[name,row.values[name]])));
  else {
    const merged=new Map<string,Partial>();
    for(const edge of edges) for(const p of edge.partials) {
      const token=JSON.stringify([typeof p.key,p.key]), existing=merged.get(token)??{key:p.key,value:null,ids:[]};
      if(p.value!=null) existing.value=(existing.value??0)+p.value;
      existing.ids.push(...p.ids); merged.set(token,existing);
    }
    result=[...merged.values()].map(p=>({[output.key]:p.key,[output.alias]:p.value}));
  }
  const frames:Frame[]=[{kind:'planned',title:'A plan, not a running job',detail:'The driver has a recipe. No simulated tasks have been submitted. Loading the small DuckDB sample is lab preparation, not Spark execution.',maps:0,reduces:0,running:[]}];
  if(plan.action) {
    frames.push({kind:'schedule',title:'collect() triggers execution',detail:'The driver prepares task submissions from the physical scenario. Narrow operations are pipelined together; each input partition gets one stage 0 task.',maps:0,reduces:0,running:[]});
    const slots=config.executors*config.cores;
    for(let start=0;start<config.inputs;start+=slots) {
      const end=Math.min(config.inputs,start+slots);
      const running=Array.from({length:end-start},(_,i)=>({stage:0,partition:start+i,executor:Math.floor(i/config.cores),slot:i%config.cores}));
      frames.push({kind:'map',title:`Stage 0 · tasks ${start}–${end-1} running`,detail:output.kind==='aggregate' ? 'Each task reads its partition, filters rows and creates partial aggregates by key in transient memory. Partial aggregation can reduce shuffle records when keys repeat within a partition.' : 'Read, filter and select run in the same tasks. These narrow transformations do not require a shuffle.',maps:start,reduces:0,running});
      frames.push({kind:'map',title:`Stage 0 · ${end}/${config.inputs} tasks complete`,detail:output.kind==='aggregate' ? 'Completed map tasks have produced shuffle blocks for target buckets. This scenario represents shuffle outputs on local disk; they are not a persisted DataFrame cache or evidence of a memory spill.' : 'Completed tasks have projected result partitions ready to return to the driver.',maps:end,reduces:0,running:[]});
    }
    if(output.kind==='aggregate') {
      frames.push({kind:'shuffle',title:'Exchange · shuffle boundary',detail:'All partials for the same grouping key go to the same target bucket. Stage 0 shuffle outputs are ready; stage 1 tasks will fetch and merge them. Empty buckets still have tasks in this fixed-partition scenario.',maps:config.inputs,reduces:0,running:[]});
      for(let start=0;start<config.buckets;start+=slots) {
        const end=Math.min(config.buckets,start+slots);
        const running=Array.from({length:end-start},(_,i)=>({stage:1,partition:start+i,executor:Math.floor(i/config.cores),slot:i%config.cores}));
        frames.push({kind:'reduce',title:`Stage 1 · buckets ${start}–${end-1} running`,detail:'Tasks fetch their shuffle blocks from map outputs and merge partial sums or counts in transient memory. The driver tracks progress; it does not perform the distributed aggregation.',maps:config.inputs,reduces:start,running});
        frames.push({kind:'reduce',title:`Stage 1 · ${end}/${config.buckets} tasks complete`,detail:'Final aggregate partitions are ready. Task placement and animation ticks are illustrative, not measured Spark scheduling or execution time.',maps:config.inputs,reduces:end,running:[]});
      }
    }
    frames.push({kind:'complete',title:'collect() returns to the driver',detail:'The final result rows are now available on the driver. collect() brings results to driver memory; it does not cache the input. In a real job, collecting a very large result can exhaust driver memory.',maps:config.inputs,reduces:output.kind==='aggregate'?config.buckets:0,running:[]});
  }
  return {partitions,filtered,partials,edges,result,frames,config};
}
export type Simulation=ReturnType<typeof simulateSpark>;
export function resultsAgree(a:Record<string,unknown>[],b:Record<string,unknown>[]) {
  const canonical=(rows:Record<string,unknown>[])=>rows.map(row=>JSON.stringify(Object.keys(row).sort().map(key=>[key,row[key]==null ? null : String(row[key])]))).sort();
  return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
}
