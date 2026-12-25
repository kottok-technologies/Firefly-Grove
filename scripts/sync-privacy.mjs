import {readFile,writeFile} from 'node:fs/promises';

// Import a reviewed local file. Never fetch remote HTML into the app at runtime.
const source=process.argv[2];
if(!source)throw Error('Pass the website checkout path to public/games/fireflygrove/privacy-policy.html');
const html=(await readFile(source,'utf8')).replaceAll('\r\n','\n').trimEnd();
const content=html.match(/<main>([\s\S]*)<\/main>/)?.[1];
if(!content?.includes('Firefly Grove Privacy Policy')||!content.includes('id="delete-data"')||/<(script|form|iframe|img)\b/i.test(html)){
  throw Error('Expected the reviewed Firefly Grove privacy document.');
}
const moduleText=[
  '// Generated offline snapshot. Update the company website first, then run scripts/sync-privacy.mjs.',
  'export const privacyContent='+JSON.stringify(content)+';',
  ''
].join('\n');
await writeFile(new URL('../web/privacy-policy.js',import.meta.url),moduleText);
await writeFile(new URL('../web/privacy.html',import.meta.url),html+'\n');
