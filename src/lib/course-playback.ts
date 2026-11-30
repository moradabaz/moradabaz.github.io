type Clock={schedule:(callback:()=>void,delay:number)=>unknown;cancel:(id:unknown)=>void};
/** One pending tick: pausing or changing speed cannot leave an old phase queued. */
export class CoursePlayback {
  phase=0;
  total=0;
  playing=false;
  delay=2000;
  private timer:unknown;
  private advance:(phase:number)=>void;
  private changed:()=>void;
  private clock:Clock;
  constructor(advance:(phase:number)=>void,changed:()=>void,clock:Clock={schedule:(fn,delay)=>setTimeout(fn,delay),cancel:id=>clearTimeout(id as ReturnType<typeof setTimeout>)}){this.advance=advance;this.changed=changed;this.clock=clock;}
  private cancel(){if(this.timer!==undefined)this.clock.cancel(this.timer);this.timer=undefined;}
  private queue(){this.cancel();if(this.playing)this.timer=this.clock.schedule(()=>{this.timer=undefined;this.phase++;if(this.phase>=this.total)this.playing=false;this.advance(this.phase);this.changed();this.queue();},this.delay);}
  reset(total:number,autoplay=false){this.pause();this.phase=0;this.total=total;this.playing=autoplay&&total>0;this.advance(0);this.changed();this.queue();}
  pause(){this.cancel();this.playing=false;this.changed();}
  play(){if(!this.total)return;if(this.phase===this.total){this.phase=0;this.advance(0);}this.playing=true;this.changed();this.queue();}
  next(){this.pause();if(this.phase>=this.total)return;this.phase++;this.advance(this.phase);this.changed();}
  previous(){this.pause();if(this.phase<=0)return;this.phase--;this.advance(this.phase);this.changed();}
  setDelay(delay:number){if(![1000,2000,3000].includes(delay))return;this.delay=delay;this.changed();this.queue();}
}
