// Runs on the audio thread: forwards each block of mono samples to the page.
class WavRecorderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel?.length) this.port.postMessage(channel.slice(0)); // copy: the buffer is reused
    return true;
  }
}
registerProcessor("wav-recorder", WavRecorderProcessor);
