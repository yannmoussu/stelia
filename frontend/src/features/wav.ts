const rate = 16000;
export const maxSamples = rate * 600;
export function encode(samples: Float32Array) {
  const size = samples.length * 2;
  const buffer = new ArrayBuffer(44 + size);
  const bytes = new DataView(buffer);
  function tag(at: number, name: string) {
    for (let i=0;i<name.length;i++) bytes.setUint8(at+i,name.charCodeAt(i));
  }
  tag(0,'RIFF'); bytes.setUint32(4,size+36,true); tag(8,'WAVEfmt ');
  bytes.setUint32(16,16,true); bytes.setUint16(20,1,true); bytes.setUint16(22,1,true);
  bytes.setUint32(24,rate,true); bytes.setUint32(28,rate*2,true);
  bytes.setUint16(32,2,true); bytes.setUint16(34,16,true);
  tag(36,'data'); bytes.setUint32(40,size,true);
  samples.forEach((v,i)=>bytes.setInt16(44+2*i,Math.round(32767*Math.min(1,Math.max(-1,v))),true));
  return new Blob([buffer],{type:'audio/wav'});
}

// Decode and normalise locally to remove tags (including identifying file names).
export async function normalise(file: File) {
  if (file.size > 64_000_000) throw new Error('Choisissez un enregistrement de moins de 64 Mo.');
  const decoder = new OfflineAudioContext(1,1,rate);
  const track = await decoder.decodeAudioData(await file.arrayBuffer());
  if (!track.length || track.length > maxSamples) throw new Error('La durée maximale est de 10 minutes.');
  const mono = new Float32Array(track.length);
  for (let channel=0;channel<track.numberOfChannels;channel++) {
    track.getChannelData(channel).forEach((value,i)=> { mono[i] += value / track.numberOfChannels; });
  }
  return encode(mono);
}
