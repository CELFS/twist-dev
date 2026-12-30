function copyGesture(text: string, html?: string) {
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

export async function writeClipboard(text: string, html?: string) {
  if (typeof document.execCommand === 'function' && copyGesture(text, html)) return;
  if (html === undefined) return navigator.clipboard.writeText(text);
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }),
  })]);
}
