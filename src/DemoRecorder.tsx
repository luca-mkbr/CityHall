import { useEffect, useRef, useState } from 'react';
import { Circle, Download, Square } from 'lucide-react';

const durationSeconds = 90;

export default function DemoRecorder({ onRecordingStarted }: { onRecordingStarted: () => () => void }) {
  const [phase, setPhase] = useState<'idle' | 'choosing' | 'recording' | 'saving'>('idle');
  const [remaining, setRemaining] = useState(durationSeconds);
  const [error, setError] = useState('');
  const [file, setFile] = useState<{ url: string; name: string }>();
  const stopCapture = useRef<() => void>(undefined);
  const cleanupCapture = useRef<() => void>(undefined);
  const recordingUrl = useRef<string>(undefined);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cleanupCapture.current?.();
      if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
    };
  }, []);

  async function start(playDemo: boolean) {
    setError('');
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      setError('Screen recording requires a supported desktop browser. Open CityHall in Chrome or Edge over HTTPS or localhost.');
      return;
    }

    setPhase('choosing');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const releaseStream = () => stream?.getTracks().forEach((track) => track.stop());
      if (!mounted.current) {
        releaseStream();
        return;
      }

      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const video = stream.getVideoTracks()[0];
      let timeout: number;
      let interval: number;
      let failed = false;
      let stopPlayback: (() => void) | undefined;
      const close = () => {
        window.clearTimeout(timeout);
        window.clearInterval(interval);
        video.removeEventListener('ended', stop);
        stopCapture.current = undefined;
        cleanupCapture.current = undefined;
        releaseStream();
        stopPlayback?.();
        stopPlayback = undefined;
      };
      const stop = () => {
        if (recorder.state === 'inactive') return;
        setPhase('saving');
        recorder.stop();
        close();
      };

      cleanupCapture.current = () => {
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
        close();
      };
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onerror = () => {
        failed = true;
        close();
        setError('Recording failed. Choose the CityHall tab and try again.');
        setPhase('idle');
      };
      recorder.onstop = () => {
        if (!mounted.current || failed) return;
        close();
        setPhase('idle');
        if (!chunks.length) {
          setError('No video was captured. Start another recording and let it run briefly before stopping.');
          return;
        }

        const type = recorder.mimeType || chunks[0].type || 'video/webm';
        const url = URL.createObjectURL(new Blob(chunks, { type }));
        const name = 'cityhall-demo.' + (type.includes('mp4') ? 'mp4' : 'webm');
        if (recordingUrl.current) URL.revokeObjectURL(recordingUrl.current);
        recordingUrl.current = url;
        setFile({ url, name });

        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        document.body.append(link);
        link.click();
        link.remove();
      };

      recorder.start(1000);
      const deadline = performance.now() + durationSeconds * 1000;
      interval = window.setInterval(() => {
        setRemaining(Math.max(0, Math.ceil((deadline - performance.now()) / 1000)));
      }, 250);
      timeout = window.setTimeout(stop, durationSeconds * 1000);
      video.addEventListener('ended', stop);
      stopCapture.current = stop;
      setRemaining(durationSeconds);
      setPhase('recording');
      if (playDemo) stopPlayback = onRecordingStarted();
    } catch (failure) {
      if (cleanupCapture.current) cleanupCapture.current();
      else stream?.getTracks().forEach((track) => track.stop());
      if (!mounted.current) return;
      setError(failure instanceof DOMException && failure.name === 'NotAllowedError'
        ? 'Screen sharing was canceled or denied. Choose the CityHall tab to record.'
        : 'Screen recording could not start. Check your browser and macOS screen recording permissions.');
      setPhase('idle');
    }
  }

  const recording = phase === 'recording';
  const countdown = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');

  return (
    <div className="demo-recorder">
      <button type="button" className={'button record-button' + (recording ? ' recording' : '')}
        disabled={phase === 'choosing' || phase === 'saving'}
        onClick={() => recording ? stopCapture.current?.() : void start(true)}
        title="Choose the CityHall tab to play and record the 90-second walkthrough">
        {recording ? <Square size={14} fill="currentColor" /> : <Circle size={14} />}
        {recording ? <>Stop recording <span className="mono">{countdown}</span></>
          : phase === 'choosing' ? 'Choose CityHall tab…'
            : phase === 'saving' ? 'Saving recording…' : 'Record demo (90s)'}
      </button>
      {phase === 'idle' && (
        <button type="button" className="button record-button" onClick={() => void start(false)}>
          <Circle size={14} /> Record without auto-scroll
        </button>
      )}
      {file && phase === 'idle' && <a className="record-download" href={file.url} download={file.name} aria-label="Download demo recording again"><Download size={15} /></a>}
      {error && <div className="failure recording-error" role="alert">{error}</div>}
    </div>
  );
}
