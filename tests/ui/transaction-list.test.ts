import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

/** A fake DOM node: only what the list rendering touches. */
interface FakeNode { tagName?: string; className?: string; textContent?: string; href?: string; target?: string; rel?: string; type?: string; children: FakeNode[] }
const file = path.resolve(import.meta.dirname, '..', '..', 'dist', 'ui', 'app.html');

function subject() { const c=vm.createContext({console,Intl,Date,setTimeout,clearTimeout}); vm.runInContext(fs.readFileSync(file,'utf8').replace(/<\/?script>/g,''),c); return c; }

test('transactionQuery builds exact server filters', () => {
  const context=subject(); assert.equal(typeof context.transactionQuery,'function');
  assert.deepEqual(JSON.parse(JSON.stringify(context.transactionQuery('ALL',{from:'2026-09-01',to:'2026-09-30',type:'expense',categoryId:'hh_food'}))), { businessId:'ALL',from:'2026-09-01',to:'2026-09-30',type:'expense',categoryId:'hh_food',limit:50,offset:0 });
});

test('transactionListStatus distinguishes all UI states', () => {
  const context=subject();
  assert.equal(context.transactionListStatus({loading:true}),'loading');
  assert.equal(context.transactionListStatus({error:'x'}),'error');
  assert.equal(context.transactionListStatus({data:{items:[]}}),'empty');
  assert.equal(context.transactionListStatus({data:{items:[{}]}}),'ready');
});

test('renderTransactionList exposes a safe receipt link when a receipt URL exists', () => {
  const context=subject();
  const elements={
    'list-income':{textContent:''},
    'list-expense':{textContent:''},
    'list-net':{textContent:''},
    'transaction-list':{textContent:'',children:[] as FakeNode[],appendChild(child: FakeNode){this.children.push(child);}}
  };
  context.document={
    getElementById(id: keyof typeof elements){return elements[id];},
    createElement(tag: string){return{tagName:tag.toUpperCase(),children:[] as FakeNode[],append(){this.children.push(...arguments);},addEventListener(){}};}
  };
  context.setStatus=()=>{};
  context.appState.businessId='ALL';

  context.renderTransactionList({summary:{income:0,expense:123.45,net:-123.45},items:[{
    id:'tx-1',date:'2026-09-13',type:'expense',amount:123.45,productName:'วัตถุดิบ',categoryNameTh:'อื่นๆ',vendor:'CODEX-LIVE-20260913',businessNameTh:'ครัวเรือน',createdByName:'Owner',receiptUrl:'https://drive.google.com/file/d/test/view'
  }]});

  const row=elements['transaction-list'].children.find((child)=>child.className!.includes('transaction-entry'))!;
  assert.equal(row.children[1].textContent,'วัตถุดิบ · อื่นๆ · ครัวเรือน');
  const link=row.children.find((child)=>child.tagName==='A')!;
  assert.equal(link.textContent,'ดูใบเสร็จ');
  assert.equal(link.href,'https://drive.google.com/file/d/test/view');
  assert.equal(link.target,'_blank');
  assert.equal(link.rel,'noopener noreferrer');
  assert.equal(link.className,'receipt-action');
});

test('renderTransactionList groups consecutive entries under one date heading', () => {
  const context=subject();
  const elements={
    'list-income':{textContent:''}, 'list-expense':{textContent:''}, 'list-net':{textContent:''},
    'transaction-list':{textContent:'',children:[] as FakeNode[],appendChild(child: FakeNode){this.children.push(child);}}
  };
  context.document={
    getElementById(id: keyof typeof elements){return elements[id];},
    createElement(tag: string){return{tagName:tag.toUpperCase(),className:'',textContent:'',children:[] as FakeNode[],append(){this.children.push(...arguments);},addEventListener(){}};}
  };
  context.setStatus=()=>{}; context.appState.businessId='ALL';
  context.renderTransactionList({summary:{income:0,expense:300,net:-300},items:[
    {id:'1',date:'2026-09-15',type:'expense',amount:100,categoryNameTh:'อาหาร',vendor:'A',businessNameTh:'ครัวเรือน',createdByName:'Member'},
    {id:'2',date:'2026-09-15',type:'expense',amount:200,categoryNameTh:'ของใช้',vendor:'B',businessNameTh:'ครัวเรือน',createdByName:'Member'}
  ]});
  assert.equal(elements['transaction-list'].children.filter((child)=>child.className==='transaction-day').length,1);
  assert.equal(elements['transaction-list'].children.filter((child)=>child.className!.includes('transaction-entry')).length,2);
});

test('transactionDisplayDetail omits missing product names without showing vendor or creator', () => {
  const context=subject();
  assert.equal(context.transactionDisplayDetail({productName:'',categoryNameTh:'อาหาร',vendor:'ร้านค้า',businessNameTh:'ครัวเรือน',createdByName:'Owner'}),'อาหาร · ครัวเรือน');
});
