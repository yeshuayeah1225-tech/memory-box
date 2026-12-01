import assert from 'node:assert/strict';

const pages = 'https://yeshuayeah1225-tech.github.io';
const worker = 'https://yeshuayeah-memory-box.yeshuayeah1225.workers.dev';
const checks = [
  [pages + '/memory-box/', '市集記憶所'],
  [pages + '/memory-box/privacy.html', '隱私權與分享說明'],
  [pages + '/memory-box/oauth-privacy.html', 'Limited Use'],
  [pages + '/memory-box/terms.html', 'privacy.html'],
  [pages + '/prayer-box/', '心事寄放所'],
  [pages + '/prayer-box/privacy.html', '隱私權與分享說明'],
];
const options = () => ({ signal: AbortSignal.timeout(15000) });

await Promise.all(checks.map(async ([url, expected]) => {
  const response = await fetch(url, options());
  assert.equal(response.status, 200, url);
  assert.ok((await response.text()).includes(expected), url);
  console.log('PASS', url);
}));

const response = await fetch(worker + '/api/v1/event', {
  ...options(), headers: { Origin: pages },
});
assert.equal(response.status, 200);
assert.equal(response.headers.get('access-control-allow-origin'), pages);
const { version, event } = await response.json();
assert.equal(event.timezone, 'Asia/Taipei');
assert.deepEqual(event.days, ['2026-12-12', '2026-12-13']);
assert.equal(typeof event.uploadsEnabled, 'boolean');
console.log('PASS Worker', version, 'uploadsEnabled='+event.uploadsEnabled);
