// Reads a stream of JSON lines (the AI routes stream their answers this way),
// calling onLine with each object as it arrives. A broken line is skipped.
export async function readJsonLines(body: ReadableStream<Uint8Array>, onLine: (o: Record<string, unknown>) => void): Promise<void> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const take = (line: string) => {
    if (!line.trim()) return;
    try {
      onLine(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // A broken line: skip it.
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      take(buf.slice(0, i));
      buf = buf.slice(i + 1);
    }
    if (done) break;
  }
  take(buf + dec.decode());
}
