export async function copyText(text, toast) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied to clipboard.", "success", 2000);
  } catch {
    toast("Copy failed. Select the text and copy manually.", "error");
  }
}
