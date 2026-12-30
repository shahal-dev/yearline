import { build, emptyRaw, readFile } from './timeline.ts';
self.onmessage = async (e: MessageEvent<File[]>) => {
  try {
    const raw = emptyRaw();
    for (const f of e.data) readFile(JSON.parse(await f.text()), raw);
    const tl = build(raw);
    postMessage(tl.legs.length ? { tl } : { error: 'empty' });
  } catch (x) { postMessage({ error: x instanceof SyntaxError ? 'json' : (x as Error).message }); }
};
