import { expect, test } from '@playwright/test';

const event = { timezone: 'Asia/Taipei', days: ['2026-12-12', '2026-12-13'] };
const limits = { photoBytes: 20 << 20, videoBytes: 300 * 1048576, batchBytes: 500 * 1048576, files: 20, chunkBytes: 8 << 20 };

async function intercept(page, handler) {
  await page.route('https://**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'challenges.cloudflare.com') {
      return route.fulfill({ contentType: 'text/javascript', body: 'window.turnstile = { render: (_, opts) => { opts.callback("mock-token"); return 1; }, reset: () => {} };' });
    }
    if (url.hostname.endsWith('.workers.dev')) return handler(route, url.pathname.slice('/api/v1/'.length));
    if (route.request().resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' });
    }
    return route.abort();
  });
}

for (const width of [320, 360, 390, 430, 768, 1024, 1440, 1920]) {
  test(`guest layout at ${width}px`, async ({ page }, info) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await intercept(page, route => route.fulfill({ json: { event: { ...event, uploadsEnabled: false }, limits } }));
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('#day')).toBeDisabled();
    await expect(page.locator('#status')).toContainText('尚未開放');
    const metrics = await page.locator('main').evaluate(main => {
      const rect = main.getBoundingClientRect();
      return { center: Math.abs(rect.left - (innerWidth - rect.right)), overflow: document.documentElement.scrollWidth - innerWidth };
    });
    expect(metrics.center).toBeLessThanOrEqual(2);
    expect(metrics.overflow).toBeLessThanOrEqual(1);
    await expect(page.locator('footer img')).toHaveCSS('width', '40px');
    await expect(page.locator('footer a')).toHaveAttribute('href', 'privacy.html');
    expect(errors).toEqual([]);
    await page.screenshot({ path: info.outputPath('layout.png'), fullPage: true });
  });
}

test('official policy and legacy redirect work', async ({ page }) => {
  await intercept(page, route => route.abort());
  await page.goto('/oauth-privacy.html');
  await expect(page.locator('main')).toContainText('Limited Use');
  await page.goto('/terms.html');
  await expect(page).toHaveURL(/privacy\.html$/);
  await expect(page.getByRole('heading', { name: '隱私權與分享說明' })).toBeVisible();
  await expect(page.getByText('官方帳號授權', { exact: true })).toBeVisible();
  await expect(page.locator('main')).toContainText('Limited Use');
  await page.locator('.back').click();
  await expect(page).toHaveURL(/index\.html$/);
});

for (const inlineFiles of [false, true]) test(`keeps selection after interrupted upload and resumes the same batch (${inlineFiles ? 'inline' : 'legacy'} file list)`, async ({ page }) => {
  const items = [
    { id: 'photo-1', original_name: 'renew-1.jpg', mime_type: 'image/jpeg', size_bytes: 3 },
    { id: 'video-2', original_name: 'renew-2.mp4', mime_type: 'video/mp4', size_bytes: 3 },
  ];
  let batches = 0, failed = false;
  const statusRequests = [];
  let listRequests = 0;
  const completed = new Set();
  let releaseBatch;
  const batchGate = new Promise(resolve => { releaseBatch = resolve; });
  await intercept(page, async (route, action) => {
    const send = json => route.fulfill({ json });
    const id = route.request().headers()['x-file-id'];
    switch (action) {
      case 'event': return send({ event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' });
      case 'batches': batches++; await batchGate; return send({ batch: { id: 'batch' }, credential: 'mock', ...(inlineFiles ? { files: items } : {}) });
      case 'uploads/list': listRequests++; return send({ files: items });
      case 'uploads/init':
        if (completed.has(id)) return send({ done: true });
        return send(id === 'video-2' && !failed ? { session: 'mock', offset: 0 } : { session: 'mock' });
      case 'uploads/status':
        statusRequests.push(id);
        return send({ offset: 0 });
      case 'uploads/chunk':
        if (id === 'video-2' && !failed) {
          failed = true;
          return route.abort();
        }
        completed.add(id);
        return send({ done: true, offset: 3 });
      default: return route.abort();
    }
  });
  await page.goto('/');
  await page.locator('#day').selectOption('2026-12-13');
  await page.locator('#files').setInputFiles(items.map(item => ({
    name: item.original_name, mimeType: item.mime_type, buffer: Buffer.from([255, 216, 255]),
  })));
  await expect(page.locator('#go')).toBeDisabled();
  await page.locator('#agree').check();
  await page.locator('#go').click();
  try {
    await expect(page.locator('#status')).toContainText("上傳中，建議停留在此頁，暫時不要切換 App、鎖定螢幕或重新整理。");
    await expect(page.locator('#day')).toBeDisabled();
    await expect(page.locator('#go')).toBeDisabled();
    await expect(page.locator('#items button')).toHaveCount(0);
    const marketLink = page.locator('a[href*="renew-2026"]').first();
    await marketLink.click();
    await expect(page.locator('#errorCard')).toBeVisible();
    await expect(page.getByRole('dialog', { name: /小怪物遇到/ })).toContainText('這批還沒傳完');
    await page.evaluate(() => {
      window.showError('這批還沒傳完');
      window.showError('這批還沒傳完');
    });
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.locator('#dismissError').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  } finally {
    releaseBatch();
  }
  await expect(page.locator('#errorCard')).toBeVisible();
  await expect(page.locator('#items li')).toHaveCount(2);
  await expect(page.locator('#progress')).toHaveJSProperty('value', 50);
  await page.locator('#dismissError').click();
  await page.locator('#go').click();
  await expect(page.locator('#success')).toBeVisible();
  await page.evaluate(() => window.showError('late verification notice'));
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(page.locator('#errorCard')).not.toBeVisible();
  await page.locator('#again').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#success')).not.toBeVisible();
  await expect(page.locator('#day')).toBeEnabled();
  await expect(page.locator('#agree')).not.toBeChecked();
  expect(batches).toBe(1);
  expect(completed.size).toBe(2);
  expect(statusRequests).toEqual(['photo-1', 'video-2']);
  expect(listRequests).toBe(inlineFiles ? 0 : 1);
});

test('back to top stays inside the white container at the footer', async ({ page }) => {
  await intercept(page, route => route.fulfill({ json: { event: { ...event, uploadsEnabled: false }, limits } }));
  await page.setViewportSize({ width: 390, height: 300 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const top = page.locator('#top');
  await expect(top).toBeVisible();
  const button = await top.boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(button.x).toBeGreaterThanOrEqual(main.x);
  expect(button.x + button.width).toBeLessThanOrEqual(main.x + main.width);
  expect(button.y + button.height).toBeLessThanOrEqual(main.y + main.height + 1);
  await top.click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('capacity preview disables uploads without calling the API', async ({ page }, info) => {
  let calls = 0;
  await intercept(page, route => { calls++; return route.abort(); });
  await page.goto('/#preview-capacity-full');
  await expect(page.locator('#status')).toHaveText('暫停收件預覽 · 不會送出檔案');
  await expect(page.locator('#errorCard')).toContainText('目前暫停收件');
  await expect(page.locator('#files')).toBeDisabled();
  await expect(page.locator('#go')).toBeDisabled();
  expect(calls).toBe(0);
  await page.locator('#errorCard').screenshot({ path: info.outputPath('capacity-full.png') });
});

test('rejects extra selection and displays a quota rejection without losing files', async ({ page }, info) => {
  await intercept(page, (route, action) => action === 'event'
    ? route.fulfill({ json: { event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' } })
    : route.fulfill({ status: 409, json: { error: 'QUOTA_LIMIT' } }));
  await page.goto('/');
  const photo = index => ({ name: `fixture-${index}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from([255,216,255]) });
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles(Array.from({ length: 20 }, (_, index) => photo(index)));
  await page.locator('#files').setInputFiles(photo(20));
  await expect(page.locator('#errorCard')).toContainText('一次最多 20');
  await expect(page.locator('#items li')).toHaveCount(20);
  await page.locator('#errorCard').screenshot({ path: info.outputPath('selection-limit.png') });
  await page.locator('#dismissError').click();
  await page.locator('#agree').check();
  await page.locator('#go').click();
  await expect(page.locator('#errorCard')).toContainText('目前暫停收件');
  await expect(page.locator('#items li')).toHaveCount(20);
  await page.locator('#errorCard').screenshot({ path: info.outputPath('quota-rejection.png') });
});

test('adds valid files from later picks and keeps the earlier selection', async ({ page }, info) => {
  await intercept(page, route => route.fulfill({ json: { event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' } }));
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  const jpg = (name) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.from([255,216,255]) });
  await page.locator('#files').setInputFiles(jpg('first.jpg'));
  await page.locator('#files').setInputFiles([
    jpg('next.jpg'),
    { name: 'unsupported.txt', mimeType: 'text/plain', buffer: Buffer.from('x') },
  ]);
  await expect(page.locator('#status')).toContainText('新增 1 個，目前共 2 個');
  await expect(page.locator('#items li')).toHaveCount(2);
  await expect(page.locator('#errorCard')).toContainText('unsupported.txt');
  await page.locator('#errorCard').screenshot({ path: info.outputPath('partial-selection.png') });
});

test('enforces per-file and batch size without losing accepted files', async ({ page }) => {
  const smallLimits = { ...limits, photoBytes: 5, videoBytes: 8, batchBytes: 8 };
  await intercept(page, route => route.fulfill({ json: { event: { ...event, uploadsEnabled: true }, limits: smallLimits, turnstileSiteKey: 'mock' } }));
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles([
    { name:'kept.jpg', mimeType:'image/jpeg', buffer:Buffer.alloc(5) },
    { name:'too-large.jpg', mimeType:'image/jpeg', buffer:Buffer.alloc(6) },
    { name:'over-batch.mp4', mimeType:'video/mp4', buffer:Buffer.alloc(4) },
  ]);
  await expect(page.locator('#errorCard')).toContainText('too-large.jpg');
  await expect(page.locator('#errorCard')).toContainText('整批容量超過限制');
  await page.locator('#dismissError').click();
  await expect(page.locator('#items li')).toHaveCount(1);
  await expect(page.locator('#items')).toContainText('kept.jpg');
});


test('keeps the selected photo and shows a single dialog when uploads are rate limited', async ({ page }, info) => {
  await intercept(page, (route, action) => action === 'event'
    ? route.fulfill({ json: { event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' } })
    : route.fulfill({ status: 429, json: { error: 'UPLOAD_RATE_LIMITED' } }));
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles({
    name: 'renew.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255, 216, 255]),
  });
  await page.locator('#agree').check();
  await page.locator('#go').click();
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(page.locator('#errorCard')).toContainText('你選好的檔案還在');
  await page.locator('#errorCard').screenshot({ path: info.outputPath('upload-rate-limit.png') });
  await page.locator('#dismissError').click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.locator('#items li')).toHaveCount(1);
});

test('rotates waiting text without advancing progress and centers success after scrolling', async ({ page }, info) => {
  const photo = { id: 'photo', original_name: 'renew.jpg', mime_type: 'image/jpeg', size_bytes: 3 };
  let releaseUpload;
  const uploadGate = new Promise(resolve => { releaseUpload = resolve; });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await intercept(page, async (route, action) => {
    const send = json => route.fulfill({ json });
    switch (action) {
      case 'event': return send({ event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' });
      case 'batches': return send({ batch: { id: 'batch' }, credential: 'mock', files: [photo] });
      case 'uploads/init': return send({ session: 'mock', offset: 0 });
      case 'uploads/chunk': await uploadGate; return send({ done: true, offset: 3 });
      default: return route.abort();
    }
  });
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles({
    name: photo.original_name, mimeType: photo.mime_type, buffer: Buffer.from([255, 216, 255]),
  });
  await page.locator('#agree').check();
  await page.locator('#go').click();
  try {
    await expect(page.locator('#waitingNote')).toContainText('正在處理第 1 / 1 個檔案');
    await expect(page.locator('#progressBox strong')).toContainText('小怪物們正在努力搬運');
    await page.clock.fastForward(8100);
    await expect(page.locator('#progressBox strong')).toContainText('一點一滴');
    await expect(page.locator('#waitingNote')).toContainText('已完成 0 / 1 個');
    await expect(page.locator('#progress')).toHaveJSProperty('value', 0);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await page.screenshot({ path: info.outputPath('upload-waiting.png') });
  } finally {
    releaseUpload();
  }
  const dialog = page.locator('#success');
  await expect(dialog).toBeVisible();
  const position = await dialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return { centerError: Math.abs(bounds.top + bounds.height / 2 - innerHeight / 2), scrollY };
  });
  expect(position.centerError).toBeLessThanOrEqual(3);
  expect(position.scrollY).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath('scrolled-upload-success.png') });
  await page.locator('#again').click();
  await expect(page.locator('#day')).toBeEnabled();
});

test('HTTP 503 shows a centered error and resumes at the confirmed offset', async ({ page }, info) => {
  const photo = { id: 'photo-503', original_name: 'renew.jpg', mime_type: 'image/jpeg', size_bytes: 6 };
  let releaseFailure;
  const failureGate = new Promise(resolve => { releaseFailure = resolve; });
  let batchCalls = 0;
  let statusCalls = 0;
  const offsets = [];
  await page.setViewportSize({ width: 390, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await intercept(page, async (route, action) => {
    const send = json => route.fulfill({ json });
    switch (action) {
      case 'event': return send({ event: { ...event, uploadsEnabled: true }, limits: { ...limits, chunkBytes: 3 }, turnstileSiteKey: 'mock' });
      case 'batches': batchCalls++; return send({ batch: { id: 'batch-503' }, credential: 'mock', files: [photo] });
      case 'uploads/init': return send({ session: 'mock', ...(offsets.length === 0 ? { offset: 0 } : {}) });
      case 'uploads/status': statusCalls++; return send({ offset: 3 });
      case 'uploads/chunk': {
        const headers = route.request().headers();
        offsets.push(headers['x-upload-offset']);
        if (offsets.length === 1) return send({ done: false, offset: 3 });
        if (offsets.length === 2) {
          await failureGate;
          return route.fulfill({ status: 503, json: { error: 'TEMPORARY_UNAVAILABLE' } });
        }
        return send({ done: true, offset: 6 });
      }
      default: return route.abort();
    }
  });
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles({
    name: photo.original_name, mimeType: photo.mime_type, buffer: Buffer.from([255, 216, 255, 0, 0, 0]),
  });
  await page.locator('#agree').check();
  await page.locator('#go').click();
  try {
    await expect(page.locator('#progress')).toHaveJSProperty('value', 50);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  } finally {
    releaseFailure();
  }
  const error = page.locator('#errorCard');
  await expect(error).toContainText('繼續上傳');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  const position = await error.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return { centerError: Math.abs(bounds.top + bounds.height / 2 - innerHeight / 2), scrollY };
  });
  expect(position.centerError).toBeLessThanOrEqual(3);
  expect(position.scrollY).toBeGreaterThan(0);
  await expect(page.locator('#items li')).toHaveCount(1);
  await expect(page.locator('#progress')).toHaveJSProperty('value', 50);
  await error.screenshot({ path: info.outputPath('upload-503-mobile.png') });
  await page.locator('#dismissError').click();
  await page.locator('#go').click();
  await expect(page.locator('#success')).toBeVisible();
  expect(batchCalls).toBe(1);
  expect(statusCalls).toBe(1);
  expect(offsets).toEqual(['0', '3', '3']);
});

test('shows that collection closed after the guest selected a file', async ({ page }, info) => {
  let uploadCalls = 0;
  await intercept(page, (route, action) => {
    if (action === 'event') {
      return route.fulfill({ json: { event: { ...event, uploadsEnabled: true }, limits, turnstileSiteKey: 'mock' } });
    }
    if (action === 'batches') {
      return route.fulfill({ status: 409, json: { error: 'UPLOADS_CLOSED' } });
    }
    uploadCalls++;
    return route.abort();
  });
  await page.goto('/');
  await expect(page.locator('#day')).toBeEnabled();
  await page.locator('#files').setInputFiles({
    name: 'renew.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255, 216, 255]),
  });
  await page.locator('#agree').check();
  await page.locator('#go').click();
  const error = page.locator('#errorCard');
  await expect(error).toContainText('市集目前未開放收件');
  await expect(page.locator('#items li')).toHaveCount(1);
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  expect(uploadCalls).toBe(0);
  await error.screenshot({ path: info.outputPath('collection-closed-after-selection.png') });
});
