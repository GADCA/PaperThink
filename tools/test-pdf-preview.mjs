// Same dev-only React/jsdom setup as react-hook-smoke.mjs. Resolve PDF paints
// explicitly so the test can inspect frames before and after cancellation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import vm from 'node:vm';

const require=createRequire(new URL('../.tmp-audit/package.json',import.meta.url));
const React=require('react');
const {JSDOM}=require('jsdom');
const source=readFileSync(new URL('../src/client/86-pdf-preview.js',import.meta.url),'utf8');

function fixture(t){
  const dom=new JSDOM('<div id="root"></div>');
  const {window}=dom;
  globalThis.window=window;
  const {document}=window;
  globalThis.document=document;
  const {flushSync}=require('react-dom');
  const root=require('react-dom/client').createRoot(document.getElementById('root'));
  t.after(()=>{root.unmount();window.close();delete globalThis.window;delete globalThis.document;});
  window.devicePixelRatio=2;
  window.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){}});
  const watchers=new Map();
  class Observer{
    constructor(notify,{rootMargin}){this.key=rootMargin;watchers.set(this.key,notify);}
    observe(){}
    disconnect(){watchers.delete(this.key);}
  }
  const jobs=[];
  const page={
    rotate:0,userUnit:1,streamTextContent(){},
    getViewport:({scale})=>({width:500*scale,height:750*scale}),
    render({canvas,background}){
      const {promise,resolve,reject}=Promise.withResolvers();
      const job={canvas,background,promise,resolve,reject,cancel(){job.cancelled=true;}};
      jobs.push(job);
      return job;
    },
  };
  const PR={fx:{registerFeature(){}},t:k=>k};
  const {PreviewPage,previewQueue}=vm.runInNewContext(source+
    '\npdfRenderer=Promise.resolve({TextLayer:class{render(){} cancel(){}}});({PreviewPage,previewQueue})',
    {window,document,React,PR,h:React.createElement,IntersectionObserver:Observer,setTimeout,clearTimeout});
  const props={pdf:{getPage:async()=>page,numPages:40},scrollRef:{current:document.body},
    ratio:2/3,rotation:0,number:1,width:800,enqueue:previewQueue()};
  const update=async changes=>{
    Object.assign(props,changes);
    flushSync(()=>root.render(React.createElement(PreviewPage,{...props})));
    await delay(0);
  };
  const near=async active=>{
    flushSync(()=>watchers.get(props.enqueue?'900px 0px':'420px 0px')([{isIntersecting:active}]));
    await delay(0);
  };
  return {jobs,update,near,image:()=>document.querySelector('canvas'),queue:props.enqueue,document,page};
}

test('PDF preview swaps only completed frames and ignores late renders after resize or document replacement',async t=>{
  const {jobs,update,near,image}=fixture(t);
  await update({});
  await near(true);
  const first=jobs[0];
  assert.equal(first.background,'#fff');
  assert.equal(first.canvas.isConnected,false);
  assert.equal(image(),null);
  first.resolve();
  await delay(0);
  assert.equal(image(),first.canvas);
  await update({width:700});
  await update({width:600});
  assert.equal(jobs[1].cancelled,true);
  assert.equal(image(),first.canvas);
  assert.equal(image().width,1600);
  jobs[2].resolve();
  await delay(0);
  jobs[1].resolve();
  await delay(0);
  assert.equal(image(),jobs[2].canvas);
  await update({width:500});
  await update({pdf:{getPage:async()=>{throw Error('missing page');},numPages:8}});
  jobs[3].resolve();
  await delay(0);
  assert.equal(image(),null);
});

test('PDF reverse scroll keeps a small page during upgrade, limits history and cancels transient upgrades',async t=>{
  const {jobs,update,near,image,queue,document}=fixture(t);
  await update({});
  await near(true);
  jobs[0].resolve();
  await delay(0);
  await near(false);
  const small=image();
  assert.ok(small.width>0 && small.width*small.height<212000);
  await near(true);
  await near(false);
  await delay(90);
  assert.equal(jobs.length,1);
  await near(true);
  await delay(90);
  assert.equal(image(),small);
  jobs[1].resolve();
  await delay(0);
  assert.equal(image(),jobs[1].canvas);
  await near(false);
  for(let n=0;n<8;n++){
    const host=document.createElement('div');
    host.append(document.createElement('canvas'));
    queue.retain(host);
  }
  assert.equal(image(),null);
});

test('right preview prioritizes nearby pages and drops queued work on cancellation',async t=>{
  const {queue}=fixture(t);
  const order=[];
  const release=Promise.withResolvers();
  const add=(id,near)=>queue(async()=>{order.push(id);await release.promise;},near);
  add('warm',false);
  add('first',true);
  add('second',true);
  add('abandoned',true)();
  add('next',true);
  await delay(60);
  assert.deepEqual(order,['first','second']);
  release.resolve();
  await delay(80);
  assert.deepEqual(order,['first','second','next','warm']);
});

test('short papers can warm cheaply, recover from a failed prefetch and reuse a full page',async t=>{
  const {jobs,update,near,image,document,page}=fixture(t);
  await update({width:400,pdf:{getPage:async()=>page,numPages:8}});
  await delay(75);
  assert.equal(jobs[0].canvas.width,800);
  jobs[0].reject(Error('prefetch failed'));
  await delay(0);
  assert.equal(document.querySelector('.pr-pdf-page-error'),null);
  await near(true);
  jobs[1].resolve();
  await delay(0);
  await near(false);
  await near(true);
  assert.equal(image(),jobs[1].canvas);
  assert.equal(jobs.length,2);
});

test('other PDF readers do not preload distant pages and never show stale rotated content',async t=>{
  const {update,near,jobs,image}=fixture(t);
  await update({enqueue:null});
  await delay(60);
  assert.equal(jobs.length,0);
  await near(true);
  jobs[0].resolve();
  await delay(0);
  assert.equal(image(),jobs[0].canvas);
  await update({rotation:180});
  assert.equal(image(),null);
  await near(false);
  jobs[1].resolve();
  await delay(0);
  assert.equal(image(),null);
});
