import assert from 'node:assert/strict';
import { resolve } from 'node:path';

export async function scenarios({ browser, url, artifacts }) {
  const password = 'E2e-password-123';
  const user = 'owner@example.test';
  const click = async name => {
    await browser('wait', '--fn', `Array.from(document.querySelectorAll('button')).some(e => !e.disabled && (e.textContent.trim() === ${JSON.stringify(name)} || e.getAttribute('aria-label') === ${JSON.stringify(name)}))`);
    return browser('find', 'role', 'button', 'click', '--name', name, '--exact');
  };
  const menu = async name => {
    await browser('wait', '[role=menuitem]');
    return browser('find', 'role', 'menuitem', 'click', '--name', name, '--exact');
  };
  const hasText = async text => {
    await browser('wait', '--text', text);
    assert.ok((await browser('get', 'text', 'body')).includes(text), `Expected visible text: ${text}`);
  };
  const waitForDrawer = () => browser('wait', '--fn', "(() => { const panel = document.querySelector('#my-tasks-task-panel'); const close = panel?.querySelector('[aria-label=\"Zamknij panel zadania\"]'); if (!panel || !close) return false; const p = panel.getBoundingClientRect(); const c = close.getBoundingClientRect(); return p.width > 0 && p.left >= 0 && p.right <= window.innerWidth && c.left >= 0 && c.right <= window.innerWidth && panel.getAnimations({ subtree: true }).every(animation => animation.playState === 'finished'); })()");
  const register = async email => {
    await browser('open', `${url}/auth/login?mode=register`);
    await browser('wait', '#email');
    await browser('fill', '#email', email);
    await browser('fill', '#password', password);
    await browser('fill', '#confirmPassword', password);
    await browser('click', 'form button[type=submit]');
    await browser('wait', '--url', '**/my-tasks');
  };
  await register(user);
  await hasText('Dodaj pierwszą kolumnę');
  await browser('set', 'viewport', '1280', '900');
  await browser('screenshot', resolve(artifacts, 'empty-columns-desktop.png'));
  await browser('set', 'viewport', '390', '844');
  await browser('screenshot', resolve(artifacts, 'empty-columns-mobile.png'));
  await browser('set', 'viewport', '1280', '900');
  // Exercise password login separately from automatic registration login.
  await browser('eval', 'localStorage.clear(); sessionStorage.clear();');
  await browser('open', `${url}/auth/login`);
  await browser('wait', '#email');
  await browser('fill', '#email', user);
  await browser('fill', '#password', password);
  await browser('click', 'form button[type=submit]');
  await browser('wait', '--url', '**/my-tasks');
  await hasText('Dodaj pierwszą kolumnę');
  for (const name of ['Do zrobienia', 'W toku']) {
    await browser('click', '#my-tasks-add-column');
    await browser('wait', '#my-tasks-column-name');
    await browser('fill', '#my-tasks-column-name', name);
    await browser('press', 'Enter');
    await browser('wait', '--fn', "!document.querySelector('#my-tasks-column-name')");
    await hasText(name);
  }
  await hasText('Dodaj pierwsze zadanie');
  await browser('screenshot', resolve(artifacts, 'empty-board-desktop.png'));
  await browser('set', 'viewport', '390', '844');
  await browser('screenshot', resolve(artifacts, 'empty-board-mobile.png'));
  await browser('set', 'viewport', '1280', '900');
  await browser('click', '.lane:first-child .add-card');
  await browser('wait', '#my-tasks-new-task-title');
  await browser('fill', '#my-tasks-new-task-title', 'Karta testowa E2E');
  await browser('press', 'Enter');
  await browser('wait', '#own-task-title');
  await browser('fill', '#own-task-title', 'Karta testowa E2E — szczegóły zapisane');
  await waitForDrawer();
  await click('Zamknij panel zadania');
  await browser('wait', '--fn', "!document.querySelector('.p-drawer-mask')");
  await click('Karta testowa E2E — szczegóły zapisane');
  await browser('wait', '--fn', "document.querySelector('#own-task-title')?.value === 'Karta testowa E2E — szczegóły zapisane'");
  await waitForDrawer();
  await click('Zamknij panel zadania');
  await browser('wait', '--fn', "!document.querySelector('.p-drawer-mask')");
  await click('Opcje zadania: Karta testowa E2E — szczegóły zapisane');
  await menu('Przenieś do: W toku');
  await browser('wait', '--fn', "document.querySelector('.lane:nth-child(2) .task-title')?.textContent.includes('Karta testowa E2E — szczegóły zapisane') === true");
  await browser('reload');
  await browser('wait', '--fn', "document.querySelector('.lane:nth-child(2) .task-title')?.textContent.includes('Karta testowa E2E — szczegóły zapisane') === true");

  // Demo keeps the real account session and data while using an isolated board.
  const sessionSnapshot = "JSON.stringify([localStorage.getItem('auth_token'),sessionStorage.getItem('auth_token'),localStorage.getItem('user_data'),sessionStorage.getItem('user_data')])";
  const ownerToken = await browser('eval', sessionSnapshot);
  await browser('open', `${url}/demo`);
  await hasText('Przygotować plan tygodnia');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Karta testowa E2E'), 'Demo cannot expose the real board');
  await click('Opcje zadania: Przygotować plan tygodnia');
  await menu('Przenieś do archiwum');
  assert.equal(await browser('eval', sessionSnapshot), ownerToken, 'Demo preserves the signed-in session');
  await browser('open', `${url}/my-tasks`);
  await hasText('Karta testowa E2E — szczegóły zapisane');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Przygotować plan tygodnia'), 'Demo mutations cannot reach the account board');

  await click('Opcje zadania: Karta testowa E2E — szczegóły zapisane');
  await menu('Przypnij do Dzisiaj');
  await browser('open', `${url}/today`);
  await hasText('Karta testowa E2E — szczegóły zapisane');
  await browser('reload');
  await hasText('Karta testowa E2E — szczegóły zapisane');

  await browser('open', `${url}/my-tasks`);
  await browser('wait', '.task-title');
  await click('Opcje zadania: Karta testowa E2E — szczegóły zapisane');
  await menu('Skup się');
  await click('Pauza');
  await hasText('Wznów');
  await browser('reload');
  await hasText('Wznów');
  await click('Wznów');
  await hasText('Pauza');
  await click('Zakończ wcześniej');
  await hasText('Czas pracy zapisany. Wybierz kolejny krok.');
  await browser('screenshot', resolve(artifacts, 'owner.png'));

  await browser('open', `${url}/dashboard`);
  await hasText('Plan i wynik');
  await browser('wait', '.goals-grid');
  await browser('scrollintoview', '.goals-grid');
  await browser('screenshot', resolve(artifacts, 'dashboard-desktop.png'));
  await browser('set', 'viewport', '390', '844');
  assert.equal(await browser('eval', 'document.documentElement.scrollWidth > innerWidth'), 'false', 'Dashboard fits the mobile viewport');
  await browser('scrollintoview', '.goals-grid');
  await browser('screenshot', resolve(artifacts, 'dashboard-mobile.png'));
  await browser('scrollintoview', '.goal-card:last-child');
  await browser('screenshot', resolve(artifacts, 'dashboard-mobile-goals.png'));
  await browser('set', 'viewport', '1280', '900');
  for (const [path, heading] of [
    ['statistics', 'app-statistics-page h1'],
    ['settings', '#settings-heading'],
    ['habitica-tasks', '#tasks-heading'],
  ]) {
    await browser('open', `${url}/${path}`);
    await browser('wait', heading);
  }
  await browser('open', `${url}/my-tasks`);
  await hasText('Karta testowa E2E — szczegóły zapisane');

  await click('Opcje zadania: Karta testowa E2E — szczegóły zapisane');
  await menu('Przenieś do archiwum');
  await hasText('Dodaj pierwsze zadanie');
  await browser('open', `${url}/my-tasks?widok=archiwum`);
  await hasText('Karta testowa E2E — szczegóły zapisane');

  await browser('eval', 'localStorage.clear(); sessionStorage.clear();');
  await register('other@example.test');
  await browser('open', `${url}/my-tasks`);
  await hasText('Dodaj pierwszą kolumnę');
  await browser('open', `${url}/my-tasks?widok=archiwum`);
  await hasText('Archiwum jest puste.');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Karta testowa E2E'), 'Another account cannot see the owner card');
  await browser('open', `${url}/today`);
  await hasText('Trzy priorytety');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Karta testowa E2E'), 'Priorities are isolated between accounts');
  await browser('screenshot', resolve(artifacts, 'other.png'));
}
