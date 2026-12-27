import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultRuntimeConfig,
  exportRuntimeConfigBundle,
  getPublicRuntimeConfig,
  parseImportConfigBundle,
  sanitizeRuntimeConfig,
} from '../edge-functions/_lib/runtimeConfig.ts';
import {
  changeAdminPassword,
  createAdminSession,
  createConfigStore,
  getAdminAuthStatus,
  getRuntimeConfig,
  resetAdminMemoryStoreForTests,
  resetRuntimeConfig,
  saveRuntimeConfig,
  setupInitialAdminPassword,
  verifyAdminPassword,
  verifyAdminSession,
} from '../edge-functions/_lib/runtimeConfigStore.ts';
import { actionGuidance } from '../edge-functions/_lib/petChatPolicy.ts';
import { onRequestGet as statusGet } from '../edge-functions/api/admin/status.ts';
import { onRequestPost as setupPost } from '../edge-functions/api/admin/setup.ts';
import { onRequestPost as loginPost } from '../edge-functions/api/admin/login.ts';
import { onRequestGet as configGet, onRequestPut as configPut } from '../edge-functions/api/admin/config.ts';

function req(url: string, init?: RequestInit) {
  return new Request(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'fetch',
      ...(init?.headers ?? {}),
    },
  });
}

test('runtimeConfig sanitizer merges defaults, clamps bounds, and supports portable import/export', () => {
  const defaults = createDefaultRuntimeConfig();
  const sanitized = sanitizeRuntimeConfig({
    ai: {
      chatModels: ['bad model name!', 'gemini-2.5-flash', ''],
      dailyModel: 'not valid!',
      dailyThinking: 'ultra',
      chatReplyEnabled: false,
      petPersonaExtra: '  更简短一点  ',
    },
    pet: {
      minDailyBudgetCny: 20,
      maxDailyBudgetCny: 5, // clamped up to minDailyBudgetCny
      feedCostCoins: -10, // clamped to 1
      catalog: [
        { id: 'acc_bow', name: '新蝴蝶结', category: 'accessory', slot: 'neck', price: 288, enabled: false },
        { id: 'INVALID!', name: '跳过', category: 'accessory', slot: 'neck', price: 10 },
      ],
    },
    limits: {
      defaultAudCnyRate: 4.82567,
      maxVoiceSeconds: 9999,
    },
    copy: {
      guidance: { unsupported: '自定义拦截话术' },
      announcement: '维护通知',
    },
  }, defaults);

  assert.deepEqual(sanitized.ai.chatModels, ['gemini-2.5-flash']);
  assert.equal(sanitized.ai.dailyModel, defaults.ai.dailyModel);
  assert.equal(sanitized.ai.dailyThinking, defaults.ai.dailyThinking);
  assert.equal(sanitized.ai.chatReplyEnabled, false);
  assert.equal(sanitized.ai.petPersonaExtra, '更简短一点');
  assert.equal(sanitized.pet.minDailyBudgetCny, 20);
  assert.equal(sanitized.pet.maxDailyBudgetCny, 20);
  assert.equal(sanitized.pet.feedCostCoins, 1);
  assert.equal(sanitized.pet.catalog.length, 1);
  assert.equal(sanitized.pet.catalog[0].price, 288);
  assert.equal(sanitized.pet.catalog[0].enabled, false);
  assert.equal(sanitized.limits.defaultAudCnyRate, 4.8257);
  assert.equal(sanitized.limits.maxVoiceSeconds, 300);
  assert.equal(sanitized.copy.announcement, '维护通知');

  // Public config hides disabled catalog items and AI/admin internals.
  const pub = getPublicRuntimeConfig(sanitized);
  assert.equal(pub.pet.catalog.length, 0);
  assert.equal('ai' in pub, false);

  // Portable bundle roundtrip
  const bundle = exportRuntimeConfigBundle(sanitized);
  assert.equal(bundle.schema, 'daxi-runtime-config/v1');
  const imported = parseImportConfigBundle(bundle);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.deepEqual(imported.config.ai, sanitized.ai);
    assert.equal(imported.config.pet.catalog[0].name, '新蝴蝶结');
  }
  assert.equal(parseImportConfigBundle({ schema: 'wrong/v9', config: {} }).ok, false);
  assert.equal(actionGuidance('帮我转账', false, sanitized.copy.guidance), '自定义拦截话术');
});

test('admin auth supports atomic first-run claim, login, password change, session revocation, and env override', async () => {
  resetAdminMemoryStoreForTests();
  const store = createConfigStore({});

  const before = await getAdminAuthStatus({}, store);
  assert.equal(before.initialized, false);
  assert.equal(before.username, 'darcy');

  const claim1 = await setupInitialAdminPassword({}, '123456', store);
  assert.equal(claim1.ok, true);
  const claim2 = await setupInitialAdminPassword({}, '654321', store);
  assert.equal(claim2.ok, false);

  assert.equal(await verifyAdminPassword({}, '123456', store), true);
  assert.equal(await verifyAdminPassword({}, 'wrong-pass', store), false);

  const tokenA = await createAdminSession(store, 'darcy');
  const tokenB = await createAdminSession(store, 'darcy');
  const sessA = await verifyAdminSession({ request: req('http://localhost/api/admin/config', { headers: { Authorization: `Bearer ${tokenA}` } }), env: {} }, store);
  assert.ok(sessA);

  // Change password keeps tokenA valid and revokes tokenB.
  const changed = await changeAdminPassword({}, '123456', 'newpass88', sessA!.tokenHash, store);
  assert.equal(changed.ok, true);
  assert.equal(await verifyAdminPassword({}, '123456', store), false);
  assert.equal(await verifyAdminPassword({}, 'newpass88', store), true);
  const sessBAfter = await verifyAdminSession({ request: req('http://localhost/api/admin/config', { headers: { Authorization: `Bearer ${tokenB}` } }), env: {} }, store);
  assert.equal(sessBAfter, null);

  // Env ADMIN_PASSWORD overrides stored fallback hash.
  const env = { ADMIN_PASSWORD: 'env-override-password' };
  assert.equal(await verifyAdminPassword(env, 'env-override-password', store), true);
  assert.equal(await verifyAdminPassword(env, 'newpass88', store), false);
  const envChange = await changeAdminPassword(env, 'env-override-password', 'another-pass', sessA!.tokenHash, store);
  assert.equal(envChange.ok, false);

  // Saving and resetting config increments version and updates cache.
  const saved = await saveRuntimeConfig(store, { ai: { chatReplyEnabled: false } });
  assert.equal(saved.version, 1);
  assert.equal((await getRuntimeConfig({}, { store })).ai.chatReplyEnabled, false);
  const reset = await resetRuntimeConfig(store, 'ai');
  assert.equal(reset.version, 2);
  assert.equal(reset.ai.chatReplyEnabled, true);
});

test('admin API handlers protect config endpoints and redact secret values', async () => {
  resetAdminMemoryStoreForTests();
  const env = { GEMINI_API_KEY: 'AIza-secret-example-value' };

  const unauthConfig = await configGet({ request: req('http://localhost/api/admin/config'), env });
  assert.equal(unauthConfig.status, 401);

  const st0 = await (await statusGet({ request: req('http://localhost/api/admin/status'), env })).json() as {
    initialized: boolean;
    secretsConfigured?: unknown;
  };
  assert.equal(st0.initialized, false);
  assert.equal(st0.secretsConfigured, undefined);

  const setupRes = await setupPost({
    request: req('http://localhost/api/admin/setup', { method: 'POST', body: JSON.stringify({ password: 'initpass' }) }),
    env,
  });
  assert.equal(setupRes.status, 201);

  const loginRes = await loginPost({
    request: req('http://localhost/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'darcy', password: 'initpass' }) }),
    env,
  });
  assert.equal(loginRes.status, 200);
  const { token } = (await loginRes.json()) as { token: string };

  const st1Text = await (await statusGet({
    request: req('http://localhost/api/admin/status', { headers: { Authorization: `Bearer ${token}` } }),
    env,
  })).text();
  assert.equal(st1Text.includes('AIza-secret-example-value'), false);
  const st1 = JSON.parse(st1Text) as { authenticated: boolean; secretsConfigured: { geminiKey: boolean; petGeminiKey: boolean } };
  assert.equal(st1.authenticated, true);
  assert.equal(st1.secretsConfigured.geminiKey, true);
  assert.equal(st1.secretsConfigured.petGeminiKey, false);

  const putRes = await configPut({
    request: req('http://localhost/api/admin/config', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ config: { copy: { announcement: '测试公告' } } }),
    }),
    env,
  });
  assert.equal(putRes.status, 200);
  const putBody = (await putRes.json()) as { config: { copy: { announcement: string } } };
  assert.equal(putBody.config.copy.announcement, '测试公告');
});

test('pet placements keep exact built-in defaults untouched and roundtrip overrides cleanly', async () => {
  const {
    DEFAULT_ACCESSORY_PLACEMENTS,
    DEFAULT_BACKGROUND_PLACEMENT,
    DEFAULT_BACKGROUND_PLACEMENTS,
    DEFAULT_BED_DEPTH,
    DEFAULT_BED_DEPTHS,
    getDefaultPetPlacement,
    isSamePetPlacement,
  } = await import('../edge-functions/_lib/petPlacements.ts');

  // Verify every built-in coordinate matches original PetArtwork.tsx & PetRoom.css 1:1
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_santa_hat, {
    kind: 'accessory', x: 117, y: -42, width: 400, height: 243, rotate: 3, pivotX: 256, pivotY: 106,
  });
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_bow, {
    kind: 'accessory', x: 179, y: 318, width: 155, height: 118, rotate: -3, pivotX: 257, pivotY: 337,
  });
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_scarf, {
    kind: 'accessory', x: 79, y: 258, width: 352, height: 258, rotate: -2, pivotX: 258, pivotY: 330,
  });
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_glasses, {
    kind: 'accessory', x: 142, y: 168, width: 231, height: 97, rotate: -5, pivotX: 257, pivotY: 217,
  });
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_beret, {
    kind: 'accessory', x: 149, y: -20, width: 213, height: 135, rotate: 11, pivotX: 255, pivotY: 92,
  });
  assert.deepEqual(DEFAULT_ACCESSORY_PLACEMENTS.acc_crown, {
    kind: 'accessory', x: 168, y: -19, width: 178, height: 120, rotate: -9, pivotX: 257, pivotY: 85,
  });
  assert.deepEqual(DEFAULT_BACKGROUND_PLACEMENT, { kind: 'background', posX: 52, posY: 55 });
  assert.deepEqual(DEFAULT_BACKGROUND_PLACEMENTS.bg_snow, { kind: 'background', posX: 66, posY: 53 });
  assert.equal(DEFAULT_BED_DEPTH, 0.18);
  assert.equal(DEFAULT_BED_DEPTHS.bed_wicker, 0.17);
  assert.equal(isSamePetPlacement(
    getDefaultPetPlacement('acc_glasses', 'accessory'),
    DEFAULT_ACCESSORY_PLACEMENTS.acc_glasses,
  ), true);

  // Default config has zero overrides so existing positions never drift
  const defaults = createDefaultRuntimeConfig();
  assert.deepEqual(defaults.pet.placements, {});

  // Sanitizer clamps bounds, drops invalid IDs/kinds, and exposes overrides via public config + export bundle
  const sanitized = sanitizeRuntimeConfig({
    pet: {
      placements: {
        acc_glasses: { kind: 'accessory', x: 145, y: 170, width: 240, height: 100, rotate: 999, pivotX: 260, pivotY: 220 },
        bg_snow: { kind: 'background', posX: -10, posY: 120 },
        bed_wicker: { kind: 'bed', depth: 0.9, offsetX: 2.5, offsetY: -1, scale: 1.1 },
        decor_christmas_tree: { kind: 'prop', offsetX: 3, offsetY: -2, scale: 0.9 },
        'INVALID!': { kind: 'prop', offsetX: 1, offsetY: 1, scale: 1 },
        bad_kind: { kind: 'unknown' },
      },
    },
  }, defaults);

  assert.equal(Object.keys(sanitized.pet.placements).length, 4);
  assert.equal(sanitized.pet.placements.acc_glasses.kind, 'accessory');
  if (sanitized.pet.placements.acc_glasses.kind === 'accessory') {
    assert.equal(sanitized.pet.placements.acc_glasses.rotate, 180);
  }
  assert.deepEqual(sanitized.pet.placements.bg_snow, { kind: 'background', posX: 0, posY: 100 });
  assert.deepEqual(sanitized.pet.placements.bed_wicker, { kind: 'bed', depth: 0.5, offsetX: 2.5, offsetY: -1, scale: 1.1 });

  const pub = getPublicRuntimeConfig(sanitized);
  assert.deepEqual(pub.pet.placements.decor_christmas_tree, { kind: 'prop', offsetX: 3, offsetY: -2, scale: 0.9 });

  const bundle = exportRuntimeConfigBundle(sanitized);
  const imported = parseImportConfigBundle(bundle);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.deepEqual(imported.config.pet.placements, sanitized.pet.placements);
  }
});

test('admin user management enforces auth, redacts hashes, manages disable/pair/password/delete safely', async () => {
  resetAdminMemoryStoreForTests();
  const { onRequestGet: usersGet, onRequestPost: usersPost } = await import('../edge-functions/api/admin/users.ts');
  const { onRequestPatch: userPatch, onRequestDelete: userDelete } = await import('../edge-functions/api/admin/users/[id].ts');
  const { onRequestPost: userLoginPost } = await import('../edge-functions/api/auth/login.ts');

  const kv = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();

  function execCmd(cmd: Array<string | number>): unknown {
    const op = String(cmd[0]).toUpperCase();
    if (op === 'GET') return kv.get(String(cmd[1])) ?? null;
    if (op === 'SET') {
      const k = String(cmd[1]);
      const v = String(cmd[2]);
      const hasNx = cmd.slice(3).some((x) => String(x).toUpperCase() === 'NX');
      if (hasNx && kv.has(k)) return null;
      kv.set(k, v);
      return 'OK';
    }
    if (op === 'DEL') {
      let count = 0;
      for (const arg of cmd.slice(1)) {
        const k = String(arg);
        if (kv.delete(k)) count += 1;
        if (hashes.delete(k)) count += 1;
      }
      return count;
    }
    if (op === 'HLEN') {
      return hashes.get(String(cmd[1]))?.size ?? 0;
    }
    if (op === 'SCAN') {
      const matchIdx = cmd.findIndex((x) => String(x).toUpperCase() === 'MATCH');
      const pattern = matchIdx >= 0 ? String(cmd[matchIdx + 1]) : '*';
      const re = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
      const matched = Array.from(kv.keys()).filter((k) => re.test(k));
      return ['0', matched];
    }
    if (op === 'EVAL') {
      const key = String(cmd[3]);
      if (key.startsWith('ledger:user:id:')) {
        const user = JSON.parse(kv.get(key)!);
        if (String(cmd[1]).includes('u.normalizedUsername')) {
          const name = String(cmd[4]) + user.normalizedUsername;
          if (kv.get(name) === user.id) kv.delete(name);
          kv.delete(key);
        } else {
          for (const [field, value] of Object.entries(JSON.parse(String(cmd[4])))) {
            if (value === null) delete user[field];
            else user[field] = value;
          }
          kv.set(key, JSON.stringify(user));
        }
      }
      return 1;
    }
    return null;
  }

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : [];
    if (url.endsWith('/pipeline')) {
      const replies = (body as Array<Array<string | number>>).map((c) => ({ result: execCmd(c) }));
      return new Response(JSON.stringify(replies), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ result: execCmd(body as Array<string | number>) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const env = {
      UPSTASH_REDIS_REST_URL: 'https://redis.test.local',
      UPSTASH_REDIS_REST_TOKEN: 'test-token',
    };

    // Unauthenticated admin request must return 401
    const unauth = await usersGet({ request: req('http://localhost/api/admin/users'), env });
    assert.equal(unauth.status, 401);

    // Setup and login admin
    const setupRes = await setupPost({
      request: req('http://localhost/api/admin/setup', { method: 'POST', body: JSON.stringify({ password: 'adminpass' }) }),
      env,
    });
    assert.equal(setupRes.status, 201);
    const { token } = (await setupRes.json()) as { token: string };
    const authHeader = { Authorization: `Bearer ${token}` };

    // Create two users
    const c1 = await usersPost({
      request: req('http://localhost/api/admin/users', { method: 'POST', headers: authHeader, body: JSON.stringify({ username: 'alice', password: 'password1' }) }),
      env,
    });
    assert.equal(c1.status, 201);
    const alice = ((await c1.json()) as { user: { id: string; username: string } }).user;

    const c2 = await usersPost({
      request: req('http://localhost/api/admin/users', { method: 'POST', headers: authHeader, body: JSON.stringify({ username: 'bob', password: 'password2' }) }),
      env,
    });
    assert.equal(c2.status, 201);
    const bob = ((await c2.json()) as { user: { id: string; username: string } }).user;

    // Seed an expense for alice
    hashes.set(`ledger:expenses:${alice.id}`, new Map([['exp-1', '{}']]));

    // Alice logs in to create an active session
    const aliceLogin = await userLoginPost({
      request: req('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'password1' }) }),
      env,
    });
    assert.equal(aliceLogin.status, 200);

    // List users: must never expose passwordHash
    const listRes = await usersGet({ request: req('http://localhost/api/admin/users', { headers: authHeader }), env });
    assert.equal(listRes.status, 200);
    const listText = await listRes.text();
    assert.equal(listText.includes('passwordHash'), false);
    const list = JSON.parse(listText) as { users: Array<{ id: string; expenseCount: number; activeSessions: number }>; stats: { totalUsers: number } };
    assert.equal(list.stats.totalUsers, 2);
    const aliceRow = list.users.find((u) => u.id === alice.id)!;
    assert.equal(aliceRow.expenseCount, 1);
    assert.equal(aliceRow.activeSessions, 1);

    // Pair alice & bob
    const pairRes = await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'pair', partnerId: bob.id }),
      }),
      env,
      params: { id: alice.id },
    });
    assert.equal(pairRes.status, 200);

    // Disable alice: revokes sessions and blocks login with 403
    const disableRes = await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'set_disabled', disabled: true }),
      }),
      env,
      params: { id: alice.id },
    });
    assert.equal(disableRes.status, 200);
    assert.equal(((await disableRes.json()) as { revokedSessions: number }).revokedSessions, 1);

    const blockedLogin = await userLoginPost({
      request: req('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'password1' }) }),
      env,
    });
    assert.equal(blockedLogin.status, 403);

    // Re-enable and reset password
    await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'set_disabled', disabled: false }),
      }),
      env,
      params: { id: alice.id },
    });
    const resetRes = await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'reset_password', password: 'newpassword99', revokeSessions: true }),
      }),
      env,
      params: { id: alice.id },
    });
    assert.equal(resetRes.status, 200);
    const oldLogin = await userLoginPost({
      request: req('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'password1' }) }),
      env,
    });
    assert.equal(oldLogin.status, 401);
    const newLogin = await userLoginPost({
      request: req('http://localhost/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'alice', password: 'newpassword99' }) }),
      env,
    });
    assert.equal(newLogin.status, 200);

    // Verify mutual daily digest opt-in toggle for individual user and whole pair
    const digestOffOne = await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'set_daily_digest', enabled: false }),
      }),
      env,
      params: { id: alice.id },
    });
    assert.equal(digestOffOne.status, 200);
    const afterOneOff = await (await usersGet({ request: req('http://localhost/api/admin/users', { headers: authHeader }), env })).json() as {
      users: Array<{ id: string; dailyDigestEnabled: boolean; pairDailyDigestActive: boolean }>;
      stats: { digestActiveUsers: number };
    };
    assert.equal(afterOneOff.stats.digestActiveUsers, 0);
    assert.equal(afterOneOff.users.find((u) => u.id === alice.id)?.dailyDigestEnabled, false);
    assert.equal(afterOneOff.users.find((u) => u.id === bob.id)?.dailyDigestEnabled, true);
    assert.equal(afterOneOff.users.find((u) => u.id === bob.id)?.pairDailyDigestActive, false);

    // Pair toggle turns both ON atomically
    const pairDigestOn = await userPatch({
      request: req(`http://localhost/api/admin/users/${alice.id}`, {
        method: 'PATCH',
        headers: authHeader,
        body: JSON.stringify({ action: 'set_pair_daily_digest', enabled: true }),
      }),
      env,
      params: { id: alice.id },
    });
    assert.equal(pairDigestOn.status, 200);
    const afterPairOn = await (await usersGet({ request: req('http://localhost/api/admin/users', { headers: authHeader }), env })).json() as {
      stats: { digestActiveUsers: number };
    };
    assert.equal(afterPairOn.stats.digestActiveUsers, 2);

    // Scheduled Lua guard explicitly blocks disabled or opted-out users
    const { checkDailyOptIn } = await import('../edge-functions/_lib/petDaily.ts');
    assert.match(checkDailyOptIn, /dailyDigestEnabled\s*==\s*false/);
    assert.match(checkDailyOptIn, /disabled\s*==\s*true/);

    // Delete alice without deleting expenses -> bob is unpaired, alice expenses remain
    const delRes = await userDelete({
      request: req(`http://localhost/api/admin/users/${alice.id}`, { method: 'DELETE', headers: authHeader }),
      env,
      params: { id: alice.id },
    });
    assert.equal(delRes.status, 200);
    assert.equal(kv.has(`ledger:user:id:${alice.id}`), false);
    assert.equal(kv.has('ledger:user:name:alice'), false);
    assert.equal(hashes.has(`ledger:expenses:${alice.id}`), true);
    const bobAfter = JSON.parse(kv.get(`ledger:user:id:${bob.id}`)!) as { partnerId?: string };
    assert.equal(bobAfter.partnerId, undefined);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('pet asset upload validates magic bytes, serves immutable images, and preserves imageUrl/unlistedCatalog', async () => {
  resetAdminMemoryStoreForTests();
  const { clearPetAssetCacheForTests } = await import('../edge-functions/_lib/petAssets.ts');
  clearPetAssetCacheForTests();
  const { onRequestPost: uploadAssetPost } = await import('../cloud-functions/api/admin/pet-assets.ts');
  const { onRequestGet: assetGet } = await import('../cloud-functions/api/pet/asset.ts');

  const store = createConfigStore({});
  const token = await createAdminSession(store, 'darcy');
  const authHeader = { Authorization: `Bearer ${token}` };

  // Reject unauthenticated upload
  const unauthRes = await uploadAssetPost({
    request: req('http://localhost/api/admin/pet-assets', {
      method: 'POST',
      body: JSON.stringify({ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
    }),
    env: {},
  });
  assert.equal(unauthRes.status, 401);

  // Reject fake PNG / SVG disguised payload
  const badRes = await uploadAssetPost({
    request: req('http://localhost/api/admin/pet-assets', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ dataUrl: 'data:image/png;base64,' + Buffer.from('<svg></svg>').toString('base64') }),
    }),
    env: {},
  });
  assert.equal(badRes.status, 400);

  // Upload valid 1x1 PNG
  const validPngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  ]);
  const validDataUrl = `data:image/png;base64,${validPngBytes.toString('base64')}`;
  const okRes = await uploadAssetPost({
    request: req('http://localhost/api/admin/pet-assets', {
      method: 'POST',
      headers: authHeader,
      body: JSON.stringify({ dataUrl: validDataUrl }),
    }),
    env: {},
  });
  assert.equal(okRes.status, 201);
  const okBody = await okRes.json() as { id: string; url: string; mime: string; bytes: number };
  assert.match(okBody.id, /^pa_[a-f0-9]{20}$/);
  assert.equal(okBody.url, `/api/pet/asset?id=${okBody.id}`);
  assert.equal(okBody.mime, 'image/png');
  assert.equal(okBody.bytes, validPngBytes.length);

  // Public serving endpoint returns exact binary with nosniff + immutable headers
  const serveRes = await assetGet({
    request: req(`http://localhost${okBody.url}`),
    env: {},
  });
  assert.equal(serveRes.status, 200);
  assert.equal(serveRes.headers.get('Content-Type'), 'image/png');
  assert.equal(serveRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(serveRes.headers.get('Cache-Control') ?? '', /immutable/);
  const servedBuf = Buffer.from(await serveRes.arrayBuffer());
  assert.deepEqual(servedBuf, validPngBytes);

  // Save catalog item referencing uploaded imageUrl and another unlisted item
  const cfg = sanitizeRuntimeConfig({
    pet: {
      catalog: [
        {
          id: 'acc_custom_cap',
          name: '定制鸭舌帽',
          category: 'accessory',
          slot: 'head',
          price: 680,
          enabled: true,
          imageUrl: okBody.url,
        },
        {
          id: 'acc_bad_url',
          name: '保留条目但清除危险链接',
          category: 'accessory',
          slot: 'neck',
          price: 100,
          enabled: false,
          imageUrl: 'javascript:alert(1)',
        },
      ],
    },
  });
  const pub = getPublicRuntimeConfig(cfg);
  assert.equal(pub.pet.catalog.length, 1);
  assert.equal(pub.pet.catalog[0].imageUrl, okBody.url);
  assert.equal(pub.pet.unlistedCatalog.length, 1);
  assert.equal(pub.pet.unlistedCatalog[0].imageUrl, undefined);
});
