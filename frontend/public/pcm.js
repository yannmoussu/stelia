// Same-origin AudioWorklet. The microphone is never played back.
class Dictation extends AudioWorkletProcessor {
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (mono) this.port.postMessage(mono);
    return true;
  }
}
registerProcessor('dictation', Dictation);
