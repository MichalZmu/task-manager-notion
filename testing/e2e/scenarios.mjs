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
  const register = async email => {
    await browser('open', `${url}/auth/login?mode=register`);
    await browser('wait', '#email');
    await browser('fill', '#email', email);
    await browser('fill', '#password', password);
    await browser('fill', '#confirmPassword', password);
    await browser('click', 'form button[type=submit]');
    await browser('wait', '--url', '**/habitica-tasks');
  };
  await register(user);
  // Exercise password login separately from automatic registration login.
  await browser('eval', 'localStorage.clear(); sessionStorage.clear();');
  await browser('open', `${url}/auth/login`);
  await browser('wait', '#email');
  await browser('fill', '#email', user);
  await browser('fill', '#password', password);
  await browser('click', 'form button[type=submit]');
  await browser('wait', '--url', '**/habitica-tasks');
  await browser('open', `${url}/my-tasks`);
  await hasText('Dodaj pierwszą kolumnę');
  for (const name of ['Do zrobienia', 'W toku']) {
    await browser('click', '#my-tasks-add-column');
    await browser('wait', '#my-tasks-column-name');
    await browser('fill', '#my-tasks-column-name', name);
    await browser('press', 'Enter');
    await browser('wait', '--fn', "!document.querySelector('#my-tasks-column-name')");
    await hasText(name);
  }
  await browser('click', '.lane:first-child .add-card');
  await browser('wait', '#my-tasks-new-task-title');
  await browser('fill', '#my-tasks-new-task-title', 'Karta testowa E2E');
  await browser('press', 'Enter');
  await browser('wait', '#own-task-title');
  await click('Zamknij kartę');
  await browser('wait', '--fn', "!document.querySelector('.p-drawer-mask')");
  await click('Opcje zadania: Karta testowa E2E');
  await menu('Przenieś do: W toku');
  await browser('wait', '--fn', "document.querySelector('.lane:nth-child(2) .task-title')?.textContent.includes('Karta testowa E2E') === true");
  await browser('reload');
  await browser('wait', '--fn', "document.querySelector('.lane:nth-child(2) .task-title')?.textContent.includes('Karta testowa E2E') === true");

  await click('Opcje zadania: Karta testowa E2E');
  await menu('Przypnij do Dzisiaj');
  await browser('open', `${url}/today`);
  await hasText('Karta testowa E2E');
  await browser('reload');
  await hasText('Karta testowa E2E');

  await browser('open', `${url}/my-tasks`);
  await browser('wait', '.task-title');
  await click('Opcje zadania: Karta testowa E2E');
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

  await browser('eval', 'localStorage.clear(); sessionStorage.clear();');
  await register('other@example.test');
  await browser('open', `${url}/my-tasks`);
  await hasText('Dodaj pierwszą kolumnę');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Karta testowa E2E'), 'Another account cannot see the owner card');
  await browser('open', `${url}/today`);
  await hasText('Trzy priorytety');
  assert.ok(!(await browser('get', 'text', 'body')).includes('Karta testowa E2E'), 'Priorities are isolated between accounts');
  await browser('screenshot', resolve(artifacts, 'other.png'));
}
