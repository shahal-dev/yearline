import { AudioBufferSource, BufferTarget, CanvasSource, canEncodeAudio, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeVideo, Quality } from 'mediabunny';
import { makeFilm, type Film } from './film.ts';
import { NAME, LINK } from './brand.ts';
import { drawHud } from './hud.ts';
import { fitMusic, slice } from './music.ts';
import { MapView, type ColorBy } from './mapview.ts';

export const SHAPES = { wide: { w: 960, h: 540, name: 'Landscape' }, tall: { w: 540, h: 960, name: 'Portrait' }, square: { w: 540, h: 540, name: 'Square' } };

// Quantizer 28 is hard to tell from near-lossless on this imagery at well under half the size.
// The bitrate is only used where an encoder can't hold a steady quality.
const LOOK = { avc: new Quality({ quantizer: 28, bitrate: 10e6 }), hevc: new Quality({ quantizer: 28, bitrate: 6.5e6 }), vp9: new Quality({ bitrate: 7e6 }) };
export const canEncodeSmallest = (shape: keyof typeof SHAPES) => canEncodeVideo('hevc', { width: SHAPES[shape].w * 2, height: SHAPES[shape].h * 2, quality: LOOK.hevc }).catch(() => false);

export async function canSave(shape: keyof typeof SHAPES) {
  const size = { width: SHAPES[shape].w * 2, height: SHAPES[shape].h * 2 };
  return 'VideoEncoder' in window && ((await canEncodeVideo('avc', size)) || (await canEncodeVideo('vp9', size)));
}

/** Render frame by frame rather than filming the screen, so a slow laptop still makes a smooth video. */
export async function saveVideo(src: Film, target: number, by: ColorBy, shape: keyof typeof SHAPES, tick: (f: number) => void, signal: AbortSignal, fps = 30, range?: [number, number], song?: AudioBuffer | null, smallest = false): Promise<{ blob: Blob; ext: string } | null> {
  const { w, h } = SHAPES[shape], R = 2, size = { width: w * R, height: h * R };
  if (!('VideoEncoder' in window)) throw new Error('no-encoder');
  const hevc = smallest && (await canEncodeSmallest(shape)), mp4 = hevc || (await canEncodeVideo('avc', size)), webm = !mp4 && (await canEncodeVideo('vp9', size));
  if (!mp4 && !webm) throw new Error('no-encoder');
  const el = document.createElement('div'); el.style.cssText = `position:fixed;left:-9999px;top:0;width:${w}px;height:${h}px`; document.body.append(el);
  const view = new MapView(el, R), film = makeFilm(src.year, src.yearNo, { w, h }, target);
  const out = Object.assign(document.createElement('canvas'), size), hud = Object.assign(document.createElement('canvas'), size), c = out.getContext('2d')!, hc = hud.getContext('2d')!;
  hc.scale(R, R);
  const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target: new BufferTarget() });
  const video = new CanvasSource(out, { codec: hevc ? 'hevc' : mp4 ? 'avc' : 'vp9', quality: LOOK[hevc ? 'hevc' : mp4 ? 'avc' : 'vp9'], keyFrameInterval: 4, latencyMode: 'quality' });
  output.addVideoTrack(video, { frameRate: fps });
  output.setMetadataTags({ title: `${NAME} ${src.yearNo}`, comment: `Made with ${LINK}` });
  const from = range?.[0] ?? 0, to = Math.min(range?.[1] ?? film.dur, film.dur);
  let audio: AudioBufferSource | undefined, music: AudioBuffer | undefined;
  if (song) {
    music = await fitMusic(song, to - from);
    // Firefox and Linux browsers have no AAC encoder of their own, so bring one
    if (mp4 && !(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000 }))) (await import('@mediabunny/aac-encoder')).registerAacEncoder();
    audio = new AudioBufferSource({ codec: mp4 ? 'aac' : 'opus', bitrate: 160e3 }); output.addAudioTrack(audio);
  }
  try {
    await view.setFilm(film); view.setColor(by); await output.start();
    const a = Math.floor(from * fps), b = Math.ceil(to * fps);
    for (let i = a; i < b; i++) {
      if (signal.aborted) { await output.cancel(); return null; }
      while (document.hidden && !signal.aborted) await new Promise((r) => setTimeout(r, 300)); // hidden tabs don't draw: wait
      const t = i / fps; view.warm(t + 1); view.warm(t + 2.5);
      await view.seek(t); view.map.redraw(); await view.settled(i === a ? 20000 : 10000); view.map.redraw();
      drawHud(hc, w, h, film, t, view.map, by, true);
      c.drawImage(view.map.getCanvas(), 0, 0, size.width, size.height); c.drawImage(hud, 0, 0);
      if (audio && music && (i - a) % fps === 0 && (i - a) / fps < music.duration) await audio.add(slice(music, (i - a) / fps, (i - a) / fps + 1));
      await video.add((i - a) / fps, 1 / fps); tick((i - a + 1) / (b - a));
    }
    await output.finalize();
    return { blob: new Blob([(output.target as BufferTarget).buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' }), ext: mp4 ? 'mp4' : 'webm' };
  } finally { view.map.remove(); el.remove(); }
}
