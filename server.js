const path = require('path');
const express = require('express');
const cors = require('cors');
const dns = require('dns').promises;

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 10000;
const RAPIDAPI_SECRET = process.env.RAPIDAPI_PROXY_SECRET || '';
const DNS_TIMEOUT_MS = 3500;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 5000;

const FALLBACK_DISPOSABLE = new Set([
  '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net',
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'yopmail.net',
  'throwawaymail.com', 'trashmail.com', 'fakeinbox.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'sharklasers.com', 'emailondeck.com',
  'mohmal.com', 'tempmailo.com', 'mailnesia.com', 'mintemail.com', 'mailcatch.com'
]);

const DISPOSABLE_URLS = [
  'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/index.json',
  'https://cdn.jsdelivr.net/gh/disposable-email-domains/disposable-email-domains@main/index.json',
  'https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/master/index.json'
];

let disposableDomains = new Set(FALLBACK_DISPOSABLE);
let disposableSource = 'fallback';

const POPULAR_DOMAINS = [
  'gmail.com', 'yahoo.com', 'yahoo.ro', 'outlook.com', 'hotmail.com',
  'icloud.com', 'live.com', 'msn.com', 'proton.me', 'protonmail.com',
  'aol.com', 'mail.com', 'zoho.com', 'gmx.com', 'yandex.com', 'me.com'
];

const domainCache = new Map();

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => []);
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[a.length][b.length];
}

function findDomainSuggestion(domain) {
  if (POPULAR_DOMAINS.includes(domain)) return null;

  let bestMatch = null;
  let minDistance = Infinity;

  for (const popular of POPULAR_DOMAINS) {
    const dist = editDistance(domain, popular);
    const maxAllowed = popular.length >= 9 ? 2 : 1;
    if (dist > 0 && dist <= maxAllowed && dist < minDistance) {
      minDistance = dist;
      bestMatch = popular;
    }
  }
  return bestMatch;
}

function detectProvider(mxHosts) {
  const joined = mxHosts.join(' ').toLowerCase();
  if (!joined) return 'None';
  if (joined.includes('google.com') || joined.includes('googlemail.com')) return 'Google';
  if (joined.includes('outlook.com') || joined.includes('microsoft.com')) return 'Microsoft';
  if (joined.includes('yahoodns.net') || joined.includes('yahoo.com')) return 'Yahoo';
  if (joined.includes('protonmail.ch') || joined.includes('proton.me')) return 'Proton';
  if (joined.includes('zoho.com')) return 'Zoho';
  return 'Custom';
}

async function resolveMxWithTimeout(domain) {
  return Promise.race([
    dns.resolveMx(domain),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('DNS_TIMEOUT')), DNS_TIMEOUT_MS)
    )
  ]);
}

function setCachedDomain(domain, data) {
  if (domainCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = domainCache.keys().next().value;
    if (oldestKey) domainCache.delete(oldestKey);
  }
  domainCache.set(domain, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function getDomainMxInfo(domain) {
  const cached = domainCache.get(domain);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, cached: true };
  }

  let hasMxRecords = false;
  let mxHosts = [];

  try {
    const mx = await resolveMxWithTimeout(domain);
    const validMx = (mx || [])
      .filter((r) => r.exchange && r.exchange.trim() !== '' && r.exchange !== '.')
      .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));

    mxHosts = validMx.map((r) => r.exchange.toLowerCase());
    hasMxRecords = mxHosts.length > 0;
  } catch {
    hasMxRecords = false;
    mxHosts = [];
  }

  const data = {
    hasMxRecords,
    mxHosts,
    provider: detectProvider(mxHosts)
  };

  setCachedDomain(domain, data);
  return { ...data, cached: false };
}

async function refreshDisposableList() {
  if (typeof fetch !== 'function') return false;

  for (const url of DISPOSABLE_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'mailguard-api' }
      });

      if (!res.ok) {
        console.warn(`Disposable sync HTTP ${res.status} (${url})`);
        continue;
      }

      const list = await res.json();
      if (Array.isArray(list) && list.length > 100) {
        const merged = new Set([
          ...FALLBACK_DISPOSABLE,
          ...list.map((d) => String(d).toLowerCase().trim()).filter(Boolean)
        ]);
        disposableDomains = merged;
        disposableSource = 'github-sync';
        console.log(`Disposable list synced: ${disposableDomains.size} domains`);
        return true;
      }
    } catch (err) {
      console.warn(`Disposable sync failed (${url}):`, err?.message || err);
    } finally {
      clearTimeout(timer);
    }
  }

  return false;
}

function requireRapidApiIfConfigured(req, res, next) {
  if (!RAPIDAPI_SECRET) return next();

  const incomingSecret = req.get('X-RapidAPI-Proxy-Secret');
  if (incomingSecret !== RAPIDAPI_SECRET) {
    return res.status(403).json({
      error: 'Access allowed only through RapidAPI.'
    });
  }
  return next();
}

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    disposableCount: disposableDomains.size,
    disposableSource,
    cacheEntries: domainCache.size
  });
});

app.get('/api', (req, res) => {
  res.json({
    service: 'Email & Temp-Mail Validator API',
    status: 'online',
    protectedByRapidApi: Boolean(RAPIDAPI_SECRET),
    usage: 'GET /v1/check-email?email=example@gmail.com'
  });
});

app.get('/v1/check-email', requireRapidApiIfConfigured, async (req, res) => {
  const startTime = Date.now();
  const rawEmail = (req.query.email || '').trim().toLowerCase();

  if (!rawEmail) {
    return res.status(400).json({ error: 'The "email" parameter is required.' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(rawEmail)) {
    return res.json({
      email: rawEmail,
      validFormat: false,
      disposable: false,
      hasMxRecords: false,
      mxHosts: [],
      provider: 'None',
      suggestion: null,
      verdict: 'invalid',
      reason: 'Invalid email address format.',
      latencyMs: Date.now() - startTime
    });
  }

  const [localPart, domain] = rawEmail.split('@');
  const suggestedDomain = findDomainSuggestion(domain);
  const suggestion = suggestedDomain ? `${localPart}@${suggestedDomain}` : null;
  const isDisposable = disposableDomains.has(domain);

  const mxInfo = await getDomainMxInfo(domain);

  let verdict = 'valid';
  let reason = 'Address looks valid and the domain has an active mail server.';

  if (isDisposable) {
    verdict = 'risky';
    reason = 'Disposable / temporary email domain.';
  } else if (suggestion) {
    verdict = 'typo';
    reason = `Possible typo in domain (${domain}). Did you mean ${suggestion}?`;
  } else if (!mxInfo.hasMxRecords) {
    verdict = 'invalid';
    reason = 'Domain has no MX mail server configured.';
  }

  return res.json({
    email: rawEmail,
    domain,
    validFormat: true,
    disposable: isDisposable,
    hasMxRecords: mxInfo.hasMxRecords,
    mxHosts: mxInfo.mxHosts,
    provider: mxInfo.provider,
    cached: mxInfo.cached,
    suggestion,
    verdict,
    reason,
    latencyMs: Date.now() - startTime
  });
});

app.listen(PORT, async () => {
  console.log(`Email Validator API running on port ${PORT}`);
  const synced = await refreshDisposableList();

  setInterval(async () => {
    if (disposableSource !== 'github-sync') {
      await refreshDisposableList();
    }
  }, 5 * 60 * 1000);

  setInterval(() => {
    if (synced || disposableSource === 'github-sync') {
      refreshDisposableList();
    }
  }, 24 * 60 * 60 * 1000);
});