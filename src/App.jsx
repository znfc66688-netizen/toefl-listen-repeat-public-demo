import { useEffect, useMemo, useRef, useState } from "react";

const RECORD_SECONDS = 8;
const SPEECH_RATE = 0.9;
const sampleSentences = [
  "The library will extend its weekend hours during final exam week.",
  "Students can reserve a group study room through the online system.",
  "The campus bookstore offers discounts on used textbooks this month.",
  "The computer lab will be closed tomorrow for equipment maintenance.",
  "Visitors should check in at the information desk before entering the museum.",
  "The gym has added several new exercise machines near the entrance.",
  "Please return borrowed materials to the circulation desk by Friday."
];

const PREFERRED_VOICE_NAMES = [
  "Google US English",
  "Samantha",
  "Alex",
  "Microsoft Aria",
  "Microsoft Jenny",
  "Daniel",
  "Karen",
  "Moira"
];

function createEmptyResults(count) {
  return Array.from({ length: count }, () => ({
    target: "",
    transcript: "",
    audioUrl: "",
    audioBlob: null,
    skipped: false
  }));
}

function getVoiceRank(voice) {
  const name = voice.name.toLowerCase();
  const preferredIndex = PREFERRED_VOICE_NAMES.findIndex((preferred) =>
    name.includes(preferred.toLowerCase())
  );
  if (preferredIndex >= 0) return preferredIndex;
  if (voice.lang === "en-US" && voice.localService) return 50;
  if (voice.lang === "en-US") return 60;
  if (voice.lang.toLowerCase().startsWith("en") && voice.localService) return 70;
  if (voice.lang.toLowerCase().startsWith("en")) return 80;
  return 999;
}

function wait(ms, shouldCancel) {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (shouldCancel()) {
        resolve("cancelled");
        return;
      }
      if (performance.now() - start >= ms) {
        resolve("done");
        return;
      }
      window.setTimeout(tick, 40);
    };
    tick();
  });
}

function mergeAudioChunks(chunks, length) {
  const samples = new Float32Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    samples.set(chunk, offset);
    offset += chunk.length;
  });
  return samples;
}

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeString(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }

  return new Blob([view], { type: "audio/wav" });
}

function App() {
  const [mode, setMode] = useState("setup");
  const [imageUrl, setImageUrl] = useState("");
  const [sentenceText, setSentenceText] = useState(sampleSentences.join("\n"));
  const [sentences, setSentences] = useState(sampleSentences);
  const [results, setResults] = useState(() => createEmptyResults(sampleSentences.length));
  const [currentIndex, setCurrentIndex] = useState(0);
  const [status, setStatus] = useState("Ready");
  const [recordProgress, setRecordProgress] = useState(0);
  const [error, setError] = useState("");
  const [voices, setVoices] = useState([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState("");
  const [waitSeconds, setWaitSeconds] = useState(2);
  const [isStarting, setIsStarting] = useState(false);

  const streamRef = useRef(null);
  const cancelledRef = useRef(false);
  const skipRef = useRef(false);
  const activeSpeechResolveRef = useRef(null);
  const recorderRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioUrlsRef = useRef([]);

  const parsedSentences = useMemo(() => {
    return sentenceText
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
  }, [sentenceText]);

  const canStart = parsedSentences.length > 0;

  useEffect(() => {
    if (!("speechSynthesis" in window)) return undefined;

    const loadVoices = () => {
      const available = window.speechSynthesis.getVoices();
      const english = available.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
      const usable = english.length ? english : available;
      setVoices(usable);

      if (usable.length && !selectedVoiceURI) {
        const preferred = [...usable].sort((a, b) => getVoiceRank(a) - getVoiceRank(b))[0];
        setSelectedVoiceURI(preferred.voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, [selectedVoiceURI]);

  const selectedVoice = useMemo(() => {
    return voices.find((voice) => voice.voiceURI === selectedVoiceURI) || null;
  }, [voices, selectedVoiceURI]);

  function handleImageUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    setImageUrl(URL.createObjectURL(file));
  }

  async function startPractice() {
    if (!canStart) {
      setError("Please enter at least one English sentence.");
      return;
    }

    setError("");
    setIsStarting(true);
    cancelledRef.current = false;
    skipRef.current = false;
    cleanupAudioUrls();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const activeSentences = parsedSentences;
      setSentences(activeSentences);
      setResults(createEmptyResults(activeSentences.length).map((item, index) => ({
        ...item,
        target: activeSentences[index]
      })));
      setMode("exam");
      await runPractice(activeSentences, stream);
    } catch (err) {
      setMode("setup");
      const message = err instanceof Error ? err.message : "";
      setError(
        message.toLowerCase().includes("permission") || message.toLowerCase().includes("denied")
          ? "Microphone permission was denied. Please allow microphone access and start again."
          : message || "Could not access the microphone."
      );
    } finally {
      setIsStarting(false);
    }
  }

  async function runPractice(activeSentences, stream) {
    for (let index = 0; index < activeSentences.length; index += 1) {
      if (cancelledRef.current) return;
      skipRef.current = false;
      setCurrentIndex(index);
      setRecordProgress(0);

      setStatus("Listening...");
      await speakSentence(activeSentences[index]);
      if (await shouldMoveNext(index)) continue;

      setStatus("Get ready...");
      if ((await wait(waitSeconds * 1000, shouldCancelCurrent)) === "cancelled") {
        markSkipped(index);
        continue;
      }

      setStatus("Beep");
      playBeep();
      if ((await wait(500, shouldCancelCurrent)) === "cancelled") {
        markSkipped(index);
        continue;
      }

      setStatus("Recording... Speak Now!");
      const liveTranscription = startLiveTranscription();
      let recording;
      let transcript = "";
      try {
        recording = await recordAudio(stream, RECORD_SECONDS);
        transcript = await liveTranscription.stop();
      } catch (err) {
        await liveTranscription.stop();
        throw err;
      }

      if (skipRef.current) {
        markSkipped(index);
        continue;
      }

      const audioUrl = URL.createObjectURL(recording);
      audioUrlsRef.current.push(audioUrl);
      setResults((previous) => {
        const next = [...previous];
        next[index] = {
          ...next[index],
          target: activeSentences[index],
          transcript,
          audioBlob: recording,
          audioUrl,
          skipped: false
        };
        return next;
      });

      setStatus("Please wait...");
      await wait(1500, () => cancelledRef.current || skipRef.current);
    }

    stopStream();
    setMode("results");
  }

  async function shouldMoveNext(index) {
    if (cancelledRef.current) return true;
    if (skipRef.current) {
      markSkipped(index);
      return true;
    }
    return false;
  }

  function shouldCancelCurrent() {
    return cancelledRef.current || skipRef.current;
  }

  function speakSentence(text) {
    return new Promise((resolve) => {
      window.speechSynthesis.cancel();
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        activeSpeechResolveRef.current = null;
        resolve();
      };

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = SPEECH_RATE;
      utterance.pitch = 1;
      if (selectedVoice) {
        utterance.voice = selectedVoice;
        utterance.lang = selectedVoice.lang;
      }
      utterance.onend = settle;
      utterance.onerror = settle;
      activeSpeechResolveRef.current = settle;
      window.speechSynthesis.speak(utterance);
    });
  }

  function playBeep() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.28);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.3);
  }

  function recordAudio(stream, seconds) {
    return new Promise((resolve, reject) => {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) {
        reject(new Error("Audio recording is not supported in this browser."));
        return;
      }

      const chunks = [];
      let sampleLength = 0;
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const processor = context.createScriptProcessor(4096, 1, 1);
      const silentGain = context.createGain();
      silentGain.gain.value = 0;

      const recorder = {
        state: "recording",
        stop: () => finish()
      };
      recorderRef.current = recorder;
      setRecordProgress(0);

      const start = performance.now();
      const interval = window.setInterval(() => {
        const elapsed = performance.now() - start;
        setRecordProgress(Math.min(100, (elapsed / (seconds * 1000)) * 100));
      }, 80);

      const timeout = window.setTimeout(() => finish(), seconds * 1000);
      let settled = false;

      processor.onaudioprocess = (event) => {
        if (recorder.state !== "recording") return;
        const input = event.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(input));
        sampleLength += input.length;
      };

      function finish() {
        if (settled) return;
        settled = true;
        recorder.state = "inactive";
        window.clearInterval(interval);
        window.clearTimeout(timeout);
        processor.disconnect();
        source.disconnect();
        silentGain.disconnect();
        recorderRef.current = null;
        context.close().catch(() => {});
        setRecordProgress(100);
        resolve(encodeWav(mergeAudioChunks(chunks, sampleLength), context.sampleRate));
      }

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(context.destination);
    });
  }

  function startLiveTranscription() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      return { stop: () => Promise.resolve("") };
    }

    const recognition = new Recognition();
    let finalTranscript = "";
    let interimTranscript = "";
    let active = true;
    let stopTimer = null;

    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      interimTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0]?.transcript || "";
        if (event.results[i].isFinal) {
          finalTranscript += `${text} `;
        } else {
          interimTranscript += `${text} `;
        }
      }
    };

    recognition.onerror = () => {};
    recognition.onend = () => {
      if (active && !shouldCancelCurrent()) {
        try {
          recognition.start();
        } catch {
          // Saved audio remains available even if live recognition cannot restart.
        }
      }
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
    } catch {
      return { stop: () => Promise.resolve("") };
    }

    return {
      stop: () =>
        new Promise((resolve) => {
          active = false;
          const finish = () => {
            if (stopTimer) window.clearTimeout(stopTimer);
            if (recognitionRef.current === recognition) recognitionRef.current = null;
            resolve(`${finalTranscript} ${interimTranscript}`.replace(/\s+/g, " ").trim());
          };

          recognition.onend = finish;
          try {
            recognition.stop();
            stopTimer = window.setTimeout(finish, 650);
          } catch {
            finish();
          }
        })
    };
  }

  function skipCurrentSentence() {
    skipRef.current = true;
    window.speechSynthesis.cancel();
    activeSpeechResolveRef.current?.();
    recognitionRef.current?.stop?.();
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }

  function markSkipped(index) {
    setResults((previous) => {
      const next = [...previous];
      next[index] = {
        ...next[index],
        target: sentences[index] || parsedSentences[index] || "",
        transcript: "Skipped",
        skipped: true
      };
      return next;
    });
  }

  function stopStream() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }

  function cleanupAudioUrls() {
    audioUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    audioUrlsRef.current = [];
  }

  function restart() {
    cancelledRef.current = true;
    skipRef.current = false;
    window.speechSynthesis.cancel();
    activeSpeechResolveRef.current?.();
    recognitionRef.current?.stop?.();
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    stopStream();
    cleanupAudioUrls();
    setResults(createEmptyResults(parsedSentences.length || sampleSentences.length));
    setRecordProgress(0);
    setCurrentIndex(0);
    setStatus("Ready");
    setMode("setup");
  }

  if (mode === "exam") {
    return (
      <main className="app examShell">
        <section className="examPanel" aria-live="polite">
          <div className="examTopline">
            <span>TOEFL Listen & Repeat</span>
            <strong>
              Sentence {currentIndex + 1} of {sentences.length}
            </strong>
          </div>

          <div className="imageFrame">
            {imageUrl ? (
              <img src={imageUrl} alt="Uploaded scene" />
            ) : (
              <div className="noImagePlaceholder">No scene image</div>
            )}
          </div>

          <div className="statusBlock">
            <p className="statusText">{status}</p>
            <div className="progressTrack" aria-label="8 second recording progress">
              <div className="progressFill" style={{ width: `${recordProgress}%` }} />
            </div>
            <p className="progressHint">{Math.round(recordProgress)}%</p>
          </div>

          <button className="secondaryButton skipButton" type="button" onClick={skipCurrentSentence}>
            Skip This Sentence
          </button>
        </section>
      </main>
    );
  }

  if (mode === "results") {
    return (
      <main className="app">
        <section className="resultsPanel">
          <div className="pageHeader">
            <div>
              <p className="eyebrow">Results</p>
              <h1>Listen & Repeat Review</h1>
            </div>
            <button className="secondaryButton" type="button" onClick={restart}>
              Restart
            </button>
          </div>

          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>题号</th>
                  <th>Target Sentence</th>
                  <th>Your Speech</th>
                </tr>
              </thead>
              <tbody>
                {results.map((result, index) => (
                  <tr key={`${result.target}-${index}`}>
                    <td>{index + 1}</td>
                    <td>{result.target}</td>
                    <td className={result.transcript ? "" : "mutedCell"}>
                      {result.transcript || "Transcript unavailable"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="recordings">
            <h2>Recordings</h2>
            {results.map((result, index) => (
              <div className="recordingItem" key={`audio-${index}`}>
                <span>Sentence {index + 1}</span>
                {result.audioUrl ? (
                  <audio controls src={result.audioUrl}>
                    Your browser does not support audio playback.
                  </audio>
                ) : (
                  <em>{result.skipped ? "Skipped" : "No recording"}</em>
                )}
              </div>
            ))}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="app">
      <section className="setupPanel">
        <div className="setupHeader">
          <p className="eyebrow">Local mock exam</p>
          <h1>TOEFL Listen & Repeat Practice</h1>
          <p>
            Paste any number of English sentences. A scene image is optional. During practice, the
            original text will stay hidden.
          </p>
        </div>

        <div className="formGrid">
          <label className="uploadBox" htmlFor="sceneImage">
            <span>Scene image</span>
            <strong>{imageUrl ? "Image uploaded" : "Upload image (optional)"}</strong>
            <input id="sceneImage" type="file" accept="image/*" onChange={handleImageUpload} />
          </label>

          {imageUrl && (
            <div className="previewFrame">
              <img src={imageUrl} alt="Scene preview" />
            </div>
          )}
        </div>

        <label className="fieldLabel" htmlFor="sentences">
          English sentences
        </label>
        <textarea
          id="sentences"
          value={sentenceText}
          onChange={(event) => setSentenceText(event.target.value)}
          spellCheck="false"
        />

        <div className="voiceRow">
          <label className="fieldLabel" htmlFor="voiceSelect">
            Reader voice
          </label>
          <select
            id="voiceSelect"
            value={selectedVoiceURI}
            onChange={(event) => setSelectedVoiceURI(event.target.value)}
          >
            {voices.length === 0 ? (
              <option value="">Browser default</option>
            ) : (
              voices.map((voice) => (
                <option key={voice.voiceURI} value={voice.voiceURI}>
                  {voice.name} ({voice.lang})
                </option>
              ))
            )}
          </select>
          <button
            className="secondaryButton"
            type="button"
            onClick={() => speakSentence("The library will extend its weekend hours.")}
          >
            Test voice
          </button>
        </div>

        <div className="settingsRow">
          <label className="fieldLabel" htmlFor="waitSeconds">
            Wait before recording
          </label>
          <select
            id="waitSeconds"
            value={waitSeconds}
            onChange={(event) => setWaitSeconds(Number(event.target.value))}
          >
            <option value={1}>1 second</option>
            <option value={2}>2 seconds</option>
            <option value={3}>3 seconds</option>
            <option value={4}>4 seconds</option>
            <option value={5}>5 seconds</option>
          </select>

        </div>

        <div className="setupFooter">
          <p className={canStart ? "readyText" : "warningText"}>
            {parsedSentences.length} sentence{parsedSentences.length === 1 ? "" : "s"} detected
          </p>
          <button className="primaryButton" type="button" disabled={!canStart || isStarting} onClick={startPractice}>
            {isStarting ? "Starting..." : "Start Practice"}
          </button>
        </div>

        {error && <p className="errorText">{error}</p>}
      </section>
    </main>
  );
}

export default App;
