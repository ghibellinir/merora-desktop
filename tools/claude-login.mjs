// Přihlášení Claude Code z okna Merory, bez terminálu (Riccardo 10. 12. 2026 po zkoušce na Windows: „Ne přes terminál
// ne. To je moc těžký.“, „Tohle že jsem se zasekl i já že se nemůžu přihlásit je špatně..“).
//
// Server pustí `claude auth login` sám. Claude Code otevře výchozí prohlížeč se stránkou přihlášení a čeká na návrat
// na http://localhost:<port>/callback, takže po kliknutí na Authorize se přihlásí bez kopírování kódu. Do výstupu
// napíše ještě záložní odkaz („If the browser didn't open, visit: …“): ten po přihlášení ukáže kód, který okno pošle
// na vstup procesu („Paste code here if prompted >“). Stav se zjišťuje `claude auth status` (JSON s `loggedIn`).
import { spawn } from 'node:child_process';
import { claudePath } from './ai.mjs';

const LOGIN_LIMIT_MS = 10 * 60_000; // nedokončené přihlášení se po 10 minutách ukončí
const STATUS_LIMIT_MS = 20_000;

let login = null; // { child, url, error, startedAt, done, code }

// Přihlášený? { installed, loggedIn }. Starší Claude Code „auth status“ nezná: pak loggedIn null (nevíme).
export function claudeStatus() {
  return new Promise((done) => {
    let out = '';
    let p;
    try {
      p = spawn(claudePath(), ['auth', 'status'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      return done({ installed: false, loggedIn: false });
    }
    const limit = setTimeout(() => p.kill(), STATUS_LIMIT_MS);
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => {
      clearTimeout(limit);
      done({ installed: false, loggedIn: false });
    });
    p.on('close', () => {
      clearTimeout(limit);
      try {
        done({ installed: true, loggedIn: Boolean(JSON.parse(out).loggedIn) });
      } catch {
        done({ installed: true, loggedIn: null });
      }
    });
  });
}

// Co okno ukazuje: běží přihlášení, záložní odkaz, chyba. Bez procesu a bez výstupu Clauda (může v něm být e-mail).
export function loginState() {
  if (!login) return { running: false };
  return { running: !login.done, url: login.url ?? null, error: login.error ?? null };
}

// Spustí přihlášení (běžící nechá běžet). `onDone(ok)` po konci procesu.
export function startLogin(onDone = () => {}) {
  if (login && !login.done) return loginState();
  // BROWSER z terminálu aplikace Claude by stránku poslal do jejího okna „Open link?“ místo do prohlížeče
  // (Riccardo na Windows 10. 12.). Server spuštěný instalací ho zdědí, proto pryč.
  const env = { ...process.env };
  delete env.BROWSER;
  const current = { url: null, error: null, startedAt: Date.now(), done: false, output: '' };
  login = current;
  const finish = (ok, error = null) => {
    if (current.done) return;
    current.done = true;
    current.error = ok ? null : error;
    clearTimeout(current.limit);
    onDone(ok);
  };
  try {
    current.child = spawn(claudePath(), ['auth', 'login'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env });
  } catch (err) {
    finish(false, err.message);
    return loginState();
  }
  const read = (d) => {
    current.output = (current.output + d).slice(-4000);
    const url = current.output.match(/https:\/\/\S+/g)?.at(-1);
    if (url && !current.url) current.url = url;
  };
  current.child.stdout.on('data', read);
  current.child.stderr.on('data', read);
  current.child.stdin.on('error', () => {});
  current.child.on('error', (err) => finish(false, err.code === 'ENOENT' ? 'missing' : err.message));
  current.child.on('close', async (code) => {
    // Konec procesu ještě není přihlášení (zavřené okno, chyba sítě): rozhoduje auth status.
    const { loggedIn } = await claudeStatus();
    if (loggedIn) return finish(true);
    finish(false, code === 0 ? null : (lastLine(current.output) ?? `exit ${code}`));
  });
  current.limit = setTimeout(() => {
    current.child.kill();
    finish(false, 'timeout');
  }, LOGIN_LIMIT_MS);
  return loginState();
}

// Kód ze záložní stránky (po přihlášení přes odkaz z okna). Vrací false, když přihlášení neběží.
export function sendCode(code) {
  const clean = String(code ?? '').trim();
  if (!login || login.done || !clean || clean.length > 500) return false;
  login.child.stdin.write(`${clean}\n`);
  return true;
}

export function stopLogin() {
  if (login && !login.done) login.child.kill();
}

// Poslední smysluplný řádek výstupu jako důvod chyby (bez odkazů, ty se do okna nepíšou dvakrát).
function lastLine(output) {
  const lines = output
    .split(/\r?\n/)
    // Chyba bývá na řádku za výzvou („Paste code here if prompted > OAuth error: …“).
    .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/^Paste code here if prompted >\s*/i, '').trim())
    .filter((l) => l && !/https?:\/\//.test(l) && !/^Opening browser/i.test(l));
  return lines.at(-1)?.slice(0, 200) ?? null;
}
