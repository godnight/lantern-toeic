/** A verified resource request or its bytes failed; cancellation has a different type. */
export class NaturalAudioUnavailableError extends Error {
 readonly kind='natural-audio-unavailable';
 constructor(message:string){super(message);this.name='NaturalAudioUnavailableError';}
}
export function isNaturalAudioUnavailable(error:unknown):error is NaturalAudioUnavailableError{
 return error instanceof NaturalAudioUnavailableError;
}
