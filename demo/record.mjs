import { chromium, selectors } from 'playwright';
selectors.setTestIdAttribute('data-test-id');
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
const B = 'http://localhost:5678', PKG = '@didit-protocol/n8n-nodes-didit', KEY = process.env.DIDIT_SANDBOX_KEY || '';
const clean = (s) => (KEY ? String(s).split(KEY).join('***') : String(s));
const browser = await chromium.launch({ headless: false, args: ['--window-size=1600,900', '--window-position=0,0', '--force-device-scale-factor=1'] });
const ctx = await browser.newContext({ viewport: null });
const p = await ctx.newPage(); p.setDefaultTimeout(10000);
const pause = (ms) => p.waitForTimeout(ms);
let n = 0, failed = 0;
async function save(id) {
  await p.screenshot({ path: `out/${id}.png` }).catch(() => {});
  const aria = await p.locator('body').ariaSnapshot().catch((e) => String(e.message));
  const ids = await p.evaluate(() => [...document.querySelectorAll('[data-test-id]')].filter((e) => e.offsetParent).map((e) => e.dataset.testId + ' | ' + (e.innerText || '').replace(/\s+/g, ' ').slice(0, 90)).join('\n')).catch(() => '');
  fs.writeFileSync(`out/${id}.txt`, clean(p.url() + '\n' + aria + '\n=====\n' + ids));
}
async function step(name, fn) {
  n += 1; const id = String(n).padStart(2, '0') + '-' + name;
  try { await fn(); console.log('ok', id); } catch (e) { failed += 1; console.log('FAIL', id, clean(String(e.message).split('\n').slice(0, 1))); }
  await save(id);
}
// First-time setup of the throwaway instance, before the recording starts.
await p.goto(B + '/setup'); await pause(4000);
const status = await p.evaluate(async (password) => (await fetch('/rest/owner/setup', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'browser-id': localStorage.getItem('n8n-browserId') || '' },
  body: JSON.stringify({ email: 'demo@example.com', firstName: 'Didit', lastName: 'Demo', password, agree: false }) })).status, 'Aa1' + randomBytes(12).toString('hex'));
console.log('after setup call', status);
await p.goto(B + '/home/workflows'); await pause(5000); await save('00-home'); console.log('after home', p.url());
const cred = await p.evaluate(async () => { const r = await fetch('/rest/credentials', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'browser-id': localStorage.getItem('n8n-browserId') || '' }, body: JSON.stringify({ name: 'Local AI model', type: 'ollamaApi', data: { baseUrl: 'http://127.0.0.1:11434' } }) }); return r.status; });
console.log('after model credential', cred);
const ff = spawn('ffmpeg', ['-y', '-f', 'x11grab', '-framerate', '20', '-video_size', '1600x900', '-i', ':99', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', 'out/demo.mp4'], { stdio: ['pipe', 'ignore', 'ignore'] });
const search = async (text) => { await p.getByTestId('node-creator-search-bar').waitFor(); await pause(900); await p.getByTestId('node-creator-search-bar').locator('input').or(p.locator('input[data-test-id=node-creator-search-bar]')).first().click(); await p.keyboard.type(text, { delay: 65 }); };
const dlg = () => p.getByRole('dialog').last();
await step('community-page', async () => { await p.goto(B + '/settings/community-nodes'); await pause(3000); });
await step('install-dialog', async () => { await p.getByRole('button', { name: /install/i }).first().click(); await pause(1200);
  await dlg().getByRole('textbox').first().pressSequentially(PKG, { delay: 40 }); await dlg().locator('label:has(input[type=checkbox]), [role=checkbox], input[type=checkbox]').first().click({ force: true }); await pause(800); });
await step('installed', async () => { await dlg().getByRole('button', { name: /^install/i }).click(); await p.getByRole('dialog').first().waitFor({ state: 'hidden', timeout: 120000 }); await pause(3000); });
await step('new-workflow', async () => { await p.goto(B + '/workflow/new'); await pause(4000); });
await step('add-trigger', async () => { await p.getByTestId('canvas-add-button').locator('button').first().click(); await search('manual'); await pause(1500); });
await step('trigger-added', async () => { await p.getByText(/trigger manually|manual trigger/i).first().click(); await pause(2000); });
const note = p.getByRole('button', { name: 'Got it' });
const plus = async () => { if (await note.isVisible().catch(() => false)) { await note.click(); await pause(500); } const h = p.getByTestId('canvas-handle-plus'); if (await h.count()) await h.last().click({ force: true }); else await p.getByRole('button', { name: 'Open nodes panel' }).click(); await pause(1500); };
const addDidit = async (action) => { await plus(); await p.keyboard.type('Didit', { delay: 80 }); await pause(2000); await save(`x-${n}-results`); await p.keyboard.press('Enter'); await pause(2000); await save(`x-${n}-actions`); const it = p.getByTestId('node-creator-item-name').filter({ hasText: action }).first(); await it.scrollIntoViewIfNeeded(); await pause(900); await it.click(); await pause(3500); };
const run = async (ms = 9000) => { await p.getByTestId('node-execute-button').last().click(); await p.mouse.move(400, 780); await pause(ms); };
const back = async () => { await pause(700); const x = p.getByTestId('ndv-close-button').last(); if (await x.isVisible().catch(() => false)) await x.click(); else await p.keyboard.press('Escape'); await pause(1500); };
const option = async (name, want) => { await p.getByTestId(`parameter-input-${name}`).last().click(); await pause(2500); await save(`x-${n}-${name}`);
  const all = p.locator('.el-select-dropdown__item:visible, [role=option]:visible'); const some = all.filter({ hasText: want }); await ((await some.count()) ? some : all).first().click(); await pause(1500); };
const fill = async (name, text) => { const f = p.getByTestId(`parameter-input-${name}`).last().locator('input, textarea, [contenteditable=true]').first(); await f.click(); await p.keyboard.type(text, { delay: 45 }); await pause(900); };
await step('didit-session', async () => { await addDidit(/Create a verification session/i); });
await step('credential-dialog', async () => { await p.getByRole('button', { name: /connect to didit/i }).click(); await pause(2500); });
await step('credential-filled', async () => { const w = p.getByTestId('parameter-input-apiKey').last(); fs.writeFileSync('out/x-key-field.txt', clean(await w.evaluate((e) => e.outerHTML))); const f = w.locator('input:visible, textarea:visible').first(); await f.click();
  // The recording is public: type the key only into a field that shows dots.
  const hidden = await f.evaluate((e) => e.type === 'password' || !['', 'none'].includes(getComputedStyle(e).webkitTextSecurity || ''));
  if (!hidden) throw new Error('the key field is not masked, key not typed'); await p.keyboard.type(KEY, { delay: 12 }); await pause(1200); });
await step('credential-saved', async () => { await dlg().getByRole('button', { name: 'Save' }).click(); await pause(3000); const x = dlg().getByRole('button', { name: 'Close' }); if (await p.getByTestId('credential-edit-dialog').isVisible().catch(() => false)) await x.click(); await pause(1000); });
// n8n closes the window after Save. Opening it again runs the credential test and shows its result.
await step('credential-tested', async () => { await p.getByTestId('credential-edit-button').last().click(); await p.getByTestId('credential-edit-dialog').getByText(/connection tested successfully/i).waitFor({ timeout: 20000 }); await pause(4000); });
await step('credential-closed', async () => { await dlg().getByRole('button', { name: 'Close' }).click(); await pause(1500); });
await step('session-workflow', async () => { await option('workflowId', /kyc|identity|account opening/i); });
await step('session-vendor', async () => { await fill('vendorData', 'customer-' + Date.now().toString().slice(-6)); });
await step('session-run', async () => { await run(10000); });
await step('back-to-canvas', back);
await step('aml', async () => { await addDidit(/Screen a person/i); });
await step('aml-name', async () => { await fill('fullName', 'Maria Example'); });
await step('aml-run', async () => { await run(10000); });
await step('back-to-canvas-2', back);
await step('agent-workflow', async () => { await p.goto(B + '/workflow/new'); await pause(3500); await p.getByTestId('canvas-add-button').locator('button').first().click(); await p.getByTestId('node-creator-search-bar').waitFor(); await pause(2000); await p.getByTestId('node-creator-item-name').filter({ hasText: /on chat message/i }).first().click(); await pause(2500); for (let k = 0; k < 2 && (await p.getByTestId('ndv').isVisible().catch(() => false)); k += 1) await back(); await p.getByTestId('canvas-node').filter({ hasText: /chat message/i }).first().waitFor(); });
await step('agent-node', async () => { await plus(); await p.keyboard.type('AI Agent', { delay: 70 }); await pause(1800); await p.getByTestId('node-creator-item-name').filter({ hasText: /^\s*AI Agent\s*$/ }).first().click(); await pause(3000); });
await step('agent-model', async () => { await p.getByTestId('add-subnode-ai_languageModel-0').click(); await pause(1500); await p.keyboard.type('Ollama', { delay: 70 }); await pause(1500); await p.getByTestId('node-creator-item-name').filter({ hasText: /Ollama Chat Model/i }).first().click(); await pause(4000); });
await step('agent-model-pick', async () => { await option('model', /qwen/i); });
await step('agent-settings-closed', async () => { for (let k = 0; k < 3 && (await p.getByTestId('ndv').isVisible().catch(() => false)); k += 1) await back(); });
await step('agent-tool-list', async () => { await p.getByTestId('canvas-node-input-handle').filter({ hasText: 'Tool' }).getByTestId('canvas-handle-plus').click(); await pause(1500); await p.keyboard.type('Didit', { delay: 70 }); await pause(2000); });
await step('agent-tool', async () => { await p.getByTestId('node-creator-item-name').filter({ hasText: /Didit Tool/i }).first().click(); await pause(3500); });
await step('agent-tool-resource', async () => { await option('resource', /AML Screening/i); });
await step('agent-tool-name', async () => { await p.getByTestId('parameter-input-fullName').last().hover(); await pause(800); await p.getByTestId('from-ai-override-button').last().click(); await p.getByTestId('node-parameters').last().getByText(/defined by agent/i).waitFor(); await pause(2500); });
await step('agent-canvas', async () => { await back(); if (await p.getByTestId('ndv').isVisible().catch(() => false)) await back(); await p.getByRole('button', { name: 'Zoom to Fit' }).click().catch(() => {}); await pause(1500); });
await step('agent-chat', async () => { await p.getByRole('button', { name: 'Open chat' }).last().click(); await pause(1800); await p.keyboard.type('Screen the person Maria Example with Didit and tell me the result.', { delay: 40 }); await pause(700); await p.keyboard.press('Enter');
  for (let k = 0; k < 20; k += 1) { await pause(5000); if (k > 1 && !(await p.getByRole('button', { name: /stop/i }).first().isVisible().catch(() => false))) break; } await pause(3000); const said = clean(await p.getByTestId('canvas-chat').innerText()); console.log('chat:', said.replace(/\s+/g, ' ').slice(-600));
  if (!/approved/i.test(said)) throw new Error('the agent did not report the screening result');
  await p.getByTestId('canvas-chat').getByText(/approved/i).last().scrollIntoViewIfNeeded(); await pause(6000); });
ff.stdin.write('q'); await new Promise((r) => ff.on('close', r)); await browser.close();
console.log('done, key present:', KEY.length > 0, 'failed steps:', failed); process.exitCode = failed ? 1 : 0;
