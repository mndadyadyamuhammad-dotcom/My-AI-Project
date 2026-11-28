// End-to-end API test for Abumusa AI.
// Boots the real server in demo mode (no external services, no Gemini calls) and
// exercises signup, quota limits, generation, media streaming, history, profile,
// admin management and guest limits. Fails loudly if behaviour regresses.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3100 + Math.floor(Math.random() * 800);
const base = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abumusa-smoke-'));

const env = {
  ...process.env,
  PORT: String(PORT),
  NODE_ENV: 'test',
  DATA_DIR: dataDir,
  SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
  VEO_DEMO_MODE: 'true',
  DEFAULT_HOURLY_LIMIT: '3',
  GUEST_HOURLY_LIMIT: '3'
};
for (const key of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'ADMIN_EMAILS']) {
  delete env[key];
}

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: process.cwd(),
  env,
  stdio: ['ignore', 'pipe', 'pipe']
});

let serverLog = '';
server.stdout.on('data', (chunk) => {
  serverLog += chunk;
});
server.stderr.on('data', (chunk) => {
  serverLog += chunk;
});

function makeClient() {
  const jar = new Map();
  async function call(pathname, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (jar.size) headers.Cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(base + pathname, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    for (const raw of response.headers.getSetCookie?.() ?? []) {
      const [pair] = raw.split(';');
      const index = pair.indexOf('=');
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (!value || /expires=thu, 01 jan 1970/i.test(raw)) jar.delete(name);
      else jar.set(name, value);
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: response.status, data, headers: response.headers };
  }
  return { call, jar };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/config`);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error(`Server did not become ready.\n${serverLog}`);
}

async function pollUntilReady(client, id, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { data } = await client.call(`/api/generations/${id}`);
    const generation = data?.generation;
    if (generation?.status === 'ready' || generation?.status === 'failed') return generation;
    await sleep(500);
  }
  throw new Error('Generation did not finish in time');
}

const passed = [];
function ok(name) {
  passed.push(name);
  console.log(`  ✓ ${name}`);
}

try {
  await waitForServer();
  console.log('\nAbumusa AI — end-to-end API test\n');

  // 1. Public configuration
  const guest = makeClient();
  const config = await guest.call('/api/config');
  assert.equal(config.status, 200, 'config should be reachable');
  assert.deepEqual(config.data.durations, [4, 6, 8], 'durations must be 4, 6 and 8 seconds');
  assert.equal(config.data.generationConfigured, true, 'demo mode counts as configured');
  assert.ok(config.data.model.includes('veo-3.1'), 'model should be a Veo 3.1 model');
  assert.ok(!JSON.stringify(config.data).includes('GEMINI_API_KEY='), 'no secrets in public config');
  ok('public config exposes durations, model and no secrets');

  // 2. Guests are capped at three generations per hour
  const guestQuota = await guest.call('/api/auth/me');
  assert.equal(guestQuota.data.quota.limit, 3, 'guest limit is three per hour');
  for (let index = 0; index < 3; index += 1) {
    const created = await guest.call('/api/generate', { method: 'POST', body: { prompt: `Guest scene ${index}`, duration: 4 } });
    assert.equal(created.status, 201, `guest generation ${index + 1} should be accepted`);
  }
  const guestBlocked = await guest.call('/api/generate', { method: 'POST', body: { prompt: 'Fourth guest scene', duration: 4 } });
  assert.equal(guestBlocked.status, 429, 'fourth guest generation is rejected');
  assert.equal(guestBlocked.data.error.code, 'rate_limited');
  assert.ok(guestBlocked.data.error.details.quota.resetAt, 'rate limit explains when it resets');
  ok('guest limit of three generations per hour is enforced');

  // 3. First account becomes administrator
  const user = makeClient();
  const signup = await user.call('/api/auth/signup', {
    method: 'POST',
    body: { email: 'amina@example.com', password: 'Abumusa!2026', displayName: 'Amina Yusuf' }
  });
  assert.equal(signup.status, 201, `signup failed: ${JSON.stringify(signup.data)}`);
  assert.equal(signup.data.user.email, 'amina@example.com');
  assert.equal(signup.data.user.role, 'admin', 'first account is the administrator');
  assert.equal(signup.data.quota.limit, 3);
  assert.ok(user.jar.size >= 1, 'session cookie issued');
  ok('signup creates an account and the first user is administrator');

  // 4. Validation and generation
  const shortPrompt = await user.call('/api/generate', { method: 'POST', body: { prompt: 'hi', duration: 4 } });
  assert.equal(shortPrompt.status, 400);
  assert.equal(shortPrompt.data.error.code, 'prompt_too_short');

  const badDuration = await user.call('/api/generate', { method: 'POST', body: { prompt: 'A long enough prompt here', duration: 5 } });
  assert.equal(badDuration.status, 400);
  assert.equal(badDuration.data.error.code, 'invalid_duration');

  const durations = [4, 6, 8];
  const created = [];
  for (const duration of durations) {
    const response = await user.call('/api/generate', {
      method: 'POST',
      body: { prompt: `Cinematic golden eagle over the mountains, ${duration} second shot`, duration }
    });
    assert.equal(response.status, 201, `generate ${duration}s failed: ${JSON.stringify(response.data)}`);
    assert.ok(response.data.generation.id, 'generation id returned');
    created.push(response.data.generation);
  }
  assert.deepEqual(created.map((item) => item.duration), durations);
  ok('prompt validation and 4/6/8 second generation requests work');

  // 5. Status tracking and playback
  const ready = await pollUntilReady(user, created[0].id);
  assert.equal(ready.status, 'ready', `expected ready, saw ${ready.status} ${ready.error || ''}`);
  assert.ok(ready.playbackUrl, 'ready generation exposes a playback URL');

  const media = await user.call(ready.playbackUrl);
  assert.equal(media.status, 200, 'media endpoint streams the video');
  assert.match(media.headers.get('content-type') || '', /video\/mp4/);
  ok('generation status tracking reaches ready and the video streams');

  // 6. History, ownership and deletion
  const history = await user.call('/api/generations?limit=100');
  assert.equal(history.status, 200);
  assert.equal(history.data.generations.length, 3, 'history lists the three videos');
  assert.ok(history.data.generations.every((item) => item.prompt.includes('golden eagle')));

  const foreign = await guest.call(`/api/generations/${created[0].id}`);
  assert.equal(foreign.status, 404, 'other visitors cannot read a generation');
  ok('history is scoped to the owner');

  // 7. Profile update
  const profile = await user.call('/api/auth/profile', { method: 'PATCH', body: { displayName: 'Amina Y.' } });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.user.displayName, 'Amina Y.');
  ok('profile name updates');

  // 8. Admin dashboard and per-user limits
  const overview = await user.call('/api/admin/overview');
  assert.equal(overview.status, 200, `admin overview failed: ${JSON.stringify(overview.data)}`);
  assert.equal(overview.data.stats.users, 1, 'one registered account');
  assert.equal(overview.data.users.length, 1);
  assert.equal(overview.data.users[0].totalVideos, 3, 'admin sees per-user usage');
  assert.equal(overview.data.settings.defaultHourlyLimit, 3);
  assert.ok(Array.isArray(overview.data.activity) && overview.data.activity.length >= 3, 'activity feed populated');
  ok('admin dashboard reports users, usage and settings');

  const guestOverview = await guest.call('/api/admin/overview');
  assert.equal(guestOverview.status, 401, 'guests cannot open the admin dashboard');
  ok('admin routes reject non-administrators');

  const limitUpdate = await user.call(`/api/admin/users/${overview.data.users[0].id}`, {
    method: 'PATCH',
    body: { hourlyLimit: 5 }
  });
  assert.equal(limitUpdate.status, 200, `limit update failed: ${JSON.stringify(limitUpdate.data)}`);
  const raised = await user.call('/api/auth/quota');
  assert.equal(raised.data.quota.limit, 5, 'admin raised the hourly limit');
  assert.equal(raised.data.quota.used, 3);
  ok('administrator can change a user hourly limit');

  const selfBlock = await user.call(`/api/admin/users/${overview.data.users[0].id}`, {
    method: 'PATCH',
    body: { isBlocked: true }
  });
  assert.equal(selfBlock.status, 400, 'administrators cannot suspend themselves');
  assert.equal(selfBlock.data.error.code, 'cannot_block_self');

  const member = makeClient();
  const memberSignup = await member.call('/api/auth/signup', {
    method: 'POST',
    body: { email: 'musa@example.com', password: 'Abumusa!2026', displayName: 'Musa' }
  });
  assert.equal(memberSignup.status, 201);
  assert.equal(memberSignup.data.user.role, 'user', 'later accounts are regular users');

  const withMember = await user.call('/api/admin/overview');
  const memberRow = withMember.data.users.find((item) => item.email === 'musa@example.com');
  assert.ok(memberRow, 'new account appears in the admin dashboard');
  assert.equal(withMember.data.stats.users, 2);

  const block = await user.call(`/api/admin/users/${memberRow.id}`, {
    method: 'PATCH',
    body: { isBlocked: true }
  });
  assert.equal(block.status, 200, `block failed: ${JSON.stringify(block.data)}`);
  const blocked = await member.call('/api/generate', { method: 'POST', body: { prompt: 'Blocked account attempt', duration: 4 } });
  assert.equal(blocked.status, 403, 'blocked accounts cannot generate');
  assert.equal(blocked.data.error.code, 'account_blocked');
  const unblock = await user.call(`/api/admin/users/${memberRow.id}`, { method: 'PATCH', body: { isBlocked: false } });
  assert.equal(unblock.status, 200);
  const unblocked = await member.call('/api/generate', { method: 'POST', body: { prompt: 'Unblocked account attempt', duration: 4 } });
  assert.equal(unblocked.status, 201, 'unblocked account can generate again');
  ok('administrator can block and unblock accounts, and cannot block themselves');

  // 9. Delete
  const removed = await user.call(`/api/generations/${created[2].id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  const afterDelete = await user.call('/api/generations');
  assert.equal(afterDelete.data.generations.length, 2, 'deleted video is gone from history');
  ok('videos can be deleted');

  // 10. Logout
  const logout = await user.call('/api/auth/logout', { method: 'POST' });
  assert.equal(logout.status, 200);
  const afterLogout = await user.call('/api/auth/me');
  assert.equal(afterLogout.data.user, null, 'session cleared after logout');
  ok('logout clears the session');

  // 11. Client shell is served
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200, 'app shell is served');
  const html = await page.text();
  assert.match(html, /Abumusa AI/);
  ok('built client is served by the server');

  console.log(`\n${passed.length} checks passed\n`);
} catch (error) {
  console.error('\n✗ FAILED:', error.message);
  if (serverLog) console.error('\n--- server log ---\n' + serverLog.slice(-4000));
  process.exitCode = 1;
} finally {
  server.kill('SIGTERM');
  await sleep(200);
  fs.rmSync(dataDir, { recursive: true, force: true });
}
