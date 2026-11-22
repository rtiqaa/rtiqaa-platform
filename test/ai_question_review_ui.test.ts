import { it } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const generated = { success: true, data: { questions: { questions: [{ type: 'MULTIPLE_CHOICE', question: 'Water?', options: ['Liquid', 'Gas'], correctAnswer: 'Liquid' }] } } };
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: Error) => void; const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise,resolve,reject }; }
function elements(node: React.ReactNode): React.ReactElement<any>[] {
  return React.Children.toArray(node).flatMap(child => {
    if (!React.isValidElement(child)) return [];
    const element = child as React.ReactElement<any>;
    return [element, ...elements(element.props.children)];
  });
}

async function host(overrides: Record<string, any> = {}, component = 'AIQuestionReview') {
  const slots: any[] = []; let cursor=0, dirty=false, disposed=false, postDispose=0, session=1, courseId='course-a';
  let effects: Array<() => void> = []; const cleanup = new Map<number, () => void>();
  const hooks = {
    useState(initial: any) { const i=cursor++; if (!(i in slots)) slots[i]=typeof initial==='function'?initial():initial; return [slots[i],(v:any)=>{ if(disposed)postDispose++; slots[i]=typeof v==='function'?v(slots[i]):v; dirty=true; }]; },
    useRef(current: any) { const i=cursor++; return slots[i] ||= {current}; },
    useCallback(fn: any, deps: any[]) { const i=cursor++; if(!slots[i]||deps.some((d,j)=>!Object.is(d,slots[i].deps[j])))slots[i]={fn,deps}; return slots[i].fn; },
    useEffect(effect:()=>void|(()=>void),deps:any[]) { const i=cursor++; if(!slots[i]||deps.some((d,j)=>!Object.is(d,slots[i][j])))effects.push(()=>{cleanup.get(i)?.();const c=effect();if(c)cleanup.set(i,c);});slots[i]=deps; },
  };
  const saves: any[] = [], calls: any[] = [], saved: any[] = [], imports: any[] = [], imported: any[] = [];
  const api = { getSessionGeneration:()=>session, isCurrentSession:(v:number)=>v===session,
    aiGenerateQuestions:async(p:any)=>{calls.push(p);return generated;}, ...overrides.api };
  const bank = { listQuestionBank:async()=>[], importQuestionBankItem:async(...args:any[])=>{imports.push(args);return {id:'imported-question',position:0,kind:'SHORT_ANSWER',prompt:'Imported',points:1};},createQuestionBankItem:async(p:any)=>{saves.push(p);return {id:'bank-1',revision:1,archived:false,...p};}, ...overrides.bank };
  const result=await build({entryPoints:[`src/platform/components/quiz/${component}.tsx`],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',plugins:[{name:'review-boundaries',setup(b){
    b.onResolve({filter:/^review-boundary$/},()=>({path:'review-boundary',external:true}));
    b.onResolve({filter:/^react$/},args=>args.importer.endsWith(`${component}.tsx`)?{path:'hooks',namespace:'fixture'}:{path:'react',external:true});
    b.onResolve({filter:/services\/(api|quizApi)\.ts$/},args=>({path:args.path.includes('quizApi')?'bank':'api',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='hooks'?"import React from 'react';export default React;export const {useState,useRef,useEffect,useCallback}=require('review-boundary').hooks;":args.path==='bank'?"export const quizApi=require('review-boundary').bank;":"export const platformApi=require('review-boundary').api;"}));
  }}]});
  const module={exports:{} as Record<string,(p:any)=>React.ReactNode>};const req=createRequire(import.meta.url);
  new Function('require','module','exports',result.outputFiles[0].text)((n:string)=>n==='review-boundary'?{hooks,api,bank}:req(n),module,module.exports);
  let tree: React.ReactNode;
  const render=()=>{for(let i=0;i<10;i++){cursor=0;dirty=false;effects=[];tree=module.exports[component]({courseId,assessmentId:'assessment-a',draftRevision:1,editable:true,onImported:(q:any)=>imported.push(q),onSaved:(item:any)=>saved.push(item)});effects.forEach(f=>f());if(!dirty)return tree;}throw Error('Unsettled hooks');};
  const controls=()=>elements(render());
  const button=(label:string)=>{const b=controls().find(e=>e.type==='button'&&(e.props['aria-label']===label||renderToStaticMarkup(e).includes(label)));assert.ok(b,'Missing button '+label);return b;};
  const field=(label:string,value:string)=>{const f=controls().find(e=>e.props['aria-label']===label);assert.ok(f,'Missing field '+label);f.props.onChange({target:{value}});render();};
  const generate=()=>{const f=controls().find(e=>e.type==='form');assert.ok(f);return f.props.onSubmit({preventDefault(){}});};
  const flush=async()=>{render();await new Promise<void>(r=>setImmediate(r));render();};
  const questions=()=>controls().filter(e=>typeof e.type==='function'&&e.type.name==='QuestionEditor');
  await flush();
  return {render,controls,button,field,generate,flush,questions,saves,calls,saved,imports,imported,api,bank,
    html:()=>renderToStaticMarkup(React.createElement(React.Fragment,null,render())),
    changeCourse:(id:string)=>{courseId=id;render();},changeSession:()=>{session++;},
    dispose:()=>{disposed=true;cleanup.forEach(f=>f());},postDispose:()=>postDispose};
}

it('generates with course context and previews without saving; explicit save uses teacher edits',async()=>{
  const p=await host();p.field('موضوع الأسئلة','Water cycle');await p.generate();await p.flush();
  assert.deepEqual(p.calls,[{topic:'Water cycle',courseId:'course-a',questionCount:5,difficulty:'intermediate'}]);
  assert.equal(p.questions().length,1);assert.equal(p.saves.length,0);
  const editor=p.questions()[0];editor.props.onChange({...editor.props.question,prompt:'Edited question',points:2,correctOptionId:'opt_2'});
  await p.button('حفظ السؤال 1 في البنك').props.onClick();await p.flush();
  assert.deepEqual(p.saves,[{kind:'MCQ',prompt:'Edited question',points:2,options:[{id:'opt_1',text:'Liquid'},{id:'opt_2',text:'Gas'}],correctOptionId:'opt_2'}]);
  assert.equal(p.saved[0].id,'bank-1');assert.equal(p.button('حفظ السؤال 1 في البنك').props.disabled,true);
});

it('prevents duplicate generation and save clicks before the next render',async()=>{
  const gen=deferred<any>(),save=deferred<any>();let genCount=0,saveCount=0;
  const p=await host({api:{aiGenerateQuestions:()=>{genCount++;return gen.promise;}},bank:{createQuestionBankItem:()=>{saveCount++;return save.promise;}}});
  p.field('موضوع الأسئلة','Water');const g1=p.generate(),g2=p.generate();assert.equal(genCount,1);gen.resolve(generated);await Promise.all([g1,g2]);await p.flush();
  const click=p.button('حفظ السؤال 1 في البنك').props.onClick;const a=click(),b=click();assert.equal(saveCount,1);
  save.resolve({id:'bank-1',revision:1,archived:false,kind:'SHORT_ANSWER',prompt:'saved',points:1});await Promise.all([a,b]);assert.equal(p.saved.length,1);
});

it('keeps editable suggestions on save failure and blocks invalid teacher edits',async()=>{
  let count=0;const p=await host({bank:{createQuestionBankItem:async()=>{count++;throw Error('Save unavailable');}}});
  p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();await p.button('حفظ السؤال 1 في البنك').props.onClick();await p.flush();
  assert.match(p.html(),/Save unavailable/);assert.equal(p.questions().length,1);assert.equal(p.saved.length,0);
  const e=p.questions()[0];e.props.onChange({...e.props.question,prompt:''});await p.button('حفظ السؤال 1 في البنك').props.onClick();await p.flush();assert.equal(count,1);
});

it('shows provider/parse failures without creating bank items and permits retry',async()=>{
  let count=0;const p=await host({api:{aiGenerateQuestions:async()=>{count++;if(count===1)throw Error('Provider unavailable');if(count===2)return {success:true,data:{questions:{rawText:'invalid'}}};return generated;}}});
  p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();assert.match(p.html(),/Provider unavailable/);
  await p.generate();await p.flush();assert.equal(p.questions().length,0);assert.equal(p.saves.length,0);
  await p.generate();await p.flush();assert.equal(p.questions().length,1);
});

it('ignores generation results after cancellation, course changes, session changes and unmount',async()=>{
  for(const mode of ['cancel','course','session','unmount']){
    const d=deferred<any>();const p=await host({api:{aiGenerateQuestions:()=>d.promise}});p.field('موضوع الأسئلة','Water');const request=p.generate();
    if(mode==='cancel')p.button('إلغاء المقترحات').props.onClick();if(mode==='course')p.changeCourse('course-b');if(mode==='session')p.changeSession();if(mode==='unmount')p.dispose();
    d.resolve(generated);await request;if(mode!=='unmount'){await p.flush();assert.equal(p.questions().length,0);}else assert.equal(p.postDispose(),0);
    assert.equal(p.saves.length,0);assert.equal(p.saved.length,0);
  }
});

it('does not attach an old save result to a new course or session',async()=>{
  for(const mode of ['course','session','unmount']){
    const d=deferred<any>();const p=await host({bank:{createQuestionBankItem:()=>d.promise}});p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();const request=p.button('حفظ السؤال 1 في البنك').props.onClick();
    if(mode==='course')p.changeCourse('course-b');if(mode==='session')p.changeSession();if(mode==='unmount')p.dispose();
    d.resolve({id:'old-bank-item'});await request;assert.equal(p.saved.length,0);assert.equal(p.postDispose(),0);
  }
});

it('rejects captured save handlers after scope/session changes and uses the latest reviewed content',async()=>{
  for(const mode of ['course','session','cancel']){
    const p=await host();p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();const click=p.button('حفظ السؤال 1 في البنك').props.onClick;
    if(mode==='course')p.changeCourse('course-b');if(mode==='session')p.changeSession();if(mode==='cancel')p.button('إلغاء المقترحات').props.onClick();
    await click();await p.flush();assert.equal(p.saves.length,0,'An obsolete preview must never write into another context');
  }
  const p=await host();p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();const click=p.button('حفظ السؤال 1 في البنك').props.onClick;
  const e=p.questions()[0];e.props.onChange({...e.props.question,prompt:'Latest teacher revision'});
  await click();await p.flush();assert.equal(p.saves[0].prompt,'Latest teacher revision');
});

it('does not save the same preview again after success even through a captured handler',async()=>{
  const p=await host();p.field('موضوع الأسئلة','Water');await p.generate();await p.flush();const click=p.button('حفظ السؤال 1 في البنك').props.onClick;
  await click();await p.flush();await click();await p.flush();assert.equal(p.saves.length,1);
});

it('rejects empty topics and out-of-range counts before invoking the provider',async()=>{
  const p=await host();await p.generate();await p.flush();assert.equal(p.calls.length,0);
  p.field('موضوع الأسئلة','Water');
  for(const count of ['0','11','1.5','not a number']){p.field('عدد الأسئلة',count);await p.generate();await p.flush();assert.equal(p.calls.length,0);}
});

it('adds an explicitly saved suggestion to the bank without a late bank read hiding it, then imports only on request',async()=>{
  const pending=deferred<any>();const p=await host({bank:{listQuestionBank:()=>pending.promise}},'QuestionBankPanel');
  const review=p.controls().find(e=>typeof e.type==='function'&&e.type.name==='AIQuestionReview');assert.ok(review);assert.equal(review.props.courseId,'course-a');
  review.props.onSaved({id:'bank-new',revision:1,archived:false,kind:'SHORT_ANSWER',prompt:'Reviewed suggestion',points:1});
  pending.resolve([]);await p.flush();assert.match(p.html(),/Reviewed suggestion/);assert.equal(p.imports.length,0);
  await p.button('استيراد السؤال').props.onClick();await p.flush();assert.deepEqual(p.imports,[['assessment-a','bank-new',1]]);assert.equal(p.imported[0].id,'imported-question');
});
