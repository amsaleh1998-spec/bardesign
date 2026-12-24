interface Downloads {
  save(f: { filename: string; data: Blob | ArrayBuffer }): Promise<unknown>;
}
interface Host {
  use(name: 'downloads'): Promise<Downloads | null>;
}
const host = (globalThis as { claude?: Host }).claude;
const hosted: Promise<Downloads | null> | null = host?.use ? host.use('downloads').catch(() => null) : null;

/** Hand a file to the person: through the host page when embedded, else a normal download. */
export async function saveFile(filename: string, data: ArrayBuffer) {
  const blob = new Blob([data], { type: 'model/stl' });
  if (hosted) {
    const d = await hosted;
    if (!d) throw new Error('Downloads are not available in this view. Open the app on its own page.');
    await d.save({ filename, data: blob });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
