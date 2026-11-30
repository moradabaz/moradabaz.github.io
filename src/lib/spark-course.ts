import { parseSpark, resultSql, sampleSql, simulateSpark, sparkExamples, bucket, type InputRow, type SparkPlan } from './spark-lab.ts';

export const courseConfig={inputs:4,buckets:2,executors:2,cores:1};
export const courseSessionIds=[1,2,3,4,9,10,14,15];
const layout=[1,9,3,4,2,10,14,15]; // Round-robin produces four explicitly arranged teaching partitions.
export const courseSourceSql=`SELECT session_id, event_id, capacity FROM event_sessions WHERE session_id IN (${courseSessionIds.join(',')}) ORDER BY session_id`;
export const courseExamples={
  group:sparkExamples.shuffle.replace('filtered = df.filter("capacity >= 100")\n','').replace('filtered.groupBy','df.groupBy'),
  narrow:sparkExamples.narrow,
  lazy:sparkExamples.lazy,
};
export const courseSlides=[
  {title:'Your code builds a recipe',objective:'Transformations change the plan. They do not submit data-processing tasks.',question:'Has adding a filter started any executor tasks?',choices:['Yes — the executors are filtering','No — it changes the plan'],answer:1,feedback:'The driver has a new instruction. The executors are still idle.',pill:'/blog/spark-pill-2-lazy-evaluation-and-dag/'},
  {title:'Why does Spark need a DAG?',objective:'Dependencies tell Spark what must happen first and which work can run independently.',question:'Which rows should the final transformation receive?',choices:['All source rows, ignoring the filter','Rows that pass the filter, when one is present'],answer:1,feedback:'The final transformation depends on the previous operation’s output. Arrows describe dependencies, not the movement of data yet.',pill:'/blog/spark-pill-2-lazy-evaluation-and-dag/'},
  {title:'An action turns the plan into work',objective:'Spark chooses execution operators, then forms a DAG of dependent stages.',question:'Does every line of code need its own stage?',choices:['Yes — one line, one stage','No — dependencies and execution strategy determine stages'],answer:1,feedback:'Read and filter can run with local aggregation or selection. In this grouped scenario, an exchange separates local totals from their final combination.',pill:'/blog/spark-pill-2-lazy-evaluation-and-dag/'},
  {title:'One task processes one partition',objective:'A task applies the stage’s operations to one partition. Executors are the resources that run tasks.',question:'Four input partitions and two executors: how many Stage 0 tasks are needed?',choices:['2 tasks','4 tasks','8 tasks'],answer:1,feedback:'Four partitions produce four Stage 0 tasks in this exercise. The same operations run on different partitions; the executor count does not change that work count.',pill:'/blog/spark-pill-7-spark-ui/'},
  {title:'The driver schedules ready tasks',objective:'Two executors × one core × one CPU per task gives two concurrent task slots in this scenario.',question:'Predict what can run now',choices:[],answer:-1,feedback:'Any two ready tasks can occupy the two free slots. A third waits. Placement is illustrative: a task does not permanently belong to an executor.',pill:'/blog/spark-pill-7-spark-ui/'},
  {title:'Follow the data through memory, disk and network',objective:'Working buffers, shuffle storage and collected driver results serve different purposes.',question:'Where does each item belong?',choices:[],answer:-1,feedback:'Working values use task memory. Shuffle blocks are intermediate data, not automatically a spill or a persisted cache. collect() returns final results to driver memory.',pill:'/blog/spark-pill-3-the-shuffle/'},
];
export function parseCourse(code:string):SparkPlan {
  const plan=parseSpark(code);
  if(plan.table!=='event_sessions' || plan.filter && (plan.filter.column!=='capacity'||typeof plan.filter.value!=='number') || plan.output.kind==='aggregate'&&(plan.output.key!=='event_id'||plan.output.fn!=='sum'||plan.output.value!=='capacity')) throw new Error('This course uses event_sessions, an optional numeric capacity filter, and either select(...) or groupBy("event_id").agg(F.sum("capacity").alias(...)). Use the free playground for other supported scenarios.');
  return plan;
}
export function courseRows(records:Record<string,unknown>[]):InputRow[] {
  if(records.length!==8 || new Set(records.map(row=>Number(row.session_id))).size!==8 || new Set(records.map(row=>Number(row.event_id))).size!==2) throw new Error('The eight-row teaching sample is unavailable. Retry loading the course.');
  return layout.map(id=>{
    const row=records.find(row=>Number(row.session_id)===id);
    if(!row||!['session_id','event_id','capacity'].every(key=>row[key]!==null&&Number.isSafeInteger(Number(row[key])))) throw new Error('The teaching sample no longer matches this course.');
    return {id,values:{session_id:id,event_id:Number(row.event_id),capacity:Number(row.capacity)}};
  });
}
export function courseModel(code:string,records:Record<string,unknown>[]) {
  const plan=parseCourse(code),rows=courseRows(records);
  return {plan,sim:simulateSpark(plan,rows,courseConfig)};
}
export type CourseModel=ReturnType<typeof courseModel>;
export function courseResultSql(plan:SparkPlan){return resultSql(plan).replace(sampleSql(plan),courseSourceSql);}
export function addCourseFilter(code:string) {
  const plan=parseCourse(code);
  if(plan.filter)return code;
  const pattern=/^(\s*\w+\s*=\s*)(\w+)(\.(?:groupBy|select)\(.*)$/m;
  const match=pattern.exec(code);
  if(!match)throw new Error('Use one of the course examples to add a filter.');
  let variable='lesson_filtered';while(new RegExp(`\\b${variable}\\b`).test(code))variable+='_';
  return code.replace(pattern,`${variable} = ${match[2]}.filter("capacity >= 100")\n${match[1]}${variable}${match[3]}`);
}
export function addCourseAction(code:string) {
  const plan=parseCourse(code);if(plan.action)return code;
  const assignments=code.split(/\r?\n/).map(line=>/^\s*(\w+)\s*=/.exec(line)).filter(Boolean);
  return `${code.trim()}\n${assignments.at(-1)![1]}.collect()`;
}
export function narrowCourseCode(code:string) {
  const plan=parseCourse(code);if(plan.output.kind==='select')return code;
  return code.replace(/^(\s*\w+\s*=\s*\w+)\.groupBy\(.*$/m,'$1.select("session_id", "event_id", "capacity")');
}
export type Placements=Record<number,number>;
export type ExecutorViewState={step:number;phase:number;action:boolean;predictions:Placements;running:Placements;owners:Placements;done:number[]};
/** Source-row previews follow accepted task placement, never a permanent executor assignment. */
export function executorPartitionViews(model:CourseModel,executor:number,state:ExecutorViewState){
  if(!state.action)return [];
  return model.sim.partitions.flatMap((rows,partition)=>{
    let status='';
    if(state.step===4){
      if(state.running[executor]===partition)status='Running task input';
      else if(state.predictions[executor]===partition)status='Predicted input · not dispatched';
      else if(state.done.includes(partition)&&state.owners[partition]===executor)status='Completed task · input history';
    }else if(state.step===5&&state.phase>=1&&(state.owners[partition]??partition%2)===executor)status=state.phase===1?'Stage 0 input · processed across task waves':'Completed Stage 0 · input history';
    return status?[{partition,rows,status}]:[];
  });
}
export function placePrediction(slots:Placements,task:number,executor:number,done:number[]=[],running:Placements={}) {
  const fail=(message:string)=>({ok:false,slots,message});
  if(!Number.isInteger(task)||task<0||task>=4||![0,1].includes(executor))return fail('Choose one of the four Stage 0 tasks and a valid executor.');
  if(done.includes(task)||Object.values(running).includes(task))return fail('This task is not waiting in the ready queue.');
  if(slots[executor]!==undefined||running[executor]!==undefined)return fail('This slot is busy. A waiting task needs a free slot.');
  if(Object.values(slots).includes(task))return fail('This task is already placed. Choose a different ready task.');
  return {ok:true,slots:{...slots,[executor]:task},message:`Prediction: task T${task} on Executor ${executor}. This is not a real Spark placement command.`};
}
export function freeSlot(running:Placements,done:number[]) {
  const executor=Object.keys(running).map(Number).sort()[0];
  if(executor===undefined)return {running,done,finished:undefined,started:undefined,executor:undefined};
  const finished=running[executor],completed=[...done,finished];
  const next=[0,1,2,3].find(task=>!completed.includes(task)&&!Object.values(running).includes(task));
  const slots={...running};delete slots[executor];if(next!==undefined)slots[executor]=next;
  return {running:slots,done:completed,finished,started:next,executor};
}
export function storageAnswers(aggregate:boolean){return ['memory',aggregate?'shuffle':'absent','driver'];}
export function executionLocations(model:CourseModel,sourceId:number,owners:Placements={}) {
  const partition=model.sim.partitions.findIndex(part=>part.some(row=>row.id===sourceId));
  if(partition<0)throw new Error('Choose a row from the prepared lesson sample.');
  const row=model.sim.partitions[partition].find(row=>row.id===sourceId)!;
  const mapper=owners[partition]??partition%2;
  const grouped=model.plan.output.kind==='aggregate';
  const destination=grouped?bucket(row.values.event_id,2):partition;
  const reducer=grouped?destination%2:mapper;
  return {row,partition,mapper,reducer,destination,remote:mapper!==reducer};
}
