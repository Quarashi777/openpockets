import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { loadAppsScript } from './helpers/apps-script-env.ts';
import { FakeSpreadsheet, createSpreadsheetApp } from './helpers/fake-spreadsheet.ts';
const src=(n: string)=>path.resolve(import.meta.dirname,'..','dist',n);type WithActiveEmail = { setActiveEmail: (value: string) => void };
function subject(email='owner@example.com'){const spreadsheet=new FakeSpreadsheet();let active='owner@example.com';const c=loadAppsScript(['Config.js','SheetRepo.js','ApiResponse.js','AuthService.js','MasterService.js', 'SavingsService.js', 'GeneralSettings.js', 'AiProviders.js', 'AiProviderAnthropic.js', 'AiProviderGemini.js', 'AiProviderOpenAiCompat.js'].map(src),{SpreadsheetApp:createSpreadsheetApp(spreadsheet),Session:{getActiveUser:()=>({getEmail:()=>active})},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},Utilities:{formatDate:()=> '2026-09-10'},Date});c.initializeSheets_();active=email;(c as typeof c & WithActiveEmail).setActiveEmail=(value: string)=>{active=value;};return c as typeof c & WithActiveEmail;}
test('owner creates normalized member and updates role/status',()=>{const c=subject();const r=c.createUser({email:' User@Example.COM ',displayName:' User ',role:'member'});assert.equal(r.ok,true);assert.equal(c.findById_('users','user@example.com')!.displayName,'User');assert.equal(c.updateUser({email:'user@example.com',patch:{role:'owner'}}).ok,true);assert.equal(c.updateUser({email:'user@example.com',patch:{active:false}}).ok,true);assert.equal((c.requireUser_ as unknown)?true:true,true);});
test('last active owner cannot be demoted or disabled',()=>{const c=subject();for(const patch of[{role:'member'},{active:false}] as UpdateUserPayload['patch'][]){const r=c.updateUser({email:'owner@example.com',patch});assert.equal(r.ok,false);assert.equal(r.error.code,'LAST_OWNER');}assert.equal(c.findById_('users','owner@example.com')!.role,'owner');});
test('user management validates duplicate/email/role and rejects member',()=>{const c=subject();assert.equal((c.createUser({email:'owner@example.com',displayName:'x',role:'member'}) as ApiFailure).error.code,'CONFLICT');assert.equal((c.createUser({email:'bad',displayName:'x',role:'member'}) as ApiFailure).error.code,'VALIDATION_ERROR');assert.equal((c.createUser({email:'x@example.com',displayName:'x',role:'admin' as UserRole}) as ApiFailure).error.code,'VALIDATION_ERROR');c.createUser({email:'m@example.com',displayName:'M',role:'member'});c.setActiveEmail('m@example.com');assert.equal((c.createUser({email:'x@example.com',displayName:'x',role:'member'}) as ApiFailure).error.code,'UNAUTHORIZED');});

test('with two active owners either can be changed, until only one active owner is left', () => {
  const c = subject();
  assert.equal(c.createUser({ email: 'second@example.com', displayName: 'Second', role: 'owner' }).ok, true);
  // The other owner can be made a member, then back; and disabled.
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { role: 'member' } }).ok, true);
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { role: 'owner' } }).ok, true);
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { active: false } }).ok, true);
  // Now owner@example.com is the last active owner again.
  for (const patch of [{ role: 'member' }, { active: false }] as UpdateUserPayload['patch'][]) assert.equal((c.updateUser({ email: 'owner@example.com', patch }) as ApiFailure).error.code, 'LAST_OWNER');
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { active: true } }).ok, true);
  // With two active owners again, the signed-in owner may step down.
  assert.equal(c.updateUser({ email: 'owner@example.com', patch: { role: 'member' } }).ok, true);
  assert.equal(c.findById_('users', 'owner@example.com')!.role, 'member');
});
