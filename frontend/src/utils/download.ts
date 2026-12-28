/** Hands a file in memory to the browser as a download, then frees it. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking at once can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Show the PDF in a tab opened by the click, retaining it while the native viewer is open. */
export function showPdf(preview: Window, blob: Blob): void {
  if (preview.closed) return;
  const url = URL.createObjectURL(blob);
  preview.location.replace(url);
  const check = window.setInterval(() => {
    if (!preview.closed) return;
    URL.revokeObjectURL(url);
    window.clearInterval(check);
  }, 5000);
}
