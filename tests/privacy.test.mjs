import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {createHandler} from '../aws-leaderboard/src/service.mjs';
import {privacyContent} from '../web/privacy-policy.js';

test('legacy legal URLs redirect to the website without touching player data',async()=>{
  const store=new Proxy({},{get(){throw Error('Unexpected player access');}});
  const handler=createHandler(store);
  for(const path of ['/api/v1/privacy','/api/v1/privacy/','/privacy-policy.html','/terms-of-service.html']){
    const file=path.includes('terms')?'terms-of-service.html':'privacy-policy.html';
    for(const method of ['GET','HEAD']){
      const response=await handler({rawPath:path,requestContext:{http:{method}}});
      assert.equal(response.statusCode,308);
      assert.equal(response.headers.location,'https://kottok-technologies.com/games/fireflygrove/'+file);
      assert.equal(response.body,'');
    }
  }
});

test('offline privacy reader matches the packaged snapshot',async()=>{
  const html=await readFile(new URL('../web/privacy.html',import.meta.url),'utf8');
  const {window}=new JSDOM(html);
  try{
    const document=window.document;
    assert.equal(html.replaceAll('\r\n','\n').split('<main>')[1].split('</main>')[0],privacyContent);
    assert.equal(document.querySelector('h1').textContent,'Firefly Grove Privacy Policy');
    assert.equal(document.querySelectorAll('script,iframe,img,form').length,0);
    assert.ok(document.querySelector('#delete-data'));
    assert.ok(document.querySelector('a[href="mailto:kottok.technologies@gmail.com"]'));
  }finally{window.close();}
});
