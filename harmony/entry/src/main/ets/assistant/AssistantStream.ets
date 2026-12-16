interface StreamDelta { content?: string; }
interface StreamChoice { delta: StreamDelta; finish_reason?: string | null; }
interface StreamEnvelope { choices: StreamChoice[]; }

/** Chat-completion SSE only: never render provider error bodies or reasoning fields. */
export class AssistantStream {
  private pending: string = '';
  private text: string = '';
  private ended: boolean = false;
  private completed: boolean = false;
  push(value: string): string {
    this.pending += value;
    if (this.pending.length > 262144) throw new Error('response');
    let match: RegExpExecArray | null = /\r?\n\r?\n/.exec(this.pending);
    while (match !== null) {
      const event: string = this.pending.slice(0, match.index).replace(/\r/g, '');
      this.pending = this.pending.slice(match.index + match[0].length);
      const data: string = event.split('\n').filter((line: string) => line.startsWith('data:'))
        .map((line: string) => line.slice(5).trimStart()).join('\n');
      if (data) this.consume(data);
      match = /\r?\n\r?\n/.exec(this.pending);
    }
    return this.text;
  }
  private consume(data: string): void {
    if (this.ended) throw new Error('response');
    if (data === '[DONE]') { this.ended = true; return; }
    const value: StreamEnvelope = JSON.parse(data) as StreamEnvelope;
    if (!Array.isArray(value.choices)) throw new Error('response');
    if (!value.choices.length) return;
    const choice: StreamChoice = value.choices[0];
    if (typeof choice.delta !== 'object' || choice.delta === null) throw new Error('response');
    if (choice.delta.content !== undefined && choice.delta.content !== null) {
      if (typeof choice.delta.content !== 'string' || this.completed) throw new Error('response');
      this.text += choice.delta.content;
      if (this.text.length > 65536) throw new Error('response');
    }
    if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
      if (choice.finish_reason !== 'stop') throw new Error('response');
      this.completed = true;
    }
  }
  finish(): string {
    if (!this.ended || !this.completed || !this.text.trim() || this.pending.trim()) throw new Error('response');
    return this.text;
  }
}
