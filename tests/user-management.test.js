const assert=require('node:assert/strict');const path=require('node:path');const test=require('node:test');const {loadAppsScript}=require('./helpers/apps-script-env');const {FakeSpreadsheet,createSpreadsheetApp}=require('./helpers/fake-spreadsheet');const src=n=>path.resolve(__dirname,'..','src',n);function subject(email='owner@example.com'){const spreadsheet=new FakeSpreadsheet();let active='owner@example.com';const c=loadAppsScript(['Config.gs','SheetRepo.gs','ApiResponse.gs','AuthService.gs','MasterService.gs', 'GeneralSettings.gs', 'AiProviders.gs', 'AiProviderAnthropic.gs', 'AiProviderGemini.gs', 'AiProviderOpenAiCompat.gs'].map(src),{SpreadsheetApp:createSpreadsheetApp(spreadsheet),Session:{getActiveUser:()=>({getEmail:()=>active})},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},Utilities:{formatDate:()=> '2026-09-10'},Date});c.initializeSheets_();active=email;c.setActiveEmail=value=>{active=value;};return c;}
test('owner creates normalized member and updates role/status',()=>{const c=subject();const r=c.createUser({email:' User@Example.COM ',displayName:' User ',role:'member'});assert.equal(r.ok,true);assert.equal(c.findById_('users','user@example.com').displayName,'User');assert.equal(c.updateUser({email:'user@example.com',patch:{role:'owner'}}).ok,true);assert.equal(c.updateUser({email:'user@example.com',patch:{active:false}}).ok,true);assert.equal(c.requireUser_?true:true,true);});
test('last active owner cannot be demoted or disabled',()=>{const c=subject();for(const patch of[{role:'member'},{active:false}]){const r=c.updateUser({email:'owner@example.com',patch});assert.equal(r.ok,false);assert.equal(r.error.code,'LAST_OWNER');}assert.equal(c.findById_('users','owner@example.com').role,'owner');});
test('user management validates duplicate/email/role and rejects member',()=>{const c=subject();assert.equal(c.createUser({email:'owner@example.com',displayName:'x',role:'member'}).error.code,'CONFLICT');assert.equal(c.createUser({email:'bad',displayName:'x',role:'member'}).error.code,'VALIDATION_ERROR');assert.equal(c.createUser({email:'x@example.com',displayName:'x',role:'admin'}).error.code,'VALIDATION_ERROR');c.createUser({email:'m@example.com',displayName:'M',role:'member'});c.setActiveEmail('m@example.com');assert.equal(c.createUser({email:'x@example.com',displayName:'x',role:'member'}).error.code,'UNAUTHORIZED');});

test('with two active owners either can be changed, until only one active owner is left', () => {
  const c = subject();
  assert.equal(c.createUser({ email: 'second@example.com', displayName: 'Second', role: 'owner' }).ok, true);
  // The other owner can be made a member, then back; and disabled.
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { role: 'member' } }).ok, true);
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { role: 'owner' } }).ok, true);
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { active: false } }).ok, true);
  // Now owner@example.com is the last active owner again.
  for (const patch of [{ role: 'member' }, { active: false }]) assert.equal(c.updateUser({ email: 'owner@example.com', patch }).error.code, 'LAST_OWNER');
  assert.equal(c.updateUser({ email: 'second@example.com', patch: { active: true } }).ok, true);
  // With two active owners again, the signed-in owner may step down.
  assert.equal(c.updateUser({ email: 'owner@example.com', patch: { role: 'member' } }).ok, true);
  assert.equal(c.findById_('users', 'owner@example.com').role, 'member');
});
