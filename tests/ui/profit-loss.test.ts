import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from '../helpers/client-i18n.ts';
function subject(){const c=vm.createContext({});loadClientI18n(c);vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname,'..','..','dist', 'ui','profit-loss.html'),'utf8').replace(/<\/?script>/g,''),c);return c;}
test('profitLossRows totals all businesses and guards zero ratios',()=>{const c=subject();const data={totals:{income:[100,0]},income:[{nameTh:'ขาย',amounts:[100,0],ratios:[1,0]},{nameTh:'ว่าง',amounts:[0,0],ratios:[0,0]}]};assert.deepEqual(JSON.parse(JSON.stringify(c.profitLossRows(data,'income',false))),[{name:'ขาย',values:[100],ratios:[1]}]);assert.deepEqual(JSON.parse(JSON.stringify(c.profitLossRows(data,'income',true))),[{name:'ขาย',values:[100,0],ratios:[1,0]}]);});

test('profitBusinessCards names each business and keeps only its non-zero categories',()=>{
  const c=subject();
  const data={
    columns:[{businessId:'household',nameTh:'ครัวเรือน'},{businessId:'workshop',nameTh:'งานฝีมือ'}],
    totals:{income:[1000,300],expense:[200,50],net:[800,250]},
    income:[{businessId:'household',nameTh:'เงินเดือน',amounts:[1000,0],ratios:[1,0]},{businessId:'workshop',nameTh:'ขายสินค้า',amounts:[0,300],ratios:[0,1]}],
    expense:[{businessId:'household',nameTh:'อาหาร',amounts:[200,0],ratios:[1,0]},{businessId:'workshop',nameTh:'วัตถุดิบ',amounts:[0,50],ratios:[0,1]},{businessId:'workshop',nameTh:'ว่าง',amounts:[0,0],ratios:[0,0]}]
  };
  assert.deepEqual(JSON.parse(JSON.stringify(c.profitBusinessCards(data))),[
    {businessId:'household',name:'ครัวเรือน',income:1000,expense:200,net:800,incomeRows:[{name:'เงินเดือน',amount:1000,ratio:1}],expenseRows:[{name:'อาหาร',amount:200,ratio:1}]},
    {businessId:'workshop',name:'งานฝีมือ',income:300,expense:50,net:250,incomeRows:[{name:'ขายสินค้า',amount:300,ratio:1}],expenseRows:[{name:'วัตถุดิบ',amount:50,ratio:1}]}
  ]);
});
