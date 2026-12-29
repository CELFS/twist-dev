export function copyGesture(text: string, html?: string) {
  // A trusted copy gesture works without granting the renderer clipboard read access.
  let copied = false;
  function copy(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    if (html !== undefined) event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    copied = true;
  }
  document.addEventListener('copy', copy);
  try { return document.execCommand('copy') && copied; }
  finally { document.removeEventListener('copy', copy); }
}
