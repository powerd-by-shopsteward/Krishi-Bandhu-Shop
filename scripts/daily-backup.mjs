// Zero-dependency Node 22 script to export all Krishi Bandhu Supabase tables
// in exact version-3 backup JSON format (restore-compatible with the app)
// and upload it directly to your Google Drive folder via Google Apps Script.
import fs from 'node:fs';
import path from 'node:path';

const PAGE_SIZE = 1000;
const ARRAY_TABLES = [
  'seasons',
  'customers',
  'products',
  'invoices',
  'invoice_items',
  'payments',
  'suppliers',
  'supplier_invoices',
  'supplier_payments',
  'returns',
  'expenses',
];

function cleanEnv(name) {
  return String(process.env[name] || '').trim().replace(/^["']|["']$/g, '');
}

const rawUrl = cleanEnv('SUPABASE_URL');
const anonKey = cleanEnv('SUPABASE_ANON_KEY');
const serviceRoleKey = cleanEnv('SUPABASE_SERVICE_ROLE_KEY');
const backupEmail = cleanEnv('BACKUP_EMAIL');
const backupPassword = cleanEnv('BACKUP_PASSWORD');
const gdriveUrl = cleanEnv('GDRIVE_WEBHOOK_URL');
const gdriveSecret = cleanEnv('GDRIVE_WEBHOOK_SECRET');

if (!rawUrl) {
  console.error('Missing SUPABASE_URL (set VITE_SUPABASE_URL in GitHub Secrets).');
  process.exit(1);
}
const supabaseUrl = rawUrl.replace(/\/+$/, '');

if (!serviceRoleKey && (!anonKey || !backupEmail || !backupPassword)) {
  console.error(
    'Missing database auth secrets. Provide either SUPABASE_SERVICE_ROLE_KEY, OR both BACKUP_EMAIL and BACKUP_PASSWORD (along with VITE_SUPABASE_ANON_KEY).'
  );
  process.exit(1);
}

if (!gdriveUrl || !gdriveSecret) {
  console.error(
    'Missing Google Drive secrets. Add GDRIVE_WEBHOOK_URL and GDRIVE_WEBHOOK_SECRET in GitHub Repository Secrets.'
  );
  process.exit(1);
}

async function getAuthHeaders() {
  if (serviceRoleKey) {
    return {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      mode: 'service_role',
    };
  }
  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email: backupEmail, password: backupPassword }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase sign-in failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  if (!json.access_token) {
    throw new Error('Supabase sign-in returned no access_token.');
  }
  return {
    apikey: anonKey,
    Authorization: `Bearer ${json.access_token}`,
    mode: 'password_auth',
  };
}

async function fetchAllRows(table, headers, { optional = false } = {}) {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const to = from + PAGE_SIZE - 1;
    const url = `${supabaseUrl}/rest/v1/${table}?select=*`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        apikey: headers.apikey,
        Authorization: headers.Authorization,
        Range: `${from}-${to}`,
        'Range-Unit': 'items',
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (optional && (res.status === 404 || /does not exist|schema cache/i.test(body))) {
        return [];
      }
      throw new Error(`Failed reading "${table}" (${res.status}): ${body.slice(0, 200)}`);
    }
    const batch = await res.json();
    if (!Array.isArray(batch)) {
      throw new Error(`Unexpected response format reading "${table}".`);
    }
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

function getIstTimestamp() {
  const now = new Date();
  const datePart = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const timePart = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(now);
  return { datePart, timePart };
}

async function uploadToGoogleDrive(fileName, content) {
  const res = await fetch(gdriveUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secret: gdriveSecret,
      fileName,
      content,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Google Drive upload failed (${res.status}): ${text.slice(0, 240)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      `Google Drive webhook returned unexpected HTML/text instead of JSON. Make sure Web App access is set to "Anyone" and use the "/exec" URL. Snippet: ${text.slice(0, 180)}`
    );
  }
  if (!parsed.ok) {
    throw new Error(`Google Drive webhook error: ${parsed.error || 'Unknown error'}`);
  }
  console.log(`Uploaded to Google Drive folder "${parsed.folder || 'Krishi Bandhu Backups'}": ${parsed.fileName || fileName}`);
}

async function main() {
  const auth = await getAuthHeaders();
  console.log(`Authenticated with Supabase using ${auth.mode}.`);

  const settingsRows = await fetchAllRows('settings', auth, { optional: true });
  const backup = {
    version: 3,
    exported_at: new Date().toISOString(),
    settings: settingsRows[0] || {},
  };

  const counts = [];
  for (const table of ARRAY_TABLES) {
    const rows = await fetchAllRows(table, auth, { optional: table === 'seasons' });
    backup[table] = rows;
    counts.push(`${table}: ${rows.length}`);
  }

  const { datePart, timePart } = getIstTimestamp();
  const outDir = path.resolve('backup-output');
  fs.mkdirSync(outDir, { recursive: true });

  const jsonName = `krishi-bandhu-backup-${datePart}.json`;
  const jsonPath = path.join(outDir, jsonName);
  const jsonContent = JSON.stringify(backup);
  fs.writeFileSync(jsonPath, jsonContent, 'utf8');

  const sizeKb = Math.round(Buffer.byteLength(jsonContent, 'utf8') / 1024);
  console.log(`Exported ${jsonName} (${sizeKb} KB)`);
  console.log(`Row counts -> ${counts.join(', ')}`);

  await uploadToGoogleDrive(jsonName, jsonContent);

  const ghOutput = process.env.GITHUB_OUTPUT;
  if (ghOutput) {
    fs.appendFileSync(ghOutput, `backup_file=${jsonPath}\nbackup_name=${jsonName}\n`);
  }
  const ghSummary = process.env.GITHUB_STEP_SUMMARY;
  if (ghSummary) {
    fs.appendFileSync(
      ghSummary,
      `### Krishi Bandhu Daily Backup (${datePart}, ${timePart} IST)\n` +
        `- **Uploaded to Google Drive:** \`${jsonName}\` (${sizeKb} KB)\n` +
        `- **Invoices:** ${backup.invoices.length} | **Customers:** ${backup.customers.length} | **Products:** ${backup.products.length}\n` +
        `- **Payments:** ${backup.payments.length} | **Suppliers:** ${backup.suppliers.length} | **Bills:** ${backup.supplier_invoices.length}\n`
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
