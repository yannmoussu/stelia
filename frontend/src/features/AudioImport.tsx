import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Mic, Square, Upload } from 'lucide-react';
import { z } from 'zod';
import { MAX_TRANSCRIPT_LENGTH } from '@stelia/contracts';
import type { RecorderHandle } from '../components/recorder/RecorderPanel';
import { useAuth } from '../auth/context';
import { errorMessage, request } from '../services/http';
import { encode, maxSamples, normalise } from './wav';

interface Props {
  onFinalSegment: (s:string)=>void;
  disabled: boolean;
  onActivityChange: (busy:boolean)=>void;
}
interface Operation {
  abort: AbortController;
  stop: () => void;
  release: () => void;
  result: Promise<void>;
}
export const AudioImport = forwardRef<RecorderHandle,Props>(function AudioImport({onFinalSegment,disabled,onActivityChange},ref) {
  const {session} = useAuth();
  const operation = useRef<Operation|null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [phase,setPhase] = useState<'idle'|'starting'|'recording'|'sending'>('idle');
  const [error,setError] = useState('');
  const [duration,setDuration] = useState(0);
  useEffect(()=>()=> {
    const op=operation.current;
    operation.current=null;
    op?.abort.abort();
    op?.release();
    op?.stop();
  },[]);
  useImperativeHandle(ref,()=>({
    stop() {
      const current=operation.current;
      current?.stop();
      return current?.result ?? Promise.resolve();
    }
  }),[]);

  const begin = (file?:File) => {
    if (operation.current || disabled || !session) return;
    let finish!: () => void;
    const stopped = new Promise<void>(resolve => {finish=resolve;});
    let stopRequested = false;
    const op: Operation = {abort:new AbortController(),stop:()=>{stopRequested=true;finish();},release:()=>{},result:Promise.resolve()};
    operation.current=op;
    const current=()=>operation.current===op;
    setError(''); onActivityChange(true); setDuration(0); setPhase(file?'sending':'starting');

    const capture = async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone indisponible. Importez un enregistrement ou saisissez vos observations.');
      const access = navigator.mediaDevices.getUserMedia({audio:{channelCount:1}});
      void access.then(stream=>{if (!current() || stopRequested) stream.getTracks().forEach(t=>t.stop());},()=>{});
      const stream = await Promise.race([access,stopped]);
      if (!stream || !current() || stopRequested) return;
      const tracks=stream.getTracks();
      op.release=()=>tracks.forEach(t=>t.stop());
      const audio=new AudioContext({sampleRate:16000});
      let processor: AudioWorkletNode | undefined;
      op.release=()=>{
        if (processor) {
          processor.port.onmessage=null;
          processor.port.close();
          processor.disconnect();
        }
        tracks.forEach(t=>{ t.onended=null; t.stop(); });
        void audio.close().catch(()=>undefined);
      };
      tracks.forEach(t=>{ t.onended=op.stop; });
      await Promise.race([audio.audioWorklet.addModule('/pcm.js'), stopped]);
      if(!current() || stopRequested) return;
      const samples=new Float32Array(maxSamples);
      let count=0;
      const node=new AudioWorkletNode(audio,'dictation',{channelCount:1,channelCountMode:'explicit'});
      processor=node;
      node.port.onmessage=({data}:{data:Float32Array})=>{
        if (!current() || stopRequested) return;
        const chunk=data.subarray(0,maxSamples-count);
        samples.set(chunk,count);
        count+=chunk.length;
        setDuration(Math.floor(count/16000));
        if(count>=maxSamples) op.stop();
      };
      audio.createMediaStreamSource(stream).connect(node).connect(audio.destination);
      await Promise.race([audio.resume(),stopped]);
      if(!current() || stopRequested) return;
      setPhase('recording');
      await stopped;
      if (!current()) return;
      if (!count) throw new Error('Aucun son capturé.');
      return encode(samples.subarray(0,count));
    };
    op.result=(async()=>{
      const body = file ? await normalise(file) : await capture();
      if (!current() || !body) return;
      op.release(); op.release=()=>{};
      setPhase('sending');
      const value=await request('/transcribe',z.object({text:z.string().min(1).max(MAX_TRANSCRIPT_LENGTH)}),{
        body,method:'POST',signal:op.abort.signal,timeoutMs:100_000,
        headers:{'Content-Type':'audio/wav','X-Stelia-User':session.user.id,'Idempotency-Key':crypto.randomUUID()},
      });
      if(current()) onFinalSegment(value.text);
    })().catch((cause:unknown)=>{
      if(!current()) return;
      const message=cause instanceof DOMException ? 'Vérifiez le fichier audio ou l’autorisation du micro.' : errorMessage(cause);
      setError(message);
      throw new Error(message);
    }).finally(()=>{
      if (!current()) return;
      op.release(); operation.current=null;
      setPhase('idle'); onActivityChange(false);
    });
    // Click-driven operations surface errors here. Workspace.stop also awaits the original promise.
    void op.result.catch(()=>undefined);
  };
  return <div className="space-y-3">
    <p className="text-sm text-slate-600">À l’arrêt ou à l’import, le son sera envoyé au service de transcription configuré. 10 minutes maximum par enregistrement.</p>
    <div className="flex items-center flex-wrap gap-3">
      <button type="button" className="glass-action" disabled={disabled || phase==='sending'}
        onClick={()=>operation.current ? operation.current.stop() : begin()}>
        {phase==='idle'? <Mic size={17}/>:<Square size={15}/>}
        {phase==='idle'?'Dicter':phase==='sending'?'Transcription…':phase==='starting'?'Annuler':'Arrêter · '+duration+' s'}
      </button>
      <input hidden type="file" ref={upload} accept=".wav,audio/wav" aria-label="Fichier WAV" onChange={event=>{
        const file=event.target.files?.[0]; event.target.value=''; if(file) begin(file);
      }}/>
      <button type="button" disabled={disabled||phase!=='idle'} className="inline-flex items-center gap-2 text-sm text-brand-blue" onClick={()=>upload.current?.click()}><Upload size={15}/>Importer un WAV</button>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
});
