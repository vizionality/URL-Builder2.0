// One-click copy for every page. Where the browser refuses (a page that isn't
// https, or a denied permission), the text shows in a prompt to copy by hand,
// and the result is false so the button doesn't say "Copied".
export async function copyText(text: string, ask = "Copy this:"): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt(ask, text);
    return false;
  }
}
