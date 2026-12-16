// Inline before the application bundle in both Harmony web builds. Never read
// an account, owner-specific preference, or theme artwork during bootstrap.
const initialCanvas = `<script>
try {
  if (window.top === window && location.origin === 'https://lantern.local' &&
      location.pathname === '/' && localStorage.getItem('lantern.launch-tone') === 'dark') {
    const root = document.documentElement;
    root.dataset.uiTheme = 'night';
    root.style.colorScheme = 'dark';
    root.style.backgroundColor = 'var(--ui-canvas,#181a19)';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content','#181a19');
  }
} catch {}
</script>`;

export function withLaunchScreen(html) {
  const slot = '<div id="root">';
  if (!html.includes('<title>') || !html.includes(slot)) throw Error('Missing native web entry');
  return html.replace('<title>', initialCanvas + '<title>').replace(slot,
    '<script>document.body.dataset.uiTheme=document.documentElement.dataset.uiTheme</script>' + slot);
}
