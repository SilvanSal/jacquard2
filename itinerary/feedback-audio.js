/* Local PCM tap. Only active after an explicit microphone permission request. */
class FeedbackPCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frames = new Float32Array(4096);
    this.offset = 0;
    this.port.onmessage = (event) => {
      if (event.data === 'flush') { this.flush(); this.port.postMessage({done: true}); }
    };
  }
  flush() {
    if (this.offset) {
      const chunk = this.frames.slice(0, this.offset);
      this.port.postMessage({samples: chunk}, [chunk.buffer]);
      this.offset = 0;
    }
  }
  process(inputs) {
    const channels = inputs[0];
    if (channels && channels.length) {
      for (let i = 0; i < channels[0].length; i++) {
        let value = 0;
        for (const channel of channels) value += channel[i] || 0;
        this.frames[this.offset++] = value / channels.length;
        if (this.offset === this.frames.length) this.flush();
      }
    }
    return true;
  }
}
registerProcessor('feedback-pcm', FeedbackPCM);
