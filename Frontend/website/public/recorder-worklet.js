class SonaraRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const channels = inputs[0];
    if (channels && channels.length && channels[0].length) {
      const samples = new Float32Array(channels[0].length);
      for (const channel of channels) {
        for (let i = 0; i < channel.length; i++) samples[i] += channel[i] / channels.length;
      }
      this.port.postMessage(samples.buffer, [samples.buffer]);
    }
    return true;
  }
}
registerProcessor('sonara-recorder', SonaraRecorder);
