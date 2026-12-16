// Build offline PCM from the same oscillator, envelopes and seed as the web pads.
import {voice} from '../static/studio-app/pads.js';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';

const rate=44100;
for (let id=0;id<64;id++) {
  const pcm=voice(id%16,id>>4,rate);
  const bytes=pcm.length*2;
  const wav=Buffer.alloc(44+bytes);
  wav.write('RIFF'); wav.writeUInt32LE(36+bytes,4);
  wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write('data',36); wav.writeUInt32LE(bytes,40);
  let peak=0;
  pcm.forEach((x,i)=>{
    if (!Number.isFinite(x) || Math.abs(x)>1) throw Error('Invalid sample '+id);
    peak=Math.max(peak,Math.abs(x));
    wav.writeInt16LE(Math.round(32767*x),44+i*2);
  });
  if (peak<.05) throw Error('Silent pad '+id);
  writeFileSync(join(process.argv[2],id+'.wav'),wav);
}
