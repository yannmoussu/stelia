import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred, userId } from '../test/fixtures';
import { AudioImport } from './AudioImport';
import { encode } from './wav';

vi.mock('../auth/context', () => ({ useAuth: () => ({ session:{ user:{id:'123e4567-e89b-42d3-a456-426614174002'} } }) }));
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const track = { stop:vi.fn(), onended:null };
  const stream = { getTracks:()=>[track] };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  vi.stubGlobal('navigator', { mediaDevices:{getUserMedia} });
  const port = { onmessage:null as null|((message:{data:Float32Array})=>void), close:vi.fn() };
  const close=vi.fn().mockResolvedValue(undefined);
  const addModule=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('AudioContext', class {
    close=close;
    audioWorklet={ addModule };
    createMediaStreamSource(){ return {connect:()=>({connect:vi.fn()})}; }
    async resume(){}
  });
  vi.stubGlobal('AudioWorkletNode', class { port=port; disconnect=vi.fn(); });
  const fetch=vi.fn().mockResolvedValue(Response.json({text:'Test de transcription'}));
  vi.stubGlobal('fetch',fetch);
  const append=vi.fn(), busy=vi.fn();
  const view=render(<AudioImport disabled={false} onFinalSegment={append} onActivityChange={busy}/>);
  const start=()=>fireEvent.click(screen.getByText('Dicter'));
  return { track, stream, getUserMedia, port, close, addModule, fetch, append, busy, view, start };
}

describe('Server transcription',()=>{
  it('cancels a pending permission request and stops late streams',async()=>{
    const { getUserMedia,stream,track,fetch,busy,start }=setup();
    const access=deferred<typeof stream>();
    getUserMedia.mockReturnValue(access.promise);
    start();
    fireEvent.click(screen.getByText('Annuler'));
    await screen.findByText('Dicter');
    await act(async()=>access.resolve(stream));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(busy).toHaveBeenLastCalledWith(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('releases the microphone even if the audio module stalls',async()=>{
    const {addModule,close,track,fetch,start}=setup();
    addModule.mockReturnValue(new Promise(()=>{}));
    start();
    await waitFor(()=>expect(addModule).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByText('Annuler'));
    await screen.findByText('Dicter');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(track.onended).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('sends one WAV to the current account and accepts one final segment',async()=>{
    const {port,track,append,fetch,start}=setup();
    start();
    const stop=await screen.findByText(/Arrêter/);
    const late=port.onmessage!;
    act(()=>late({data:new Float32Array(16000)}));
    fireEvent.click(stop);
    await screen.findByText('Dicter');
    act(()=>late({data:new Float32Array(1)}));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(port.close).toHaveBeenCalledOnce();
    expect(port.onmessage).toBeNull();
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/transcribe',expect.objectContaining({
      body:expect.objectContaining({size:32044,type:'audio/wav'}),
      headers:expect.objectContaining({'X-Stelia-User':userId,'Idempotency-Key':expect.any(String)}),
    }));
    expect(append).toHaveBeenCalledExactlyOnceWith('Test de transcription');
    expect(encode(new Float32Array(2)).size).toBe(48);
  });
  it('cancels the upload on unmount and discards late results',async()=>{
    const {port,append,fetch,view,start}=setup();
    const response=deferred<Response>();
    fetch.mockReturnValue(response.promise);
    start();
    const stop=await screen.findByText(/Arrêter/);
    act(()=>port.onmessage!({data:new Float32Array(200)}));
    fireEvent.click(stop);
    await waitFor(()=>expect(fetch).toHaveBeenCalledOnce());
    view.unmount();
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true);
    await act(async()=>response.resolve(Response.json({text:'Late'})));
    expect(append).not.toHaveBeenCalled();
  });
});
