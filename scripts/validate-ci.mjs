import assert from 'node:assert/strict';
import {readFile,readdir,access} from 'node:fs/promises';
import {parseDocument} from 'yaml';
import {privacyContent} from '../web/privacy-policy.js';
import {fireflyFrames} from '../web/firefly-frames.js';
const root=new URL('../',import.meta.url),read=path=>readFile(new URL(path,root),'utf8');
for(const file of await readdir(new URL('.github/workflows/',root))){
  if(!/\.ya?ml$/.test(file))continue;
  const doc=parseDocument(await read('.github/workflows/'+file));assert.equal(doc.errors.length,0,`${file}: invalid YAML`);
  const workflow=doc.toJS();
  if(file==='terraform-deploy.yml'){
    assert.deepEqual(workflow.on.workflow_run.workflows,['CI','CodeQL'],'Plan retries when either required check completes; source checks still require both successes');
    assert.ok(workflow.on.workflow_run&&workflow.on.workflow_dispatch,`${file}: CI-completion and manual triggers required`);
    assert.equal(workflow.jobs.apply.environment,'production');
    assert.ok(workflow.jobs.apply.if.includes("github.event_name == 'workflow_dispatch'"),'Terraform apply must be manually requested');
    assert.equal(workflow.concurrency['cancel-in-progress'],false,'Do not cancel active Terraform operations');
  }else if(file==='android-release.yml'){
    assert.ok(workflow.on.workflow_dispatch!==undefined,`${file}: manual release trigger required`);
    assert.equal(workflow.jobs.android.if,"github.ref == 'refs/heads/main'",'Only main may access the persistent signing key');
  }else assert.ok(workflow.on.push!==undefined&&workflow.on.pull_request!==undefined,`${file}: push and pull_request triggers required`);
  assert.equal(workflow.on.pull_request_target,undefined,`${file}: untrusted PR code must not run with deployment credentials`);
  assert.equal(workflow.permissions.contents,'read',`${file}: default contents permission must be read-only`);
  for(const [name,job] of Object.entries(workflow.jobs)){
    if(!job.uses)assert.ok(job['timeout-minutes']>0,`${file}/${name}: timeout required`);
    for(const step of job.steps||[])if(step.uses&&!step.uses.startsWith('./'))assert.match(step.uses,/@[a-f0-9]{40}$/,`${file}/${name}: action must be pinned to a commit`);
  }
}
const ci=parseDocument(await read('.github/workflows/ci.yml')).toJS();
assert.equal(ci.jobs.release.needs,'gate','Signed artifacts must wait for all quality checks');
assert.equal(ci.jobs.release.if,"!cancelled() && needs.gate.result == 'success' && github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && inputs.build_release",'Signed artifacts require an explicit manual request on main');
assert.equal(ci.on.workflow_dispatch.inputs.build_release.default,false,'Signed artifacts must be opt-in');
assert.equal(ci.jobs.android.env,undefined,'Untrusted Android checks must not receive signing secrets');
for(const file of ['android-release.yml','terraform-deploy.yml']){
  const job=parseDocument(await read('.github/workflows/'+file)).toJS().jobs.android;
  assert.equal(job.if,file==='terraform-deploy.yml'?"github.ref == 'refs/heads/main' && inputs.build_release":"github.ref == 'refs/heads/main'");
  assert.ok(job.steps.some(step=>step.run==='node scripts/android-signing.mjs verify'),'Release APK certificate must be verified');
  assert.ok(job.steps.some(step=>step.if==='always()'&&step.run==='node scripts/android-signing.mjs clean'),'Signing material must be cleaned after failures too');
}
assert.equal((await read('web/privacy.html')).replaceAll('\r\n','\n').split('<main>')[1]?.split('</main>')[0],privacyContent,'Refresh the offline snapshot with scripts/sync-privacy.mjs and the website privacy HTML');
const dependabot=parseDocument(await read('.github/dependabot.yml'));assert.equal(dependabot.errors.length,0);
for(const directory of ['', 'aws-leaderboard/']){
  const manifest=JSON.parse(await read(directory+'package.json')),lock=JSON.parse(await read(directory+'package-lock.json'));
  assert.equal(lock.lockfileVersion,3);assert.deepEqual(lock.packages[''].dependencies||{},manifest.dependencies||{});assert.deepEqual(lock.packages[''].devDependencies||{},manifest.devDependencies||{});
}
const manifest=JSON.parse(await read('package.json')),gradle=await read('android/app/build.gradle');assert.ok(gradle.includes(`versionName '${manifest.version}'`),'Android and npm versions differ');
assert.match(await read('android/gradle/wrapper/gradle-wrapper.properties'),/^distributionSha256Sum=[a-f0-9]{64}$/m,'Gradle distribution checksum required');
for(const file of ['web/onboarding.js','web/celebrations.js','web/training.js','web/placement-rewards.js','web/placement-ui.js','web/reward-bridge.js','web/privacy-policy.js','web/privacy.html','web/motion.js','web/cloud.js','web/cloud-state.js','web/cloud-bridge.js','web/firefly-player.js','web/firefly-frames.js','web/assets/firefly-atlas.png','web/assets/firefly.png','web/hint-overlay.js','web/hearts.js','web/profile.js','web/engine.js','web/daily.js','web/gestures.js','web/leaderboard-client.js','web/leaderboard-config.js']){
  await access(new URL(file,root));assert.ok((await read('web/sw.js')).includes('./'+file.slice(4)),`${file}: missing offline cache entry`);
}
for(const file of ['engine.js','daily.js'])assert.equal(await read('web/'+file),await read('aws-leaderboard/src/'+file),`${file}: AWS puzzle copy is stale`);
const firefly=await readFile(new URL('web/assets/firefly.png',root));
assert.equal(firefly.subarray(0,8).toString('hex'),'89504e470d0a1a0a','The firefly asset must be a real raster PNG');
assert.equal(firefly.readUInt32BE(16),fireflyFrames.size);
assert.equal(firefly.readUInt32BE(20),fireflyFrames.size);
const atlas=await readFile(new URL('web/assets/firefly-atlas.png',root));
assert.equal(atlas.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
assert.equal(atlas.readUInt32BE(16),fireflyFrames.size*fireflyFrames.columns);
const rows=atlas.readUInt32BE(20)/fireflyFrames.size;
assert.ok(Number.isInteger(rows)&&rows>0);
for(const sequence of Object.values(fireflyFrames.animations)){
  assert.equal(sequence.frames.length,sequence.durations.length);
  assert.equal(sequence.frames.at(-1),fireflyFrames.rest,'Sequences must finish with closed wings');
  for(const frame of sequence.frames)assert.ok(Number.isInteger(frame)&&frame>=0&&frame<rows*fireflyFrames.columns);
  for(const duration of sequence.durations)assert.ok(Number.isInteger(duration)&&duration>0);
}
console.log('Workflow YAML, action pins, lockfiles, versions, wrapper checksum, offline assets, and shared engine copies are valid.');
