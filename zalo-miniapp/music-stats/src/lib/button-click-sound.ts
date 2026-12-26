import { BROWSER_PREVIEW, IOS_APP, MAC_APP } from '@/config';
import { nativePlayerSnapshot } from '@/lib/native-player';
import cassetteButtonUrl from '@/assets/sounds/cassette-button.wav?url';

let context: AudioContext | undefined;
let sample: Promise<AudioBuffer> | undefined;
let activeSource: AudioBufferSourceNode | undefined;
let decodedSample: AudioBuffer | undefined;

function prepareClickSample() {
  context ??= new AudioContext();
  const audio = context;
  sample ??= fetch(cassetteButtonUrl).then(response => {
    if (!response.ok) throw new Error('Button sample unavailable');
    return response.arrayBuffer();
  }).then(bytes => audio.decodeAudioData(bytes)).then(decoded => { decodedSample = decoded; return decoded; }).catch(error => { sample = undefined; throw error; });
  return { audio, buffer: sample };
}

function nativeButtonSound() {
  return (MAC_APP || IOS_APP) && (window as Window & {webkit?: {messageHandlers?: {cassetteButton?: {postMessage(value: string): void}}}}).webkit?.messageHandlers?.cassetteButton;
}

function musicIsPlaying() {
  // Preview's simulated Stand Ablaze is visual only, not actual audio playback.
  if (BROWSER_PREVIEW && !IOS_APP && !MAC_APP) return false;
  return !!nativePlayerSnapshot().state?.nowPlaying?.playing;
}

/** User-supplied cassette click, never layered over music playback. */
export function playButtonClickSound() {
  if (musicIsPlaying()) return;
  try {
    const nativeSound = nativeButtonSound();
    if (nativeSound) { nativeSound.postMessage('play'); return; }
    const requestedAt = performance.now();
    const { audio, buffer } = prepareClickSample();
    const play=(decoded:AudioBuffer)=>{
      if (musicIsPlaying() || audio.state !== 'running'
          || performance.now() - requestedAt > 250) return;
      activeSource?.stop();
      const source = audio.createBufferSource();
      const gain = audio.createGain();
      source.buffer = decoded;
      gain.gain.value = .35;
      source.connect(gain);gain.connect(audio.destination);activeSource = source;
      source.onended = () => {
        source.disconnect(); gain.disconnect();
        if (activeSource === source) activeSource = undefined;
      };
      // The bundled sample is already trimmed to the mechanical attack.
      source.start(0);
    };
    if(audio.state==='running'&&decodedSample){play(decodedSample);return;}
    const resume = audio.state !== 'running' ? audio.resume() : Promise.resolve();
    void Promise.all([resume, buffer]).then(([,decoded])=>play(decoded)).catch(()=>{});
  } catch { /* Optional feedback must never block the selected mode. */ }
}

/** Use the completed click gesture on every platform; never consume a failed pointerdown attempt. */
export function installButtonClickSounds() {
  try { if (!nativeButtonSound()) void prepareClickSample().buffer.catch(() => {}); } catch {}
  const target=(event:Event)=>{
    const button=event.target instanceof Element?event.target.closest<HTMLButtonElement>('button'):null;
    if(!button||button.disabled||button.getAttribute('aria-disabled')==='true')return null;
    // The shared visual mixin opts in every matching control, including new ones.
    return getComputedStyle(button).getPropertyValue('--mechanical-button-sound').trim()==='cassette'?button:null;
  };
  const handleClick=(event:MouseEvent)=>{
    const button=target(event);if(!button)return;
    playButtonClickSound();
  };
  document.addEventListener('click',handleClick,true);
  return()=>{
    document.removeEventListener('click',handleClick,true);
  };
}
