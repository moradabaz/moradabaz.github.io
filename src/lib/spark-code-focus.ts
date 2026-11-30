export type CodeRole='source'|'filter'|'aggregate'|'select'|'action'|'setup'|'comment'|'blank';
export type CourseCodeLine={number:number;text:string;role:CodeRole};
export function courseCodeLines(source:string):CourseCodeLine[] {
  return source.split(/\r?\n/).map((text,index)=>{
    const trimmed=text.trim();let role:CodeRole='setup';
    if(!trimmed)role='blank';
    else if(trimmed.startsWith('#'))role='comment';
    else if(/^\w+\.collect\(\)$/.test(trimmed))role='action';
    else if(/=\s*spark\.table\(/.test(trimmed))role='source';
    else if(/=\s*\w+\.filter\(/.test(trimmed))role='filter';
    else if(/=\s*\w+\.groupBy\(/.test(trimmed))role='aggregate';
    else if(/=\s*\w+\.select\(/.test(trimmed))role='select';
    return {number:index+1,text,role};
  });
}
export type FocusState={step:number;phase:number;action:boolean;dependency?:boolean;operation?:number;stage?:0|1;passes?:boolean};
export function courseCodeFocus(lines:CourseCodeLine[],state:FocusState) {
  const operations=lines.filter(line=>['source','filter','aggregate','select'].includes(line.role));
  const final=operations.at(-1)?.role??'source';
  const grouped=final==='aggregate';
  let primary:CodeRole[]=[],related:CodeRole[]=[],explanation='';
  if(state.stage===1&&grouped){primary=['aggregate'];related=['action'];explanation='Stage 1 fetches and combines partial totals for this grouping line. Spark generates the exchange and final aggregation; there is no extra PySpark statement for each task.';}
  else if(state.stage===0){primary=operations.map(line=>line.role);related=['action'];explanation='A Stage 0 task applies these transformations to one input partition. Several lines can run inside one task; the same lines are reused by the other partitions.';}
  else if(state.step===0){const operation=operations[Math.max(0,Math.min(operations.length-1,state.phase-1))];primary=[operation?.role??'source'];explanation='This transformation adds to the driver’s recipe. Highlighting the line does not mean that an executor task has run.';}
  else if(state.step===1){primary=[operations[state.operation??operations.length-1]?.role??final];if(state.dependency){primary=[final];related=operations.slice(0,-1).map(line=>line.role);}explanation=state.dependency?'The final transformation depends on these upstream lines. The arrows describe dependencies, not data moving between executors.':'Select a transformation in the DAG to locate its source line. Show its input reveals the upstream dependencies.';}
  else if(state.step===2){
    primary=state.action&&[1,2].includes(state.phase)?operations.map(line=>line.role):state.action&&state.phase===3?[final]:lines.some(line=>line.role==='action')?['action']:[final];
    related=state.action?['action']:[];
    explanation=!state.action?'collect() requests the result. Without an action, this walkthrough submits no tasks.':state.phase===0?'collect() has requested a result. Advance to inspect how the driver plans the work.':state.phase===1?'The driver checks columns and types across the highlighted transformations. The action requests the work.':state.phase===2?'Optimization considers the recipe as a whole. It is not one stage per source line.':grouped?'This grouping line produces local totals, an exchange and final combination in the chosen physical scenario. Two stages can relate to the same source line.':'Read, filter and select form one narrow stage in this scenario. No grouping exchange is required.';
  }
  else if(state.step===3||state.step===4){primary=operations.map(line=>line.role);related=['action'];explanation=state.step===3?'Each Stage 0 task runs the highlighted transformations on a different partition. Inspect a task to connect its work to these lines.':'Ready tasks execute this same code on different partitions. Assigning a task to an executor slot does not add a new PySpark line.';}
  else {
    if(state.phase===4){primary=['action'];related=[final];explanation='collect() returns the complete verified result to driver memory. Tracing one row has not filtered the input.';}
    else if(state.passes===false&&[2,3].includes(state.phase)){primary=['filter'];related=[final];explanation='The traced row stopped at this filter and contributes no shuffle block. Other passing rows still complete the requested calculation.';}
    else if(state.phase===1){primary=['source','filter'];related=[final];explanation='The task reads its input and applies the filter using working buffers. The final transformation consumes the passing rows.';}
    else if(state.phase===2){primary=[final];explanation=grouped?'The grouping line creates local partial totals and shuffle data in this scenario. A generated shuffle write is not a separate Python line, persisted cache or automatic memory spill.':'The selection produces projected result partitions. This narrow transformation writes no shuffle data.';}
    else if(state.phase===3){primary=[final];explanation=grouped?'The same grouping line requires fetching and combining partial totals in Stage 1. A fetch can be local or remote; it is not a separate PySpark statement.':'The selected result partitions are ready. No exchange between input partitions is needed.';}
    else {primary=lines.some(line=>line.role==='action')?['action']:[final];related=operations.map(line=>line.role);explanation='Follow a row to connect each data-processing phase to its source lines. Generated operators may share one PySpark line.';}
  }
  const active=lines.filter(line=>primary.includes(line.role)).map(line=>line.number);
  const upstream=lines.filter(line=>related.includes(line.role)&&!active.includes(line.number)).map(line=>line.number);
  return {active,related:upstream,explanation};
}
