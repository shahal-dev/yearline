export interface Track { id: string; title: string; by: string; mood: string }
// All four are CC0 (public domain dedication); sources are listed in public/music/LICENSES.md
export const TRACKS: Track[] = [
  { id: 'la-montagne', title: 'La montagne', by: 'Komiku', mood: 'Bright and joyful' },
  { id: 'brave-journey', title: 'Brave Journey', by: 'SterlingRay', mood: 'Hopeful indie, guitar and drums' },
  { id: 'sunset-plains', title: 'Sunset Plains', by: 'Yoiyami', mood: 'Gentle guitar' },
  { id: 'vaporware', title: 'Vaporware', by: 'The Cynic Project', mood: 'Calm piano' },
];
export const trackUrl = (id: string) => `/music/${id}.mp3`;

export async function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  // some browsers never answer for a format they can't read
  return Promise.race([new OfflineAudioContext(2, 1, 48000).decodeAudioData(data), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 25000))]);
}

/** Fit a song to the film: loop with a crossfade if it is short, and fade out with the closing card. */
export function fitMusic(song: AudioBuffer, seconds: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * 48000), 48000), out = ctx.createGain(), fade = Math.min(3.5, seconds / 3);
  out.connect(ctx.destination);
  out.gain.setValueAtTime(0, 0); out.gain.linearRampToValueAtTime(1, Math.min(0.6, seconds / 4)); out.gain.setValueAtTime(1, seconds - fade); out.gain.linearRampToValueAtTime(0, seconds);
  const cross = Math.min(2.5, song.duration / 4);
  for (let at = 0; at < seconds; at += song.duration - cross) {
    const src = ctx.createBufferSource(), g = ctx.createGain(), end = at + song.duration; src.buffer = song; src.connect(g).connect(out);
    if (at > 0) { g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(1, at + cross); }
    if (end < seconds) { g.gain.setValueAtTime(1, end - cross); g.gain.linearRampToValueAtTime(0, end); }
    src.start(at);
  }
  return ctx.startRendering();
}
export function slice(b: AudioBuffer, from: number, to: number): AudioBuffer {
  const a = Math.round(from * b.sampleRate), z = Math.min(b.length, Math.round(to * b.sampleRate)), out = new AudioBuffer({ numberOfChannels: b.numberOfChannels, length: Math.max(1, z - a), sampleRate: b.sampleRate });
  for (let c = 0; c < b.numberOfChannels; c++) out.copyToChannel(b.getChannelData(c).subarray(a, z), c);
  return out;
}
