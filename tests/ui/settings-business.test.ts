import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { loadClientI18n } from '../helpers/client-i18n.ts';
const c=vm.createContext({});loadClientI18n(c);vm.runInContext(fs.readFileSync(path.resolve(import.meta.dirname,'..','..','dist', 'ui','settings.html'),'utf8').replace(/<\/?script>/g,''),c);test('business form trims both names',()=>assert.deepEqual(JSON.parse(JSON.stringify(c.businessFormPayload(' ร้าน ',' New Shop '))),{nameTh:'ร้าน',nameEn:'New Shop'}));
test('category form keeps business/type and trims text',()=>assert.deepEqual(JSON.parse(JSON.stringify(c.categoryFormPayload('household','expense',' อาหาร ',' Food ',' market '))),{businessId:'household',type:'expense',nameTh:'อาหาร',nameEn:'Food',keywords:'market'}));
test('user form normalizes email and display name',()=>assert.deepEqual(JSON.parse(JSON.stringify(c.userFormPayload(' User@Example.COM ',' User ','member'))),{email:'user@example.com',displayName:'User',role:'member'}));
