import { useCallback, useEffect, useRef, useState } from 'react';

import { getInterviewWebSocketUrl } from '../api';

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const PROCESSOR_BUFFER_SIZE = 2048;
const PLAYBACK_LEAD_TIME_SECONDS = 0.02;
const MICROPHONE_LATENCY_HINT_SECONDS = 0.01;

function normalizeMicrophoneError(error) {
    if (!error) {
        return 'Microphone could not be started for Gemini Live.';
    }

    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        return 'Microphone access was blocked. Allow mic permission and retry Gemini Live.';
    }

    if (error.name === 'NotFoundError') {
        return 'No microphone was detected. Connect one and retry Gemini Live.';
    }

    if (error.name === 'NotReadableError') {
        return 'Your microphone is busy in another app. Close it there and retry Gemini Live.';
    }

    return error.message || 'Microphone could not be started for Gemini Live.';
}

async function getMicrophoneStream() {
    const preferredConstraints = {
        audio: {
            channelCount: { ideal: 1 },
            sampleRate: { ideal: INPUT_SAMPLE_RATE },
            sampleSize: { ideal: 16 },
            latency: { ideal: MICROPHONE_LATENCY_HINT_SECONDS },
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
        },
    };

    try {
        return await navigator.mediaDevices.getUserMedia(preferredConstraints);
    } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError' || error?.name === 'NotFoundError') {
            throw error;
        }

        return navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
            },
        });
    }
}

function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 1) {
        binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
}

function base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }
    return bytes.buffer;
}

function downsampleBuffer(inputBuffer, inputSampleRate, outputSampleRate) {
    if (outputSampleRate >= inputSampleRate) {
        return inputBuffer;
    }

    const sampleRateRatio = inputSampleRate / outputSampleRate;
    const outputLength = Math.round(inputBuffer.length / sampleRateRatio);
    const outputBuffer = new Float32Array(outputLength);

    let outputIndex = 0;
    let inputIndex = 0;
    while (outputIndex < outputLength) {
        const nextInputIndex = Math.round((outputIndex + 1) * sampleRateRatio);
        let accumulated = 0;
        let count = 0;

        for (let index = inputIndex; index < nextInputIndex && index < inputBuffer.length; index += 1) {
            accumulated += inputBuffer[index];
            count += 1;
        }

        outputBuffer[outputIndex] = count > 0 ? accumulated / count : 0;
        outputIndex += 1;
        inputIndex = nextInputIndex;
    }

    return outputBuffer;
}

function float32ToInt16(floatBuffer) {
    const pcmBuffer = new Int16Array(floatBuffer.length);
    for (let index = 0; index < floatBuffer.length; index += 1) {
        const sample = Math.max(-1, Math.min(1, floatBuffer[index]));
        pcmBuffer[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    return pcmBuffer;
}

function int16ToFloat32(buffer) {
    const pcm16 = new Int16Array(buffer);
    const float32 = new Float32Array(pcm16.length);
    for (let index = 0; index < pcm16.length; index += 1) {
        float32[index] = pcm16[index] / 0x8000;
    }
    return float32;
}

export function useLiveInterview({ sessionId, getToken, onEvent }) {
    const [isConnecting, setIsConnecting] = useState(false);
    const [isConnected, setIsConnected] = useState(false);
    const [isMicActive, setIsMicActive] = useState(false);
    const [isModelSpeaking, setIsModelSpeaking] = useState(false);
    const [error, setError] = useState('');

    const wsRef = useRef(null);
    const audioContextRef = useRef(null);
    const streamRef = useRef(null);
    const sourceNodeRef = useRef(null);
    const processorNodeRef = useRef(null);
    const sinkNodeRef = useRef(null);
    const playbackQueueTimeRef = useRef(0);
    const activeSourcesRef = useRef(new Set());
    const onEventRef = useRef(onEvent);
    const playbackEnabledRef = useRef(true);
    const micActiveRef = useRef(false);

    useEffect(() => {
        onEventRef.current = onEvent;
    }, [onEvent]);

    const supported = typeof window !== 'undefined'
        && typeof navigator !== 'undefined'
        && 'WebSocket' in window
        && !!(window.AudioContext || window.webkitAudioContext)
        && !!navigator.mediaDevices?.getUserMedia;

    const emitEvent = useCallback((event) => {
        if (onEventRef.current) {
            onEventRef.current(event);
        }
    }, []);

    const ensureAudioContext = useCallback(async () => {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) {
            throw new Error('Web Audio is not supported in this browser.');
        }

        if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
            audioContextRef.current = new AudioContextCtor();
        }

        if (audioContextRef.current.state === 'suspended') {
            await audioContextRef.current.resume();
        }

        return audioContextRef.current;
    }, []);

    const clearPlayback = useCallback(() => {
        activeSourcesRef.current.forEach((source) => {
            try {
                source.stop(0);
            } catch {
                // Best-effort stop for interruption or mute toggles.
            }
        });

        activeSourcesRef.current.clear();
        const context = audioContextRef.current;
        playbackQueueTimeRef.current = context ? context.currentTime : 0;
        setIsModelSpeaking(false);
    }, []);

    const cleanupMicrophone = useCallback(({ notifyServer } = { notifyServer: false }) => {
        if (notifyServer && wsRef.current?.readyState === WebSocket.OPEN) {
            try {
                wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' }));
            } catch {
                // Ignore socket close races during teardown.
            }
        }

        processorNodeRef.current?.disconnect();
        sourceNodeRef.current?.disconnect();
        sinkNodeRef.current?.disconnect();
        processorNodeRef.current = null;
        sourceNodeRef.current = null;
        sinkNodeRef.current = null;

        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }

        micActiveRef.current = false;
        setIsMicActive(false);
    }, []);

    const startMicrophone = useCallback(async () => {
        if (!supported || !sessionId || micActiveRef.current || wsRef.current?.readyState !== WebSocket.OPEN) {
            return;
        }

        try {
            const context = await ensureAudioContext();
            if (!context.createScriptProcessor) {
                throw new Error('This browser does not support low-latency audio capture.');
            }

            const mediaStream = await getMicrophoneStream();
            const sourceNode = context.createMediaStreamSource(mediaStream);
            const processorNode = context.createScriptProcessor(PROCESSOR_BUFFER_SIZE, 1, 1);
            const sinkNode = context.createGain();
            sinkNode.gain.value = 0;

            processorNode.onaudioprocess = (event) => {
                if (!micActiveRef.current || wsRef.current?.readyState !== WebSocket.OPEN) {
                    return;
                }

                const input = event.inputBuffer.getChannelData(0);
                const downsampled = downsampleBuffer(input, context.sampleRate, INPUT_SAMPLE_RATE);
                if (!downsampled.length) {
                    return;
                }

                const pcm16 = float32ToInt16(downsampled);
                wsRef.current.send(
                    JSON.stringify({
                        type: 'audio_chunk',
                        data: arrayBufferToBase64(pcm16.buffer),
                    })
                );
            };

            sourceNode.connect(processorNode);
            processorNode.connect(sinkNode);
            sinkNode.connect(context.destination);

            streamRef.current = mediaStream;
            sourceNodeRef.current = sourceNode;
            processorNodeRef.current = processorNode;
            sinkNodeRef.current = sinkNode;
            micActiveRef.current = true;
            setIsMicActive(true);
            setError('');
        } catch (error) {
            cleanupMicrophone();
            throw new Error(normalizeMicrophoneError(error));
        }
    }, [cleanupMicrophone, ensureAudioContext, sessionId, supported]);

    const stopMicrophone = useCallback(async () => {
        cleanupMicrophone({ notifyServer: true });
    }, [cleanupMicrophone]);

    const enqueueAudioChunk = useCallback(async (base64Chunk) => {
        if (!playbackEnabledRef.current) {
            return;
        }

        const context = await ensureAudioContext();
        const buffer = base64ToArrayBuffer(base64Chunk);
        const float32 = int16ToFloat32(buffer);
        const audioBuffer = context.createBuffer(1, float32.length, OUTPUT_SAMPLE_RATE);
        audioBuffer.copyToChannel(float32, 0);

        const source = context.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(context.destination);

        const startAt = Math.max(playbackQueueTimeRef.current, context.currentTime + PLAYBACK_LEAD_TIME_SECONDS);
        source.start(startAt);
        playbackQueueTimeRef.current = startAt + audioBuffer.duration;
        activeSourcesRef.current.add(source);
        setIsModelSpeaking(true);

        source.onended = () => {
            activeSourcesRef.current.delete(source);
            if (activeSourcesRef.current.size === 0 && playbackQueueTimeRef.current <= context.currentTime + 0.05) {
                setIsModelSpeaking(false);
            }
        };
    }, [ensureAudioContext]);

    const disconnect = useCallback(async () => {
        clearPlayback();
        cleanupMicrophone();

        if (wsRef.current) {
            try {
                if (wsRef.current.readyState === WebSocket.OPEN) {
                    wsRef.current.send(JSON.stringify({ type: 'disconnect' }));
                }
            } catch {
                // Ignore send races while shutting down.
            }

            if (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING) {
                wsRef.current.close(1000, 'Client closed');
            }
        }

        wsRef.current = null;
        setIsConnected(false);
        setIsConnecting(false);

        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            await audioContextRef.current.close();
        }
        audioContextRef.current = null;
    }, [clearPlayback, cleanupMicrophone]);

    const handleSocketMessage = useCallback(async (event) => {
        const message = JSON.parse(event.data);

        if (message.type === 'user_transcript' && message.text && activeSourcesRef.current.size > 0) {
            clearPlayback();
        }

        if (message.type === 'audio_chunk' && message.data) {
            await enqueueAudioChunk(message.data);
            return;
        }

        if (message.type === 'interrupted') {
            clearPlayback();
        }

        if (message.type === 'error') {
            setError(message.detail || 'Gemini Live connection failed.');
        }

        emitEvent(message);
    }, [clearPlayback, emitEvent, enqueueAudioChunk]);

    const handleSocketClose = useCallback((event) => {
        clearPlayback();
        cleanupMicrophone();
        setIsConnected(false);
        setIsConnecting(false);

        if (event.code !== 1000 && event.code !== 1005) {
            const reason = event.reason || 'Gemini Live connection closed.';
            setError(reason);
            emitEvent({ type: 'socket_closed', detail: reason, code: event.code });
        }
    }, [clearPlayback, cleanupMicrophone, emitEvent]);

    const connect = useCallback(async () => {
        if (!supported) {
            throw new Error('Live audio is not supported in this browser.');
        }

        if (!sessionId) {
            throw new Error('Interview session is not ready yet.');
        }

        if (wsRef.current?.readyState === WebSocket.OPEN) {
            return;
        }

        setIsConnecting(true);
        setError('');
        await ensureAudioContext();

        const token = getToken ? await getToken() : null;
        const socket = new WebSocket(getInterviewWebSocketUrl(sessionId, token));
        wsRef.current = socket;

        try {
            await new Promise((resolve, reject) => {
                const fail = (message) => {
                    socket.removeEventListener('message', waitForReady);
                    reject(new Error(message));
                };

                const waitForReady = (messageEvent) => {
                    const payload = JSON.parse(messageEvent.data);
                    if (payload.type === 'ready') {
                        socket.removeEventListener('message', waitForReady);
                        emitEvent(payload);
                        resolve();
                        return;
                    }

                    if (payload.type === 'error') {
                        fail(payload.detail || 'Gemini Live rejected the connection.');
                    }
                };

                socket.addEventListener('message', waitForReady);
                socket.addEventListener('error', () => fail('Gemini Live could not be reached.'), { once: true });
                socket.addEventListener(
                    'close',
                    (closeEvent) => fail(closeEvent.reason || 'Gemini Live connection closed.'),
                    { once: true }
                );
            });

            socket.onmessage = (messageEvent) => {
                void handleSocketMessage(messageEvent);
            };
            socket.onclose = handleSocketClose;
            socket.onerror = () => {
                setError('Gemini Live network error.');
            };

            setIsConnected(true);
            setIsConnecting(false);
            await startMicrophone();
        } catch (connectionError) {
            socket.close(1000, 'Connect failed');
            wsRef.current = null;
            setIsConnecting(false);
            setIsConnected(false);
            cleanupMicrophone();
            throw connectionError;
        }
    }, [
        cleanupMicrophone,
        emitEvent,
        ensureAudioContext,
        handleSocketClose,
        handleSocketMessage,
        sessionId,
        startMicrophone,
        supported,
    ]);

    const sendTextTurn = useCallback((text, codeSnapshot = '') => {
        if (wsRef.current?.readyState !== WebSocket.OPEN) {
            throw new Error('Gemini Live is not connected.');
        }

        wsRef.current.send(
            JSON.stringify({
                type: 'text_turn',
                text,
                code_snapshot: codeSnapshot,
            })
        );
    }, []);

    const toggleMicrophone = useCallback(async () => {
        if (micActiveRef.current) {
            await stopMicrophone();
            return;
        }
        await startMicrophone();
    }, [startMicrophone, stopMicrophone]);

    const setPlaybackEnabled = useCallback((enabled) => {
        playbackEnabledRef.current = enabled;
        if (!enabled) {
            clearPlayback();
        }
    }, [clearPlayback]);

    useEffect(() => {
        return () => {
            void disconnect();
        };
    }, [disconnect]);

    return {
        supported,
        isConnecting,
        isConnected,
        isMicActive,
        isModelSpeaking,
        error,
        connect,
        disconnect,
        sendTextTurn,
        toggleMicrophone,
        startMicrophone,
        stopMicrophone,
        setPlaybackEnabled,
        clearPlayback,
    };
}
