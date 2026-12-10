// Přihlášení Clauda v okně (úvod a nastavení › Účet), bez terminálu (Riccardo 10. 12. 2026: „Ne přes terminál ne.“).
// Server pustí `claude auth login` (tools/claude-login.mjs), prohlížeč se otevře sám a po Authorize se to pozná samo.
// Záložně odkaz z výstupu Clauda a pole na kód, který ta stránka ukáže.
import { esc, icon, post } from '/meri.js';
import { t } from '/i18n.js';

const POLL_MS = 2000;

const status = async () => {
  try {
    return await (await fetch('/api/claude/status')).json();
  } catch {
    return null;
  }
};

const REASONS = { missing: 'claudeMissing', timeout: 'claudeLoginTimeout' };

// Oživí prázdný prvek `box`. `test`: po přihlášení vyzkouší jeden krátký dotaz (úvod), jinak jen ukáže stav (nastavení).
// Sám skončí, když prvek zmizí ze stránky.
export function mountClaudeLogin(box, { test = false } = {}) {
  let key = '';
  let fallback = false; // uživatel klikl na „Prohlížeč se neotevřel?“
  let tested = false;
  let timer = null;

  const draw = (s) => {
    const login = s?.login ?? {};
    const state = !s
      ? 'checking'
      : !s.installed
        ? 'missing'
        : s.loggedIn !== false
          ? 'ready'
          : login.running
            ? 'waiting'
            : 'out';
    const next = `${state}|${fallback}|${login.url ?? ''}|${login.error ?? ''}`;
    if (next === key) return state;
    key = next;
    if (state === 'checking') box.innerHTML = `<p class="caption">${t('claudeChecking')}</p>`;
    else if (state === 'missing') box.innerHTML = `<p class="caption warning">${t('claudeMissing')}</p>`;
    else if (state === 'ready') {
      box.innerHTML = `<p class="connected">${icon('check', 24)}<span>${t('claudeSignedIn')}</span></p>
        <p class="caption" id="claude-test" role="status"></p>`;
      if (test && !tested) tryClaude();
    } else if (state === 'waiting') {
      box.innerHTML = `
        <p>${t('claudeWaiting')}</p>
        <p class="caption">${t('claudeWaitingTip')}</p>
        ${
          fallback && login.url
            ? `<p class="caption">${t('claudeFallback')}</p>
               <a class="button secondary" href="${esc(login.url)}" target="_blank" rel="noopener">${t('claudeOpenSignIn')}</a>
               <label class="field"><span>${t('claudeCodeLabel')}</span><input id="claude-code" autocomplete="off" spellcheck="false"></label>
               <div class="row"><button type="button" class="button" id="claude-code-send">${t('claudeSendCode')}</button>
               <span class="caption" id="claude-code-note" role="status"></span></div>`
            : `<button type="button" class="link-button" id="claude-no-browser">${t('claudeNoBrowser')}</button>`
        }`;
      box.querySelector('#claude-no-browser')?.addEventListener('click', () => {
        fallback = true;
        refresh();
      });
      box.querySelector('#claude-code-send')?.addEventListener('click', async () => {
        const note = box.querySelector('#claude-code-note');
        const { ok } = await post('/api/claude/code', { code: box.querySelector('#claude-code').value });
        note.textContent = ok ? t('claudeCodeSent') : t('claudeLoginEnded');
      });
    } else {
      const reason = login.error ? t(REASONS[login.error] ?? 'claudeLoginFailed', { reason: login.error }) : '';
      box.innerHTML = `
        <p>${t('claudeSignInWhy')}</p>
        <button type="button" class="button" id="claude-sign-in">${t('claudeSignIn')}</button>
        ${reason ? `<p class="caption warning">${esc(reason)}</p>` : ''}`;
      box.querySelector('#claude-sign-in').addEventListener('click', async (e) => {
        e.target.disabled = true;
        fallback = false;
        const { data } = await post('/api/claude/login');
        draw({ installed: true, loggedIn: false, login: data });
        schedule();
      });
    }
    return state;
  };

  // Jeden krátký dotaz na nejlevnější model: přihlášený ještě neznamená funkční (třeba Claude zdarma).
  async function tryClaude() {
    tested = true;
    const caption = () => box.querySelector('#claude-test');
    if (caption()) caption().textContent = t('trying');
    const { data } = await post('/api/claude');
    if (!caption()) return;
    caption().className = data.ok ? 'caption done' : 'caption warning';
    caption().textContent = data.ok ? t('claudeWorks') : `${t('claudeFailed')}${data.error ? ` (${data.error})` : ''}`;
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(refresh, POLL_MS);
  }

  async function refresh() {
    if (!box.isConnected) return clearTimeout(timer);
    const state = draw(await status());
    // Dokud se čeká na přihlášení, ptá se dál; jinak stačí jednou (nastavení se otevře znovu, úvod se překreslí).
    if (state === 'waiting' || state === 'checking') schedule();
  }

  draw(null);
  refresh();
}
