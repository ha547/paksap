import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read=(path:string)=>readFileSync(path,'utf8');
const sitemap=read('public/sitemap.xml');
const urls=[...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match=>match[1]);
const origin='https://paksap.com';
test('sitemap lists only unique, canonical, real and indexable pages with unique metadata',()=>{
  assert.equal(urls.length,12);
  assert.equal(new Set(urls).size,urls.length);
  const titles=new Set<string>(),descriptions=new Set<string>();
  for(const url of urls){
    assert.ok(url.startsWith(origin+'/'));
    const path=new URL(url).pathname;
    const file=path==='/'?'index.html':'public'+path;
    const html=read(file);
    assert.ok(html.includes('href="'+url+'"'),url);
    assert.match(html,/<link rel="canonical"/);
    assert.ok(!/name="robots" content="noindex/.test(html),url);
    const title=html.match(/<title>(.*?)<\/title>/)?.[1];
    const description=html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert.ok(title&&description,url);
    assert.ok(!titles.has(title)&&!descriptions.has(description),url);
    titles.add(title);descriptions.add(description);
    assert.ok(html.includes('property="og:url" content="'+url+'"'),url);
    assert.match(html,/<meta name="twitter:card"/);
    assert.match(html,/<h1(?:\s[^>]*)?>/);
  }
});
test('robots announces sitemap and does not prevent crawling public guides',()=>{
  const robots=read('public/robots.txt');
  assert.ok(robots.includes('Sitemap: '+origin+'/sitemap.xml'));
  assert.ok(robots.includes('Disallow: /api/'));
  assert.ok(!robots.includes('Disallow: /guides'));
});
test('guide hub and landing link to all guides, and static guide links resolve',()=>{
  const hub=read('public/guides.html'),landing=read('src/components/PublicLanding.tsx');
  for(const url of urls.filter(url=>url.includes('/guides/'))){
    const path=new URL(url).pathname;
    assert.ok(hub.includes('href="'+path+'"'),path);
    assert.ok(landing.includes("'"+path.split('/').pop()!.replace('.html','')+"'"),path);
    for(const match of read('public'+path).matchAll(/href="(\/[^"#]*)(?:#[^"]*)?"/g)){
      const local=match[1];if(local==='/')continue;
      assert.ok(existsSync('public'+local),local);
    }
  }
});
test('homepage structured data is valid and contains no fabricated reviews',()=>{
  const data=JSON.parse(read('index.html').match(/<script type="application\/ld\+json">(.+?)<\/script>/)![1]);
  assert.deepEqual(data['@graph'].map((item:{'@type':string})=>item['@type']),['Organization','WebSite','WebApplication']);
  assert.ok(!JSON.stringify(data).includes('aggregateRating'));
});
test('random chat search snippet and guide disclose unmoderated adults-only beta',()=>{
  for(const file of ['public/random.html','public/guides/random-video-chat-safety.html']){
    const html=read(file).toLowerCase();
    assert.match(html,/18\+|18 and over/);
    assert.match(html,/unmoderated|moderation is not active/);
    assert.match(html,/report/);
  }
});
