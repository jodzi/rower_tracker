function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // Service worker registration failure should not block app startup.
    });
  });
}

function mountShell(root: HTMLElement): void {
  const shell = document.createElement('main');
  shell.className = 'app-shell';

  const card = document.createElement('section');
  card.className = 'shell-card';

  const title = document.createElement('h1');
  title.className = 'shell-title';
  title.textContent = 'Rower Tracker';

  const subtitle = document.createElement('p');
  subtitle.className = 'shell-subtitle';
  subtitle.textContent = 'Ready to connect';

  card.append(title, subtitle);
  shell.append(card);
  root.replaceChildren(shell);
}

const appRoot = document.getElementById('app');
if (appRoot) {
  mountShell(appRoot);
}

registerServiceWorker();
