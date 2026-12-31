const path = require('path');
const express = require('express');
const cors = require('cors');
const dns = require('dns').promises;

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 10000;

const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net',
  'mailinator.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com', 'yopmail.net',
  'throwawaymail.com', 'trashmail.com', 'fakeinbox.com', 'getnada.com',
  'dispostable.com', 'maildrop.cc', 'sharklasers.com', 'emailondeck.com',
  'mohmal.com', 'tempmailo.com', 'mailnesia.com'
]);

const COMMON_TYPOS = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gmil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yhoo.com': 'yahoo.com',
  'hotmal.com': 'hotmail.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outloo.com': 'outlook.com'
};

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

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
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
  const suggestion = COMMON_TYPOS[domain] ? `${localPart}@${COMMON_TYPOS[domain]}` : null;
  const isDisposable = DISPOSABLE_DOMAINS.has(domain);

  let hasMxRecords = false;
  try {
    const mx = await dns.resolveMx(domain);
    hasMxRecords = Array.isArray(mx) && mx.length > 0;
  } catch (err) {
    hasMxRecords = false;
  }

  let verdict = 'valid';
  let reason = 'Adresa pare valida si poate primi emailuri.';

  if (isDisposable) {
    verdict = 'risky';
    reason = 'Domeniu de tip temp-mail (unica folosinta).';
  } else if (!hasMxRecords) {
    verdict = 'invalid';
    reason = 'Domeniul nu are server de email (MX) configurat.';
  } else if (suggestion) {
    verdict = 'typo';
    reason = `Posibila greseala de scriere. Ai vrut sa scrii ${suggestion}?`;
  }

  return res.json({
    email: rawEmail,
    domain,
    validFormat: true,
    disposable: isDisposable,
    hasMxRecords,
    suggestion,
    verdict,
    reason
  });
});

app.listen(PORT, () => {
  console.log(`Email Validator API ruleaza pe portul ${PORT}`);
});