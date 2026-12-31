const path = require('path');
const express = require('express');
const cors = require('cors');
const dns = require('dns').promises;

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 10000;

// Domenii temp-mail cunoscute
const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net',
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'yopmail.net',
  'throwawaymail.com', 'trashmail.com', 'fakeinbox.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'sharklasers.com', 'emailondeck.com',
  'mohmal.com', 'tempmailo.com', 'mailnesia.com', 'mintemail.com', 'mailcatch.com'
]);

// Provideri mari reali (pentru detectarea automata a oricarui typo gen gdmail.com)
const POPULAR_DOMAINS = [
  'gmail.com', 'yahoo.com', 'yahoo.ro', 'outlook.com', 'hotmail.com',
  'icloud.com', 'live.com', 'msn.com', 'proton.me', 'protonmail.com',
  'aol.com', 'mail.com', 'zoho.com', 'gmx.com', 'yandex.com', 'me.com'
];

// Algoritm Levenshtein: calculeaza cate litere difera intre doua domenii
function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => []);
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;

  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,      // stergere
        dp[i][j - 1] + 1,      // inserare
        dp[i - 1][j - 1] + cost // inlocuire
      );
    }
  }
  return dp[a.length][b.length];
}

// Gaseste daca domeniul seamana suspicios cu un provider mare
function findDomainSuggestion(domain) {
  if (POPULAR_DOMAINS.includes(domain)) return null;

  let bestMatch = null;
  let minDistance = Infinity;

  for (const popular of POPULAR_DOMAINS) {
    const dist = editDistance(domain, popular);
    // Daca difera cu 1 litera (sau 2 pentru domenii mai lungi), e aproape sigur typo
    const maxAllowed = popular.length >= 9 ? 2 : 1;
    if (dist > 0 && dist <= maxAllowed && dist < minDistance) {
      minDistance = dist;
      bestMatch = popular;
    }
  }
  return bestMatch;
}

app.get('/api', (req, res) => {
  res.json({
    service: 'Email & Temp-Mail Validator API',
    status: 'online',
    usage: 'GET /v1/check-email?email=exemplu@gmail.com'
  });
});

app.get('/v1/check-email', async (req, res) => {
  const rawEmail = (req.query.email || '').trim().toLowerCase();

  if (!rawEmail) {
    return res.status(400).json({ error: 'Parametrul "email" este obligatoriu.' });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
  if (!emailRegex.test(rawEmail)) {
    return res.json({
      email: rawEmail,
      validFormat: false,
      disposable: false,
      hasMxRecords: false,
      suggestion: null,
      verdict: 'invalid',
      reason: 'Formatul adresei de email este invalid.'
    });
  }

  const [localPart, domain] = rawEmail.split('@');
  const suggestedDomain = findDomainSuggestion(domain);
  const suggestion = suggestedDomain ? `${localPart}@${suggestedDomain}` : null;
  const isDisposable = DISPOSABLE_DOMAINS.has(domain);

  let hasMxRecords = false;
  let mxHosts = [];
  try {
    const mx = await dns.resolveMx(domain);
    // Ignoram inregistrari MX nule sau goale (ex: ".")
    const validMx = (mx || []).filter(r => r.exchange && r.exchange.trim() !== '' && r.exchange !== '.');
    mxHosts = validMx.map(r => r.exchange);
    hasMxRecords = validMx.length > 0;
  } catch (err) {
    hasMxRecords = false;
  }

  // Verdict final (ordinea conteaza!)
  let verdict = 'valid';
  let reason = 'Adresa pare valida si domeniul are server de email activ.';

  if (isDisposable) {
    verdict = 'risky';
    reason = 'Domeniu de tip temp-mail (unica folosinta).';
  } else if (suggestion) {
    verdict = 'typo';
    reason = `Domeniu suspect/greșit (${domain}). Ai vrut să scrii ${suggestion}?`;
  } else if (!hasMxRecords) {
    verdict = 'invalid';
    reason = 'Domeniul nu are server de email (MX) configurat și nu poate primi mesaje.';
  }

  return res.json({
    email: rawEmail,
    domain,
    validFormat: true,
    disposable: isDisposable,
    hasMxRecords,
    mxHosts,
    suggestion,
    verdict,
    reason
  });
});

app.listen(PORT, () => {
  console.log(`Email Validator API ruleaza pe portul ${PORT}`);
});