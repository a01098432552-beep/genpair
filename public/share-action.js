export async function shareOrCopy({ title, text, url }, { useShare = true } = {}) {
  if (useShare && typeof navigator.share === 'function') {
    try { await navigator.share({ title, text, ...(url ? { url } : {}) }); return '공유했어요.'; }
    catch (error) { if (error.name === 'AbortError') return ''; }
  }
  const value = [text, url].filter(Boolean).join('\n');
  try { await navigator.clipboard.writeText(value); return '복사했어요.'; }
  catch { return value; }
}
