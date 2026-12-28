/**
 * Wasmcraft Account Manager
 *
 * Supports:
 *  1) Offline Mode (deterministic OfflinePlayer UUID matching Vanilla/Bukkit)
 *  2) Official Microsoft Account Sign-In via OAuth 2.0 Device Code -> Xbox Live -> XSTS -> Minecraft Services
 *     (routed through /api/mojang-proxy locally or the user's Cloudflare Worker Relay on static hosting)
 */

import { BASE_PATH, getMeta, setMeta } from './vfs.js';

export const DEFAULT_MS_CLIENT_ID = 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb';

// Minimal pure-JS MD5 for Java UUID.nameUUIDFromBytes("OfflinePlayer:<name>") parity
function md5Bytes(inputBytes) {
  const len = inputBytes.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(inputBytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let i = 0; i < paddedLen; i += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(i + j * 4, true);

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let k = 0; k < 64; k++) {
      let F, g;
      if (k < 16) {
        F = (B & C) | (~B & D);
        g = k;
      } else if (k < 32) {
        F = (D & B) | (~D & C);
        g = (5 * k + 1) % 16;
      } else if (k < 48) {
        F = B ^ C ^ D;
        g = (3 * k + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * k) % 16;
      }
      F = (F + A + K[k] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const shift = s[k];
      B = (B + ((F << shift) | (F >>> (32 - shift)))) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, a0, true);
  ov.setUint32(4, b0, true);
  ov.setUint32(8, c0, true);
  ov.setUint32(12, d0, true);
  return out;
}

export function offlinePlayerUuid(username) {
  const bytes = md5Bytes(new TextEncoder().encode(`OfflinePlayer:${username}`));
  bytes[6] = (bytes[6] & 0x0f) | 0x30; // version 3
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant IETF
  const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createOfflineAccount(username) {
  const clean = (username || 'Player').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16) || 'Player';
  return {
    type: 'offline',
    username: clean,
    uuid: offlinePlayerUuid(clean),
    accessToken: '0',
    userType: 'legacy',
  };
}

export async function loadSavedAccount() {
  return await getMeta('account');
}

export async function saveAccount(account) {
  await setMeta('account', account);
}

function relayFetchUrl(targetUrl, { localProxyAvailable, relayUrl }) {
  if (localProxyAvailable) {
    return `${BASE_PATH}api/mojang-proxy?url=${encodeURIComponent(targetUrl)}`;
  }
  if (relayUrl) {
    const clean = relayUrl.trim().replace(/\/$/, '');
    const sep = clean.includes('?') ? '&' : '?';
    return `${clean}${sep}url=${encodeURIComponent(targetUrl)}`;
  }
  throw new Error(
    'Microsoft Sign-In requires Local Mode (npm start) or a Cloudflare Relay URL configured in Settings (Microsoft/Mojang Auth APIs do not send CORS headers).'
  );
}

export async function startMicrosoftDeviceCode({
  clientId = DEFAULT_MS_CLIENT_ID,
  localProxyAvailable = false,
  relayUrl = '',
}) {
  const target = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
  const proxyUrl = relayFetchUrl(target, { localProxyAvailable, relayUrl });
  const res = await fetch(proxyUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId || DEFAULT_MS_CLIENT_ID,
      scope: 'XboxLive.signin offline_access',
    }).toString(),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error_description || data.error || `HTTP ${res.status}`);
  }
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri || 'https://www.microsoft.com/link',
    intervalSec: data.interval || 5,
    expiresInSec: data.expires_in || 900,
    clientId: clientId || DEFAULT_MS_CLIENT_ID,
  };
}

export async function completeMicrosoftAuth(deviceSession, {
  localProxyAvailable = false,
  relayUrl = '',
  signal,
  onStatus = () => {},
}) {
  const tokenUrl = relayFetchUrl('https://login.microsoftonline.com/consumers/oauth2/v2.0/token', {
    localProxyAvailable,
    relayUrl,
  });

  const deadline = Date.now() + deviceSession.expiresInSec * 1000;
  let intervalMs = Math.max(3, deviceSession.intervalSec) * 1000;
  let msTokenData = null;

  onStatus(`Waiting for code ${deviceSession.userCode} approval on Microsoft...`);
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('Sign-in cancelled');
    await new Promise((r) => setTimeout(r, intervalMs));
    if (signal?.aborted) throw new Error('Sign-in cancelled');

    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: deviceSession.clientId,
        device_code: deviceSession.deviceCode,
      }).toString(),
    });
    const data = await res.json();
    if (res.ok && data.access_token) {
      msTokenData = data;
      break;
    }
    if (data.error === 'authorization_pending') continue;
    if (data.error === 'slow_down') {
      intervalMs += 3000;
      continue;
    }
    throw new Error(data.error_description || data.error || `Token poll failed (${res.status})`);
  }

  if (!msTokenData) throw new Error('Microsoft device code expired');

  // 1) Xbox Live Authenticate
  onStatus('Authenticating with Xbox Live...');
  const xblRes = await fetch(
    relayFetchUrl('https://user.auth.xboxlive.com/user/authenticate', { localProxyAvailable, relayUrl }),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        Properties: {
          AuthMethod: 'RPS',
          SiteName: 'user.auth.xboxlive.com',
          RpsTicket: `d=${msTokenData.access_token}`,
        },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT',
      }),
    }
  );
  if (!xblRes.ok) throw new Error(`Xbox Live auth HTTP ${xblRes.status}`);
  const xbl = await xblRes.json();
  const xblToken = xbl.Token;
  const uhs = xbl.DisplayClaims?.xui?.[0]?.uhs;
  if (!xblToken || !uhs) throw new Error('Xbox Live returned incomplete token');

  // 2) XSTS Authorize
  onStatus('Obtaining XSTS security token...');
  const xstsRes = await fetch(
    relayFetchUrl('https://xsts.auth.xboxlive.com/xsts/authorize', { localProxyAvailable, relayUrl }),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        Properties: {
          SandboxId: 'RETAIL',
          UserTokens: [xblToken],
        },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT',
      }),
    }
  );
  const xsts = await xstsRes.json();
  if (!xstsRes.ok || !xsts.Token) {
    throw new Error(`XSTS auth failed (${xsts.XErr || xstsRes.status})`);
  }

  // 3) Minecraft Services Login
  onStatus('Logging in to Minecraft Services...');
  const mcLoginRes = await fetch(
    relayFetchUrl('https://api.minecraftservices.com/authentication/login_with_xbox', { localProxyAvailable, relayUrl }),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        identityToken: `XBL3.0 x=${uhs};${xsts.Token}`,
      }),
    }
  );
  const mcLogin = await mcLoginRes.json();
  if (!mcLoginRes.ok || !mcLogin.access_token) {
    throw new Error(mcLogin.errorMessage || `Minecraft login HTTP ${mcLoginRes.status}`);
  }

  // 4) Fetch Minecraft Java Profile
  onStatus('Fetching Minecraft Java profile...');
  const profileRes = await fetch(
    relayFetchUrl('https://api.minecraftservices.com/minecraft/profile', { localProxyAvailable, relayUrl }),
    {
      headers: { Authorization: `Bearer ${mcLogin.access_token}` },
    }
  );
  const profile = await profileRes.json();
  if (!profileRes.ok || !profile.id || !profile.name) {
    if (profileRes.status === 404) {
      throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
    }
    throw new Error(profile.errorMessage || `Minecraft profile HTTP ${profileRes.status}`);
  }

  const formattedUuid = `${profile.id.slice(0, 8)}-${profile.id.slice(8, 12)}-${profile.id.slice(12, 16)}-${profile.id.slice(16, 20)}-${profile.id.slice(20)}`;
  const account = {
    type: 'msa',
    username: profile.name,
    uuid: formattedUuid,
    accessToken: mcLogin.access_token,
    userType: 'msa',
    expiresAt: Date.now() + (mcLogin.expires_in || 86400) * 1000,
  };
  await saveAccount(account);
  return account;
}
